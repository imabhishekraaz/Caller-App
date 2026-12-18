import type {
  AdminMetricsResponse,
  BrandFolderConfig,
  BrandKey,
  CallOutcome,
  CallRecord,
  CallStatus,
  DeviceDiagnosticLog,
  Lead,
  MatchedBy,
  UserProfile,
  UserRole,
} from '../types/callRecording.ts';

export async function apiFetch<T>(
  url: string,
  token: string | null,
  init: RequestInit = {}
): Promise<T> {
  const headers = new Headers(init.headers || {});
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (init.body && !(init.body instanceof Uint8Array) && !(init.body instanceof ArrayBuffer) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, { ...init, headers });
  const text = await res.text();
  let parsed: unknown = {};
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { error: text };
    }
  }
  if (!res.ok) {
    const errMsg =
      typeof parsed === 'object' && parsed !== null && 'error' in parsed
        ? String((parsed as { error: unknown }).error)
        : `Request failed (${res.status})`;
    throw new Error(errMsg);
  }
  return parsed as T;
}

export const leadlineApi = {
  authStatus: (token: string | null) =>
    apiFetch<{ initialized: boolean; envPasscodeConfigured: boolean; currentUser: UserProfile | null }>(
      '/api/auth/status',
      token
    ),

  bootstrapAdmin: (password: string) =>
    apiFetch<{ token: string; user: UserProfile }>('/api/auth/bootstrap', null, {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),

  login: (password: string, email = 'admin@leadline.io', role?: UserRole) =>
    apiFetch<{ token: string; user: UserProfile }>('/api/auth/login', null, {
      method: 'POST',
      body: JSON.stringify({ password, email, role }),
    }),

  switchSession: (adminToken: string, userId: string) =>
    apiFetch<{ token: string; user: UserProfile }>('/api/auth/switch-session', adminToken, {
      method: 'POST',
      body: JSON.stringify({ userId }),
    }),

  getUsers: (token: string) => apiFetch<{ users: UserProfile[] }>('/api/users', token),

  createUser: (
    token: string,
    payload: {
      name: string;
      email: string;
      password: string;
      phoneBrand: BrandKey;
      deviceModel: string;
      androidVersion: number;
    }
  ) =>
    apiFetch<{ user: UserProfile }>('/api/users', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateUser: (
    token: string,
    userId: string,
    payload: {
      name?: string;
      phoneBrand?: BrandKey;
      deviceModel?: string;
      active?: boolean;
      password?: string;
    }
  ) =>
    apiFetch<{ user: UserProfile }>(`/api/users/${encodeURIComponent(userId)}`, token, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  acknowledgeConsent: (token: string) =>
    apiFetch<{ user: UserProfile }>('/api/users/consent', token, { method: 'POST' }),

  getLeads: (token: string) => apiFetch<{ leads: Lead[] }>('/api/leads', token),

  createLead: (
    token: string,
    payload: {
      name: string;
      company: string;
      phone: string;
      stage: Lead['stage'];
      assignedTo: string;
    }
  ) =>
    apiFetch<{ lead: Lead }>('/api/leads', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  saveDeviceLog: (
    token: string,
    payload: {
      permissionsOk: boolean;
      folderReadable: boolean;
      autoRecordActive: boolean;
      batteryExempt: boolean;
      note?: string;
    }
  ) =>
    apiFetch<{ log: DeviceDiagnosticLog }>('/api/device-logs', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getDeviceLogs: (token: string) =>
    apiFetch<{ logs: DeviceDiagnosticLog[] }>('/api/device-logs', token),

  getCalls: (token: string, params?: { userId?: string; status?: string }) => {
    const qs = new URLSearchParams();
    if (params?.userId && params.userId !== 'all') qs.set('userId', params.userId);
    if (params?.status && params.status !== 'all') qs.set('status', params.status);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiFetch<{ calls: CallRecord[] }>(`/api/calls${suffix}`, token);
  },

  createCall: (
    token: string,
    payload: { id: string; lead_id: string; lead_name?: string; phone: string; started_at: string }
  ) =>
    apiFetch<{ call: CallRecord; deduplicated?: boolean }>('/calls', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  patchCall: (
    token: string,
    callId: string,
    payload: {
      ended_at?: string;
      duration_sec?: number;
      call_result?: CallOutcome;
      status?: CallStatus;
      matched_by?: MatchedBy;
      match_confidence_note?: string;
      recording_original_name?: string;
    }
  ) =>
    apiFetch<{ call: CallRecord }>(`/calls/${callId}`, token, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  getRecordingUploadStatus: (token: string, callId: string, uploadId: string) =>
    apiFetch<{ uploadId: string; completed: boolean; receivedChunks: number[] }>(
      `/calls/${callId}/recording/status?uploadId=${encodeURIComponent(uploadId)}`,
      token
    ),

  uploadRecordingChunk: async (
    token: string,
    callId: string,
    chunkBytes: Uint8Array,
    meta: {
      uploadId: string;
      chunkIndex: number;
      totalChunks: number;
      fileName: string;
      fileSize: number;
      durationSec: number;
      mimeType: string;
      matchedBy: Exclude<MatchedBy, null>;
      matchNote: string;
    }
  ) => {
    const res = await fetch(`/calls/${callId}/recording`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/octet-stream',
        'X-Upload-Id': meta.uploadId,
        'X-Chunk-Index': String(meta.chunkIndex),
        'X-Total-Chunks': String(meta.totalChunks),
        'X-File-Name': meta.fileName,
        'X-File-Size': String(meta.fileSize),
        'X-Duration-Sec': String(meta.durationSec),
        'X-Audio-Mime': meta.mimeType,
        'X-Matched-By': meta.matchedBy,
        'X-Match-Note': meta.matchNote,
      },
      body: chunkBytes.buffer.slice(
        chunkBytes.byteOffset,
        chunkBytes.byteOffset + chunkBytes.byteLength
      ) as ArrayBuffer,
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || `Chunk upload failed (${res.status})`);
    }
    return data as { ok: boolean; completed: boolean; call?: CallRecord };
  },

  getAdminMetrics: (token: string) =>
    apiFetch<AdminMetricsResponse>('/api/admin/metrics', token),

  getBrandConfigs: (token: string) =>
    apiFetch<{ brands: BrandFolderConfig[] }>('/api/config/brands', token),

  updateBrandConfig: (
    token: string,
    payload: { brand: BrandKey; paths: string[]; filePatterns: string[]; notes: string }
  ) =>
    apiFetch<{ brand: BrandFolderConfig; brands: BrandFolderConfig[] }>(
      '/api/config/brands',
      token,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    ),
};
