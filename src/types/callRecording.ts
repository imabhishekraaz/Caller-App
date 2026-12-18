export type UserRole = 'admin' | 'executive';

export type BrandKey = 'samsung' | 'xiaomi' | 'realme' | 'oppo' | 'vivo' | 'pixel';

export type CallStatus =
  | 'initiated'
  | 'ended'
  | 'recording_found'
  | 'recording_missing'
  | 'uploading'
  | 'uploaded'
  | 'failed';

export type CallOutcome = 'connected' | 'no_answer' | 'busy' | 'declined' | 'unknown';

export type MatchedBy = 'time' | 'number' | 'manual' | null;

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  phoneBrand: BrandKey;
  deviceModel: string;
  androidVersion: number;
  consentAcknowledgedAt: string | null;
  active?: boolean;
  passwordConfigured?: boolean;
  createdAt?: string;
}

export interface DeviceDiagnosticLog {
  id: string;
  userId: string;
  userName: string;
  phoneBrand: BrandKey;
  deviceModel: string;
  permissionsOk: boolean;
  folderReadable: boolean;
  autoRecordActive: boolean;
  batteryExempt: boolean;
  note: string;
  createdAt: string;
}

export interface BrandFolderConfig {
  brand: BrandKey;
  label: string;
  paths: string[];
  filePatterns: string[];
  androidMinVersion: number;
  notes: string;
  setupSteps: string[];
  updatedAt: string;
}

export interface Lead {
  id: string;
  name: string;
  company: string;
  phone: string;
  stage: 'New' | 'Qualified' | 'Proposal' | 'Negotiation';
  assignedTo: string;
}

export interface CallRecord {
  id: string;
  lead_id: string;
  lead_name: string;
  user_id: string;
  user_name: string;
  phone: string;
  started_at: string;
  ended_at: string | null;
  duration_sec: number;
  call_result: CallOutcome;
  status: CallStatus;
  recording_file: string | null;
  recording_original_name: string | null;
  recording_size_bytes: number | null;
  recording_duration_sec: number | null;
  recording_mime_type: string | null;
  matched_by: MatchedBy;
  match_confidence_note: string | null;
  upload_id: string | null;
  uploaded_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface DeviceCallLogEntry {
  id: string;
  phoneNumber: string;
  normalizedNumber: string;
  callType: 'OUTGOING' | 'INCOMING' | 'MISSED';
  startedAtMs: number;
  durationSec: number;
  simSlot: number;
}

export interface ScannedAudioFile {
  id: string;
  name: string;
  fullPath: string;
  sizeBytes: number;
  mtimeMs: number;
  durationSec: number;
  mimeType: string;
}

export interface MatchCandidateDebug {
  file: ScannedAudioFile;
  withinWindow: boolean;
  deltaFromStartSec: number;
  deltaFromEndSec: number;
  timeScore: number;
  numberMatch: boolean;
  totalScore: number;
  reason: string;
  selected: boolean;
}

export interface MatchResult {
  matched: boolean;
  matchedBy: MatchedBy;
  selectedFile: ScannedAudioFile | null;
  confidenceNote: string;
  candidates: MatchCandidateDebug[];
}

export interface ExecutiveSummaryMetric {
  userId: string;
  userName: string;
  phoneBrand: BrandKey;
  deviceModel: string;
  callsToday: number;
  totalCalls: number;
  recordingsFound: number;
  recordingsMissing: number;
  uploaded: number;
  pendingOrFailed: number;
  avgDurationSec: number;
  matchRatePct: number;
}

export interface DailyCallMetric {
  date: string;
  label: string;
  total: number;
  found: number;
  missing: number;
  uploaded: number;
}

export interface AdminMetricsResponse {
  totals: {
    totalCalls: number;
    callsToday: number;
    recordingsFound: number;
    recordingsMissing: number;
    uploaded: number;
    pendingOrFailed: number;
    totalStorageBytes: number;
  };
  executives: ExecutiveSummaryMetric[];
  callsPerDay: DailyCallMetric[];
}

export interface UploadQueueItem {
  queueId: string;
  callId: string;
  uploadId: string;
  fileName: string;
  fileSize: number;
  durationSec: number;
  mimeType: string;
  matchedBy: Exclude<MatchedBy, null>;
  matchNote: string;
  localCopyPath: string;
  localCopyDeleted: boolean;
  status: 'pending' | 'uploading' | 'paused' | 'uploaded' | 'failed';
  chunkSizeBytes: number;
  totalChunks: number;
  uploadedChunks: number;
  attempts: number;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}
