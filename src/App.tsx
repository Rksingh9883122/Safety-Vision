import { useCallback, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, signOut, User } from 'firebase/auth';
import {
  Activity,
  ArrowLeft,
  BarChart3,
  Camera,
  Copy,
  Cpu,
  Film,
  LayoutDashboard,
  LogOut,
  Mail,
  Menu,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { AnalyticsCharts } from './components/AnalyticsCharts';
import {
  AuthOnboardingView,
  CompanyRegistrationInput,
} from './components/AuthOnboardingView';
import { CompanyCommunicationModal } from './components/CompanyCommunicationModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { IntelsenseAdminConsole } from './components/IntelsenseAdminConsole';
import { IntelsenseHologram, IntelsenseLogo } from './components/IntelsenseBrand';
import { MediaPredictionPanel } from './components/MediaPredictionPanel';
import { ObservationsTable } from './components/ObservationsTable';
import { RtspMonitorGrid } from './components/RtspMonitorGrid';
import { maskEngineLabel } from './utils/branding';
import {
  auth,
  clearDriveAccessToken,
  signInWithGoogle,
  testConnection,
} from './firebase';
import {
  addDemoCameraStream,
  adminDeleteDemoCamera,
  adminDeleteDemoCompany,
  adminDeleteDemoObservation,
  adminReplyDemoCommunication,
  adminUpdateDemoCameraConfig,
  adminUpdateDemoCompany,
  deleteDemoCameraStream,
  deleteDemoMediaUpload,
  DemoRegistrationResponse,
  fetchAdminDemoOverview,
  recordDemoObservation,
  registerDemoCompanyForLink,
  saveDemoMediaUpload,
  sendDemoCommunication,
  updateDemoCameraStatus,
  verifyDemoAccessLink,
} from './services/demoAccessService';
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
  PPE_TYPES,
  PpeObservation,
  PpeType,
  TimeframeRange,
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
  const [adminSubTab, setAdminSubTab] = useState<'weights' | 'streams' | 'companies' | 'comms'>('companies');
  const [dashboardTimeframe, setDashboardTimeframe] = useState<TimeframeRange>('year');
  const [forceAdminView, setForceAdminView] = useState(false);
  const [inspectedCompanyId, setInspectedCompanyId] = useState<string | null>(null);
  const [showCommsModal, setShowCommsModal] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // In-memory 7-day masked direct-login demo session (never stored in localStorage/sessionStorage)
  const [demoToken, setDemoToken] = useState<string | null>(null);
  const [demoMaskedLink, setDemoMaskedLink] = useState<string | null>(null);
  const [demoVerifying, setDemoVerifying] = useState<boolean>(false);
  const [demoLinkError, setDemoLinkError] = useState<string>('');

  const isIntelsenseAdmin = Boolean(
    !demoToken &&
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

  // Automatically log in when visiting a personal 7-day masked link (/d/<token>)
  useEffect(() => {
    const match = window.location.pathname.match(/^\/d\/([A-Za-z0-9_\-]{16,128})$/);
    if (!match) return;
    const token = match[1];
    let cancelled = false;
    setDemoVerifying(true);
    setDemoLinkError('');

    verifyDemoAccessLink(token)
      .then((ws) => {
        if (cancelled) return;
        setDemoToken(token);
        setDemoMaskedLink(`${window.location.origin}/d/${token}`);
        setCompany(ws.company);
        setCameras(ws.cameras);
        setObservations(ws.observations);
        setMediaUploads(ws.mediaUploads);
        setCommunications(ws.communications);
        setActiveSection('overview');
      })
      .catch((err) => {
        if (cancelled) return;
        setDemoLinkError(
          err instanceof Error
            ? err.message
            : 'This 7-day demo access link is invalid or expired.'
        );
        window.history.replaceState(null, '', '/');
      })
      .finally(() => {
        if (!cancelled) setDemoVerifying(false);
      });

    return () => {
      cancelled = true;
    };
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
          const idToken = await currentUser.getIdToken();
          const [comps, cams, obs, comms, uploads, demoOverview] = await Promise.all([
            fetchAllCompanies(),
            fetchCamerasForScope(currentUser.uid, true),
            fetchObservationsForScope(currentUser.uid, true),
            fetchCommunicationsForScope(currentUser.uid, true),
            fetchMediaUploadsForScope(currentUser.uid, true),
            fetchAdminDemoOverview(idToken).catch(() => ({
              companies: [] as Company[],
              cameras: [] as CameraStream[],
              observations: [] as PpeObservation[],
              mediaUploads: [] as MediaUploadRecord[],
              communications: [] as AdminCommunication[],
            })),
          ]);
          const toTimestampMs = (val: unknown): number => {
            if (!val) return 0;
            if (typeof val === 'number') return val;
            if (typeof val === 'string') return Date.parse(val) || 0;
            if (val instanceof Date) return val.getTime();
            if (typeof val === 'object') {
              const maybeTs = val as { toMillis?: () => number; seconds?: number };
              if (typeof maybeTs.toMillis === 'function') return maybeTs.toMillis();
              if (typeof maybeTs.seconds === 'number') return maybeTs.seconds * 1000;
            }
            return 0;
          };
          const mergedCompanies = [...comps, ...demoOverview.companies].sort(
            (a, b) => toTimestampMs(b.createdAt) - toTimestampMs(a.createdAt)
          );
          setAllCompanies(mergedCompanies);
          setCameras([...cams, ...demoOverview.cameras]);
          setObservations(
            [...obs, ...demoOverview.observations].sort(
              (a, b) => toTimestampMs(b.observedAt) - toTimestampMs(a.observedAt)
            )
          );
          setCommunications(
            [...comms, ...demoOverview.communications].sort(
              (a, b) => toTimestampMs(b.createdAt) - toTimestampMs(a.createdAt)
            )
          );
          setMediaUploads(
            [...uploads, ...demoOverview.mediaUploads].sort(
              (a, b) => toTimestampMs(b.createdAt) - toTimestampMs(a.createdAt)
            )
          );

          const pathMatch = window.location.pathname.match(/^\/c\/([^/]+)$/);
          if (
            pathMatch &&
            mergedCompanies.some((c) => c.companyId === pathMatch[1])
          ) {
            setInspectedCompanyId(pathMatch[1]);
            setForceAdminView(true);
          }
        } else if (userCompany) {
          const expectedPath = `/c/${userCompany.companyId}`;
          if (window.location.pathname !== expectedPath) {
            window.history.replaceState(null, '', expectedPath);
          }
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
    if (demoToken) return;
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
      setInspectedCompanyId(null);
    }
  }, [authReady, user, isIntelsenseAdmin, demoToken, loadWorkspaceData]);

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
    setInspectedCompanyId(null);
    setForceAdminView(false);
    if (demoToken) {
      setDemoToken(null);
      setDemoMaskedLink(null);
      setCompany(null);
      setCameras([]);
      setObservations([]);
      setMediaUploads([]);
      setCommunications([]);
      window.history.pushState(null, '', '/');
    } else if (
      window.location.pathname.startsWith('/c/') ||
      window.location.pathname.startsWith('/d/')
    ) {
      window.history.pushState(null, '', '/');
    }
    if (user) {
      await signOut(auth);
    }
  };

  const handleRegisterCompany = async (params: CompanyRegistrationInput) => {
    if (!user) return;
    const activeWeight = weights.find((w) => w.isActive) || weights[0] || null;
    const fallbackAdminName =
      user.displayName?.trim() ||
      (user.email ? user.email.split('@')[0] : params.companyName);
    const created = await registerCompanyAdmin({
      ownerUid: user.uid,
      ownerEmail: user.email || params.companyEmail,
      companyName: params.companyName,
      companyEmail: params.companyEmail,
      companyWebsite: params.companyWebsite,
      businessType: params.businessType,
      adminName: fallbackAdminName,
      trialDurationDays: params.trialDurationDays,
      voluntaryConsent: params.voluntaryConsent,
      seedStarterStreams: params.seedStarterStreams,
      activeWeight,
    });
    setCompany(created);
    if (!isIntelsenseAdmin) {
      window.history.replaceState(null, '', `/c/${created.companyId}`);
    }
    await loadWorkspaceData(user, isIntelsenseAdmin);
    showToast(
      `Company registered for ${params.trialDurationDays}-day free evaluation.`
    );
  };

  const handleRegisterForDemoLink = async (
    params: CompanyRegistrationInput
  ): Promise<DemoRegistrationResponse> => {
    setAuthError('');
    setDemoLinkError('');
    return registerDemoCompanyForLink({
      companyName: params.companyName,
      companyEmail: params.companyEmail,
      companyWebsite: params.companyWebsite,
      businessType: params.businessType,
      voluntaryConsent: params.voluntaryConsent,
    });
  };

  const handleOpenDemoLink = async (token: string, maskedLink: string) => {
    const ws = await verifyDemoAccessLink(token);
    window.history.pushState(null, '', `/d/${token}`);
    setDemoToken(token);
    setDemoMaskedLink(maskedLink);
    setCompany(ws.company);
    setCameras(ws.cameras);
    setObservations(ws.observations);
    setMediaUploads(ws.mediaUploads);
    setCommunications(ws.communications);
    setActiveSection('overview');
    showToast('Signed in via your 7-day direct access link.');
  };

  const activeWeight = useMemo(
    () => weights.find((w) => w.isActive) || weights[0] || null,
    [weights]
  );

  const activeCompany = useMemo(() => {
    if (isIntelsenseAdmin && inspectedCompanyId) {
      return allCompanies.find((c) => c.companyId === inspectedCompanyId) || null;
    }
    return company;
  }, [isIntelsenseAdmin, inspectedCompanyId, allCompanies, company]);

  const scopedCameras = useMemo(() => {
    if (isIntelsenseAdmin && inspectedCompanyId) {
      return cameras.filter((c) => c.companyId === inspectedCompanyId);
    }
    if (!isIntelsenseAdmin && company) {
      return cameras.filter((c) => c.companyId === company.companyId);
    }
    return cameras;
  }, [isIntelsenseAdmin, inspectedCompanyId, cameras, company]);

  const scopedObservations = useMemo(() => {
    if (isIntelsenseAdmin && inspectedCompanyId) {
      return observations.filter((o) => o.companyId === inspectedCompanyId);
    }
    if (!isIntelsenseAdmin && company) {
      return observations.filter((o) => o.companyId === company.companyId);
    }
    return observations;
  }, [isIntelsenseAdmin, inspectedCompanyId, observations, company]);

  const scopedMediaUploads = useMemo(() => {
    if (isIntelsenseAdmin && inspectedCompanyId) {
      return mediaUploads.filter((u) => u.companyId === inspectedCompanyId);
    }
    if (!isIntelsenseAdmin && company) {
      return mediaUploads.filter((u) => u.companyId === company.companyId);
    }
    return mediaUploads;
  }, [isIntelsenseAdmin, inspectedCompanyId, mediaUploads, company]);

  const scopedCommunications = useMemo(() => {
    if (isIntelsenseAdmin && inspectedCompanyId) {
      return communications.filter((m) => m.companyId === inspectedCompanyId);
    }
    if (!isIntelsenseAdmin && company) {
      return communications.filter((m) => m.companyId === company.companyId);
    }
    return communications;
  }, [isIntelsenseAdmin, inspectedCompanyId, communications, company]);

  const parseRecordMs = (val: unknown): number => {
    if (!val) return 0;
    if (typeof val === 'string' || typeof val === 'number') {
      const ms = new Date(val).getTime();
      return Number.isFinite(ms) ? ms : 0;
    }
    if (typeof val === 'object' && val !== null) {
      if ('toMillis' in val && typeof (val as { toMillis?: unknown }).toMillis === 'function') {
        return (val as { toMillis: () => number }).toMillis();
      }
      if ('seconds' in val && typeof (val as { seconds?: unknown }).seconds === 'number') {
        return (val as { seconds: number }).seconds * 1000;
      }
    }
    return 0;
  };

  const timeframeCutoffMs = useMemo(() => {
    const now = Date.now();
    const hour = 3600 * 1000;
    if (dashboardTimeframe === '24h') return now - 24 * hour;
    if (dashboardTimeframe === 'week') return now - 7 * 24 * hour;
    if (dashboardTimeframe === 'month') return now - 30 * 24 * hour;
    return now - 365 * 24 * hour;
  }, [dashboardTimeframe]);

  const qualifiedObservations = useMemo(
    () => scopedObservations.filter((o) => o.confidence >= MIN_DETECTION_CONFIDENCE),
    [scopedObservations]
  );

  const filteredObservations = useMemo(
    () =>
      qualifiedObservations.filter((o) => {
        const ts = parseRecordMs(o.observedAt) || parseRecordMs(o.createdAt);
        return ts === 0 || ts >= timeframeCutoffMs;
      }),
    [qualifiedObservations, timeframeCutoffMs]
  );

  const filteredMediaPredictions = useMemo(() => {
    const list: Array<{ ppeType: PpeType; status: 'compliant' | 'violation'; ts: number }> = [];
    for (const upload of scopedMediaUploads) {
      if (upload.status === 'deleted') continue;
      const ts = parseRecordMs(upload.createdAt);
      if (ts !== 0 && ts < timeframeCutoffMs) continue;
      for (const pred of upload.predictions || []) {
        if (pred.confidence >= MIN_DETECTION_CONFIDENCE) {
          list.push({ ppeType: pred.ppeType, status: pred.status, ts });
        }
      }
    }
    return list;
  }, [scopedMediaUploads, timeframeCutoffMs]);

  const metrics = useMemo(() => {
    const streamPositive = filteredObservations.filter((o) => o.status === 'compliant').length;
    const streamNegative = filteredObservations.filter((o) => o.status === 'violation').length;
    const mediaPositive = filteredMediaPredictions.filter((p) => p.status === 'compliant').length;
    const mediaNegative = filteredMediaPredictions.filter((p) => p.status === 'violation').length;

    const compliantObs = streamPositive + mediaPositive;
    const violationObs = streamNegative + mediaNegative;
    const totalObs = compliantObs + violationObs;
    const complianceRate =
      totalObs > 0 ? Number(((compliantObs / totalObs) * 100).toFixed(1)) : 0;
    const violationRate =
      totalObs > 0 ? Number(((violationObs / totalObs) * 100).toFixed(1)) : 0;

    const byPpe = PPE_TYPES.map((ppe) => {
      const pos =
        filteredObservations.filter((o) => o.ppeType === ppe && o.status === 'compliant').length +
        filteredMediaPredictions.filter((p) => p.ppeType === ppe && p.status === 'compliant').length;
      const neg =
        filteredObservations.filter((o) => o.ppeType === ppe && o.status === 'violation').length +
        filteredMediaPredictions.filter((p) => p.ppeType === ppe && p.status === 'violation').length;
      const total = pos + neg;
      const pct = total > 0 ? Number(((pos / total) * 100).toFixed(1)) : null;
      return { ppe, positive: pos, negative: neg, total, compliancePct: pct };
    });

    const trialDaysLeft = activeCompany
      ? Math.max(
          0,
          Math.ceil(
            (new Date(activeCompany.trialExpiresAt).getTime() - Date.now()) /
              (24 * 3600 * 1000)
          )
        )
      : 0;

    return {
      totalObs,
      compliantObs,
      violationObs,
      streamTotal: streamPositive + streamNegative,
      mediaTotal: mediaPositive + mediaNegative,
      complianceRate,
      violationRate,
      byPpe,
      trialDaysLeft,
    };
  }, [filteredObservations, filteredMediaPredictions, activeCompany]);

  // Handlers
  const handleAddCamera = async (params: {
    workplace: string;
    zone: string;
    locationName: string;
    rtspUrl: string;
    requiredPpe?: PpeType[];
    activeWeightId?: string;
  }) => {
    if (demoToken) {
      const newCam = await addDemoCameraStream(demoToken, {
        workplace: params.workplace,
        zone: params.zone,
        locationName: params.locationName,
        rtspUrl: params.rtspUrl,
      });
      setCameras((prev) => [...prev, newCam]);
      setCompany((prev) =>
        prev ? { ...prev, cameraCount: prev.cameraCount + 1 } : prev
      );
      showToast(`Connected ${params.locationName}`);
      return;
    }

    const targetCompany = activeCompany || (isIntelsenseAdmin ? allCompanies[0] : null);
    if (!user || !targetCompany) {
      throw new Error('Register a company workspace before connecting an RTSP camera stream.');
    }
    if (isIntelsenseAdmin && targetCompany.companyId.startsWith('demo_')) {
      throw new Error(
        'New RTSP streams for 7-day demo-link companies are added from their link workspace. Use Intelsense Admin to govern models, PPE classes, or access.'
      );
    }

    const assignedWeightId =
      isIntelsenseAdmin && params.activeWeightId
        ? params.activeWeightId
        : activeWeight?.weightId || 'weight_yolov8_ppe_v4';
    const assignedPpe: PpeType[] =
      isIntelsenseAdmin && params.requiredPpe && params.requiredPpe.length > 0
        ? params.requiredPpe
        : activeWeight && activeWeight.classes.length > 0
          ? activeWeight.classes
          : ['Hardhat', 'High-Vis Vest', 'Safety Goggles'];

    const newCam = await addCameraStream({
      company: targetCompany,
      workplace: params.workplace,
      zone: params.zone,
      locationName: params.locationName,
      rtspUrl: params.rtspUrl,
      requiredPpe: assignedPpe,
      feedImageKey: 'assembly_floor',
      activeWeightId: assignedWeightId,
    });
    setCameras((prev) => [...prev, newCam]);
    setAllCompanies((prev) =>
      prev.map((c) =>
        c.companyId === targetCompany.companyId
          ? { ...c, cameraCount: c.cameraCount + 1 }
          : c
      )
    );
    if (company && company.companyId === targetCompany.companyId) {
      setCompany((prev) =>
        prev ? { ...prev, cameraCount: prev.cameraCount + 1 } : prev
      );
    }
    showToast(`Connected ${params.locationName}`);
  };

  const handleAdminUpdateCameraConfig = async (
    cameraId: string,
    updates: { activeWeightId: string; requiredPpe: PpeType[] }
  ) => {
    if (!isIntelsenseAdmin || !user) return;
    const cam = cameras.find((c) => c.cameraId === cameraId);
    if (cam?.companyId.startsWith('demo_')) {
      const idToken = await user.getIdToken();
      await adminUpdateDemoCameraConfig(idToken, cameraId, updates);
    } else {
      await updateCameraStreamStatus(cameraId, updates);
    }
    setCameras((prev) =>
      prev.map((c) => (c.cameraId === cameraId ? { ...c, ...updates } : c))
    );
    showToast('Stream detection model & PPE classes updated.');
  };

  const handleToggleStream = async (cam: CameraStream) => {
    const nextStatus = cam.streamStatus === 'online' ? 'paused' : 'online';
    if (demoToken) {
      await updateDemoCameraStatus(demoToken, cam.cameraId, nextStatus);
    } else if (isIntelsenseAdmin && user && cam.companyId.startsWith('demo_')) {
      const idToken = await user.getIdToken();
      await adminUpdateDemoCameraConfig(idToken, cam.cameraId, {
        streamStatus: nextStatus,
      });
    } else {
      await updateCameraStreamStatus(cam.cameraId, { streamStatus: nextStatus });
    }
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
    if (isIntelsenseAdmin && !demoToken && cam.companyId.startsWith('demo_')) {
      showToast('Demo-link inspection events are logged from that company’s workspace.');
      return;
    }
    const obs = demoToken
      ? await recordDemoObservation(demoToken, {
          cameraId: cam.cameraId,
          ppeType,
          status,
          confidence: status === 'compliant' ? 0.94 : 0.88,
          workerLabel: `Operator #${Math.floor(10 + Math.random() * 80)}`,
        })
      : await recordPpeObservation({
          camera: cam,
          ppeType,
          status,
          confidence: status === 'compliant' ? 0.94 : 0.88,
          workerLabel: `Operator #${Math.floor(10 + Math.random() * 80)}`,
          weightId:
            (weights.find((w) => w.weightId === cam.activeWeightId) || activeWeight)
              ?.weightId || 'weight_yolov8_ppe_v4',
          weightName: (() => {
            const weight =
              weights.find((w) => w.weightId === cam.activeWeightId) || activeWeight;
            return weight
              ? `${maskEngineLabel(weight.name)} v${weight.version}`
              : 'Safe Vision PPE v4.2.0';
          })(),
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
    if (demoToken) {
      await deleteDemoCameraStream(demoToken, cam.cameraId);
    } else if (isIntelsenseAdmin && user && cam.companyId.startsWith('demo_')) {
      const idToken = await user.getIdToken();
      await adminDeleteDemoCamera(idToken, cam.cameraId);
    } else {
      const ownerComp =
        allCompanies.find((c) => c.companyId === cam.companyId) || company;
      await removeCameraStream(cam, ownerComp?.cameraCount ?? cameras.length);
    }
    setCameras((prev) => prev.filter((c) => c.cameraId !== cam.cameraId));
    setAllCompanies((prev) =>
      prev.map((c) =>
        c.companyId === cam.companyId
          ? { ...c, cameraCount: Math.max(0, c.cameraCount - 1) }
          : c
      )
    );
    if (company?.companyId === cam.companyId) {
      setCompany((prev) =>
        prev ? { ...prev, cameraCount: Math.max(0, prev.cameraCount - 1) } : prev
      );
    }
    showToast(`Removed ${cam.locationName}`);
  };

  const handleDeleteObservation = async (observationId: string) => {
    const targetObs = observations.find((o) => o.observationId === observationId);
    if (isIntelsenseAdmin && user && targetObs?.companyId.startsWith('demo_')) {
      const idToken = await user.getIdToken();
      await adminDeleteDemoObservation(idToken, observationId);
    } else {
      await deleteObservationRecord(observationId);
    }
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
    if (companyId.startsWith('demo_') && user) {
      const idToken = await user.getIdToken();
      await adminUpdateDemoCompany(idToken, companyId, updates);
    } else {
      await adminUpdateCompanyAccess(companyId, updates);
    }
    setAllCompanies((prev) =>
      prev.map((c) => (c.companyId === companyId ? { ...c, ...updates } : c))
    );
    if (company?.companyId === companyId) {
      setCompany((prev) => (prev ? { ...prev, ...updates } : prev));
    }
    showToast('Updated company access permissions.');
  };

  const handleDeleteCompany = async (companyId: string) => {
    if (companyId.startsWith('demo_') && user) {
      const idToken = await user.getIdToken();
      await adminDeleteDemoCompany(idToken, companyId);
    } else {
      await adminDeleteCompany(companyId);
    }
    setAllCompanies((prev) => prev.filter((c) => c.companyId !== companyId));
    setCameras((prev) => prev.filter((c) => c.companyId !== companyId));
    setObservations((prev) => prev.filter((o) => o.companyId !== companyId));
    setMediaUploads((prev) => prev.filter((u) => u.companyId !== companyId));
    setCommunications((prev) => prev.filter((m) => m.companyId !== companyId));
    if (inspectedCompanyId === companyId) {
      setInspectedCompanyId(null);
      setActiveSection('admin');
      window.history.replaceState(null, '', '/');
    }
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
    if (demoToken) {
      const msg = await sendDemoCommunication(demoToken, params);
      setCommunications((prev) => [msg, ...prev]);
      showToast(`Message routed to ${INTELSENSE_SUPPORT_EMAIL}`);
      return;
    }
    if (!user || !activeCompany) return;
    const msg = await sendAdminCommunication({
      companyId: activeCompany.companyId,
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
    const targetMsg = communications.find((m) => m.messageId === messageId);
    if (isIntelsenseAdmin && user && targetMsg?.companyId.startsWith('demo_')) {
      const idToken = await user.getIdToken();
      await adminReplyDemoCommunication(idToken, messageId, status, adminReply);
    } else {
      await replyAdminCommunication(messageId, status, adminReply);
    }
    setCommunications((prev) =>
      prev.map((m) =>
        m.messageId === messageId ? { ...m, status, adminReply } : m
      )
    );
    showToast('Reply sent and ticket resolved.');
  };

  const handleSeedDemoWorkspace = async () => {
    if (!user || !activeCompany || activeCompany.companyId.startsWith('demo_')) return;
    await seedCompanyDemoData(activeCompany, activeWeight);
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
    if (demoToken) {
      const saved = await saveDemoMediaUpload(demoToken, params);
      setMediaUploads((prev) => [saved, ...prev]);
      return;
    }
    if (!user) return;
    const effectiveCompanyId =
      activeCompany?.companyId || allCompanies[0]?.companyId || 'intelsense-admin';
    const effectiveOwnerUid = activeCompany?.ownerUid || user.uid;
    const saved = await saveMediaUploadRecord({
      companyId: effectiveCompanyId,
      ownerUid: effectiveOwnerUid,
      ...params,
    });
    setMediaUploads((prev) => [saved, ...prev]);
  };

  const handleDeleteMediaUpload = async (uploadId: string) => {
    if (demoToken) {
      await deleteDemoMediaUpload(demoToken, uploadId);
      setMediaUploads((prev) => prev.filter((u) => u.uploadId !== uploadId));
      return;
    }
    await deleteMediaUploadRecord(uploadId);
    setMediaUploads((prev) => prev.filter((u) => u.uploadId !== uploadId));
  };

  if (!authReady || demoVerifying) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <p className="text-sm font-medium text-slate-500">
          {demoVerifying
            ? 'Verifying 7-day access link...'
            : 'Initializing Safety Vision...'}
        </p>
      </div>
    );
  }

  // Gate 1: Unauthenticated (neither Firebase user nor verified 7-day demo link) -> Onboarding
  const hasDemoSession = Boolean(demoToken && company);
  if (!hasDemoSession && (!user || (!company && !(isIntelsenseAdmin && forceAdminView)))) {
    return (
      <AuthOnboardingView
        user={user}
        onGoogleSignIn={handleGoogleSignIn}
        onSignOut={handleSignOut}
        onRegisterCompany={handleRegisterCompany}
        onRegisterForDemoLink={handleRegisterForDemoLink}
        onOpenDemoLink={handleOpenDemoLink}
        isIntelsenseAdmin={isIntelsenseAdmin}
        onEnterAdminConsole={() => {
          setForceAdminView(true);
          setActiveSection('admin');
        }}
        authError={authError}
        demoLinkError={demoLinkError}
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
                <div key={item.id}>
                  <button
                    type="button"
                    onClick={() => {
                      if (item.id === 'admin') {
                        setInspectedCompanyId(null);
                        window.history.replaceState(null, '', '/');
                      }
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

                  {item.id === 'admin' && isIntelsenseAdmin && (
                    <div className="mt-1 ml-4 pl-3 border-l border-white/15 space-y-0.5">
                      {(
                        [
                          { id: 'companies', label: 'Company Admins', icon: Users, count: allCompanies.length },
                          { id: 'weights', label: 'Model Weights', icon: Cpu, count: weights.length },
                          { id: 'streams', label: 'Stream PPE', icon: Camera, count: cameras.length },
                          {
                            id: 'comms',
                            label: 'Inbox',
                            icon: Mail,
                            count: communications.filter((c) => c.status !== 'resolved').length,
                          },
                        ] as const
                      ).map((sub) => {
                        const SubIcon = sub.icon;
                        const subActive = activeSection === 'admin' && adminSubTab === sub.id;
                        return (
                          <button
                            key={sub.id}
                            type="button"
                            onClick={() => {
                              setInspectedCompanyId(null);
                              window.history.replaceState(null, '', '/');
                              setActiveSection('admin');
                              setAdminSubTab(sub.id);
                              setMobileMenuOpen(false);
                            }}
                            className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                              subActive
                                ? 'bg-white/15 text-white'
                                : 'text-blue-200/85 hover:bg-white/10 hover:text-white'
                            }`}
                          >
                            <span className="inline-flex items-center gap-2 min-w-0 truncate">
                              <SubIcon className="w-3.5 h-3.5 shrink-0" />
                              <span className="truncate">{sub.label}</span>
                            </span>
                            <span className="text-[10px] font-mono tabular-nums text-blue-200/80">
                              {sub.count}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </nav>
        </div>

        {/* Account Footer in Sidebar */}
        <div className="p-4 border-t border-white/10 space-y-3">
          {activeCompany && (
            <div className="text-xs space-y-1 px-2">
              <p className="font-semibold text-white truncate">
                {activeCompany.companyName}
              </p>
              <p className="text-blue-200/80 font-mono tabular-nums">
                {metrics.trialDaysLeft}d{' '}
                {demoToken || activeCompany.companyId.startsWith('demo_')
                  ? 'demo link'
                  : 'trial'}{' '}
                left · {scopedCameras.length}/{activeCompany.maxCameras} cams
              </p>
            </div>
          )}
          {demoToken && demoMaskedLink && (
            <button
              type="button"
              onClick={() => {
                navigator.clipboard
                  .writeText(demoMaskedLink)
                  .then(() =>
                    showToast('Copied your 7-day direct access link.')
                  )
                  .catch(() => {});
              }}
              className="w-full flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium text-white bg-white/10 hover:bg-white/20 rounded-md transition-colors"
            >
              <Copy className="w-3.5 h-3.5" />
              Copy 7-Day Access Link
            </button>
          )}
          <div className="flex items-center justify-between px-2 pt-1">
            <span className="text-[11px] font-mono text-blue-200/80 truncate max-w-[140px]">
              {user?.email || company?.companyEmail || company?.ownerEmail}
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
            {activeCompany && !(isIntelsenseAdmin && inspectedCompanyId) && (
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
          {isIntelsenseAdmin && inspectedCompanyId && activeCompany && activeSection !== 'admin' && (
            <div className="bg-[#072B7A] text-white rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 border border-blue-500/40">
              <div className="text-xs space-y-0.5 min-w-0">
                <p className="font-semibold">
                  Managing Workspace: {activeCompany.companyName}
                </p>
                <p className="text-blue-100/90 font-mono">
                  {activeCompany.companyId.startsWith('demo_')
                    ? '7-Day Demo Link'
                    : 'Google Account'}{' '}
                  · {activeCompany.companyEmail || activeCompany.ownerEmail} · Status:{' '}
                  <span className="capitalize">{activeCompany.accessStatus}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setInspectedCompanyId(null);
                  setActiveSection('admin');
                  window.history.replaceState(null, '', '/');
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-white text-[#072B7A] hover:bg-blue-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to Admin Console
              </button>
            </div>
          )}

          {activeCompany?.accessStatus === 'suspended' && (
            <div className="bg-red-50 border border-red-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs font-medium text-red-800">
                Company evaluation access is suspended. Adding new RTSP streams is disabled until reactivated by{' '}
                <span className="font-mono">{INTELSENSE_SUPPORT_EMAIL}</span>.
              </p>
              {!(isIntelsenseAdmin && inspectedCompanyId) && (
                <button
                  type="button"
                  onClick={() => setShowCommsModal(true)}
                  className="px-3 py-1.5 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg"
                >
                  Contact Admin
                </button>
              )}
            </div>
          )}

          {loadingData ? (
            <div
              className={`grid grid-cols-1 ${
                isIntelsenseAdmin ? 'md:grid-cols-4' : 'md:grid-cols-3'
              } gap-4`}
            >
              {(isIntelsenseAdmin ? [1, 2, 3, 4] : [1, 2, 3]).map((idx) => (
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
                  {/* Timeframe Filter Bar (24 Hours / Week / Month / Year) */}
                  <div className="bg-white border border-slate-200 rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-sm font-semibold text-slate-900">
                        Total PPE Compliance Overview
                      </h2>
                      <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                        Combined across all 6 PPE classes (positive + negative observations ≥70% confidence)
                      </p>
                    </div>
                    <div
                      role="group"
                      aria-label="Dashboard timeframe filter"
                      className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg"
                    >
                      {(
                        [
                          { id: '24h', label: '24 Hours' },
                          { id: 'week', label: 'Week' },
                          { id: 'month', label: 'Month' },
                          { id: 'year', label: 'Year' },
                        ] as const
                      ).map((tf) => (
                        <button
                          key={tf.id}
                          type="button"
                          onClick={() => setDashboardTimeframe(tf.id)}
                          className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            dashboardTimeframe === tf.id
                              ? 'bg-[#0B4DD8] text-white shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {tf.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Primary Compliance KPI Row */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    <div className="bg-white border border-slate-200 rounded-xl p-5">
                      <p className="text-xs text-slate-500">Total PPE Compliance %</p>
                      <p
                        className={`mt-1.5 text-2xl font-semibold font-mono tabular-nums ${
                          metrics.totalObs === 0
                            ? 'text-slate-400'
                            : metrics.complianceRate >= 85
                              ? 'text-[#0E7A20]'
                              : metrics.complianceRate >= 70
                                ? 'text-amber-600'
                                : 'text-red-600'
                        }`}
                      >
                        {metrics.totalObs > 0 ? `${metrics.complianceRate.toFixed(1)}%` : '—'}
                      </p>
                      <div className="mt-2 h-2 w-full bg-slate-100 rounded-full overflow-hidden flex">
                        {metrics.totalObs > 0 && (
                          <>
                            <div
                              className="h-full bg-[#0E7A20] transition-all duration-300"
                              style={{ width: `${metrics.complianceRate}%` }}
                            />
                            <div
                              className="h-full bg-red-500 transition-all duration-300"
                              style={{ width: `${metrics.violationRate}%` }}
                            />
                          </>
                        )}
                      </div>
                      <p className="mt-1.5 text-[11px] text-slate-500 tabular-nums">
                        {metrics.compliantObs} positive ÷ {metrics.totalObs} total
                      </p>
                    </div>

                    <div className="bg-white border border-slate-200 rounded-xl p-5">
                      <p className="text-xs text-slate-500">Total Observations (Pos + Neg)</p>
                      <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-[#0B4DD8]">
                        {metrics.totalObs}
                      </p>
                      <p className="mt-1 text-xs text-slate-500 tabular-nums">
                        {metrics.streamTotal} stream · {metrics.mediaTotal} uploaded media
                      </p>
                    </div>

                    <div className="bg-white border border-slate-200 rounded-xl p-5">
                      <p className="text-xs text-slate-500">Total Positive Instances</p>
                      <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-[#0E7A20]">
                        {metrics.compliantObs}
                      </p>
                      <p className="mt-1 text-xs text-slate-500 tabular-nums">
                        {metrics.totalObs > 0
                          ? `${metrics.complianceRate.toFixed(1)}% compliant of all PPE`
                          : 'No detections in timeframe'}
                      </p>
                    </div>

                    <div className="bg-white border border-slate-200 rounded-xl p-5">
                      <p className="text-xs text-slate-500">Total Negative Instances</p>
                      <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-red-600">
                        {metrics.violationObs}
                      </p>
                      <p className="mt-1 text-xs text-slate-500 tabular-nums">
                        {metrics.totalObs > 0
                          ? `${metrics.violationRate.toFixed(1)}% violations of all PPE`
                          : 'No violations in timeframe'}
                      </p>
                    </div>
                  </div>

                  {/* Secondary Operational Strip */}
                  <div
                    className={`grid grid-cols-1 ${
                      isIntelsenseAdmin ? 'md:grid-cols-2' : 'md:grid-cols-1'
                    } gap-4`}
                  >
                    <div className="bg-white border border-slate-200 rounded-xl px-5 py-4 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-xs text-slate-500">RTSP Camera Streams</p>
                        <p className="mt-0.5 text-lg font-semibold font-mono tabular-nums text-slate-900">
                          {scopedCameras.length} / {activeCompany?.maxCameras ?? 1}
                        </p>
                      </div>
                      <p className="text-xs text-slate-500 tabular-nums">
                        {scopedCameras.filter((c) => c.streamStatus === 'online').length} live ·{' '}
                        {activeCompany
                          ? `${metrics.trialDaysLeft}d trial remaining`
                          : 'Admin view'}
                      </p>
                    </div>

                    {isIntelsenseAdmin && (
                      <div className="bg-white border border-slate-200 rounded-xl px-5 py-4 flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs text-slate-500">Active Detection Weights</p>
                          <p className="mt-0.5 text-sm font-semibold text-slate-900 truncate">
                            {activeWeight ? maskEngineLabel(activeWeight.name) : 'Safe Vision PPE'}
                          </p>
                        </div>
                        <p className="text-xs font-mono tabular-nums text-[#0B4DD8]">
                          {activeWeight
                            ? `mAP@0.5 ${activeWeight.mAP50.toFixed(1)}% · ${activeWeight.avgLatencyMs.toFixed(1)} ms`
                            : 'v4.2.0'}
                        </p>
                      </div>
                    )}
                  </div>

                  {/* Per-PPE Compliance Breakdown Table */}
                  <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                    <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900">
                          All-PPE Compliance Breakdown
                        </h3>
                        <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                          Positive, negative, total observations, and compliance % for each PPE class
                        </p>
                      </div>
                      <span className="text-xs font-mono tabular-nums font-semibold text-[#0B4DD8]">
                        {dashboardTimeframe === '24h'
                          ? 'Last 24 Hours'
                          : dashboardTimeframe === 'week'
                            ? 'Last 7 Days'
                            : dashboardTimeframe === 'month'
                              ? 'Last 30 Days'
                              : 'Last 12 Months'}
                      </span>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] font-medium text-slate-500">
                            <th className="py-2.5 px-4">PPE Class</th>
                            <th className="py-2.5 px-4 text-right">Positive (Compliant)</th>
                            <th className="py-2.5 px-4 text-right">Negative (Violation)</th>
                            <th className="py-2.5 px-4 text-right">Total Observations</th>
                            <th className="py-2.5 px-4 text-right">Compliance %</th>
                            <th className="py-2.5 px-4 w-40">Positive / Negative Ratio</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {metrics.byPpe.map((row) => {
                            const pct = row.compliancePct ?? 0;
                            const negPct = row.total > 0 ? 100 - pct : 0;
                            return (
                              <tr key={row.ppe} className="hover:bg-slate-50/70">
                                <td className="py-2.5 px-4 font-semibold text-slate-900">
                                  {row.ppe}
                                </td>
                                <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#0E7A20] font-medium">
                                  {row.positive}
                                </td>
                                <td className="py-2.5 px-4 text-right font-mono tabular-nums text-red-600 font-medium">
                                  {row.negative}
                                </td>
                                <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900 font-semibold">
                                  {row.total}
                                </td>
                                <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold">
                                  {row.compliancePct !== null ? (
                                    <span
                                      className={
                                        row.compliancePct >= 85
                                          ? 'text-[#0E7A20]'
                                          : row.compliancePct >= 70
                                            ? 'text-amber-600'
                                            : 'text-red-600'
                                      }
                                    >
                                      {row.compliancePct.toFixed(1)}%
                                    </span>
                                  ) : (
                                    <span className="text-slate-400">—</span>
                                  )}
                                </td>
                                <td className="py-2.5 px-4">
                                  <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden flex">
                                    {row.total > 0 && (
                                      <>
                                        <div
                                          className="h-full bg-[#0E7A20]"
                                          style={{ width: `${pct}%` }}
                                        />
                                        <div
                                          className="h-full bg-red-500"
                                          style={{ width: `${negPct}%` }}
                                        />
                                      </>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                          <tr className="bg-blue-50/50 border-t-2 border-slate-200 font-semibold">
                            <td className="py-3 px-4 text-slate-900">All PPE Combined</td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-[#0E7A20]">
                              {metrics.compliantObs}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-red-600">
                              {metrics.violationObs}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-[#0B4DD8]">
                              {metrics.totalObs}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900">
                              {metrics.totalObs > 0 ? `${metrics.complianceRate.toFixed(1)}%` : '—'}
                            </td>
                            <td className="py-3 px-4">
                              <div className="h-2 w-full bg-slate-200 rounded-full overflow-hidden flex">
                                {metrics.totalObs > 0 && (
                                  <>
                                    <div
                                      className="h-full bg-[#0E7A20]"
                                      style={{ width: `${metrics.complianceRate}%` }}
                                    />
                                    <div
                                      className="h-full bg-red-500"
                                      style={{ width: `${metrics.violationRate}%` }}
                                    />
                                  </>
                                )}
                              </div>
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Quick Empty-Workspace Seed Action if Company has 0 cameras */}
                  {activeCompany &&
                    scopedCameras.length === 0 &&
                    !activeCompany.companyId.startsWith('demo_') && (
                      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
                        <div>
                          <h3 className="text-sm font-semibold text-slate-900">
                            Populate Sample Location Streams &amp; PPE Logs
                          </h3>
                          <p className="text-xs text-slate-500 mt-0.5">
                            Load 1 sample RTSP camera feed and 9 bifurcated PPE observations to evaluate analytics immediately.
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
                  {scopedCameras.length > 0 && (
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
                        {scopedCameras.map((cam) => (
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
                  <AnalyticsCharts
                    cameras={scopedCameras}
                    observations={filteredObservations}
                    timeframe={dashboardTimeframe}
                    onTimeframeChange={setDashboardTimeframe}
                  />

                  {/* Recent Observations & Downloads */}
                  <ObservationsTable
                    observations={filteredObservations}
                    isAdmin={isIntelsenseAdmin}
                    onDeleteObservation={handleDeleteObservation}
                  />
                </div>
              )}

              {/* STREAMS */}
              {activeSection === 'streams' && (
                <RtspMonitorGrid
                  company={activeCompany}
                  cameras={scopedCameras}
                  weights={weights}
                  isAdmin={isIntelsenseAdmin}
                  onAddCamera={handleAddCamera}
                  onUpdateCameraConfig={
                    isIntelsenseAdmin ? handleAdminUpdateCameraConfig : undefined
                  }
                  onToggleStream={handleToggleStream}
                  onRunInspection={handleRunInspection}
                  onDeleteCamera={handleDeleteCamera}
                />
              )}

              {/* UPLOAD & PREDICT (50 MB INTELSENSE DRIVE) */}
              {activeSection === 'media' && (
                <MediaPredictionPanel
                  company={activeCompany}
                  activeWeight={activeWeight}
                  isAdmin={isIntelsenseAdmin}
                  uploads={scopedMediaUploads}
                  onSaveUpload={handleSaveMediaUpload}
                  onDeleteUploadRecord={handleDeleteMediaUpload}
                  onNotify={showToast}
                />
              )}

              {/* ANALYTICS */}
              {activeSection === 'analytics' && (
                <AnalyticsCharts
                  cameras={scopedCameras}
                  observations={filteredObservations}
                  timeframe={dashboardTimeframe}
                  onTimeframeChange={setDashboardTimeframe}
                />
              )}

              {/* OBSERVATIONS */}
              {activeSection === 'observations' && (
                <ObservationsTable
                  observations={filteredObservations}
                  isAdmin={isIntelsenseAdmin}
                  onDeleteObservation={handleDeleteObservation}
                />
              )}

              {/* INTELSENSE ADMIN CONSOLE */}
              {activeSection === 'admin' && isIntelsenseAdmin && (
                <IntelsenseAdminConsole
                  adminEmail={user?.email || INTELSENSE_SUPPORT_EMAIL}
                  weights={weights}
                  companies={allCompanies}
                  cameras={cameras}
                  communications={communications}
                  activeSubTab={adminSubTab}
                  onSubTabChange={setAdminSubTab}
                  onAddWeight={handleAddWeight}
                  onActivateWeight={handleActivateWeight}
                  onDeleteWeight={handleDeleteWeight}
                  onUpdateCompany={handleUpdateCompany}
                  onDeleteCompany={handleDeleteCompany}
                  onUpdateCameraConfig={handleAdminUpdateCameraConfig}
                  onReplyCommunication={handleReplyComm}
                  onInspectCompany={(comp) => {
                    setInspectedCompanyId(comp.companyId);
                    setActiveSection('overview');
                    window.history.replaceState(null, '', `/c/${comp.companyId}`);
                  }}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Company Support / Admin Communication Modal */}
      {showCommsModal && activeCompany && (
        <CompanyCommunicationModal
          company={activeCompany}
          communications={scopedCommunications}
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
