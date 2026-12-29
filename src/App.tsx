import { useCallback, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, signOut, User } from 'firebase/auth';
import {
  Activity,
  BarChart3,
  Camera,
  Cpu,
  Film,
  LayoutDashboard,
  LogOut,
  Mail,
  Menu,
  Upload,
  X,
} from 'lucide-react';
import { AnalyticsCharts } from './components/AnalyticsCharts';
import { AuthOnboardingView } from './components/AuthOnboardingView';
import { CompanyCommunicationModal } from './components/CompanyCommunicationModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { IntelsenseAdminConsole } from './components/IntelsenseAdminConsole';
import { IntelsenseHologram, IntelsenseLogo } from './components/IntelsenseBrand';
import { MediaPredictionPanel } from './components/MediaPredictionPanel';
import { ObservationsTable } from './components/ObservationsTable';
import { RtspMonitorGrid } from './components/RtspMonitorGrid';
import {
  auth,
  clearDriveAccessToken,
  signInWithGoogle,
  testConnection,
} from './firebase';
import {
  activateModelWeight,
  addCameraStream,
  addModelWeight,
  adminDeleteCompany,
  adminUpdateCompanyAccess,
  deleteMediaUploadRecord,
  deleteModelWeight,
  deleteObservationRecord,
  ensureStarterModelWeights,
  fetchAllCompanies,
  fetchCamerasForScope,
  fetchCommunicationsForScope,
  fetchCompanyForUser,
  fetchMediaUploadsForScope,
  fetchModelWeights,
  fetchObservationsForScope,
  recordPpeObservation,
  registerCompanyAdmin,
  removeCameraStream,
  replyAdminCommunication,
  saveMediaUploadRecord,
  seedCompanyDemoData,
  sendAdminCommunication,
  updateCameraStreamStatus,
} from './services/firestoreService';
import {
  AdminCommunication,
  CameraStream,
  CommunicationCategory,
  CommunicationStatus,
  Company,
  INTELSENSE_ADMIN_EMAILS,
  INTELSENSE_SUPPORT_EMAIL,
  MediaPredictionItem,
  MediaUploadRecord,
  MIN_DETECTION_CONFIDENCE,
  ModelWeight,
  PpeObservation,
  PpeType,
  WeightFramework,
} from './types';

type ActiveSection =
  | 'overview'
  | 'streams'
  | 'analytics'
  | 'observations'
  | 'media'
  | 'admin';

function SafetyVisionWorkspace() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [authError, setAuthError] = useState('');

  const [loadingData, setLoadingData] = useState(false);
  const [company, setCompany] = useState<Company | null>(null);
  const [allCompanies, setAllCompanies] = useState<Company[]>([]);
  const [cameras, setCameras] = useState<CameraStream[]>([]);
  const [observations, setObservations] = useState<PpeObservation[]>([]);
  const [weights, setWeights] = useState<ModelWeight[]>([]);
  const [communications, setCommunications] = useState<AdminCommunication[]>([]);
  const [mediaUploads, setMediaUploads] = useState<MediaUploadRecord[]>([]);

  const [activeSection, setActiveSection] = useState<ActiveSection>('overview');
  const [forceAdminView, setForceAdminView] = useState(false);
  const [showCommsModal, setShowCommsModal] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const isIntelsenseAdmin = Boolean(
    user?.email &&
      user.emailVerified &&
      INTELSENSE_ADMIN_EMAILS.includes(user.email.toLowerCase())
  );

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3500);
  }, []);

  useEffect(() => {
    testConnection();
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  const loadWorkspaceData = useCallback(
    async (currentUser: User, isAdmin: boolean) => {
      setLoadingData(true);
      try {
        const loadedWeights = isAdmin
          ? await ensureStarterModelWeights(currentUser.email || INTELSENSE_SUPPORT_EMAIL)
          : await fetchModelWeights();
        setWeights(loadedWeights);

        const userCompany = await fetchCompanyForUser(currentUser.uid);
        setCompany(userCompany);

        if (isAdmin) {
          const [comps, cams, obs, comms, uploads] = await Promise.all([
            fetchAllCompanies(),
            fetchCamerasForScope(currentUser.uid, true),
            fetchObservationsForScope(currentUser.uid, true),
            fetchCommunicationsForScope(currentUser.uid, true),
            fetchMediaUploadsForScope(currentUser.uid, true),
          ]);
          setAllCompanies(comps);
          setCameras(userCompany ? cams.filter((c) => c.companyId === userCompany.companyId || isAdmin) : cams);
          setObservations(obs);
          setCommunications(comms);
          setMediaUploads(uploads);
        } else if (userCompany) {
          const [cams, obs, comms, uploads] = await Promise.all([
            fetchCamerasForScope(currentUser.uid, false),
            fetchObservationsForScope(currentUser.uid, false),
            fetchCommunicationsForScope(currentUser.uid, false),
            fetchMediaUploadsForScope(currentUser.uid, false),
          ]);
          setCameras(cams);
          setObservations(obs);
          setCommunications(comms);
          setMediaUploads(uploads);
        }
      } finally {
        setLoadingData(false);
      }
    },
    []
  );

  useEffect(() => {
    if (authReady && user) {
      loadWorkspaceData(user, isIntelsenseAdmin);
    } else if (authReady && !user) {
      setCompany(null);
      setAllCompanies([]);
      setCameras([]);
      setObservations([]);
      setWeights([]);
      setCommunications([]);
      setMediaUploads([]);
      setForceAdminView(false);
    }
  }, [authReady, user, isIntelsenseAdmin, loadWorkspaceData]);

  const handleGoogleSignIn = async () => {
    setAuthError('');
    try {
      await signInWithGoogle();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('popup-closed-by-user') || msg.includes('access_denied')) {
        setAuthError(
          'Sign-in did not complete. If Google showed "Error 403: access_denied", add the email to Test users or click "Publish App" under Google Cloud Console → Google Auth Platform → Audience.'
        );
      } else {
        setAuthError(msg || 'Google Sign-In was interrupted.');
      }
    }
  };

  const handleSignOut = async () => {
    clearDriveAccessToken();
    await signOut(auth);
  };

  const handleRegisterCompany = async (params: {
    companyName: string;
    adminName: string;
    trialDurationDays: number;
    voluntaryConsent: boolean;
    seedStarterStreams: boolean;
  }) => {
    if (!user) return;
    const activeWeight = weights.find((w) => w.isActive) || weights[0] || null;
    const created = await registerCompanyAdmin({
      ownerUid: user.uid,
      ownerEmail: user.email || '',
      companyName: params.companyName,
      adminName: params.adminName,
      trialDurationDays: params.trialDurationDays,
      voluntaryConsent: params.voluntaryConsent,
      seedStarterStreams: params.seedStarterStreams,
      activeWeight,
    });
    setCompany(created);
    await loadWorkspaceData(user, isIntelsenseAdmin);
    showToast('Company Admin workspace registered successfully.');
  };

  const activeWeight = useMemo(
    () => weights.find((w) => w.isActive) || weights[0] || null,
    [weights]
  );

  const qualifiedObservations = useMemo(
    () => observations.filter((o) => o.confidence >= MIN_DETECTION_CONFIDENCE),
    [observations]
  );

  const metrics = useMemo(() => {
    const totalObs = qualifiedObservations.length;
    const compliantObs = qualifiedObservations.filter((o) => o.status === 'compliant').length;
    const violationObs = qualifiedObservations.filter((o) => o.status === 'violation').length;
    const complianceRate =
      totalObs > 0 ? Math.round((compliantObs / totalObs) * 100) : 100;

    const trialDaysLeft = company
      ? Math.max(
          0,
          Math.ceil(
            (new Date(company.trialExpiresAt).getTime() - Date.now()) /
              (24 * 3600 * 1000)
          )
        )
      : 0;

    return {
      totalObs,
      compliantObs,
      violationObs,
      complianceRate,
      trialDaysLeft,
    };
  }, [qualifiedObservations, company]);

  // Handlers
  const handleAddCamera = async (params: {
    locationName: string;
    rtspUrl: string;
    requiredPpe: PpeType[];
    feedImageKey: string;
    activeWeightId: string;
  }) => {
    if (!user || !company) return;
    const newCam = await addCameraStream({
      company,
      ...params,
    });
    setCameras((prev) => [...prev, newCam]);
    setCompany((prev) =>
      prev ? { ...prev, cameraCount: prev.cameraCount + 1 } : prev
    );
    showToast(`Connected ${params.locationName}`);
  };

  const handleToggleStream = async (cam: CameraStream) => {
    const nextStatus = cam.streamStatus === 'online' ? 'paused' : 'online';
    await updateCameraStreamStatus(cam.cameraId, { streamStatus: nextStatus });
    setCameras((prev) =>
      prev.map((c) =>
        c.cameraId === cam.cameraId ? { ...c, streamStatus: nextStatus } : c
      )
    );
    showToast(`${cam.locationName} set to ${nextStatus}`);
  };

  const handleRunInspection = async (
    cam: CameraStream,
    ppeType: PpeType,
    status: 'compliant' | 'violation'
  ) => {
    const weight =
      weights.find((w) => w.weightId === cam.activeWeightId) || activeWeight;
    const obs = await recordPpeObservation({
      camera: cam,
      ppeType,
      status,
      confidence: status === 'compliant' ? 0.94 : 0.88,
      workerLabel: `Operator #${Math.floor(10 + Math.random() * 80)}`,
      weightId: weight?.weightId || 'weight_yolov8_ppe_v4',
      weightName: weight
        ? `${weight.name} v${weight.version}`
        : 'SafetyVision-YOLOv8x-PPE v4.2.0',
    });
    setObservations((prev) => [obs, ...prev]);
    setCameras((prev) =>
      prev.map((c) =>
        c.cameraId === cam.cameraId
          ? {
              ...c,
              ppeComplianceStatus: status === 'violation' ? 'violation' : 'compliant',
            }
          : c
      )
    );
    showToast(`Logged ${ppeType} ${status} on ${cam.locationName}`);
  };

  const handleDeleteCamera = async (cam: CameraStream) => {
    await removeCameraStream(cam, company?.cameraCount ?? cameras.length);
    setCameras((prev) => prev.filter((c) => c.cameraId !== cam.cameraId));
    setCompany((prev) =>
      prev ? { ...prev, cameraCount: Math.max(0, prev.cameraCount - 1) } : prev
    );
    showToast(`Removed ${cam.locationName}`);
  };

  const handleDeleteObservation = async (observationId: string) => {
    await deleteObservationRecord(observationId);
    setObservations((prev) =>
      prev.filter((o) => o.observationId !== observationId)
    );
    showToast('Observation record deleted.');
  };

  const handleAddWeight = async (params: {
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
  }) => {
    const created = await addModelWeight({
      ...params,
      uploadedBy: user?.email || INTELSENSE_SUPPORT_EMAIL,
      existingWeights: weights,
    });
    setWeights((prev) => {
      const updated = params.activateImmediately
        ? prev.map((w) => ({ ...w, isActive: false }))
        : prev;
      return [created, ...updated];
    });
    showToast(`Registered weights ${created.name} v${created.version}`);
  };

  const handleActivateWeight = async (weightId: string) => {
    await activateModelWeight(weightId, weights);
    setWeights((prev) =>
      prev.map((w) => ({ ...w, isActive: w.weightId === weightId }))
    );
    showToast('Updated active production detection weights.');
  };

  const handleDeleteWeight = async (weightId: string) => {
    await deleteModelWeight(weightId);
    setWeights((prev) => prev.filter((w) => w.weightId !== weightId));
    showToast('Model weight deleted.');
  };

  const handleUpdateCompany = async (
    companyId: string,
    updates: Partial<
      Pick<
        Company,
        'accessStatus' | 'trialDurationDays' | 'trialExpiresAt' | 'maxCameras' | 'notes'
      >
    >
  ) => {
    await adminUpdateCompanyAccess(companyId, updates);
    setAllCompanies((prev) =>
      prev.map((c) => (c.companyId === companyId ? { ...c, ...updates } : c))
    );
    if (company?.companyId === companyId) {
      setCompany((prev) => (prev ? { ...prev, ...updates } : prev));
    }
    showToast('Updated company access permissions.');
  };

  const handleDeleteCompany = async (companyId: string) => {
    await adminDeleteCompany(companyId);
    setAllCompanies((prev) => prev.filter((c) => c.companyId !== companyId));
    if (company?.companyId === companyId) {
      setCompany(null);
    }
    showToast('Company record removed.');
  };

  const handleSendComm = async (params: {
    subject: string;
    category: CommunicationCategory;
    body: string;
  }) => {
    if (!user || !company) return;
    const msg = await sendAdminCommunication({
      companyId: company.companyId,
      senderUid: user.uid,
      senderEmail: user.email || '',
      ...params,
    });
    setCommunications((prev) => [msg, ...prev]);
    showToast(`Message routed to ${INTELSENSE_SUPPORT_EMAIL}`);
  };

  const handleReplyComm = async (
    messageId: string,
    status: CommunicationStatus,
    adminReply: string
  ) => {
    await replyAdminCommunication(messageId, status, adminReply);
    setCommunications((prev) =>
      prev.map((m) =>
        m.messageId === messageId ? { ...m, status, adminReply } : m
      )
    );
    showToast('Reply sent and ticket resolved.');
  };

  const handleSeedDemoWorkspace = async () => {
    if (!user || !company) return;
    await seedCompanyDemoData(company, activeWeight);
    await loadWorkspaceData(user, isIntelsenseAdmin);
    showToast('Sample RTSP locations and PPE observations added.');
  };

  const handleSaveMediaUpload = async (params: {
    fileName: string;
    mimeType: string;
    fileSizeBytes: number;
    driveFileId: string;
    driveWebViewLink: string;
    expiresAt: string;
    predictions: MediaPredictionItem[];
    summary: string;
  }) => {
    if (!user) return;
    const effectiveCompanyId =
      company?.companyId || allCompanies[0]?.companyId || 'intelsense-admin';
    const effectiveOwnerUid = company?.ownerUid || user.uid;
    const saved = await saveMediaUploadRecord({
      companyId: effectiveCompanyId,
      ownerUid: effectiveOwnerUid,
      ...params,
    });
    setMediaUploads((prev) => [saved, ...prev]);
  };

  const handleDeleteMediaUpload = async (uploadId: string) => {
    await deleteMediaUploadRecord(uploadId);
    setMediaUploads((prev) => prev.filter((u) => u.uploadId !== uploadId));
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <p className="text-sm font-medium text-slate-500">
          Initializing Safety Vision...
        </p>
      </div>
    );
  }

  // Gate 1: Unauthenticated OR non-admin without registered company -> Onboarding
  if (!user || (!company && !(isIntelsenseAdmin && forceAdminView))) {
    return (
      <AuthOnboardingView
        user={user}
        onGoogleSignIn={handleGoogleSignIn}
        onSignOut={handleSignOut}
        onRegisterCompany={handleRegisterCompany}
        isIntelsenseAdmin={isIntelsenseAdmin}
        onEnterAdminConsole={() => {
          setForceAdminView(true);
          setActiveSection('admin');
        }}
        authError={authError}
      />
    );
  }

  const navItems: Array<{
    id: ActiveSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'streams', label: 'RTSP Streams', icon: Camera },
    { id: 'media', label: 'Upload & Predict', icon: Upload },
    { id: 'analytics', label: 'PPE Analytics', icon: BarChart3 },
    { id: 'observations', label: 'Observations & Clips', icon: Film },
  ];
  if (isIntelsenseAdmin) {
    navItems.push({ id: 'admin', label: 'Intelsense Admin', icon: Cpu });
  }

  const sectionTitle =
    navItems.find((n) => n.id === activeSection)?.label || 'Overview';

  return (
    <div className="min-h-screen bg-[#F4F7FC] flex">
      {/* Intelsense Royal Blue Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-64 bg-[#072B7A] text-white flex flex-col justify-between transition-transform duration-200 lg:static lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div>
          <div className="px-4 py-4 bg-[#0B4DD8] border-b border-blue-700/60 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <IntelsenseLogo heightClass="h-9" />
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="lg:hidden p-1 text-blue-100 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex items-center justify-between px-1">
              <span className="text-sm font-display font-bold tracking-tight text-white">
                Safety Vision
              </span>
              <IntelsenseHologram size="sm" darkSurface />
            </div>
          </div>

          <nav className="p-3.5 space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveSection(item.id);
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-[#0B4DD8] text-white shadow-xs'
                      : 'text-blue-100/85 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Account Footer in Sidebar */}
        <div className="p-4 border-t border-white/10 space-y-3">
          {company && (
            <div className="text-xs space-y-1 px-2">
              <p className="font-semibold text-white truncate">{company.companyName}</p>
              <p className="text-blue-200/80 font-mono tabular-nums">
                {metrics.trialDaysLeft}d trial left · {company.cameraCount}/
                {company.maxCameras} cams
              </p>
            </div>
          )}
          <div className="flex items-center justify-between px-2 pt-1">
            <span className="text-[11px] font-mono text-blue-200/80 truncate max-w-[140px]">
              {user.email}
            </span>
            <button
              type="button"
              onClick={handleSignOut}
              title="Sign Out"
              className="p-1.5 text-blue-200 hover:text-white rounded-md hover:bg-white/10"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar Contract */}
        <header className="bg-white border-b border-blue-100 px-6 py-3.5 flex items-center justify-between gap-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 text-[#072B7A] hover:bg-blue-50 rounded-lg border border-blue-100"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-sm text-slate-500 truncate">
              <span className="font-semibold text-[#0B4DD8]">Safety Vision</span>
              <span aria-hidden="true" className="mx-2">
                /
              </span>
              <span className="font-semibold text-[#072B7A]">{sectionTitle}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {company && (
              <button
                type="button"
                onClick={() => setShowCommsModal(true)}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#0B4DD8] hover:bg-[#083CB0] rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Mail className="w-3.5 h-3.5" />
                Support ({INTELSENSE_SUPPORT_EMAIL})
              </button>
            )}
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 p-6 max-w-[1440px] w-full mx-auto space-y-6">
          {company?.accessStatus === 'suspended' && (
            <div className="bg-red-50 border border-red-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs font-medium text-red-800">
                Company evaluation access is suspended. Adding new RTSP streams is disabled until reactivated by{' '}
                <span className="font-mono">{INTELSENSE_SUPPORT_EMAIL}</span>.
              </p>
              <button
                type="button"
                onClick={() => setShowCommsModal(true)}
                className="px-3 py-1.5 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg"
              >
                Contact Admin
              </button>
            </div>
          )}

          {loadingData ? (
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              {[1, 2, 3, 4].map((idx) => (
                <div
                  key={idx}
                  className="h-28 bg-white border border-slate-200 rounded-xl animate-pulse"
                />
              ))}
            </div>
          ) : (
            <>
              {/* OVERVIEW */}
              {activeSection === 'overview' && (
                <div className="space-y-6">
                  {/* KPI Row */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    <div className="bg-white border border-slate-200 rounded-xl p-5">
                      <p className="text-xs text-slate-500">RTSP Camera Streams</p>
                      <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-slate-900">
                        {cameras.length} / {company?.maxCameras ?? 5}
                      </p>
                      <p className="mt-1 text-xs text-slate-500 tabular-nums">
                        {cameras.filter((c) => c.streamStatus === 'online').length} live ·{' '}
                        {company ? `${metrics.trialDaysLeft}d trial remaining` : 'Admin view'}
                      </p>
                    </div>

                    <div className="bg-white border border-slate-200 rounded-xl p-5">
                      <p className="text-xs text-slate-500">PPE Compliance Rate</p>
                      <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-[#0E7A20]">
                        {metrics.complianceRate}%
                      </p>
                      <p className="mt-1 text-xs text-slate-500 tabular-nums">
                        {metrics.compliantObs} compliant · ≥70% confidence
                      </p>
                    </div>

                    <div className="bg-white border border-slate-200 rounded-xl p-5">
                      <p className="text-xs text-slate-500">Active PPE Violations</p>
                      <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-red-600">
                        {metrics.violationObs}
                      </p>
                      <p className="mt-1 text-xs text-slate-500 tabular-nums">
                        5s clip &amp; snapshot evidence ready
                      </p>
                    </div>

                    <div className="bg-white border border-slate-200 rounded-xl p-5">
                      <p className="text-xs text-slate-500">Active Detection Weights</p>
                      <p className="mt-1.5 text-base font-semibold text-slate-900 truncate">
                        {activeWeight ? activeWeight.name : 'YOLOv8x-PPE'}
                      </p>
                      <p className="mt-1 text-xs font-mono tabular-nums text-[#0B4DD8]">
                        {activeWeight
                          ? `mAP@0.5 ${activeWeight.mAP50.toFixed(1)}% · ${activeWeight.avgLatencyMs.toFixed(1)} ms`
                          : 'v4.2.0'}
                      </p>
                    </div>
                  </div>

                  {/* Quick Empty-Workspace Seed Action if Company has 0 cameras */}
                  {company && cameras.length === 0 && (
                    <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900">
                          Populate Sample Location Streams &amp; PPE Logs
                        </h3>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Load 3 industrial RTSP camera feeds and 9 bifurcated PPE observations to evaluate analytics immediately.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={handleSeedDemoWorkspace}
                        className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#0B4DD8] hover:bg-[#083CB0] rounded-lg transition-colors whitespace-nowrap shrink-0"
                      >
                        <Activity className="w-4 h-4" />
                        Load Sample Streams
                      </button>
                    </div>
                  )}

                  {/* Per-Location PPE Status Strip */}
                  {cameras.length > 0 && (
                    <div className="bg-white border border-slate-200 rounded-xl p-5">
                      <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                        <h3 className="text-sm font-semibold text-slate-900">
                          Location PPE Compliance Status
                        </h3>
                        <button
                          type="button"
                          onClick={() => setActiveSection('streams')}
                          className="text-xs font-medium text-[#0B4DD8] hover:underline"
                        >
                          Manage RTSP Streams
                        </button>
                      </div>
                      <div className="mt-3 grid grid-cols-1 md:grid-cols-3 gap-3">
                        {cameras.map((cam) => (
                          <div
                            key={cam.cameraId}
                            className="p-3.5 border border-slate-200 rounded-lg flex items-center justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-slate-900 truncate">
                                {cam.locationName}
                              </p>
                              <p className="text-[11px] font-mono text-slate-500 truncate">
                                {cam.rtspUrl}
                              </p>
                            </div>
                            <span
                              className={`text-xs font-semibold capitalize shrink-0 ${
                                cam.ppeComplianceStatus === 'violation'
                                  ? 'text-red-700'
                                  : cam.ppeComplianceStatus === 'warning'
                                    ? 'text-amber-700'
                                    : 'text-emerald-700'
                              }`}
                            >
                              {cam.ppeComplianceStatus}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Analytics Charts */}
                  <AnalyticsCharts cameras={cameras} observations={qualifiedObservations} />

                  {/* Recent Observations & Downloads */}
                  <ObservationsTable
                    observations={qualifiedObservations}
                    isAdmin={isIntelsenseAdmin}
                    onDeleteObservation={handleDeleteObservation}
                  />
                </div>
              )}

              {/* STREAMS */}
              {activeSection === 'streams' && (
                <RtspMonitorGrid
                  company={company}
                  cameras={cameras}
                  weights={weights}
                  isAdmin={isIntelsenseAdmin}
                  onAddCamera={handleAddCamera}
                  onToggleStream={handleToggleStream}
                  onRunInspection={handleRunInspection}
                  onDeleteCamera={handleDeleteCamera}
                />
              )}

              {/* UPLOAD & PREDICT (50 MB DRIVE) */}
              {activeSection === 'media' && (
                <MediaPredictionPanel
                  company={company}
                  activeWeight={activeWeight}
                  uploads={mediaUploads}
                  onSaveUpload={handleSaveMediaUpload}
                  onDeleteUploadRecord={handleDeleteMediaUpload}
                  onNotify={showToast}
                />
              )}

              {/* ANALYTICS */}
              {activeSection === 'analytics' && (
                <AnalyticsCharts cameras={cameras} observations={qualifiedObservations} />
              )}

              {/* OBSERVATIONS */}
              {activeSection === 'observations' && (
                <ObservationsTable
                  observations={qualifiedObservations}
                  isAdmin={isIntelsenseAdmin}
                  onDeleteObservation={handleDeleteObservation}
                />
              )}

              {/* INTELSENSE ADMIN CONSOLE */}
              {activeSection === 'admin' && isIntelsenseAdmin && (
                <IntelsenseAdminConsole
                  adminEmail={user.email || INTELSENSE_SUPPORT_EMAIL}
                  weights={weights}
                  companies={allCompanies}
                  communications={communications}
                  onAddWeight={handleAddWeight}
                  onActivateWeight={handleActivateWeight}
                  onDeleteWeight={handleDeleteWeight}
                  onUpdateCompany={handleUpdateCompany}
                  onDeleteCompany={handleDeleteCompany}
                  onReplyCommunication={handleReplyComm}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Company Support / Admin Communication Modal */}
      {showCommsModal && company && (
        <CompanyCommunicationModal
          company={company}
          communications={communications}
          onSend={handleSendComm}
          onClose={() => setShowCommsModal(false)}
        />
      )}

      {/* Non-blocking Toast */}
      {toastMessage && (
        <div className="fixed bottom-5 right-5 z-50 bg-[#072B7A] text-white text-xs font-medium px-4 py-2.5 rounded-lg border border-blue-500/40">
          {toastMessage}
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <SafetyVisionWorkspace />
    </ErrorBoundary>
  );
}
