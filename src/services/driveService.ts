import { MAX_UPLOAD_BYTES } from '../types';

export interface DriveUploadResult {
  driveFileId: string;
  driveWebViewLink: string;
  storageTarget?: 'google_drive' | 'intelsense_drive';
}

export async function uploadMediaToIntelsenseDrive(params: {
  file: File;
  companyId: string;
  expiresAtIso: string;
  onProgress?: (pct: number) => void;
}): Promise<DriveUploadResult> {
  if (params.file.size > MAX_UPLOAD_BYTES) {
    throw new Error('File exceeds the 50 MB upload limit.');
  }

  return new Promise<DriveUploadResult>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/intelsense-drive/upload', true);
    xhr.setRequestHeader('Content-Type', params.file.type || 'application/octet-stream');
    xhr.setRequestHeader('X-File-Name', encodeURIComponent(params.file.name));
    xhr.setRequestHeader('X-Company-Id', params.companyId);
    xhr.setRequestHeader('X-Expires-At', params.expiresAtIso);

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && params.onProgress) {
        params.onProgress(Math.min(100, Math.round((ev.loaded / ev.total) * 100)));
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const parsed = JSON.parse(xhr.responseText);
          resolve({
            driveFileId: parsed.driveFileId,
            driveWebViewLink: parsed.driveWebViewLink,
            storageTarget: parsed.storageTarget,
          });
        } catch {
          reject(new Error('Invalid response from Intelsense Drive upload.'));
        }
      } else {
        try {
          const errJson = JSON.parse(xhr.responseText);
          reject(new Error(errJson.error || `Upload failed (${xhr.status})`));
        } catch {
          if (xhr.status === 413) {
            reject(
              new Error(
                'Video file exceeds the server gateway size limit. Try compressing or trimming the clip.'
              )
            );
          } else {
            reject(new Error(`Intelsense Drive upload failed (${xhr.status}).`));
          }
        }
      }
    };

    xhr.onerror = () => reject(new Error('Network error while uploading to Intelsense Drive.'));
    xhr.send(params.file);
  });
}

export async function deleteFileFromIntelsenseDrive(driveFileId: string): Promise<void> {
  const res = await fetch(
    `/api/intelsense-drive/files/${encodeURIComponent(driveFileId)}`,
    { method: 'DELETE' }
  );
  if (!res.ok && res.status !== 404) {
    const msg = await res.text();
    throw new Error(`Failed to remove file from Intelsense Drive (${res.status}): ${msg}`);
  }
}

export async function connectIntelsenseGoogleDrive(
  accessToken: string,
  email: string
): Promise<{ connected: boolean; connectedBy: string }> {
  const res = await fetch('/api/intelsense-drive/connect-google-drive', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ email }),
  });
  if (!res.ok) {
    throw new Error('Unable to link Intelsense Google Drive.');
  }
  return res.json();
}

export async function getIntelsenseDriveStatus(): Promise<{
  googleDriveMirrored: boolean;
  connectedBy: string | null;
}> {
  const res = await fetch('/api/intelsense-drive/status');
  if (!res.ok) return { googleDriveMirrored: false, connectedBy: null };
  return res.json();
}

export interface FrameExtractionResult {
  mediaKind: 'image' | 'video';
  previewDataUrl: string;
  durationSec: number;
  frames: Array<{ mimeType: string; dataBase64: string; timestampSec: number }>;
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });
}

export async function extractFramesForPrediction(file: File): Promise<FrameExtractionResult> {
  if (file.type.startsWith('image/')) {
    const dataUrl = await fileToDataUrl(file);
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Unable to decode uploaded image.'));
      img.src = dataUrl;
    });

    // Resize to max 1280px width for fast multimodal prediction
    const maxW = 1280;
    const scale = img.width > maxW ? maxW / img.width : 1;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    const jpegDataUrl = canvas.toDataURL('image/jpeg', 0.88);
    const base64 = jpegDataUrl.split(',')[1] || '';

    return {
      mediaKind: 'image',
      previewDataUrl: jpegDataUrl,
      durationSec: 0,
      frames: [{ mimeType: 'image/jpeg', dataBase64: base64, timestampSec: 0 }],
    };
  }

  if (file.type.startsWith('video/')) {
    const objectUrl = URL.createObjectURL(file);
    try {
      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.preload = 'metadata';
      video.src = objectUrl;

      await new Promise<void>((resolve, reject) => {
        video.onloadedmetadata = () => resolve();
        video.onerror = () => reject(new Error('Unable to decode uploaded video file.'));
      });

      const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 4;
      const sampleFractions =
        duration <= 2
          ? [0.15, 0.5, 0.85]
          : duration <= 5
            ? [0.08, 0.36, 0.64, 0.92]
            : [0.06, 0.28, 0.5, 0.72, 0.92];
      const frames: Array<{ mimeType: string; dataBase64: string; timestampSec: number }> = [];
      let previewDataUrl = '';

      const canvas = document.createElement('canvas');
      const maxDim = 960;
      const vw = video.videoWidth || 960;
      const vh = video.videoHeight || 540;
      const scale = Math.max(vw, vh) > maxDim ? maxDim / Math.max(vw, vh) : 1;
      canvas.width = Math.max(240, Math.round(vw * scale));
      canvas.height = Math.max(240, Math.round(vh * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable');

      for (const frac of sampleFractions) {
        const targetSec = Math.min(Math.max(0.05, duration * frac), Math.max(0.05, duration - 0.05));
        await new Promise<void>((resolve) => {
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            clearTimeout(seekTimer);
            video.removeEventListener('seeked', finish);
            resolve();
          };
          const seekTimer = setTimeout(finish, 5000);
          video.addEventListener('seeked', finish);
          video.currentTime = targetSec;
        });

        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const jpegDataUrl = canvas.toDataURL('image/jpeg', 0.84);
        if (!previewDataUrl) previewDataUrl = jpegDataUrl;
        const base64 = jpegDataUrl.split(',')[1] || '';
        frames.push({
          mimeType: 'image/jpeg',
          dataBase64: base64,
          timestampSec: Number(targetSec.toFixed(2)),
        });
      }

      return {
        mediaKind: 'video',
        previewDataUrl,
        durationSec: Number(duration.toFixed(2)),
        frames,
      };
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  throw new Error('Unsupported media format. Upload an image (JPG/PNG) or video (MP4/WebM/MOV).');
}
