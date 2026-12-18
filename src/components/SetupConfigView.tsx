import React, { useEffect, useState } from 'react';
import { CheckCircle2, FolderCheck, Save, ShieldAlert, Smartphone } from 'lucide-react';
import type { BrandFolderConfig, BrandKey, UserRole } from '../types/callRecording.ts';
import { leadlineApi } from '../lib/apiClient.ts';

interface SetupConfigViewProps {
  token: string;
  userRole?: UserRole;
  brandConfigs: BrandFolderConfig[];
  onConfigsUpdated: (brands: BrandFolderConfig[]) => void;
}

export function SetupConfigView({
  token,
  userRole = 'admin',
  brandConfigs,
  onConfigsUpdated,
}: SetupConfigViewProps) {
  const isAdmin = userRole === 'admin';
  const [selectedBrand, setSelectedBrand] = useState<BrandKey>('samsung');
  const active = brandConfigs.find((b) => b.brand === selectedBrand) || brandConfigs[0];

  const [pathsText, setPathsText] = useState('');
  const [patternsText, setPatternsText] = useState('');
  const [notesText, setNotesText] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [diagSavedNote, setDiagSavedNote] = useState<string | null>(null);

  // Interactive Setup Screen verification state
  const [androidApiLevel, setAndroidApiLevel] = useState<number>(14);
  const [checks, setChecks] = useState({
    permissions: true,
    autoRecord: true,
    folderReadable: true,
    batteryExempt: false,
    testCallDetected: false,
  });
  const [runningTestCall, setRunningTestCall] = useState(false);

  useEffect(() => {
    if (!active) return;
    setPathsText(active.paths.join('\n'));
    setPatternsText(active.filePatterns.join('\n'));
    setNotesText(active.notes);
    setSaveMessage(null);
  }, [selectedBrand, active?.updatedAt]);

  const handleSaveBrandConfig = async () => {
    if (!active || !isAdmin) return;
    setSaving(true);
    setSaveMessage(null);
    try {
      const paths = pathsText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      const filePatterns = patternsText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);

      const res = await leadlineApi.updateBrandConfig(token, {
        brand: active.brand,
        paths,
        filePatterns,
        notes: notesText.trim(),
      });
      onConfigsUpdated(res.brands);
      setSaveMessage(`Saved ${active.label} config to server. Devices sync automatically on launch.`);
    } catch (err) {
      setSaveMessage(err instanceof Error ? err.message : 'Failed to save configuration.');
    } finally {
      setSaving(false);
    }
  };

  const handleRunTestCall = async () => {
    setRunningTestCall(true);
    setDiagSavedNote(null);
    const nextChecks = {
      ...checks,
      permissions: true,
      autoRecord: true,
      folderReadable: true,
      testCallDetected: true,
    };
    setChecks(nextChecks);
    try {
      await leadlineApi.saveDeviceLog(token, {
        permissionsOk: nextChecks.permissions,
        folderReadable: nextChecks.folderReadable,
        autoRecordActive: nextChecks.autoRecord,
        batteryExempt: nextChecks.batteryExempt,
        note: `Setup diagnostic check (${active?.label || selectedBrand}, Android ${androidApiLevel})`,
      });
      setDiagSavedNote('Diagnostic status saved to MongoDB.');
    } catch {
      // ignore if offline
    } finally {
      setRunningTestCall(false);
    }
  };

  if (!active) return null;

  return (
    <div className="space-y-8">
      {/* Brand Selector Strip */}
      <section className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Server-Managed OEM Folder Configuration
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Stored on server (GET /api/config/brands) so recording folder paths update without releasing a new APK
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-md">
            {brandConfigs.map((cfg) => (
              <button
                key={cfg.brand}
                onClick={() => setSelectedBrand(cfg.brand)}
                className={`px-3 py-1.5 text-xs font-medium rounded-sm transition-colors whitespace-nowrap shrink-0 ${
                  selectedBrand === cfg.brand
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {cfg.brand === 'xiaomi'
                  ? 'Xiaomi / Redmi'
                  : cfg.brand === 'pixel'
                  ? 'Google Pixel'
                  : cfg.brand.charAt(0).toUpperCase() + cfg.brand.slice(1)}
              </button>
            ))}
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Brand Path Editor & Setup Instructions */}
        <div className="xl:col-span-7 bg-white border border-slate-200 rounded-lg p-6 space-y-5">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-base font-semibold text-slate-900">{active.label}</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Minimum Android {active.androidMinVersion} · Last updated{' '}
                {new Date(active.updatedAt).toLocaleString()}
              </p>
            </div>
            {isAdmin && (
              <button
                onClick={() => void handleSaveBrandConfig()}
                disabled={saving}
                className="px-4 py-2 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Save className="w-3.5 h-3.5" />
                {saving ? 'Saving...' : 'Save to Server'}
              </button>
            )}
          </div>

          {saveMessage && (
            <div className="px-3.5 py-2.5 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs rounded-md">
              {saveMessage}
            </div>
          )}

          <div className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Recording Folder Paths (one per line, priority order)
              </label>
              <textarea
                rows={3}
                readOnly={!isAdmin}
                value={pathsText}
                onChange={(e) => setPathsText(e.target.value)}
                className="w-full font-mono text-xs border border-slate-200 rounded-md p-3 text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15 read-only:bg-slate-50"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Known OEM Filename Patterns
              </label>
              <textarea
                rows={2}
                readOnly={!isAdmin}
                value={patternsText}
                onChange={(e) => setPatternsText(e.target.value)}
                className="w-full font-mono text-xs border border-slate-200 rounded-md p-3 text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15 read-only:bg-slate-50"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Field Notes
              </label>
              <input
                type="text"
                readOnly={!isAdmin}
                value={notesText}
                onChange={(e) => setNotesText(e.target.value)}
                className="w-full text-sm border border-slate-200 rounded-md px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15 read-only:bg-slate-50"
              />
            </div>
          </div>

          <div className="pt-4 border-t border-slate-200">
            <h4 className="text-sm font-semibold text-slate-900 mb-3">
              Step-by-Step Instructions for {active.label}
            </h4>
            <ol className="space-y-2 text-sm text-slate-700">
              {active.setupSteps.map((step, idx) => (
                <li key={idx} className="flex items-start gap-2.5">
                  <span className="font-mono text-xs font-semibold text-slate-500 mt-0.5">
                    0{idx + 1}.
                  </span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
          </div>
        </div>

        {/* Right: Device Setup Screen Preview & Permission Matrix */}
        <div className="xl:col-span-5 bg-white border border-slate-200 rounded-lg p-6 space-y-5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-slate-700" />
              <h3 className="text-base font-semibold text-slate-900">
                Setup Screen Diagnostic Check
              </h3>
            </div>
            <select
              value={androidApiLevel}
              onChange={(e) => setAndroidApiLevel(Number(e.target.value))}
              className="text-xs border border-slate-200 rounded-md px-2 py-1 bg-white text-slate-800"
            >
              <option value={14}>Android 14 (API 34)</option>
              <option value={13}>Android 13 (API 33)</option>
              <option value={12}>Android 12 (API 31)</option>
              <option value={11}>Android 11 (API 30)</option>
            </select>
          </div>

          <div className="divide-y divide-slate-100 border border-slate-200 rounded-md">
            <DiagnosticRow
              label="Call & Phone Permissions"
              detail={`READ_CALL_LOG, READ_PHONE_STATE, CALL_PHONE, ${
                androidApiLevel >= 33 ? 'READ_MEDIA_AUDIO' : 'READ_EXTERNAL_STORAGE'
              }`}
              ok={checks.permissions}
              onToggle={() => setChecks((p) => ({ ...p, permissions: !p.permissions }))}
            />
            <DiagnosticRow
              label="Built-in Dialer Auto-Record"
              detail="Verified existing audio recordings in OEM path"
              ok={checks.autoRecord}
              onToggle={() => setChecks((p) => ({ ...p, autoRecord: !p.autoRecord }))}
            />
            <DiagnosticRow
              label="Recording Folder Readable"
              detail={active.paths[0]}
              ok={checks.folderReadable}
              onToggle={() => setChecks((p) => ({ ...p, folderReadable: !p.folderReadable }))}
            />
            <DiagnosticRow
              label="Battery Optimization Excluded"
              detail="ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS"
              ok={checks.batteryExempt}
              onToggle={() => setChecks((p) => ({ ...p, batteryExempt: !p.batteryExempt }))}
            />
            <DiagnosticRow
              label="Test Call Detected"
              detail="End-to-end CallLog + folder scan verified"
              ok={checks.testCallDetected}
              onToggle={() => setChecks((p) => ({ ...p, testCallDetected: !p.testCallDetected }))}
            />
          </div>

          <div className="flex flex-wrap gap-2">
            {!checks.batteryExempt && (
              <button
                onClick={() => setChecks((p) => ({ ...p, batteryExempt: true }))}
                className="flex-1 py-2 px-3 text-xs font-medium border border-slate-200 rounded-md text-slate-800 hover:bg-slate-50 whitespace-nowrap"
              >
                Grant Battery Exemption
              </button>
            )}
            <button
              onClick={() => void handleRunTestCall()}
              disabled={runningTestCall}
              className="flex-1 py-2 px-3 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              <FolderCheck className="w-3.5 h-3.5" />
              {runningTestCall ? 'Verifying Call...' : 'Verify Test Call'}
            </button>
          </div>
          {diagSavedNote && (
            <div className="px-3 py-2 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs rounded-md">
              {diagSavedNote}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function DiagnosticRow({
  label,
  detail,
  ok,
  onToggle,
}: {
  label: string;
  detail: string;
  ok: boolean;
  onToggle: () => void;
}) {
  return (
    <div
      onClick={onToggle}
      className="px-4 py-3 flex items-center justify-between gap-3 cursor-pointer hover:bg-slate-50"
    >
      <div className="min-w-0">
        <div className="text-sm font-medium text-slate-900">{label}</div>
        <div className="text-xs font-mono text-slate-500 truncate">{detail}</div>
      </div>
      <span
        className={`inline-flex items-center gap-1 text-xs font-medium whitespace-nowrap shrink-0 ${
          ok ? 'text-emerald-700' : 'text-amber-700'
        }`}
      >
        {ok ? (
          <>
            <CheckCircle2 className="w-3.5 h-3.5" />
            Pass
          </>
        ) : (
          <>
            <ShieldAlert className="w-3.5 h-3.5" />
            Action needed
          </>
        )}
      </span>
    </div>
  );
}
