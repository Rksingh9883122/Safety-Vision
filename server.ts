import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MIN_CONFIDENCE = 0.7;

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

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
  const app = express();
  app.use(express.json({ limit: '25mb' }));

  app.post('/api/predict-ppe', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(500).json({
          error: 'GEMINI_API_KEY is not configured in the server environment.',
        });
        return;
      }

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

      const limitedFrames = frames.slice(0, 4);
      const inputBlocks: Array<
        | { type: 'image'; mime_type: string; data: string }
        | { type: 'text'; text: string }
      > = [];

      for (const frame of limitedFrames) {
        if (!frame.dataBase64 || !frame.mimeType) continue;
        inputBlocks.push({
          type: 'image',
          mime_type: frame.mimeType,
          data: frame.dataBase64,
        });
      }

      if (inputBlocks.length === 0) {
        res.status(400).json({ error: 'No valid visual frame payloads received.' });
        return;
      }

      inputBlocks.push({
        type: 'text',
        text: `Analyze ${mediaKind === 'video' ? 'these extracted frames from the uploaded workplace safety video' : 'this uploaded workplace safety image'} (${fileName || 'uploaded media'}).
Identify all Personal Protective Equipment (PPE) detections and compliance status across the 6 classes: Hardhat, High-Vis Vest, Safety Goggles, Gloves, Safety Boots, Respirator.
Only report detections you are confident about. Assign an honest confidence score between 0.0 and 1.0, normalized bounding box coordinates (bboxX, bboxY, bboxW, bboxH between 0 and 1), subject label (e.g., Worker #1), compliance status ("compliant" or "violation"), and brief explanation notes.
Active model context: ${modelName || 'SafetyVision-YOLOv8x-PPE'}.`,
      });

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction:
          'You are an industrial workplace safety computer-vision analyzer. Return accurate PPE compliance and violation detections strictly in the requested JSON schema.',
        input: inputBlocks,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              summary: {
                type: 'string',
                description: 'Concise overall workplace PPE compliance summary.',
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
                    frameTimestampSec: { type: 'number' },
                    bboxX: { type: 'number' },
                    bboxY: { type: 'number' },
                    bboxW: { type: 'number' },
                    bboxH: { type: 'number' },
                  },
                  required: ['ppeType', 'status', 'confidence', 'subject', 'notes'],
                },
              },
            },
            required: ['summary', 'detections'],
          },
        },
      });

      const rawText = interaction.output_text?.trim() || '{"summary":"","detections":[]}';
      let parsed: { summary?: string; detections?: RawPrediction[] } = {};
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = { summary: rawText, detections: [] };
      }

      const rawList = Array.isArray(parsed.detections) ? parsed.detections : [];
      const qualified = rawList
        .filter((d) => {
          const conf = Number(d.confidence ?? 0);
          return (
            conf >= MIN_CONFIDENCE &&
            conf <= 1 &&
            Boolean(d.ppeType && ALLOWED_PPE.has(d.ppeType))
          );
        })
        .map((d) => ({
          ppeType: d.ppeType as string,
          status: d.status === 'violation' ? 'violation' : 'compliant',
          confidence: Number(Number(d.confidence).toFixed(2)),
          subject: String(d.subject || 'Worker #1').slice(0, 80),
          notes: String(d.notes || '').slice(0, 240),
          frameTimestampSec: Number(d.frameTimestampSec ?? 0),
          bboxX: Math.min(0.85, Math.max(0.02, Number(d.bboxX ?? 0.35))),
          bboxY: Math.min(0.85, Math.max(0.02, Number(d.bboxY ?? 0.35))),
          bboxW: Math.min(0.6, Math.max(0.08, Number(d.bboxW ?? 0.16))),
          bboxH: Math.min(0.6, Math.max(0.08, Number(d.bboxH ?? 0.24))),
        }));

      res.json({
        summary: parsed.summary || 'PPE inspection complete.',
        totalRawDetections: rawList.length,
        discardedBelowThreshold: Math.max(0, rawList.length - qualified.length),
        predictions: qualified,
      });
    } catch (error) {
      console.error('Prediction error:', error);
      res.status(500).json({
        error:
          error instanceof Error
            ? error.message
            : 'Failed to run PPE prediction on uploaded media.',
      });
    }
  });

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
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`Safety Vision server listening on http://0.0.0.0:${port}`);
  });
}

createServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
