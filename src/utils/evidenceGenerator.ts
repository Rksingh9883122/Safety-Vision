import { CCTV_FEED_PRESETS, PpeObservation } from '../types';
import { maskEngineLabel } from './branding';

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = src;
  });
}

function drawDetectionOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  obs: PpeObservation,
  elapsedSec?: number
) {
  const isViolation = obs.status === 'violation';
  const boxColor = isViolation ? '#DC2626' : '#16A34A';
  const jitter = elapsedSec !== undefined ? Math.sin(elapsedSec * 2.8) * 0.006 : 0;

  const x = Math.max(0.04, Math.min(0.85, obs.bboxX + jitter)) * width;
  const y = Math.max(0.08, Math.min(0.82, obs.bboxY + jitter * 0.5)) * height;
  const w = Math.max(0.08, obs.bboxW) * width;
  const h = Math.max(0.12, obs.bboxH) * height;

  // Top Intelsense Royal Blue telemetry HUD strip
  ctx.fillStyle = 'rgba(7, 43, 122, 0.88)';
  ctx.fillRect(0, 0, width, 42);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '600 13px "JetBrains Mono", monospace';
  ctx.fillText(
    `INTELSENSE SAFETY VISION  |  ${obs.locationName.toUpperCase()}  |  MODEL: ${maskEngineLabel(obs.weightName)}`,
    16,
    26
  );

  const timeLabel =
    elapsedSec !== undefined
      ? `REC 00:0${Math.min(5, Math.floor(elapsedSec))}.${String(
          Math.floor((elapsedSec % 1) * 100)
        ).padStart(2, '0')} / 00:05.00`
      : new Date(obs.observedAt).toISOString().replace('T', ' ').slice(0, 19);

  ctx.textAlign = 'right';
  ctx.fillStyle = isViolation ? '#FCA5A5' : '#86EFAC';
  ctx.fillText(timeLabel, width - 16, 26);
  ctx.textAlign = 'left';

  // Bounding box
  ctx.strokeStyle = boxColor;
  ctx.lineWidth = 3;
  ctx.strokeRect(x, y, w, h);

  // Corner ticks
  const tick = 12;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(x, y + tick);
  ctx.lineTo(x, y);
  ctx.lineTo(x + tick, y);
  ctx.moveTo(x + w - tick, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + tick);
  ctx.moveTo(x, y + h - tick);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x + tick, y + h);
  ctx.moveTo(x + w - tick, y + h);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x + w, y + h - tick);
  ctx.stroke();

  // Label banner above bounding box
  const confPct = `${Math.round(obs.confidence * 100)}%`;
  const tagText = `${obs.ppeType} · ${isViolation ? 'VIOLATION' : 'COMPLIANT'} (${confPct})`;
  ctx.font = '600 13px "JetBrains Mono", monospace';
  const textWidth = ctx.measureText(tagText).width;
  const labelY = Math.max(46, y - 28);

  ctx.fillStyle = boxColor;
  ctx.fillRect(x, labelY, textWidth + 16, 24);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(tagText, x + 8, labelY + 16);

  // Intelsense Hologram Security Seal (bottom-right above strip)
  const cx = width - 48;
  const cy = height - 76;
  const holoGrad = ctx.createLinearGradient(cx - 24, cy - 24, cx + 24, cy + 24);
  holoGrad.addColorStop(0, '#60A5FA');
  holoGrad.addColorStop(0.5, '#0B4DD8');
  holoGrad.addColorStop(1, '#22C55E');

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, 26, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(7, 43, 122, 0.72)';
  ctx.fill();
  ctx.lineWidth = 1.8;
  ctx.strokeStyle = holoGrad;
  ctx.stroke();

  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 3) * i - Math.PI / 2;
    const px = cx + 11 * Math.cos(angle);
    const py = cy + 11 * Math.sin(angle);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#93C5FD';
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, cy, 3.2, 0, Math.PI * 2);
  ctx.fillStyle = '#4ADE80';
  ctx.fill();
  ctx.restore();

  // Bottom strip
  ctx.fillStyle = 'rgba(7, 43, 122, 0.85)';
  ctx.fillRect(0, height - 34, width, 34);
  ctx.fillStyle = '#E2E8F0';
  ctx.font = '500 12px "JetBrains Mono", monospace';
  ctx.fillText(
    `OBS ID: ${obs.observationId}  ·  SUBJECT: ${obs.workerLabel}  ·  CLIP: ${obs.clipDurationSec}s  ·  INTELSENSE VERIFIED`,
    16,
    height - 13
  );
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export async function downloadObservationSnapshot(obs: PpeObservation): Promise<void> {
  const preset = CCTV_FEED_PRESETS[obs.feedImageKey] || CCTV_FEED_PRESETS.assembly_floor;
  const canvas = document.createElement('canvas');
  canvas.width = 1280;
  canvas.height = 720;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  try {
    const img = await loadImage(preset.imagePath);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  } catch {
    ctx.fillStyle = '#0F172A';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  drawDetectionOverlay(ctx, canvas.width, canvas.height, obs);

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), 'image/png')
  );
  if (!blob) throw new Error('Failed to render snapshot image');
  triggerDownload(blob, `safety_vision_${obs.observationId}_snapshot.png`);
}

export async function generateObservationClipBlob(
  obs: PpeObservation,
  onProgress?: (pct: number) => void
): Promise<Blob> {
  const preset = CCTV_FEED_PRESETS[obs.feedImageKey] || CCTV_FEED_PRESETS.assembly_floor;
  const canvas = document.createElement('canvas');
  canvas.width = 960;
  canvas.height = 540;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  let img: HTMLImageElement | null = null;
  try {
    img = await loadImage(preset.imagePath);
  } catch {
    img = null;
  }

  if (typeof MediaRecorder === 'undefined' || !canvas.captureStream) {
    // Fallback to annotated snapshot if headless browser lacks MediaRecorder
    if (img) ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    drawDetectionOverlay(ctx, canvas.width, canvas.height, obs, 2.5);
    const fallbackBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/png')
    );
    if (!fallbackBlob) throw new Error('Failed to generate fallback evidence');
    return fallbackBlob;
  }

  const stream = canvas.captureStream(20);
  const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
    ? 'video/webm;codecs=vp9'
    : MediaRecorder.isTypeSupported('video/webm')
      ? 'video/webm'
      : '';

  const recorder = mimeType
    ? new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 1_800_000 })
    : new MediaRecorder(stream);

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  const durationMs = 5000;
  const start = performance.now();

  return new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => {
      const result = new Blob(chunks, { type: mimeType || 'video/webm' });
      resolve(result);
    };
    recorder.onerror = (ev) => {
      reject(ev);
    };

    recorder.start(250);

    const renderFrame = () => {
      const elapsedMs = performance.now() - start;
      const elapsedSec = Math.min(5, elapsedMs / 1000);
      if (onProgress) onProgress(Math.min(100, Math.round((elapsedMs / durationMs) * 100)));

      if (img) {
        // Subtle simulated camera micro-pan for realistic 5s CCTV clip playback
        const zoom = 1.03;
        const panX = Math.sin(elapsedSec * 0.9) * 8;
        ctx.drawImage(
          img,
          -panX - (canvas.width * (zoom - 1)) / 2,
          -(canvas.height * (zoom - 1)) / 2,
          canvas.width * zoom,
          canvas.height * zoom
        );
      } else {
        ctx.fillStyle = '#0F172A';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }

      drawDetectionOverlay(ctx, canvas.width, canvas.height, obs, elapsedSec);

      if (elapsedMs < durationMs) {
        requestAnimationFrame(renderFrame);
      } else {
        if (recorder.state !== 'inactive') {
          recorder.stop();
        }
      }
    };

    requestAnimationFrame(renderFrame);
  });
}

export async function downloadObservationFiveSecondClip(
  obs: PpeObservation,
  onProgress?: (pct: number) => void
): Promise<void> {
  const blob = await generateObservationClipBlob(obs, onProgress);
  const ext = blob.type.includes('png') ? 'png' : 'webm';
  triggerDownload(blob, `safety_vision_${obs.observationId}_5s_clip.${ext}`);
}
