import React, { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  DeviceCallLogEntry,
  queryRecentOutgoingCalls,
} from './CallLogModule';
import {
  BrandFolderConfig,
  detectDeviceBrand,
  syncBrandConfigsFromServer,
} from './BrandFolderConfig';
import {
  MatchResult,
  ScannedAudioFile,
  matchRecordingToCall,
  scanBrandFoldersForCall,
} from './RecordingMatcher';

interface DebugScreenProps {
  apiBaseUrl: string;
  authToken: string;
}

export function DebugScreen({ apiBaseUrl, authToken }: DebugScreenProps) {
  const [callLogs, setCallLogs] = useState<DeviceCallLogEntry[]>([]);
  const [files, setFiles] = useState<ScannedAudioFile[]>([]);
  const [matchResults, setMatchResults] = useState<Array<{ call: DeviceCallLogEntry; match: MatchResult }>>([]);
  const [activeBrand, setActiveBrand] = useState<BrandFolderConfig | null>(null);

  const runScan = async () => {
    const sinceMs = Date.now() - 24 * 3600 * 1000;
    const brandKey = detectDeviceBrand();
    const configs = await syncBrandConfigsFromServer(apiBaseUrl, authToken);
    const config = configs.find((c) => c.brand === brandKey) || configs[0];
    setActiveBrand(config);

    const logs = await queryRecentOutgoingCalls(sinceMs);
    const scannedFiles = await scanBrandFoldersForCall(config, sinceMs);
    setCallLogs(logs);
    setFiles(scannedFiles);

    const computed = logs.slice(0, 10).map((call) => ({
      call,
      match: matchRecordingToCall(
        {
          phone: call.phoneNumber,
          startedAtMs: call.startedAtMs,
          endedAtMs: call.startedAtMs + call.durationSec * 1000,
          durationSec: call.durationSec,
        },
        scannedFiles
      ),
    }));
    setMatchResults(computed);
  };

  useEffect(() => {
    void runScan();
  }, []);

  return (
    <ScrollView style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>OEM Recording Debug Inspector</Text>
        <Pressable style={styles.refreshBtn} onPress={() => void runScan()}>
          <Text style={styles.refreshText}>Rescan Device</Text>
        </Pressable>
      </View>

      <Text style={styles.meta}>
        Brand: {activeBrand?.label || '-'} · Paths: {activeBrand?.paths.join(', ') || '-'}
      </Text>

      <Text style={styles.sectionTitle}>1. Detected Call Log Entries ({callLogs.length})</Text>
      {callLogs.map((log) => (
        <View key={log.id} style={styles.card}>
          <Text style={styles.mono}>
            {log.phoneNumber} ({log.normalizedNumber}) · {log.durationSec}s
          </Text>
          <Text style={styles.muted}>{new Date(log.startedAtMs).toLocaleString()}</Text>
        </View>
      ))}

      <Text style={styles.sectionTitle}>2. Scanned Folder Audio Files ({files.length})</Text>
      {files.map((file) => (
        <View key={file.id} style={styles.card}>
          <Text style={styles.mono}>{file.name}</Text>
          <Text style={styles.muted}>
            {(file.sizeBytes / 1024).toFixed(1)} KB · {file.durationSec}s ·{' '}
            {new Date(file.mtimeMs).toLocaleTimeString()}
          </Text>
        </View>
      ))}

      <Text style={styles.sectionTitle}>3. Match Results</Text>
      {matchResults.map(({ call, match }) => (
        <View key={call.id} style={styles.card}>
          <Text style={styles.mono}>
            {call.phoneNumber} → {match.matched ? `MATCHED (${match.matchedBy})` : 'MISSING'}
          </Text>
          <Text style={styles.muted}>{match.confidenceNote}</Text>
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc', padding: 16 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { fontSize: 18, fontWeight: '700', color: '#0f172a' },
  refreshBtn: { backgroundColor: '#0f172a', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 6 },
  refreshText: { color: '#ffffff', fontSize: 12, fontWeight: '600' },
  meta: { fontSize: 12, color: '#64748b', marginVertical: 10 },
  sectionTitle: { fontSize: 14, fontWeight: '700', color: '#0f172a', marginTop: 14, marginBottom: 8 },
  card: {
    backgroundColor: '#ffffff',
    padding: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    marginBottom: 8,
  },
  mono: { fontSize: 12, fontWeight: '600', color: '#0f172a' },
  muted: { fontSize: 11, color: '#64748b', marginTop: 2 },
});
