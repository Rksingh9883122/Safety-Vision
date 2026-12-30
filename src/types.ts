export type PpeType =
  | 'Hardhat'
  | 'High-Vis Vest'
  | 'Safety Goggles'
  | 'Gloves'
  | 'Safety Boots'
  | 'Respirator';

export const PPE_TYPES: PpeType[] = [
  'Hardhat',
  'High-Vis Vest',
  'Safety Goggles',
  'Gloves',
  'Safety Boots',
  'Respirator',
];

export const MIN_DETECTION_CONFIDENCE = 0.7;

export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB

export const MEDIA_RETENTION_HOURS = 24; // 1 day auto-delete window

export interface MediaPredictionItem {
  ppeType: PpeType;
  status: 'compliant' | 'violation';
  confidence: number;
  subject: string;
  notes: string;
  frameTimestampSec: number;
  bboxX: number;
  bboxY: number;
  bboxW: number;
  bboxH: number;
}

export interface MediaUploadRecord {
  uploadId: string;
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
  status: 'active' | 'expired' | 'deleted';
  createdAt?: unknown;
}

export type TimeframeRange = '24h' | 'week' | 'month' | 'year';

export type AccessStatus = 'active' | 'suspended' | 'expired';

export type StreamStatus = 'online' | 'offline' | 'paused';

export type PpeComplianceStatus = 'compliant' | 'warning' | 'violation';

export type WeightFramework = 'YOLOv8' | 'YOLOv11' | 'RT-DETR' | 'ONNX-Runtime' | 'TensorRT';

export type CommunicationCategory =
  | 'trial_extension'
  | 'camera_quota'
  | 'model_weights'
  | 'general_support';

export type CommunicationStatus = 'open' | 'in_review' | 'resolved';

export const COMPANY_BUSINESS_TYPES = [
  'Manufacturing & Assembly',
  'Construction & Infrastructure',
  'Oil, Gas & Petrochemical',
  'Logistics & Warehousing',
  'Mining & Metals',
  'Pharmaceuticals & Chemicals',
  'Power & Utilities',
  'Food & Beverage Processing',
  'Other Industrial',
] as const;

export interface Company {
  companyId: string;
  ownerUid: string;
  ownerEmail: string;
  companyName: string;
  companyEmail?: string;
  companyWebsite?: string;
  businessType?: string;
  adminName: string;
  loginMethod: 'google' | 'email_google';
  voluntaryConsent: boolean;
  consentAcceptedAt: string;
  trialDurationDays: number;
  trialExpiresAt: string;
  maxCameras: number;
  cameraCount: number;
  accessStatus: AccessStatus;
  notes: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CameraStream {
  cameraId: string;
  companyId: string;
  ownerUid: string;
  workplace?: string;
  zone?: string;
  locationName: string;
  rtspUrl: string;
  streamStatus: StreamStatus;
  ppeComplianceStatus: PpeComplianceStatus;
  requiredPpe: PpeType[];
  activeWeightId: string;
  feedImageKey: string;
  fps: number;
  lastCheckedAt: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PpeObservation {
  observationId: string;
  companyId: string;
  ownerUid: string;
  cameraId: string;
  locationName: string;
  ppeType: PpeType;
  status: 'compliant' | 'violation';
  confidence: number;
  workerLabel: string;
  weightId: string;
  weightName: string;
  feedImageKey: string;
  bboxX: number;
  bboxY: number;
  bboxW: number;
  bboxH: number;
  clipDurationSec: number;
  observedAt: string;
  monthKey: string;
  createdAt?: unknown;
}

export interface ModelWeight {
  weightId: string;
  name: string;
  version: string;
  framework: WeightFramework;
  fileName: string;
  fileSizeMb: number;
  checksum: string;
  classes: PpeType[];
  mAP50: number;
  precision: number;
  recall: number;
  f1Score: number;
  avgLatencyMs: number;
  inferenceFps: number;
  driftPct: number;
  isActive: boolean;
  uploadedBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AdminCommunication {
  messageId: string;
  companyId: string;
  senderUid: string;
  senderEmail: string;
  recipientEmail: string;
  subject: string;
  category: CommunicationCategory;
  body: string;
  status: CommunicationStatus;
  adminReply: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export const CCTV_FEED_PRESETS: Record<
  string,
  { label: string; imagePath: string; defaultLocation: string }
> = {
  assembly_floor: {
    label: 'Assembly Floor A',
    imagePath: '/src/assets/images/cctv_assembly_floor_1798546549295.jpg',
    defaultLocation: 'Location 1 · Assembly Floor A',
  },
  welding_bay: {
    label: 'Steel Welding Bay',
    imagePath: '/src/assets/images/cctv_welding_bay_1798546548006.jpg',
    defaultLocation: 'Location 2 · Steel Welding Bay',
  },
  warehouse_dock: {
    label: 'Warehouse Dock 04',
    imagePath: '/src/assets/images/cctv_warehouse_dock_1798546548023.jpg',
    defaultLocation: 'Location 3 · Warehouse Dock 04',
  },
  chemical_corridor: {
    label: 'Chemical Processing Line',
    imagePath: '/src/assets/images/cctv_chemical_lab_1798546549100.jpg',
    defaultLocation: 'Location 4 · Chemical Processing Line',
  },
};

export const INTELSENSE_ADMIN_EMAILS = [
  'admin@intelsense.org',
  'raj.singh.hse@gmail.com',
];

export const INTELSENSE_SUPPORT_EMAIL = 'admin@intelsense.org';
