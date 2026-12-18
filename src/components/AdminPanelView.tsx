import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Lock,
  Pause,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
  Upload,
  XCircle,
} from 'lucide-react';
import type {
  AdminMetricsResponse,
  CallRecord,
  UserProfile,
} from '../types/callRecording.ts';
import { leadlineApi } from '../lib/apiClient.ts';
import { formatBytes, formatDuration } from '../lib/audioSynth.ts';

interface AdminPanelViewProps {
  token: string;
  users: UserProfile[];
  onRefreshNeeded?: () => void;
  onJumpToSimulator?: () => void;
}

const STATUS_FILTERS = [
  { id: 'all', label: 'All Calls' },
  { id: 'uploaded', label: 'Uploaded' },
  { id: 'recording_missing', label: 'Missing' },
  { id: 'failed', label: 'Failed' },
  { id: 'initiated', label: 'Initiated' },
] as const;

export function AdminPanelView({
  token,
  users,
  onJumpToSimulator,
}: AdminPanelViewProps) {
  const [metrics, setMetrics] = useState<AdminMetricsResponse | null>(null);
  const [calls, setCalls] = useState<CallRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedExecId, setSelectedExecId] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Audio playback state using Bearer-authenticated fetch
  const [playingCallId, setPlayingCallId] = useState<string | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioLoadingId, setAudioLoadingId] = useState<string | null>(null);
  const [audioError, setAudioError] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  // RBAC test state
  const [rbacMessage, setRbacMessage] = useState<string | null>(null);

  const loadData = async () => {
    setLoading(true);
    setError(null);
    try {
      const [mRes, cRes] = await Promise.all([
        leadlineApi.getAdminMetrics(token),
        leadlineApi.getCalls(token),
      ]);
      setMetrics(mRes);
      setCalls(cRes.calls);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load admin metrics.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, [token]);

  useEffect(() => {
    return () => {
      if (audioUrl) URL.revokeObjectURL(audioUrl);
    };
  }, [audioUrl]);

  const filteredCalls = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return calls.filter((c) => {
      if (selectedExecId !== 'all' && c.user_id !== selectedExecId) return false;
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (q) {
        const hay = `${c.lead_name} ${c.phone} ${c.user_name} ${c.id} ${c.recording_original_name || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [calls, selectedExecId, statusFilter, searchQuery]);

  const handleTogglePlay = async (call: CallRecord) => {
    setAudioError(null);
    if (playingCallId === call.id) {
      if (audioRef.current) {
        audioRef.current.pause();
      }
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
        throw new Error(data.error || `Stream failed (${res.status})`);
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
      setAudioError(err instanceof Error ? err.message : 'Unable to stream recording.');
    } finally {
      setAudioLoadingId(null);
    }
  };

  const handleVerifyRbac = async (call: CallRecord) => {
    setRbacMessage(null);
    // Find a different executive user to prove server enforces owner-or-admin only
    const otherExec = users.find((u) => u.role === 'executive' && u.id !== call.user_id);
    if (!otherExec) return;
    try {
      const switched = await leadlineApi.switchSession(token, otherExec.id);
      const testRes = await fetch(`/calls/${call.id}/recording`, {
        headers: { Authorization: `Bearer ${switched.token}` },
      });
      if (testRes.status === 403) {
        setRbacMessage(
          `Verified: ${otherExec.name} received HTTP 403 Forbidden on ${call.user_name}'s call (${call.id}). Owner & Admin only confirmed.`
        );
      } else {
        setRbacMessage(`Unexpected status ${testRes.status} for non-owner executive.`);
      }
    } catch (err) {
      setRbacMessage(err instanceof Error ? err.message : 'RBAC check failed.');
    }
  };

  const maxDailyCalls = useMemo(() => {
    if (!metrics) return 1;
    return Math.max(1, ...metrics.callsPerDay.map((d) => d.total));
  }, [metrics]);

  return (
    <div className="space-y-8">
      {/* Hidden shared audio element for authenticated Blob playback */}
      <audio
        ref={audioRef}
        onEnded={() => setPlayingCallId(null)}
        className="hidden"
      />

      {error && (
        <div className="border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 rounded-md flex items-center justify-between">
          <span>{error}</span>
          <button
            onClick={() => void loadData()}
            className="text-xs font-medium underline whitespace-nowrap shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* Top KPI Summary Strip */}
      <section className="bg-white border border-slate-200 rounded-lg">
        <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
          <div className="p-5">
            <div className="text-xs font-medium text-slate-500">Calls Today / Total</div>
            <div className="mt-2 flex items-baseline gap-2 font-mono tabular-nums">
              <span className="text-2xl font-semibold text-slate-900">
                {loading ? '—' : metrics?.totals.callsToday ?? 0}
              </span>
              <span className="text-sm text-slate-500">
                / {loading ? '—' : metrics?.totals.totalCalls ?? 0}
              </span>
            </div>
          </div>

          <div className="p-5">
            <div className="text-xs font-medium text-slate-500">Recordings Found</div>
            <div className="mt-2 flex items-baseline gap-2 font-mono tabular-nums">
              <span className="text-2xl font-semibold text-emerald-700">
                {loading ? '—' : metrics?.totals.recordingsFound ?? 0}
              </span>
              <span className="text-xs text-slate-500">
                {metrics && metrics.totals.totalCalls > 0
                  ? `${Math.round((metrics.totals.recordingsFound / metrics.totals.totalCalls) * 100)}% of calls`
                  : '0%'}
              </span>
            </div>
          </div>

          <div className="p-5">
            <div className="text-xs font-medium text-slate-500">Recordings Missing</div>
            <div className="mt-2 flex items-baseline gap-2 font-mono tabular-nums">
              <span className="text-2xl font-semibold text-amber-700">
                {loading ? '—' : metrics?.totals.recordingsMissing ?? 0}
              </span>
              <span className="text-xs text-slate-500">Manual pickup needed</span>
            </div>
          </div>

          <div className="p-5">
            <div className="text-xs font-medium text-slate-500">Uploaded Audio Stored</div>
            <div className="mt-2 flex items-baseline gap-2 font-mono tabular-nums">
              <span className="text-2xl font-semibold text-slate-900">
                {loading ? '—' : metrics?.totals.uploaded ?? 0}
              </span>
              <span className="text-xs text-slate-500">
                {metrics ? formatBytes(metrics.totals.totalStorageBytes) : '0 B'}
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Calls Per Day + Per Executive Breakdown */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
        {/* 7-Day Daily Calls Chart */}
        <div className="xl:col-span-5 bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Calls Per Day</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Last 7 days · Found vs. missing recordings
                </p>
              </div>
              <div className="flex items-center gap-4 text-xs text-slate-600">
                <span className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 bg-slate-900 inline-block rounded-xs" />
                  Found
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 bg-amber-500 inline-block rounded-xs" />
                  Missing
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 bg-slate-300 inline-block rounded-xs" />
                  Other
                </span>
              </div>
            </div>
          </div>

          <div className="mt-6 grid grid-cols-7 gap-3 items-end h-44 pt-4 border-b border-slate-200 pb-2">
            {(metrics?.callsPerDay || []).map((day) => {
              const foundPct = (day.found / maxDailyCalls) * 100;
              const missingPct = (day.missing / maxDailyCalls) * 100;
              const otherCount = Math.max(0, day.total - day.found - day.missing);
              const otherPct = (otherCount / maxDailyCalls) * 100;
              return (
                <div key={day.date} className="flex flex-col items-center h-full justify-end group">
                  <div className="text-[11px] font-mono tabular-nums text-slate-500 mb-1.5">
                    {day.total}
                  </div>
                  <div className="w-full max-w-[28px] flex flex-col-reverse gap-0.5 h-28 justify-start">
                    {day.found > 0 && (
                      <div
                        style={{ height: `${Math.max(10, foundPct)}%` }}
                        className="w-full bg-slate-900 rounded-xs transition-opacity group-hover:opacity-90"
                        title={`${day.label}: ${day.found} found`}
                      />
                    )}
                    {day.missing > 0 && (
                      <div
                        style={{ height: `${Math.max(10, missingPct)}%` }}
                        className="w-full bg-amber-500 rounded-xs"
                        title={`${day.label}: ${day.missing} missing`}
                      />
                    )}
                    {otherCount > 0 && (
                      <div
                        style={{ height: `${Math.max(8, otherPct)}%` }}
                        className="w-full bg-slate-300 rounded-xs"
                        title={`${day.label}: ${otherCount} unanswered/pending`}
                      />
                    )}
                  </div>
                  <div className="mt-2 text-[11px] text-slate-500 whitespace-nowrap">
                    {day.label}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Per-Executive Table */}
        <div className="xl:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Executive Recording Coverage</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Click any executive row to filter the call ledger below
              </p>
            </div>
            {selectedExecId !== 'all' && (
              <button
                onClick={() => setSelectedExecId('all')}
                className="text-xs font-medium text-slate-700 hover:text-slate-900 underline whitespace-nowrap shrink-0"
              >
                Show All Executives
              </button>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-4">Executive</th>
                  <th className="py-2.5 px-3">Device</th>
                  <th className="py-2.5 px-3 text-right">Today</th>
                  <th className="py-2.5 px-3 text-right">Total</th>
                  <th className="py-2.5 px-3 text-right">Found</th>
                  <th className="py-2.5 px-3 text-right">Missing</th>
                  <th className="py-2.5 px-4 text-right">Match Rate</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {(metrics?.executives || []).map((exec) => {
                  const isSelected = selectedExecId === exec.userId;
                  return (
                    <tr
                      key={exec.userId}
                      onClick={() =>
                        setSelectedExecId(isSelected ? 'all' : exec.userId)
                      }
                      className={`cursor-pointer transition-colors ${
                        isSelected ? 'bg-slate-100' : 'hover:bg-slate-50'
                      }`}
                    >
                      <td className="py-2.5 px-4 font-medium text-slate-900 whitespace-nowrap">
                        {exec.userName}
                      </td>
                      <td className="py-2.5 px-3 text-xs text-slate-600 whitespace-nowrap">
                        {exec.deviceModel}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900">
                        {exec.callsToday}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                        {exec.totalCalls}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700 font-medium">
                        {exec.recordingsFound}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-amber-700 font-medium">
                        {exec.recordingsMissing}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                        <span
                          className={
                            exec.matchRatePct >= 80
                              ? 'text-emerald-700 font-medium'
                              : 'text-amber-700 font-medium'
                          }
                        >
                          {exec.matchRatePct}%
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Call & Recording Ledger */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Call & Recording Ledger</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Stream authenticated recordings via GET /calls/:id/recording with HTTP Range support
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search lead, phone, file..."
                className="pl-9 pr-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/15 w-56"
              />
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
              {STATUS_FILTERS.map((f) => (
                <button
                  key={f.id}
                  onClick={() => setStatusFilter(f.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-sm transition-colors whitespace-nowrap shrink-0 ${
                    statusFilter === f.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <button
              onClick={() => void loadData()}
              className="px-3 py-1.5 text-xs font-medium border border-slate-200 rounded-md text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </button>
          </div>
        </div>

        {(audioError || rbacMessage) && (
          <div className="px-5 py-2.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-4 text-xs">
            <div className="flex items-center gap-2 text-slate-700">
              <ShieldCheck className="w-4 h-4 text-slate-900 shrink-0" />
              <span>{audioError || rbacMessage}</span>
            </div>
            <button
              onClick={() => {
                setAudioError(null);
                setRbacMessage(null);
              }}
              className="text-slate-500 hover:text-slate-900 underline whitespace-nowrap shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {filteredCalls.length === 0 ? (
          <div className="py-12 px-6 text-center">
            <p className="text-sm font-medium text-slate-900">No calls match the active filter</p>
            <p className="text-xs text-slate-500 mt-1">
              Clear filters or place a simulated call from the Executive Dialer tab.
            </p>
            {onJumpToSimulator && (
              <button
                onClick={onJumpToSimulator}
                className="mt-4 px-4 py-2 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800"
              >
                Open Executive Dialer
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-4">Lead & Number</th>
                  <th className="py-2.5 px-3">Executive</th>
                  <th className="py-2.5 px-3">Timestamp</th>
                  <th className="py-2.5 px-3 text-right">Duration</th>
                  <th className="py-2.5 px-3">Status & Match</th>
                  <th className="py-2.5 px-3 text-right">Size</th>
                  <th className="py-2.5 px-4 text-right">Audio & Access</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredCalls.map((call) => {
                  const isPlaying = playingCallId === call.id;
                  const isLoadingAudio = audioLoadingId === call.id;
                  return (
                    <tr key={call.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900">{call.lead_name}</div>
                        <div className="text-xs font-mono tabular-nums text-slate-500">
                          {call.phone} · {call.call_result}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-slate-700 whitespace-nowrap">
                        {call.user_name}
                      </td>
                      <td className="py-3 px-3 text-xs font-mono tabular-nums text-slate-600 whitespace-nowrap">
                        {new Date(call.started_at).toLocaleString(undefined, {
                          month: 'short',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-900">
                        {formatDuration(call.duration_sec)}
                      </td>
                      <td className="py-3 px-3">
                        <CallStatusLabel status={call.status} matchedBy={call.matched_by} />
                        {call.match_confidence_note && (
                          <div className="text-[11px] text-slate-500 mt-0.5 max-w-xs truncate" title={call.match_confidence_note}>
                            {call.match_confidence_note}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-xs text-slate-600 whitespace-nowrap">
                        {call.recording_size_bytes ? formatBytes(call.recording_size_bytes) : '—'}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          {call.status === 'uploaded' && call.recording_file ? (
                            <>
                              <button
                                onClick={() => void handleTogglePlay(call)}
                                disabled={isLoadingAudio}
                                className={`px-2.5 py-1 text-xs font-medium rounded-md inline-flex items-center gap-1.5 transition-colors ${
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
                              <button
                                onClick={() => void handleVerifyRbac(call)}
                                title="Test GET /calls/:id/recording as another executive (expects 403 Forbidden)"
                                className="px-2 py-1 text-xs border border-slate-200 rounded-md text-slate-600 hover:text-slate-900 hover:bg-slate-100 inline-flex items-center gap-1"
                              >
                                <Lock className="w-3 h-3" />
                                Test 403
                              </button>
                            </>
                          ) : (
                            <span className="text-xs text-slate-400">No file</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function CallStatusLabel({
  status,
  matchedBy,
}: {
  status: CallRecord['status'];
  matchedBy: CallRecord['matched_by'];
}) {
  const matchText = matchedBy ? ` · by ${matchedBy}` : '';
  switch (status) {
    case 'uploaded':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          Uploaded{matchText}
        </span>
      );
    case 'recording_found':
    case 'uploading':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700">
          <Upload className="w-3.5 h-3.5 shrink-0" />
          {status === 'uploading' ? 'Uploading' : 'Found'}
          {matchText}
        </span>
      );
    case 'recording_missing':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          Recording missing
        </span>
      );
    case 'failed':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700">
          <XCircle className="w-3.5 h-3.5 shrink-0" />
          Upload failed{matchText}
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
          <Clock className="w-3.5 h-3.5 shrink-0" />
          {status === 'initiated' ? 'Initiated' : 'Ended'}
        </span>
      );
  }
}
