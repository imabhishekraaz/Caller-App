import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FolderOpen,
  Pause,
  Phone,
  PhoneOff,
  Play,
  RefreshCw,
  RotateCcw,
  Trash2,
  UploadCloud,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type {
  BrandFolderConfig,
  DeviceCallLogEntry,
  Lead,
  MatchedBy,
  MatchResult,
  ScannedAudioFile,
  UploadQueueItem,
  UserProfile,
} from '../types/callRecording.ts';
import { leadlineApi } from '../lib/apiClient.ts';
import { formatBytes, formatDuration, synthesizeWavBytes } from '../lib/audioSynth.ts';
import { matchRecordingToCall, normalizePhoneDigits } from '../lib/recordingMatcher.ts';

interface ExecutiveSimulatorViewProps {
  adminToken: string;
  users: UserProfile[];
  leads: Lead[];
  brandConfigs: BrandFolderConfig[];
  onCallSynced: () => void;
  onCaptureDebugSnapshot?: (snapshot: {
    callLogs: DeviceCallLogEntry[];
    folderFiles: ScannedAudioFile[];
    lastMatch: MatchResult | null;
    brandConfig: BrandFolderConfig;
  }) => void;
}

type SimScenario = 'match_time' | 'match_number' | 'missing';
type NetworkMode = 'online' | 'drop_midway' | 'offline';

const CHUNK_SIZE_BYTES = 24 * 1024; // 24 KB chunks so multi-chunk progress & resume are observable

export function ExecutiveSimulatorView({
  adminToken,
  users,
  leads,
  brandConfigs,
  onCallSynced,
  onCaptureDebugSnapshot,
}: ExecutiveSimulatorViewProps) {
  const executives = users.filter((u) => u.role === 'executive');
  const [selectedExecId, setSelectedExecId] = useState<string>(executives[0]?.id || '');
  const [execToken, setExecToken] = useState<string | null>(null);
  const [execUser, setExecUser] = useState<UserProfile | null>(null);

  const [scenario, setScenario] = useState<SimScenario>('match_time');
  const [networkMode, setNetworkMode] = useState<NetworkMode>('online');

  const [activeCall, setActiveCall] = useState<{
    callId: string;
    lead: Lead;
    startedAtMs: number;
    elapsedSec: number;
  } | null>(null);

  const [deviceStatusText, setDeviceStatusText] = useState<string>('Ready to dial leads');
  const [missingCallId, setMissingCallId] = useState<{
    callId: string;
    durationSec: number;
    phone: string;
  } | null>(null);

  // Simulated device state (CallLog + OEM folder + app-private file bytes + offline queue)
  const [callLogs, setCallLogs] = useState<DeviceCallLogEntry[]>([]);
  const [oemFiles, setOemFiles] = useState<ScannedAudioFile[]>([]);
  const [queue, setQueue] = useState<UploadQueueItem[]>([]);
  const localAudioStoreRef = useRef<Map<string, Uint8Array>>(new Map());
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [consentOpen, setConsentOpen] = useState(false);
  const [pendingDialLead, setPendingDialLead] = useState<Lead | null>(null);
  const [pipelineLog, setPipelineLog] = useState<string[]>([]);

  const appendLog = (msg: string) => {
    const time = new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    setPipelineLog((prev) => [`[${time}] ${msg}`, ...prev].slice(0, 20));
  };

  // Acquire scoped Executive Bearer token via server session switch
  useEffect(() => {
    if (!selectedExecId) return;
    let cancelled = false;
    leadlineApi
      .switchSession(adminToken, selectedExecId)
      .then((res) => {
        if (!cancelled) {
          setExecToken(res.token);
          setExecUser(res.user);
        }
      })
      .catch((err) => {
        appendLog(`Session switch error: ${err instanceof Error ? err.message : 'failed'}`);
      });
    return () => {
      cancelled = true;
    };
  }, [adminToken, selectedExecId]);

  // Active call timer
  useEffect(() => {
    if (!activeCall) return;
    const id = setInterval(() => {
      setActiveCall((prev) => (prev ? { ...prev, elapsedSec: prev.elapsedSec + 1 } : null));
    }, 1000);
    return () => clearInterval(id);
  }, [Boolean(activeCall)]);

  const activeBrandConfig =
    brandConfigs.find((b) => b.brand === (execUser?.phoneBrand || 'samsung')) || brandConfigs[0];

  const handleStartCall = async (lead: Lead) => {
    if (!execToken || !execUser) return;
    if (!execUser.consentAcknowledgedAt) {
      setPendingDialLead(lead);
      setConsentOpen(true);
      return;
    }
    await executeInitiateCall(lead);
  };

  const handleAcknowledgeConsent = async () => {
    if (!execToken) return;
    try {
      const res = await leadlineApi.acknowledgeConsent(execToken);
      setExecUser(res.user);
      setConsentOpen(false);
      appendLog(`One-time consent script acknowledged by ${res.user.name}.`);
      if (pendingDialLead) {
        const toDial = pendingDialLead;
        setPendingDialLead(null);
        await executeInitiateCall(toDial);
      }
    } catch (err) {
      appendLog(`Consent error: ${err instanceof Error ? err.message : 'failed'}`);
    }
  };

  const executeInitiateCall = async (lead: Lead) => {
    if (!execToken) return;
    const callId = crypto.randomUUID();
    const startedAtMs = Date.now();
    try {
      await leadlineApi.createCall(execToken, {
        id: callId,
        lead_id: lead.id,
        lead_name: lead.name,
        phone: lead.phone,
        started_at: new Date(startedAtMs).toISOString(),
      });
      setActiveCall({ callId, lead, startedAtMs, elapsedSec: 1 });
      setMissingCallId(null);
      setDeviceStatusText(`Dialing ${lead.name}...`);
      appendLog(`POST /calls created (${callId.slice(0, 8)}...) status="initiated" -> Dialer opened`);
      onCallSynced();
    } catch (err) {
      appendLog(`Failed to initiate call: ${err instanceof Error ? err.message : 'error'}`);
    }
  };

  const buildSimulatedOemFile = (
    lead: Lead,
    startedAtMs: number,
    endedAtMs: number,
    durationSec: number,
    mode: 'match_time' | 'match_number'
  ): { file: ScannedAudioFile; bytes: Uint8Array } => {
    const digits = normalizePhoneDigits(lead.phone);
    const stamp = new Date(endedAtMs).toISOString().replace(/[-:T]/g, '').slice(2, 14);
    const ext = activeBrandConfig?.brand === 'xiaomi' ? 'mp3' : 'wav';
    // Server/browser audio playback works natively with WAV bytes
    const fileName =
      mode === 'match_time'
        ? `Call recording ${lead.name}_${stamp}.wav`
        : `CallRecord_${digits}_${stamp}.wav`;

    const bytes = synthesizeWavBytes(Math.max(4, Math.min(durationSec, 8)), 420 + (durationSec % 90));
    const folder = activeBrandConfig?.paths[0] || '/storage/emulated/0/Recordings/Call';

    // match_number places file 160s after end (outside 2m window, matched by phone suffix!)
    const mtimeMs = mode === 'match_time' ? endedAtMs + 4000 : endedAtMs + 160_000;

    return {
      file: {
        id: `file_${crypto.randomUUID().slice(0, 8)}`,
        name: fileName,
        fullPath: `${folder}/${fileName}`,
        sizeBytes: bytes.byteLength,
        mtimeMs,
        durationSec,
        mimeType: ext === 'mp3' ? 'audio/wav' : 'audio/wav',
      },
      bytes,
    };
  };

  const handleEndCall = async () => {
    if (!activeCall || !execToken) return;
    const { callId, lead, startedAtMs, elapsedSec } = activeCall;
    const simulatedDuration = Math.max(elapsedSec, 18); // Ensure realistic connected call duration
    const endedAtMs = startedAtMs + simulatedDuration * 1000;

    setActiveCall(null);
    setDeviceStatusText('Call ended · Reading CallLog & scanning OEM folder...');

    // 1. Simulate Android CallLog entry
    const logEntry: DeviceCallLogEntry = {
      id: `cl_${Date.now()}`,
      phoneNumber: lead.phone,
      normalizedNumber: normalizePhoneDigits(lead.phone),
      callType: 'OUTGOING',
      startedAtMs,
      durationSec: simulatedDuration,
      simSlot: 1,
    };
    const nextLogs = [logEntry, ...callLogs];
    setCallLogs(nextLogs);
    appendLog(`READ_PHONE_STATE IDLE -> CallLog read: ${simulatedDuration}s connected`);

    // 2. Build simulated OEM folder contents according to scenario
    let nextFiles = [...oemFiles];
    if (scenario !== 'missing') {
      const built = buildSimulatedOemFile(lead, startedAtMs, endedAtMs, simulatedDuration, scenario);
      localAudioStoreRef.current.set(built.file.id, built.bytes);
      nextFiles = [built.file, ...nextFiles];
      setOemFiles(nextFiles);
    }

    // 3. Run shared RecordingMatcher
    const match = matchRecordingToCall(
      { phone: lead.phone, startedAtMs, endedAtMs, durationSec: simulatedDuration },
      nextFiles
    );

    if (onCaptureDebugSnapshot && activeBrandConfig) {
      onCaptureDebugSnapshot({
        callLogs: nextLogs,
        folderFiles: nextFiles,
        lastMatch: match,
        brandConfig: activeBrandConfig,
      });
    }

    if (match.matched && match.selectedFile && match.matchedBy) {
      await leadlineApi.patchCall(execToken, callId, {
        ended_at: new Date(endedAtMs).toISOString(),
        duration_sec: simulatedDuration,
        call_result: 'connected',
        status: 'recording_found',
        matched_by: match.matchedBy,
        match_confidence_note: match.confidenceNote,
        recording_original_name: match.selectedFile.name,
      });
      setDeviceStatusText(`Recording found (${match.matchedBy}) · Queued for upload`);
      appendLog(`PATCH /calls/${callId.slice(0, 8)} status="recording_found" (${match.matchedBy})`);
      onCallSynced();

      // Copy to app-private storage & queue chunked upload
      const sourceBytes = localAudioStoreRef.current.get(match.selectedFile.id) || synthesizeWavBytes(4);
      await enqueueAndRunUpload(callId, match.selectedFile, sourceBytes, match.matchedBy, match.confidenceNote);
    } else {
      await leadlineApi.patchCall(execToken, callId, {
        ended_at: new Date(endedAtMs).toISOString(),
        duration_sec: simulatedDuration,
        call_result: 'connected',
        status: 'recording_missing',
        matched_by: null,
        match_confidence_note: match.confidenceNote,
      });
      setDeviceStatusText('Recording missing · Pick file manually');
      setMissingCallId({ callId, durationSec: simulatedDuration, phone: lead.phone });
      appendLog(`PATCH /calls/${callId.slice(0, 8)} status="recording_missing" -> manual fallback ready`);
      onCallSynced();
    }
  };

  const enqueueAndRunUpload = async (
    callId: string,
    file: ScannedAudioFile,
    bytes: Uint8Array,
    matchedBy: Exclude<MatchedBy, null>,
    matchNote: string
  ) => {
    const uploadId = crypto.randomUUID();
    const totalChunks = Math.max(1, Math.ceil(bytes.byteLength / CHUNK_SIZE_BYTES));
    const localCopyPath = `/data/user/0/com.leadline.crm/files/pending/${callId}_${file.name}`;
    localAudioStoreRef.current.set(uploadId, bytes);

    const item: UploadQueueItem = {
      queueId: crypto.randomUUID(),
      callId,
      uploadId,
      fileName: file.name,
      fileSize: bytes.byteLength,
      durationSec: file.durationSec,
      mimeType: file.mimeType,
      matchedBy,
      matchNote,
      localCopyPath,
      localCopyDeleted: false,
      status: 'pending',
      chunkSizeBytes: CHUNK_SIZE_BYTES,
      totalChunks,
      uploadedChunks: 0,
      attempts: 0,
      lastError: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    setQueue((prev) => [item, ...prev]);
    appendLog(`Copied to app storage (${localCopyPath}) · ${totalChunks} chunks queued`);

    if (networkMode !== 'offline') {
      await runUploadItem(item, networkMode === 'drop_midway');
    } else {
      appendLog(`Offline mode: upload ${uploadId.slice(0, 8)} held in UUID queue`);
    }
  };

  const runUploadItem = async (target: UploadQueueItem, simulateDropHalfway = false) => {
    if (!execToken) return;
    const bytes = localAudioStoreRef.current.get(target.uploadId);
    if (!bytes) {
      appendLog(`Local copy missing in simulator memory for ${target.fileName}`);
      return;
    }

    const updateQueueItem = (patch: Partial<UploadQueueItem>) => {
      setQueue((prev) =>
        prev.map((q) => (q.queueId === target.queueId ? { ...q, ...patch, updatedAt: new Date().toISOString() } : q))
      );
    };

    updateQueueItem({ status: 'uploading', lastError: null });

    try {
      // Query server for already-uploaded chunks so resume skips completed chunks
      const serverStatus = await leadlineApi.getRecordingUploadStatus(
        execToken,
        target.callId,
        target.uploadId
      );
      const received = new Set(serverStatus.receivedChunks || []);
      if (received.size > 0) {
        appendLog(`Resuming ${target.fileName}: server already has ${received.size}/${target.totalChunks} chunks`);
      }

      const stopAt = simulateDropHalfway ? Math.max(1, Math.floor(target.totalChunks / 2)) : target.totalChunks;

      for (let i = 0; i < target.totalChunks; i++) {
        if (received.has(i)) {
          updateQueueItem({ uploadedChunks: i + 1 });
          continue;
        }
        if (i >= stopAt) {
          throw new Error(`Simulated cellular drop after chunk ${i}/${target.totalChunks}`);
        }

        const start = i * target.chunkSizeBytes;
        const end = Math.min(bytes.byteLength, start + target.chunkSizeBytes);
        const chunk = bytes.subarray(start, end);

        await leadlineApi.uploadRecordingChunk(execToken, target.callId, chunk, {
          uploadId: target.uploadId,
          chunkIndex: i,
          totalChunks: target.totalChunks,
          fileName: target.fileName,
          fileSize: target.fileSize,
          durationSec: target.durationSec,
          mimeType: target.mimeType,
          matchedBy: target.matchedBy,
          matchNote: target.matchNote,
        });

        updateQueueItem({ uploadedChunks: i + 1 });
        await new Promise((r) => setTimeout(r, 140));
      }

      // Server confirmed 200 OK -> ONLY NOW delete the local copy
      localAudioStoreRef.current.delete(target.uploadId);
      updateQueueItem({ status: 'uploaded', localCopyDeleted: true, lastError: null });
      setDeviceStatusText('Recording uploaded · Local copy cleaned');
      appendLog(`Server confirmed upload -> deleted local copy ${target.localCopyPath}`);
      onCallSynced();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Upload interrupted';
      updateQueueItem({
        status: 'failed',
        attempts: target.attempts + 1,
        lastError: msg,
      });
      await leadlineApi.patchCall(execToken, target.callId, { status: 'failed' }).catch(() => {});
      appendLog(`Upload interrupted: ${msg} (tap Resume to continue from last chunk)`);
      onCallSynced();
    }
  };

  const handleManualFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !missingCallId || !execToken) return;
    const arrayBuf = await file.arrayBuffer();
    const bytes = new Uint8Array(arrayBuf);
    const scanned: ScannedAudioFile = {
      id: `manual_${Date.now()}`,
      name: file.name,
      fullPath: `/document-picker/${file.name}`,
      sizeBytes: bytes.byteLength,
      mtimeMs: Date.now(),
      durationSec: missingCallId.durationSec,
      mimeType: file.type || 'audio/wav',
    };
    const targetCall = missingCallId;
    setMissingCallId(null);
    await enqueueAndRunUpload(
      targetCall.callId,
      scanned,
      bytes,
      'manual',
      'Executive selected recording manually from file picker'
    );
    e.target.value = '';
  };

  const handleGenerateManualSample = async () => {
    if (!missingCallId) return;
    const bytes = synthesizeWavBytes(5, 520);
    const scanned: ScannedAudioFile = {
      id: `manual_sample_${Date.now()}`,
      name: `Manual_${normalizePhoneDigits(missingCallId.phone)}.wav`,
      fullPath: `/storage/emulated/0/Download/Manual_${normalizePhoneDigits(missingCallId.phone)}.wav`,
      sizeBytes: bytes.byteLength,
      mtimeMs: Date.now(),
      durationSec: missingCallId.durationSec,
      mimeType: 'audio/wav',
    };
    const targetCall = missingCallId;
    setMissingCallId(null);
    await enqueueAndRunUpload(
      targetCall.callId,
      scanned,
      bytes,
      'manual',
      'Executive selected recording manually from file picker'
    );
  };

  const handleSimulateKilledAppRecovery = async () => {
    if (!execToken || leads.length === 0) return;
    const lead = leads[0];
    const callId = crypto.randomUUID();
    const startedAtMs = Date.now() - 180_000;
    const durationSec = 74;
    const endedAtMs = startedAtMs + durationSec * 1000;

    await leadlineApi.createCall(execToken, {
      id: callId,
      lead_id: lead.id,
      lead_name: lead.name,
      phone: lead.phone,
      started_at: new Date(startedAtMs).toISOString(),
    });
    appendLog(`Simulated OS process kill during call (${callId.slice(0, 8)}...)`);

    // On next startup: scan unlinked calls + OEM folder
    const built = buildSimulatedOemFile(lead, startedAtMs, endedAtMs, durationSec, 'match_time');
    localAudioStoreRef.current.set(built.file.id, built.bytes);
    const nextFiles = [built.file, ...oemFiles];
    setOemFiles(nextFiles);

    const match = matchRecordingToCall(
      { phone: lead.phone, startedAtMs, endedAtMs, durationSec },
      nextFiles
    );
    if (match.matched && match.selectedFile && match.matchedBy) {
      await leadlineApi.patchCall(execToken, callId, {
        ended_at: new Date(endedAtMs).toISOString(),
        duration_sec: durationSec,
        call_result: 'connected',
        status: 'recording_found',
        matched_by: match.matchedBy,
        match_confidence_note: `Startup recovery: ${match.confidenceNote}`,
        recording_original_name: match.selectedFile.name,
      });
      await enqueueAndRunUpload(
        callId,
        match.selectedFile,
        built.bytes,
        match.matchedBy,
        `Startup recovery: ${match.confidenceNote}`
      );
    }
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-8 items-start">
      {/* Left: Android Handset Simulator */}
      <div className="xl:col-span-5 space-y-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Executive Handset
              </label>
              <select
                value={selectedExecId}
                onChange={(e) => setSelectedExecId(e.target.value)}
                className="w-full text-sm border border-slate-200 rounded-md px-2.5 py-1.5 bg-white text-slate-900"
              >
                {executives.map((ex) => (
                  <option key={ex.id} value={ex.id}>
                    {ex.name} ({ex.deviceModel})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Dialer Recording Scenario
              </label>
              <select
                value={scenario}
                onChange={(e) => setScenario(e.target.value as SimScenario)}
                className="w-full text-sm border border-slate-200 rounded-md px-2.5 py-1.5 bg-white text-slate-900"
              >
                <option value="match_time">Auto-Record On (Time Match)</option>
                <option value="match_number">Delayed Save (Number Match)</option>
                <option value="missing">Auto-Record Off (Missing)</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-slate-100">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
              <button
                onClick={() => setNetworkMode('online')}
                className={`px-2.5 py-1 text-xs font-medium rounded-sm inline-flex items-center gap-1 ${
                  networkMode === 'online' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                <Wifi className="w-3 h-3" />
                Online
              </button>
              <button
                onClick={() => setNetworkMode('drop_midway')}
                className={`px-2.5 py-1 text-xs font-medium rounded-sm ${
                  networkMode === 'drop_midway' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Drop at 50%
              </button>
              <button
                onClick={() => setNetworkMode('offline')}
                className={`px-2.5 py-1 text-xs font-medium rounded-sm inline-flex items-center gap-1 ${
                  networkMode === 'offline' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                <WifiOff className="w-3 h-3" />
                Offline
              </button>
            </div>

            <button
              onClick={() => void handleSimulateKilledAppRecovery()}
              className="px-2.5 py-1.5 text-xs font-medium border border-slate-200 rounded-md text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Test App-Kill Recovery
            </button>
          </div>
        </div>

        {/* Android Device Shell */}
        <div className="bg-slate-900 rounded-[28px] p-3 border border-slate-800 max-w-[380px] mx-auto">
          <div className="bg-white rounded-[20px] overflow-hidden min-h-[520px] flex flex-col">
            {/* Android Status Bar */}
            <div className="px-4 py-2 bg-slate-900 text-white text-[11px] font-mono flex items-center justify-between">
              <span>{execUser?.deviceModel || 'Android 14'}</span>
              <span>{networkMode === 'offline' ? 'No Signal' : '5G · HTTPS'}</span>
            </div>

            {/* App Header inside Handset */}
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <div>
                <div className="text-sm font-semibold text-slate-900">LeadLine Executive</div>
                <div className="text-[11px] text-slate-500">
                  {activeBrandConfig?.label || 'OEM Recorder'}
                </div>
              </div>
              <button
                onClick={() => setConsentOpen(true)}
                className="text-[11px] font-medium text-slate-600 underline"
              >
                Consent Script
              </button>
            </div>

            {/* Status Strip */}
            <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 text-xs text-slate-700">
              {deviceStatusText}
            </div>

            {/* Main Phone Screen */}
            <div className="flex-1 p-4 space-y-3 overflow-y-auto">
              {activeCall ? (
                <div className="py-10 text-center space-y-5">
                  <div>
                    <div className="text-xs font-medium text-emerald-700">
                      Native Dialer Active · Auto-Recording
                    </div>
                    <div className="mt-2 text-xl font-semibold text-slate-900">
                      {activeCall.lead.name}
                    </div>
                    <div className="text-sm font-mono text-slate-500">{activeCall.lead.phone}</div>
                  </div>
                  <div className="text-3xl font-mono tabular-nums font-semibold text-slate-900">
                    {formatDuration(activeCall.elapsedSec)}
                  </div>
                  <div className="bg-slate-100 rounded-md p-3 text-xs text-slate-700">
                    Reminder: "This call may be recorded for quality purposes."
                  </div>
                  <button
                    onClick={() => void handleEndCall()}
                    className="w-full py-3 bg-red-600 hover:bg-red-700 text-white rounded-lg font-medium text-sm inline-flex items-center justify-center gap-2"
                  >
                    <PhoneOff className="w-4 h-4" />
                    End Call & Scan Recording
                  </button>
                </div>
              ) : (
                <>
                  {missingCallId && (
                    <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg space-y-2.5">
                      <div className="flex items-start gap-2 text-xs text-amber-900">
                        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                        <div>
                          <div className="font-semibold">Recording missing for {missingCallId.phone}</div>
                          <div className="text-amber-800 mt-0.5">
                            No file found within +2m tolerance. Pick the file manually to upload.
                          </div>
                        </div>
                      </div>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="audio/*"
                        onChange={(e) => void handleManualFilePicked(e)}
                        className="hidden"
                      />
                      <div className="flex gap-2">
                        <button
                          onClick={() => fileInputRef.current?.click()}
                          className="flex-1 py-1.5 px-2 bg-white border border-amber-300 rounded-md text-xs font-medium text-slate-900 inline-flex items-center justify-center gap-1"
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                          Pick File
                        </button>
                        <button
                          onClick={() => void handleGenerateManualSample()}
                          className="flex-1 py-1.5 px-2 bg-slate-900 text-white rounded-md text-xs font-medium"
                        >
                          Attach Sample WAV
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="text-xs font-medium text-slate-500">Assigned CRM Leads</div>
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                    {leads.map((lead) => (
                      <div
                        key={lead.id}
                        className="p-3 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-slate-900 truncate">
                            {lead.name}
                          </div>
                          <div className="text-xs text-slate-500 truncate">
                            {lead.company} · <span className="font-mono">{lead.phone}</span>
                          </div>
                        </div>
                        <button
                          onClick={() => void handleStartCall(lead)}
                          className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium rounded-md inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                        >
                          <Phone className="w-3.5 h-3.5" />
                          Call
                        </button>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Right: Offline-First Resumable Upload Queue + Live Event Log */}
      <div className="xl:col-span-7 space-y-6">
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Offline-First Chunked Upload Queue
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                UUID idempotency · App-private local copy deleted only after server confirmation
              </p>
            </div>
            <button
              onClick={() => {
                queue
                  .filter((q) => q.status === 'pending' || q.status === 'failed')
                  .forEach((q) => void runUploadItem(q, false));
              }}
              disabled={networkMode === 'offline' || queue.every((q) => q.status === 'uploaded')}
              className="px-3 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 disabled:opacity-40 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <UploadCloud className="w-3.5 h-3.5" />
              Flush Pending Queue
            </button>
          </div>

          {queue.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              Place a call on the Android handset to watch the CallLog, folder scan, and chunked upload queue run live against the Express server.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {queue.map((item) => {
                const pct = Math.round((item.uploadedChunks / item.totalChunks) * 100);
                return (
                  <div key={item.queueId} className="p-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-4">
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-slate-900 truncate">
                          {item.fileName}
                        </div>
                        <div className="text-xs font-mono tabular-nums text-slate-500 mt-0.5">
                          UUID: {item.uploadId.slice(0, 13)}... · {formatBytes(item.fileSize)} · matched by {item.matchedBy}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {item.status === 'uploaded' && (
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Uploaded
                          </span>
                        )}
                        {item.status === 'uploading' && (
                          <span className="text-xs font-medium text-slate-700">
                            Uploading {pct}%
                          </span>
                        )}
                        {item.status === 'pending' && (
                          <button
                            onClick={() => void runUploadItem(item, false)}
                            disabled={networkMode === 'offline'}
                            className="px-2.5 py-1 text-xs font-medium border border-slate-200 rounded-md text-slate-800 hover:bg-slate-50 disabled:opacity-40 inline-flex items-center gap-1"
                          >
                            <Play className="w-3 h-3" />
                            Upload Now
                          </button>
                        )}
                        {item.status === 'failed' && (
                          <button
                            onClick={() => void runUploadItem(item, false)}
                            disabled={networkMode === 'offline'}
                            className="px-2.5 py-1 text-xs font-medium bg-amber-600 text-white rounded-md hover:bg-amber-700 disabled:opacity-40 inline-flex items-center gap-1"
                          >
                            <RefreshCw className="w-3 h-3" />
                            Resume ({item.uploadedChunks}/{item.totalChunks})
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Progress bar */}
                    <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className={`h-full transition-all ${
                          item.status === 'uploaded'
                            ? 'bg-emerald-600'
                            : item.status === 'failed'
                            ? 'bg-amber-500'
                            : 'bg-slate-900'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 font-mono">
                      <span>
                        Chunks: {item.uploadedChunks}/{item.totalChunks} ({formatBytes(item.chunkSizeBytes)}/chunk)
                      </span>
                      <span className="inline-flex items-center gap-1">
                        {item.localCopyDeleted ? (
                          <>
                            <Trash2 className="w-3 h-3 text-emerald-700" />
                            Local copy deleted after server 200 OK
                          </>
                        ) : (
                          <>
                            <Pause className="w-3 h-3 text-slate-500" />
                            Local copy retained until confirmed
                          </>
                        )}
                      </span>
                    </div>

                    {item.lastError && (
                      <div className="text-xs text-red-700 bg-red-50 px-2.5 py-1.5 rounded-sm">
                        {item.lastError}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Pipeline Execution Trace */}
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">Device Pipeline Execution Trace</h3>
            <button
              onClick={() => setPipelineLog([])}
              className="text-xs text-slate-500 hover:text-slate-900"
            >
              Clear
            </button>
          </div>
          <div className="p-4 bg-slate-950 text-slate-200 font-mono text-xs space-y-1.5 min-h-[160px] max-h-60 overflow-y-auto">
            {pipelineLog.length === 0 ? (
              <div className="text-slate-500">Waiting for call initiation...</div>
            ) : (
              pipelineLog.map((line, i) => <div key={i}>{line}</div>)
            )}
          </div>
        </div>
      </div>

      {/* One-Time Consent Script Modal */}
      {consentOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-6 space-y-4">
            <h3 className="text-lg font-semibold text-slate-900">
              One-Time Call Recording Disclosure
            </h3>
            <p className="text-sm text-slate-600">
              Read this disclosure to clients when placing recorded sales calls from LeadLine:
            </p>
            <div className="p-3.5 bg-slate-100 rounded-md text-sm font-medium text-slate-900">
              "This call may be recorded for quality purposes."
            </div>
            <p className="text-xs text-slate-500">
              Only calls initiated inside LeadLine are matched and uploaded. Personal calls are never accessed.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => {
                  setConsentOpen(false);
                  setPendingDialLead(null);
                }}
                className="px-4 py-2 text-xs font-medium border border-slate-200 rounded-md text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                onClick={() => void handleAcknowledgeConsent()}
                className="px-4 py-2 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800"
              >
                Acknowledge & Continue
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
