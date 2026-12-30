import type {
  AdminCommunication,
  CameraStream,
  CommunicationCategory,
  Company,
  MediaPredictionItem,
  MediaUploadRecord,
  PpeObservation,
  PpeType,
} from '../types';

export interface DemoRegistrationResponse {
  token: string;
  maskedLink: string;
  expiresAt: string;
  trialDurationDays: number;
  company: Company;
  emailSent: boolean;
  emailProvider: 'smtp' | 'resend' | 'preview';
  emailSender?: string;
  emailError?: string;
  emailSubject: string;
  emailBodyText: string;
}

export interface DemoWorkspacePayload {
  valid?: boolean;
  company: Company;
  cameras: CameraStream[];
  observations: PpeObservation[];
  mediaUploads: MediaUploadRecord[];
  communications: AdminCommunication[];
  expiresAt: string;
}

const RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);

async function fetchWithResilience(
  url: string,
  init: RequestInit = {},
  options: { timeoutMs?: number; maxRetries?: number } = {}
): Promise<Response> {
  const timeoutMs = options.timeoutMs ?? 20_000;
  const maxRetries = options.maxRetries ?? 0;

  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { ...init, signal: controller.signal });
      if (RETRYABLE_STATUSES.has(res.status) && attempt < maxRetries) {
        const retryAfterHeader = Number(res.headers.get('Retry-After'));
        const baseDelay =
          Number.isFinite(retryAfterHeader) && retryAfterHeader > 0
            ? Math.min(retryAfterHeader * 1000, 5000)
            : 300 * Math.pow(2, attempt);
        const jitter = Math.floor(Math.random() * 200);
        await new Promise((r) => setTimeout(r, baseDelay + jitter));
        continue;
      }
      return res;
    } catch (err) {
      lastErr = err;
      if (attempt < maxRetries) {
        await new Promise((r) =>
          setTimeout(r, 300 * Math.pow(2, attempt) + Math.floor(Math.random() * 200))
        );
        continue;
      }
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr instanceof Error
    ? lastErr
    : new Error('Network request timed out under load. Please retry.');
}

async function parseJsonOrThrow<T>(res: Response, fallbackMsg: string): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || fallbackMsg);
  }
  return data as T;
}

export async function registerDemoCompanyForLink(params: {
  companyName: string;
  companyEmail: string;
  companyWebsite: string;
  businessType: string;
  voluntaryConsent: boolean;
}): Promise<DemoRegistrationResponse> {
  const res = await fetchWithResilience(
    '/api/demo/register',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    },
    { timeoutMs: 30_000, maxRetries: 0 }
  );
  return parseJsonOrThrow<DemoRegistrationResponse>(
    res,
    'Unable to complete 7-day demo registration.'
  );
}

export async function verifyDemoAccessLink(
  token: string
): Promise<DemoWorkspacePayload> {
  const res = await fetchWithResilience(
    '/api/demo/verify-link',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    },
    { timeoutMs: 15_000, maxRetries: 2 }
  );
  return parseJsonOrThrow<DemoWorkspacePayload>(
    res,
    'This 7-day demo access link is invalid or expired.'
  );
}

export async function addDemoCameraStream(
  token: string,
  params: {
    workplace: string;
    zone: string;
    locationName: string;
    rtspUrl: string;
  }
): Promise<CameraStream> {
  const res = await fetch('/api/demo/cameras', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow<CameraStream>(res, 'Unable to connect RTSP stream.');
}

export async function updateDemoCameraStatus(
  token: string,
  cameraId: string,
  streamStatus: 'online' | 'paused' | 'offline'
): Promise<CameraStream> {
  const res = await fetch(`/api/demo/cameras/${encodeURIComponent(cameraId)}`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ streamStatus }),
  });
  return parseJsonOrThrow<CameraStream>(res, 'Unable to update camera status.');
}

export async function deleteDemoCameraStream(
  token: string,
  cameraId: string
): Promise<void> {
  const res = await fetch(`/api/demo/cameras/${encodeURIComponent(cameraId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  await parseJsonOrThrow<{ deleted: boolean }>(res, 'Unable to delete camera stream.');
}

export async function recordDemoObservation(
  token: string,
  params: {
    cameraId: string;
    ppeType: PpeType;
    status: 'compliant' | 'violation';
    confidence: number;
    workerLabel: string;
  }
): Promise<PpeObservation> {
  const res = await fetch('/api/demo/observations', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow<PpeObservation>(res, 'Unable to record PPE observation.');
}

export async function saveDemoMediaUpload(
  token: string,
  params: {
    fileName: string;
    mimeType: string;
    fileSizeBytes: number;
    driveFileId: string;
    driveWebViewLink: string;
    expiresAt: string;
    predictions: MediaPredictionItem[];
    summary: string;
  }
): Promise<MediaUploadRecord> {
  const res = await fetch('/api/demo/uploads', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow<MediaUploadRecord>(res, 'Unable to save upload record.');
}

export async function deleteDemoMediaUpload(
  token: string,
  uploadId: string
): Promise<void> {
  const res = await fetch(`/api/demo/uploads/${encodeURIComponent(uploadId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  await parseJsonOrThrow<{ deleted: boolean }>(res, 'Unable to remove upload record.');
}

export async function sendDemoCommunication(
  token: string,
  params: {
    subject: string;
    category: CommunicationCategory;
    body: string;
  }
): Promise<AdminCommunication> {
  const res = await fetch('/api/demo/communications', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow<AdminCommunication>(res, 'Unable to send support message.');
}

// --- Intelsense Admin Governance API Helpers ---

export interface AdminDemoOverview {
  companies: Company[];
  cameras: CameraStream[];
  observations: PpeObservation[];
  mediaUploads: MediaUploadRecord[];
  communications: AdminCommunication[];
}

export async function fetchAdminDemoOverview(
  idToken: string
): Promise<AdminDemoOverview> {
  const res = await fetchWithResilience(
    '/api/demo/admin/overview',
    { headers: { Authorization: `Bearer ${idToken}` } },
    { timeoutMs: 15_000, maxRetries: 2 }
  );
  return parseJsonOrThrow<AdminDemoOverview>(
    res,
    'Unable to load demo-link companies for governance.'
  );
}

export async function adminUpdateDemoCompany(
  idToken: string,
  companyId: string,
  updates: Partial<
    Pick<
      Company,
      'accessStatus' | 'trialDurationDays' | 'trialExpiresAt' | 'maxCameras' | 'notes'
    >
  >
): Promise<Company> {
  const res = await fetch(`/api/demo/admin/companies/${encodeURIComponent(companyId)}`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(updates),
  });
  return parseJsonOrThrow<Company>(res, 'Unable to update demo company access.');
}

export async function adminDeleteDemoCompany(
  idToken: string,
  companyId: string
): Promise<void> {
  const res = await fetch(`/api/demo/admin/companies/${encodeURIComponent(companyId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${idToken}` },
  });
  await parseJsonOrThrow<{ deleted: boolean }>(res, 'Unable to delete demo company.');
}

export async function adminUpdateDemoCameraConfig(
  idToken: string,
  cameraId: string,
  updates: {
    activeWeightId?: string;
    requiredPpe?: PpeType[];
    streamStatus?: 'online' | 'paused' | 'offline';
  }
): Promise<CameraStream> {
  const res = await fetch(`/api/demo/admin/cameras/${encodeURIComponent(cameraId)}`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(updates),
  });
  return parseJsonOrThrow<CameraStream>(res, 'Unable to update stream configuration.');
}

export async function adminDeleteDemoCamera(
  idToken: string,
  cameraId: string
): Promise<void> {
  const res = await fetch(`/api/demo/admin/cameras/${encodeURIComponent(cameraId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${idToken}` },
  });
  await parseJsonOrThrow<{ deleted: boolean }>(res, 'Unable to delete demo camera.');
}

export async function adminDeleteDemoObservation(
  idToken: string,
  observationId: string
): Promise<void> {
  const res = await fetch(
    `/api/demo/admin/observations/${encodeURIComponent(observationId)}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${idToken}` },
    }
  );
  await parseJsonOrThrow<{ deleted: boolean }>(res, 'Unable to delete demo observation.');
}

export async function adminReplyDemoCommunication(
  idToken: string,
  messageId: string,
  status: 'open' | 'in_review' | 'resolved',
  adminReply: string
): Promise<AdminCommunication> {
  const res = await fetch(
    `/api/demo/admin/communications/${encodeURIComponent(messageId)}`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ status, adminReply }),
    }
  );
  return parseJsonOrThrow<AdminCommunication>(res, 'Unable to reply to demo message.');
}

