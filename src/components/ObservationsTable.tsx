import React, { useMemo, useState } from 'react';
import {
  Download,
  Film,
  Image as ImageIcon,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  CCTV_FEED_PRESETS,
  MIN_DETECTION_CONFIDENCE,
  PPE_TYPES,
  PpeObservation,
  PpeType,
} from '../types';
import { maskEngineLabel } from '../utils/branding';
import {
  downloadObservationFiveSecondClip,
  downloadObservationSnapshot,
  generateObservationClipBlob,
} from '../utils/evidenceGenerator';

interface ObservationsTableProps {
  observations: PpeObservation[];
  isAdmin: boolean;
  onDeleteObservation?: (observationId: string) => Promise<void>;
}

export const ObservationsTable: React.FC<ObservationsTableProps> = ({
  observations,
  isAdmin,
  onDeleteObservation,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [ppeFilter, setPpeFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'compliant' | 'violation'>('all');
  const [activeObs, setActiveObs] = useState<PpeObservation | null>(null);
  const [busyClipId, setBusyClipId] = useState<string | null>(null);
  const [clipProgress, setClipProgress] = useState<number>(0);
  const [previewVideoUrl, setPreviewVideoUrl] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return observations.filter((obs) => {
      if (obs.confidence < MIN_DETECTION_CONFIDENCE) return false;
      if (ppeFilter !== 'all' && obs.ppeType !== (ppeFilter as PpeType)) return false;
      if (statusFilter !== 'all' && obs.status !== statusFilter) return false;
      if (!q) return true;
      return (
        obs.locationName.toLowerCase().includes(q) ||
        obs.ppeType.toLowerCase().includes(q) ||
        obs.workerLabel.toLowerCase().includes(q) ||
        obs.observationId.toLowerCase().includes(q)
      );
    });
  }, [observations, ppeFilter, statusFilter, searchTerm]);

  const handleDownloadSnapshot = async (obs: PpeObservation) => {
    await downloadObservationSnapshot(obs);
  };

  const handleDownloadClip = async (obs: PpeObservation) => {
    setBusyClipId(obs.observationId);
    setClipProgress(0);
    try {
      await downloadObservationFiveSecondClip(obs, (pct) => setClipProgress(pct));
    } finally {
      setBusyClipId(null);
      setClipProgress(0);
    }
  };

  const handlePreviewModal = async (obs: PpeObservation) => {
    if (previewVideoUrl) {
      URL.revokeObjectURL(previewVideoUrl);
      setPreviewVideoUrl(null);
    }
    setActiveObs(obs);
  };

  const handleGeneratePreviewClip = async (obs: PpeObservation) => {
    setBusyClipId(obs.observationId);
    setClipProgress(0);
    try {
      const blob = await generateObservationClipBlob(obs, (pct) => setClipProgress(pct));
      if (blob.type.includes('video')) {
        const url = URL.createObjectURL(blob);
        setPreviewVideoUrl(url);
      }
    } finally {
      setBusyClipId(null);
      setClipProgress(0);
    }
  };

  const closeModal = () => {
    if (previewVideoUrl) {
      URL.revokeObjectURL(previewVideoUrl);
      setPreviewVideoUrl(null);
    }
    setActiveObs(null);
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      {/* Toolbar */}
      <div className="p-5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-base font-semibold text-slate-900">
            PPE Observations &amp; Evidence Clips
          </h3>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            {filtered.length} observations (≥70% confidence) · 5-second clip &amp; image downloads
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Filter location or subject..."
              className="pl-8 pr-3 py-1.5 text-xs border border-slate-200 rounded-lg w-48 focus-visible:outline-2 focus-visible:outline-[#0B4DD8]"
            />
          </div>

          <select
            aria-label="Filter by PPE type"
            value={ppeFilter}
            onChange={(e) => setPpeFilter(e.target.value)}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg"
          >
            <option value="all">All PPE Classes</option>
            {PPE_TYPES.map((ppe) => (
              <option key={ppe} value={ppe}>
                {ppe}
              </option>
            ))}
          </select>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(['all', 'compliant', 'violation'] as const).map((status) => (
              <button
                key={status}
                type="button"
                onClick={() => setStatusFilter(status)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md capitalize transition-colors whitespace-nowrap shrink-0 ${
                  statusFilter === status
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {status}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Table */}
      <div className="overflow-x-auto">
        {filtered.length === 0 ? (
          <div className="py-12 px-6 text-center text-sm text-slate-500">
            No PPE observations match the selected filters.
          </div>
        ) : (
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-100 text-[11px] font-medium text-slate-500 bg-slate-50/70">
                <th className="py-2.5 px-4">Timestamp</th>
                <th className="py-2.5 px-4">Location Stream</th>
                <th className="py-2.5 px-4">PPE Class</th>
                <th className="py-2.5 px-4">Status</th>
                <th className="py-2.5 px-4 text-right">Confidence</th>
                {isAdmin && <th className="py-2.5 px-4">Weights Model</th>}
                <th className="py-2.5 px-4 text-right">Evidence Downloads</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {filtered.map((obs) => {
                const isBusy = busyClipId === obs.observationId;
                return (
                  <tr
                    key={obs.observationId}
                    className="hover:bg-slate-50/80 transition-colors"
                  >
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {new Date(obs.observedAt).toLocaleString([], {
                        month: 'short',
                        day: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </td>
                    <td className="py-3 px-4 font-medium text-slate-800 whitespace-nowrap">
                      {obs.locationName}
                    </td>
                    <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                      {obs.ppeType} · <span className="text-slate-500">{obs.workerLabel}</span>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span
                        className={`font-semibold ${
                          obs.status === 'violation' ? 'text-red-700' : 'text-emerald-700'
                        }`}
                      >
                        {obs.status === 'violation' ? 'Violation' : 'Compliant'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {Math.round(obs.confidence * 100)}%
                    </td>
                    {isAdmin && (
                      <td className="py-3 px-4 font-mono text-slate-500 whitespace-nowrap max-w-[160px] truncate">
                        {maskEngineLabel(obs.weightName)}
                      </td>
                    )}
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handlePreviewModal(obs)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#0B4DD8] bg-blue-50 hover:bg-blue-100 rounded-md transition-colors whitespace-nowrap shrink-0"
                        >
                          <Film className="w-3.5 h-3.5" />
                          Inspect
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleDownloadClip(obs)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors disabled:opacity-60 whitespace-nowrap shrink-0"
                        >
                          <Download className="w-3.5 h-3.5" />
                          {isBusy ? `5s Clip (${clipProgress}%)` : '5s Clip'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadSnapshot(obs)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0"
                        >
                          <ImageIcon className="w-3.5 h-3.5" />
                          Image
                        </button>
                        {isAdmin && onDeleteObservation && (
                          <button
                            type="button"
                            onClick={() => onDeleteObservation(obs.observationId)}
                            title="Delete observation (Intelsense Admin)"
                            className="p-1.5 text-slate-400 hover:text-red-600 rounded transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Evidence Preview & 5-Second Clip Modal */}
      {activeObs && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h4 className="text-base font-semibold text-slate-900">
                  Observation Evidence · {activeObs.ppeType}
                </h4>
                <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                  {activeObs.locationName} · {new Date(activeObs.observedAt).toLocaleString()}
                </p>
              </div>
              <button
                type="button"
                onClick={closeModal}
                className="p-1.5 text-slate-500 hover:text-slate-800 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div className="relative aspect-video bg-slate-900 rounded-lg overflow-hidden">
                {previewVideoUrl ? (
                  <video
                    src={previewVideoUrl}
                    controls
                    autoPlay
                    loop
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <>
                    <img
                      src={
                        (
                          CCTV_FEED_PRESETS[activeObs.feedImageKey] ||
                          CCTV_FEED_PRESETS.assembly_floor
                        ).imagePath
                      }
                      alt={activeObs.locationName}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                    <div
                      className={`absolute border-2 ${
                        activeObs.status === 'violation'
                          ? 'border-red-500'
                          : 'border-emerald-400'
                      }`}
                      style={{
                        left: `${activeObs.bboxX * 100}%`,
                        top: `${activeObs.bboxY * 100}%`,
                        width: `${activeObs.bboxW * 100}%`,
                        height: `${activeObs.bboxH * 100}%`,
                      }}
                    >
                      <span
                        className={`block -mt-5 px-1.5 py-0.5 text-[10px] font-mono font-semibold text-white w-max ${
                          activeObs.status === 'violation'
                            ? 'bg-red-600'
                            : 'bg-emerald-600'
                        }`}
                      >
                        {activeObs.ppeType} · {Math.round(activeObs.confidence * 100)}%
                      </span>
                    </div>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
                <div className="font-mono tabular-nums">
                  Subject: {activeObs.workerLabel}
                  {isAdmin ? ` · Model: ${maskEngineLabel(activeObs.weightName)}` : ''} · Clip:{' '}
                  {activeObs.clipDurationSec}s
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {!previewVideoUrl && (
                    <button
                      type="button"
                      disabled={busyClipId === activeObs.observationId}
                      onClick={() => handleGeneratePreviewClip(activeObs)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#072B7A] bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors"
                    >
                      <Film className="w-3.5 h-3.5" />
                      {busyClipId === activeObs.observationId
                        ? `Rendering 5s Clip (${clipProgress}%)`
                        : 'Play 5s Clip'}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busyClipId === activeObs.observationId}
                    onClick={() => handleDownloadClip(activeObs)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#0B4DD8] hover:bg-[#083CB0] rounded-lg transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download 5s Clip
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownloadSnapshot(activeObs)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
                  >
                    <ImageIcon className="w-3.5 h-3.5" />
                    Download Snapshot
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
