import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  increment,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  AdminCommunication,
  CameraStream,
  CommunicationCategory,
  CommunicationStatus,
  Company,
  INTELSENSE_SUPPORT_EMAIL,
  MAX_UPLOAD_BYTES,
  MediaPredictionItem,
  MediaUploadRecord,
  MIN_DETECTION_CONFIDENCE,
  ModelWeight,
  PPE_TYPES,
  PpeObservation,
  PpeType,
  WeightFramework,
} from '../types';

function makeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

function clampString(val: string, maxLen: number): string {
  return val.trim().slice(0, maxLen);
}

export async function fetchCompanyForUser(uid: string): Promise<Company | null> {
  const path = 'companies';
  try {
    const q = query(collection(db, path), where('ownerUid', '==', uid), limit(1));
    const snap = await getDocs(q);
    if (snap.empty) return null;
    return snap.docs[0].data() as Company;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function fetchAllCompanies(): Promise<Company[]> {
  const path = 'companies';
  try {
    const q = query(collection(db, path), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as Company);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function registerCompanyAdmin(params: {
  ownerUid: string;
  ownerEmail: string;
  companyName: string;
  companyEmail: string;
  companyWebsite: string;
  businessType: string;
  adminName: string;
  trialDurationDays: number;
  voluntaryConsent: boolean;
  seedStarterStreams: boolean;
  activeWeight?: ModelWeight | null;
}): Promise<Company> {
  if (!params.voluntaryConsent) {
    throw new Error('Voluntary performance evaluation consent is required.');
  }

  const companyId = makeId('comp');
  const clampedDays = Math.min(30, Math.max(7, Math.round(params.trialDurationDays)));
  const now = new Date();
  const expires = new Date(now.getTime() + clampedDays * 24 * 60 * 60 * 1000);

  const rawWebsite = params.companyWebsite.trim();
  const normalizedWebsite =
    rawWebsite && !/^https?:\/\//i.test(rawWebsite)
      ? `https://${rawWebsite}`
      : rawWebsite;

  const companyDoc: Company = {
    companyId,
    ownerUid: params.ownerUid,
    ownerEmail: clampString(params.ownerEmail, 200),
    companyName: clampString(params.companyName, 120),
    companyEmail: clampString(params.companyEmail || params.ownerEmail, 200),
    companyWebsite: clampString(normalizedWebsite, 200),
    businessType: clampString(params.businessType, 80),
    adminName: clampString(params.adminName || params.companyName, 120),
    loginMethod: 'google',
    voluntaryConsent: true,
    consentAcceptedAt: now.toISOString(),
    trialDurationDays: clampedDays,
    trialExpiresAt: expires.toISOString(),
    maxCameras: 5,
    cameraCount: 0,
    accessStatus: 'active',
    notes: 'Self-registered free performance evaluation account (5 RTSP streams cap).',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const companyPath = `companies/${companyId}`;
  try {
    await setDoc(doc(db, 'companies', companyId), companyDoc);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, companyPath);
  }

  if (params.seedStarterStreams) {
    await seedCompanyDemoData(companyDoc, params.activeWeight || null);
    companyDoc.cameraCount = 3;
  }

  return companyDoc;
}

export async function seedCompanyDemoData(
  company: Company,
  activeWeight: ModelWeight | null
): Promise<void> {
  const weightId = activeWeight?.weightId || 'weight_yolov8_ppe_v4';
  const weightName = activeWeight
    ? `${activeWeight.name} v${activeWeight.version}`
    : 'YOLOv8x-PPE-Industrial v4.2.0';

  const starterCameras: Omit<CameraStream, 'createdAt' | 'updatedAt'>[] = [
    {
      cameraId: makeId('cam'),
      companyId: company.companyId,
      ownerUid: company.ownerUid,
      locationName: 'Location 1 · Assembly Floor A',
      rtspUrl: 'rtsp://edge-gw-01.factory.local:554/stream1',
      streamStatus: 'online',
      ppeComplianceStatus: 'compliant',
      requiredPpe: ['Hardhat', 'High-Vis Vest', 'Safety Boots'],
      activeWeightId: weightId,
      feedImageKey: 'assembly_floor',
      fps: 24,
      lastCheckedAt: new Date().toISOString(),
    },
    {
      cameraId: makeId('cam'),
      companyId: company.companyId,
      ownerUid: company.ownerUid,
      locationName: 'Location 2 · Steel Welding Bay',
      rtspUrl: 'rtsp://edge-gw-02.factory.local:554/stream2',
      streamStatus: 'online',
      ppeComplianceStatus: 'violation',
      requiredPpe: ['Hardhat', 'Gloves', 'Safety Goggles', 'High-Vis Vest'],
      activeWeightId: weightId,
      feedImageKey: 'welding_bay',
      fps: 24,
      lastCheckedAt: new Date().toISOString(),
    },
    {
      cameraId: makeId('cam'),
      companyId: company.companyId,
      ownerUid: company.ownerUid,
      locationName: 'Location 3 · Warehouse Dock 04',
      rtspUrl: 'rtsp://edge-gw-03.factory.local:554/stream3',
      streamStatus: 'online',
      ppeComplianceStatus: 'warning',
      requiredPpe: ['Hardhat', 'High-Vis Vest', 'Safety Boots'],
      activeWeightId: weightId,
      feedImageKey: 'warehouse_dock',
      fps: 20,
      lastCheckedAt: new Date().toISOString(),
    },
  ];

  const cameraBatch = writeBatch(db);
  for (const cam of starterCameras) {
    cameraBatch.set(doc(db, 'cameras', cam.cameraId), {
      ...cam,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }
  cameraBatch.update(doc(db, 'companies', company.companyId), {
    cameraCount: Math.min(company.maxCameras, company.cameraCount + starterCameras.length),
    updatedAt: serverTimestamp(),
  });

  try {
    await cameraBatch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'cameras/companies');
  }

  // Seed 9 realistic bifurcated observations across locations & PPE types & months
  const now = Date.now();
  const sampleSpecs: Array<{
    camIdx: number;
    ppeType: PpeType;
    status: 'compliant' | 'violation';
    conf: number;
    worker: string;
    hoursAgo: number;
    monthOffset: number;
    bbox: [number, number, number, number];
  }> = [
    { camIdx: 0, ppeType: 'Hardhat', status: 'compliant', conf: 0.96, worker: 'Operator #14', hoursAgo: 2, monthOffset: 0, bbox: [0.48, 0.48, 0.12, 0.24] },
    { camIdx: 0, ppeType: 'High-Vis Vest', status: 'compliant', conf: 0.94, worker: 'Operator #18', hoursAgo: 5, monthOffset: 0, bbox: [0.54, 0.49, 0.11, 0.23] },
    { camIdx: 1, ppeType: 'Safety Goggles', status: 'violation', conf: 0.89, worker: 'Welder #04', hoursAgo: 1, monthOffset: 0, bbox: [0.45, 0.51, 0.14, 0.26] },
    { camIdx: 1, ppeType: 'Gloves', status: 'compliant', conf: 0.92, worker: 'Welder #07', hoursAgo: 18, monthOffset: 0, bbox: [0.51, 0.53, 0.12, 0.22] },
    { camIdx: 2, ppeType: 'Safety Boots', status: 'violation', conf: 0.87, worker: 'Loader #09', hoursAgo: 36, monthOffset: 0, bbox: [0.58, 0.52, 0.11, 0.24] },
    { camIdx: 2, ppeType: 'Hardhat', status: 'compliant', conf: 0.95, worker: 'Forklift Op #02', hoursAgo: 72, monthOffset: 1, bbox: [0.35, 0.38, 0.13, 0.28] },
    { camIdx: 1, ppeType: 'Respirator', status: 'violation', conf: 0.91, worker: 'Welder #02', hoursAgo: 140, monthOffset: 1, bbox: [0.22, 0.65, 0.13, 0.25] },
    { camIdx: 0, ppeType: 'Gloves', status: 'compliant', conf: 0.93, worker: 'Tech #11', hoursAgo: 320, monthOffset: 2, bbox: [0.76, 0.60, 0.12, 0.24] },
    { camIdx: 2, ppeType: 'High-Vis Vest', status: 'compliant', conf: 0.97, worker: 'Dock Lead #03', hoursAgo: 760, monthOffset: 3, bbox: [0.70, 0.50, 0.12, 0.26] },
  ];

  const obsBatch = writeBatch(db);
  for (const spec of sampleSpecs) {
    const cam = starterCameras[spec.camIdx];
    const obsDate = new Date(now - spec.hoursAgo * 3600 * 1000);
    const d = new Date(obsDate);
    d.setMonth(d.getMonth() - spec.monthOffset);
    const monthKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const obsId = makeId('obs');
    const obsDoc: PpeObservation = {
      observationId: obsId,
      companyId: company.companyId,
      ownerUid: company.ownerUid,
      cameraId: cam.cameraId,
      locationName: cam.locationName,
      ppeType: spec.ppeType,
      status: spec.status,
      confidence: spec.conf,
      workerLabel: spec.worker,
      weightId,
      weightName,
      feedImageKey: cam.feedImageKey,
      bboxX: spec.bbox[0],
      bboxY: spec.bbox[1],
      bboxW: spec.bbox[2],
      bboxH: spec.bbox[3],
      clipDurationSec: 5,
      observedAt: d.toISOString(),
      monthKey,
      createdAt: serverTimestamp(),
    };
    obsBatch.set(doc(db, 'observations', obsId), obsDoc);
  }

  try {
    await obsBatch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'observations');
  }
}

export async function addCameraStream(params: {
  company: Company;
  workplace: string;
  zone: string;
  locationName: string;
  rtspUrl: string;
  requiredPpe: PpeType[];
  feedImageKey: string;
  activeWeightId: string;
}): Promise<CameraStream> {
  if (params.company.accessStatus !== 'active') {
    throw new Error('Your company access is currently suspended or expired. Contact admin@intelsense.org.');
  }
  if (params.company.cameraCount >= params.company.maxCameras) {
    throw new Error(`Camera limit reached (${params.company.maxCameras} max RTSP streams).`);
  }

  const cameraId = makeId('cam');
  const camDoc: CameraStream = {
    cameraId,
    companyId: params.company.companyId,
    ownerUid: params.company.ownerUid,
    workplace: clampString(params.workplace, 120),
    zone: clampString(params.zone, 120),
    locationName: clampString(params.locationName, 120),
    rtspUrl: clampString(params.rtspUrl, 300),
    streamStatus: 'online',
    ppeComplianceStatus: 'compliant',
    requiredPpe: params.requiredPpe.length > 0 ? params.requiredPpe.slice(0, 8) : ['Hardhat', 'High-Vis Vest'],
    activeWeightId: clampString(params.activeWeightId || 'weight_yolov8_ppe_v4', 128),
    feedImageKey: clampString(params.feedImageKey || 'assembly_floor', 120),
    fps: 24,
    lastCheckedAt: new Date().toISOString(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const batch = writeBatch(db);
  batch.set(doc(db, 'cameras', cameraId), camDoc);
  batch.update(doc(db, 'companies', params.company.companyId), {
    cameraCount: increment(1),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return camDoc;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `cameras/${cameraId}`);
  }
}

export async function updateCameraStreamStatus(
  cameraId: string,
  updates: Partial<
    Pick<
      CameraStream,
      | 'workplace'
      | 'zone'
      | 'streamStatus'
      | 'ppeComplianceStatus'
      | 'locationName'
      | 'rtspUrl'
      | 'activeWeightId'
      | 'requiredPpe'
    >
  >
): Promise<void> {
  const path = `cameras/${cameraId}`;
  try {
    await updateDoc(doc(db, 'cameras', cameraId), {
      ...updates,
      lastCheckedAt: new Date().toISOString(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function removeCameraStream(camera: CameraStream, _currentCount: number): Promise<void> {
  const batch = writeBatch(db);
  batch.delete(doc(db, 'cameras', camera.cameraId));
  batch.update(doc(db, 'companies', camera.companyId), {
    cameraCount: increment(-1),
    updatedAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `cameras/${camera.cameraId}`);
  }
}

export async function recordPpeObservation(params: {
  camera: CameraStream;
  ppeType: PpeType;
  status: 'compliant' | 'violation';
  confidence: number;
  workerLabel: string;
  weightId: string;
  weightName: string;
}): Promise<PpeObservation> {
  const normalizedConfidence = Number(params.confidence.toFixed(2));
  if (normalizedConfidence < MIN_DETECTION_CONFIDENCE) {
    throw new Error(
      `Detection confidence (${Math.round(normalizedConfidence * 100)}%) is below the 70% threshold and is not considered.`
    );
  }

  const observationId = makeId('obs');
  const now = new Date();
  const monthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

  const obsDoc: PpeObservation = {
    observationId,
    companyId: params.camera.companyId,
    ownerUid: params.camera.ownerUid,
    cameraId: params.camera.cameraId,
    locationName: params.camera.locationName,
    ppeType: params.ppeType,
    status: params.status,
    confidence: Math.min(1, normalizedConfidence),
    workerLabel: clampString(params.workerLabel, 80),
    weightId: clampString(params.weightId, 128),
    weightName: clampString(params.weightName, 120),
    feedImageKey: params.camera.feedImageKey,
    bboxX: 0.35 + Math.random() * 0.25,
    bboxY: 0.35 + Math.random() * 0.22,
    bboxW: 0.12,
    bboxH: 0.24,
    clipDurationSec: 5,
    observedAt: now.toISOString(),
    monthKey,
    createdAt: serverTimestamp(),
  };

  const batch = writeBatch(db);
  batch.set(doc(db, 'observations', observationId), obsDoc);
  batch.update(doc(db, 'cameras', params.camera.cameraId), {
    ppeComplianceStatus: params.status === 'violation' ? 'violation' : 'compliant',
    lastCheckedAt: now.toISOString(),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return obsDoc;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `observations/${observationId}`);
  }
}

export async function deleteObservationRecord(observationId: string): Promise<void> {
  const path = `observations/${observationId}`;
  try {
    await deleteDoc(doc(db, 'observations', observationId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function fetchCamerasForScope(uid: string, isAdmin: boolean): Promise<CameraStream[]> {
  const path = 'cameras';
  try {
    const q = isAdmin
      ? query(collection(db, path), limit(100))
      : query(collection(db, path), where('ownerUid', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as CameraStream);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function fetchObservationsForScope(
  uid: string,
  isAdmin: boolean
): Promise<PpeObservation[]> {
  const path = 'observations';
  try {
    const q = isAdmin
      ? query(collection(db, path), limit(250))
      : query(collection(db, path), where('ownerUid', '==', uid), limit(200));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as PpeObservation)
      .sort((a, b) => b.observedAt.localeCompare(a.observedAt));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

const MODEL_WEIGHTS_CACHE_TTL_MS = 60_000;
let cachedModelWeights: { data: ModelWeight[]; expiresAt: number } | null = null;
function invalidateModelWeightsCache(): void {
  cachedModelWeights = null;
}

export async function fetchModelWeights(forceRefresh = false): Promise<ModelWeight[]> {
  if (
    !forceRefresh &&
    cachedModelWeights &&
    cachedModelWeights.expiresAt > Date.now()
  ) {
    return cachedModelWeights.data;
  }
  const path = 'modelWeights';
  try {
    const q = query(collection(db, path), limit(50));
    const snap = await getDocs(q);
    const data = snap.docs.map((d) => d.data() as ModelWeight);
    cachedModelWeights = { data, expiresAt: Date.now() + MODEL_WEIGHTS_CACHE_TTL_MS };
    return data;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function ensureStarterModelWeights(uploaderEmail: string): Promise<ModelWeight[]> {
  const existing = await fetchModelWeights();
  if (existing.length > 0) return existing;

  const starterWeights: ModelWeight[] = [
    {
      weightId: 'weight_yolov8_ppe_v4',
      name: 'SafetyVision-YOLOv8x-PPE',
      version: '4.2.0',
      framework: 'YOLOv8',
      fileName: 'safety_vision_yolov8x_ppe_v4.2.pt',
      fileSizeMb: 136.4,
      checksum: 'sha256:9f84c2e18b7a44d0',
      classes: [...PPE_TYPES],
      mAP50: 94.8,
      precision: 95.6,
      recall: 92.4,
      f1Score: 93.9,
      avgLatencyMs: 14.2,
      inferenceFps: 70,
      driftPct: 1.2,
      isActive: true,
      uploadedBy: clampString(uploaderEmail, 200),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
    {
      weightId: 'weight_rtdetr_industrial_v3',
      name: 'Intelsense-RT-DETR-Heavy',
      version: '3.1.4',
      framework: 'RT-DETR',
      fileName: 'intelsense_rtdetr_ppe_v3.1.onnx',
      fileSizeMb: 214.0,
      checksum: 'sha256:4a12b0f991d7e21c',
      classes: ['Hardhat', 'High-Vis Vest', 'Safety Goggles', 'Gloves', 'Respirator'],
      mAP50: 93.1,
      precision: 94.1,
      recall: 90.8,
      f1Score: 92.4,
      avgLatencyMs: 21.8,
      inferenceFps: 45,
      driftPct: 1.9,
      isActive: false,
      uploadedBy: clampString(uploaderEmail, 200),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
  ];

  const batch = writeBatch(db);
  for (const w of starterWeights) {
    batch.set(doc(db, 'modelWeights', w.weightId), w);
  }
  try {
    await batch.commit();
    cachedModelWeights = {
      data: starterWeights,
      expiresAt: Date.now() + MODEL_WEIGHTS_CACHE_TTL_MS,
    };
    return starterWeights;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'modelWeights');
  }
}

export async function addModelWeight(params: {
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
  uploadedBy: string;
  activateImmediately: boolean;
  existingWeights: ModelWeight[];
}): Promise<ModelWeight> {
  const weightId = makeId('wgt');
  const f1 = Number(
    ((2 * params.precision * params.recall) / Math.max(1, params.precision + params.recall)).toFixed(1)
  );
  const fps = Math.max(1, Math.min(240, Math.round(1000 / Math.max(4, params.avgLatencyMs))));

  const weightDoc: ModelWeight = {
    weightId,
    name: clampString(params.name, 120),
    version: clampString(params.version, 40),
    framework: params.framework,
    fileName: clampString(params.fileName, 160),
    fileSizeMb: Math.max(1, Math.min(5000, params.fileSizeMb)),
    checksum: `sha256:${Math.random().toString(16).slice(2, 18)}`,
    classes: params.classes.length > 0 ? params.classes : ['Hardhat', 'High-Vis Vest'],
    mAP50: params.mAP50,
    precision: params.precision,
    recall: params.recall,
    f1Score: f1,
    avgLatencyMs: params.avgLatencyMs,
    inferenceFps: fps,
    driftPct: 0.8,
    isActive: params.activateImmediately,
    uploadedBy: clampString(params.uploadedBy, 200),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const batch = writeBatch(db);
  if (params.activateImmediately) {
    for (const w of params.existingWeights) {
      if (w.isActive) {
        batch.update(doc(db, 'modelWeights', w.weightId), {
          isActive: false,
          updatedAt: serverTimestamp(),
        });
      }
    }
  }
  batch.set(doc(db, 'modelWeights', weightId), weightDoc);

  try {
    await batch.commit();
    invalidateModelWeightsCache();
    return weightDoc;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `modelWeights/${weightId}`);
  }
}

export async function activateModelWeight(
  targetId: string,
  allWeights: ModelWeight[]
): Promise<void> {
  const batch = writeBatch(db);
  for (const w of allWeights) {
    batch.update(doc(db, 'modelWeights', w.weightId), {
      isActive: w.weightId === targetId,
      updatedAt: serverTimestamp(),
    });
  }
  try {
    await batch.commit();
    invalidateModelWeightsCache();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `modelWeights/${targetId}`);
  }
}

export async function deleteModelWeight(weightId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'modelWeights', weightId));
    invalidateModelWeightsCache();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `modelWeights/${weightId}`);
  }
}

export async function adminUpdateCompanyAccess(
  companyId: string,
  updates: Partial<
    Pick<Company, 'accessStatus' | 'trialDurationDays' | 'trialExpiresAt' | 'maxCameras' | 'notes'>
  >
): Promise<void> {
  try {
    await updateDoc(doc(db, 'companies', companyId), {
      ...updates,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `companies/${companyId}`);
  }
}

export async function adminDeleteCompany(companyId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'companies', companyId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `companies/${companyId}`);
  }
}

export async function fetchCommunicationsForScope(
  uid: string,
  isAdmin: boolean
): Promise<AdminCommunication[]> {
  const path = 'communications';
  try {
    const q = isAdmin
      ? query(collection(db, path), limit(100))
      : query(collection(db, path), where('senderUid', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as AdminCommunication);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function sendAdminCommunication(params: {
  companyId: string;
  senderUid: string;
  senderEmail: string;
  subject: string;
  category: CommunicationCategory;
  body: string;
}): Promise<AdminCommunication> {
  const messageId = makeId('msg');
  const msgDoc: AdminCommunication = {
    messageId,
    companyId: params.companyId,
    senderUid: params.senderUid,
    senderEmail: clampString(params.senderEmail, 200),
    recipientEmail: INTELSENSE_SUPPORT_EMAIL,
    subject: clampString(params.subject, 160),
    category: params.category,
    body: clampString(params.body, 1500),
    status: 'open',
    adminReply: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'communications', messageId), msgDoc);
    return msgDoc;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `communications/${messageId}`);
  }
}

export async function replyAdminCommunication(
  messageId: string,
  status: CommunicationStatus,
  adminReply: string
): Promise<void> {
  try {
    await updateDoc(doc(db, 'communications', messageId), {
      status,
      adminReply: clampString(adminReply, 1500),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `communications/${messageId}`);
  }
}

export async function fetchMediaUploadsForScope(
  uid: string,
  isAdmin: boolean
): Promise<MediaUploadRecord[]> {
  const path = 'mediaUploads';
  try {
    const q = isAdmin
      ? query(collection(db, path), limit(100))
      : query(collection(db, path), where('ownerUid', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as MediaUploadRecord)
      .sort((a, b) => b.expiresAt.localeCompare(a.expiresAt));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function saveMediaUploadRecord(params: {
  companyId: string;
  ownerUid: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  driveFileId: string;
  driveWebViewLink: string;
  expiresAt: string;
  predictions: MediaPredictionItem[];
  summary: string;
}): Promise<MediaUploadRecord> {
  if (params.fileSizeBytes > MAX_UPLOAD_BYTES) {
    throw new Error('File exceeds the 50 MB upload limit.');
  }

  const qualifiedPredictions = params.predictions
    .filter((p) => p.confidence >= MIN_DETECTION_CONFIDENCE)
    .slice(0, 30);

  const uploadId = makeId('med');
  const record: MediaUploadRecord = {
    uploadId,
    companyId: params.companyId,
    ownerUid: params.ownerUid,
    fileName: clampString(params.fileName, 200),
    mimeType: clampString(params.mimeType || 'application/octet-stream', 100),
    fileSizeBytes: params.fileSizeBytes,
    driveFileId: clampString(params.driveFileId, 200),
    driveWebViewLink: clampString(params.driveWebViewLink, 400),
    expiresAt: clampString(params.expiresAt, 64),
    predictions: qualifiedPredictions,
    summary: clampString(params.summary, 600),
    status: 'active',
    createdAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'mediaUploads', uploadId), record);
    return record;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `mediaUploads/${uploadId}`);
  }
}

export async function deleteMediaUploadRecord(uploadId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'mediaUploads', uploadId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `mediaUploads/${uploadId}`);
  }
}
