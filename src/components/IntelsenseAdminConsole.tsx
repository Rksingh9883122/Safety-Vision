import React, { useEffect, useMemo, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Cpu,
  Eye,
  HardDrive,
  Mail,
  Plus,
  Send,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { signInWithGoogleAndDrive } from '../firebase';
import {
  connectIntelsenseGoogleDrive,
  getIntelsenseDriveStatus,
} from '../services/driveService';
import {
  AdminCommunication,
  CameraStream,
  CommunicationStatus,
  Company,
  INTELSENSE_SUPPORT_EMAIL,
  ModelWeight,
  PPE_TYPES,
  PpeType,
  WeightFramework,
} from '../types';
import { maskEngineLabel } from '../utils/branding';
import { IntelsenseHologram } from './IntelsenseBrand';

interface IntelsenseAdminConsoleProps {
  adminEmail: string;
  weights: ModelWeight[];
  companies: Company[];
  cameras: CameraStream[];
  communications: AdminCommunication[];
  onAddWeight: (params: {
    name: string;
    version: string;
    framework: WeightFramework;
    fileName: string;
    fileSizeMb: number;
    classes: PpeType[];
    mAP50: number;
    precision: number;
    recall: number;
    avgLatencyMs: number;
    activateImmediately: boolean;
  }) => Promise<void>;
  onActivateWeight: (weightId: string) => Promise<void>;
  onDeleteWeight: (weightId: string) => Promise<void>;
  onUpdateCompany: (
    companyId: string,
    updates: Partial<
      Pick<Company, 'accessStatus' | 'trialDurationDays' | 'trialExpiresAt' | 'maxCameras' | 'notes'>
    >
  ) => Promise<void>;
  onDeleteCompany: (companyId: string) => Promise<void>;
  onUpdateCameraConfig: (
    cameraId: string,
    updates: { activeWeightId: string; requiredPpe: PpeType[] }
  ) => Promise<void>;
  onReplyCommunication: (
    messageId: string,
    status: CommunicationStatus,
    adminReply: string
  ) => Promise<void>;
  onInspectCompany?: (company: Company) => void;
  activeSubTab?: 'weights' | 'streams' | 'companies' | 'comms';
  onSubTabChange?: (tab: 'weights' | 'streams' | 'companies' | 'comms') => void;
}

export const IntelsenseAdminConsole: React.FC<IntelsenseAdminConsoleProps> = ({
  adminEmail,
  weights,
  companies,
  cameras,
  communications,
  onAddWeight,
  onActivateWeight,
  onDeleteWeight,
  onUpdateCompany,
  onDeleteCompany,
  onUpdateCameraConfig,
  onReplyCommunication,
  onInspectCompany,
  activeSubTab,
  onSubTabChange,
}) => {
  const [internalSubTab, setInternalSubTab] = useState<'weights' | 'streams' | 'companies' | 'comms'>('companies');
  const subTab = activeSubTab ?? internalSubTab;
  const setSubTab = (tab: 'weights' | 'streams' | 'companies' | 'comms') => {
    setInternalSubTab(tab);
    onSubTabChange?.(tab);
  };
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [savingStreamId, setSavingStreamId] = useState<string | null>(null);

  // Weight upload form state
  const [wName, setWName] = useState('');
  const [wVersion, setWVersion] = useState('4.3.0');
  const [wFramework, setWFramework] = useState<WeightFramework>('Safe Vision');
  const [wFileName, setWFileName] = useState('safety_vision_custom_weights.pt');
  const [wFileSizeMb, setWFileSizeMb] = useState(142.5);
  const [wClasses, setWClasses] = useState<PpeType[]>([...PPE_TYPES]);
  const [wMap, setWMap] = useState(95.2);
  const [wPrecision, setWPrecision] = useState(96.0);
  const [wRecall, setWRecall] = useState(93.4);
  const [wLatency, setWLatency] = useState(13.5);
  const [wActivate, setWActivate] = useState(true);
  const [uploading, setUploading] = useState(false);

  // Reply state
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [savingCompanyId, setSavingCompanyId] = useState<string | null>(null);

  // Intelsense Google Drive Mirror state (Intelsense Admin only)
  const [driveMirrorStatus, setDriveMirrorStatus] = useState<{
    googleDriveMirrored: boolean;
    connectedBy: string | null;
  }>({ googleDriveMirrored: false, connectedBy: null });
  const [linkingDrive, setLinkingDrive] = useState(false);
  const [driveMirrorError, setDriveMirrorError] = useState('');

  useEffect(() => {
    getIntelsenseDriveStatus()
      .then((status) => setDriveMirrorStatus(status))
      .catch(() => {});
  }, []);

  const handleLinkIntelsenseGoogleDrive = async () => {
    setDriveMirrorError('');
    setLinkingDrive(true);
    try {
      const { accessToken, user } = await signInWithGoogleAndDrive();
      if (!accessToken) {
        setDriveMirrorError('Google Drive permission was not granted.');
        return;
      }
      const res = await connectIntelsenseGoogleDrive(
        accessToken,
        user.email || adminEmail
      );
      setDriveMirrorStatus({
        googleDriveMirrored: res.connected,
        connectedBy: res.connectedBy,
      });
    } catch (err) {
      setDriveMirrorError(
        err instanceof Error ? err.message : 'Unable to link Intelsense Google Drive.'
      );
    } finally {
      setLinkingDrive(false);
    }
  };

  const activeWeight = useMemo(
    () => weights.find((w) => w.isActive) || weights[0] || null,
    [weights]
  );

  const handleFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setWFileName(file.name);
    const mb = Number(Math.max(0.5, file.size / (1024 * 1024)).toFixed(1));
    setWFileSizeMb(mb);
    if (!wName.trim()) {
      setWName(file.name.replace(/\.(pt|onnx|engine|tflite|bin)$/i, ''));
    }
  };

  const handleToggleWeightClass = (ppe: PpeType) => {
    setWClasses((prev) =>
      prev.includes(ppe) ? prev.filter((item) => item !== ppe) : [...prev, ppe]
    );
  };

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wName.trim() || !wFileName.trim()) return;
    setUploading(true);
    try {
      await onAddWeight({
        name: wName.trim(),
        version: wVersion.trim(),
        framework: wFramework,
        fileName: wFileName.trim(),
        fileSizeMb: wFileSizeMb,
        classes: wClasses.length > 0 ? wClasses : ['Hardhat', 'High-Vis Vest'],
        mAP50: wMap,
        precision: wPrecision,
        recall: wRecall,
        avgLatencyMs: wLatency,
        activateImmediately: wActivate,
      });
      setWName('');
      setShowUploadModal(false);
    } finally {
      setUploading(false);
    }
  };

  const handleAdjustTrial = async (comp: Company, days: number) => {
    setSavingCompanyId(comp.companyId);
    try {
      const expires = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
      await onUpdateCompany(comp.companyId, {
        trialDurationDays: days,
        trialExpiresAt: expires,
        accessStatus: 'active',
      });
    } finally {
      setSavingCompanyId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Intelsense Governance Banner */}
      <div className="bg-white border border-blue-100 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <IntelsenseHologram size="md" />
          <div>
            <h2 className="text-lg font-display font-semibold text-[#072B7A]">
              Intelsense Admin Governance Console
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Signed in as <span className="font-mono text-slate-700">{adminEmail}</span> · Primary Support Channel:{' '}
              <a
                href={`mailto:${INTELSENSE_SUPPORT_EMAIL}`}
                className="font-mono text-[#0B4DD8] hover:underline"
              >
                {INTELSENSE_SUPPORT_EMAIL}
              </a>
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={linkingDrive}
                onClick={handleLinkIntelsenseGoogleDrive}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold rounded-md border transition-colors ${
                  driveMirrorStatus.googleDriveMirrored
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100'
                    : 'bg-blue-50 border-blue-200 text-[#072B7A] hover:bg-blue-100'
                }`}
              >
                <HardDrive className="w-3.5 h-3.5" />
                {linkingDrive
                  ? 'Linking Google Drive...'
                  : driveMirrorStatus.googleDriveMirrored
                    ? `Intelsense Google Drive Synced (${driveMirrorStatus.connectedBy || adminEmail})`
                    : 'Link Intelsense Google Drive Mirror'}
              </button>
              {driveMirrorError && (
                <span className="text-[11px] text-red-600">{driveMirrorError}</span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
          <button
            type="button"
            onClick={() => setSubTab('weights')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              subTab === 'weights'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Cpu className="w-3.5 h-3.5" />
            Model Weights ({weights.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('streams')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              subTab === 'streams'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Camera className="w-3.5 h-3.5" />
            Stream PPE ({cameras.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('companies')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              subTab === 'companies'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            Companies ({companies.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('comms')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              subTab === 'comms'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Mail className="w-3.5 h-3.5" />
            Inbox ({communications.filter((c) => c.status !== 'resolved').length})
          </button>
        </div>
      </div>

      {/* TAB: STREAM MODEL & PPE BIFURCATION GOVERNANCE (INTELSENSE ADMIN ONLY) */}
      {subTab === 'streams' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="pb-4 border-b border-slate-100">
            <h3 className="text-base font-semibold text-slate-900">
              RTSP Stream Detection Model &amp; PPE Bifurcation Control
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Assign the detection model weights and required PPE bifurcation classes for each connected workplace stream.
            </p>
          </div>

          {cameras.length === 0 ? (
            <p className="text-sm text-slate-500 py-8 text-center">
              No company RTSP camera streams connected yet.
            </p>
          ) : (
            <div className="space-y-4">
              {cameras.map((cam) => {
                const isBusy = savingStreamId === cam.cameraId;
                const companyObj = companies.find((c) => c.companyId === cam.companyId);
                return (
                  <div
                    key={cam.cameraId}
                    className="p-4 border border-slate-200 rounded-xl space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="text-sm font-semibold text-slate-900">
                          {cam.locationName}
                        </p>
                        <p className="text-xs text-slate-500">
                          {[companyObj?.companyName, cam.workplace, cam.zone]
                            .filter(Boolean)
                            .join(' · ') || cam.rtspUrl}
                        </p>
                      </div>

                      <div className="flex items-center gap-2">
                        <label className="text-[11px] font-medium text-slate-600">
                          Detection Model:
                        </label>
                        <select
                          disabled={isBusy}
                          value={cam.activeWeightId}
                          onChange={async (e) => {
                            setSavingStreamId(cam.cameraId);
                            try {
                              await onUpdateCameraConfig(cam.cameraId, {
                                activeWeightId: e.target.value,
                                requiredPpe: cam.requiredPpe,
                              });
                            } finally {
                              setSavingStreamId(null);
                            }
                          }}
                          className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
                        >
                          {weights.map((w) => (
                            <option key={w.weightId} value={w.weightId}>
                              {maskEngineLabel(w.name)} v{w.version} {w.isActive ? '(Active)' : ''}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div>
                      <span className="block text-[11px] font-medium text-slate-600 mb-1.5">
                        Required PPE Bifurcation Classes
                      </span>
                      <div className="flex flex-wrap gap-2">
                        {PPE_TYPES.map((ppe) => {
                          const active = cam.requiredPpe.includes(ppe);
                          return (
                            <button
                              key={ppe}
                              type="button"
                              disabled={isBusy || (active && cam.requiredPpe.length <= 1)}
                              onClick={async () => {
                                const nextPpe = active
                                  ? cam.requiredPpe.filter((x) => x !== ppe)
                                  : [...cam.requiredPpe, ppe];
                                if (nextPpe.length === 0) return;
                                setSavingStreamId(cam.cameraId);
                                try {
                                  await onUpdateCameraConfig(cam.cameraId, {
                                    activeWeightId: cam.activeWeightId,
                                    requiredPpe: nextPpe,
                                  });
                                } finally {
                                  setSavingStreamId(null);
                                }
                              }}
                              className={`px-2.5 py-1 text-xs font-medium rounded-lg border transition-colors ${
                                active
                                  ? 'bg-blue-50 border-[#0B4DD8] text-[#072B7A]'
                                  : 'bg-white border-slate-200 text-slate-500 hover:bg-slate-50'
                              }`}
                            >
                              {ppe}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 1: MODEL WEIGHTS & PERFORMANCE */}
      {subTab === 'weights' && (
        <div className="space-y-6">
          {/* Active Weight Telemetry Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs text-slate-500">Active Production Model</p>
              <p className="mt-1.5 text-lg font-semibold text-slate-900 truncate">
                {activeWeight ? maskEngineLabel(activeWeight.name) : 'No Active Model'}
              </p>
              <p className="mt-1 text-xs font-mono text-[#0B4DD8]">
                {activeWeight
                  ? `v${activeWeight.version} · ${maskEngineLabel(activeWeight.framework)}`
                  : '—'}
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs text-slate-500">mAP@0.5 &amp; F1 Score</p>
              <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-slate-900">
                {activeWeight ? `${activeWeight.mAP50.toFixed(1)}%` : '—'}
              </p>
              <p className="mt-1 text-xs font-mono tabular-nums text-slate-500">
                F1: {activeWeight ? `${activeWeight.f1Score.toFixed(1)}%` : '—'} · Precision:{' '}
                {activeWeight ? `${activeWeight.precision.toFixed(1)}%` : '—'}
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs text-slate-500">Inference Latency &amp; FPS</p>
              <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-slate-900">
                {activeWeight ? `${activeWeight.avgLatencyMs.toFixed(1)} ms` : '—'}
              </p>
              <p className="mt-1 text-xs font-mono tabular-nums text-emerald-700">
                {activeWeight ? `${activeWeight.inferenceFps} FPS sustained` : '—'}
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs text-slate-500">Class Recall &amp; Drift</p>
              <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-slate-900">
                {activeWeight ? `${activeWeight.recall.toFixed(1)}%` : '—'}
              </p>
              <p className="mt-1 text-xs font-mono tabular-nums text-slate-500">
                Covariate drift: {activeWeight ? `${activeWeight.driftPct.toFixed(1)}%` : '—'}
              </p>
            </div>
          </div>

          {/* Performance Benchmark Bars Across Uploaded Weights */}
          <div className="bg-white border border-slate-200 rounded-xl p-6">
            <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-100">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Trained Object-Detection Weights &amp; Performance Registry
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Upload trained PPE detection weights (.pt, .onnx, .engine) and monitor validation metrics
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowUploadModal(true)}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#0B4DD8] hover:bg-[#083CB0] rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                Add Trained Weights
              </button>
            </div>

            {/* Visual Performance Comparison */}
            {weights.length > 0 && (
              <div className="my-5 grid grid-cols-1 md:grid-cols-2 gap-4">
                {weights.map((w) => (
                  <div
                    key={w.weightId}
                    className={`p-4 rounded-lg border ${
                      w.isActive
                        ? 'border-[#0B4DD8] bg-blue-50/40'
                        : 'border-slate-200 bg-slate-50/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900 truncate">
                        {maskEngineLabel(w.name)} · v{w.version}
                      </span>
                      <span
                        className={`text-[11px] font-mono font-semibold ${
                          w.isActive ? 'text-[#0B4DD8]' : 'text-slate-500'
                        }`}
                      >
                        {w.isActive ? 'DEPLOYED' : 'STANDBY'}
                      </span>
                    </div>
                    <div className="mt-3 space-y-2 text-[11px]">
                      {[
                        { label: 'mAP@0.5', val: w.mAP50, color: 'bg-[#0B4DD8]' },
                        { label: 'Precision', val: w.precision, color: 'bg-[#0E7A20]' },
                        { label: 'Recall', val: w.recall, color: 'bg-sky-600' },
                      ].map((metric) => (
                        <div key={metric.label} className="flex items-center gap-3">
                          <span className="w-16 text-slate-600">{metric.label}</span>
                          <div className="flex-1 h-2 bg-slate-200 rounded-xs overflow-hidden">
                            <div
                              className={`h-full ${metric.color}`}
                              style={{ width: `${Math.min(100, metric.val)}%` }}
                            />
                          </div>
                          <span className="w-12 text-right font-mono tabular-nums text-slate-700">
                            {metric.val.toFixed(1)}%
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Weights Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-100 text-[11px] font-medium text-slate-500 bg-slate-50/70">
                    <th className="py-2.5 px-3">Model &amp; Weight File</th>
                    <th className="py-2.5 px-3">Framework</th>
                    <th className="py-2.5 px-3 text-right">mAP@0.5</th>
                    <th className="py-2.5 px-3 text-right">F1</th>
                    <th className="py-2.5 px-3 text-right">Latency</th>
                    <th className="py-2.5 px-3 text-right">Size</th>
                    <th className="py-2.5 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {weights.map((w) => (
                    <tr key={w.weightId} className="hover:bg-slate-50/70">
                      <td className="py-3 px-3">
                        <div className="font-semibold text-slate-900">
                          {maskEngineLabel(w.name)}{' '}
                          <span className="font-mono text-slate-500">v{w.version}</span>
                        </div>
                        <div className="text-[11px] font-mono text-slate-500">
                          {maskEngineLabel(w.fileName)} · {w.classes.length} PPE classes
                        </div>
                      </td>
                      <td className="py-3 px-3 font-mono text-slate-700">
                        {maskEngineLabel(w.framework)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-800">
                        {w.mAP50.toFixed(1)}%
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-800">
                        {w.f1Score.toFixed(1)}%
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700">
                        {w.avgLatencyMs.toFixed(1)} ms ({w.inferenceFps} fps)
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-600">
                        {w.fileSizeMb.toFixed(1)} MB
                      </td>
                      <td className="py-3 px-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          {!w.isActive ? (
                            <button
                              type="button"
                              onClick={() => onActivateWeight(w.weightId)}
                              className="px-2.5 py-1 text-xs font-medium text-[#0B4DD8] bg-blue-50 hover:bg-blue-100 rounded-md transition-colors"
                            >
                              Deploy Active
                            </button>
                          ) : (
                            <span className="text-xs font-semibold text-emerald-700 inline-flex items-center gap-1">
                              <CheckCircle2 className="w-3.5 h-3.5" /> Active
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => onDeleteWeight(w.weightId)}
                            title="Delete weights"
                            className="p-1.5 text-slate-400 hover:text-red-600 rounded transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: COMPANY ADMIN ACCESS CONTROL */}
      {subTab === 'companies' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-5 border-b border-slate-100">
            <h3 className="text-base font-semibold text-slate-900">
              Company Admin Access &amp; Free Trial Control
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Manage 1-week to 1-month free evaluation access, 1-stream demo RTSP limits (expandable on request), voluntary registration consent, and complete data deletion.
            </p>
          </div>

          <div className="overflow-x-auto">
            {companies.length === 0 ? (
              <div className="py-12 text-center text-sm text-slate-500">
                No Company Admin accounts registered yet.
              </div>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-100 text-[11px] font-medium text-slate-500 bg-slate-50/70">
                    <th className="py-2.5 px-4">Company &amp; Admin</th>
                    <th className="py-2.5 px-4">Login Access</th>
                    <th className="py-2.5 px-4">Trial Window</th>
                    <th className="py-2.5 px-4 text-right">RTSP Quota</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4 text-right">Governance Controls</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {companies.map((c) => {
                    const isBusy = savingCompanyId === c.companyId;
                    const isDemoLink = c.companyId.startsWith('demo_');
                    return (
                      <tr key={c.companyId} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900">
                            {c.companyName}
                            {c.businessType && (
                              <span className="ml-2 text-[11px] font-normal text-[#0B4DD8]">
                                · {c.businessType}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <span className="font-mono">{c.companyEmail || c.ownerEmail}</span>
                            {c.companyWebsite && (
                              <>
                                <span aria-hidden="true">·</span>
                                <a
                                  href={c.companyWebsite}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="text-[#0B4DD8] hover:underline"
                                >
                                  {c.companyWebsite.replace(/^https?:\/\//i, '')}
                                </a>
                              </>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                          <span className="font-medium text-slate-800">
                            {isDemoLink ? '7-Day Demo Link' : 'Google Account'}
                          </span>
                          <div className="text-[11px] font-mono text-slate-400">
                            {c.voluntaryConsent ? 'Consent verified' : 'Pending'} ·{' '}
                            {new Date(c.consentAcceptedAt).toLocaleDateString()}
                          </div>
                        </td>
                        <td className="py-3 px-4 font-mono tabular-nums text-slate-700">
                          {c.trialDurationDays} days
                          <div className="text-[11px] text-slate-400">
                            Exp {new Date(c.trialExpiresAt).toLocaleDateString()}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isBusy || c.maxCameras <= 1}
                              onClick={async () => {
                                setSavingCompanyId(c.companyId);
                                try {
                                  await onUpdateCompany(c.companyId, {
                                    maxCameras: Math.max(1, c.maxCameras - 1),
                                  });
                                } finally {
                                  setSavingCompanyId(null);
                                }
                              }}
                              className="w-5 h-5 inline-flex items-center justify-center rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed"
                              title="Decrease RTSP stream quota"
                              aria-label="Decrease RTSP stream quota"
                            >
                              −
                            </button>
                            <span className="min-w-[38px] text-center">
                              {c.cameraCount} / {c.maxCameras}
                            </span>
                            <button
                              type="button"
                              disabled={isBusy || c.maxCameras >= 50}
                              onClick={async () => {
                                setSavingCompanyId(c.companyId);
                                try {
                                  await onUpdateCompany(c.companyId, {
                                    maxCameras: Math.min(50, c.maxCameras + 1),
                                  });
                                } finally {
                                  setSavingCompanyId(null);
                                }
                              }}
                              className="w-5 h-5 inline-flex items-center justify-center rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed"
                              title="Increase RTSP stream quota"
                              aria-label="Increase RTSP stream quota"
                            >
                              +
                            </button>
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <span
                            className={`font-semibold capitalize ${
                              c.accessStatus === 'active'
                                ? 'text-emerald-700'
                                : c.accessStatus === 'suspended'
                                  ? 'text-red-700'
                                  : 'text-amber-700'
                            }`}
                          >
                            {c.accessStatus}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {onInspectCompany && (
                              <button
                                type="button"
                                onClick={() => onInspectCompany(c)}
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-[#0B4DD8] bg-blue-50 hover:bg-blue-100 rounded"
                              >
                                <Eye className="w-3 h-3" />
                                Manage Workspace
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleAdjustTrial(c, 30)}
                              className="px-2 py-1 text-[11px] font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded"
                            >
                              Set 30d
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                onUpdateCompany(c.companyId, {
                                  accessStatus:
                                    c.accessStatus === 'active' ? 'suspended' : 'active',
                                })
                              }
                              className={`px-2 py-1 text-[11px] font-medium rounded ${
                                c.accessStatus === 'active'
                                  ? 'text-amber-800 bg-amber-50 hover:bg-amber-100'
                                  : 'text-emerald-800 bg-emerald-50 hover:bg-emerald-100'
                              }`}
                            >
                              {c.accessStatus === 'active' ? 'Suspend' : 'Activate'}
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => onDeleteCompany(c.companyId)}
                              title="Delete company data"
                              className="p-1.5 text-slate-400 hover:text-red-600 rounded"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: COMMUNICATIONS (admin@intelsense.org) */}
      {subTab === 'comms' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                Admin Communications · {INTELSENSE_SUPPORT_EMAIL}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                All Company Admin trial, camera quota, and weights requests are routed here.
              </p>
            </div>
            <a
              href={`mailto:${INTELSENSE_SUPPORT_EMAIL}`}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0B4DD8] bg-blue-50 hover:bg-blue-100 rounded-lg"
            >
              <Mail className="w-3.5 h-3.5" />
              Open Mail Client
            </a>
          </div>

          {communications.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500">
              No communication requests in the queue.
            </div>
          ) : (
            <div className="space-y-4">
              {communications.map((msg) => (
                <div
                  key={msg.messageId}
                  className="p-4 border border-slate-200 rounded-lg space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-semibold text-slate-900">{msg.subject}</h4>
                      <p className="text-xs text-slate-500 font-mono">
                        From: {msg.senderEmail} · Category: {msg.category}
                      </p>
                    </div>
                    <span
                      className={`text-xs font-semibold capitalize ${
                        msg.status === 'resolved'
                          ? 'text-emerald-700'
                          : msg.status === 'in_review'
                            ? 'text-amber-700'
                            : 'text-red-700'
                      }`}
                    >
                      {msg.status.replace('_', ' ')}
                    </span>
                  </div>

                  <p className="text-xs text-slate-700 leading-relaxed bg-slate-50 p-3 rounded">
                    {msg.body}
                  </p>

                  {msg.adminReply && (
                    <div className="text-xs text-[#072B7A] bg-blue-50/70 border border-blue-100 p-3 rounded">
                      <span className="font-semibold">Intelsense Admin Reply:</span>{' '}
                      {msg.adminReply}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={replyDrafts[msg.messageId] ?? msg.adminReply}
                      onChange={(e) =>
                        setReplyDrafts((prev) => ({
                          ...prev,
                          [msg.messageId]: e.target.value,
                        }))
                      }
                      placeholder="Write response from admin@intelsense.org..."
                      className="flex-1 min-w-[220px] px-3 py-1.5 text-xs border border-slate-200 rounded-lg"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        onReplyCommunication(
                          msg.messageId,
                          'resolved',
                          replyDrafts[msg.messageId] ?? msg.adminReply
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#0B4DD8] hover:bg-[#083CB0] rounded-lg"
                    >
                      <Send className="w-3.5 h-3.5" />
                      Send &amp; Resolve
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Upload Trained Weights Modal */}
      {showUploadModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6 space-y-5">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-lg font-semibold text-slate-900">
                  Add Trained Detection Weights
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Register object-detection weights for Safety Vision PPE inference
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowUploadModal(false)}
                className="p-1.5 text-slate-500 hover:text-slate-800 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleUploadSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Model Name
                  </label>
                  <input
                    type="text"
                    value={wName}
                    onChange={(e) => setWName(e.target.value)}
                    placeholder="Safe Vision PPE"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Version &amp; Architecture
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={wVersion}
                      onChange={(e) => setWVersion(e.target.value)}
                      className="w-24 px-2.5 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                      required
                    />
                    <select
                      value={wFramework}
                      onChange={(e) => setWFramework(e.target.value as WeightFramework)}
                      className="flex-1 px-2.5 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                    >
                      <option value="Safe Vision">Safe Vision</option>
                      <option value="RT-DETR">RT-DETR</option>
                      <option value="ONNX-Runtime">ONNX-Runtime</option>
                      <option value="TensorRT">TensorRT</option>
                    </select>
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Weights File (.pt, .onnx, .engine, .tflite)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={wFileName}
                    onChange={(e) => setWFileName(e.target.value)}
                    className="flex-1 px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg"
                    required
                  />
                  <label className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer whitespace-nowrap shrink-0">
                    <Upload className="w-3.5 h-3.5" />
                    Browse File
                    <input
                      type="file"
                      accept=".pt,.pth,.onnx,.engine,.tflite,.bin"
                      onChange={handleFilePick}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div>
                  <label className="block text-[11px] text-slate-600 mb-1">mAP@0.5 (%)</label>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    max="100"
                    value={wMap}
                    onChange={(e) => setWMap(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 mb-1">Precision (%)</label>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    max="100"
                    value={wPrecision}
                    onChange={(e) => setWPrecision(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 mb-1">Recall (%)</label>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    max="100"
                    value={wRecall}
                    onChange={(e) => setWRecall(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 mb-1">Latency (ms)</label>
                  <input
                    type="number"
                    step="0.1"
                    min="1"
                    max="500"
                    value={wLatency}
                    onChange={(e) => setWLatency(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              <div>
                <span className="block text-xs font-medium text-slate-700 mb-1.5">
                  Trained PPE Classes
                </span>
                <div className="grid grid-cols-3 gap-1.5">
                  {PPE_TYPES.map((ppe) => {
                    const active = wClasses.includes(ppe);
                    return (
                      <button
                        key={ppe}
                        type="button"
                        onClick={() => handleToggleWeightClass(ppe)}
                        className={`px-2 py-1.5 text-[11px] font-medium rounded border text-left ${
                          active
                            ? 'bg-blue-50 border-[#0B4DD8] text-[#072B7A]'
                            : 'bg-white border-slate-200 text-slate-600'
                        }`}
                      >
                        {ppe}
                      </button>
                    );
                  })}
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={wActivate}
                  onChange={(e) => setWActivate(e.target.checked)}
                  className="rounded border-slate-300 text-[#0B4DD8]"
                />
                Deploy as active production weights immediately
              </label>

              <div className="pt-2 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setShowUploadModal(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-600 hover:text-slate-900"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={uploading}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#0B4DD8] hover:bg-[#083CB0] rounded-lg disabled:opacity-50"
                >
                  {uploading ? 'Registering Weights...' : 'Register Weights'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
