import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileVideo,
  Image as ImageIcon,
  ScanEye,
  ShieldAlert,
  Trash2,
  Upload,
} from 'lucide-react';
import { getDriveAccessToken, signInWithGoogleAndDrive } from '../firebase';
import {
  deleteFileFromGoogleDrive,
  extractFramesForPrediction,
  uploadMediaToGoogleDrive,
} from '../services/driveService';
import {
  Company,
  MAX_UPLOAD_BYTES,
  MEDIA_RETENTION_HOURS,
  MediaPredictionItem,
  MediaUploadRecord,
  ModelWeight,
} from '../types';
import { IntelsenseHologram } from './IntelsenseBrand';

interface MediaPredictionPanelProps {
  company: Company | null;
  activeWeight: ModelWeight | null;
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
  uploads,
  onSaveUpload,
  onDeleteUploadRecord,
  onNotify,
}) => {
  const [driveConnected, setDriveConnected] = useState<boolean>(
    Boolean(getDriveAccessToken())
  );
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [latestPredictions, setLatestPredictions] = useState<MediaPredictionItem[]>([]);
  const [latestSummary, setLatestSummary] = useState<string>('');
  const [discardedCount, setDiscardedCount] = useState<number>(0);

  const [isProcessing, setIsProcessing] = useState(false);
  const [stageLabel, setStageLabel] = useState('');
  const [uploadProgress, setUploadProgress] = useState(0);
  const [errorMsg, setErrorMsg] = useState('');

  // Confirmation modal state for deleting from Google Drive (mandatory per Workspace rules)
  const [confirmDeleteItems, setConfirmDeleteItems] = useState<MediaUploadRecord[] | null>(
    null
  );
  const [isDeleting, setIsDeleting] = useState(false);

  const expiredUploads = useMemo(() => {
    const nowMs = Date.now();
    return uploads.filter((u) => new Date(u.expiresAt).getTime() <= nowMs);
  }, [uploads]);

  const handleConnectDrive = async (): Promise<string | null> => {
    setErrorMsg('');
    try {
      const { accessToken } = await signInWithGoogleAndDrive();
      if (accessToken) {
        setDriveConnected(true);
        onNotify('Google Drive connected for 24-hour media uploads.');
        return accessToken;
      }
      setErrorMsg('Google Drive permission was not granted.');
      return null;
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to connect Google Drive.'
      );
      return null;
    }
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
    extractFramesForPrediction(file)
      .then((res) => setPreviewUrl(res.previewDataUrl))
      .catch(() => setPreviewUrl(null));
  };

  const handleUploadAndPredict = async () => {
    if (!selectedFile || !company) return;
    setErrorMsg('');

    let token = getDriveAccessToken();
    if (!token) {
      token = await handleConnectDrive();
      if (!token) return;
    }

    setIsProcessing(true);
    setUploadProgress(0);

    try {
      const expiresAtIso = new Date(
        Date.now() + MEDIA_RETENTION_HOURS * 60 * 60 * 1000
      ).toISOString();

      // 1. Upload <= 50 MB video/image to Google Drive with 1-day expiration metadata
      setStageLabel('Uploading media to Google Drive (24h retention)...');
      let driveResult;
      try {
        driveResult = await uploadMediaToGoogleDrive({
          file: selectedFile,
          companyId: company.companyId,
          expiresAtIso,
          accessToken: token,
          onProgress: (pct) => setUploadProgress(pct),
        });
      } catch (err) {
        if (err instanceof Error && err.message === 'DRIVE_TOKEN_EXPIRED') {
          const refreshed = await handleConnectDrive();
          if (!refreshed) throw new Error('Google Drive authorization expired.');
          token = refreshed;
          driveResult = await uploadMediaToGoogleDrive({
            file: selectedFile,
            companyId: company.companyId,
            expiresAtIso,
            accessToken: token,
            onProgress: (pct) => setUploadProgress(pct),
          });
        } else {
          throw err;
        }
      }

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
            ? `${activeWeight.name} v${activeWeight.version}`
            : 'SafetyVision-YOLOv8x-PPE',
        }),
      });

      const predictJson = await predictRes.json();
      if (!predictRes.ok) {
        throw new Error(predictJson.error || 'Prediction request failed.');
      }

      const predictions: MediaPredictionItem[] = Array.isArray(predictJson.predictions)
        ? predictJson.predictions
        : [];
      const summary = String(predictJson.summary || 'Inspection complete.');
      const discarded = Number(predictJson.discardedBelowThreshold || 0);

      setLatestPredictions(predictions);
      setLatestSummary(summary);
      setDiscardedCount(discarded);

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
        `Uploaded to Google Drive (auto-deletes in 24h) · ${predictions.length} PPE predictions ≥70%`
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

    let token = getDriveAccessToken();
    if (!token) {
      token = await handleConnectDrive();
      if (!token) return;
    }

    setIsDeleting(true);
    setErrorMsg('');
    try {
      for (const item of confirmDeleteItems) {
        if (item.driveFileId) {
          try {
            await deleteFileFromGoogleDrive(item.driveFileId, token);
          } catch (err) {
            if (err instanceof Error && err.message === 'DRIVE_TOKEN_EXPIRED') {
              const refreshed = await handleConnectDrive();
              if (!refreshed) throw new Error('Google Drive authorization expired.');
              token = refreshed;
              await deleteFileFromGoogleDrive(item.driveFileId, token);
            } else {
              throw err;
            }
          }
        }
        await onDeleteUploadRecord(item.uploadId);
      }
      onNotify(
        `Removed ${confirmDeleteItems.length} file(s) from Google Drive and Safety Vision.`
      );
      setConfirmDeleteItems(null);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to delete file(s) from Google Drive.'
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
                Confirm removal to delete expired files from your Google Drive immediately.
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
                Max 50 MB · Stored on Google Drive · Auto-deleted after 1 day · Confidence ≥70%
              </p>
            </div>
          </div>

          {!driveConnected && (
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
              <p className="text-xs text-slate-700 leading-relaxed">
                Connect your Google Drive account to store uploaded inspection videos and
                images with 24-hour automatic retention cleanup.
              </p>
              <button
                type="button"
                onClick={handleConnectDrive}
                className="inline-flex items-center gap-2.5 px-4 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors"
              >
                <svg className="w-4 h-4" viewBox="0 0 48 48" aria-hidden="true">
                  <path
                    fill="#EA4335"
                    d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                  />
                  <path
                    fill="#4285F4"
                    d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                  />
                  <path
                    fill="#34A853"
                    d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                  />
                </svg>
                Sign in with Google Drive
              </button>
            </div>
          )}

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

          <button
            type="button"
            disabled={!selectedFile || isProcessing || !company}
            onClick={handleUploadAndPredict}
            className="w-full py-2.5 px-4 bg-[#0B4DD8] hover:bg-[#083CB0] text-white text-xs font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <ScanEye className="w-4 h-4" />
            {isProcessing
              ? 'Processing Media...'
              : 'Upload to Drive & Run PPE Prediction'}
          </button>

          <p className="text-[11px] text-slate-500 leading-relaxed">
            Uploaded media is saved to your Google Drive for 24 hours and scheduled for
            automatic deletion after 1 day. Only PPE detections with confidence ≥ 70%
            are reported.
          </p>
        </section>

        {/* Right: Prediction Visual Preview */}
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                PPE Prediction Output
              </h3>
              <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                {latestPredictions.length} detection(s) ≥70% confidence
                {discardedCount > 0 ? ` · ${discardedCount} below 70% discarded` : ''}
              </p>
            </div>
            <div className="flex items-center gap-2.5">
              <span className="text-xs font-mono text-[#0B4DD8]">
                {activeWeight ? `${activeWeight.name} v${activeWeight.version}` : 'Safety Vision'}
              </span>
              <IntelsenseHologram size="sm" />
            </div>
          </div>

          <div className="relative aspect-video bg-slate-900 rounded-lg overflow-hidden flex items-center justify-center">
            {previewUrl ? (
              <>
                <img
                  src={previewUrl}
                  alt="Uploaded media preview"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain"
                />
                {latestPredictions.map((pred, idx) => {
                  const isViolation = pred.status === 'violation';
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
                        className={`block -mt-5 px-1.5 py-0.5 text-[10px] font-mono font-semibold text-white w-max ${
                          isViolation ? 'bg-red-600' : 'bg-emerald-600'
                        }`}
                      >
                        {pred.ppeType} · {Math.round(pred.confidence * 100)}%
                      </span>
                    </div>
                  );
                })}
              </>
            ) : (
              <div className="text-center text-slate-400 px-6">
                <FileVideo className="w-8 h-8 mx-auto mb-2 opacity-60" />
                <p className="text-xs">
                  Select an image or video (up to 50 MB) to preview frames and PPE bounding detections.
                </p>
              </div>
            )}
          </div>

          {latestSummary && (
            <p className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-3">
              {latestSummary}
            </p>
          )}

          {latestPredictions.length > 0 && (
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
              {latestPredictions.map((pred, idx) => (
                <div
                  key={`${pred.subject}-${idx}`}
                  className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="flex items-center gap-2">
                    {pred.status === 'violation' ? (
                      <ShieldAlert className="w-4 h-4 text-red-600 shrink-0" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    )}
                    <span className="font-semibold text-slate-900">{pred.ppeType}</span>
                    <span className="text-slate-500">· {pred.subject}</span>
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

      {/* Google Drive Uploaded Media History (1-Day Auto-Delete Queue) */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              Google Drive Uploaded Media (1-Day Auto-Delete)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              {uploads.length} stored file(s) · Automatically flagged for removal after 24 hours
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
            No videos or images uploaded to Google Drive yet.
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
                  <th className="py-2.5 px-4 text-right">Google Drive</th>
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
                          {item.summary}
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
                              Drive
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteItems([item])}
                            title="Delete from Google Drive"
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

      {/* Mandatory User Confirmation Dialog for Google Drive Deletion */}
      {confirmDeleteItems && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-lg bg-red-50 text-red-600 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h4 className="text-base font-semibold text-slate-900">
                  Delete {confirmDeleteItems.length} file(s) from Google Drive?
                </h4>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  This will permanently remove the selected uploaded video/image file(s)
                  from your Google Drive and clear their prediction records. This action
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
                {isDeleting ? 'Deleting from Drive...' : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
