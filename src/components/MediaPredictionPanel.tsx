import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileVideo,
  Image as ImageIcon,
  Pause,
  Play,
  ScanEye,
  ShieldAlert,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  deleteFileFromIntelsenseDrive,
  extractFramesForPrediction,
  uploadMediaToIntelsenseDrive,
} from '../services/driveService';
import {
  Company,
  MAX_UPLOAD_BYTES,
  MEDIA_RETENTION_HOURS,
  MediaPredictionItem,
  MediaUploadRecord,
  ModelWeight,
} from '../types';
import { maskEngineLabel } from '../utils/branding';
import { IntelsenseHologram } from './IntelsenseBrand';

interface MediaPredictionPanelProps {
  company: Company | null;
  activeWeight: ModelWeight | null;
  isAdmin?: boolean;
  uploads: MediaUploadRecord[];
  onSaveUpload: (params: {
    fileName: string;
    mimeType: string;
    fileSizeBytes: number;
    driveFileId: string;
    driveWebViewLink: string;
    expiresAt: string;
    predictions: MediaPredictionItem[];
    summary: string;
  }) => Promise<void>;
  onDeleteUploadRecord: (uploadId: string) => Promise<void>;
  onNotify: (msg: string) => void;
}

export const MediaPredictionPanel: React.FC<MediaPredictionPanelProps> = ({
  company,
  activeWeight,
  isAdmin = false,
  uploads,
  onSaveUpload,
  onDeleteUploadRecord,
  onNotify,
}) => {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [videoDuration, setVideoDuration] = useState<number>(0);
  const [videoCurrentTime, setVideoCurrentTime] = useState<number>(0);
  const [isVideoPlaying, setIsVideoPlaying] = useState<boolean>(false);
  const [isVideoMuted, setIsVideoMuted] = useState<boolean>(true);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const [latestPredictions, setLatestPredictions] = useState<MediaPredictionItem[]>([]);
  const [latestSummary, setLatestSummary] = useState<string>('');
  const [discardedCount, setDiscardedCount] = useState<number>(0);

  const [isProcessing, setIsProcessing] = useState(false);
  const [stageLabel, setStageLabel] = useState('');
  const [uploadProgress, setUploadProgress] = useState(0);
  const [errorMsg, setErrorMsg] = useState('');

  // Confirmation modal state for deleting from Intelsense Drive
  const [confirmDeleteItems, setConfirmDeleteItems] = useState<MediaUploadRecord[] | null>(
    null
  );
  const [isDeleting, setIsDeleting] = useState(false);

  const isSelectedVideo = Boolean(selectedFile?.type.startsWith('video/'));

  // Create and revoke object URL for uploaded video playback
  useEffect(() => {
    if (!selectedFile || !selectedFile.type.startsWith('video/')) {
      setVideoUrl(null);
      setVideoDuration(0);
      setVideoCurrentTime(0);
      setIsVideoPlaying(false);
      return;
    }

    const url = URL.createObjectURL(selectedFile);
    setVideoUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [selectedFile]);

  // Smooth 60fps currentTime sync while the video is playing
  useEffect(() => {
    if (!isSelectedVideo || !isVideoPlaying) return;
    let rafId = 0;
    const tick = () => {
      if (videoRef.current) {
        setVideoCurrentTime(videoRef.current.currentTime);
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isSelectedVideo, isVideoPlaying]);

  // Distinct sorted keyframe timestamps present in the video predictions
  const keyframeTimestamps = useMemo(() => {
    if (!isSelectedVideo || latestPredictions.length === 0) return [];
    const set = new Set<number>();
    for (const p of latestPredictions) {
      set.add(Number((p.frameTimestampSec ?? 0).toFixed(2)));
    }
    return Array.from(set).sort((a, b) => a - b);
  }, [isSelectedVideo, latestPredictions]);

  // Compute active bounding boxes at videoCurrentTime with smooth motion interpolation
  const activeOverlayPredictions = useMemo<MediaPredictionItem[]>(() => {
    if (latestPredictions.length === 0) return [];
    if (!isSelectedVideo || keyframeTimestamps.length <= 1) {
      return latestPredictions;
    }

    const t = videoCurrentTime;
    const byTime = new Map<number, MediaPredictionItem[]>();
    for (const p of latestPredictions) {
      const ts = Number((p.frameTimestampSec ?? 0).toFixed(2));
      const list = byTime.get(ts) || [];
      list.push(p);
      byTime.set(ts, list);
    }

    // Before first keyframe or after last keyframe
    if (t <= keyframeTimestamps[0]) {
      return byTime.get(keyframeTimestamps[0]) || [];
    }
    const lastTs = keyframeTimestamps[keyframeTimestamps.length - 1];
    if (t >= lastTs) {
      return byTime.get(lastTs) || [];
    }

    // Find surrounding keyframes prevTs <= t <= nextTs
    let prevTs = keyframeTimestamps[0];
    let nextTs = lastTs;
    for (let i = 0; i < keyframeTimestamps.length - 1; i++) {
      if (t >= keyframeTimestamps[i] && t <= keyframeTimestamps[i + 1]) {
        prevTs = keyframeTimestamps[i];
        nextTs = keyframeTimestamps[i + 1];
        break;
      }
    }

    const prevList = byTime.get(prevTs) || [];
    const nextList = byTime.get(nextTs) || [];
    const span = Math.max(0.001, nextTs - prevTs);
    const alpha = Math.min(1, Math.max(0, (t - prevTs) / span));

    const trackKey = (item: MediaPredictionItem) =>
      `${item.subject.trim().toLowerCase()}|${item.ppeType}`;

    const nextMap = new Map<string, MediaPredictionItem>();
    for (const item of nextList) {
      nextMap.set(trackKey(item), item);
    }

    const matchedNextKeys = new Set<string>();
    const interpolated: MediaPredictionItem[] = [];

    for (const prevItem of prevList) {
      const key = trackKey(prevItem);
      const nextItem = nextMap.get(key);
      if (nextItem) {
        matchedNextKeys.add(key);
        interpolated.push({
          ...prevItem,
          status: alpha < 0.5 ? prevItem.status : nextItem.status,
          confidence: Number(
            (prevItem.confidence + (nextItem.confidence - prevItem.confidence) * alpha).toFixed(2)
          ),
          bboxX: prevItem.bboxX + (nextItem.bboxX - prevItem.bboxX) * alpha,
          bboxY: prevItem.bboxY + (nextItem.bboxY - prevItem.bboxY) * alpha,
          bboxW: prevItem.bboxW + (nextItem.bboxW - prevItem.bboxW) * alpha,
          bboxH: prevItem.bboxH + (nextItem.bboxH - prevItem.bboxH) * alpha,
          frameTimestampSec: Number(t.toFixed(2)),
        });
      } else if (alpha < 0.5) {
        interpolated.push(prevItem);
      }
    }

    if (alpha >= 0.5) {
      for (const nextItem of nextList) {
        if (!matchedNextKeys.has(trackKey(nextItem))) {
          interpolated.push(nextItem);
        }
      }
    }

    return interpolated;
  }, [latestPredictions, isSelectedVideo, keyframeTimestamps, videoCurrentTime]);

  const expiredUploads = useMemo(() => {
    const nowMs = Date.now();
    return uploads.filter((u) => new Date(u.expiresAt).getTime() <= nowMs);
  }, [uploads]);

  const handleTogglePlay = () => {
    const vid = videoRef.current;
    if (!vid) return;
    if (vid.paused) {
      vid.play().catch(() => {});
    } else {
      vid.pause();
    }
  };

  const handleSeekTo = (sec: number) => {
    const vid = videoRef.current;
    if (!vid) return;
    const clamped = Math.min(Math.max(0, sec), videoDuration || vid.duration || 0);
    vid.currentTime = clamped;
    setVideoCurrentTime(clamped);
  };

  const formatSec = (sec: number) => {
    const safe = Number.isFinite(sec) && sec >= 0 ? sec : 0;
    const mins = Math.floor(safe / 60);
    const rem = (safe % 60).toFixed(1).padStart(4, '0');
    return `${mins}:${rem}`;
  };

  const handleFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    setErrorMsg('');
    setLatestPredictions([]);
    setLatestSummary('');
    setDiscardedCount(0);

    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('image/') && !file.type.startsWith('video/')) {
      setErrorMsg('Please select an image (JPG, PNG, WebP) or video (MP4, WebM, MOV).');
      setSelectedFile(null);
      return;
    }

    if (file.size > MAX_UPLOAD_BYTES) {
      const mb = (file.size / (1024 * 1024)).toFixed(1);
      setErrorMsg(
        `File size (${mb} MB) exceeds the 50 MB limit. Choose a smaller video or image.`
      );
      setSelectedFile(null);
      return;
    }

    setSelectedFile(file);
    if (file.type.startsWith('image/')) {
      extractFramesForPrediction(file)
        .then((res) => setPreviewUrl(res.previewDataUrl))
        .catch(() => setPreviewUrl(null));
    } else {
      setPreviewUrl(null);
    }
  };

  const handleUploadAndPredict = async () => {
    if (!selectedFile) return;
    setErrorMsg('');

    const scopeCompanyId = company?.companyId || 'intelsense-admin';

    setIsProcessing(true);
    setUploadProgress(0);

    try {
      const expiresAtIso = new Date(
        Date.now() + MEDIA_RETENTION_HOURS * 60 * 60 * 1000
      ).toISOString();

      // 1. Automatically save <= 50 MB video/image to Intelsense Drive (24h retention)
      setStageLabel('Saving media to Intelsense Drive (24h retention)...');
      const driveResult = await uploadMediaToIntelsenseDrive({
        file: selectedFile,
        companyId: scopeCompanyId,
        expiresAtIso,
        onProgress: (pct) => setUploadProgress(pct),
      });

      // 2. Extract visual frames & call server-side /api/predict-ppe
      setStageLabel('Running PPE detection prediction (≥70% threshold)...');
      const extracted = await extractFramesForPrediction(selectedFile);
      setPreviewUrl(extracted.previewDataUrl);

      const predictRes = await fetch('/api/predict-ppe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileName: selectedFile.name,
          mediaKind: extracted.mediaKind,
          frames: extracted.frames,
          modelName: activeWeight
            ? `${maskEngineLabel(activeWeight.name)} v${activeWeight.version}`
            : 'Safe Vision PPE',
        }),
      });

      const rawPredictText = await predictRes.text();
      let predictJson: {
        error?: string;
        predictions?: MediaPredictionItem[];
        summary?: string;
        discardedBelowThreshold?: number;
      } = {};
      try {
        predictJson = rawPredictText ? JSON.parse(rawPredictText) : {};
      } catch {
        if (predictRes.status === 504 || predictRes.status === 502) {
          throw new Error(
            'The prediction request timed out at the gateway while processing this video. Please retry.'
          );
        }
        if (predictRes.status === 413) {
          throw new Error(
            'The extracted video frames exceeded the request size limit. Try a shorter clip.'
          );
        }
        throw new Error(
          `The server returned an unexpected response (HTTP ${predictRes.status}). Please retry.`
        );
      }

      if (!predictRes.ok) {
        throw new Error(predictJson.error || `Prediction request failed (${predictRes.status}).`);
      }

      const predictions: MediaPredictionItem[] = Array.isArray(predictJson.predictions)
        ? predictJson.predictions
        : [];
      const summary = String(predictJson.summary || 'Inspection complete.');
      const discarded = Number(predictJson.discardedBelowThreshold || 0);

      setLatestPredictions(predictions);
      setLatestSummary(summary);
      setDiscardedCount(discarded);

      // Restart playing the video from the beginning so live predictions track immediately
      if (extracted.mediaKind === 'video' && videoRef.current) {
        videoRef.current.currentTime = 0;
        setVideoCurrentTime(0);
        videoRef.current.play().catch(() => {});
      }

      // 3. Persist upload & prediction metadata in Firestore
      setStageLabel('Saving prediction results...');
      await onSaveUpload({
        fileName: selectedFile.name,
        mimeType: selectedFile.type,
        fileSizeBytes: selectedFile.size,
        driveFileId: driveResult.driveFileId,
        driveWebViewLink: driveResult.driveWebViewLink,
        expiresAt: expiresAtIso,
        predictions,
        summary,
      });

      onNotify(
        `Saved to Intelsense Drive (auto-deletes in 24h) · ${predictions.length} PPE predictions ≥70%`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Upload or prediction failed.'
      );
    } finally {
      setIsProcessing(false);
      setStageLabel('');
    }
  };

  const executeConfirmedDriveDeletes = async () => {
    if (!confirmDeleteItems || confirmDeleteItems.length === 0) return;

    setIsDeleting(true);
    setErrorMsg('');
    try {
      for (const item of confirmDeleteItems) {
        if (item.driveFileId) {
          await deleteFileFromIntelsenseDrive(item.driveFileId);
        }
        await onDeleteUploadRecord(item.uploadId);
      }
      onNotify(
        `Removed ${confirmDeleteItems.length} file(s) from Intelsense Drive and Safety Vision.`
      );
      setConfirmDeleteItems(null);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to delete file(s) from Intelsense Drive.'
      );
    } finally {
      setIsDeleting(false);
    }
  };

  const formatCountdown = (expiresAtIso: string) => {
    const diffMs = new Date(expiresAtIso).getTime() - Date.now();
    if (diffMs <= 0) return 'Expired (> 24h)';
    const hrs = Math.floor(diffMs / 3600000);
    const mins = Math.floor((diffMs % 3600000) / 60000);
    return `Auto-deletes in ${hrs}h ${mins}m`;
  };

  return (
    <div className="space-y-6">
      {/* Expired 24h Auto-Delete Alert Banner */}
      {expiredUploads.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <Clock className="w-4 h-4 text-amber-700 mt-0.5 shrink-0" />
            <div>
              <p className="text-xs font-semibold text-amber-900">
                {expiredUploads.length} uploaded media file(s) have passed the 1-day (24h) retention window
              </p>
              <p className="text-xs text-amber-800 mt-0.5">
                Confirm removal to clear expired files from Intelsense Drive immediately.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setConfirmDeleteItems(expiredUploads)}
            className="px-3.5 py-2 text-xs font-semibold text-white bg-amber-700 hover:bg-amber-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            Clean {expiredUploads.length} Expired File(s)
          </button>
        </div>
      )}

      {/* Upload & Prediction Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Upload Form */}
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex items-start justify-between gap-3 pb-4 border-b border-slate-100">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Upload Video or Image for Prediction
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Max 50 MB · Automatically saved to Intelsense Drive · Auto-deleted after 1 day
              </p>
            </div>
          </div>

          <label className="block border border-dashed border-slate-300 hover:border-[#0B4DD8] rounded-xl p-6 text-center cursor-pointer transition-colors bg-blue-50/20">
            <Upload className="w-7 h-7 text-[#0B4DD8] mx-auto" />
            <span className="mt-2 block text-sm font-medium text-slate-800">
              {selectedFile ? selectedFile.name : 'Select video or image (max 50 MB)'}
            </span>
            <span className="mt-1 block text-xs text-slate-500 font-mono tabular-nums">
              {selectedFile
                ? `${(selectedFile.size / (1024 * 1024)).toFixed(2)} MB · ${selectedFile.type}`
                : 'MP4, WebM, MOV, JPG, PNG supported'}
            </span>
            <input
              type="file"
              accept="image/*,video/*"
              onChange={handleFileSelected}
              className="hidden"
            />
          </label>

          {isProcessing && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs text-slate-600">
                <span>{stageLabel}</span>
                <span className="font-mono tabular-nums">{uploadProgress}%</span>
              </div>
              <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#0B4DD8] transition-all duration-200"
                  style={{ width: `${Math.max(10, uploadProgress)}%` }}
                />
              </div>
            </div>
          )}

          {errorMsg && (
            <p className="text-xs text-red-600 font-medium">{errorMsg}</p>
          )}

          <div
            role="note"
            className="flex items-start gap-2.5 p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900 leading-relaxed"
          >
            <AlertTriangle className="w-4 h-4 text-amber-700 mt-0.5 shrink-0" />
            <p>
              <strong className="font-semibold">Acceptable Use Notice:</strong> Uploading
              obscene, inappropriate, unlawful, or non-workplace-related images or videos
              is strictly prohibited. Any violation may result in immediate account
              suspension and punitive action.
            </p>
          </div>

          <button
            type="button"
            disabled={!selectedFile || isProcessing}
            onClick={handleUploadAndPredict}
            className="w-full py-2.5 px-4 bg-[#0B4DD8] hover:bg-[#083CB0] text-white text-xs font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed"
          >
            <ScanEye className="w-4 h-4" />
            {isProcessing
              ? 'Processing Media...'
              : 'Upload to Intelsense Drive & Run PPE Prediction'}
          </button>

          <p className="text-[11px] text-slate-500 leading-relaxed">
            Uploaded media is automatically saved to Intelsense Drive for 24 hours and
            deleted after 1 day — no separate Drive sign-in required.
          </p>
        </section>

        {/* Right: Live Video / Image Prediction Preview */}
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                PPE Prediction Output
              </h3>
              <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                {isSelectedVideo && latestPredictions.length > 0
                  ? `${activeOverlayPredictions.length} active on frame · ${latestPredictions.length} total ≥70%`
                  : `${latestPredictions.length} detection(s) ≥70% confidence`}
                {discardedCount > 0 ? ` · ${discardedCount} below 70% discarded` : ''}
              </p>
            </div>
            <div className="flex items-center gap-2.5">
              {isAdmin && (
                <span className="text-xs font-mono text-[#0B4DD8]">
                  {activeWeight
                    ? `${maskEngineLabel(activeWeight.name)} v${activeWeight.version}`
                    : 'Safe Vision'}
                </span>
              )}
              <IntelsenseHologram size="sm" />
            </div>
          </div>

          <div className="bg-slate-900 rounded-lg overflow-hidden">
            <div className="relative min-h-[280px] max-h-[440px] flex items-center justify-center overflow-hidden">
              {isSelectedVideo && videoUrl ? (
                <div className="relative inline-flex max-w-full max-h-[420px] items-center justify-center">
                  <video
                    ref={videoRef}
                    src={videoUrl}
                    autoPlay
                    loop
                    muted={isVideoMuted}
                    playsInline
                    onLoadedMetadata={(e) => {
                      const v = e.currentTarget;
                      setVideoDuration(Number.isFinite(v.duration) ? v.duration : 0);
                      v.play().catch(() => {});
                    }}
                    onPlay={() => setIsVideoPlaying(true)}
                    onPause={() => setIsVideoPlaying(false)}
                    onTimeUpdate={(e) => setVideoCurrentTime(e.currentTarget.currentTime)}
                    onClick={handleTogglePlay}
                    className="block max-w-full max-h-[420px] w-auto h-auto object-contain cursor-pointer"
                  />

                  {/* Live Time-Synced PPE Bounding Boxes directly over the playing video */}
                  {activeOverlayPredictions.map((pred, idx) => {
                    const isViolation = pred.status === 'violation';
                    const shortLabel =
                      pred.ppeType === 'High-Vis Vest'
                        ? 'Vest'
                        : pred.ppeType === 'Safety Goggles'
                          ? 'Goggles'
                          : pred.ppeType === 'Safety Boots'
                            ? 'Boots'
                            : pred.ppeType;
                    const displayLabel = isViolation ? `No ${shortLabel}` : shortLabel;
                    const alignRight = pred.bboxX > 0.65;
                    const placeBelow = pred.bboxY < 0.08;
                    const nearbyEarlier = activeOverlayPredictions
                      .slice(0, idx)
                      .filter(
                        (other) =>
                          Math.abs(other.bboxX - pred.bboxX) < 0.28 &&
                          Math.abs(other.bboxY - pred.bboxY) < 0.09
                      ).length;
                    return (
                      <div
                        key={`${pred.subject}-${pred.ppeType}-${idx}`}
                        className={`absolute border-2 pointer-events-none ${
                          isViolation ? 'border-red-500' : 'border-emerald-400'
                        }`}
                        style={{
                          left: `${pred.bboxX * 100}%`,
                          top: `${pred.bboxY * 100}%`,
                          width: `${pred.bboxW * 100}%`,
                          height: `${pred.bboxH * 100}%`,
                        }}
                      >
                        <span
                          className={`absolute z-10 ${alignRight ? 'right-0' : 'left-0'} ${
                            placeBelow ? 'top-full mt-0.5' : 'bottom-full mb-0.5'
                          } px-1 py-px text-[10px] leading-tight font-mono font-semibold text-white whitespace-nowrap rounded-xs shadow-xs ${
                            isViolation ? 'bg-red-600/95' : 'bg-[#0E7A20]/95'
                          }`}
                          style={
                            nearbyEarlier > 0
                              ? {
                                  transform: `translateY(${placeBelow ? nearbyEarlier * 18 : -nearbyEarlier * 18}px)`,
                                }
                              : undefined
                          }
                        >
                          {displayLabel} {Math.round(pred.confidence * 100)}%
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : previewUrl ? (
                <div className="relative inline-flex max-w-full max-h-[420px] items-center justify-center">
                  <img
                    src={previewUrl}
                    alt="Uploaded media preview"
                    referrerPolicy="no-referrer"
                    className="block max-w-full max-h-[420px] w-auto h-auto object-contain"
                  />
                  {activeOverlayPredictions.map((pred, idx) => {
                    const isViolation = pred.status === 'violation';
                    const shortLabel =
                      pred.ppeType === 'High-Vis Vest'
                        ? 'Vest'
                        : pred.ppeType === 'Safety Goggles'
                          ? 'Goggles'
                          : pred.ppeType === 'Safety Boots'
                            ? 'Boots'
                            : pred.ppeType;
                    const displayLabel = isViolation ? `No ${shortLabel}` : shortLabel;
                    const alignRight = pred.bboxX > 0.65;
                    const placeBelow = pred.bboxY < 0.08;
                    const nearbyEarlier = activeOverlayPredictions
                      .slice(0, idx)
                      .filter(
                        (other) =>
                          Math.abs(other.bboxX - pred.bboxX) < 0.28 &&
                          Math.abs(other.bboxY - pred.bboxY) < 0.09
                      ).length;
                    return (
                      <div
                        key={`${pred.ppeType}-${idx}`}
                        className={`absolute border-2 pointer-events-none ${
                          isViolation ? 'border-red-500' : 'border-emerald-400'
                        }`}
                        style={{
                          left: `${pred.bboxX * 100}%`,
                          top: `${pred.bboxY * 100}%`,
                          width: `${pred.bboxW * 100}%`,
                          height: `${pred.bboxH * 100}%`,
                        }}
                      >
                        <span
                          className={`absolute z-10 ${alignRight ? 'right-0' : 'left-0'} ${
                            placeBelow ? 'top-full mt-0.5' : 'bottom-full mb-0.5'
                          } px-1 py-px text-[10px] leading-tight font-mono font-semibold text-white whitespace-nowrap rounded-xs shadow-xs ${
                            isViolation ? 'bg-red-600/95' : 'bg-[#0E7A20]/95'
                          }`}
                          style={
                            nearbyEarlier > 0
                              ? {
                                  transform: `translateY(${placeBelow ? nearbyEarlier * 18 : -nearbyEarlier * 18}px)`,
                                }
                              : undefined
                          }
                        >
                          {displayLabel} {Math.round(pred.confidence * 100)}%
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="text-center text-slate-400 px-6 py-16">
                  <FileVideo className="w-8 h-8 mx-auto mb-2 opacity-60" />
                  <p className="text-xs">
                    Select an image or video (up to 50 MB) to play live and overlay PPE bounding detections.
                  </p>
                </div>
              )}
            </div>

            {/* Video Playback Controls + Keyframe Scrubber */}
            {isSelectedVideo && videoUrl && (
              <div className="px-4 py-2.5 bg-[#072B7A] border-t border-blue-900/60 flex items-center gap-3 text-white">
                <button
                  type="button"
                  onClick={handleTogglePlay}
                  aria-label={isVideoPlaying ? 'Pause video' : 'Play video'}
                  className="p-1.5 rounded-md bg-[#0B4DD8] hover:bg-blue-600 transition-colors shrink-0"
                >
                  {isVideoPlaying ? (
                    <Pause className="w-3.5 h-3.5" />
                  ) : (
                    <Play className="w-3.5 h-3.5" />
                  )}
                </button>

                <span className="text-[11px] font-mono tabular-nums text-blue-100 whitespace-nowrap shrink-0">
                  {formatSec(videoCurrentTime)} / {formatSec(videoDuration)}
                </span>

                <div className="relative flex-1 flex items-center">
                  <input
                    type="range"
                    min={0}
                    max={videoDuration || 1}
                    step={0.05}
                    value={Math.min(videoCurrentTime, videoDuration || 1)}
                    onChange={(e) => handleSeekTo(Number(e.target.value))}
                    aria-label="Seek video timeline"
                    className="w-full h-1.5 accent-emerald-400 cursor-pointer"
                  />
                  {/* Detection keyframe markers on the timeline */}
                  {videoDuration > 0 &&
                    keyframeTimestamps.map((ts) => (
                      <span
                        key={ts}
                        title={`Analyzed keyframe at ${ts}s`}
                        className="absolute top-1/2 -translate-y-1/2 w-1.5 h-3 bg-emerald-400/90 rounded-full pointer-events-none"
                        style={{ left: `${Math.min(99, (ts / videoDuration) * 100)}%` }}
                      />
                    ))}
                </div>

                <button
                  type="button"
                  onClick={() => setIsVideoMuted((prev) => !prev)}
                  aria-label={isVideoMuted ? 'Unmute video' : 'Mute video'}
                  className="p-1.5 rounded-md text-blue-100 hover:bg-blue-800/70 transition-colors shrink-0"
                >
                  {isVideoMuted ? (
                    <VolumeX className="w-3.5 h-3.5" />
                  ) : (
                    <Volume2 className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            )}
          </div>

          {latestSummary && (
            <p className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-3">
              {maskEngineLabel(latestSummary)}
            </p>
          )}

          {latestPredictions.length > 0 && (
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg max-h-60 overflow-y-auto">
              {latestPredictions.map((pred, idx) => (
                <div
                  key={`${pred.subject}-${pred.frameTimestampSec}-${idx}`}
                  onClick={
                    isSelectedVideo
                      ? () => handleSeekTo(pred.frameTimestampSec || 0)
                      : undefined
                  }
                  className={`px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs ${
                    isSelectedVideo ? 'cursor-pointer hover:bg-blue-50/50 transition-colors' : ''
                  }`}
                >
                  <div className="flex items-center gap-2">
                    {pred.status === 'violation' ? (
                      <ShieldAlert className="w-4 h-4 text-red-600 shrink-0" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4 text-[#0E7A20] shrink-0" />
                    )}
                    <span className="font-semibold text-slate-900">{pred.ppeType}</span>
                    <span className="text-slate-500">· {pred.subject}</span>
                    {isSelectedVideo && (
                      <span className="font-mono text-[11px] text-[#0B4DD8]">
                        @ {pred.frameTimestampSec.toFixed(1)}s
                      </span>
                    )}
                    {pred.notes && <span className="text-slate-500">— {pred.notes}</span>}
                  </div>
                  <span className="font-mono tabular-nums font-semibold text-slate-800">
                    {Math.round(pred.confidence * 100)}%
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Intelsense Drive Uploaded Media History (1-Day Auto-Delete Queue) */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              Intelsense Drive Uploaded Media (1-Day Auto-Delete)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              {uploads.length} stored file(s) · Automatically deleted from Intelsense Drive after 24 hours
            </p>
          </div>
          {expiredUploads.length > 0 && (
            <button
              type="button"
              onClick={() => setConfirmDeleteItems(expiredUploads)}
              className="px-3 py-1.5 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 rounded-lg transition-colors"
            >
              Delete {expiredUploads.length} Expired
            </button>
          )}
        </div>

        {uploads.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">
            No videos or images uploaded to Intelsense Drive yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-100 text-[11px] font-medium text-slate-500 bg-slate-50/70">
                  <th className="py-2.5 px-4">File</th>
                  <th className="py-2.5 px-4 text-right">Size</th>
                  <th className="py-2.5 px-4">PPE Predictions (≥70%)</th>
                  <th className="py-2.5 px-4">1-Day Retention</th>
                  <th className="py-2.5 px-4 text-right">Intelsense Drive</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {uploads.map((item) => {
                  const isExpired =
                    new Date(item.expiresAt).getTime() <= Date.now();
                  const violations = item.predictions.filter(
                    (p) => p.status === 'violation'
                  ).length;
                  return (
                    <tr key={item.uploadId} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2 font-medium text-slate-900">
                          {item.mimeType.startsWith('video/') ? (
                            <FileVideo className="w-4 h-4 text-[#0B4DD8] shrink-0" />
                          ) : (
                            <ImageIcon className="w-4 h-4 text-[#0B4DD8] shrink-0" />
                          )}
                          <span className="truncate max-w-[220px]">{item.fileName}</span>
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5 truncate max-w-[280px]">
                          {maskEngineLabel(item.summary)}
                        </p>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {(item.fileSizeBytes / (1024 * 1024)).toFixed(2)} MB
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {item.predictions.length} total ·{' '}
                        <span className={violations > 0 ? 'text-red-600 font-semibold' : 'text-[#0E7A20]'}>
                          {violations} violation
                        </span>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className={`font-mono tabular-nums font-medium ${
                            isExpired ? 'text-red-700' : 'text-slate-600'
                          }`}
                        >
                          {formatCountdown(item.expiresAt)}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          {item.driveWebViewLink && (
                            <a
                              href={item.driveWebViewLink}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#0B4DD8] bg-blue-50 hover:bg-blue-100 rounded-md"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                              View
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteItems([item])}
                            title="Delete from Intelsense Drive"
                            className="p-1.5 text-slate-400 hover:text-red-600 rounded transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Mandatory User Confirmation Dialog for Intelsense Drive Deletion */}
      {confirmDeleteItems && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-lg bg-red-50 text-red-600 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h4 className="text-base font-semibold text-slate-900">
                  Delete {confirmDeleteItems.length} file(s) from Intelsense Drive?
                </h4>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  This will permanently remove the selected uploaded video/image file(s)
                  from Intelsense Drive and clear their prediction records. This action
                  cannot be undone.
                </p>
                <ul className="mt-2.5 space-y-1 text-xs font-mono text-slate-700 max-h-28 overflow-y-auto">
                  {confirmDeleteItems.map((it) => (
                    <li key={it.uploadId} className="truncate">
                      · {it.fileName}
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="pt-2 flex items-center justify-end gap-3">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setConfirmDeleteItems(null)}
                className="px-4 py-2 text-xs font-medium text-slate-600 hover:text-slate-900"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={executeConfirmedDriveDeletes}
                className="px-4 py-2 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg disabled:opacity-50"
              >
                {isDeleting ? 'Deleting...' : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
