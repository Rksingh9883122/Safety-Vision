import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import { createDemoAccessRouter } from './server/demoAccess.ts';
import {
  createAtomicJsonStore,
  createConcurrencyGate,
  createRateLimiter,
  gzipJsonMiddleware,
} from './server/trafficControl.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MIN_CONFIDENCE = 0.7;
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB
const VAULT_DIR = path.resolve(__dirname, '.intelsense-drive-storage');
const VAULT_INDEX_PATH = path.join(VAULT_DIR, 'index.json');
const SAFE_FILE_ID_REGEX = /^[a-zA-Z0-9_\-]+$/;

interface VaultEntry {
  fileId: string;
  fileName: string;
  mimeType: string;
  companyId: string;
  sizeBytes: number;
  expiresAt: string;
  diskFileName: string;
  googleDriveFileId?: string;
  googleDriveWebViewLink?: string;
  createdAt: string;
}

// In-memory Intelsense Admin Google Drive bearer token (set via Intelsense Admin Console)
let intelsenseDriveBearerToken: string | null = null;
let intelsenseDriveConnectedBy: string | null = null;

function ensureVaultDir() {
  if (!fs.existsSync(VAULT_DIR)) {
    fs.mkdirSync(VAULT_DIR, { recursive: true });
  }
}

function resolveConfinedVaultPath(fileName: string): string | null {
  const resolved = path.resolve(VAULT_DIR, path.basename(fileName));
  return resolved.startsWith(VAULT_DIR + path.sep) ? resolved : null;
}

const vaultIndexStore = createAtomicJsonStore<Record<string, VaultEntry>>({
  dirPath: VAULT_DIR,
  fileName: 'index.json',
  initialValue: () => ({}),
});

function readVaultIndex(): Record<string, VaultEntry> {
  return vaultIndexStore.getData();
}

async function mirrorBufferToGoogleDrive(params: {
  buffer: Buffer;
  fileName: string;
  mimeType: string;
  companyId: string;
  expiresAt: string;
  accessToken: string;
}): Promise<{ id: string; webViewLink: string } | null> {
  try {
    const metadata = {
      name: `[Intelsense-24h] ${params.fileName}`,
      mimeType: params.mimeType,
      description: `Company ${params.companyId} upload via Safety Vision. Auto-deletes after 24h (${params.expiresAt}).`,
      appProperties: {
        safetyVisionApp: 'true',
        companyId: params.companyId,
        expiresAt: params.expiresAt,
      },
    };

    const initRes = await fetch(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,webViewLink',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${params.accessToken}`,
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Type': params.mimeType,
          'X-Upload-Content-Length': String(params.buffer.length),
        },
        body: JSON.stringify(metadata),
      }
    );

    if (initRes.status === 401) {
      intelsenseDriveBearerToken = null;
      return null;
    }
    if (!initRes.ok) return null;

    const uploadUrl = initRes.headers.get('Location');
    if (!uploadUrl) return null;

    const putRes = await fetch(uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': params.mimeType },
      body: new Uint8Array(params.buffer),
    });

    if (!putRes.ok) return null;
    const uploaded = (await putRes.json()) as { id: string; webViewLink?: string };
    return {
      id: uploaded.id,
      webViewLink:
        uploaded.webViewLink || `https://drive.google.com/file/d/${uploaded.id}/view`,
    };
  } catch (err) {
    console.warn('Intelsense Google Drive mirror skipped:', err);
    return null;
  }
}

async function deleteFromGoogleDriveIfConnected(googleDriveFileId?: string) {
  if (!googleDriveFileId || !intelsenseDriveBearerToken) return;
  try {
    await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(googleDriveFileId)}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${intelsenseDriveBearerToken}` },
      }
    );
  } catch {
    // Ignore transient Drive delete errors during background cleanup
  }
}

let cleanupInFlight = false;
async function purgeExpiredVaultFiles() {
  if (cleanupInFlight) return;
  cleanupInFlight = true;
  try {
    const expiredToDelete: VaultEntry[] = [];
    const nowMs = Date.now();

    await vaultIndexStore.mutate((index) => {
      for (const [id, entry] of Object.entries(index)) {
        if (new Date(entry.expiresAt).getTime() <= nowMs) {
          expiredToDelete.push(entry);
          delete index[id];
        }
      }
    });

    for (const entry of expiredToDelete) {
      const filePath = resolveConfinedVaultPath(entry.diskFileName);
      if (filePath) {
        await fs.promises.unlink(filePath).catch(() => {});
      }
      await deleteFromGoogleDriveIfConnected(entry.googleDriveFileId);
    }
  } finally {
    cleanupInFlight = false;
  }
}

let geminiClient: GoogleGenAI | null = null;
function getGeminiClient(): GoogleGenAI {
  if (!geminiClient) {
    geminiClient = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return geminiClient;
}

interface FramePayload {
  mimeType: string;
  dataBase64: string;
  timestampSec?: number;
}

interface RawPrediction {
  ppeType?: string;
  status?: string;
  confidence?: number;
  subject?: string;
  notes?: string;
  frameTimestampSec?: number;
  bboxX?: number;
  bboxY?: number;
  bboxW?: number;
  bboxH?: number;
  box_2d?: number[];
}

const ALLOWED_PPE = new Set([
  'Hardhat',
  'High-Vis Vest',
  'Safety Goggles',
  'Gloves',
  'Safety Boots',
  'Respirator',
]);

async function createServer() {
  ensureVaultDir();
  await purgeExpiredVaultFiles();
  // Auto-delete expired uploads every 10 minutes
  const cleanupTimer = setInterval(() => {
    purgeExpiredVaultFiles().catch(() => {});
  }, 10 * 60 * 1000);
  cleanupTimer.unref?.();

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use('/api', gzipJsonMiddleware());

  // Concurrency semaphores & rate limiters for peak traffic protection
  const uploadGate = createConcurrencyGate({
    maxConcurrent: 4,
    maxQueue: 12,
    queueTimeoutMs: 20_000,
    busyMessage: 'Upload service is handling peak traffic. Please retry in a few seconds.',
  });
  const predictGate = createConcurrencyGate({
    maxConcurrent: 6,
    maxQueue: 24,
    queueTimeoutMs: 25_000,
    busyMessage: 'PPE analysis queue is busy right now. Please retry in a few seconds.',
  });
  const uploadRateLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 20,
    message: 'Too many uploads from this connection. Please wait a minute.',
  });
  const predictRateLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 30,
    message: 'Too many prediction requests from this connection. Please wait a minute.',
  });
  const apiGeneralLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 300,
    message: 'Request limit reached. Please pause briefly and try again.',
  });

  app.get('/api/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      status: 'ok',
      uptimeSec: Math.round(process.uptime()),
      uploads: uploadGate.stats(),
      predictions: predictGate.stats(),
    });
  });

  // Intelsense Drive raw binary upload endpoint (supports up to 50 MB with bounded concurrency)
  app.post(
    '/api/intelsense-drive/upload',
    uploadRateLimiter,
    async (req, res, next) => {
      let release: (() => void) | null = null;
      try {
        release = await uploadGate.acquire();
        res.once('close', () => {
          if (release) {
            release();
            release = null;
          }
        });
        next();
      } catch (err) {
        res.setHeader('Retry-After', '3');
        res.status(503).json({
          error:
            err instanceof Error
              ? err.message
              : 'Upload service is busy. Please retry shortly.',
        });
      }
    },
    express.raw({ type: '*/*', limit: '52mb' }),
    async (req, res) => {
      try {
        const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from([]);
        if (buffer.length === 0) {
          res.status(400).json({ error: 'Uploaded file is empty.' });
          return;
        }
        if (buffer.length > MAX_UPLOAD_BYTES) {
          res.status(413).json({ error: 'File exceeds the 50 MB upload limit.' });
          return;
        }

        const rawMime = String(req.headers['content-type'] || 'application/octet-stream')
          .split(';')[0]
          .trim();
        if (!rawMime.startsWith('image/') && !rawMime.startsWith('video/')) {
          res.status(400).json({
            error: 'Only image and video files are allowed for workplace PPE prediction.',
          });
          return;
        }

        const rawName = decodeURIComponent(String(req.headers['x-file-name'] || 'upload.bin'));
        const safeName = rawName.replace(/[^a-zA-Z0-9._\-\s]/g, '_').slice(0, 180) || 'upload.bin';
        const companyId = String(req.headers['x-company-id'] || 'intelsense-admin')
          .replace(/[^a-zA-Z0-9_\-]/g, '')
          .slice(0, 120) || 'intelsense-admin';
        const expiresAt =
          String(req.headers['x-expires-at'] || '') ||
          new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

        const fileId = `isd_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
        const ext = path.extname(safeName).replace(/[^a-zA-Z0-9.]/g, '').slice(0, 10) || '.bin';
        const diskFileName = `${fileId}${ext}`;

        await fs.promises.mkdir(VAULT_DIR, { recursive: true });
        const targetPath = resolveConfinedVaultPath(diskFileName);
        if (!targetPath) {
          res.status(400).json({ error: 'Invalid upload file name.' });
          return;
        }
        await fs.promises.writeFile(targetPath, buffer);

        let googleDriveResult: { id: string; webViewLink: string } | null = null;
        if (intelsenseDriveBearerToken) {
          googleDriveResult = await mirrorBufferToGoogleDrive({
            buffer,
            fileName: safeName,
            mimeType: rawMime,
            companyId,
            expiresAt,
            accessToken: intelsenseDriveBearerToken,
          });
        }

        const entry: VaultEntry = {
          fileId,
          fileName: safeName,
          mimeType: rawMime,
          companyId,
          sizeBytes: buffer.length,
          expiresAt,
          diskFileName,
          googleDriveFileId: googleDriveResult?.id,
          googleDriveWebViewLink: googleDriveResult?.webViewLink,
          createdAt: new Date().toISOString(),
        };

        await vaultIndexStore.mutate((index) => {
          index[fileId] = entry;
        });

        res.json({
          driveFileId: googleDriveResult?.id || fileId,
          vaultFileId: fileId,
          driveWebViewLink:
            googleDriveResult?.webViewLink || `/api/intelsense-drive/files/${fileId}`,
          storageTarget: googleDriveResult ? 'google_drive' : 'intelsense_drive',
          expiresAt,
        });
      } catch (err) {
        console.error('Intelsense Drive upload error:', err);
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Failed to store file on Intelsense Drive.',
        });
      }
    }
  );

  app.get('/api/intelsense-drive/files/:fileId', (req, res) => {
    const fileId = req.params.fileId;
    if (!SAFE_FILE_ID_REGEX.test(fileId)) {
      res.status(400).json({ error: 'Invalid file ID.' });
      return;
    }

    const index = readVaultIndex();
    const entry = index[fileId];
    if (!entry) {
      res.status(404).json({ error: 'File expired or not found on Intelsense Drive.' });
      return;
    }

    if (new Date(entry.expiresAt).getTime() <= Date.now()) {
      purgeExpiredVaultFiles().catch(() => {});
      res.status(410).json({ error: 'File has expired after the 1-day retention window.' });
      return;
    }

    const filePath = resolveConfinedVaultPath(entry.diskFileName);
    if (!filePath || !fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Stored file missing.' });
      return;
    }

    res.setHeader('Content-Type', entry.mimeType);
    res.setHeader('Content-Disposition', `inline; filename="${entry.fileName}"`);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.sendFile(filePath);
  });

  app.delete('/api/intelsense-drive/files/:fileId', apiGeneralLimiter, async (req, res) => {
    const fileId = req.params.fileId;
    if (!SAFE_FILE_ID_REGEX.test(fileId)) {
      res.status(400).json({ error: 'Invalid file ID.' });
      return;
    }

    let matchedEntry: VaultEntry | undefined;
    await vaultIndexStore.mutate((index) => {
      const directEntry = index[fileId];
      matchedEntry =
        directEntry ||
        Object.values(index).find((e) => e.googleDriveFileId === fileId);
      if (matchedEntry) {
        delete index[matchedEntry.fileId];
      }
    });

    if (matchedEntry) {
      const filePath = resolveConfinedVaultPath(matchedEntry.diskFileName);
      if (filePath) {
        await fs.promises.unlink(filePath).catch(() => {});
      }
      await deleteFromGoogleDriveIfConnected(matchedEntry.googleDriveFileId);
    } else {
      await deleteFromGoogleDriveIfConnected(fileId);
    }

    res.json({ deleted: true });
  });

  app.use('/api', apiGeneralLimiter);
  app.use(express.json({ limit: '25mb' }));
  app.use('/api/demo', createDemoAccessRouter(VAULT_DIR));

  app.get('/api/intelsense-drive/status', (_req, res) => {
    res.json({
      googleDriveMirrored: Boolean(intelsenseDriveBearerToken),
      connectedBy: intelsenseDriveConnectedBy,
    });
  });

  app.post('/api/intelsense-drive/connect-google-drive', (req, res) => {
    const authHeader = String(req.headers.authorization || '');
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) {
      res.status(401).json({ error: 'Missing Google Drive Bearer token.' });
      return;
    }
    intelsenseDriveBearerToken = token;
    intelsenseDriveConnectedBy =
      typeof req.body?.email === 'string' ? req.body.email.slice(0, 120) : 'Intelsense Admin';
    res.json({ connected: true, connectedBy: intelsenseDriveConnectedBy });
  });

  app.post('/api/predict-ppe', predictRateLimiter, async (req, res) => {
    let releasePrediction: (() => void) | null = null;
    try {
      releasePrediction = await predictGate.acquire();
    } catch (busyErr) {
      res.setHeader('Retry-After', '3');
      res.status(503).json({
        error:
          busyErr instanceof Error
            ? busyErr.message
            : 'PPE analysis service is busy. Please retry shortly.',
      });
      return;
    }

    try {
      const { fileName, mediaKind, frames, modelName } = req.body as {
        fileName?: string;
        mediaKind?: 'image' | 'video';
        frames?: FramePayload[];
        modelName?: string;
      };

      if (!Array.isArray(frames) || frames.length === 0) {
        res.status(400).json({
          error: 'At least one image or video keyframe is required for prediction.',
        });
        return;
      }

      const limitedFrames = frames.slice(0, 6);
      const validFrames: FramePayload[] = [];
      const validTimestamps: number[] = [];

      for (let i = 0; i < limitedFrames.length; i++) {
        const frame = limitedFrames[i];
        if (!frame.dataBase64 || !frame.mimeType) continue;
        const ts = Number(Number(frame.timestampSec ?? 0).toFixed(2));
        validTimestamps.push(ts);
        validFrames.push({
          mimeType: frame.mimeType,
          dataBase64: frame.dataBase64,
          timestampSec: ts,
        });
      }

      if (validTimestamps.length === 0) {
        res.status(400).json({ error: 'No valid visual frame payloads received.' });
        return;
      }

      const snapToTimestamp = (ts: number): number => {
        if (mediaKind !== 'video' || validTimestamps.length === 0) return 0;
        let best = validTimestamps[0];
        let bestDist = Math.abs(ts - best);
        for (const candidate of validTimestamps) {
          const dist = Math.abs(ts - candidate);
          if (dist < bestDist) {
            best = candidate;
            bestDist = dist;
          }
        }
        return best;
      };

      const normalizeDetections = (rawList: RawPrediction[]) => {
        const mapped = rawList
          .filter((d) => {
            const conf = Number(d.confidence ?? 0);
            return (
              conf >= MIN_CONFIDENCE &&
              conf <= 1 &&
              Boolean(d.ppeType && ALLOWED_PPE.has(d.ppeType))
            );
          })
          .map((d) => {
            let x = Number(d.bboxX ?? 0.3);
            let y = Number(d.bboxY ?? 0.3);
            let w = Number(d.bboxW ?? 0.12);
            let h = Number(d.bboxH ?? 0.12);

            if (
              Array.isArray(d.box_2d) &&
              d.box_2d.length === 4 &&
              d.box_2d.every((n) => Number.isFinite(Number(n)))
            ) {
              const rawY1 = Number(d.box_2d[0]);
              const rawX1 = Number(d.box_2d[1]);
              const rawY2 = Number(d.box_2d[2]);
              const rawX2 = Number(d.box_2d[3]);
              // Support either Gemini native 0..1000 scale or already-normalized 0..1 scale
              const maxCoord = Math.max(
                Math.abs(rawY1),
                Math.abs(rawX1),
                Math.abs(rawY2),
                Math.abs(rawX2)
              );
              const divisor = maxCoord > 1.5 ? 1000 : 1;
              const yMin = Math.min(rawY1, rawY2) / divisor;
              const yMax = Math.max(rawY1, rawY2) / divisor;
              const xMin = Math.min(rawX1, rawX2) / divisor;
              const xMax = Math.max(rawX1, rawX2) / divisor;
              x = xMin;
              y = yMin;
              w = xMax - xMin;
              h = yMax - yMin;
            }

            x = Math.min(0.985, Math.max(0, x));
            y = Math.min(0.985, Math.max(0, y));
            w = Math.min(0.99 - x, Math.max(0.015, w));
            h = Math.min(0.99 - y, Math.max(0.015, h));

            return {
              ppeType: d.ppeType as string,
              status: d.status === 'violation' ? 'violation' : 'compliant',
              confidence: Number(Number(d.confidence).toFixed(2)),
              subject: String(d.subject || 'Worker #1').slice(0, 80),
              notes: String(d.notes || '').slice(0, 240),
              frameTimestampSec: snapToTimestamp(Number(d.frameTimestampSec ?? 0)),
              bboxX: Number(x.toFixed(4)),
              bboxY: Number(y.toFixed(4)),
              bboxW: Number(w.toFixed(4)),
              bboxH: Number(h.toFixed(4)),
            };
          });

        // Deduplicate overlapping boxes of the same PPE class on the same timestamp
        const computeIoU = (
          a: { bboxX: number; bboxY: number; bboxW: number; bboxH: number },
          b: { bboxX: number; bboxY: number; bboxW: number; bboxH: number }
        ) => {
          const ax2 = a.bboxX + a.bboxW;
          const ay2 = a.bboxY + a.bboxH;
          const bx2 = b.bboxX + b.bboxW;
          const by2 = b.bboxY + b.bboxH;
          const ix = Math.max(0, Math.min(ax2, bx2) - Math.max(a.bboxX, b.bboxX));
          const iy = Math.max(0, Math.min(ay2, by2) - Math.max(a.bboxY, b.bboxY));
          const inter = ix * iy;
          if (inter <= 0) return 0;
          const union = a.bboxW * a.bboxH + b.bboxW * b.bboxH - inter;
          return union > 0 ? inter / union : 0;
        };

        const sortedByConf = [...mapped].sort((a, b) => b.confidence - a.confidence);
        const qualified: typeof mapped = [];
        for (const candidate of sortedByConf) {
          const duplicate = qualified.some(
            (kept) =>
              kept.frameTimestampSec === candidate.frameTimestampSec &&
              kept.ppeType === candidate.ppeType &&
              computeIoU(kept, candidate) > 0.5
          );
          if (!duplicate) {
            qualified.push(candidate);
          }
        }
        qualified.sort((a, b) => a.frameTimestampSec - b.frameTimestampSec || a.bboxX - b.bboxX);

        return {
          totalRawDetections: rawList.length,
          discardedBelowThreshold: Math.max(0, rawList.length - qualified.length),
          predictions: qualified,
        };
      };

      const sanitizeSafeVisionText = (text: string): string =>
        text
          .replace(/SafetyVision[-_\s]*YOLO(?:v?\d+x?)?[-_\s]*PPE/gi, 'Safe Vision PPE')
          .replace(/YOLO\s*26\s*n?/gi, 'Safe Vision')
          .replace(/YOLOv?\d+x?/gi, 'Safe Vision')
          .replace(/\byolo\b/gi, 'Safe Vision')
          .replace(/\s{2,}/g, ' ')
          .trim();

      type NormalizedResult = ReturnType<typeof normalizeDetections> & { summary: string };

      const runExternalYoloFallback = async (): Promise<NormalizedResult | null> => {
        const rawYoloUrl = (process.env.YOLO_INFERENCE_URL || '').trim();
        if (!rawYoloUrl) return null;
        let parsedYoloUrl: URL | null = null;
        try {
          const candidate = new URL(rawYoloUrl);
          if (candidate.protocol === 'https:' || candidate.protocol === 'http:') {
            parsedYoloUrl = candidate;
          }
        } catch {
          parsedYoloUrl = null;
        }
        if (!parsedYoloUrl) return null;

        const yoloTimeoutMs = 20_000;
        const yoloController = new AbortController();
        const yoloTimer = setTimeout(() => yoloController.abort(), yoloTimeoutMs);
        try {
          const headers: Record<string, string> = {
            'Content-Type': 'application/json',
          };
          const yoloKey = (process.env.YOLO_INFERENCE_API_KEY || '').trim();
          if (yoloKey) {
            headers.Authorization = `Bearer ${yoloKey}`;
            headers['X-API-Key'] = yoloKey;
          }

          const yoloRes = await fetch(parsedYoloUrl.toString(), {
            method: 'POST',
            headers,
            body: JSON.stringify({
              fileName: String(fileName || 'uploaded-media').slice(0, 180),
              mediaKind: mediaKind === 'video' ? 'video' : 'image',
              modelName: sanitizeSafeVisionText(String(modelName || 'Safe Vision')).slice(0, 120),
              minConfidence: MIN_CONFIDENCE,
              frames: validFrames,
            }),
            signal: yoloController.signal,
          });

          if (!yoloRes.ok) {
            console.warn(`Fallback Safe Vision inference returned HTTP ${yoloRes.status}.`);
            return null;
          }

          const yoloJson = (await yoloRes.json()) as {
            summary?: string;
            detections?: RawPrediction[];
            predictions?: RawPrediction[];
          };
          const yoloList = Array.isArray(yoloJson.detections)
            ? yoloJson.detections
            : Array.isArray(yoloJson.predictions)
              ? yoloJson.predictions
              : null;
          if (!yoloList) return null;

          const normalized = normalizeDetections(yoloList);
          return {
            summary:
              typeof yoloJson.summary === 'string' && yoloJson.summary.trim()
                ? sanitizeSafeVisionText(yoloJson.summary).slice(0, 500)
                : `PPE inspection complete via Safe Vision (${normalized.predictions.length} detections ≥70%).`,
            ...normalized,
          };
        } catch (yoloErr) {
          console.warn(
            'Fallback Safe Vision inference unavailable:',
            yoloErr instanceof Error ? yoloErr.message : 'network error'
          );
          return null;
        } finally {
          clearTimeout(yoloTimer);
        }
      };

      const hasGeminiKey = Boolean((process.env.GEMINI_API_KEY || '').trim());
      const hasYoloUrl = Boolean((process.env.YOLO_INFERENCE_URL || '').trim());
      if (!hasGeminiKey && !hasYoloUrl) {
        res.status(503).json({
          error: 'No Safe Vision inference engine configured on the server.',
        });
        return;
      }

      // 1. Primary path: Gemini cloud vision (parallel per-frame detection using native box_2d)
      let geminiError: unknown = null;
      let geminiEmptyResult: NormalizedResult | null = null;

      if (hasGeminiKey) {
        try {
          const ai = getGeminiClient();

          const detectionSchema = {
            type: 'object',
            properties: {
              summary: {
                type: 'string',
                description: 'One concise sentence summarizing PPE compliance observed on real workers.',
              },
              detections: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    ppeType: {
                      type: 'string',
                      enum: [
                        'Hardhat',
                        'High-Vis Vest',
                        'Safety Goggles',
                        'Gloves',
                        'Safety Boots',
                        'Respirator',
                      ],
                    },
                    status: { type: 'string', enum: ['compliant', 'violation'] },
                    confidence: { type: 'number' },
                    subject: { type: 'string' },
                    notes: { type: 'string' },
                    box_2d: {
                      type: 'array',
                      items: { type: 'integer' },
                      description: 'Tight bounding box [ymin, xmin, ymax, xmax] as integers 0..1000.',
                    },
                  },
                  required: ['ppeType', 'status', 'confidence', 'subject', 'notes', 'box_2d'],
                },
              },
            },
            required: ['summary', 'detections'],
          };

          const analyzeSingleFrame = async (
            frame: FramePayload,
            frameIndex: number
          ): Promise<{ summary: string; detections: RawPrediction[] }> => {
            let timeoutId: NodeJS.Timeout | undefined;
            try {
              const interaction = await Promise.race([
                ai.interactions.create({
                  model: 'gemini-3.5-flash-lite',
                  system_instruction:
                    'You are a precision industrial PPE object detector. Detect ONLY genuinely visible PPE items worn by (or clearly missing from) real human workers in the scene. Never box background steel, rebar, machinery, scaffolding, or empty floor. Return tight box_2d coordinates as [ymin, xmin, ymax, xmax] integer values from 0 to 1000 where 0 is top/left and 1000 is bottom/right.',
                  input: [
                    {
                      type: 'image',
                      mime_type: frame.mimeType,
                      data: frame.dataBase64,
                    },
                    {
                      type: 'text',
                      text: `Inspect EVERY clearly visible real human worker in this ${
                        mediaKind === 'video'
                          ? `video frame #${frameIndex + 1} (${frame.timestampSec}s) from ${fileName || 'video'}`
                          : `workplace image (${fileName || 'image'})`
                      } across ALL 6 PPE classes (up to 20 items total).
Classes & exact body zone to box:
- Hardhat (head): compliant if wearing safety helmet; violation if bare head / cap / cloth without helmet.
- High-Vis Vest (torso): compliant if wearing reflective/hi-vis vest; violation if wearing plain shirt/tunic/jacket with no hi-vis vest.
- Safety Goggles (eyes): compliant if wearing protective eyewear; violation only if worker's eyes are clearly visible and unprotected.
- Gloves (hands): compliant if wearing work gloves; violation only if worker's bare hands are clearly visible handling tools/materials.
- Safety Boots (feet): compliant if wearing safety boots; violation only if feet are clearly visible wearing sandals/open shoes/regular footwear.
- Respirator (mouth/nose): compliant if wearing mask/respirator; violation only if face is clearly visible unprotected in dusty/fume work.
Rules:
1. Evaluate ALL visible body parts for every worker—do NOT stop after Hardhat. If a worker's torso is clearly visible without a hi-vis vest, also emit High-Vis Vest (violation), and similarly for other visible classes.
2. Return tight box_2d: [ymin, xmin, ymax, xmax] integers 0..1000 strictly around that specific body zone (head, torso, eyes, hands, feet, or face)—not the entire background.
3. Skip any body zone that is hidden, occluded, blurred, or too tiny/distant to judge reliably. Never box rebar, poles, vehicles, trees, scaffolding, tools, or ground.
4. Confidence must honestly reflect visual clarity (0.0 to 1.0). Keep notes under 10 words.
Active model context: ${sanitizeSafeVisionText(String(modelName || 'Safe Vision PPE'))}.`,
                    },
                  ],
                  generation_config: { thinking_level: 'low' },
                  store: false,
                  response_format: {
                    type: 'text',
                    mime_type: 'application/json',
                    schema: detectionSchema,
                  },
                }),
                new Promise<never>((_, reject) => {
                  timeoutId = setTimeout(
                    () => reject(new Error('PPE prediction timed out under heavy load. Please retry.')),
                    28_000
                  );
                }),
              ]).finally(() => {
                if (timeoutId) clearTimeout(timeoutId);
              });

              const rawText = interaction.output_text?.trim() || '{"summary":"","detections":[]}';
              const parsed = JSON.parse(rawText) as {
                summary?: string;
                detections?: RawPrediction[];
              };
              const list = Array.isArray(parsed.detections) ? parsed.detections : [];
              return {
                summary: typeof parsed.summary === 'string' ? parsed.summary.trim() : '',
                detections: list.map((d) => ({
                  ...d,
                  frameTimestampSec: mediaKind === 'video' ? frame.timestampSec : 0,
                })),
              };
            } catch (frameErr) {
              if (mediaKind !== 'video' || validFrames.length === 1) {
                throw frameErr;
              }
              console.warn(
                `Keyframe #${frameIndex + 1} (${frame.timestampSec}s) failed:`,
                frameErr instanceof Error ? frameErr.message : 'unknown error'
              );
              return { summary: '', detections: [] };
            }
          };

          const frameResults = await Promise.all(
            validFrames.map((frame, idx) => analyzeSingleFrame(frame, idx))
          );

          const combinedRaw: RawPrediction[] = [];
          const summaries: string[] = [];
          for (const r of frameResults) {
            if (r.summary) summaries.push(r.summary);
            for (const d of r.detections) {
              combinedRaw.push(d);
            }
          }

          const normalized = normalizeDetections(combinedRaw);

          // Deterministic nearest-neighbor tracking across video keyframes for smooth box interpolation
          if (mediaKind === 'video' && normalized.predictions.length > 0) {
            let nextTrackId = 1;
            const lastSeenByClass = new Map<
              string,
              Array<{ id: string; cx: number; cy: number; ts: number }>
            >();
            for (const det of normalized.predictions) {
              const cx = det.bboxX + det.bboxW / 2;
              const cy = det.bboxY + det.bboxH / 2;
              const candidates = (lastSeenByClass.get(det.ppeType) || []).filter(
                (c) => c.ts < det.frameTimestampSec
              );
              let bestMatch: { id: string; dist: number } | null = null;
              for (const c of candidates) {
                const dist = Math.hypot(cx - c.cx, cy - c.cy);
                if (dist < 0.16 && (!bestMatch || dist < bestMatch.dist)) {
                  bestMatch = { id: c.id, dist };
                }
              }
              const trackLabel = bestMatch ? bestMatch.id : `Worker #${nextTrackId++}`;
              det.subject = trackLabel;
              const list = lastSeenByClass.get(det.ppeType) || [];
              const existingIdx = list.findIndex((c) => c.id === trackLabel);
              if (existingIdx >= 0) {
                list[existingIdx] = { id: trackLabel, cx, cy, ts: det.frameTimestampSec };
              } else {
                list.push({ id: trackLabel, cx, cy, ts: det.frameTimestampSec });
              }
              lastSeenByClass.set(det.ppeType, list);
            }
          }

          const baseSummary = sanitizeSafeVisionText(
            summaries.find((s) => s.length > 0) ||
              `PPE inspection complete (${normalized.predictions.length} detections ≥70%).`
          );

          if (normalized.predictions.length > 0 || !hasYoloUrl) {
            res.json({
              summary: baseSummary,
              engine: 'cloud_vision',
              ...normalized,
            });
            return;
          }

          geminiEmptyResult = {
            summary: baseSummary,
            ...normalized,
          };
          console.warn(
            'Primary cloud vision returned 0 qualified detections (≥70%); attempting fallback inference server.'
          );
        } catch (err) {
          geminiError = err;
          console.warn(
            'Primary cloud vision failed; attempting fallback inference server:',
            err instanceof Error ? err.message : 'unknown error'
          );
        }
      }

      // 2. Fallback path: External Safe Vision inference server (YOLO_INFERENCE_URL / YOLO_INFERENCE_API_KEY)
      if (hasYoloUrl) {
        const fallbackResult = await runExternalYoloFallback();
        if (fallbackResult && (fallbackResult.predictions.length > 0 || !geminiEmptyResult)) {
          res.json({
            summary: fallbackResult.summary,
            engine: 'safe_vision_fallback',
            predictions: fallbackResult.predictions,
            discardedBelowThreshold: fallbackResult.discardedBelowThreshold,
          });
          return;
        }
      }

      if (geminiEmptyResult) {
        res.json({
          engine: 'cloud_vision',
          ...geminiEmptyResult,
        });
        return;
      }

      if (geminiError) {
        throw geminiError;
      }

      res.status(503).json({
        error: 'Both primary cloud vision and fallback Safe Vision inference server are unavailable.',
      });
      return;
    } catch (error) {
      console.error('Prediction error:', error);
      const msg =
        error instanceof Error
          ? error.message
          : 'Failed to run PPE prediction on uploaded media.';
      const statusCode = msg.includes('timed out') ? 504 : 500;
      res.status(statusCode).json({ error: msg });
    } finally {
      if (releasePrediction) {
        releasePrediction();
      }
    }
  });

  // Global API JSON error handler (prevents malformed payloads or size limits from crashing or leaking stacks)
  app.use(
    (
      err: { status?: number; statusCode?: number; type?: string; message?: string },
      req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (res.headersSent) {
        next(err);
        return;
      }
      if (err?.type === 'entity.too.large') {
        res.status(413).json({ error: 'Uploaded payload exceeds the maximum allowed size.' });
        return;
      }
      if (err?.type === 'entity.parse.failed') {
        res.status(400).json({ error: 'Invalid JSON request payload.' });
        return;
      }
      if (req.path.startsWith('/api/')) {
        const status = err?.status || err?.statusCode || 500;
        console.error('API error:', err?.message || err);
        res.status(status).json({ error: 'Request could not be completed. Please retry.' });
        return;
      }
      next(err);
    }
  );

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(
        express.static(distDir, {
          maxAge: '1d',
          etag: true,
          setHeaders: (res, filePath) => {
            if (filePath.includes(`${path.sep}assets${path.sep}`)) {
              res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
            } else if (filePath.endsWith('index.html')) {
              res.setHeader('Cache-Control', 'no-cache');
            }
          },
        })
      );
      app.get('*', (_req, res) => {
        res.setHeader('Cache-Control', 'no-cache');
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  const port = Number(process.env.PORT || 3000);
  const server = app.listen(port, '0.0.0.0', () => {
    console.log(`Safety Vision server listening on http://0.0.0.0:${port}`);
  });

  // Tune HTTP timeouts for reverse-proxy / load-balancer keep-alive reuse
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  server.requestTimeout = 90_000;

  // Graceful shutdown on container scale-down or restart
  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}, draining active requests...`);
    clearInterval(cleanupTimer);
    server.close(() => {
      vaultIndexStore.flush().finally(() => process.exit(0));
    });
    const forceExit = setTimeout(() => process.exit(1), 15_000);
    forceExit.unref?.();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('unhandledRejection', (reason) => {
    console.error('Unhandled promise rejection:', reason);
  });
}

createServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
