import React, { useState } from 'react';
import { Check, Copy, FileCode2 } from 'lucide-react';

import rnAppCode from '../../mobile-rn/src/App.tsx?raw';
import rnPackageJson from '../../mobile-rn/package.json?raw';
import callLogCode from '../../mobile-rn/src/CallLogModule.ts?raw';
import brandConfigCode from '../../mobile-rn/src/BrandFolderConfig.ts?raw';
import matcherCode from '../../mobile-rn/src/RecordingMatcher.ts?raw';
import uploadQueueCode from '../../mobile-rn/src/UploadQueue.ts?raw';
import setupScreenCode from '../../mobile-rn/src/SetupScreen.tsx?raw';
import consentModalCode from '../../mobile-rn/src/ConsentModal.tsx?raw';
import debugScreenCode from '../../mobile-rn/src/DebugScreen.tsx?raw';
import nativeStorageCode from '../../mobile-rn/src/NativeStorage.ts?raw';
import lifecycleIndexCode from '../../mobile-rn/src/index.ts?raw';
import mainAppKtCode from '../../mobile-rn/android/app/src/main/java/com/leadline/crm/MainApplication.kt?raw';
import kotlinBridgeCode from '../../mobile-rn/android/app/src/main/java/com/leadline/crm/recording/CallRecordingBridgeModule.kt?raw';
import kotlinPackageCode from '../../mobile-rn/android/app/src/main/java/com/leadline/crm/recording/CallRecordingPackage.kt?raw';
import callReceiverCode from '../../mobile-rn/android/app/src/main/java/com/leadline/crm/recording/CallEndBroadcastReceiver.kt?raw';
import networkSecurityCode from '../../mobile-rn/android/app/src/main/res/xml/network_security_config.xml?raw';
import androidManifestCode from '../../mobile-rn/android/app/src/main/AndroidManifest.xml?raw';

const SOURCE_FILES = [
  { id: 'rnapp', path: 'mobile-rn/src/App.tsx', label: 'Android App.tsx', code: rnAppCode },
  { id: 'rnpkg', path: 'mobile-rn/package.json', label: 'mobile-rn/package.json', code: rnPackageJson },
  { id: 'calllog', path: 'mobile-rn/src/CallLogModule.ts', label: '1. CallLogModule.ts', code: callLogCode },
  { id: 'matcher', path: 'mobile-rn/src/RecordingMatcher.ts', label: '2. RecordingMatcher.ts', code: matcherCode },
  { id: 'brands', path: 'mobile-rn/src/BrandFolderConfig.ts', label: '2b. BrandFolderConfig.ts', code: brandConfigCode },
  { id: 'queue', path: 'mobile-rn/src/UploadQueue.ts', label: '3. UploadQueue.ts', code: uploadQueueCode },
  { id: 'storage', path: 'mobile-rn/src/NativeStorage.ts', label: '3b. NativeStorage.ts', code: nativeStorageCode },
  { id: 'setup', path: 'mobile-rn/src/SetupScreen.tsx', label: '4. SetupScreen.tsx', code: setupScreenCode },
  { id: 'consent', path: 'mobile-rn/src/ConsentModal.tsx', label: '4b. ConsentModal.tsx', code: consentModalCode },
  { id: 'debug', path: 'mobile-rn/src/DebugScreen.tsx', label: '5. DebugScreen.tsx', code: debugScreenCode },
  { id: 'index', path: 'mobile-rn/src/index.ts', label: 'Lifecycle index.ts', code: lifecycleIndexCode },
  { id: 'mainapp', path: 'mobile-rn/android/app/src/main/java/com/leadline/crm/MainApplication.kt', label: 'MainApplication.kt', code: mainAppKtCode },
  { id: 'kotlin', path: 'mobile-rn/android/app/src/main/java/com/leadline/crm/recording/CallRecordingBridgeModule.kt', label: 'CallRecordingBridgeModule.kt', code: kotlinBridgeCode },
  { id: 'ktpkg', path: 'mobile-rn/android/app/src/main/java/com/leadline/crm/recording/CallRecordingPackage.kt', label: 'CallRecordingPackage.kt', code: kotlinPackageCode },
  { id: 'receiver', path: 'mobile-rn/android/app/src/main/java/com/leadline/crm/recording/CallEndBroadcastReceiver.kt', label: 'CallEndBroadcastReceiver.kt', code: callReceiverCode },
  { id: 'netsec', path: 'mobile-rn/android/app/src/main/res/xml/network_security_config.xml', label: 'network_security_config.xml', code: networkSecurityCode },
  { id: 'manifest', path: 'mobile-rn/android/app/src/main/AndroidManifest.xml', label: 'AndroidManifest.xml', code: androidManifestCode },
];

const TEST_CHECKLIST = [
  {
    id: 'tc_1',
    group: 'Call Log Detection',
    title: 'Tap Call creates server record (status: "initiated") with client UUID before opening dialer',
  },
  {
    id: 'tc_2',
    group: 'Call Log Detection',
    title: 'READ_PHONE_STATE OFFHOOK -> IDLE (or CallLog polling) captures number, start time, duration, and outcome',
  },
  {
    id: 'tc_3',
    group: 'Call Log Detection',
    title: 'Calls placed directly from phone dialer outside LeadLine are ignored and never scanned',
  },
  {
    id: 'tc_4',
    group: 'Folder Scan & Matching',
    title: 'Time-window match finds recording modified within [start - 15s, end + 120s] first',
  },
  {
    id: 'tc_5',
    group: 'Folder Scan & Matching',
    title: 'Phone-number suffix match works when OEM filename includes normalized last 10 digits',
  },
  {
    id: 'tc_6',
    group: 'Folder Scan & Matching',
    title: 'Missing recording marks status "recording_missing" and enables manual document picker fallback',
  },
  {
    id: 'tc_7',
    group: 'Upload Queue & Reliability',
    title: 'Matched file is copied to app-private storage and uploaded in chunks with resume support',
  },
  {
    id: 'tc_8',
    group: 'Upload Queue & Reliability',
    title: 'Local app-private copy is deleted ONLY after POST /calls/:id/recording returns 200 OK',
  },
  {
    id: 'tc_9',
    group: 'Upload Queue & Reliability',
    title: 'Killing app mid-call recovers and links recording on next cold start',
  },
  {
    id: 'tc_10',
    group: 'Security & Admin',
    title: 'GET /calls/:id/recording returns HTTP 403 for non-owner executives and 200/206 for owner & admin',
  },
];

export function CodeAndChecklistView() {
  const [activeFileId, setActiveFileId] = useState(SOURCE_FILES[0].id);
  const [copied, setCopied] = useState(false);
  const [checkedIds, setCheckedIds] = useState<Record<string, boolean>>({});

  const activeFile = SOURCE_FILES.find((f) => f.id === activeFileId) || SOURCE_FILES[0];

  const handleCopy = async () => {
    await navigator.clipboard.writeText(activeFile.code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const toggleCheck = (id: string) => {
    setCheckedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const completedCount = TEST_CHECKLIST.filter((t) => checkedIds[t.id]).length;

  return (
    <div className="space-y-8">
      {/* Stated Assumptions & Setup Steps */}
      <section className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <h2 className="text-base font-semibold text-slate-900">Stated Assumptions</h2>
          <ul className="space-y-2 text-sm text-slate-700 list-disc pl-5">
            <li>
              <strong>OEM Dialer Behavior:</strong> Executives use the stock OEM dialer (Samsung, Xiaomi/MIUI, Realme, Oppo, Vivo) with built-in auto-recording writing to shared external storage. On Google Pixel / Google Dialer devices where recordings stay in app-private storage, the manual picker fallback handles attachment.
            </li>
            <li>
              <strong>Android 11+ Storage Scope:</strong> Android 13+ requests <code className="font-mono text-xs">READ_MEDIA_AUDIO</code>; Android 10–12 requests <code className="font-mono text-xs">READ_EXTERNAL_STORAGE</code>. OEM paths outside MediaStore (such as <code className="font-mono text-xs">/MIUI/sound_recorder/call_rec</code>) require <code className="font-mono text-xs">MANAGE_EXTERNAL_STORAGE</code> or SAF folder grant on Setup.
            </li>
            <li>
              <strong>Enterprise Distribution:</strong> Distributed internally (MDM / Enterprise APK) to ~30 executives, permitting <code className="font-mono text-xs">READ_CALL_LOG</code>, <code className="font-mono text-xs">MANAGE_EXTERNAL_STORAGE</code>, and <code className="font-mono text-xs">REQUEST_IGNORE_BATTERY_OPTIMIZATIONS</code> without Play Store consumer restrictions.
            </li>
            <li>
              <strong>HTTPS-Only & Binary Chunking:</strong> All API traffic requires TLS (<code className="font-mono text-xs">usesCleartextTraffic=false</code>). Uploads use raw 256 KB binary chunks with <code className="font-mono text-xs">X-Upload-Id</code> UUIDs for resumable idempotency.
            </li>
          </ul>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <h2 className="text-base font-semibold text-slate-900">
            Android React Native Integration Steps
          </h2>
          <ol className="space-y-2 text-sm text-slate-700 list-decimal pl-5">
            <li>
              Copy <code className="font-mono text-xs">mobile-rn/src/*</code> into your React Native TypeScript project and register <code className="font-mono text-xs">CallRecordingBridgeModule.kt</code> in your <code className="font-mono text-xs">ReactPackage</code>.
            </li>
            <li>
              Install peer packages: <code className="font-mono text-xs">@react-native-async-storage/async-storage</code>, <code className="font-mono text-xs">react-native-fs</code>, <code className="font-mono text-xs">react-native-background-actions</code>, <code className="font-mono text-xs">@react-native-documents/picker</code>, and <code className="font-mono text-xs">uuid</code>.
            </li>
            <li>
              Merge <code className="font-mono text-xs">mobile-rn/android/AndroidManifest.xml</code> permissions and <code className="font-mono text-xs">usesCleartextTraffic="false"</code> into <code className="font-mono text-xs">android/app/src/main/AndroidManifest.xml</code>.
            </li>
            <li>
              Call <code className="font-mono text-xs">registerAppRecoveryListener(apiBaseUrl, token)</code> at app root so killed-app calls match and upload automatically on next launch.
            </li>
          </ol>
        </div>
      </section>

      {/* React Native Source Code Browser */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <FileCode2 className="w-4 h-4 text-slate-700" />
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Android React Native Module Source Files
              </h2>
              <p className="text-xs text-slate-500">{activeFile.path}</p>
            </div>
          </div>
          <button
            onClick={() => void handleCopy()}
            className="px-3 py-1.5 text-xs font-medium border border-slate-200 rounded-md text-slate-800 hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copied' : 'Copy File'}
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12">
          <div className="lg:col-span-3 border-b lg:border-b-0 lg:border-r border-slate-200 bg-slate-50 p-2 space-y-1">
            {SOURCE_FILES.map((file) => (
              <button
                key={file.id}
                onClick={() => setActiveFileId(file.id)}
                className={`w-full text-left px-3 py-2 text-xs font-medium rounded-md transition-colors truncate ${
                  activeFileId === file.id
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-700 hover:bg-slate-200/60'
                }`}
              >
                {file.label}
              </button>
            ))}
          </div>

          <div className="lg:col-span-9 bg-slate-950 text-slate-100 p-4 overflow-x-auto max-h-[520px]">
            <pre className="text-xs font-mono leading-relaxed">{activeFile.code}</pre>
          </div>
        </div>
      </section>

      {/* Interactive QA Test Checklist */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">QA Verification Checklist</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Device & server acceptance criteria across OEM handsets
            </p>
          </div>
          <div className="text-xs font-mono tabular-nums font-medium text-slate-700">
            {completedCount} / {TEST_CHECKLIST.length} verified
          </div>
        </div>
        <div className="divide-y divide-slate-100">
          {TEST_CHECKLIST.map((item) => {
            const done = Boolean(checkedIds[item.id]);
            return (
              <label
                key={item.id}
                className="px-5 py-3 flex items-center gap-3 cursor-pointer hover:bg-slate-50"
              >
                <input
                  type="checkbox"
                  checked={done}
                  onChange={() => toggleCheck(item.id)}
                  className="w-4 h-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
                />
                <span className="text-xs font-medium text-slate-500 w-44 shrink-0">
                  {item.group}
                </span>
                <span
                  className={`text-sm ${
                    done ? 'line-through text-slate-400' : 'text-slate-900'
                  }`}
                >
                  {item.title}
                </span>
              </label>
            );
          })}
        </div>
      </section>
    </div>
  );
}
