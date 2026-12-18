import fs from 'fs';
import path from 'path';
import { Binary, Db, GridFSBucket, MongoClient, ObjectId } from 'mongodb';
import type {
  BrandFolderConfig,
  BrandKey,
  CallOutcome,
  CallRecord,
  CallStatus,
  DeviceDiagnosticLog,
  Lead,
  MatchedBy,
  UserProfile,
} from '../types/callRecording.ts';

export interface AdminAuthRecord {
  salt: string;
  hash: string;
  claimedAt: string;
}

export interface StoredUserRecord extends UserProfile {
  passwordSalt?: string;
  passwordHash?: string;
}

export interface DatabaseState {
  adminAuth: AdminAuthRecord | null;
  users: StoredUserRecord[];
  leads: Lead[];
  brandConfigs: BrandFolderConfig[];
  calls: CallRecord[];
  deviceLogs?: DeviceDiagnosticLog[];
}

interface ChunkDocument {
  uploadId: string;
  callId: string;
  chunkIndex: number;
  totalChunks: number;
  data: Binary;
  createdAt: Date;
}

export interface SeedRecordingAsset {
  fileName: string;
  buffer: Buffer;
}

export interface RecordingReadResult {
  size: number;
  stream: NodeJS.ReadableStream;
}

const COLLECTIONS = {
  meta: 'leadline_meta',
  users: 'leadline_users',
  leads: 'leadline_leads',
  brandConfigs: 'leadline_brand_configs',
  calls: 'leadline_calls',
  chunks: 'leadline_recording_chunks',
  deviceLogs: 'leadline_device_logs',
  recordingsBucket: 'leadline_recordings',
} as const;

export function sanitizeUser(doc: StoredUserRecord): UserProfile {
  return {
    id: doc.id,
    name: doc.name,
    email: doc.email,
    role: doc.role,
    phoneBrand: doc.phoneBrand,
    deviceModel: doc.deviceModel,
    androidVersion: doc.androidVersion,
    consentAcknowledgedAt: doc.consentAcknowledgedAt,
    active: doc.active !== false,
    passwordConfigured: Boolean(doc.passwordHash),
    createdAt: doc.createdAt,
  };
}

export class LeadLineStorage {
  private readonly dataDir: string;
  private readonly recordingsDir: string;
  private readonly chunksDir: string;
  private readonly dbFile: string;

  private client: MongoClient | null = null;
  private mongoDb: Db | null = null;
  private bucket: GridFSBucket | null = null;
  private localDb: DatabaseState | null = null;
  private mode: 'mongodb' | 'local-json' = 'local-json';

  constructor(rootDir: string) {
    this.dataDir = path.resolve(rootDir, 'data');
    this.recordingsDir = path.resolve(this.dataDir, 'recordings');
    this.chunksDir = path.resolve(this.dataDir, 'chunks');
    this.dbFile = path.resolve(this.dataDir, 'leadline-db.json');

    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.mkdirSync(this.recordingsDir, { recursive: true });
    fs.mkdirSync(this.chunksDir, { recursive: true });
  }

  public getMode(): 'mongodb' | 'local-json' {
    return this.mode;
  }

  public async init(seedFn: () => { state: DatabaseState; assets: SeedRecordingAsset[] }): Promise<void> {
    const uri = (process.env.MONGODB_URI || '').trim();
    const configuredDbName = (process.env.MONGODB_DB_NAME || '').trim();
    const dbName =
      configuredDbName && configuredDbName !== 'MY_MONGODB_DB_NAME' ? configuredDbName : undefined;

    if (uri && uri !== 'MY_MONGODB_URI') {
      try {
        const client = new MongoClient(uri, { serverSelectionTimeoutMS: 6000 });
        await client.connect();
        const db = client.db(dbName);
        await db.command({ ping: 1 });
        this.client = client;
        this.mongoDb = db;
        this.bucket = new GridFSBucket(this.mongoDb, { bucketName: COLLECTIONS.recordingsBucket });
        this.mode = 'mongodb';

        await this.ensureMongoIndexes();
        await this.seedMongoIfEmpty(seedFn);
        console.log(
          `[LeadLine] Connected to MongoDB database "${db.databaseName}" (GridFS enabled).`
        );
        return;
      } catch (err) {
        console.error(
          '[LeadLine] MongoDB connection failed, falling back to local JSON store:',
          err instanceof Error ? err.message : String(err)
        );
      }
    } else {
      console.log('[LeadLine] MONGODB_URI not configured; using local JSON store.');
    }

    this.mode = 'local-json';
    this.initLocalJson(seedFn);
  }

  private initLocalJson(seedFn: () => { state: DatabaseState; assets: SeedRecordingAsset[] }): void {
    if (fs.existsSync(this.dbFile)) {
      try {
        this.localDb = JSON.parse(fs.readFileSync(this.dbFile, 'utf8')) as DatabaseState;
        if (!this.localDb.deviceLogs) this.localDb.deviceLogs = [];
        return;
      } catch {
        // Re-seed if corrupted
      }
    }
    const { state, assets } = seedFn();
    for (const asset of assets) {
      const target = path.resolve(this.recordingsDir, path.basename(asset.fileName));
      if (target.startsWith(this.recordingsDir + path.sep)) {
        fs.writeFileSync(target, asset.buffer);
      }
    }
    this.localDb = { ...state, deviceLogs: state.deviceLogs || [] };
    this.saveLocalDb();
  }

  private saveLocalDb(): void {
    if (!this.localDb) return;
    const tmp = `${this.dbFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.localDb, null, 2));
    fs.renameSync(tmp, this.dbFile);
  }

  private async ensureMongoIndexes(): Promise<void> {
    if (!this.mongoDb) return;
    await Promise.all([
      this.mongoDb
        .collection(COLLECTIONS.users)
        .createIndex(
          { id: 1 },
          { unique: true, partialFilterExpression: { id: { $type: 'string' } } }
        ),
      this.mongoDb
        .collection(COLLECTIONS.users)
        .createIndex(
          { email: 1 },
          { unique: true, partialFilterExpression: { email: { $type: 'string' } } }
        ),
      this.mongoDb
        .collection(COLLECTIONS.leads)
        .createIndex(
          { id: 1 },
          { unique: true, partialFilterExpression: { id: { $type: 'string' } } }
        ),
      this.mongoDb
        .collection(COLLECTIONS.brandConfigs)
        .createIndex(
          { brand: 1 },
          { unique: true, partialFilterExpression: { brand: { $type: 'string' } } }
        ),
      this.mongoDb
        .collection(COLLECTIONS.calls)
        .createIndex(
          { id: 1 },
          { unique: true, partialFilterExpression: { id: { $type: 'string' } } }
        ),
      this.mongoDb.collection(COLLECTIONS.calls).createIndex({ user_id: 1, started_at: -1 }),
      this.mongoDb
        .collection(COLLECTIONS.chunks)
        .createIndex({ uploadId: 1, chunkIndex: 1 }, { unique: true }),
      this.mongoDb.collection(COLLECTIONS.deviceLogs).createIndex({ userId: 1, createdAt: -1 }),
    ]);
  }

  private async seedMongoIfEmpty(
    seedFn: () => { state: DatabaseState; assets: SeedRecordingAsset[] }
  ): Promise<void> {
    if (!this.mongoDb || !this.bucket) return;
    const userCount = await this.mongoDb.collection(COLLECTIONS.users).countDocuments();
    if (userCount > 0) return;

    const { state, assets } = seedFn();
    if (state.users.length > 0) {
      await this.mongoDb.collection(COLLECTIONS.users).insertMany(state.users.map((u) => ({ ...u })));
    }
    if (state.leads.length > 0) {
      await this.mongoDb.collection(COLLECTIONS.leads).insertMany(state.leads.map((l) => ({ ...l })));
    }
    if (state.brandConfigs.length > 0) {
      await this.mongoDb
        .collection(COLLECTIONS.brandConfigs)
        .insertMany(state.brandConfigs.map((b) => ({ ...b })));
    }
    for (const asset of assets) {
      await this.writeGridFsFile(asset.fileName, asset.buffer, 'audio/wav');
    }
    if (state.calls.length > 0) {
      await this.mongoDb.collection(COLLECTIONS.calls).insertMany(state.calls.map((c) => ({ ...c })));
    }
  }

  private async writeGridFsFile(
    filename: string,
    buffer: Buffer,
    contentType: string
  ): Promise<ObjectId> {
    if (!this.bucket) throw new Error('GridFS bucket unavailable');
    const existing = await this.bucket.find({ filename }).toArray();
    for (const doc of existing) {
      await this.bucket.delete(doc._id);
    }
    return new Promise((resolve, reject) => {
      const uploadStream = this.bucket!.openUploadStream(filename, {
        metadata: { contentType },
      });
      uploadStream.on('error', reject);
      uploadStream.on('finish', () => resolve(uploadStream.id as ObjectId));
      uploadStream.end(buffer);
    });
  }

  // --- Admin Auth Meta ---
  public async getAdminAuth(): Promise<AdminAuthRecord | null> {
    if (this.mongoDb) {
      const doc = await this.mongoDb
        .collection<{ _id: string; salt: string; hash: string; claimedAt: string }>(
          COLLECTIONS.meta
        )
        .findOne({ _id: 'admin_auth' });
      if (!doc) return null;
      return { salt: doc.salt, hash: doc.hash, claimedAt: doc.claimedAt };
    }
    return this.localDb!.adminAuth;
  }

  public async setAdminAuth(record: AdminAuthRecord): Promise<void> {
    if (this.mongoDb) {
      await this.mongoDb
        .collection<{ _id: string; salt: string; hash: string; claimedAt: string }>(
          COLLECTIONS.meta
        )
        .updateOne(
          { _id: 'admin_auth' },
          { $set: { salt: record.salt, hash: record.hash, claimedAt: record.claimedAt } },
          { upsert: true }
        );
      return;
    }
    this.localDb!.adminAuth = record;
    this.saveLocalDb();
  }

  // --- Users ---
  public async getUsers(): Promise<UserProfile[]> {
    if (this.mongoDb) {
      const docs = await this.mongoDb
        .collection<StoredUserRecord>(COLLECTIONS.users)
        .find({}, { projection: { _id: 0 } })
        .toArray();
      return docs.map(sanitizeUser);
    }
    return this.localDb!.users.map(sanitizeUser);
  }

  public async getUserById(userId: string): Promise<UserProfile | null> {
    if (this.mongoDb) {
      const doc = await this.mongoDb
        .collection<StoredUserRecord>(COLLECTIONS.users)
        .findOne({ id: String(userId) }, { projection: { _id: 0 } });
      return doc ? sanitizeUser(doc) : null;
    }
    const found = this.localDb!.users.find((u) => u.id === userId);
    return found ? sanitizeUser(found) : null;
  }

  public async getStoredUserByEmail(email: string): Promise<StoredUserRecord | null> {
    const normalized = String(email).trim().toLowerCase();
    if (this.mongoDb) {
      return this.mongoDb
        .collection<StoredUserRecord>(COLLECTIONS.users)
        .findOne({ email: normalized }, { projection: { _id: 0 } });
    }
    return this.localDb!.users.find((u) => u.email.toLowerCase() === normalized) || null;
  }

  public async getUserByEmailOrAdmin(email: string): Promise<UserProfile | null> {
    const normalized = String(email).trim().toLowerCase();
    if (this.mongoDb) {
      const exact = await this.mongoDb
        .collection<StoredUserRecord>(COLLECTIONS.users)
        .findOne({ email: normalized }, { projection: { _id: 0 } });
      if (exact) return sanitizeUser(exact);
      const admin = await this.mongoDb
        .collection<StoredUserRecord>(COLLECTIONS.users)
        .findOne({ role: 'admin' }, { projection: { _id: 0 } });
      return admin ? sanitizeUser(admin) : null;
    }
    const found =
      this.localDb!.users.find((u) => u.email.toLowerCase() === normalized) ||
      this.localDb!.users.find((u) => u.role === 'admin') ||
      null;
    return found ? sanitizeUser(found) : null;
  }

  public async createUser(user: StoredUserRecord): Promise<UserProfile> {
    const record: StoredUserRecord = {
      ...user,
      email: user.email.trim().toLowerCase(),
      active: user.active !== false,
      createdAt: user.createdAt || new Date().toISOString(),
    };
    if (this.mongoDb) {
      await this.mongoDb.collection<StoredUserRecord>(COLLECTIONS.users).insertOne({ ...record });
      return sanitizeUser(record);
    }
    this.localDb!.users.push(record);
    this.saveLocalDb();
    return sanitizeUser(record);
  }

  public async updateUser(
    userId: string,
    patch: Partial<{
      name: string;
      phoneBrand: BrandKey;
      deviceModel: string;
      androidVersion: number;
      active: boolean;
      passwordSalt: string;
      passwordHash: string;
    }>
  ): Promise<UserProfile | null> {
    if (this.mongoDb) {
      const updated = await this.mongoDb
        .collection<StoredUserRecord>(COLLECTIONS.users)
        .findOneAndUpdate(
          { id: String(userId) },
          { $set: patch },
          { returnDocument: 'after', projection: { _id: 0 } }
        );
      return updated ? sanitizeUser(updated) : null;
    }
    const user = this.localDb!.users.find((u) => u.id === userId);
    if (!user) return null;
    Object.assign(user, patch);
    this.saveLocalDb();
    return sanitizeUser(user);
  }

  public async acknowledgeUserConsent(userId: string): Promise<UserProfile | null> {
    const now = new Date().toISOString();
    if (this.mongoDb) {
      await this.mongoDb
        .collection<StoredUserRecord>(COLLECTIONS.users)
        .updateOne({ id: String(userId) }, { $set: { consentAcknowledgedAt: now } });
      return this.getUserById(userId);
    }
    const user = this.localDb!.users.find((u) => u.id === userId);
    if (!user) return null;
    user.consentAcknowledgedAt = now;
    this.saveLocalDb();
    return sanitizeUser(user);
  }

  // --- Leads ---
  public async getLeads(assignedToUserId?: string): Promise<Lead[]> {
    if (this.mongoDb) {
      const query: Record<string, string> = {};
      if (assignedToUserId) {
        query.assignedTo = String(assignedToUserId);
      }
      return this.mongoDb
        .collection<Lead>(COLLECTIONS.leads)
        .find(query, { projection: { _id: 0 } })
        .toArray();
    }
    if (assignedToUserId) {
      return this.localDb!.leads.filter((l) => l.assignedTo === assignedToUserId);
    }
    return [...this.localDb!.leads];
  }

  public async getLeadById(leadId: string): Promise<Lead | null> {
    if (this.mongoDb) {
      return this.mongoDb
        .collection<Lead>(COLLECTIONS.leads)
        .findOne({ id: String(leadId) }, { projection: { _id: 0 } });
    }
    return this.localDb!.leads.find((l) => l.id === leadId) || null;
  }

  public async createLead(lead: Lead): Promise<Lead> {
    if (this.mongoDb) {
      await this.mongoDb.collection<Lead>(COLLECTIONS.leads).insertOne({ ...lead });
      return lead;
    }
    this.localDb!.leads.unshift(lead);
    this.saveLocalDb();
    return lead;
  }

  // --- Brand Configs ---
  public async getBrandConfigs(): Promise<BrandFolderConfig[]> {
    if (this.mongoDb) {
      return this.mongoDb
        .collection<BrandFolderConfig>(COLLECTIONS.brandConfigs)
        .find({}, { projection: { _id: 0 } })
        .toArray();
    }
    return [...this.localDb!.brandConfigs];
  }

  public async updateBrandConfig(
    brand: BrandKey,
    patch: { paths: string[]; filePatterns: string[]; notes: string }
  ): Promise<BrandFolderConfig | null> {
    const updatedAt = new Date().toISOString();
    if (this.mongoDb) {
      const res = await this.mongoDb
        .collection<BrandFolderConfig>(COLLECTIONS.brandConfigs)
        .findOneAndUpdate(
          { brand: String(brand) as BrandKey },
          {
            $set: {
              paths: patch.paths,
              filePatterns: patch.filePatterns,
              notes: patch.notes,
              updatedAt,
            },
          },
          { returnDocument: 'after', projection: { _id: 0 } }
        );
      return res || null;
    }
    const idx = this.localDb!.brandConfigs.findIndex((b) => b.brand === brand);
    if (idx === -1) return null;
    this.localDb!.brandConfigs[idx] = {
      ...this.localDb!.brandConfigs[idx],
      ...patch,
      updatedAt,
    };
    this.saveLocalDb();
    return this.localDb!.brandConfigs[idx];
  }

  // --- Calls ---
  public async getCalls(filters?: { userId?: string; status?: string }): Promise<CallRecord[]> {
    if (this.mongoDb) {
      const query: Record<string, string> = {};
      if (filters?.userId && filters.userId !== 'all') {
        query.user_id = String(filters.userId);
      }
      if (filters?.status && filters.status !== 'all') {
        query.status = String(filters.status);
      }
      return this.mongoDb
        .collection<CallRecord>(COLLECTIONS.calls)
        .find(query, { projection: { _id: 0 } })
        .sort({ started_at: -1 })
        .toArray();
    }

    let items = [...this.localDb!.calls];
    if (filters?.userId && filters.userId !== 'all') {
      items = items.filter((c) => c.user_id === filters.userId);
    }
    if (filters?.status && filters.status !== 'all') {
      items = items.filter((c) => c.status === filters.status);
    }
    items.sort((a, b) => new Date(b.started_at).getTime() - new Date(a.started_at).getTime());
    return items;
  }

  public async getCallById(callId: string): Promise<CallRecord | null> {
    if (this.mongoDb) {
      return this.mongoDb
        .collection<CallRecord>(COLLECTIONS.calls)
        .findOne({ id: String(callId) }, { projection: { _id: 0 } });
    }
    return this.localDb!.calls.find((c) => c.id === callId) || null;
  }

  public async createCall(record: CallRecord): Promise<void> {
    if (this.mongoDb) {
      await this.mongoDb.collection<CallRecord>(COLLECTIONS.calls).insertOne({ ...record });
      return;
    }
    this.localDb!.calls.unshift(record);
    this.saveLocalDb();
  }

  public async updateCall(
    callId: string,
    patch: Partial<{
      ended_at: string | null;
      duration_sec: number;
      call_result: CallOutcome;
      status: CallStatus;
      matched_by: MatchedBy;
      match_confidence_note: string | null;
      recording_original_name: string | null;
      recording_file: string | null;
      recording_size_bytes: number | null;
      recording_duration_sec: number | null;
      recording_mime_type: string | null;
      upload_id: string | null;
      uploaded_at: string | null;
      updated_at: string;
    }>
  ): Promise<CallRecord | null> {
    const cleanPatch = { ...patch, updated_at: patch.updated_at || new Date().toISOString() };
    if (this.mongoDb) {
      const updated = await this.mongoDb
        .collection<CallRecord>(COLLECTIONS.calls)
        .findOneAndUpdate(
          { id: String(callId) },
          { $set: cleanPatch },
          { returnDocument: 'after', projection: { _id: 0 } }
        );
      return updated || null;
    }
    const call = this.localDb!.calls.find((c) => c.id === callId);
    if (!call) return null;
    Object.assign(call, cleanPatch);
    this.saveLocalDb();
    return call;
  }

  // --- Device Diagnostic Logs ---
  public async saveDeviceLog(log: DeviceDiagnosticLog): Promise<void> {
    if (this.mongoDb) {
      await this.mongoDb.collection<DeviceDiagnosticLog>(COLLECTIONS.deviceLogs).insertOne({ ...log });
      return;
    }
    if (!this.localDb!.deviceLogs) this.localDb!.deviceLogs = [];
    this.localDb!.deviceLogs.unshift(log);
    this.localDb!.deviceLogs = this.localDb!.deviceLogs.slice(0, 200);
    this.saveLocalDb();
  }

  public async getDeviceLogs(userId?: string): Promise<DeviceDiagnosticLog[]> {
    if (this.mongoDb) {
      const query = userId ? { userId: String(userId) } : {};
      return this.mongoDb
        .collection<DeviceDiagnosticLog>(COLLECTIONS.deviceLogs)
        .find(query, { projection: { _id: 0 } })
        .sort({ createdAt: -1 })
        .limit(100)
        .toArray();
    }
    const list = this.localDb!.deviceLogs || [];
    return userId ? list.filter((l) => l.userId === userId) : list;
  }

  // --- Chunked Uploads & Audio Storage ---
  public async getReceivedChunkIndices(uploadId: string): Promise<number[]> {
    if (this.mongoDb) {
      const docs = await this.mongoDb
        .collection<ChunkDocument>(COLLECTIONS.chunks)
        .find({ uploadId: String(uploadId) }, { projection: { chunkIndex: 1, _id: 0 } })
        .toArray();
      return docs.map((d) => d.chunkIndex).sort((a, b) => a - b);
    }

    const chunkDir = path.resolve(this.chunksDir, path.basename(uploadId));
    if (!chunkDir.startsWith(this.chunksDir + path.sep) || !fs.existsSync(chunkDir)) {
      return [];
    }
    return fs
      .readdirSync(chunkDir)
      .map((f) => {
        const m = /^chunk_(\d+)\.part$/.exec(f);
        return m ? Number(m[1]) : -1;
      })
      .filter((n) => n >= 0)
      .sort((a, b) => a - b);
  }

  public async saveUploadChunk(params: {
    uploadId: string;
    callId: string;
    chunkIndex: number;
    totalChunks: number;
    buffer: Buffer;
  }): Promise<number[]> {
    if (this.mongoDb) {
      await this.mongoDb.collection<ChunkDocument>(COLLECTIONS.chunks).updateOne(
        { uploadId: String(params.uploadId), chunkIndex: params.chunkIndex },
        {
          $set: {
            callId: String(params.callId),
            totalChunks: params.totalChunks,
            data: new Binary(params.buffer),
            createdAt: new Date(),
          },
        },
        { upsert: true }
      );
      return this.getReceivedChunkIndices(params.uploadId);
    }

    const chunkDir = path.resolve(this.chunksDir, path.basename(params.uploadId));
    if (!chunkDir.startsWith(this.chunksDir + path.sep)) {
      throw new Error('Invalid upload directory path.');
    }
    fs.mkdirSync(chunkDir, { recursive: true });
    const chunkPath = path.resolve(chunkDir, `chunk_${params.chunkIndex}.part`);
    if (!chunkPath.startsWith(chunkDir + path.sep)) {
      throw new Error('Invalid chunk path.');
    }
    fs.writeFileSync(chunkPath, params.buffer);
    return this.getReceivedChunkIndices(params.uploadId);
  }

  public async finalizeUploadedRecording(params: {
    uploadId: string;
    totalChunks: number;
    finalFileName: string;
    mimeType: string;
  }): Promise<number> {
    if (this.mongoDb) {
      const docs = await this.mongoDb
        .collection<ChunkDocument>(COLLECTIONS.chunks)
        .find({ uploadId: String(params.uploadId) })
        .sort({ chunkIndex: 1 })
        .toArray();
      const parts = docs.map((d) => Buffer.from(d.data.buffer));
      const fullBuffer = Buffer.concat(parts);
      await this.writeGridFsFile(path.basename(params.finalFileName), fullBuffer, params.mimeType);
      await this.mongoDb
        .collection<ChunkDocument>(COLLECTIONS.chunks)
        .deleteMany({ uploadId: String(params.uploadId) });
      return fullBuffer.length;
    }

    const chunkDir = path.resolve(this.chunksDir, path.basename(params.uploadId));
    const finalPath = path.resolve(this.recordingsDir, path.basename(params.finalFileName));
    if (
      !chunkDir.startsWith(this.chunksDir + path.sep) ||
      !finalPath.startsWith(this.recordingsDir + path.sep)
    ) {
      throw new Error('Invalid target recording path.');
    }

    const buffers: Buffer[] = [];
    let totalBytes = 0;
    for (let i = 0; i < params.totalChunks; i++) {
      const partBuf = fs.readFileSync(path.resolve(chunkDir, `chunk_${i}.part`));
      buffers.push(partBuf);
      totalBytes += partBuf.length;
    }
    fs.writeFileSync(finalPath, Buffer.concat(buffers, totalBytes));
    fs.rmSync(chunkDir, { recursive: true, force: true });
    return totalBytes;
  }

  public async getRecordingStream(
    filename: string,
    range?: { start: number; end?: number }
  ): Promise<RecordingReadResult | null> {
    const safeName = path.basename(filename);

    if (this.bucket) {
      const files = await this.bucket.find({ filename: safeName }).toArray();
      if (files.length === 0) return null;
      const fileDoc = files[0];
      const size = fileDoc.length;
      if (range) {
        const end = range.end !== undefined ? Math.min(range.end, size - 1) : size - 1;
        const stream = this.bucket.openDownloadStream(fileDoc._id, {
          start: range.start,
          end: end + 1,
        });
        return { size, stream };
      }
      return { size, stream: this.bucket.openDownloadStream(fileDoc._id) };
    }

    const filePath = path.resolve(this.recordingsDir, safeName);
    if (!filePath.startsWith(this.recordingsDir + path.sep) || !fs.existsSync(filePath)) {
      return null;
    }
    const size = fs.statSync(filePath).size;
    if (range) {
      const end = range.end !== undefined ? Math.min(range.end, size - 1) : size - 1;
      return { size, stream: fs.createReadStream(filePath, { start: range.start, end }) };
    }
    return { size, stream: fs.createReadStream(filePath) };
  }
}
