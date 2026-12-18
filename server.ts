import crypto from 'crypto';
import dotenv from 'dotenv';
import express, { NextFunction, Request, Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  DatabaseState,
  LeadLineStorage,
  SeedRecordingAsset,
} from './src/server/storage.ts';
import type {
  AdminMetricsResponse,
  BrandFolderConfig,
  BrandKey,
  CallOutcome,
  CallRecord,
  CallStatus,
  DailyCallMetric,
  ExecutiveSummaryMetric,
  Lead,
  MatchedBy,
  UserProfile,
} from './src/types/callRecording.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

const storage = new LeadLineStorage(__dirname);

interface SessionPayload {
  userId: string;
  role: 'admin' | 'executive';
  exp: number;
}

interface AuthenticatedRequest extends Request {
  authUser?: UserProfile;
}

function asyncHandler(
  fn: (req: AuthenticatedRequest, res: Response, next: NextFunction) => Promise<void>
) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

function isSafeId(value: string): boolean {
  return /^[a-zA-Z0-9_-]{3,80}$/.test(value);
}

function hashPassword(password: string, salt?: string): { salt: string; hash: string } {
  const actualSalt = salt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, actualSalt, 64).toString('hex');
  return { salt: actualSalt, hash: derived };
}

function verifyPassword(password: string, salt: string, expectedHash: string): boolean {
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function signToken(payload: SessionPayload): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyToken(token: string): SessionPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (!parsed.userId || !parsed.role || typeof parsed.exp !== 'number') return null;
    if (Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

function createSampleWavBuffer(durationSec: number, baseFreq = 420): Buffer {
  const sampleRate = 8000;
  const clampedSec = Math.max(2, Math.min(durationSec, 20));
  const numSamples = sampleRate * clampedSec;
  const dataSize = numSamples * 2;
  const buffer = Buffer.alloc(44 + dataSize);

  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const cadence = Math.sin(2 * Math.PI * 0.45 * t) > -0.25 ? 1 : 0.08;
    const tone =
      0.55 * Math.sin(2 * Math.PI * baseFreq * t) +
      0.3 * Math.sin(2 * Math.PI * (baseFreq * 1.48) * t) +
      0.15 * Math.sin(2 * Math.PI * (baseFreq * 0.5) * t);
    const sample = Math.max(-1, Math.min(1, tone * cadence * 0.35));
    buffer.writeInt16LE(Math.round(sample * 32767), 44 + i * 2);
  }

  return buffer;
}

function getDefaultBrandConfigs(): BrandFolderConfig[] {
  const now = new Date().toISOString();
  return [
    {
      brand: 'samsung',
      label: 'Samsung (One UI Dialer)',
      paths: ['/storage/emulated/0/Recordings/Call', '/storage/emulated/0/Call'],
      filePatterns: [
        'Call recording {name}_{YYMMDD}_{HHMMSS}.m4a',
        'Call recording {number}_{YYMMDD}_{HHMMSS}.m4a',
      ],
      androidMinVersion: 11,
      notes: 'Samsung One UI 4+ stores .m4a recordings under Recordings/Call with timestamp + caller name/number.',
      setupSteps: [
        'Open Samsung Phone app -> tap More (3 dots) -> Settings.',
        'Tap "Record calls" -> toggle "Auto record calls" ON.',
        'Select "All numbers" so new CRM leads are always captured.',
        'Verify recording path is /Recordings/Call and grant LeadLine All-Files / Audio access.',
      ],
      updatedAt: now,
    },
    {
      brand: 'xiaomi',
      label: 'Xiaomi / Redmi / POCO (MIUI / HyperOS)',
      paths: ['/storage/emulated/0/MIUI/sound_recorder/call_rec', '/storage/emulated/0/Recordings/Call'],
      filePatterns: [
        'Call@{number}_{YYYYMMDDHHMMSS}.mp3',
        '{name}({number})_{YYYYMMDDHHMMSS}.mp3',
      ],
      androidMinVersion: 11,
      notes: 'MIUI dialer writes MP3 files inside MIUI/sound_recorder/call_rec. Phones shipping with Google Dialer fall back to Recordings/Call.',
      setupSteps: [
        'Open Phone app -> Settings -> Call recording.',
        'Enable "Record calls automatically" for all numbers.',
        'Open Security app -> Battery -> App battery saver -> set LeadLine to "No restrictions".',
        'Enable "Autostart" for LeadLine in MIUI Permissions so killed-app recovery works.',
      ],
      updatedAt: now,
    },
    {
      brand: 'realme',
      label: 'Realme (Realme UI / ColorOS Dialer)',
      paths: ['/storage/emulated/0/Music/Recordings/Call Recordings', '/storage/emulated/0/Recordings/Call Recordings'],
      filePatterns: [
        '{number}-{YYMMDDHHMM}.amr',
        '{name}_{number}_{YYYYMMDD_HHMMSS}.mp3',
      ],
      androidMinVersion: 11,
      notes: 'Realme UI stores recordings in Music/Recordings/Call Recordings (or Recordings/Call Recordings on Android 13+).',
      setupSteps: [
        'Open Phone -> Settings -> Call Recording.',
        'Turn ON "Record All Calls" (or ODialer auto-record if using Realme Dialer).',
        'In App Info -> Battery usage -> allow Background activity and Auto-launch.',
        'Select Music/Recordings/Call Recordings in the folder verifier below.',
      ],
      updatedAt: now,
    },
    {
      brand: 'oppo',
      label: 'Oppo (ColorOS)',
      paths: ['/storage/emulated/0/Music/Recordings/Call Recordings', '/storage/emulated/0/Recordings'],
      filePatterns: [
        '{number}_{YYYYMMDD}_{HHMMSS}.amr',
        'CallRecord_{number}_{YYYYMMDDHHMMSS}.mp3',
      ],
      androidMinVersion: 11,
      notes: 'ColorOS uses Music/Recordings/Call Recordings. Some regions ship Google Dialer without external folder export.',
      setupSteps: [
        'Open Phone app -> Settings -> Call Recording.',
        'Enable "Record all unknown numbers" and "Record all calls".',
        'Lock LeadLine in Recent Apps or enable Allow Background Activity in Battery settings.',
      ],
      updatedAt: now,
    },
    {
      brand: 'vivo',
      label: 'Vivo / iQOO (Funtouch OS)',
      paths: ['/storage/emulated/0/Record/Call', '/storage/emulated/0/Recordings/Call'],
      filePatterns: [
        '{number}_{YYYYMMDDHHMMSS}.amr',
        '{name} {YYYYMMDD}_{HHMMSS}.m4a',
      ],
      androidMinVersion: 11,
      notes: 'Funtouch OS writes call audio to /Record/Call using .amr or .m4a.',
      setupSteps: [
        'Open Vivo Phone app -> Settings -> Call Recording.',
        'Select "Record all calls automatically".',
        'Open iManager -> App Manager -> Background power consumption -> High background power usage ON for LeadLine.',
      ],
      updatedAt: now,
    },
    {
      brand: 'pixel',
      label: 'Google Pixel / Stock Android',
      paths: ['/storage/emulated/0/Recordings/Call', '/storage/emulated/0/Music/Recordings'],
      filePatterns: [
        'call_{YYYYMMDD}_{HHMMSS}_{number}.wav',
        'Recording_{YYYYMMDD}_{HHMMSS}.m4a',
      ],
      androidMinVersion: 12,
      notes: 'Stock Google Dialer stores recordings inside app-private storage on unrooted devices unless exported via Share/Save to Recordings/Call; manual picker fallback handles non-exported Pixel calls.',
      setupSteps: [
        'Open Google Phone app -> Settings -> Call Recording -> Always record numbers not in contacts.',
        'If files stay inside Google Dialer private storage, tap Share -> Save to /Recordings/Call or use LeadLine manual file picker.',
        'Disable battery optimization for LeadLine under Settings -> Apps -> LeadLine -> App battery usage -> Unrestricted.',
      ],
      updatedAt: now,
    },
  ];
}

function buildSeedData(): { state: DatabaseState; assets: SeedRecordingAsset[] } {
  const now = Date.now();
  const hourMs = 3600 * 1000;
  const dayMs = 24 * hourMs;

  const users: UserProfile[] = [
    {
      id: 'usr_admin_1',
      name: 'Vikram Nair',
      email: 'admin@leadline.io',
      role: 'admin',
      phoneBrand: 'samsung',
      deviceModel: 'Galaxy S24',
      androidVersion: 14,
      consentAcknowledgedAt: new Date(now - 10 * dayMs).toISOString(),
    },
    {
      id: 'usr_exec_rohan',
      name: 'Rohan Mehta',
      email: 'rohan@leadline.io',
      role: 'executive',
      phoneBrand: 'samsung',
      deviceModel: 'Galaxy A54 5G',
      androidVersion: 14,
      consentAcknowledgedAt: new Date(now - 5 * dayMs).toISOString(),
    },
    {
      id: 'usr_exec_priya',
      name: 'Priya Sharma',
      email: 'priya@leadline.io',
      role: 'executive',
      phoneBrand: 'xiaomi',
      deviceModel: 'Redmi Note 13 Pro',
      androidVersion: 13,
      consentAcknowledgedAt: new Date(now - 4 * dayMs).toISOString(),
    },
    {
      id: 'usr_exec_arjun',
      name: 'Arjun Kulkarni',
      email: 'arjun@leadline.io',
      role: 'executive',
      phoneBrand: 'realme',
      deviceModel: 'Realme 12 Pro+',
      androidVersion: 14,
      consentAcknowledgedAt: null,
    },
    {
      id: 'usr_exec_sneha',
      name: 'Sneha Iyer',
      email: 'sneha@leadline.io',
      role: 'executive',
      phoneBrand: 'vivo',
      deviceModel: 'Vivo V29',
      androidVersion: 13,
      consentAcknowledgedAt: new Date(now - 2 * dayMs).toISOString(),
    },
    {
      id: 'usr_exec_kabir',
      name: 'Kabir Verma',
      email: 'kabir@leadline.io',
      role: 'executive',
      phoneBrand: 'oppo',
      deviceModel: 'Oppo Reno 11',
      androidVersion: 14,
      consentAcknowledgedAt: new Date(now - 3 * dayMs).toISOString(),
    },
  ];

  const leads: Lead[] = [
    { id: 'lead_101', name: 'Ananya Deshmukh', company: 'Kaveri Logistics Pvt Ltd', phone: '+919820411234', stage: 'Proposal', assignedTo: 'usr_exec_rohan' },
    { id: 'lead_102', name: 'Siddharth Joshi', company: 'Vanguard Solar Systems', phone: '+919811772209', stage: 'Qualified', assignedTo: 'usr_exec_rohan' },
    { id: 'lead_103', name: 'Meera Krishnan', company: 'Deccan Precision Tools', phone: '+919845099812', stage: 'Negotiation', assignedTo: 'usr_exec_priya' },
    { id: 'lead_104', name: 'Devendra Chauhan', company: 'Apex Cold Chain', phone: '+919765432109', stage: 'New', assignedTo: 'usr_exec_arjun' },
    { id: 'lead_105', name: 'Neha Bansal', company: 'NorthStar Packaging', phone: '+919899123456', stage: 'Qualified', assignedTo: 'usr_exec_sneha' },
    { id: 'lead_106', name: 'Rajeshwari Rao', company: 'Harbor Freight India', phone: '+919900224466', stage: 'Proposal', assignedTo: 'usr_exec_kabir' },
  ];

  const seedSpecs: Array<{
    id: string;
    lead: Lead;
    user: UserProfile;
    offsetMs: number;
    durationSec: number;
    result: CallOutcome;
    status: CallStatus;
    matchedBy: MatchedBy;
    origName: string | null;
    note: string | null;
    freq: number;
  }> = [
    { id: 'call_seed_01', lead: leads[0], user: users[1], offsetMs: 2 * hourMs, durationSec: 184, result: 'connected', status: 'uploaded', matchedBy: 'time', origName: 'Call recording Ananya Deshmukh_261217_091522.wav', note: 'Matched within +4s of call end timestamp', freq: 390 },
    { id: 'call_seed_02', lead: leads[1], user: users[1], offsetMs: 4 * hourMs, durationSec: 112, result: 'connected', status: 'uploaded', matchedBy: 'number', origName: 'Call recording 9811772209_261217_071005.wav', note: 'Matched by last-10-digit suffix 9811772209 (+18s)', freq: 460 },
    { id: 'call_seed_03', lead: leads[2], user: users[2], offsetMs: 1.5 * hourMs, durationSec: 245, result: 'connected', status: 'uploaded', matchedBy: 'time', origName: 'Call@9845099812_20261217101200.wav', note: 'Time window match (+2s) + number match verified', freq: 510 },
    { id: 'call_seed_04', lead: leads[3], user: users[3], offsetMs: 3 * hourMs, durationSec: 94, result: 'connected', status: 'recording_missing', matchedBy: null, origName: null, note: 'No audio file found in /Music/Recordings/Call Recordings within +120s window', freq: 420 },
    { id: 'call_seed_05', lead: leads[4], user: users[4], offsetMs: 5 * hourMs, durationSec: 148, result: 'connected', status: 'uploaded', matchedBy: 'manual', origName: '9899123456_20261217064512.wav', note: 'Executive selected recording manually via document picker', freq: 360 },
    { id: 'call_seed_06', lead: leads[5], user: users[5], offsetMs: 1 * dayMs + 2 * hourMs, durationSec: 205, result: 'connected', status: 'uploaded', matchedBy: 'time', origName: 'CallRecord_9900224466_20261216.wav', note: 'Matched within +6s of call end timestamp', freq: 440 },
    { id: 'call_seed_07', lead: leads[0], user: users[1], offsetMs: 1 * dayMs + 5 * hourMs, durationSec: 67, result: 'connected', status: 'failed', matchedBy: 'time', origName: 'Call recording Ananya_261216.wav', note: 'Upload interrupted after 3 retries; waiting in offline queue on device', freq: 400 },
    { id: 'call_seed_08', lead: leads[2], user: users[2], offsetMs: 2 * dayMs + 3 * hourMs, durationSec: 158, result: 'connected', status: 'uploaded', matchedBy: 'time', origName: 'Call@9845099812_20261215.wav', note: 'Matched within +3s of call end timestamp', freq: 480 },
    { id: 'call_seed_09', lead: leads[3], user: users[3], offsetMs: 2 * dayMs + 4 * hourMs, durationSec: 42, result: 'connected', status: 'recording_missing', matchedBy: null, origName: null, note: 'Realme dialer auto-record disabled during call', freq: 420 },
    { id: 'call_seed_10', lead: leads[4], user: users[4], offsetMs: 3 * dayMs + 2 * hourMs, durationSec: 192, result: 'connected', status: 'uploaded', matchedBy: 'number', origName: '9899123456_20261214.wav', note: 'Matched by phone suffix inside filename', freq: 380 },
    { id: 'call_seed_11', lead: leads[5], user: users[5], offsetMs: 4 * dayMs + 1 * hourMs, durationSec: 131, result: 'connected', status: 'uploaded', matchedBy: 'time', origName: 'CallRecord_9900224466_20261213.wav', note: 'Matched within +5s of call end timestamp', freq: 410 },
    { id: 'call_seed_12', lead: leads[1], user: users[1], offsetMs: 5 * dayMs + 3 * hourMs, durationSec: 0, result: 'no_answer', status: 'ended', matchedBy: null, origName: null, note: 'No answer (0s duration) - recording not expected', freq: 420 },
  ];

  const assets: SeedRecordingAsset[] = [];

  const calls: CallRecord[] = seedSpecs.map((spec) => {
    const startMs = now - spec.offsetMs;
    const endMs = startMs + spec.durationSec * 1000;
    const startedAt = new Date(startMs).toISOString();
    const endedAt = new Date(endMs).toISOString();

    let recordingFile: string | null = null;
    let recordingSizeBytes: number | null = null;
    let recordingDurationSec: number | null = null;
    let recordingMimeType: string | null = null;
    let uploadId: string | null = null;
    let uploadedAt: string | null = null;

    if (spec.status === 'uploaded') {
      uploadId = `upl_${spec.id}`;
      recordingFile = `${spec.id}_${uploadId}.wav`;
      const wav = createSampleWavBuffer(Math.min(spec.durationSec, 8), spec.freq);
      assets.push({ fileName: recordingFile, buffer: wav });
      recordingSizeBytes = wav.length;
      recordingDurationSec = spec.durationSec;
      recordingMimeType = 'audio/wav';
      uploadedAt = new Date(endMs + 25000).toISOString();
    }

    return {
      id: spec.id,
      lead_id: spec.lead.id,
      lead_name: spec.lead.name,
      user_id: spec.user.id,
      user_name: spec.user.name,
      phone: spec.lead.phone,
      started_at: startedAt,
      ended_at: endedAt,
      duration_sec: spec.durationSec,
      call_result: spec.result,
      status: spec.status,
      recording_file: recordingFile,
      recording_original_name: spec.origName,
      recording_size_bytes: recordingSizeBytes,
      recording_duration_sec: recordingDurationSec,
      recording_mime_type: recordingMimeType,
      matched_by: spec.matchedBy,
      match_confidence_note: spec.note,
      upload_id: uploadId,
      uploaded_at: uploadedAt,
      created_at: startedAt,
      updated_at: uploadedAt || endedAt,
    };
  });

  return {
    state: {
      adminAuth: null,
      users,
      leads,
      brandConfigs: getDefaultBrandConfigs(),
      calls,
    },
    assets,
  };
}

const requireAuth = asyncHandler(async (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Include Authorization: Bearer <token>.' });
    return;
  }
  const token = authHeader.slice(7).trim();
  const payload = verifyToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Invalid or expired session token.' });
    return;
  }
  const user = await storage.getUserById(payload.userId);
  if (!user) {
    res.status(401).json({ error: 'User account not found.' });
    return;
  }
  req.authUser = user;
  next();
});

function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.authUser || req.authUser.role !== 'admin') {
    res.status(403).json({ error: 'Admin privileges required for this action.' });
    return;
  }
  next();
}

const ALLOWED_OUTCOMES = new Set<CallOutcome>(['connected', 'no_answer', 'busy', 'declined', 'unknown']);
const ALLOWED_STATUSES = new Set<CallStatus>([
  'initiated',
  'ended',
  'recording_found',
  'recording_missing',
  'uploading',
  'uploaded',
  'failed',
]);
const ALLOWED_MATCHED_BY = new Set<Exclude<MatchedBy, null>>(['time', 'number', 'manual']);
const ALLOWED_AUDIO_MIMES: Record<string, string> = {
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/wave': 'wav',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/aac': 'aac',
  'audio/amr': 'amr',
  'audio/3gpp': '3gp',
  'audio/ogg': 'ogg',
  'application/octet-stream': 'wav',
};

function getConfiguredEnvPasscode(): string {
  const raw = (process.env.ADMIN_PASSCODE || '').trim();
  if (!raw || raw === 'MY_ADMIN_PASSCODE') return '';
  return raw;
}

const app = express();
app.set('trust proxy', 1);

app.use(
  ['/calls/:id/recording', '/api/calls/:id/recording'],
  express.raw({ type: ['application/octet-stream', 'audio/*'], limit: '10mb' })
);
app.use(express.json({ limit: '2mb' }));

// Health check
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'leadline-call-recording',
    database: storage.getMode(),
    timestamp: new Date().toISOString(),
  });
});

// Auth status & bootstrap
app.get(
  '/api/auth/status',
  asyncHandler(async (req, res) => {
    const envPasscode = getConfiguredEnvPasscode();
    const adminAuth = await storage.getAdminAuth();
    const initialized = Boolean(envPasscode) || Boolean(adminAuth);
    let currentUser: UserProfile | null = null;
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const payload = verifyToken(authHeader.slice(7).trim());
      if (payload) {
        currentUser = await storage.getUserById(payload.userId);
      }
    }
    res.json({
      initialized,
      envPasscodeConfigured: Boolean(envPasscode),
      database: storage.getMode(),
      currentUser,
    });
  })
);

app.post(
  '/api/auth/bootstrap',
  asyncHandler(async (req, res) => {
    const envPasscode = getConfiguredEnvPasscode();
    if (envPasscode) {
      res.status(409).json({ error: 'Admin passcode is managed via server environment secret.' });
      return;
    }
    const existingAuth = await storage.getAdminAuth();
    if (existingAuth) {
      res.status(409).json({ error: 'Admin workspace has already been claimed. Please sign in.' });
      return;
    }
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Choose an admin password between 6 and 128 characters.' });
      return;
    }
    const { salt, hash } = hashPassword(password);
    await storage.setAdminAuth({ salt, hash, claimedAt: new Date().toISOString() });

    const adminUser = await storage.getUserByEmailOrAdmin('admin@leadline.io');
    if (!adminUser) {
      res.status(500).json({ error: 'Admin profile not found.' });
      return;
    }
    const token = signToken({
      userId: adminUser.id,
      role: adminUser.role,
      exp: Date.now() + 24 * 3600 * 1000,
    });
    res.status(201).json({ token, user: adminUser });
  })
);

app.post(
  '/api/auth/login',
  asyncHandler(async (req, res) => {
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : 'admin@leadline.io';
    const requestedRole = typeof req.body?.role === 'string' ? req.body.role.trim() : '';

    const storedUser = await storage.getStoredUserByEmail(email);

    // Admin login path
    if (requestedRole === 'admin' || (!storedUser && email === 'admin@leadline.io') || storedUser?.role === 'admin') {
      if (storedUser && storedUser.role !== 'admin') {
        res.status(403).json({ error: 'This account is a Call Executive account. Use Executive login.' });
        return;
      }

      const envPasscode = getConfiguredEnvPasscode();
      if (envPasscode) {
        const trimmedInput = password.trim();
        const inputBuf = Buffer.from(trimmedInput, 'utf8');
        const expectedBuf = Buffer.from(envPasscode, 'utf8');
        const ok = inputBuf.length === expectedBuf.length && crypto.timingSafeEqual(inputBuf, expectedBuf);
        if (!ok) {
          res.status(401).json({ error: 'Invalid admin passcode.' });
          return;
        }
      } else {
        const adminAuth = await storage.getAdminAuth();
        if (!adminAuth) {
          res.status(400).json({ error: 'Workspace is not initialized yet. Claim admin access first.' });
          return;
        }
        if (!verifyPassword(password, adminAuth.salt, adminAuth.hash)) {
          res.status(401).json({ error: 'Invalid admin password.' });
          return;
        }
      }

      const adminUser = await storage.getUserByEmailOrAdmin('admin@leadline.io');
      if (!adminUser) {
        res.status(404).json({ error: 'Admin account not found.' });
        return;
      }
      const token = signToken({
        userId: adminUser.id,
        role: adminUser.role,
        exp: Date.now() + 24 * 3600 * 1000,
      });
      res.json({ token, user: adminUser });
      return;
    }

    // Call Executive login path (per-user salted scrypt password in MongoDB)
    if (!storedUser || storedUser.active === false) {
      res.status(401).json({ error: 'Executive account not found or deactivated.' });
      return;
    }
    if (!storedUser.passwordHash || !storedUser.passwordSalt) {
      res.status(401).json({
        error: 'Password not configured for this executive yet. Ask Admin to set your password in Team & Leads.',
      });
      return;
    }
    if (!verifyPassword(password, storedUser.passwordSalt, storedUser.passwordHash)) {
      res.status(401).json({ error: 'Invalid executive email or password.' });
      return;
    }

    const safeUser = await storage.getUserById(storedUser.id);
    if (!safeUser) {
      res.status(404).json({ error: 'User account not found.' });
      return;
    }
    const token = signToken({
      userId: safeUser.id,
      role: safeUser.role,
      exp: Date.now() + 24 * 3600 * 1000,
    });
    res.json({ token, user: safeUser });
  })
);

app.post(
  '/api/auth/switch-session',
  requireAuth,
  asyncHandler(async (req, res) => {
    if (req.authUser?.role !== 'admin') {
      res.status(403).json({ error: 'Only an authenticated admin session can issue a test executive token.' });
      return;
    }
    const targetUserId = typeof req.body?.userId === 'string' ? req.body.userId.trim() : '';
    if (!isSafeId(targetUserId)) {
      res.status(400).json({ error: 'Invalid target user id.' });
      return;
    }
    const target = await storage.getUserById(targetUserId);
    if (!target) {
      res.status(404).json({ error: 'Target user not found.' });
      return;
    }
    const token = signToken({
      userId: target.id,
      role: target.role,
      exp: Date.now() + 12 * 3600 * 1000,
    });
    res.json({ token, user: target });
  })
);

const ALLOWED_BRANDS = new Set<BrandKey>(['samsung', 'xiaomi', 'realme', 'oppo', 'vivo', 'pixel']);
const ALLOWED_STAGES = new Set<Lead['stage']>(['New', 'Qualified', 'Proposal', 'Negotiation']);

// Users & Consent
app.get(
  '/api/users',
  requireAuth,
  asyncHandler(async (req, res) => {
    if (req.authUser!.role === 'admin') {
      const users = await storage.getUsers();
      res.json({ users });
      return;
    }
    res.json({ users: [req.authUser] });
  })
);

app.post(
  '/api/users',
  requireAuth,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const phoneBrand = typeof req.body?.phoneBrand === 'string' && ALLOWED_BRANDS.has(req.body.phoneBrand as BrandKey)
      ? (req.body.phoneBrand as BrandKey)
      : 'samsung';
    const deviceModel = typeof req.body?.deviceModel === 'string' && req.body.deviceModel.trim()
      ? req.body.deviceModel.trim().slice(0, 80)
      : 'Android Device';
    const androidVersion = typeof req.body?.androidVersion === 'number' && req.body.androidVersion >= 10 && req.body.androidVersion <= 16
      ? Math.round(req.body.androidVersion)
      : 14;

    if (name.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Valid executive name and email address are required.' });
      return;
    }
    if (password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Executive password must be 6 to 128 characters.' });
      return;
    }
    const existing = await storage.getStoredUserByEmail(email);
    if (existing) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const { salt, hash } = hashPassword(password);
    const created = await storage.createUser({
      id: `usr_exec_${crypto.randomUUID().slice(0, 8)}`,
      name: name.slice(0, 80),
      email,
      role: 'executive',
      phoneBrand,
      deviceModel,
      androidVersion,
      consentAcknowledgedAt: null,
      active: true,
      passwordSalt: salt,
      passwordHash: hash,
      createdAt: new Date().toISOString(),
    });
    res.status(201).json({ user: created });
  })
);

app.patch(
  '/api/users/:id',
  requireAuth,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const userId = req.params.id;
    if (!isSafeId(userId)) {
      res.status(400).json({ error: 'Invalid user id.' });
      return;
    }
    const target = await storage.getUserById(userId);
    if (!target) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    const patch: Record<string, unknown> = {};
    if (typeof req.body?.name === 'string' && req.body.name.trim().length >= 2) {
      patch.name = req.body.name.trim().slice(0, 80);
    }
    if (typeof req.body?.phoneBrand === 'string' && ALLOWED_BRANDS.has(req.body.phoneBrand as BrandKey)) {
      patch.phoneBrand = req.body.phoneBrand;
    }
    if (typeof req.body?.deviceModel === 'string' && req.body.deviceModel.trim()) {
      patch.deviceModel = req.body.deviceModel.trim().slice(0, 80);
    }
    if (typeof req.body?.active === 'boolean' && target.role !== 'admin') {
      patch.active = req.body.active;
    }
    if (typeof req.body?.password === 'string' && req.body.password.length > 0) {
      if (req.body.password.length < 6 || req.body.password.length > 128) {
        res.status(400).json({ error: 'Password must be 6 to 128 characters.' });
        return;
      }
      const { salt, hash } = hashPassword(req.body.password);
      patch.passwordSalt = salt;
      patch.passwordHash = hash;
    }

    const updated = await storage.updateUser(userId, patch);
    res.json({ user: updated });
  })
);

app.post(
  '/api/users/consent',
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = await storage.acknowledgeUserConsent(req.authUser!.id);
    if (!user) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    res.json({ user });
  })
);

// Leads (Admin sees all; Executive sees only assigned leads)
app.get(
  '/api/leads',
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = req.authUser!;
    const leads = user.role === 'admin' ? await storage.getLeads() : await storage.getLeads(user.id);
    res.json({ leads });
  })
);

app.post(
  '/api/leads',
  requireAuth,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const company = typeof req.body?.company === 'string' ? req.body.company.trim() : '';
    const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';
    const assignedTo = typeof req.body?.assignedTo === 'string' ? req.body.assignedTo.trim() : '';
    const stage = typeof req.body?.stage === 'string' && ALLOWED_STAGES.has(req.body.stage as Lead['stage'])
      ? (req.body.stage as Lead['stage'])
      : 'New';

    if (name.length < 2 || phone.length < 7 || !isSafeId(assignedTo)) {
      res.status(400).json({ error: 'Valid lead name, phone number, and assigned executive are required.' });
      return;
    }
    const exec = await storage.getUserById(assignedTo);
    if (!exec) {
      res.status(404).json({ error: 'Assigned executive not found.' });
      return;
    }

    const lead = await storage.createLead({
      id: `lead_${crypto.randomUUID().slice(0, 8)}`,
      name: name.slice(0, 100),
      company: (company || 'Direct Lead').slice(0, 100),
      phone: phone.slice(0, 24),
      stage,
      assignedTo,
    });
    res.status(201).json({ lead });
  })
);

// Device Diagnostic Logs saved in MongoDB
app.post(
  '/api/device-logs',
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = req.authUser!;
    const log = {
      id: `dlog_${crypto.randomUUID().slice(0, 8)}`,
      userId: user.id,
      userName: user.name,
      phoneBrand: user.phoneBrand,
      deviceModel: user.deviceModel,
      permissionsOk: Boolean(req.body?.permissionsOk),
      folderReadable: Boolean(req.body?.folderReadable),
      autoRecordActive: Boolean(req.body?.autoRecordActive),
      batteryExempt: Boolean(req.body?.batteryExempt),
      note: typeof req.body?.note === 'string' ? req.body.note.slice(0, 300) : '',
      createdAt: new Date().toISOString(),
    };
    await storage.saveDeviceLog(log);
    res.status(201).json({ log });
  })
);

app.get(
  '/api/device-logs',
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = req.authUser!;
    const logs = user.role === 'admin'
      ? await storage.getDeviceLogs()
      : await storage.getDeviceLogs(user.id);
    res.json({ logs });
  })
);

// Brand recording folder config
app.get(
  '/api/config/brands',
  requireAuth,
  asyncHandler(async (_req, res) => {
    const brands = await storage.getBrandConfigs();
    res.json({ brands });
  })
);

app.put(
  '/api/config/brands',
  requireAuth,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const brand = typeof req.body?.brand === 'string' ? (req.body.brand.trim() as BrandKey) : null;
    if (!brand) {
      res.status(400).json({ error: 'Valid brand key is required.' });
      return;
    }
    const existingList = await storage.getBrandConfigs();
    const current = existingList.find((b) => b.brand === brand);
    if (!current) {
      res.status(404).json({ error: 'Brand configuration not found.' });
      return;
    }

    const pathsInput = Array.isArray(req.body?.paths)
      ? req.body.paths
          .filter((p: unknown): p is string => typeof p === 'string' && p.trim().length > 0)
          .map((p: string) => p.trim())
      : current.paths;
    const patternsInput = Array.isArray(req.body?.filePatterns)
      ? req.body.filePatterns
          .filter((p: unknown): p is string => typeof p === 'string' && p.trim().length > 0)
          .map((p: string) => p.trim())
      : current.filePatterns;
    const notesInput = typeof req.body?.notes === 'string' ? req.body.notes.trim() : current.notes;

    if (pathsInput.length === 0) {
      res.status(400).json({ error: 'At least one folder path is required.' });
      return;
    }

    const updated = await storage.updateBrandConfig(brand, {
      paths: pathsInput,
      filePatterns: patternsInput,
      notes: notesInput,
    });
    const brands = await storage.getBrandConfigs();
    res.json({ brand: updated, brands });
  })
);

// Call Records List
app.get(
  '/api/calls',
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = req.authUser!;
    const filterUserId = typeof req.query.userId === 'string' ? req.query.userId.trim() : undefined;
    const filterStatus = typeof req.query.status === 'string' ? req.query.status.trim() : undefined;

    const calls = await storage.getCalls({
      userId: user.role === 'admin' ? filterUserId : user.id,
      status: filterStatus,
    });
    res.json({ calls });
  })
);

// POST /calls (and /api/calls)
const handleCreateCall = asyncHandler(async (req, res) => {
  const user = req.authUser!;
  const rawId = typeof req.body?.id === 'string' && req.body.id.trim() ? req.body.id.trim() : crypto.randomUUID();
  if (!isSafeId(rawId)) {
    res.status(400).json({ error: 'Invalid call id format.' });
    return;
  }

  const existing = await storage.getCallById(rawId);
  if (existing) {
    if (existing.user_id !== user.id && user.role !== 'admin') {
      res.status(403).json({ error: 'Call ID belongs to another executive.' });
      return;
    }
    res.status(200).json({ call: existing, deduplicated: true });
    return;
  }

  const leadId = typeof req.body?.lead_id === 'string' ? req.body.lead_id.trim() : '';
  const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';
  if (!leadId || !phone || phone.length < 5 || phone.length > 32) {
    res.status(400).json({ error: 'Valid lead_id and phone number are required.' });
    return;
  }

  const lead = await storage.getLeadById(leadId);
  const startedAt =
    typeof req.body?.started_at === 'string' && !Number.isNaN(Date.parse(req.body.started_at))
      ? new Date(req.body.started_at).toISOString()
      : new Date().toISOString();

  const record: CallRecord = {
    id: rawId,
    lead_id: leadId,
    lead_name: lead ? lead.name : typeof req.body?.lead_name === 'string' ? req.body.lead_name.slice(0, 120) : 'Unknown Lead',
    user_id: user.id,
    user_name: user.name,
    phone,
    started_at: startedAt,
    ended_at: null,
    duration_sec: 0,
    call_result: 'unknown',
    status: 'initiated',
    recording_file: null,
    recording_original_name: null,
    recording_size_bytes: null,
    recording_duration_sec: null,
    recording_mime_type: null,
    matched_by: null,
    match_confidence_note: null,
    upload_id: null,
    uploaded_at: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  await storage.createCall(record);
  res.status(201).json({ call: record });
});

app.post('/calls', requireAuth, handleCreateCall);
app.post('/api/calls', requireAuth, handleCreateCall);

// PATCH /calls/:id (and /api/calls/:id)
const handlePatchCall = asyncHandler(async (req, res) => {
  const callId = req.params.id;
  if (!isSafeId(callId)) {
    res.status(400).json({ error: 'Invalid call id.' });
    return;
  }
  const call = await storage.getCallById(callId);
  if (!call) {
    res.status(404).json({ error: 'Call record not found.' });
    return;
  }
  if (call.user_id !== req.authUser!.id && req.authUser!.role !== 'admin') {
    res.status(403).json({ error: 'Not authorized to update this call record.' });
    return;
  }

  const patch: Record<string, unknown> = {};
  if (typeof req.body?.ended_at === 'string' && !Number.isNaN(Date.parse(req.body.ended_at))) {
    patch.ended_at = new Date(req.body.ended_at).toISOString();
  }
  if (typeof req.body?.duration_sec === 'number' && Number.isFinite(req.body.duration_sec) && req.body.duration_sec >= 0) {
    patch.duration_sec = Math.round(req.body.duration_sec);
  }
  if (typeof req.body?.call_result === 'string' && ALLOWED_OUTCOMES.has(req.body.call_result as CallOutcome)) {
    patch.call_result = req.body.call_result;
  }
  if (typeof req.body?.status === 'string' && ALLOWED_STATUSES.has(req.body.status as CallStatus)) {
    patch.status = req.body.status;
  }
  if (req.body?.matched_by === null) {
    patch.matched_by = null;
  } else if (
    typeof req.body?.matched_by === 'string' &&
    ALLOWED_MATCHED_BY.has(req.body.matched_by as Exclude<MatchedBy, null>)
  ) {
    patch.matched_by = req.body.matched_by;
  }
  if (typeof req.body?.match_confidence_note === 'string') {
    patch.match_confidence_note = req.body.match_confidence_note.slice(0, 400);
  }
  if (typeof req.body?.recording_original_name === 'string') {
    patch.recording_original_name = path.basename(req.body.recording_original_name).slice(0, 180);
  }

  const updated = await storage.updateCall(callId, patch);
  res.json({ call: updated });
});

app.patch('/calls/:id', requireAuth, handlePatchCall);
app.patch('/api/calls/:id', requireAuth, handlePatchCall);

// Resumable upload status check
const handleRecordingUploadStatus = asyncHandler(async (req, res) => {
  const callId = req.params.id;
  const uploadId = typeof req.query.uploadId === 'string' ? req.query.uploadId.trim() : '';
  if (!isSafeId(callId) || !isSafeId(uploadId)) {
    res.status(400).json({ error: 'Invalid callId or uploadId.' });
    return;
  }
  const call = await storage.getCallById(callId);
  if (!call) {
    res.status(404).json({ error: 'Call not found.' });
    return;
  }
  if (call.user_id !== req.authUser!.id && req.authUser!.role !== 'admin') {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  if (call.status === 'uploaded' && call.upload_id === uploadId) {
    res.json({ uploadId, completed: true, receivedChunks: [], totalChunks: 0 });
    return;
  }

  const receivedChunks = await storage.getReceivedChunkIndices(uploadId);
  res.json({ uploadId, completed: false, receivedChunks });
});

app.get('/calls/:id/recording/status', requireAuth, handleRecordingUploadStatus);
app.get('/api/calls/:id/recording/status', requireAuth, handleRecordingUploadStatus);

// POST /calls/:id/recording - Resumable chunked upload
const handleUploadRecordingChunk = asyncHandler(async (req, res) => {
  const callId = req.params.id;
  if (!isSafeId(callId)) {
    res.status(400).json({ error: 'Invalid call id.' });
    return;
  }
  const call = await storage.getCallById(callId);
  if (!call) {
    res.status(404).json({ error: 'Call not found.' });
    return;
  }
  if (call.user_id !== req.authUser!.id && req.authUser!.role !== 'admin') {
    res.status(403).json({ error: 'Not authorized to upload recording for this call.' });
    return;
  }

  const uploadIdHeader = String(req.headers['x-upload-id'] || call.upload_id || crypto.randomUUID()).trim();
  if (!isSafeId(uploadIdHeader)) {
    res.status(400).json({ error: 'Invalid X-Upload-Id header.' });
    return;
  }

  const chunkIndex = Number(req.headers['x-chunk-index'] ?? 0);
  const totalChunks = Number(req.headers['x-total-chunks'] ?? 1);
  if (
    !Number.isInteger(chunkIndex) ||
    !Number.isInteger(totalChunks) ||
    chunkIndex < 0 ||
    totalChunks < 1 ||
    totalChunks > 2000 ||
    chunkIndex >= totalChunks
  ) {
    res.status(400).json({ error: 'Invalid X-Chunk-Index or X-Total-Chunks values.' });
    return;
  }

  const audioMimeRaw = String(req.headers['x-audio-mime'] || 'audio/wav').toLowerCase().split(';')[0].trim();
  const ext = ALLOWED_AUDIO_MIMES[audioMimeRaw];
  if (!ext) {
    res.status(400).json({ error: 'Unsupported audio MIME type.' });
    return;
  }

  const matchedByHeader = String(req.headers['x-matched-by'] || 'time');
  const matchedBy: Exclude<MatchedBy, null> = ALLOWED_MATCHED_BY.has(
    matchedByHeader as Exclude<MatchedBy, null>
  )
    ? (matchedByHeader as Exclude<MatchedBy, null>)
    : 'time';

  const originalNameHeader = path.basename(String(req.headers['x-file-name'] || `recording.${ext}`)).slice(0, 180);
  const durationSec = Math.max(0, Math.round(Number(req.headers['x-duration-sec'] || call.duration_sec || 0)));
  const matchNote = String(req.headers['x-match-note'] || '').slice(0, 400);

  const bodyBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (bodyBuf.length === 0) {
    res.status(400).json({ error: 'Empty upload chunk body. Send binary audio bytes.' });
    return;
  }

  if (call.status === 'uploaded' && call.upload_id === uploadIdHeader && call.recording_file) {
    res.status(200).json({ ok: true, completed: true, deduplicated: true, call });
    return;
  }

  const received = await storage.saveUploadChunk({
    uploadId: uploadIdHeader,
    callId: call.id,
    chunkIndex,
    totalChunks,
    buffer: bodyBuf,
  });

  await storage.updateCall(call.id, {
    status: 'uploading',
    upload_id: uploadIdHeader,
  });

  const receivedSet = new Set(received);
  let allReceived = true;
  for (let i = 0; i < totalChunks; i++) {
    if (!receivedSet.has(i)) {
      allReceived = false;
      break;
    }
  }

  if (!allReceived) {
    res.status(202).json({
      ok: true,
      completed: false,
      uploadId: uploadIdHeader,
      chunkIndex,
      totalChunks,
    });
    return;
  }

  const finalFileName = `${call.id}_${uploadIdHeader}.${ext}`;
  const finalMime = audioMimeRaw === 'application/octet-stream' ? 'audio/wav' : audioMimeRaw;
  const totalBytes = await storage.finalizeUploadedRecording({
    uploadId: uploadIdHeader,
    totalChunks,
    finalFileName,
    mimeType: finalMime,
  });

  const uploadedAt = new Date().toISOString();
  const updatedCall = await storage.updateCall(call.id, {
    status: 'uploaded',
    recording_file: finalFileName,
    recording_original_name: originalNameHeader,
    recording_size_bytes: totalBytes,
    recording_duration_sec: durationSec || call.duration_sec,
    recording_mime_type: finalMime,
    matched_by: matchedBy,
    match_confidence_note: matchNote || call.match_confidence_note,
    uploaded_at: uploadedAt,
    updated_at: uploadedAt,
  });

  res.status(200).json({
    ok: true,
    completed: true,
    uploadId: uploadIdHeader,
    sizeBytes: totalBytes,
    call: updatedCall,
  });
});

app.post('/calls/:id/recording', requireAuth, handleUploadRecordingChunk);
app.post('/api/calls/:id/recording', requireAuth, handleUploadRecordingChunk);

// GET /calls/:id/recording - Stream audio ONLY for owner and admins (HTTP Range enabled)
const handleStreamRecording = asyncHandler(async (req, res) => {
  const callId = req.params.id;
  if (!isSafeId(callId)) {
    res.status(400).json({ error: 'Invalid call id.' });
    return;
  }
  const call = await storage.getCallById(callId);
  if (!call) {
    res.status(404).json({ error: 'Call record not found.' });
    return;
  }

  if (call.user_id !== req.authUser!.id && req.authUser!.role !== 'admin') {
    res.status(403).json({
      error: 'Forbidden: Only the call owner or an admin can stream this recording.',
    });
    return;
  }

  if (!call.recording_file) {
    res.status(404).json({ error: 'No recording uploaded for this call.' });
    return;
  }

  const mimeType = call.recording_mime_type || 'audio/wav';
  const rangeHeader = req.headers.range;

  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'private, no-store');

  if (rangeHeader) {
    const match = /^bytes=(\d+)-(\d*)$/.exec(rangeHeader);
    if (!match) {
      res.status(416).end();
      return;
    }
    const start = Number(match[1]);
    const requestedEnd = match[2] ? Number(match[2]) : undefined;
    const result = await storage.getRecordingStream(call.recording_file, { start, end: requestedEnd });
    if (!result) {
      res.status(404).json({ error: 'Recording audio file missing on storage.' });
      return;
    }
    const end = requestedEnd !== undefined ? Math.min(requestedEnd, result.size - 1) : result.size - 1;
    if (start >= result.size || start > end) {
      res.status(416).setHeader('Content-Range', `bytes */${result.size}`).end();
      return;
    }
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${result.size}`,
      'Content-Length': end - start + 1,
      'Content-Type': mimeType,
    });
    result.stream.pipe(res);
    return;
  }

  const result = await storage.getRecordingStream(call.recording_file);
  if (!result) {
    res.status(404).json({ error: 'Recording audio file missing on storage.' });
    return;
  }
  res.writeHead(200, {
    'Content-Length': result.size,
    'Content-Type': mimeType,
  });
  result.stream.pipe(res);
});

app.get('/calls/:id/recording', requireAuth, handleStreamRecording);
app.get('/api/calls/:id/recording', requireAuth, handleStreamRecording);

// Admin metrics endpoint
app.get(
  '/api/admin/metrics',
  requireAuth,
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const [allUsers, allCalls] = await Promise.all([storage.getUsers(), storage.getCalls()]);
    const todayStr = new Date().toISOString().slice(0, 10);
    const execUsers = allUsers.filter((u) => u.role === 'executive');

    const executives: ExecutiveSummaryMetric[] = execUsers.map((exec) => {
      const execCalls = allCalls.filter((c) => c.user_id === exec.id);
      const callsToday = execCalls.filter((c) => c.started_at.slice(0, 10) === todayStr).length;
      const uploaded = execCalls.filter((c) => c.status === 'uploaded').length;
      const found = execCalls.filter((c) =>
        ['recording_found', 'uploading', 'uploaded'].includes(c.status)
      ).length;
      const missing = execCalls.filter((c) => c.status === 'recording_missing').length;
      const pendingOrFailed = execCalls.filter((c) =>
        ['initiated', 'ended', 'recording_found', 'uploading', 'failed'].includes(c.status)
      ).length;
      const connectedCalls = execCalls.filter((c) => c.duration_sec > 0);
      const avgDurationSec =
        connectedCalls.length > 0
          ? Math.round(connectedCalls.reduce((acc, c) => acc + c.duration_sec, 0) / connectedCalls.length)
          : 0;
      const expectedRecordingCalls = execCalls.filter((c) => c.duration_sec > 0).length;
      const matchRatePct =
        expectedRecordingCalls > 0 ? Math.round((found / expectedRecordingCalls) * 100) : 100;

      return {
        userId: exec.id,
        userName: exec.name,
        phoneBrand: exec.phoneBrand,
        deviceModel: exec.deviceModel,
        callsToday,
        totalCalls: execCalls.length,
        recordingsFound: found,
        recordingsMissing: missing,
        uploaded,
        pendingOrFailed,
        avgDurationSec,
        matchRatePct,
      };
    });

    const callsPerDay: DailyCallMetric[] = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(Date.now() - i * 24 * 3600 * 1000);
      const dateKey = d.toISOString().slice(0, 10);
      const label = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      const dayCalls = allCalls.filter((c) => c.started_at.slice(0, 10) === dateKey);
      callsPerDay.push({
        date: dateKey,
        label,
        total: dayCalls.length,
        found: dayCalls.filter((c) => ['recording_found', 'uploading', 'uploaded'].includes(c.status)).length,
        missing: dayCalls.filter((c) => c.status === 'recording_missing').length,
        uploaded: dayCalls.filter((c) => c.status === 'uploaded').length,
      });
    }

    const totalStorageBytes = allCalls.reduce((sum, c) => sum + (c.recording_size_bytes || 0), 0);

    const response: AdminMetricsResponse = {
      totals: {
        totalCalls: allCalls.length,
        callsToday: allCalls.filter((c) => c.started_at.slice(0, 10) === todayStr).length,
        recordingsFound: allCalls.filter((c) =>
          ['recording_found', 'uploading', 'uploaded'].includes(c.status)
        ).length,
        recordingsMissing: allCalls.filter((c) => c.status === 'recording_missing').length,
        uploaded: allCalls.filter((c) => c.status === 'uploaded').length,
        pendingOrFailed: allCalls.filter((c) =>
          ['initiated', 'ended', 'recording_found', 'uploading', 'failed'].includes(c.status)
        ).length,
        totalStorageBytes,
      },
      executives,
      callsPerDay,
    };

    res.json(response);
  })
);

// Central error handler
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  console.error('[LeadLine Server Error]', err instanceof Error ? err.message : err);
  res.status(500).json({ error: 'Internal server error.' });
});

async function startServer() {
  await storage.init(buildSeedData);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `LeadLine Call Recording server listening on http://0.0.0.0:${PORT} (storage: ${storage.getMode()})`
    );
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
