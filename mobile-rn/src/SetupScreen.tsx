import React, { useEffect, useState } from 'react';
import {
  NativeModules,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { requestCallRecordingPermissions } from './CallLogModule';
import {
  BrandFolderConfig,
  detectDeviceBrand,
  syncBrandConfigsFromServer,
} from './BrandFolderConfig';

const { LeadLineCallRecording } = NativeModules;

interface SetupScreenProps {
  apiBaseUrl: string;
  authToken: string;
  onRunTestCall: () => Promise<boolean>;
}

export function SetupScreen({
  apiBaseUrl,
  authToken,
  onRunTestCall,
}: SetupScreenProps) {
  const [brandConfig, setBrandConfig] = useState<BrandFolderConfig | null>(null);
  const [permissionsOk, setPermissionsOk] = useState(false);
  const [folderReadable, setFolderReadable] = useState(false);
  const [batteryExempt, setBatteryExempt] = useState(false);
  const [autoRecordVerified, setAutoRecordVerified] = useState(false);
  const [testCallDetected, setTestCallDetected] = useState(false);
  const [syncStatus, setSyncStatus] = useState<string | null>(null);

  const postDiagnosticsToServer = async (payload: {
    permissionsOk: boolean;
    folderReadable: boolean;
    autoRecordActive: boolean;
    batteryExempt: boolean;
    note: string;
  }) => {
    try {
      const res = await fetch(`${apiBaseUrl}/api/device-logs`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${authToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        setSyncStatus('Diagnostics saved to MongoDB');
      }
    } catch {
      // Offline resilient
    }
  };

  const runDiagnostics = async () => {
    const brand = detectDeviceBrand();
    const configs = await syncBrandConfigsFromServer(apiBaseUrl, authToken);
    const active = configs.find((c) => c.brand === brand) || configs[0];
    setBrandConfig(active);

    const perms = await requestCallRecordingPermissions();
    const permsOk =
      perms.callLog && perms.phoneState && perms.callPhone && perms.audioStorage;
    setPermissionsOk(permsOk);

    const exempt = Boolean(
      await LeadLineCallRecording.isIgnoringBatteryOptimizations()
    );
    setBatteryExempt(exempt);

    let readable = false;
    let hasRecordings = false;
    for (const folder of active.paths) {
      const check = await LeadLineCallRecording.checkFolderReadable(folder);
      if (check.canRead) {
        readable = true;
        if (check.fileCount > 0) hasRecordings = true;
      }
    }
    setFolderReadable(readable);
    setAutoRecordVerified(hasRecordings);

    await postDiagnosticsToServer({
      permissionsOk: permsOk,
      folderReadable: readable,
      autoRecordActive: hasRecordings,
      batteryExempt: exempt,
      note: `Android device check (${active.label})`,
    });
  };

  useEffect(() => {
    void runDiagnostics();
  }, []);

  return (
    <ScrollView style={styles.container}>
      <Text style={styles.heading}>Call Recording Device Setup</Text>
      <Text style={styles.subtext}>
        Detected Brand: {brandConfig?.label || 'Checking...'}
      </Text>
      {syncStatus ? <Text style={styles.syncText}>{syncStatus}</Text> : null}

      <View style={styles.section}>
        <CheckRow label="1. Android Permissions (Call Log, Phone State, Audio)" ok={permissionsOk} />
        <CheckRow label="2. Recording Folder Readable" ok={folderReadable} />
        <CheckRow label="3. Auto-Record Active (Existing files detected)" ok={autoRecordVerified} />
        <CheckRow label="4. Battery Optimization Excluded" ok={batteryExempt} />
        <CheckRow label="5. Test Call Detected" ok={testCallDetected} />
      </View>

      <View style={styles.actions}>
        <Pressable style={styles.btnPrimary} onPress={() => void runDiagnostics()}>
          <Text style={styles.btnPrimaryText}>Re-check Device</Text>
        </Pressable>
        {!batteryExempt && (
          <Pressable
            style={styles.btnSecondary}
            onPress={() => void LeadLineCallRecording.requestIgnoreBatteryOptimizations()}
          >
            <Text style={styles.btnSecondaryText}>Exclude Battery Optimization</Text>
          </Pressable>
        )}
        <Pressable
          style={styles.btnSecondary}
          onPress={async () => {
            const ok = await onRunTestCall();
            setTestCallDetected(ok);
            await postDiagnosticsToServer({
              permissionsOk,
              folderReadable,
              autoRecordActive: autoRecordVerified,
              batteryExempt,
              note: ok ? 'Test call verified on Android device' : 'Test call pending',
            });
          }}
        >
          <Text style={styles.btnSecondaryText}>Verify Test Call Detection</Text>
        </Pressable>
      </View>

      {brandConfig && (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Brand Setup Steps</Text>
          {brandConfig.setupSteps.map((step, i) => (
            <Text key={i} style={styles.step}>
              {i + 1}. {step}
            </Text>
          ))}
        </View>
      )}
    </ScrollView>
  );
}

function CheckRow({ label, ok }: { label: string; ok: boolean }) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={[styles.rowStatus, { color: ok ? '#16a34a' : '#d97706' }]}>
        {ok ? 'PASS' : 'ACTION NEEDED'}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc', padding: 16 },
  heading: { fontSize: 20, fontWeight: '700', color: '#0f172a' },
  subtext: { fontSize: 13, color: '#64748b', marginTop: 4, marginBottom: 8 },
  syncText: { fontSize: 12, fontWeight: '600', color: '#16a34a', marginBottom: 12 },
  section: {
    backgroundColor: '#ffffff',
    borderRadius: 10,
    padding: 14,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    marginBottom: 14,
  },
  sectionTitle: { fontSize: 14, fontWeight: '700', color: '#0f172a', marginBottom: 8 },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
  },
  rowLabel: { fontSize: 13, color: '#0f172a', flex: 1, paddingRight: 8 },
  rowStatus: { fontSize: 12, fontWeight: '700' },
  actions: { gap: 10, marginBottom: 16 },
  btnPrimary: {
    backgroundColor: '#0f172a',
    paddingVertical: 12,
    borderRadius: 8,
    alignItems: 'center',
  },
  btnPrimaryText: { color: '#ffffff', fontWeight: '600' },
  btnSecondary: {
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#cbd5e1',
    paddingVertical: 11,
    borderRadius: 8,
    alignItems: 'center',
  },
  btnSecondaryText: { color: '#0f172a', fontWeight: '600' },
  step: { fontSize: 13, color: '#334155', marginBottom: 6, lineHeight: 19 },
});
