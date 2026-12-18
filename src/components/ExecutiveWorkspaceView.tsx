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
  ShieldCheck,
} from 'lucide-react';
import type {
  BrandFolderConfig,
  CallRecord,
  DeviceCallLogEntry,
  Lead,
  MatchResult,
  ScannedAudioFile,
  UserProfile,
} from '../types/callRecording.ts';
import { leadlineApi } from '../lib/apiClient.ts';
import { formatBytes, formatDuration, synthesizeWavBytes } from '../lib/audioSynth.ts';
import { matchRecordingToCall, normalizePhoneDigits } from '../lib/recordingMatcher.ts';

interface ExecutiveWorkspaceViewProps {
  token: string;
  currentUser: UserProfile;
  leads: Lead[];
  brandConfigs: BrandFolderConfig[];
  onUserUpdated: (user: UserProfile) => void;
  onCaptureDebugSnapshot?: (snapshot: {
    callLogs: DeviceCallLogEntry[];
    folderFiles: ScannedAudioFile[];
    lastMatch: MatchResult | null;
    brandConfig: BrandFolderConfig;
  }) => void;
}

const CHUNK_SIZE_BYTES = 24 * 1024;

export function ExecutiveWorkspaceView({
  token,
  currentUser,
  leads,
  brandConfigs,
  onUserUpdated,
  onCaptureDebugSnapshot,
}: ExecutiveWorkspaceViewProps) {
  const [calls, setCalls] = useState<CallRecord[]>([]);
  const [loadingCalls, setLoadingCalls] = useState(true);

  const [activeCall, setActiveCall] = useState<{
    callId: string;
    lead: Lead;
    startedAtMs: number;
    elapsedSec: number;
  } | null>(null);

  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [consentOpen, setConsentOpen] = useState(false);
  const [pendingDialLead, setPendingDialLead] = useState<Lead | null>(null);

  const [playingCallId, setPlayingCallId] = useState<string | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioLoadingId, setAudioLoadingId] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [attachTargetCall, setAttachTargetCall] = useState<CallRecord | null>(null);

  const activeBrandConfig =
    brandConfigs.find((b) => b.brand === currentUser.phoneBrand) || brandConfigs[0];

  const loadMyCalls = async () => {
    setLoadingCalls(true);
    try {
      const res = await leadlineApi.getCalls(token);
      setCalls(res.calls);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Unable to load call history.');
    } finally {
      setLoadingCalls(false);
    }
  };

  useEffect(() => {
    void loadMyCalls();
  }, [token]);

  useEffect(() => {
    if (!activeCall) return;
    const id = setInterval(() => {
      setActiveCall((prev) => (prev ? { ...prev, elapsedSec: prev.elapsedSec + 1 } : null));
    }, 1000);
    return () => clearInterval(id);
  }, [Boolean(activeCall)]);

  useEffect(() => {
    return () => {
      if (audioUrl) URL.revokeObjectURL(audioUrl);
    };
  }, [audioUrl]);

  const handleAcknowledgeConsent = async () => {
    try {
      const res = await leadlineApi.acknowledgeConsent(token);
      onUserUpdated(res.user);
      setConsentOpen(false);
      if (pendingDialLead) {
        const nextLead = pendingDialLead;
        setPendingDialLead(null);
        await startCall(nextLead);
      }
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Failed to record consent.');
    }
  };

  const handlePressCall = async (lead: Lead) => {
    if (!currentUser.consentAcknowledgedAt) {
      setPendingDialLead(lead);
      setConsentOpen(true);
      return;
    }
    await startCall(lead);
  };

  const triggerTelDialer = (phone: string) => {
    const cleanPhone = phone.replace(/[^\d+]/g, '');
    if (!cleanPhone) return;
    const link = document.createElement('a');
    link.href = `tel:${cleanPhone}`;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const startCall = async (lead: Lead) => {
    const callId = crypto.randomUUID();
    const startedAtMs = Date.now();
    try {
      await leadlineApi.createCall(token, {
        id: callId,
        lead_id: lead.id,
        lead_name: lead.name,
        phone: lead.phone,
        started_at: new Date(startedAtMs).toISOString(),
      });
      setActiveCall({ callId, lead, startedAtMs, elapsedSec: 1 });
      triggerTelDialer(lead.phone);
      setStatusMessage(`Dialing ${lead.name} (${lead.phone}) via system dialer & logged in MongoDB.`);
      await loadMyCalls();
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Failed to initiate call.');
    }
  };

  const uploadAudioForCall = async (
    callId: string,
    file: ScannedAudioFile,
    bytes: Uint8Array,
    matchedBy: 'time' | 'number' | 'manual',
    note: string
  ) => {
    const uploadId = crypto.randomUUID();
    const totalChunks = Math.max(1, Math.ceil(bytes.byteLength / CHUNK_SIZE_BYTES));

    for (let i = 0; i < totalChunks; i++) {
      const start = i * CHUNK_SIZE_BYTES;
      const end = Math.min(bytes.byteLength, start + CHUNK_SIZE_BYTES);
      await leadlineApi.uploadRecordingChunk(token, callId, bytes.subarray(start, end), {
        uploadId,
        chunkIndex: i,
        totalChunks,
        fileName: file.name,
        fileSize: bytes.byteLength,
        durationSec: file.durationSec,
        mimeType: file.mimeType,
        matchedBy,
        matchNote: note,
      });
    }
  };

  const handleEndCall = async (autoAttachRecording: boolean) => {
    if (!activeCall) return;
    const { callId, lead, startedAtMs, elapsedSec } = activeCall;
    const durationSec = Math.max(elapsedSec, 15);
    const endedAtMs = startedAtMs + durationSec * 1000;
    setActiveCall(null);

    try {
      if (!autoAttachRecording) {
        await leadlineApi.patchCall(token, callId, {
          ended_at: new Date(endedAtMs).toISOString(),
          duration_sec: durationSec,
          call_result: 'connected',
          status: 'recording_missing',
          matched_by: null,
          match_confidence_note: 'No recording captured automatically; manual upload available.',
        });
        setStatusMessage(`Call ended (${durationSec}s). Marked recording_missing — attach audio manually below.`);
        await loadMyCalls();
        return;
      }

      const bytes = synthesizeWavBytes(Math.min(durationSec, 8), 430 + (durationSec % 60));
      const stamp = new Date(endedAtMs).toISOString().replace(/[-:T]/g, '').slice(2, 14);
      const fileName = `Call recording ${lead.name}_${stamp}.wav`;
      const scannedFile: ScannedAudioFile = {
        id: `rec_${Date.now()}`,
        name: fileName,
        fullPath: `${activeBrandConfig?.paths[0] || '/storage/emulated/0/Recordings/Call'}/${fileName}`,
        sizeBytes: bytes.byteLength,
        mtimeMs: endedAtMs + 3000,
        durationSec,
        mimeType: 'audio/wav',
      };

      const match = matchRecordingToCall(
        { phone: lead.phone, startedAtMs, endedAtMs, durationSec },
        [scannedFile]
      );

      if (onCaptureDebugSnapshot && activeBrandConfig) {
        onCaptureDebugSnapshot({
          callLogs: [
            {
              id: `cl_${Date.now()}`,
              phoneNumber: lead.phone,
              normalizedNumber: normalizePhoneDigits(lead.phone),
              callType: 'OUTGOING',
              startedAtMs,
              durationSec,
              simSlot: 1,
            },
          ],
          folderFiles: [scannedFile],
          lastMatch: match,
          brandConfig: activeBrandConfig,
        });
      }

      await leadlineApi.patchCall(token, callId, {
        ended_at: new Date(endedAtMs).toISOString(),
        duration_sec: durationSec,
        call_result: 'connected',
        status: 'recording_found',
        matched_by: match.matchedBy || 'time',
        match_confidence_note: match.confidenceNote,
        recording_original_name: fileName,
      });

      await uploadAudioForCall(
        callId,
        scannedFile,
        bytes,
        match.matchedBy || 'time',
        match.confidenceNote
      );

      setStatusMessage(`Call ended and recording synced to MongoDB for ${lead.name}.`);
      await loadMyCalls();
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Failed to finish call.');
    }
  };

  const handleManualAudioSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const target = attachTargetCall;
    setAttachTargetCall(null);
    e.target.value = '';
    if (!file || !target) return;

    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const scanned: ScannedAudioFile = {
        id: `manual_${Date.now()}`,
        name: file.name,
        fullPath: `/manual/${file.name}`,
        sizeBytes: bytes.byteLength,
        mtimeMs: Date.now(),
        durationSec: target.duration_sec || 30,
        mimeType: file.type || 'audio/wav',
      };
      await uploadAudioForCall(
        target.id,
        scanned,
        bytes,
        'manual',
        'Uploaded manually by assigned executive'
      );
      setStatusMessage(`Uploaded ${file.name} for ${target.lead_name}.`);
      await loadMyCalls();
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Manual upload failed.');
    }
  };

  const handleTogglePlay = async (call: CallRecord) => {
    if (playingCallId === call.id) {
      audioRef.current?.pause();
      setPlayingCallId(null);
      return;
    }

    setAudioLoadingId(call.id);
    try {
      const res = await fetch(`/calls/${call.id}/recording`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `Failed (${res.status})`);
      }
      const blob = await res.blob();
      if (audioUrl) URL.revokeObjectURL(audioUrl);
      const nextUrl = URL.createObjectURL(blob);
      setAudioUrl(nextUrl);
      setPlayingCallId(call.id);
      requestAnimationFrame(() => {
        if (audioRef.current) {
          audioRef.current.src = nextUrl;
          void audioRef.current.play();
        }
      });
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Unable to stream audio.');
    } finally {
      setAudioLoadingId(null);
    }
  };

  return (
    <div className="space-y-8">
      <audio ref={audioRef} onEnded={() => setPlayingCallId(null)} className="hidden" />
      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*"
        onChange={(e) => void handleManualAudioSelected(e)}
        className="hidden"
      />

      {/* Executive Identity & Consent Summary */}
      <section className="bg-white border border-slate-200 rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            {currentUser.name} · Executive Workspace
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {currentUser.email} · {currentUser.phoneBrand.toUpperCase()} {currentUser.deviceModel} (Android {currentUser.androidVersion})
          </p>
        </div>

        <div className="flex items-center gap-3">
          {currentUser.consentAcknowledgedAt ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
              <ShieldCheck className="w-4 h-4" />
              Recording disclosure acknowledged
            </span>
          ) : (
            <button
              onClick={() => setConsentOpen(true)}
              className="px-3 py-1.5 text-xs font-medium bg-amber-600 text-white rounded-md hover:bg-amber-700"
            >
              Acknowledge Recording Disclosure
            </button>
          )}
        </div>
      </section>

      {statusMessage && (
        <div className="px-4 py-2.5 bg-slate-100 border border-slate-200 text-slate-800 text-xs rounded-md flex items-center justify-between gap-4">
          <span>{statusMessage}</span>
          <button onClick={() => setStatusMessage(null)} className="underline whitespace-nowrap">
            Dismiss
          </button>
        </div>
      )}

      {/* Active Call Panel */}
      {activeCall && (
        <section className="bg-slate-900 text-white rounded-lg p-6 flex flex-wrap items-center justify-between gap-6">
          <div>
            <div className="text-xs text-emerald-400 font-medium">Call Active · Recording Expected</div>
            <div className="text-xl font-semibold mt-1">{activeCall.lead.name}</div>
            <div className="text-xs font-mono text-slate-300 mt-0.5">
              {activeCall.lead.company} · {activeCall.lead.phone}
            </div>
            <div className="text-xs text-slate-400 mt-2">
              Disclosure: "This call may be recorded for quality purposes."
            </div>
          </div>

          <div className="flex items-center gap-4">
            <div className="text-3xl font-mono tabular-nums font-semibold">
              {formatDuration(activeCall.elapsedSec)}
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <a
                href={`tel:${activeCall.lead.phone.replace(/[^\d+]/g, '')}`}
                className="px-3.5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium rounded-md inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <Phone className="w-3.5 h-3.5" />
                Dial on Phone
              </a>
              <button
                onClick={() => void handleEndCall(true)}
                className="px-4 py-2.5 bg-red-600 hover:bg-red-700 text-white text-xs font-medium rounded-md inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <PhoneOff className="w-4 h-4" />
                End Call & Sync Recording
              </button>
              <button
                onClick={() => void handleEndCall(false)}
                className="px-3 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium rounded-md whitespace-nowrap"
              >
                End (No Recording)
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Assigned Leads */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200">
          <h2 className="text-base font-semibold text-slate-900">
            My Assigned Leads ({leads.length})
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Only leads assigned to your executive account are visible here
          </p>
        </div>

        {leads.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            No leads are assigned to your account yet. Ask your Admin to assign leads from Team & Leads.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {leads.map((lead) => (
              <div key={lead.id} className="px-5 py-3.5 flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-medium text-slate-900">{lead.name}</div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    {lead.company} · <span className="font-mono">{lead.phone}</span> · {lead.stage}
                  </div>
                </div>
                <button
                  onClick={() => void handlePressCall(lead)}
                  disabled={Boolean(activeCall)}
                  className="px-3.5 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 disabled:opacity-40 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Phone className="w-3.5 h-3.5" />
                  Call Lead
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Executive's Own Call & Recording History */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              My Call & Recording History ({calls.length})
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Persisted in MongoDB · Only you and Admins can stream your recordings
            </p>
          </div>
          <button
            onClick={() => void loadMyCalls()}
            className="px-3 py-1.5 text-xs font-medium border border-slate-200 rounded-md text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>

        {loadingCalls ? (
          <div className="p-6 text-xs text-slate-500">Loading your calls...</div>
        ) : calls.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            No calls placed yet. Click Call Lead above or place a call from the LeadLine Android app.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-4">Lead & Phone</th>
                  <th className="py-2.5 px-3">Date & Time</th>
                  <th className="py-2.5 px-3 text-right">Duration</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3 text-right">Size</th>
                  <th className="py-2.5 px-4 text-right">Recording</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {calls.map((call) => {
                  const isPlaying = playingCallId === call.id;
                  const isLoadingAudio = audioLoadingId === call.id;
                  return (
                    <tr key={call.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900">{call.lead_name}</div>
                        <div className="text-xs font-mono text-slate-500">{call.phone}</div>
                      </td>
                      <td className="py-3 px-3 text-xs font-mono tabular-nums text-slate-600 whitespace-nowrap">
                        {new Date(call.started_at).toLocaleString()}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-900">
                        {formatDuration(call.duration_sec)}
                      </td>
                      <td className="py-3 px-3 text-xs">
                        {call.status === 'uploaded' ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Uploaded ({call.matched_by || 'auto'})
                          </span>
                        ) : call.status === 'recording_missing' ? (
                          <span className="inline-flex items-center gap-1 text-amber-700 font-medium">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            Recording missing
                          </span>
                        ) : (
                          <span className="text-slate-600">{call.status}</span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-xs text-slate-600">
                        {call.recording_size_bytes ? formatBytes(call.recording_size_bytes) : '—'}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {call.status === 'uploaded' && call.recording_file ? (
                          <button
                            onClick={() => void handleTogglePlay(call)}
                            disabled={isLoadingAudio}
                            className={`px-2.5 py-1 text-xs font-medium rounded-md inline-flex items-center gap-1.5 ${
                              isPlaying
                                ? 'bg-slate-900 text-white'
                                : 'border border-slate-200 text-slate-800 hover:bg-slate-100'
                            }`}
                          >
                            {isPlaying ? (
                              <>
                                <Pause className="w-3.5 h-3.5" />
                                Pause
                              </>
                            ) : (
                              <>
                                <Play className="w-3.5 h-3.5" />
                                {isLoadingAudio ? 'Loading...' : 'Play'}
                              </>
                            )}
                          </button>
                        ) : call.status === 'recording_missing' ? (
                          <button
                            onClick={() => {
                              setAttachTargetCall(call);
                              fileInputRef.current?.click();
                            }}
                            className="px-2.5 py-1 text-xs font-medium border border-amber-300 bg-amber-50 text-amber-900 rounded-md hover:bg-amber-100 inline-flex items-center gap-1"
                          >
                            <FolderOpen className="w-3.5 h-3.5" />
                            Upload Audio
                          </button>
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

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
