import React, { useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Pause,
  Play,
  Plus,
  ScanEye,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import {
  CameraStream,
  CCTV_FEED_PRESETS,
  Company,
  ModelWeight,
  PPE_TYPES,
  PpeType,
} from '../types';
import { maskEngineLabel } from '../utils/branding';
import { IntelsenseHologram } from './IntelsenseBrand';

interface RtspMonitorGridProps {
  company: Company | null;
  cameras: CameraStream[];
  weights: ModelWeight[];
  isAdmin: boolean;
  onAddCamera: (params: {
    workplace: string;
    zone: string;
    locationName: string;
    rtspUrl: string;
    requiredPpe?: PpeType[];
    activeWeightId?: string;
  }) => Promise<void>;
  onUpdateCameraConfig?: (
    cameraId: string,
    updates: { activeWeightId: string; requiredPpe: PpeType[] }
  ) => Promise<void>;
  onToggleStream: (cam: CameraStream) => Promise<void>;
  onRunInspection: (
    cam: CameraStream,
    ppeType: PpeType,
    status: 'compliant' | 'violation'
  ) => Promise<void>;
  onDeleteCamera: (cam: CameraStream) => Promise<void>;
}

export const RtspMonitorGrid: React.FC<RtspMonitorGridProps> = ({
  company,
  cameras,
  weights,
  isAdmin,
  onAddCamera,
  onUpdateCameraConfig,
  onToggleStream,
  onRunInspection,
  onDeleteCamera,
}) => {
  const [showAddModal, setShowAddModal] = useState(false);
  const [workplace, setWorkplace] = useState('');
  const [zone, setZone] = useState('');
  const [locationName, setLocationName] = useState('');
  const [rtspUrl, setRtspUrl] = useState('rtsp://edge-gw.factory.local:554/stream');

  // Intelsense-Admin-only model & PPE selection state
  const activeDefaultWeight = weights.find((w) => w.isActive) || weights[0];
  const [selectedPpe, setSelectedPpe] = useState<PpeType[]>([
    'Hardhat',
    'High-Vis Vest',
    'Safety Goggles',
  ]);
  const [selectedWeightId, setSelectedWeightId] = useState<string>(
    activeDefaultWeight?.weightId || 'weight_yolov8_ppe_v4'
  );

  // Intelsense-Admin-only edit modal for existing stream model & PPE bifurcation
  const [editingCam, setEditingCam] = useState<CameraStream | null>(null);
  const [editWeightId, setEditWeightId] = useState<string>('');
  const [editPpe, setEditPpe] = useState<PpeType[]>([]);
  const [savingConfig, setSavingConfig] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [scanningCamId, setScanningCamId] = useState<string | null>(null);

  const maxCameras = company?.maxCameras ?? 1;
  const currentCount = cameras.length;
  const canAddMore = isAdmin || (company?.accessStatus === 'active' && currentCount < maxCameras);
  const hitDemoLimit = !isAdmin && company?.accessStatus === 'active' && currentCount >= maxCameras;

  const handleTogglePpe = (ppe: PpeType) => {
    setSelectedPpe((prev) =>
      prev.includes(ppe) ? prev.filter((item) => item !== ppe) : [...prev, ppe]
    );
  };

  const handleToggleEditPpe = (ppe: PpeType) => {
    setEditPpe((prev) =>
      prev.includes(ppe) ? prev.filter((item) => item !== ppe) : [...prev, ppe]
    );
  };

  const openEditConfig = (cam: CameraStream) => {
    setEditingCam(cam);
    setEditWeightId(
      cam.activeWeightId || activeDefaultWeight?.weightId || 'weight_yolov8_ppe_v4'
    );
    setEditPpe(cam.requiredPpe.length > 0 ? [...cam.requiredPpe] : ['Hardhat', 'High-Vis Vest']);
  };

  const handleSaveAdminConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCam || !onUpdateCameraConfig || editPpe.length === 0) return;
    setSavingConfig(true);
    try {
      await onUpdateCameraConfig(editingCam.cameraId, {
        activeWeightId: editWeightId,
        requiredPpe: editPpe,
      });
      setEditingCam(null);
    } finally {
      setSavingConfig(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!workplace.trim()) {
      setErrorMsg('Enter your workplace name.');
      return;
    }
    if (!zone.trim()) {
      setErrorMsg('Enter the zone name.');
      return;
    }
    if (!locationName.trim()) {
      setErrorMsg('Enter the location label.');
      return;
    }
    if (!/^rtsps?:\/\/.+/i.test(rtspUrl.trim())) {
      setErrorMsg('RTSP stream URL must start with rtsp:// or rtsps://.');
      return;
    }
    if (isAdmin && selectedPpe.length === 0) {
      setErrorMsg('Select at least one required PPE class.');
      return;
    }

    setSubmitting(true);
    try {
      await onAddCamera({
        workplace: workplace.trim(),
        zone: zone.trim(),
        locationName: locationName.trim(),
        rtspUrl: rtspUrl.trim(),
        ...(isAdmin
          ? {
              requiredPpe: selectedPpe,
              activeWeightId:
                selectedWeightId || activeDefaultWeight?.weightId || 'weight_yolov8_ppe_v4',
            }
          : {}),
      });
      setWorkplace('');
      setZone('');
      setLocationName('');
      setShowAddModal(false);
    } catch (err) {
      const raw = err instanceof Error ? err.message : 'Unable to add RTSP camera stream.';
      setErrorMsg(
        raw.startsWith('{')
          ? 'Permission denied while saving this RTSP stream. Verify your account access and field values, then try again.'
          : raw
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleSimulateScan = async (
    cam: CameraStream,
    outcome: 'compliant' | 'violation'
  ) => {
    setScanningCamId(cam.cameraId);
    try {
      const pool = cam.requiredPpe.length > 0 ? cam.requiredPpe : PPE_TYPES;
      const chosen = pool[Math.floor(Math.random() * pool.length)];
      await onRunInspection(cam, chosen, outcome);
    } finally {
      setScanningCamId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Quota Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Location RTSP Camera Streams
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            {currentCount} of {maxCameras} RTSP streams active · Confidence threshold ≥70% ·{' '}
            {company ? `Trial window: ${company.trialDurationDays} days` : 'Admin Scope'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowAddModal(true)}
          disabled={!canAddMore}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
            canAddMore
              ? 'bg-[#0B4DD8] text-white hover:bg-[#083CB0]'
              : 'bg-slate-100 text-slate-400 cursor-not-allowed'
          }`}
        >
          <Plus className="w-4 h-4" />
          Add RTSP Stream ({currentCount}/{maxCameras})
        </button>
      </div>

      {hitDemoLimit && (
        <div className="bg-blue-50 border border-blue-200 rounded-xl px-5 py-3.5 text-xs text-[#072B7A] flex flex-wrap items-center justify-between gap-2">
          <span>
            In the demo, only <strong>{maxCameras} RTSP stream</strong>
            {maxCameras === 1 ? ' is' : 's are'} allowed. For additional RTSP streams, please contact{' '}
            <a
              href="mailto:admin@intelsense.org"
              className="font-semibold text-[#0B4DD8] underline hover:text-[#083CB0]"
            >
              admin@intelsense.org
            </a>
            .
          </span>
        </div>
      )}

      {/* Camera Grid */}
      {cameras.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
          <Camera className="w-8 h-8 text-slate-400 mx-auto" />
          <h3 className="mt-3 text-base font-semibold text-slate-900">
            No RTSP Camera Streams Connected
          </h3>
          <p className="mt-1 text-sm text-slate-500 max-w-md mx-auto">
            Add up to {maxCameras} workplace RTSP stream{maxCameras === 1 ? '' : 's'} with zone and location details to monitor live PPE compliance. In the demo, 1 stream is allowed — contact{' '}
            <a
              href="mailto:admin@intelsense.org"
              className="text-[#0B4DD8] font-medium hover:underline"
            >
              admin@intelsense.org
            </a>{' '}
            for additional streams.
          </p>
          <button
            type="button"
            onClick={() => setShowAddModal(true)}
            disabled={!canAddMore}
            className="mt-4 inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#0B4DD8] hover:bg-[#083CB0] rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            Add First Camera Stream
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {cameras.map((cam) => {
            const preset = CCTV_FEED_PRESETS[cam.feedImageKey] || CCTV_FEED_PRESETS.assembly_floor;
            const weight = weights.find((w) => w.weightId === cam.activeWeightId);
            const isOnline = cam.streamStatus === 'online';
            const statusText =
              cam.ppeComplianceStatus === 'violation'
                ? 'PPE Violation Detected'
                : cam.ppeComplianceStatus === 'warning'
                  ? 'Partial PPE Warning'
                  : 'All PPE Compliant';

            const statusColor =
              cam.ppeComplianceStatus === 'violation'
                ? 'text-red-700'
                : cam.ppeComplianceStatus === 'warning'
                  ? 'text-amber-700'
                  : 'text-emerald-700';

            return (
              <article
                key={cam.cameraId}
                className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col"
              >
                {/* Live Video Viewport */}
                <div className="relative aspect-video bg-slate-900 overflow-hidden">
                  <img
                    src={preset.imagePath}
                    alt={`${cam.locationName} CCTV feed`}
                    referrerPolicy="no-referrer"
                    className={`w-full h-full object-cover ${
                      isOnline ? 'opacity-100' : 'opacity-45 grayscale'
                    }`}
                  />
                  {/* Contrast Scrim */}
                  <div className="absolute inset-0 bg-gradient-to-t from-slate-950/80 via-transparent to-slate-950/50 pointer-events-none" />

                  {/* Detection Bounding Overlay */}
                  {isOnline && (
                    <div
                      className={`absolute left-[44%] top-[44%] w-[16%] h-[30%] border-2 pointer-events-none ${
                        cam.ppeComplianceStatus === 'violation'
                          ? 'border-red-500'
                          : 'border-emerald-400'
                      }`}
                    >
                      <span
                        className={`block -mt-5 px-1.5 py-0.5 text-[10px] font-mono font-semibold text-white w-max ${
                          cam.ppeComplianceStatus === 'violation'
                            ? 'bg-red-600'
                            : 'bg-emerald-600'
                        }`}
                      >
                        {cam.requiredPpe[0] || 'PPE'} ·{' '}
                        {cam.ppeComplianceStatus === 'violation' ? 'ALERT' : 'OK'}
                      </span>
                    </div>
                  )}

                  {/* Top Overlay Metadata */}
                  <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-2 text-[11px] font-mono text-white">
                    <span className="inline-flex items-center gap-1.5 bg-slate-950/75 px-2 py-1 rounded">
                      {isOnline && (
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                      )}
                      {isOnline ? 'LIVE RTSP' : cam.streamStatus.toUpperCase()} · {cam.fps} FPS
                    </span>
                    {isAdmin && (
                      <span className="bg-slate-950/75 px-2 py-1 rounded truncate max-w-[50%]">
                        {weight
                          ? `${maskEngineLabel(weight.name)} v${weight.version}`
                          : 'Safe Vision PPE'}
                      </span>
                    )}
                  </div>

                  {/* Bottom Overlay Title + Intelsense Hologram */}
                  <div className="absolute bottom-3 left-3 right-3 flex items-end justify-between gap-2">
                    <div className="min-w-0">
                      {(cam.workplace || cam.zone) && (
                        <p className="text-[11px] text-blue-200 truncate">
                          {[cam.workplace, cam.zone].filter(Boolean).join(' · ')}
                        </p>
                      )}
                      <h3 className="text-sm font-semibold text-white truncate">
                        {cam.locationName}
                      </h3>
                      <p className="text-[11px] font-mono text-slate-300 truncate">
                        {cam.rtspUrl}
                      </p>
                    </div>
                    <IntelsenseHologram size="sm" darkSurface />
                  </div>
                </div>

                {/* Details & Controls */}
                <div className="p-4 space-y-3 flex-1 flex flex-col justify-between">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className={`inline-flex items-center gap-1.5 text-xs font-semibold ${statusColor}`}>
                        {cam.ppeComplianceStatus === 'violation' ? (
                          <ShieldAlert className="w-4 h-4 shrink-0" />
                        ) : (
                          <CheckCircle2 className="w-4 h-4 shrink-0" />
                        )}
                        {statusText}
                      </span>
                      <span className="text-[11px] font-mono tabular-nums text-slate-400">
                        Checked {new Date(cam.lastCheckedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>

                    <div className="text-xs text-slate-600">
                      Monitored PPE: {cam.requiredPpe.join(' · ')}
                    </div>
                  </div>

                  <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={scanningCamId === cam.cameraId || !isOnline}
                        onClick={() => handleSimulateScan(cam, 'compliant')}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 hover:bg-emerald-100 rounded-md transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        <ScanEye className="w-3.5 h-3.5" />
                        Log Compliant
                      </button>
                      <button
                        type="button"
                        disabled={scanningCamId === cam.cameraId || !isOnline}
                        onClick={() => handleSimulateScan(cam, 'violation')}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-red-700 bg-red-50 hover:bg-red-100 rounded-md transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        <ShieldAlert className="w-3.5 h-3.5" />
                        Log Violation
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {isAdmin && onUpdateCameraConfig && (
                        <button
                          type="button"
                          onClick={() => openEditConfig(cam)}
                          title="Configure Detection Model & PPE Bifurcation (Intelsense Admin)"
                          className="p-2 text-[#0B4DD8] hover:bg-blue-50 rounded-md transition-colors"
                        >
                          <SlidersHorizontal className="w-4 h-4" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onToggleStream(cam)}
                        title={isOnline ? 'Pause RTSP stream' : 'Resume RTSP stream'}
                        className="p-2 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors"
                      >
                        {isOnline ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteCamera(cam)}
                        title="Remove RTSP camera"
                        className="p-2 text-slate-500 hover:text-red-600 hover:bg-red-50 rounded-md transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Add RTSP Camera Stream Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6 space-y-5">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-lg font-semibold text-slate-900">
                  Add RTSP Camera Stream
                </h3>
                <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                  Stream slot {currentCount + 1} of {maxCameras} available
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="p-1.5 text-slate-500 hover:text-slate-800 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Workplace
                  </label>
                  <input
                    type="text"
                    value={workplace}
                    onChange={(e) => setWorkplace(e.target.value)}
                    placeholder="Plant 1 · Main Facility"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus-visible:outline-2 focus-visible:outline-[#0B4DD8]"
                    required
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Zone
                  </label>
                  <input
                    type="text"
                    value={zone}
                    onChange={(e) => setZone(e.target.value)}
                    placeholder="Zone B · Production Floor"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus-visible:outline-2 focus-visible:outline-[#0B4DD8]"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Location
                </label>
                <input
                  type="text"
                  value={locationName}
                  onChange={(e) => setLocationName(e.target.value)}
                  placeholder={`Location ${currentCount + 1} · Packaging Line B`}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus-visible:outline-2 focus-visible:outline-[#0B4DD8]"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  RTSP Stream URI
                </label>
                <input
                  type="text"
                  value={rtspUrl}
                  onChange={(e) => setRtspUrl(e.target.value)}
                  placeholder="rtsp://192.168.10.42:554/h264Preview_01_main"
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus-visible:outline-2 focus-visible:outline-[#0B4DD8]"
                  required
                />
              </div>

              {/* Detection Model & PPE Bifurcation are strictly restricted to Intelsense Admin */}
              {isAdmin ? (
                <div className="pt-2 border-t border-slate-100 space-y-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Detection Weights Model (Intelsense Admin Only)
                    </label>
                    <select
                      value={selectedWeightId}
                      onChange={(e) => setSelectedWeightId(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                    >
                      {weights.map((w) => (
                        <option key={w.weightId} value={w.weightId}>
                          {w.name} v{w.version} {w.isActive ? '(Active)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <span className="block text-xs font-medium text-slate-700 mb-2">
                      Required PPE Bifurcation Classes (Intelsense Admin Only)
                    </span>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {PPE_TYPES.map((ppe) => {
                        const checked = selectedPpe.includes(ppe);
                        return (
                          <button
                            key={ppe}
                            type="button"
                            onClick={() => handleTogglePpe(ppe)}
                            className={`px-2.5 py-2 text-xs font-medium rounded-lg border text-left transition-colors ${
                              checked
                                ? 'bg-blue-50 border-[#0B4DD8] text-[#072B7A]'
                                : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                            }`}
                          >
                            {ppe}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              ) : (
                <p className="text-[11px] text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                  Detection model weights and PPE bifurcation classes are automatically assigned and managed by Intelsense Admin.
                </p>
              )}

              {errorMsg && (
                <p className="text-xs text-red-600 font-medium">{errorMsg}</p>
              )}

              <div className="pt-2 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-600 hover:text-slate-900"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#0B4DD8] hover:bg-[#083CB0] rounded-lg transition-colors disabled:opacity-50"
                >
                  {submitting ? 'Connecting Stream...' : 'Connect RTSP Stream'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Intelsense Admin Only: Edit Stream Detection Model & PPE Bifurcation Modal */}
      {isAdmin && editingCam && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6 space-y-5">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-lg font-semibold text-slate-900">
                  Configure Detection Model &amp; PPE Bifurcation
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {[editingCam.workplace, editingCam.zone, editingCam.locationName]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingCam(null)}
                className="p-1.5 text-slate-500 hover:text-slate-800 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveAdminConfig} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Detection Weights Model
                </label>
                <select
                  value={editWeightId}
                  onChange={(e) => setEditWeightId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                >
                  {weights.map((w) => (
                    <option key={w.weightId} value={w.weightId}>
                      {w.name} v{w.version} {w.isActive ? '(Active)' : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <span className="block text-xs font-medium text-slate-700 mb-2">
                  Required PPE Bifurcation Classes
                </span>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {PPE_TYPES.map((ppe) => {
                    const checked = editPpe.includes(ppe);
                    return (
                      <button
                        key={ppe}
                        type="button"
                        onClick={() => handleToggleEditPpe(ppe)}
                        className={`px-2.5 py-2 text-xs font-medium rounded-lg border text-left transition-colors ${
                          checked
                            ? 'bg-blue-50 border-[#0B4DD8] text-[#072B7A]'
                            : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        {ppe}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="pt-2 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setEditingCam(null)}
                  className="px-4 py-2 text-xs font-medium text-slate-600 hover:text-slate-900"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingConfig || editPpe.length === 0}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#0B4DD8] hover:bg-[#083CB0] rounded-lg transition-colors disabled:opacity-50"
                >
                  {savingConfig ? 'Saving...' : 'Save Stream Configuration'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
