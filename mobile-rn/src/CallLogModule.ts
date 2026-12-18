import {
  DeviceEventEmitter,
  NativeModules,
  PermissionsAndroid,
  Platform,
} from 'react-native';

export interface DeviceCallLogEntry {
  id: string;
  phoneNumber: string;
  normalizedNumber: string;
  callType: 'OUTGOING' | 'INCOMING' | 'MISSED';
  startedAtMs: number;
  durationSec: number;
  simSlot: number;
}

export interface InitiatedCallPayload {
  id: string; // Client-generated UUID for offline idempotency
  lead_id: string;
  phone: string;
  started_at: string;
}

const { LeadLineCallRecording } = NativeModules;

export function assertHttpsUrl(baseUrl: string): void {
  if (!baseUrl.startsWith('https://')) {
    throw new Error('LeadLine enforces HTTPS-only API transport.');
  }
}

export function normalizePhoneDigits(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

/**
 * Requests Android-version-aware permissions required for call logging,
 * phone state end-detection, and reading OEM recording folders.
 */
export async function requestCallRecordingPermissions(): Promise<{
  callLog: boolean;
  phoneState: boolean;
  callPhone: boolean;
  audioStorage: boolean;
}> {
  if (Platform.OS !== 'android') {
    throw new Error('LeadLine Call Recording supports Android only.');
  }

  const sdkInt = Number(Platform.Version);
  const storagePermission =
    sdkInt >= 33
      ? PermissionsAndroid.PERMISSIONS.READ_MEDIA_AUDIO
      : PermissionsAndroid.PERMISSIONS.READ_EXTERNAL_STORAGE;

  const granted = await PermissionsAndroid.requestMultiple([
    PermissionsAndroid.PERMISSIONS.READ_CALL_LOG,
    PermissionsAndroid.PERMISSIONS.READ_PHONE_STATE,
    PermissionsAndroid.PERMISSIONS.CALL_PHONE,
    storagePermission,
  ]);

  return {
    callLog:
      granted[PermissionsAndroid.PERMISSIONS.READ_CALL_LOG] ===
      PermissionsAndroid.RESULTS.GRANTED,
    phoneState:
      granted[PermissionsAndroid.PERMISSIONS.READ_PHONE_STATE] ===
      PermissionsAndroid.RESULTS.GRANTED,
    callPhone:
      granted[PermissionsAndroid.PERMISSIONS.CALL_PHONE] ===
      PermissionsAndroid.RESULTS.GRANTED,
    audioStorage:
      granted[storagePermission] === PermissionsAndroid.RESULTS.GRANTED,
  };
}

/**
 * Step 1 of flow:
 * Creates the server call record (status: "initiated") before launching
 * the native dialer. Only calls initiated via this method are tracked.
 */
export async function initiateLeadCall(params: {
  apiBaseUrl: string;
  authToken: string;
  callId: string;
  leadId: string;
  phone: string;
}): Promise<void> {
  assertHttpsUrl(params.apiBaseUrl);

  const response = await fetch(`${params.apiBaseUrl}/calls`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.authToken}`,
    },
    body: JSON.stringify({
      id: params.callId,
      lead_id: params.leadId,
      phone: params.phone,
      started_at: new Date().toISOString(),
      status: 'initiated',
    }),
  });

  if (!response.ok) {
    throw new Error(`POST /calls failed (${response.status})`);
  }

  await LeadLineCallRecording.openDialer(params.phone);
}

/**
 * Subscribes to READ_PHONE_STATE OFFHOOK -> IDLE transitions and falls back
 * to polling CallLog if the OEM killed the background listener.
 */
export async function observeCallCompletion(params: {
  phone: string;
  initiatedAtMs: number;
  onCallEnded: (entry: DeviceCallLogEntry | null) => void;
}): Promise<() => void> {
  await LeadLineCallRecording.startPhoneStateObserver();

  let resolved = false;
  let pollTimer: ReturnType<typeof setInterval> | null = null;

  const resolveFromCallLog = async () => {
    if (resolved) return;
    // Allow 1500ms for Android CallLog provider to commit the finished row
    await new Promise((r) => setTimeout(r, 1500));
    const entries = await queryRecentOutgoingCalls(params.initiatedAtMs - 15_000);
    const match = findMatchingCallLogEntry(
      { phone: params.phone, startedAtMs: params.initiatedAtMs },
      entries
    );
    if (match) {
      resolved = true;
      if (pollTimer) clearInterval(pollTimer);
      sub.remove();
      params.onCallEnded(match);
    }
  };

  const sub = DeviceEventEmitter.addListener('LeadLineCallEnded', () => {
    void resolveFromCallLog();
  });

  // Fallback CallLog poller every 5s in case TelephonyCallback was throttled
  pollTimer = setInterval(() => {
    void resolveFromCallLog();
  }, 5000);

  return () => {
    resolved = true;
    sub.remove();
    if (pollTimer) clearInterval(pollTimer);
  };
}

export async function queryRecentOutgoingCalls(
  sinceMs: number
): Promise<DeviceCallLogEntry[]> {
  const raw: Array<Omit<DeviceCallLogEntry, 'normalizedNumber'>> =
    await LeadLineCallRecording.getRecentCallLogs(sinceMs, 25);

  return raw.map((item) => ({
    ...item,
    normalizedNumber: normalizePhoneDigits(item.phoneNumber),
  }));
}

export function findMatchingCallLogEntry(
  call: { phone: string; startedAtMs: number },
  entries: DeviceCallLogEntry[]
): DeviceCallLogEntry | null {
  const target = normalizePhoneDigits(call.phone);
  const candidates = entries
    .filter((entry) => {
      if (entry.callType !== 'OUTGOING') return false;
      const deltaMs = entry.startedAtMs - call.startedAtMs;
      const numberOk =
        entry.normalizedNumber === target ||
        entry.normalizedNumber.endsWith(target.slice(-8));
      return numberOk && deltaMs >= -15_000 && deltaMs <= 90_000;
    })
    .sort(
      (a, b) =>
        Math.abs(a.startedAtMs - call.startedAtMs) -
        Math.abs(b.startedAtMs - call.startedAtMs)
    );

  return candidates[0] || null;
}

export async function updateCallOnServer(params: {
  apiBaseUrl: string;
  authToken: string;
  callId: string;
  endedAtIso: string;
  durationSec: number;
  callResult: 'connected' | 'no_answer' | 'busy' | 'declined' | 'unknown';
  status: 'ended' | 'recording_found' | 'recording_missing' | 'failed';
  matchedBy?: 'time' | 'number' | 'manual' | null;
  matchNote?: string;
}): Promise<void> {
  assertHttpsUrl(params.apiBaseUrl);

  const response = await fetch(`${params.apiBaseUrl}/calls/${params.callId}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.authToken}`,
    },
    body: JSON.stringify({
      ended_at: params.endedAtIso,
      duration_sec: params.durationSec,
      call_result: params.callResult,
      status: params.status,
      matched_by: params.matchedBy ?? null,
      match_confidence_note: params.matchNote ?? '',
    }),
  });

  if (!response.ok) {
    throw new Error(`PATCH /calls/${params.callId} failed (${response.status})`);
  }
}
