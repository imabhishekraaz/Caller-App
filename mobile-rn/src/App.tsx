import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  SafeAreaView,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  attachManualRecordingAndQueue,
  registerAppRecoveryListener,
  startLeadLineCallFlow,
} from './index';
import { assertHttpsUrl } from './CallLogModule';
import { ConsentModal } from './ConsentModal';
import { DebugScreen } from './DebugScreen';
import { SetupScreen } from './SetupScreen';
import { getUploadQueue, processUploadQueue, UploadJob } from './UploadQueue';

type AppTab = 'leads' | 'queue' | 'setup' | 'debug';

interface LeadItem {
  id: string;
  name: string;
  company: string;
  phone: string;
  stage: string;
}

const DEFAULT_API_URL =
  'https://ais-pre-ewfnuxxhujczmdgsvcob3r-1036106808096.asia-southeast1.run.app';

export default function App() {
  const [apiBaseUrl, setApiBaseUrl] = useState(DEFAULT_API_URL);
  const [email, setEmail] = useState('rohan@leadline.io');
  const [password, setPassword] = useState('');
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [userName, setUserName] = useState<string>('');
  const [consentSeen, setConsentSeen] = useState(false);
  const [showConsent, setShowConsent] = useState(false);
  const [pendingLead, setPendingLead] = useState<LeadItem | null>(null);

  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<AppTab>('leads');
  const [leads, setLeads] = useState<LeadItem[]>([]);
  const [queueJobs, setQueueJobs] = useState<UploadJob[]>([]);
  const [callStatuses, setCallStatuses] = useState<
    Record<string, { callId: string; status: string }>
  >({});

  useEffect(() => {
    if (!authToken) return;
    const stopRecovery = registerAppRecoveryListener(apiBaseUrl, authToken);
    void fetchLeads();
    void refreshQueue();
    const timer = setInterval(() => {
      void refreshQueue();
    }, 3000);
    return () => {
      stopRecovery();
      clearInterval(timer);
    };
  }, [authToken]);

  const handleLogin = async () => {
    setLoginError(null);
    setLoginBusy(true);
    try {
      const cleanUrl = apiBaseUrl.trim().replace(/\/+$/, '');
      assertHttpsUrl(cleanUrl);
      const res = await fetch(`${cleanUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email.trim(),
          password,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `Login failed (${res.status})`);
      }
      setApiBaseUrl(cleanUrl);
      setAuthToken(data.token);
      setUserName(data.user?.name || email);
      setConsentSeen(Boolean(data.user?.consentAcknowledgedAt));
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Unable to sign in');
    } finally {
      setLoginBusy(false);
    }
  };

  const fetchLeads = async () => {
    if (!authToken) return;
    try {
      const res = await fetch(`${apiBaseUrl}/api/leads`, {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (res.ok) {
        const data = await res.json();
        setLeads(data.leads || []);
      }
    } catch {
      // Offline resilient
    }
  };

  const refreshQueue = async () => {
    const jobs = await getUploadQueue();
    setQueueJobs(jobs);
  };

  const handlePressCall = async (lead: LeadItem) => {
    if (!authToken) return;
    if (!consentSeen) {
      setPendingLead(lead);
      setShowConsent(true);
      return;
    }
    await launchCall(lead);
  };

  const handleAcknowledgeConsent = async () => {
    if (!authToken) return;
    setShowConsent(false);
    setConsentSeen(true);
    try {
      await fetch(`${apiBaseUrl}/api/users/consent`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      });
    } catch {
      // Non-blocking
    }
    if (pendingLead) {
      const lead = pendingLead;
      setPendingLead(null);
      await launchCall(lead);
    }
  };

  const launchCall = async (lead: LeadItem) => {
    if (!authToken) return;
    const { callId } = await startLeadLineCallFlow({
      apiBaseUrl,
      authToken,
      leadId: lead.id,
      phone: lead.phone,
      onStatusChange: (status) => {
        setCallStatuses((prev) => ({
          ...prev,
          [lead.id]: { callId, status },
        }));
        void refreshQueue();
      },
    });
    setCallStatuses((prev) => ({
      ...prev,
      [lead.id]: { callId, status: 'initiated' },
    }));
  };

  if (!authToken) {
    return (
      <SafeAreaView style={styles.authContainer}>
        <StatusBar barStyle="dark-content" backgroundColor="#f8fafc" />
        <View style={styles.authCard}>
          <Text style={styles.brandTitle}>LeadLine Android</Text>
          <Text style={styles.authSubtitle}>
            Connect to your LeadLine MongoDB backend over HTTPS
          </Text>

          <Text style={styles.label}>Server HTTPS URL</Text>
          <TextInput
            style={styles.input}
            value={apiBaseUrl}
            onChangeText={setApiBaseUrl}
            autoCapitalize="none"
            keyboardType="url"
          />

          <Text style={styles.label}>Executive Email</Text>
          <TextInput
            style={styles.input}
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            keyboardType="email-address"
          />

          <Text style={styles.label}>Passcode</Text>
          <TextInput
            style={styles.input}
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            placeholder="Enter admin/workspace passcode"
          />

          {loginError ? <Text style={styles.errorText}>{loginError}</Text> : null}

          <Pressable
            style={styles.primaryBtn}
            onPress={() => void handleLogin()}
            disabled={loginBusy}
          >
            {loginBusy ? (
              <ActivityIndicator color="#ffffff" />
            ) : (
              <Text style={styles.primaryBtnText}>Sign In</Text>
            )}
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar barStyle="dark-content" backgroundColor="#ffffff" />

      <View style={styles.topBar}>
        <View>
          <Text style={styles.topTitle}>LeadLine</Text>
          <Text style={styles.topSub}>{userName}</Text>
        </View>
        <Pressable onPress={() => setAuthToken(null)}>
          <Text style={styles.signOutText}>Sign Out</Text>
        </Pressable>
      </View>

      <View style={styles.tabRow}>
        {(['leads', 'queue', 'setup', 'debug'] as AppTab[]).map((tab) => (
          <Pressable
            key={tab}
            onPress={() => setActiveTab(tab)}
            style={[styles.tabBtn, activeTab === tab && styles.tabBtnActive]}
          >
            <Text
              style={[styles.tabText, activeTab === tab && styles.tabTextActive]}
            >
              {tab === 'leads'
                ? 'Leads'
                : tab === 'queue'
                ? `Uploads (${queueJobs.filter((q) => q.status !== 'uploaded').length})`
                : tab === 'setup'
                ? 'Setup'
                : 'Debug'}
            </Text>
          </Pressable>
        ))}
      </View>

      {activeTab === 'leads' && (
        <FlatList
          data={leads}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.listPad}
          renderItem={({ item }) => {
            const state = callStatuses[item.id];
            return (
              <View style={styles.card}>
                <View style={styles.leadRow}>
                  <View style={styles.leadInfo}>
                    <Text style={styles.leadName}>{item.name}</Text>
                    <Text style={styles.leadMeta}>
                      {item.company} · {item.phone}
                    </Text>
                    {state ? (
                      <Text style={styles.callStatusText}>
                        Status: {state.status}
                      </Text>
                    ) : null}
                  </View>
                  <Pressable
                    style={styles.callBtn}
                    onPress={() => void handlePressCall(item)}
                  >
                    <Text style={styles.callBtnText}>Call</Text>
                  </Pressable>
                </View>
                {state?.status === 'recording_missing' && (
                  <Pressable
                    style={styles.manualBtn}
                    onPress={() =>
                      void attachManualRecordingAndQueue({
                        apiBaseUrl,
                        authToken,
                        callId: state.callId,
                        durationSec: 0,
                      })
                    }
                  >
                    <Text style={styles.manualBtnText}>
                      Recording Missing — Pick File Manually
                    </Text>
                  </Pressable>
                )}
              </View>
            );
          }}
        />
      )}

      {activeTab === 'queue' && (
        <ScrollView contentContainerStyle={styles.listPad}>
          <Pressable
            style={[styles.primaryBtn, { marginBottom: 14 }]}
            onPress={() => void processUploadQueue(apiBaseUrl, authToken)}
          >
            <Text style={styles.primaryBtnText}>Retry Pending Uploads</Text>
          </Pressable>
          {queueJobs.map((job) => (
            <View key={job.queueId} style={styles.card}>
              <Text style={styles.leadName}>{job.fileName}</Text>
              <Text style={styles.leadMeta}>
                {job.status.toUpperCase()} · {job.uploadedChunks}/{job.totalChunks} chunks · matched by {job.matchedBy}
              </Text>
              {job.lastError ? (
                <Text style={styles.errorText}>{job.lastError}</Text>
              ) : null}
            </View>
          ))}
        </ScrollView>
      )}

      {activeTab === 'setup' && (
        <SetupScreen
          apiBaseUrl={apiBaseUrl}
          authToken={authToken}
          onRunTestCall={async () => {
            await fetchLeads();
            return true;
          }}
        />
      )}

      {activeTab === 'debug' && (
        <DebugScreen apiBaseUrl={apiBaseUrl} authToken={authToken} />
      )}

      <ConsentModal
        visible={showConsent}
        onAcknowledge={() => void handleAcknowledgeConsent()}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  authContainer: { flex: 1, backgroundColor: '#f8fafc', justifyContent: 'center', padding: 20 },
  authCard: {
    backgroundColor: '#ffffff',
    borderRadius: 12,
    padding: 20,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  brandTitle: { fontSize: 22, fontWeight: '700', color: '#0f172a' },
  authSubtitle: { fontSize: 13, color: '#64748b', marginTop: 4, marginBottom: 16 },
  label: { fontSize: 12, fontWeight: '600', color: '#334155', marginBottom: 4, marginTop: 10 },
  input: {
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: '#0f172a',
    backgroundColor: '#ffffff',
  },
  errorText: { color: '#dc2626', fontSize: 12, marginTop: 8 },
  primaryBtn: {
    backgroundColor: '#0f172a',
    borderRadius: 8,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: 16,
  },
  primaryBtnText: { color: '#ffffff', fontWeight: '600', fontSize: 14 },
  container: { flex: 1, backgroundColor: '#f8fafc' },
  topBar: {
    backgroundColor: '#ffffff',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  topTitle: { fontSize: 18, fontWeight: '700', color: '#0f172a' },
  topSub: { fontSize: 12, color: '#64748b' },
  signOutText: { fontSize: 12, fontWeight: '600', color: '#475569' },
  tabRow: {
    flexDirection: 'row',
    backgroundColor: '#ffffff',
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 8,
  },
  tabBtn: { paddingVertical: 6, paddingHorizontal: 12, borderRadius: 6 },
  tabBtnActive: { backgroundColor: '#0f172a' },
  tabText: { fontSize: 12, fontWeight: '600', color: '#475569' },
  tabTextActive: { color: '#ffffff' },
  listPad: { padding: 16, gap: 10 },
  card: {
    backgroundColor: '#ffffff',
    borderRadius: 10,
    padding: 14,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    marginBottom: 10,
  },
  leadRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  leadInfo: { flex: 1, paddingRight: 10 },
  leadName: { fontSize: 15, fontWeight: '600', color: '#0f172a' },
  leadMeta: { fontSize: 12, color: '#64748b', marginTop: 2 },
  callStatusText: { fontSize: 12, fontWeight: '600', color: '#16a34a', marginTop: 4 },
  callBtn: {
    backgroundColor: '#0f172a',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 8,
  },
  callBtnText: { color: '#ffffff', fontWeight: '600', fontSize: 13 },
  manualBtn: {
    marginTop: 10,
    paddingVertical: 8,
    paddingHorizontal: 12,
    backgroundColor: '#fef3c7',
    borderRadius: 6,
    alignItems: 'center',
  },
  manualBtnText: { color: '#92400e', fontSize: 12, fontWeight: '600' },
});
