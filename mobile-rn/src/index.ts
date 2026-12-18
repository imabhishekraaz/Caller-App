import { AppState } from 'react-native';
import {
  initiateLeadCall,
  observeCallCompletion,
  requestCallRecordingPermissions,
  updateCallOnServer,
} from './CallLogModule';
import {
  detectDeviceBrand,
  syncBrandConfigsFromServer,
} from './BrandFolderConfig';
import { generateUuidV4, NativeStorage } from './NativeStorage';
import {
  copyRecordingToAppStorage,
  matchRecordingToCall,
  pickRecordingManually,
  scanBrandFoldersForCall,
} from './RecordingMatcher';
import {
  enqueueRecordingUpload,
  recoverUnlinkedCallsOnStartup,
  startBackgroundUploadWorker,
} from './UploadQueue';

const UNLINKED_CALLS_KEY = '@leadline/unlinked_calls_v1';

export async function startLeadLineCallFlow(params: {
  apiBaseUrl: string;
  authToken: string;
  leadId: string;
  phone: string;
  onStatusChange: (
    status: 'initiated' | 'recording_found' | 'recording_missing' | 'uploading' | 'uploaded'
  ) => void;
}): Promise<{ callId: string; stopObserver: () => void }> {
  const perms = await requestCallRecordingPermissions();
  const callId = generateUuidV4();
  const initiatedAtMs = Date.now();

  // Persist locally before opening dialer so killed-app recovery can find it later
  const raw = await NativeStorage.getItem(UNLINKED_CALLS_KEY);
  const unlinked = raw ? (JSON.parse(raw) as Array<Record<string, unknown>>) : [];
  unlinked.push({
    callId,
    phone: params.phone,
    startedAtMs: initiatedAtMs,
    endedAtMs: initiatedAtMs,
    durationSec: 0,
  });
  await NativeStorage.setItem(UNLINKED_CALLS_KEY, JSON.stringify(unlinked));

  await initiateLeadCall({
    apiBaseUrl: params.apiBaseUrl,
    authToken: params.authToken,
    callId,
    leadId: params.leadId,
    phone: params.phone,
  });
  params.onStatusChange('initiated');

  const brandKey = detectDeviceBrand();
  const configs = await syncBrandConfigsFromServer(params.apiBaseUrl, params.authToken);
  const brandConfig = configs.find((c) => c.brand === brandKey) || configs[0];

  if (!perms.phoneState || !perms.callLog) {
    return { callId, stopObserver: () => {} };
  }

  const stopObserver = await observeCallCompletion({
    phone: params.phone,
    initiatedAtMs,
    onCallEnded: async (logEntry) => {
      const startedAtMs = logEntry?.startedAtMs || initiatedAtMs;
      const durationSec = logEntry?.durationSec || 0;
      const endedAtMs = startedAtMs + durationSec * 1000;
      const callResult = durationSec > 0 ? 'connected' : 'no_answer';

      const files = await scanBrandFoldersForCall(brandConfig, startedAtMs);
      const match = matchRecordingToCall(
        { phone: params.phone, startedAtMs, endedAtMs, durationSec },
        files
      );

      if (match.matched && match.selectedFile && match.matchedBy) {
        await updateCallOnServer({
          apiBaseUrl: params.apiBaseUrl,
          authToken: params.authToken,
          callId,
          endedAtIso: new Date(endedAtMs).toISOString(),
          durationSec,
          callResult,
          status: 'recording_found',
          matchedBy: match.matchedBy,
          matchNote: match.confidenceNote,
        });
        params.onStatusChange('recording_found');

        const localCopyPath = await copyRecordingToAppStorage(
          match.selectedFile.fullPath,
          callId
        );
        await enqueueRecordingUpload({
          callId,
          localFilePath: localCopyPath,
          fileName: match.selectedFile.name,
          fileSize: match.selectedFile.sizeBytes,
          durationSec: match.selectedFile.durationSec || durationSec,
          mimeType: match.selectedFile.mimeType,
          matchedBy: match.matchedBy,
          matchNote: match.confidenceNote,
        });

        params.onStatusChange('uploading');
        await startBackgroundUploadWorker(params.apiBaseUrl, params.authToken);
      } else {
        await updateCallOnServer({
          apiBaseUrl: params.apiBaseUrl,
          authToken: params.authToken,
          callId,
          endedAtIso: new Date(endedAtMs).toISOString(),
          durationSec,
          callResult,
          status: 'recording_missing',
          matchedBy: null,
          matchNote: match.confidenceNote,
        });
        params.onStatusChange('recording_missing');
      }
    },
  });

  return { callId, stopObserver };
}

export async function attachManualRecordingAndQueue(params: {
  apiBaseUrl: string;
  authToken: string;
  callId: string;
  durationSec: number;
}): Promise<boolean> {
  const picked = await pickRecordingManually(params.callId);
  if (!picked) return false;

  await enqueueRecordingUpload({
    callId: params.callId,
    localFilePath: picked.localPath,
    fileName: picked.fileName,
    fileSize: picked.sizeBytes,
    durationSec: params.durationSec,
    mimeType: picked.mimeType,
    matchedBy: 'manual',
    matchNote: 'Executive picked recording manually via file picker',
  });
  await startBackgroundUploadWorker(params.apiBaseUrl, params.authToken);
  return true;
}

export function registerAppRecoveryListener(
  apiBaseUrl: string,
  authToken: string
): () => void {
  const runRecovery = async () => {
    const configs = await syncBrandConfigsFromServer(apiBaseUrl, authToken);
    const brandConfig = configs.find((c) => c.brand === detectDeviceBrand()) || configs[0];
    await recoverUnlinkedCallsOnStartup({ apiBaseUrl, authToken, brandConfig });
  };

  void runRecovery();
  const sub = AppState.addEventListener('change', (state) => {
    if (state === 'active') void runRecovery();
  });
  return () => sub.remove();
}
