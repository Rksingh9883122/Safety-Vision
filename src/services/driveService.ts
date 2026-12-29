import { MAX_UPLOAD_BYTES } from '../types';

export interface DriveUploadResult {
  driveFileId: string;
  driveWebViewLink: string;
}

export async function uploadMediaToGoogleDrive(params: {
  file: File;
  companyId: string;
  expiresAtIso: string;
  accessToken: string;
  onProgress?: (pct: number) => void;
}): Promise<DriveUploadResult> {
  if (params.file.size > MAX_UPLOAD_BYTES) {
    throw new Error('File exceeds the 50 MB upload limit.');
  }

  const metadata = {
    name: `[SafetyVision-24h] ${params.file.name}`,
    mimeType: params.file.type || 'application/octet-stream',
    description: `Uploaded via Safety Vision for PPE prediction. Auto-delete scheduled after 1 day (${params.expiresAtIso}).`,
    appProperties: {
      safetyVisionApp: 'true',
      companyId: params.companyId,
      expiresAt: params.expiresAtIso,
    },
  };

  // Step 1: Initiate resumable upload session (supports up to 50 MB cleanly)
  const initRes = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': params.file.type || 'application/octet-stream',
        'X-Upload-Content-Length': String(params.file.size),
      },
      body: JSON.stringify(metadata),
    }
  );

  if (initRes.status === 401) {
    throw new Error('DRIVE_TOKEN_EXPIRED');
  }
  if (!initRes.ok) {
    const errBody = await initRes.text();
    throw new Error(`Google Drive upload initiation failed (${initRes.status}): ${errBody}`);
  }

  const uploadUrl = initRes.headers.get('Location');
  if (!uploadUrl) {
    throw new Error('Google Drive did not return a resumable upload location.');
  }

  // Step 2: Stream file bytes via XHR so we get real upload progress
  const uploaded = await new Promise<{ id: string; webViewLink?: string }>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', uploadUrl, true);
    xhr.setRequestHeader('Content-Type', params.file.type || 'application/octet-stream');

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && params.onProgress) {
        params.onProgress(Math.min(100, Math.round((ev.loaded / ev.total) * 100)));
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText));
        } catch {
          reject(new Error('Invalid JSON response from Google Drive upload.'));
        }
      } else if (xhr.status === 401) {
        reject(new Error('DRIVE_TOKEN_EXPIRED'));
      } else {
        reject(new Error(`Google Drive upload failed (${xhr.status}): ${xhr.responseText}`));
      }
    };

    xhr.onerror = () => reject(new Error('Network error during Google Drive upload.'));
    xhr.send(params.file);
  });

  return {
    driveFileId: uploaded.id,
    driveWebViewLink:
      uploaded.webViewLink || `https://drive.google.com/file/d/${uploaded.id}/view`,
  };
}

export async function deleteFileFromGoogleDrive(
  driveFileId: string,
  accessToken: string
): Promise<void> {
  const res = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveFileId)}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (res.status === 401) {
    throw new Error('DRIVE_TOKEN_EXPIRED');
  }
  // 404 means already deleted on Drive
  if (!res.ok && res.status !== 404) {
    const msg = await res.text();
    throw new Error(`Failed to delete file from Google Drive (${res.status}): ${msg}`);
  }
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
        duration <= 2 ? [0.15, 0.5, 0.85] : [0.06, 0.24, 0.42, 0.6, 0.78, 0.94];
      const frames: Array<{ mimeType: string; dataBase64: string; timestampSec: number }> = [];
      let previewDataUrl = '';

      const canvas = document.createElement('canvas');
      const maxDim = 768;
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
          const onSeeked = () => {
            video.removeEventListener('seeked', onSeeked);
            resolve();
          };
          video.addEventListener('seeked', onSeeked);
          video.currentTime = targetSec;
        });

        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const jpegDataUrl = canvas.toDataURL('image/jpeg', 0.82);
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
