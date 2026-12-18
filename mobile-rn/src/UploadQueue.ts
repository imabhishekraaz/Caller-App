import { NativeModules } from 'react-native';
import { assertHttpsUrl } from './CallLogModule';
import { BrandFolderConfig } from './BrandFolderConfig';
import { generateUuidV4, NativeStorage } from './NativeStorage';
import {
  copyRecordingToAppStorage,
  matchRecordingToCall,
  scanBrandFoldersForCall,
} from './RecordingMatcher';

const { LeadLineCallRecording } = NativeModules;

export interface UploadJob {
  queueId: string;
  uploadId: string;
  callId: string;
  localFilePath: string;
  fileName: string;
  fileSize: number;
  durationSec: number;
  mimeType: string;
  matchedBy: 'time' | 'number' | 'manual';
  matchNote: string;
  status: 'pending' | 'uploading' | 'uploaded' | 'failed';
  chunkSizeBytes: number;
  totalChunks: number;
  uploadedChunks: number;
  attempts: number;
  lastError: string | null;
}

const QUEUE_KEY = '@leadline/upload_queue_v1';
const UNLINKED_CALLS_KEY = '@leadline/unlinked_calls_v1';
const CHUNK_SIZE = 256 * 1024;
let workerRunning = false;

export async function getUploadQueue(): Promise<UploadJob[]> {
  const raw = await NativeStorage.getItem(QUEUE_KEY);
  return raw ? (JSON.parse(raw) as UploadJob[]) : [];
}

async function saveUploadQueue(jobs: UploadJob[]): Promise<void> {
  await NativeStorage.setItem(QUEUE_KEY, JSON.stringify(jobs));
}

export async function enqueueRecordingUpload(params: {
  callId: string;
  localFilePath: string;
  fileName: string;
  fileSize: number;
  durationSec: number;
  mimeType: string;
  matchedBy: 'time' | 'number' | 'manual';
  matchNote: string;
}): Promise<UploadJob> {
  const queue = await getUploadQueue();
  const existing = queue.find((j) => j.callId === params.callId);
  if (existing) return existing;

  const totalChunks = Math.max(1, Math.ceil(params.fileSize / CHUNK_SIZE));
  const job: UploadJob = {
    queueId: generateUuidV4(),
    uploadId: generateUuidV4(),
    callId: params.callId,
    localFilePath: params.localFilePath,
    fileName: params.fileName,
    fileSize: params.fileSize,
    durationSec: params.durationSec,
    mimeType: params.mimeType,
    matchedBy: params.matchedBy,
    matchNote: params.matchNote,
    status: 'pending',
    chunkSizeBytes: CHUNK_SIZE,
    totalChunks,
    uploadedChunks: 0,
    attempts: 0,
    lastError: null,
  };

  queue.push(job);
  await saveUploadQueue(queue);
  return job;
}

async function fetchReceivedChunks(
  apiBaseUrl: string,
  authToken: string,
  callId: string,
  uploadId: string
): Promise<{ completed: boolean; receivedChunks: number[] }> {
  const res = await fetch(
    `${apiBaseUrl}/calls/${callId}/recording/status?uploadId=${encodeURIComponent(uploadId)}`,
    { headers: { Authorization: `Bearer ${authToken}` } }
  );
  if (!res.ok) return { completed: false, receivedChunks: [] };
  return res.json();
}

function base64ToUint8Array(base64: string): Uint8Array {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const clean = base64.replace(/[^A-Za-z0-9+/=]/g, '');
  const len = clean.length;
  const pad = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  const bytes = new Uint8Array((len * 3) / 4 - pad);
  let p = 0;
  for (let i = 0; i < len; i += 4) {
    const e1 = chars.indexOf(clean[i]);
    const e2 = chars.indexOf(clean[i + 1]);
    const e3 = chars.indexOf(clean[i + 2]);
    const e4 = chars.indexOf(clean[i + 3]);
    bytes[p++] = (e1 << 2) | (e2 >> 4);
    if (e3 !== -1 && clean[i + 2] !== '=') bytes[p++] = ((e2 & 15) << 4) | (e3 >> 2);
    if (e4 !== -1 && clean[i + 3] !== '=') bytes[p++] = ((e3 & 3) << 6) | e4;
  }
  return bytes;
}

export async function processUploadQueue(
  apiBaseUrl: string,
  authToken: string
): Promise<void> {
  assertHttpsUrl(apiBaseUrl);
  const queue = await getUploadQueue();

  for (const job of queue) {
    if (job.status === 'uploaded') continue;

    job.status = 'uploading';
    await saveUploadQueue(queue);

    try {
      const statusInfo = await fetchReceivedChunks(
        apiBaseUrl,
        authToken,
        job.callId,
        job.uploadId
      );

      if (!statusInfo.completed) {
        const receivedSet = new Set(statusInfo.receivedChunks);
        const base64File: string = await LeadLineCallRecording.readFileBase64(job.localFilePath);
        const fullBytes = base64ToUint8Array(base64File);

        for (let idx = 0; idx < job.totalChunks; idx++) {
          if (receivedSet.has(idx)) {
            job.uploadedChunks = idx + 1;
            continue;
          }

          const start = idx * job.chunkSizeBytes;
          const end = Math.min(fullBytes.length, start + job.chunkSizeBytes);
          const chunk = fullBytes.subarray(start, end);

          const res = await fetch(`${apiBaseUrl}/calls/${job.callId}/recording`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/octet-stream',
              Authorization: `Bearer ${authToken}`,
              'X-Upload-Id': job.uploadId,
              'X-Chunk-Index': String(idx),
              'X-Total-Chunks': String(job.totalChunks),
              'X-File-Name': job.fileName,
              'X-File-Size': String(job.fileSize),
              'X-Duration-Sec': String(job.durationSec),
              'X-Audio-Mime': job.mimeType,
              'X-Matched-By': job.matchedBy,
              'X-Match-Note': job.matchNote,
            },
            body: chunk,
          });

          if (!res.ok) {
            throw new Error(`Chunk ${idx + 1}/${job.totalChunks} failed (${res.status})`);
          }

          job.uploadedChunks = idx + 1;
          await saveUploadQueue(queue);
        }
      }

      if (await LeadLineCallRecording.fileExists(job.localFilePath)) {
        await LeadLineCallRecording.deleteFile(job.localFilePath);
      }
      job.status = 'uploaded';
      job.lastError = null;
      await saveUploadQueue(queue);
    } catch (err) {
      job.attempts += 1;
      job.status = 'failed';
      job.lastError = err instanceof Error ? err.message : 'Upload failed';
      await saveUploadQueue(queue);
      const backoffMs = Math.min(60_000, 2000 * Math.pow(2, job.attempts));
      await new Promise((r) => setTimeout(r, backoffMs));
    }
  }
}

export async function startBackgroundUploadWorker(
  apiBaseUrl: string,
  authToken: string
): Promise<void> {
  if (workerRunning) return;
  workerRunning = true;
  try {
    await LeadLineCallRecording.startForegroundSync();
    await processUploadQueue(apiBaseUrl, authToken);
  } finally {
    workerRunning = false;
    await LeadLineCallRecording.stopForegroundSync().catch(() => {});
  }
}

export async function recoverUnlinkedCallsOnStartup(params: {
  apiBaseUrl: string;
  authToken: string;
  brandConfig: BrandFolderConfig;
}): Promise<number> {
  const raw = await NativeStorage.getItem(UNLINKED_CALLS_KEY);
  const unlinked = raw
    ? (JSON.parse(raw) as Array<{
        callId: string;
        phone: string;
        startedAtMs: number;
        endedAtMs: number;
        durationSec: number;
      }>)
    : [];

  let recoveredCount = 0;
  const remaining: typeof unlinked = [];

  for (const call of unlinked) {
    const files = await scanBrandFoldersForCall(params.brandConfig, call.startedAtMs);
    const match = matchRecordingToCall(call, files);
    if (match.matched && match.selectedFile && match.matchedBy) {
      const localPath = await copyRecordingToAppStorage(
        match.selectedFile.fullPath,
        call.callId
      );
      await enqueueRecordingUpload({
        callId: call.callId,
        localFilePath: localPath,
        fileName: match.selectedFile.name,
        fileSize: match.selectedFile.sizeBytes,
        durationSec: match.selectedFile.durationSec || call.durationSec,
        mimeType: match.selectedFile.mimeType,
        matchedBy: match.matchedBy,
        matchNote: `Recovered on startup: ${match.confidenceNote}`,
      });
      recoveredCount += 1;
    } else {
      remaining.push(call);
    }
  }

  await NativeStorage.setItem(UNLINKED_CALLS_KEY, JSON.stringify(remaining));
  if (recoveredCount > 0) {
    await startBackgroundUploadWorker(params.apiBaseUrl, params.authToken);
  }
  return recoveredCount;
}
