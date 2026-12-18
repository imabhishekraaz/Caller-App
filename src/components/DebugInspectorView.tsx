import React, { useMemo, useState } from 'react';
import { Bug, CheckCircle2, Plus, RefreshCw, XCircle } from 'lucide-react';
import type {
  BrandFolderConfig,
  DeviceCallLogEntry,
  MatchResult,
  ScannedAudioFile,
} from '../types/callRecording.ts';
import { formatBytes } from '../lib/audioSynth.ts';
import { matchRecordingToCall, normalizePhoneDigits } from '../lib/recordingMatcher.ts';

interface DebugInspectorViewProps {
  brandConfigs: BrandFolderConfig[];
  capturedSnapshot: {
    callLogs: DeviceCallLogEntry[];
    folderFiles: ScannedAudioFile[];
    lastMatch: MatchResult | null;
    brandConfig: BrandFolderConfig;
  } | null;
}

export function DebugInspectorView({
  brandConfigs,
  capturedSnapshot,
}: DebugInspectorViewProps) {
  const now = Date.now();

  const [callLogs, setCallLogs] = useState<DeviceCallLogEntry[]>(() =>
    capturedSnapshot?.callLogs.length
      ? capturedSnapshot.callLogs
      : [
          {
            id: 'cl_dbg_1',
            phoneNumber: '+919820411234',
            normalizedNumber: '9820411234',
            callType: 'OUTGOING',
            startedAtMs: now - 180_000,
            durationSec: 95,
            simSlot: 1,
          },
          {
            id: 'cl_dbg_2',
            phoneNumber: '09811772209',
            normalizedNumber: '9811772209',
            callType: 'OUTGOING',
            startedAtMs: now - 600_000,
            durationSec: 48,
            simSlot: 1,
          },
        ]
  );

  const [folderFiles, setFolderFiles] = useState<ScannedAudioFile[]>(() =>
    capturedSnapshot?.folderFiles.length
      ? capturedSnapshot.folderFiles
      : [
          {
            id: 'f_dbg_1',
            name: 'Call recording Ananya Deshmukh_261217_091522.m4a',
            fullPath: '/storage/emulated/0/Recordings/Call/Call recording Ananya Deshmukh_261217_091522.m4a',
            sizeBytes: 318_420,
            mtimeMs: now - 82_000, // +3s after call 1 ended
            durationSec: 94,
            mimeType: 'audio/mp4',
          },
          {
            id: 'f_dbg_2',
            name: 'Call@9811772209_20261217.mp3',
            fullPath: '/storage/emulated/0/MIUI/sound_recorder/call_rec/Call@9811772209_20261217.mp3',
            sizeBytes: 184_110,
            mtimeMs: now - 400_000, // +152s after call 2 ended -> fallback number match!
            durationSec: 47,
            mimeType: 'audio/mpeg',
          },
          {
            id: 'f_dbg_3',
            name: 'WhatsApp Audio 2026-12-17.opus',
            fullPath: '/storage/emulated/0/Recordings/Call/WhatsApp Audio 2026-12-17.opus',
            sizeBytes: 42_000,
            mtimeMs: now - 70_000,
            durationSec: 12,
            mimeType: 'audio/ogg',
          },
        ]
  );

  const [selectedCallId, setSelectedCallId] = useState<string>(callLogs[0]?.id || '');

  // Add synthetic OEM test file to inspect matching behavior
  const [newFileName, setNewFileName] = useState('Call_9820411234_test.amr');
  const [newFileOffsetSec, setNewFileOffsetSec] = useState(12);

  const selectedCall = callLogs.find((c) => c.id === selectedCallId) || callLogs[0];

  const activeMatch = useMemo(() => {
    if (!selectedCall) return null;
    const endedAtMs = selectedCall.startedAtMs + selectedCall.durationSec * 1000;
    return matchRecordingToCall(
      {
        phone: selectedCall.phoneNumber,
        startedAtMs: selectedCall.startedAtMs,
        endedAtMs,
        durationSec: selectedCall.durationSec,
      },
      folderFiles
    );
  }, [selectedCall, folderFiles]);

  const handleLoadSimulatorSnapshot = () => {
    if (!capturedSnapshot) return;
    if (capturedSnapshot.callLogs.length > 0) {
      setCallLogs(capturedSnapshot.callLogs);
      setSelectedCallId(capturedSnapshot.callLogs[0].id);
    }
    if (capturedSnapshot.folderFiles.length > 0) {
      setFolderFiles(capturedSnapshot.folderFiles);
    }
  };

  const handleAddTestFile = () => {
    if (!selectedCall || !newFileName.trim()) return;
    const endedAtMs = selectedCall.startedAtMs + selectedCall.durationSec * 1000;
    const added: ScannedAudioFile = {
      id: `f_custom_${Date.now()}`,
      name: newFileName.trim(),
      fullPath: `${brandConfigs[0]?.paths[0] || '/Recordings/Call'}/${newFileName.trim()}`,
      sizeBytes: 215_000,
      mtimeMs: endedAtMs + newFileOffsetSec * 1000,
      durationSec: selectedCall.durationSec,
      mimeType: 'audio/amr',
    };
    setFolderFiles((prev) => [added, ...prev]);
  };

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Bug className="w-5 h-5 text-slate-700" />
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Android Recording Matcher Debug Screen
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Inspect raw CallLog entries, scanned OEM folder files, and exact scoring decisions (+120s window + phone suffix)
            </p>
          </div>
        </div>
        {capturedSnapshot && (
          <button
            onClick={handleLoadSimulatorSnapshot}
            className="px-3 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Import Latest Simulator Run
          </button>
        )}
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* 1. Detected Call Log Entries */}
        <div className="xl:col-span-5 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50">
            <h3 className="text-sm font-semibold text-slate-900">
              1. Detected CallLog Entries ({callLogs.length})
            </h3>
          </div>
          <div className="divide-y divide-slate-100">
            {callLogs.map((entry) => {
              const isSelected = selectedCall?.id === entry.id;
              return (
                <button
                  key={entry.id}
                  onClick={() => setSelectedCallId(entry.id)}
                  className={`w-full text-left p-4 transition-colors ${
                    isSelected ? 'bg-slate-100' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-sm font-semibold text-slate-900">
                      {entry.phoneNumber}
                    </span>
                    <span className="font-mono tabular-nums text-xs text-slate-600">
                      {entry.durationSec}s · {entry.callType}
                    </span>
                  </div>
                  <div className="mt-1 text-xs font-mono text-slate-500">
                    Normalized: {normalizePhoneDigits(entry.phoneNumber)} · Start:{' '}
                    {new Date(entry.startedAtMs).toLocaleTimeString()}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* 2. Scanned Folder Files + Add Probe File */}
        <div className="xl:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-sm font-semibold text-slate-900">
              2. Scanned OEM Folder Files ({folderFiles.length})
            </h3>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={newFileName}
                onChange={(e) => setNewFileName(e.target.value)}
                placeholder="Filename..."
                className="text-xs font-mono border border-slate-200 rounded-md px-2 py-1 bg-white text-slate-900 w-48"
              />
              <input
                type="number"
                value={newFileOffsetSec}
                onChange={(e) => setNewFileOffsetSec(Number(e.target.value))}
                className="text-xs font-mono border border-slate-200 rounded-md px-2 py-1 bg-white text-slate-900 w-16"
                title="Seconds after call end"
              />
              <button
                onClick={handleAddTestFile}
                className="px-2.5 py-1 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 inline-flex items-center gap-1 whitespace-nowrap shrink-0"
              >
                <Plus className="w-3 h-3" />
                Add Probe File
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                  <th className="py-2 px-4">Filename</th>
                  <th className="py-2 px-3 text-right">Size</th>
                  <th className="py-2 px-3 text-right">Audio Dur</th>
                  <th className="py-2 px-4 text-right">Modified</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {folderFiles.map((file) => (
                  <tr key={file.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4">
                      <div className="font-mono text-slate-900 break-all">{file.name}</div>
                      <div className="text-[11px] font-mono text-slate-400 truncate max-w-md">
                        {file.fullPath}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {formatBytes(file.sizeBytes)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                      {file.durationSec}s
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {new Date(file.mtimeMs).toLocaleTimeString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* 3. Match Results Matrix */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              3. Match Scoring Results for {selectedCall?.phoneNumber}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {activeMatch?.confidenceNote || 'Select a call log entry above'}
            </p>
          </div>
          {activeMatch && (
            <span
              className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                activeMatch.matched ? 'text-emerald-700' : 'text-amber-700'
              }`}
            >
              {activeMatch.matched ? (
                <>
                  <CheckCircle2 className="w-4 h-4" />
                  Selected via {activeMatch.matchedBy}: {activeMatch.selectedFile?.name}
                </>
              ) : (
                <>
                  <XCircle className="w-4 h-4" />
                  No match — triggers manual picker
                </>
              )}
            </span>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                <th className="py-2.5 px-4">Candidate File</th>
                <th className="py-2.5 px-3 text-right">End Delta</th>
                <th className="py-2.5 px-3">Window (+120s)</th>
                <th className="py-2.5 px-3">Number in Name</th>
                <th className="py-2.5 px-3 text-right">Score</th>
                <th className="py-2.5 px-4">Diagnostic Reason</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {(activeMatch?.candidates || []).map((cand) => (
                <tr
                  key={cand.file.id}
                  className={cand.selected ? 'bg-emerald-50/60 font-medium' : ''}
                >
                  <td className="py-2.5 px-4 font-mono text-slate-900">
                    {cand.selected ? '✓ ' : ''}
                    {cand.file.name}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                    {cand.deltaFromEndSec >= 0 ? `+${cand.deltaFromEndSec}s` : `${cand.deltaFromEndSec}s`}
                  </td>
                  <td className="py-2.5 px-3">
                    {cand.withinWindow ? (
                      <span className="text-emerald-700">Inside</span>
                    ) : (
                      <span className="text-slate-500">Outside</span>
                    )}
                  </td>
                  <td className="py-2.5 px-3">
                    {cand.numberMatch ? (
                      <span className="text-emerald-700">Matched</span>
                    ) : (
                      <span className="text-slate-400">No</span>
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900">
                    {cand.totalScore}
                  </td>
                  <td className="py-2.5 px-4 text-slate-600">{cand.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
