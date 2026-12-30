import crypto from 'crypto';
import express, { Request, Response, NextFunction } from 'express';
import fs from 'fs';
import nodemailer from 'nodemailer';
import path from 'path';
import type {
  AdminCommunication,
  CameraStream,
  Company,
  MediaPredictionItem,
  MediaUploadRecord,
  PpeObservation,
  PpeType,
} from '../src/types';
import {
  createAtomicJsonStore,
  createRateLimiter,
  createTtlCache,
} from './trafficControl.ts';

const INTELSENSE_ADMIN_EMAILS = new Set([
  'admin@intelsense.org',
  'raj.singh.hse@gmail.com',
]);

let cachedFirebaseApiKey: string | null = null;
function getFirebaseApiKey(): string {
  if (cachedFirebaseApiKey !== null) return cachedFirebaseApiKey;
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { apiKey?: string };
    cachedFirebaseApiKey = (parsed.apiKey || '').trim();
  } catch {
    cachedFirebaseApiKey = '';
  }
  return cachedFirebaseApiKey;
}

const DEMO_DURATION_DAYS = 7;
const DEMO_DURATION_MS = DEMO_DURATION_DAYS * 24 * 60 * 60 * 1000;
const MAX_DEMO_CAMERAS = 5;
const MAX_OBS_PER_WORKSPACE = 500;
const MAX_UPLOADS_PER_WORKSPACE = 100;
const MAX_COMMS_PER_WORKSPACE = 200;
const SAFE_TOKEN_REGEX = /^[A-Za-z0-9_\-]{16,128}$/;
const SAFE_ID_REGEX = /^[A-Za-z0-9_\-]{3,128}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const ALLOWED_PPE: PpeType[] = [
  'Hardhat',
  'High-Vis Vest',
  'Safety Goggles',
  'Gloves',
  'Safety Boots',
  'Respirator',
];

const DEFAULT_WEIGHT_ID = 'weight_yolov8_ppe_v4';
const DEFAULT_WEIGHT_NAME = 'SafetyVision-YOLOv8x-PPE v4.2.0';

interface StoredDemoWorkspace {
  tokenHash: string;
  company: Company;
  cameras: CameraStream[];
  observations: PpeObservation[];
  mediaUploads: MediaUploadRecord[];
  communications: AdminCommunication[];
  createdAt: string;
  expiresAt: string;
}

interface DemoRequest extends Request {
  demoTokenHash?: string;
  demoWorkspace?: StoredDemoWorkspace;
}

function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeWebsite(raw: string): string {
  const trimmed = raw.trim().slice(0, 240);
  if (!trimmed) return '';
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    return parsed.toString();
  } catch {
    return '';
  }
}

function resolvePublicBaseUrl(req: Request): string {
  const envUrl = (process.env.APP_URL || '').trim();
  if (envUrl && envUrl !== 'MY_APP_URL') {
    try {
      const parsed = new URL(envUrl);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.origin;
      }
    } catch {
      // fall back to request host
    }
  }

  const forwardedHost = String(req.headers['x-forwarded-host'] || '')
    .split(',')[0]
    .trim();
  const host = (forwardedHost || req.get('host') || 'localhost:3000').replace(
    /[^a-zA-Z0-9.:\-]/g,
    ''
  );
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const proto =
    forwardedProto === 'https' || forwardedProto === 'http'
      ? forwardedProto
      : host.startsWith('localhost') || host.startsWith('127.0.0.1')
        ? 'http'
        : 'https';

  return `${proto}://${host}`;
}

function buildStarterWorkspaceData(company: Company): {
  cameras: CameraStream[];
  observations: PpeObservation[];
} {
  const now = Date.now();
  const createdAt = new Date(now).toISOString();

  const cameras: CameraStream[] = [
    {
      cameraId: `cam_${company.companyId}_1`,
      companyId: company.companyId,
      ownerUid: company.ownerUid,
      workplace: company.companyName,
      zone: 'Zone A · Assembly Floor',
      locationName: 'Location 1 · Assembly Floor A',
      rtspUrl: 'rtsp://edge-gw-01.factory.local:554/cam/assembly-a',
      streamStatus: 'online',
      ppeComplianceStatus: 'compliant',
      requiredPpe: ['Hardhat', 'High-Vis Vest', 'Safety Goggles'],
      feedImageKey: 'assembly_floor',
      activeWeightId: DEFAULT_WEIGHT_ID,
      fps: 24,
      lastCheckedAt: createdAt,
      createdAt,
    },
    {
      cameraId: `cam_${company.companyId}_2`,
      companyId: company.companyId,
      ownerUid: company.ownerUid,
      workplace: company.companyName,
      zone: 'Zone B · Steel Welding Bay',
      locationName: 'Location 2 · Steel Welding Bay',
      rtspUrl: 'rtsp://edge-gw-02.factory.local:554/cam/welding-bay',
      streamStatus: 'online',
      ppeComplianceStatus: 'violation',
      requiredPpe: ['Hardhat', 'Safety Goggles', 'Gloves', 'Respirator'],
      feedImageKey: 'welding_bay',
      activeWeightId: DEFAULT_WEIGHT_ID,
      fps: 22,
      lastCheckedAt: createdAt,
      createdAt,
    },
    {
      cameraId: `cam_${company.companyId}_3`,
      companyId: company.companyId,
      ownerUid: company.ownerUid,
      workplace: company.companyName,
      zone: 'Zone C · Warehouse Dock 4',
      locationName: 'Location 3 · Warehouse Dock 4',
      rtspUrl: 'rtsp://edge-gw-03.factory.local:554/cam/dock-04',
      streamStatus: 'online',
      ppeComplianceStatus: 'warning',
      requiredPpe: ['Hardhat', 'High-Vis Vest', 'Safety Boots'],
      feedImageKey: 'warehouse_dock',
      activeWeightId: DEFAULT_WEIGHT_ID,
      fps: 20,
      lastCheckedAt: createdAt,
      createdAt,
    },
  ];

  const seeds: Array<{
    camIdx: number;
    ppeType: PpeType;
    status: 'compliant' | 'violation';
    confidence: number;
    workerLabel: string;
    hoursAgo: number;
  }> = [
    { camIdx: 0, ppeType: 'Hardhat', status: 'compliant', confidence: 0.96, workerLabel: 'Operator #14', hoursAgo: 1 },
    { camIdx: 0, ppeType: 'High-Vis Vest', status: 'compliant', confidence: 0.94, workerLabel: 'Operator #14', hoursAgo: 3 },
    { camIdx: 1, ppeType: 'Safety Goggles', status: 'violation', confidence: 0.91, workerLabel: 'Welder #07', hoursAgo: 4 },
    { camIdx: 1, ppeType: 'Gloves', status: 'violation', confidence: 0.88, workerLabel: 'Welder #09', hoursAgo: 14 },
    { camIdx: 2, ppeType: 'Safety Boots', status: 'compliant', confidence: 0.86, workerLabel: 'Forklift Crew #03', hoursAgo: 26 },
    { camIdx: 2, ppeType: 'Hardhat', status: 'violation', confidence: 0.89, workerLabel: 'Loader #11', hoursAgo: 40 },
    { camIdx: 0, ppeType: 'Safety Goggles', status: 'compliant', confidence: 0.93, workerLabel: 'Inspector #02', hoursAgo: 72 },
  ];

  const observations: PpeObservation[] = seeds.map((s, idx) => {
    const cam = cameras[s.camIdx];
    const observedDate = new Date(now - s.hoursAgo * 3600 * 1000);
    const observedAt = observedDate.toISOString();
    return {
      observationId: `obs_${company.companyId}_${idx + 1}`,
      companyId: company.companyId,
      ownerUid: company.ownerUid,
      cameraId: cam.cameraId,
      locationName: cam.locationName,
      ppeType: s.ppeType,
      status: s.status,
      confidence: s.confidence,
      workerLabel: s.workerLabel,
      weightId: DEFAULT_WEIGHT_ID,
      weightName: DEFAULT_WEIGHT_NAME,
      feedImageKey: cam.feedImageKey,
      clipDurationSec: 5,
      bboxX: 0.34 + (idx % 3) * 0.12,
      bboxY: 0.24 + (idx % 2) * 0.14,
      bboxW: 0.18,
      bboxH: 0.28,
      observedAt,
      monthKey: observedAt.slice(0, 7),
    };
  });

  return { cameras, observations };
}

let pooledSmtpKey = '';
let pooledSmtpTransporter: ReturnType<typeof nodemailer.createTransport> | null = null;
function getPooledTransporter(host: string, port: number, user: string, pass: string) {
  const key = `${host}|${port}|${user}|${pass}`;
  if (pooledSmtpTransporter && pooledSmtpKey === key) {
    return pooledSmtpTransporter;
  }
  pooledSmtpTransporter = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    pool: true,
    maxConnections: 5,
    maxMessages: 100,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
    auth: { user, pass },
  });
  pooledSmtpKey = key;
  return pooledSmtpTransporter;
}

async function dispatchDemoAccessEmail(params: {
  toEmail: string;
  companyName: string;
  maskedLink: string;
  expiresAtIso: string;
}): Promise<{
  emailSent: boolean;
  emailProvider: 'smtp' | 'resend' | 'preview';
  emailSender: string;
  emailError?: string;
  emailSubject: string;
  emailBodyText: string;
}> {
  const ADMIN_SENDER_EMAIL = 'admin@intelsense.org';
  const expiryReadable = new Date(params.expiresAtIso).toLocaleDateString('en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  const emailSubject = 'Your Safety Vision 7-Day Demo Access Link — Intelsense Solutions';
  const emailBodyText = [
    `Hello ${params.companyName},`,
    '',
    'Welcome to Safety Vision by Intelsense Solutions.',
    '',
    'Use the personal masked link below to log in directly to the Safety Vision application:',
    params.maskedLink,
    '',
    'Important Access Notice:',
    '- To access the application anytime during your demo phase, please use this same link.',
    `- This link will remain active for ${DEMO_DURATION_DAYS} days (until ${expiryReadable}).`,
    '- No separate password or Google sign-in is required.',
    '- Please keep this link private to your authorized workplace safety team.',
    '',
    `For extensions, enterprise onboarding, or support, contact ${ADMIN_SENDER_EMAIL}.`,
    '',
    'Regards,',
    'Intelsense Solutions — Safety Vision Team',
  ].join('\n');

  const safeCompany = escapeHtml(params.companyName);
  const safeLink = escapeHtml(params.maskedLink);
  const safeExpiry = escapeHtml(expiryReadable);

  const emailBodyHtml = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0f172a; max-width: 580px; margin: 0 auto; padding: 24px; border: 1px solid #dbeafe; border-radius: 12px;">
      <div style="background: #0B4DD8; color: #ffffff; padding: 16px 20px; border-radius: 8px; margin-bottom: 20px;">
        <h2 style="margin: 0; font-size: 18px;">Safety Vision — Intelsense Solutions</h2>
        <p style="margin: 4px 0 0; font-size: 12px; opacity: 0.9;">7-Day Demo Phase Direct Access</p>
      </div>
      <p style="font-size: 14px; line-height: 1.6;">Hello <strong>${safeCompany}</strong>,</p>
      <p style="font-size: 14px; line-height: 1.6;">
        Your Safety Vision demo workspace is ready. Use your personal masked direct-login link below to access the application immediately:
      </p>
      <p style="margin: 20px 0;">
        <a href="${safeLink}" style="display: inline-block; background: #0B4DD8; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px; padding: 12px 20px; border-radius: 8px;">
          Open Safety Vision Workspace
        </a>
      </p>
      <div style="background: #eff6ff; border: 1px solid #bfdbfe; padding: 12px 14px; border-radius: 8px; margin-top: 16px; font-size: 13px; line-height: 1.5; color: #072B7A;">
        <strong>Important:</strong> To access the application anytime during your demo phase, please use this same link.
        It will remain active for <strong>${DEMO_DURATION_DAYS} days</strong> (until <strong>${safeExpiry}</strong>).
      </div>
      <p style="font-size: 12px; color: #64748b; margin-top: 20px;">
        Need assistance or a longer evaluation? Contact <a href="mailto:${ADMIN_SENDER_EMAIL}" style="color: #0B4DD8;">${ADMIN_SENDER_EMAIL}</a>.
      </p>
    </div>
  `;

  const resolveValidFromAddress = (): string => {
    const rawFrom = (process.env.SMTP_FROM || '').trim().replace(/^["']|["']$/g, '');
    const angleMatch = rawFrom.match(/<([^<>\s@]+@[^<>\s@]+\.[^<>\s@]+)>/);
    if (angleMatch) {
      return rawFrom;
    }
    if (EMAIL_REGEX.test(rawFrom)) {
      return `"Safety Vision" <${rawFrom}>`;
    }
    return `"Safety Vision" <${ADMIN_SENDER_EMAIL}>`;
  };

  let lastError: string | undefined;

  // Option A: SMTP via pooled Nodemailer transporter (prefers admin@intelsense.org)
  const smtpHost = (process.env.SMTP_HOST || '').trim();
  const smtpUser = (process.env.SMTP_USER || '').trim();
  const smtpPass = (process.env.SMTP_PASS || '').trim();
  if (smtpHost && smtpUser && smtpPass) {
    const parsedPort = Number((process.env.SMTP_PORT || '').trim());
    const port =
      Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535
        ? parsedPort
        : 587;
    const primaryFrom = resolveValidFromAddress();
    const transporter = getPooledTransporter(smtpHost, port, smtpUser, smtpPass);

    try {
      await transporter.sendMail({
        from: primaryFrom,
        replyTo: ADMIN_SENDER_EMAIL,
        to: params.toEmail,
        subject: emailSubject,
        text: emailBodyText,
        html: emailBodyHtml,
      });

      return {
        emailSent: true,
        emailProvider: 'smtp',
        emailSender: ADMIN_SENDER_EMAIL,
        emailSubject,
        emailBodyText,
      };
    } catch (err) {
      // Retry once with authenticated SMTP_USER if strict relay rejects alias From header
      if (EMAIL_REGEX.test(smtpUser) && !primaryFrom.toLowerCase().includes(smtpUser.toLowerCase())) {
        try {
          await transporter.sendMail({
            from: `"Safety Vision" <${smtpUser}>`,
            replyTo: ADMIN_SENDER_EMAIL,
            to: params.toEmail,
            subject: emailSubject,
            text: emailBodyText,
            html: emailBodyHtml,
          });
          return {
            emailSent: true,
            emailProvider: 'smtp',
            emailSender: smtpUser,
            emailSubject,
            emailBodyText,
          };
        } catch (retryErr) {
          console.error('SMTP delivery error (retry):', retryErr);
          lastError = retryErr instanceof Error ? retryErr.message : 'SMTP delivery failed.';
        }
      } else {
        console.error('SMTP delivery error:', err);
        lastError = err instanceof Error ? err.message : 'SMTP delivery failed.';
      }
    }
  }

  // Option B: Resend HTTP API
  if (process.env.RESEND_API_KEY) {
    try {
      const fromAddress = resolveValidFromAddress();
      const resendRes = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: fromAddress,
          reply_to: ADMIN_SENDER_EMAIL,
          to: [params.toEmail],
          subject: emailSubject,
          text: emailBodyText,
          html: emailBodyHtml,
        }),
      });
      if (resendRes.ok) {
        return {
          emailSent: true,
          emailProvider: 'resend',
          emailSender: ADMIN_SENDER_EMAIL,
          emailSubject,
          emailBodyText,
        };
      }
      const errBody = await resendRes.text().catch(() => '');
      lastError = `Resend API returned ${resendRes.status}${errBody ? `: ${errBody.slice(0, 120)}` : ''}`;
    } catch (err) {
      console.error('Resend API error:', err);
      lastError = err instanceof Error ? err.message : 'Resend delivery failed.';
    }
  }

  return {
    emailSent: false,
    emailProvider: 'preview',
    emailSender: ADMIN_SENDER_EMAIL,
    emailError:
      lastError ||
      'Configure SMTP (SMTP_HOST, SMTP_PORT=587, SMTP_USER, SMTP_PASS, SMTP_FROM=admin@intelsense.org) or RESEND_API_KEY to enable automated email delivery.',
    emailSubject,
    emailBodyText,
  };
}

export function createDemoAccessRouter(vaultDir: string): express.Router {
  const workspaceStore = createAtomicJsonStore<Record<string, StoredDemoWorkspace>>({
    dirPath: vaultDir,
    fileName: 'demo-workspaces.json',
    initialValue: () => ({}),
  });

  const adminTokenCache = createTtlCache<{ email: string }>({
    ttlMs: 60_000,
    maxEntries: 200,
  });

  const registerLimiter = createRateLimiter({
    windowMs: 10 * 60_000,
    maxRequests: 10,
    message: 'Too many demo registrations from this connection. Please wait a few minutes.',
  });
  const verifyLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 60,
    message: 'Too many link verification attempts. Please wait a moment.',
  });
  const demoApiLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 180,
    message: 'Rate limit reached for demo workspace requests. Please retry shortly.',
  });

  const requireDemoAuth = (req: DemoRequest, res: Response, next: NextFunction) => {
    const authHeader = String(req.headers.authorization || '');
    const rawToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!rawToken || !SAFE_TOKEN_REGEX.test(rawToken)) {
      res.status(401).json({ error: 'Missing or invalid demo access token.' });
      return;
    }

    const tokenHash = hashToken(rawToken);
    const store = workspaceStore.getData();
    const workspace = store[tokenHash];
    if (!workspace) {
      res.status(401).json({ error: 'Demo access link not found or revoked.' });
      return;
    }

    if (workspace.company.accessStatus === 'suspended') {
      res.status(403).json({
        error: 'This demo workspace is suspended. Contact admin@intelsense.org.',
      });
      return;
    }

    if (Date.now() > new Date(workspace.expiresAt).getTime()) {
      res.status(410).json({
        error:
          'This 7-day demo access link has expired. Contact admin@intelsense.org to extend access.',
      });
      return;
    }

    req.demoTokenHash = tokenHash;
    req.demoWorkspace = workspace;
    next();
  };

  const router = express.Router();
  router.use(demoApiLimiter);

  // 1. Register new company for 7-day demo phase and issue masked direct login link
  router.post('/register', registerLimiter, async (req: Request, res: Response) => {
    try {
      const {
        companyName,
        companyEmail,
        companyWebsite,
        businessType,
        voluntaryConsent,
      } = req.body as {
        companyName?: unknown;
        companyEmail?: unknown;
        companyWebsite?: unknown;
        businessType?: unknown;
        voluntaryConsent?: unknown;
      };

      const cleanName = typeof companyName === 'string' ? companyName.trim().slice(0, 120) : '';
      const cleanEmail =
        typeof companyEmail === 'string' ? companyEmail.trim().toLowerCase().slice(0, 180) : '';
      const cleanWebsite =
        typeof companyWebsite === 'string' ? sanitizeWebsite(companyWebsite) : '';
      const cleanBusinessType =
        typeof businessType === 'string' ? businessType.trim().slice(0, 100) : 'Manufacturing & Assembly';

      if (cleanName.length < 2) {
        res.status(400).json({ error: 'Please enter a valid company name.' });
        return;
      }
      if (!EMAIL_REGEX.test(cleanEmail)) {
        res.status(400).json({ error: 'Please enter a valid company email ID.' });
        return;
      }
      if (!cleanWebsite) {
        res.status(400).json({
          error: 'Please enter a valid company website URL (e.g., https://company.com).',
        });
        return;
      }
      if (voluntaryConsent !== true) {
        res.status(400).json({
          error: 'Please confirm voluntary registration for the 7-day demo evaluation.',
        });
        return;
      }

      const rawToken = crypto.randomBytes(24).toString('base64url');
      const tokenHash = hashToken(rawToken);
      const now = Date.now();
      const createdAt = new Date(now).toISOString();
      const expiresAt = new Date(now + DEMO_DURATION_MS).toISOString();
      const companyId = `demo_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`;

      const company: Company = {
        companyId,
        ownerUid: `demo_user_${companyId}`,
        ownerEmail: cleanEmail,
        companyName: cleanName,
        companyEmail: cleanEmail,
        companyWebsite: cleanWebsite,
        businessType: cleanBusinessType,
        adminName: cleanName,
        loginMethod: 'email_google',
        trialDurationDays: DEMO_DURATION_DAYS,
        trialExpiresAt: expiresAt,
        maxCameras: MAX_DEMO_CAMERAS,
        cameraCount: 3,
        accessStatus: 'active',
        voluntaryConsent: true,
        consentAcceptedAt: createdAt,
        notes: '7-day demo direct masked link registration',
        createdAt,
      };

      const { cameras, observations } = buildStarterWorkspaceData(company);

      await workspaceStore.mutate((store) => {
        store[tokenHash] = {
          tokenHash,
          company,
          cameras,
          observations,
          mediaUploads: [],
          communications: [],
          createdAt,
          expiresAt,
        };
      });

      const baseUrl = resolvePublicBaseUrl(req);
      const maskedLink = `${baseUrl}/d/${rawToken}`;

      const emailDispatch = await dispatchDemoAccessEmail({
        toEmail: cleanEmail,
        companyName: cleanName,
        maskedLink,
        expiresAtIso: expiresAt,
      });

      res.status(201).json({
        token: rawToken,
        maskedLink,
        expiresAt,
        trialDurationDays: DEMO_DURATION_DAYS,
        company,
        ...emailDispatch,
      });
    } catch (err) {
      console.error('Demo registration error:', err);
      res.status(500).json({ error: 'Unable to complete demo registration.' });
    }
  });

  // 2. Verify masked link token and return workspace
  router.post('/verify-link', verifyLimiter, (req: Request, res: Response) => {
    const rawToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    if (!rawToken || !SAFE_TOKEN_REGEX.test(rawToken)) {
      res.status(400).json({ error: 'Invalid demo access link.' });
      return;
    }

    const tokenHash = hashToken(rawToken);
    const store = workspaceStore.getData();
    const workspace = store[tokenHash];
    if (!workspace) {
      res.status(404).json({
        error: 'This demo access link is invalid or has been revoked.',
      });
      return;
    }

    if (workspace.company.accessStatus === 'suspended') {
      res.status(403).json({
        error: 'This demo account is suspended. Please contact admin@intelsense.org.',
      });
      return;
    }

    if (Date.now() > new Date(workspace.expiresAt).getTime()) {
      res.status(410).json({
        error:
          'This 7-day demo access link has expired. Please register again or contact admin@intelsense.org.',
      });
      return;
    }

    res.json({
      valid: true,
      company: workspace.company,
      cameras: workspace.cameras,
      observations: workspace.observations,
      mediaUploads: workspace.mediaUploads,
      communications: workspace.communications,
      expiresAt: workspace.expiresAt,
    });
  });

  // 3. Authenticated workspace fetch
  router.get('/workspace', requireDemoAuth, (req: DemoRequest, res: Response) => {
    const ws = req.demoWorkspace!;
    res.json({
      company: ws.company,
      cameras: ws.cameras,
      observations: ws.observations,
      mediaUploads: ws.mediaUploads,
      communications: ws.communications,
      expiresAt: ws.expiresAt,
    });
  });

  // 4. Add RTSP camera stream (Company Admin fields only: workplace, zone, locationName, rtspUrl)
  router.post('/cameras', requireDemoAuth, async (req: DemoRequest, res: Response) => {
    const tokenHash = req.demoTokenHash!;
    const workplace =
      typeof req.body?.workplace === 'string' ? req.body.workplace.trim().slice(0, 100) : '';
    const zone = typeof req.body?.zone === 'string' ? req.body.zone.trim().slice(0, 100) : '';
    const locationName =
      typeof req.body?.locationName === 'string' ? req.body.locationName.trim().slice(0, 100) : '';
    const rtspUrl =
      typeof req.body?.rtspUrl === 'string' ? req.body.rtspUrl.trim().slice(0, 300) : '';

    if (!workplace || !zone || !locationName || !rtspUrl) {
      res.status(400).json({
        error: 'Workplace, zone, location, and RTSP stream URI are required.',
      });
      return;
    }

    const result = await workspaceStore.mutate<{
      status: number;
      body: CameraStream | { error: string };
    }>((store) => {
      const ws = store[tokenHash];
      if (!ws) {
        return { status: 404, body: { error: 'Workspace not found.' } };
      }
      if (ws.cameras.length >= ws.company.maxCameras) {
        return {
          status: 400,
          body: {
            error: `Maximum of ${ws.company.maxCameras} RTSP streams allowed during demo.`,
          },
        };
      }
      const newCam: CameraStream = {
        cameraId: `cam_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
        companyId: ws.company.companyId,
        ownerUid: ws.company.ownerUid,
        workplace,
        zone,
        locationName,
        rtspUrl,
        streamStatus: 'online',
        ppeComplianceStatus: 'compliant',
        requiredPpe: ['Hardhat', 'High-Vis Vest', 'Safety Goggles'],
        feedImageKey: 'assembly_floor',
        activeWeightId: DEFAULT_WEIGHT_ID,
        fps: 24,
        lastCheckedAt: new Date().toISOString(),
        createdAt: new Date().toISOString(),
      };
      ws.cameras.push(newCam);
      ws.company.cameraCount = ws.cameras.length;
      return { status: 201, body: newCam };
    });

    res.status(result.status).json(result.body);
  });

  // 5. Toggle stream status (Company Admin cannot alter activeWeightId or requiredPpe)
  router.patch('/cameras/:cameraId', requireDemoAuth, async (req: DemoRequest, res: Response) => {
    const cameraId = req.params.cameraId;
    if (!SAFE_ID_REGEX.test(cameraId)) {
      res.status(400).json({ error: 'Invalid camera ID.' });
      return;
    }

    const nextStatus = req.body?.streamStatus;
    if (nextStatus !== 'online' && nextStatus !== 'paused' && nextStatus !== 'offline') {
      res.status(400).json({ error: 'Invalid stream status.' });
      return;
    }

    const tokenHash = req.demoTokenHash!;
    const cam = await workspaceStore.mutate<CameraStream | null>((store) => {
      const ws = store[tokenHash];
      const found = ws?.cameras.find((c) => c.cameraId === cameraId);
      if (!ws || !found) return null;
      found.streamStatus = nextStatus;
      return found;
    });

    if (!cam) {
      res.status(404).json({ error: 'Camera stream not found.' });
      return;
    }
    res.json(cam);
  });

  // 6. Delete camera stream
  router.delete('/cameras/:cameraId', requireDemoAuth, async (req: DemoRequest, res: Response) => {
    const cameraId = req.params.cameraId;
    if (!SAFE_ID_REGEX.test(cameraId)) {
      res.status(400).json({ error: 'Invalid camera ID.' });
      return;
    }

    const tokenHash = req.demoTokenHash!;
    const found = await workspaceStore.mutate<boolean>((store) => {
      const ws = store[tokenHash];
      if (!ws) return false;
      ws.cameras = ws.cameras.filter((c) => c.cameraId !== cameraId);
      ws.company.cameraCount = ws.cameras.length;
      return true;
    });

    if (!found) {
      res.status(404).json({ error: 'Workspace not found.' });
      return;
    }
    res.json({ deleted: true });
  });

  // 7. Record PPE inspection observation
  router.post('/observations', requireDemoAuth, async (req: DemoRequest, res: Response) => {
    const tokenHash = req.demoTokenHash!;
    const cameraId = typeof req.body?.cameraId === 'string' ? req.body.cameraId : '';
    const ppeType = ALLOWED_PPE.includes(req.body?.ppeType)
      ? (req.body.ppeType as PpeType)
      : 'Hardhat';
    const status = req.body?.status === 'violation' ? 'violation' : 'compliant';
    const confidence = Math.min(1, Math.max(0.7, Number(req.body?.confidence ?? 0.92)));
    const workerLabel =
      typeof req.body?.workerLabel === 'string'
        ? req.body.workerLabel.trim().slice(0, 60)
        : 'Operator #18';

    const result = await workspaceStore.mutate<{
      status: number;
      body: PpeObservation | { error: string };
    }>((store) => {
      const ws = store[tokenHash];
      if (!ws) return { status: 404, body: { error: 'Workspace not found.' } };

      const cam = ws.cameras.find((c) => c.cameraId === cameraId);
      if (!cam) return { status: 404, body: { error: 'Camera stream not found.' } };

      const observedAt = new Date().toISOString();
      const obs: PpeObservation = {
        observationId: `obs_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
        companyId: ws.company.companyId,
        ownerUid: ws.company.ownerUid,
        cameraId: cam.cameraId,
        locationName: cam.locationName,
        ppeType,
        status,
        confidence,
        workerLabel,
        weightId: cam.activeWeightId || DEFAULT_WEIGHT_ID,
        weightName: DEFAULT_WEIGHT_NAME,
        feedImageKey: cam.feedImageKey,
        clipDurationSec: 5,
        bboxX: 0.42,
        bboxY: 0.34,
        bboxW: 0.18,
        bboxH: 0.28,
        observedAt,
        monthKey: observedAt.slice(0, 7),
      };

      ws.observations.unshift(obs);
      if (ws.observations.length > MAX_OBS_PER_WORKSPACE) {
        ws.observations.length = MAX_OBS_PER_WORKSPACE;
      }
      cam.ppeComplianceStatus = status === 'violation' ? 'violation' : 'compliant';
      cam.lastCheckedAt = observedAt;
      return { status: 201, body: obs };
    });

    res.status(result.status).json(result.body);
  });

  // 8. Save Intelsense Drive upload metadata + predictions
  router.post('/uploads', requireDemoAuth, async (req: DemoRequest, res: Response) => {
    const tokenHash = req.demoTokenHash!;
    const predictions: MediaPredictionItem[] = Array.isArray(req.body?.predictions)
      ? req.body.predictions
          .filter((p: MediaPredictionItem) => Number(p.confidence) >= 0.7)
          .slice(0, 60)
      : [];

    const record = await workspaceStore.mutate<MediaUploadRecord | null>((store) => {
      const ws = store[tokenHash];
      if (!ws) return null;
      const entry: MediaUploadRecord = {
        uploadId: `upl_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
        companyId: ws.company.companyId,
        ownerUid: ws.company.ownerUid,
        fileName: String(req.body?.fileName || 'upload.mp4').slice(0, 180),
        mimeType: String(req.body?.mimeType || 'video/mp4').slice(0, 80),
        fileSizeBytes: Math.max(0, Number(req.body?.fileSizeBytes || 0)),
        driveFileId: String(req.body?.driveFileId || '').slice(0, 180),
        driveWebViewLink: String(req.body?.driveWebViewLink || '').slice(0, 300),
        expiresAt:
          typeof req.body?.expiresAt === 'string'
            ? req.body.expiresAt
            : new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
        predictions,
        summary: String(req.body?.summary || 'Inspection complete.').slice(0, 500),
        status: 'active',
        createdAt: new Date().toISOString(),
      };
      ws.mediaUploads.unshift(entry);
      if (ws.mediaUploads.length > MAX_UPLOADS_PER_WORKSPACE) {
        ws.mediaUploads.length = MAX_UPLOADS_PER_WORKSPACE;
      }
      return entry;
    });

    if (!record) {
      res.status(404).json({ error: 'Workspace not found.' });
      return;
    }
    res.status(201).json(record);
  });

  // 9. Delete upload record
  router.delete('/uploads/:uploadId', requireDemoAuth, async (req: DemoRequest, res: Response) => {
    const uploadId = req.params.uploadId;
    if (!SAFE_ID_REGEX.test(uploadId)) {
      res.status(400).json({ error: 'Invalid upload ID.' });
      return;
    }

    const tokenHash = req.demoTokenHash!;
    const found = await workspaceStore.mutate<boolean>((store) => {
      const ws = store[tokenHash];
      if (!ws) return false;
      ws.mediaUploads = ws.mediaUploads.filter((u) => u.uploadId !== uploadId);
      return true;
    });

    if (!found) {
      res.status(404).json({ error: 'Workspace not found.' });
      return;
    }
    res.json({ deleted: true });
  });

  // 10. Submit support communication to admin@intelsense.org
  router.post('/communications', requireDemoAuth, async (req: DemoRequest, res: Response) => {
    const tokenHash = req.demoTokenHash!;
    const subject = String(req.body?.subject || '').trim().slice(0, 140);
    const body = String(req.body?.body || '').trim().slice(0, 1500);
    const category = String(req.body?.category || 'support').slice(0, 40) as AdminCommunication['category'];

    if (!subject || !body) {
      res.status(400).json({ error: 'Subject and message body are required.' });
      return;
    }

    const msg = await workspaceStore.mutate<AdminCommunication | null>((store) => {
      const ws = store[tokenHash];
      if (!ws) return null;
      const entry: AdminCommunication = {
        messageId: `msg_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
        companyId: ws.company.companyId,
        senderUid: ws.company.ownerUid,
        senderEmail: ws.company.companyEmail || ws.company.ownerEmail,
        recipientEmail: 'admin@intelsense.org',
        subject,
        category,
        body,
        status: 'open',
        adminReply: '',
        createdAt: new Date().toISOString(),
      };
      ws.communications.unshift(entry);
      if (ws.communications.length > MAX_COMMS_PER_WORKSPACE) {
        ws.communications.length = MAX_COMMS_PER_WORKSPACE;
      }
      return entry;
    });

    if (!msg) {
      res.status(404).json({ error: 'Workspace not found.' });
      return;
    }
    res.status(201).json(msg);
  });

  // --- Intelsense Admin Governance Routes (verified Firebase ID token required + TTL cache) ---
  const requireIntelsenseAdmin = async (
    req: Request,
    res: Response,
    next: NextFunction
  ) => {
    const authHeader = String(req.headers.authorization || '');
    const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!idToken) {
      res.status(401).json({ error: 'Intelsense Admin authentication required.' });
      return;
    }

    const tokenCacheKey = hashToken(idToken);
    if (adminTokenCache.get(tokenCacheKey)) {
      next();
      return;
    }

    const apiKey = getFirebaseApiKey();
    if (!apiKey) {
      res.status(500).json({ error: 'Firebase auth verification is not configured.' });
      return;
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10_000);
    try {
      const lookupRes = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken }),
          signal: controller.signal,
        }
      );
      if (!lookupRes.ok) {
        res.status(401).json({ error: 'Invalid or expired admin session token.' });
        return;
      }

      const data = (await lookupRes.json()) as {
        users?: Array<{ email?: string; emailVerified?: boolean }>;
      };
      const account = data.users?.[0];
      const email = (account?.email || '').trim().toLowerCase();
      if (!account?.emailVerified || !INTELSENSE_ADMIN_EMAILS.has(email)) {
        res.status(403).json({
          error: 'Only Intelsense Admins have governance access across all companies.',
        });
        return;
      }
      adminTokenCache.set(tokenCacheKey, { email });
      next();
    } catch {
      res.status(503).json({ error: 'Unable to verify Intelsense Admin credentials right now.' });
    } finally {
      clearTimeout(timeoutId);
    }
  };

  // List all demo-link company workspaces (no raw tokens or hashes exposed)
  router.get('/admin/overview', requireIntelsenseAdmin, (_req: Request, res: Response) => {
    const store = workspaceStore.getData();
    const companies: Company[] = [];
    const cameras: CameraStream[] = [];
    const observations: PpeObservation[] = [];
    const mediaUploads: MediaUploadRecord[] = [];
    const communications: AdminCommunication[] = [];

    for (const ws of Object.values(store)) {
      const isExpired = Date.now() > new Date(ws.expiresAt).getTime();
      const companyView: Company = {
        ...ws.company,
        accessStatus:
          ws.company.accessStatus === 'suspended'
            ? 'suspended'
            : isExpired
              ? 'expired'
              : ws.company.accessStatus,
      };
      companies.push(companyView);
      cameras.push(...ws.cameras);
      observations.push(...ws.observations);
      mediaUploads.push(...ws.mediaUploads);
      communications.push(...ws.communications);
    }

    res.json({ companies, cameras, observations, mediaUploads, communications });
  });

  // Update demo-link company access / trial duration / quota
  router.patch(
    '/admin/companies/:companyId',
    requireIntelsenseAdmin,
    async (req: Request, res: Response) => {
      const companyId = req.params.companyId;
      if (!SAFE_ID_REGEX.test(companyId)) {
        res.status(400).json({ error: 'Invalid company ID.' });
        return;
      }

      const { accessStatus, trialDurationDays, trialExpiresAt, maxCameras, notes } =
        req.body as {
          accessStatus?: unknown;
          trialDurationDays?: unknown;
          trialExpiresAt?: unknown;
          maxCameras?: unknown;
          notes?: unknown;
        };

      const updated = await workspaceStore.mutate<Company | null>((store) => {
        const entry = Object.values(store).find((ws) => ws.company.companyId === companyId);
        if (!entry) return null;
        if (
          accessStatus === 'active' ||
          accessStatus === 'suspended' ||
          accessStatus === 'expired'
        ) {
          entry.company.accessStatus = accessStatus;
        }
        if (typeof trialDurationDays === 'number' && trialDurationDays >= 1 && trialDurationDays <= 365) {
          entry.company.trialDurationDays = Math.round(trialDurationDays);
        }
        if (typeof trialExpiresAt === 'string' && !Number.isNaN(new Date(trialExpiresAt).getTime())) {
          entry.company.trialExpiresAt = trialExpiresAt;
          entry.expiresAt = trialExpiresAt;
        }
        if (typeof maxCameras === 'number' && maxCameras >= 1 && maxCameras <= 50) {
          entry.company.maxCameras = Math.round(maxCameras);
        }
        if (typeof notes === 'string') {
          entry.company.notes = notes.slice(0, 500);
        }
        return entry.company;
      });

      if (!updated) {
        res.status(404).json({ error: 'Demo company not found.' });
        return;
      }
      res.json(updated);
    }
  );

  // Delete demo-link company and all its workspace data
  router.delete(
    '/admin/companies/:companyId',
    requireIntelsenseAdmin,
    async (req: Request, res: Response) => {
      const companyId = req.params.companyId;
      if (!SAFE_ID_REGEX.test(companyId)) {
        res.status(400).json({ error: 'Invalid company ID.' });
        return;
      }

      const deleted = await workspaceStore.mutate<boolean>((store) => {
        const matchedKey = Object.keys(store).find(
          (key) => store[key].company.companyId === companyId
        );
        if (!matchedKey) return false;
        delete store[matchedKey];
        return true;
      });

      if (!deleted) {
        res.status(404).json({ error: 'Demo company not found.' });
        return;
      }
      res.json({ deleted: true });
    }
  );

  // Configure Detection Model & Required PPE classes on any demo-link camera stream
  router.patch(
    '/admin/cameras/:cameraId',
    requireIntelsenseAdmin,
    async (req: Request, res: Response) => {
      const cameraId = req.params.cameraId;
      if (!SAFE_ID_REGEX.test(cameraId)) {
        res.status(400).json({ error: 'Invalid camera ID.' });
        return;
      }

      const updatedCam = await workspaceStore.mutate<CameraStream | null>((store) => {
        let foundCam: CameraStream | undefined;
        for (const ws of Object.values(store)) {
          const match = ws.cameras.find((c) => c.cameraId === cameraId);
          if (match) {
            foundCam = match;
            break;
          }
        }
        if (!foundCam) return null;
        if (typeof req.body?.activeWeightId === 'string' && req.body.activeWeightId.trim()) {
          foundCam.activeWeightId = req.body.activeWeightId.trim().slice(0, 128);
        }
        if (Array.isArray(req.body?.requiredPpe)) {
          const cleanPpe = req.body.requiredPpe.filter((p: unknown): p is PpeType =>
            ALLOWED_PPE.includes(p as PpeType)
          );
          if (cleanPpe.length > 0) {
            foundCam.requiredPpe = cleanPpe;
          }
        }
        if (
          req.body?.streamStatus === 'online' ||
          req.body?.streamStatus === 'paused' ||
          req.body?.streamStatus === 'offline'
        ) {
          foundCam.streamStatus = req.body.streamStatus;
        }
        foundCam.lastCheckedAt = new Date().toISOString();
        return foundCam;
      });

      if (!updatedCam) {
        res.status(404).json({ error: 'Camera stream not found.' });
        return;
      }
      res.json(updatedCam);
    }
  );

  // Delete a demo-link company's camera stream
  router.delete(
    '/admin/cameras/:cameraId',
    requireIntelsenseAdmin,
    async (req: Request, res: Response) => {
      const cameraId = req.params.cameraId;
      if (!SAFE_ID_REGEX.test(cameraId)) {
        res.status(400).json({ error: 'Invalid camera ID.' });
        return;
      }

      const deleted = await workspaceStore.mutate<boolean>((store) => {
        for (const ws of Object.values(store)) {
          const before = ws.cameras.length;
          ws.cameras = ws.cameras.filter((c) => c.cameraId !== cameraId);
          if (ws.cameras.length !== before) {
            ws.company.cameraCount = ws.cameras.length;
            return true;
          }
        }
        return false;
      });

      if (!deleted) {
        res.status(404).json({ error: 'Camera stream not found.' });
        return;
      }
      res.json({ deleted: true });
    }
  );

  // Delete a demo-link company's observation record
  router.delete(
    '/admin/observations/:observationId',
    requireIntelsenseAdmin,
    async (req: Request, res: Response) => {
      const observationId = req.params.observationId;
      if (!SAFE_ID_REGEX.test(observationId)) {
        res.status(400).json({ error: 'Invalid observation ID.' });
        return;
      }

      const deleted = await workspaceStore.mutate<boolean>((store) => {
        for (const ws of Object.values(store)) {
          const before = ws.observations.length;
          ws.observations = ws.observations.filter((o) => o.observationId !== observationId);
          if (ws.observations.length !== before) {
            return true;
          }
        }
        return false;
      });

      if (!deleted) {
        res.status(404).json({ error: 'Observation not found.' });
        return;
      }
      res.json({ deleted: true });
    }
  );

  // Reply / resolve a demo-link company's support message
  router.patch(
    '/admin/communications/:messageId',
    requireIntelsenseAdmin,
    async (req: Request, res: Response) => {
      const messageId = req.params.messageId;
      if (!SAFE_ID_REGEX.test(messageId)) {
        res.status(400).json({ error: 'Invalid message ID.' });
        return;
      }

      const { status, adminReply } = req.body as { status?: unknown; adminReply?: unknown };
      const updatedMsg = await workspaceStore.mutate<AdminCommunication | null>((store) => {
        let foundMsg: AdminCommunication | undefined;
        for (const ws of Object.values(store)) {
          const match = ws.communications.find((m) => m.messageId === messageId);
          if (match) {
            foundMsg = match;
            break;
          }
        }
        if (!foundMsg) return null;
        if (status === 'open' || status === 'in_review' || status === 'resolved') {
          foundMsg.status = status;
        }
        if (typeof adminReply === 'string') {
          foundMsg.adminReply = adminReply.slice(0, 1500);
        }
        return foundMsg;
      });

      if (!updatedMsg) {
        res.status(404).json({ error: 'Message not found.' });
        return;
      }
      res.json(updatedMsg);
    }
  );

  return router;
}
