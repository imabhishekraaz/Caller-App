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

type UserRole = 'admin' | 'executive';
type AppTab = 'admin' | 'leads' | 'calls' | 'queue' | 'setup' | 'debug';

interface LeadItem {
  id: string;
  name: string;
  company: string;
  phone: string;
  stage: string;
  assignedTo?: string;
}

interface CallItem {
  id: string;
  lead_name: string;
  user_name: string;
  phone: string;
  duration_sec: number;
  status: string;
  matched_by: string | null;
  started_at: string;
}

interface AdminMetrics {
  totals: {
    totalCalls: number;
    callsToday: number;
    recordingsFound: number;
    recordingsMissing: number;
    uploaded: number;
  };
  executives: Array<{
    userId: string;
    userName: string;
    deviceModel: string;
    callsToday: number;
    totalCalls: number;
    recordingsFound: number;
    recordingsMissing: number;
    matchRatePct: number;
  }>;
}

const DEFAULT_API_URL =
  'https://ais-pre-ewfnuxxhujczmdgsvcob3r-1036106808096.asia-southeast1.run.app';

export default function App() {
  const [apiBaseUrl, setApiBaseUrl] = useState(DEFAULT_API_URL);
  const [loginRole, setLoginRole] = useState<UserRole>('executive');
  const [email, setEmail] = useState('rohan@leadline.io');
  const [password, setPassword] = useState('');
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [userName, setUserName] = useState<string>('');
  const [userRole, setUserRole] = useState<UserRole>('executive');
  const [consentSeen, setConsentSeen] = useState(false);
  const [showConsent, setShowConsent] = useState(false);
  const [pendingLead, setPendingLead] = useState<LeadItem | null>(null);

  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<AppTab>('leads');
  const [leads, setLeads] = useState<LeadItem[]>([]);
  const [calls, setCalls] = useState<CallItem[]>([]);
  const [adminMetrics, setAdminMetrics] = useState<AdminMetrics | null>(null);
  const [queueJobs, setQueueJobs] = useState<UploadJob[]>([]);
  const [callStatuses, setCallStatuses] = useState<
    Record<string, { callId: string; status: string }>
  >({});

  useEffect(() => {
    if (!authToken) return;
    const stopRecovery = registerAppRecoveryListener(apiBaseUrl, authToken);
    void refreshServerData();
    void refreshQueue();
    const timer = setInterval(() => {
      void refreshQueue();
    }, 3000);
    return () => {
      stopRecovery();
      clearInterval(timer);
    };
  }, [authToken, userRole]);

  const handleLogin = async () => {
    setLoginError(null);
    setLoginBusy(true);
    try {
      const cleanUrl = apiBaseUrl.trim().replace(/\/+$/, '');
      assertHttpsUrl(cleanUrl);
      const loginEmail =
        loginRole === 'admin' ? 'admin@leadline.io' : email.trim().toLowerCase();
      const res = await fetch(`${cleanUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: loginEmail,
          password,
          role: loginRole,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `Login failed (${res.status})`);
      }
      const resolvedRole: UserRole =
        data.user?.role === 'admin' ? 'admin' : 'executive';
      setApiBaseUrl(cleanUrl);
      setUserRole(resolvedRole);
      setUserName(data.user?.name || loginEmail);
      setConsentSeen(Boolean(data.user?.consentAcknowledgedAt));
      setActiveTab(resolvedRole === 'admin' ? 'admin' : 'leads');
      setPassword('');
      setAuthToken(data.token);
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Unable to sign in');
    } finally {
      setLoginBusy(false);
    }
  };

  const refreshServerData = async () => {
    if (!authToken) return;
    try {
      const headers = { Authorization: `Bearer ${authToken}` };
      const [leadsRes, callsRes] = await Promise.all([
        fetch(`${apiBaseUrl}/api/leads`, { headers }),
        fetch(`${apiBaseUrl}/api/calls`, { headers }),
      ]);
      if (leadsRes.ok) {
        const lData = await leadsRes.json();
        setLeads(lData.leads || []);
      }
      if (callsRes.ok) {
        const cData = await callsRes.json();
        setCalls(cData.calls || []);
      }
      if (userRole === 'admin') {
        const mRes = await fetch(`${apiBaseUrl}/api/admin/metrics`, { headers });
        if (mRes.ok) {
          setAdminMetrics((await mRes.json()) as AdminMetrics);
        }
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
        void refreshServerData();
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
        <ScrollView contentContainerStyle={styles.authScroll}>
          <View style={styles.authCard}>
            <Text style={styles.brandTitle}>LeadLine Android</Text>
            <Text style={styles.authSubtitle}>
              Separate Executive & Admin login synced with MongoDB
            </Text>

            <View style={styles.roleSwitch}>
              <Pressable
                style={[
                  styles.roleBtn,
                  loginRole === 'executive' && styles.roleBtnActive,
                ]}
                onPress={() => {
                  setLoginRole('executive');
                  setLoginError(null);
                }}
              >
                <Text
                  style={[
                    styles.roleBtnText,
                    loginRole === 'executive' && styles.roleBtnTextActive,
                  ]}
                >
                  Call Executive
                </Text>
              </Pressable>
              <Pressable
                style={[
                  styles.roleBtn,
                  loginRole === 'admin' && styles.roleBtnActive,
                ]}
                onPress={() => {
                  setLoginRole('admin');
                  setLoginError(null);
                }}
              >
                <Text
                  style={[
                    styles.roleBtnText,
                    loginRole === 'admin' && styles.roleBtnTextActive,
                  ]}
                >
                  Admin
                </Text>
              </Pressable>
            </View>

            <Text style={styles.label}>Server HTTPS URL</Text>
            <TextInput
              style={styles.input}
              value={apiBaseUrl}
              onChangeText={setApiBaseUrl}
              autoCapitalize="none"
              keyboardType="url"
            />

            {loginRole === 'executive' && (
              <>
                <Text style={styles.label}>Executive Email</Text>
                <TextInput
                  style={styles.input}
                  value={email}
                  onChangeText={setEmail}
                  autoCapitalize="none"
                  keyboardType="email-address"
                  placeholder="executive@leadline.io"
                />
              </>
            )}

            <Text style={styles.label}>
              {loginRole === 'admin' ? 'Admin Passcode / Password' : 'Executive Password'}
            </Text>
            <TextInput
              style={styles.input}
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              placeholder={
                loginRole === 'admin'
                  ? 'Enter admin password'
                  : 'Enter your executive password'
              }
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
                <Text style={styles.primaryBtnText}>
                  {loginRole === 'admin' ? 'Sign In as Admin' : 'Sign In as Executive'}
                </Text>
              )}
            </Pressable>
          </View>
        </ScrollView>
      </SafeAreaView>
    );
  }

  const tabs: AppTab[] =
    userRole === 'admin'
      ? ['admin', 'leads', 'calls', 'queue', 'setup', 'debug']
      : ['leads', 'calls', 'queue', 'setup', 'debug'];

  const pendingUploads = queueJobs.filter((q) => q.status !== 'uploaded').length;

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar barStyle="dark-content" backgroundColor="#ffffff" />

      <View style={styles.topBar}>
        <View>
          <Text style={styles.topTitle}>LeadLine</Text>
          <Text style={styles.topSub}>
            {userName} · {userRole === 'admin' ? 'Admin' : 'Call Executive'}
          </Text>
        </View>
        <Pressable
          onPress={() => {
            setAuthToken(null);
            setLeads([]);
            setCalls([]);
            setAdminMetrics(null);
          }}
        >
          <Text style={styles.signOutText}>Sign Out</Text>
        </Pressable>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.tabScroll}
        contentContainerStyle={styles.tabRow}
      >
        {tabs.map((tab) => (
          <Pressable
            key={tab}
            onPress={() => setActiveTab(tab)}
            style={[styles.tabBtn, activeTab === tab && styles.tabBtnActive]}
          >
            <Text
              style={[styles.tabText, activeTab === tab && styles.tabTextActive]}
            >
              {tab === 'admin'
                ? 'Admin'
                : tab === 'leads'
                ? 'Leads'
                : tab === 'calls'
                ? 'Calls'
                : tab === 'queue'
                ? `Uploads (${pendingUploads})`
                : tab === 'setup'
                ? 'Setup'
                : 'Debug'}
            </Text>
          </Pressable>
        ))}
      </ScrollView>

      {activeTab === 'admin' && userRole === 'admin' && (
        <ScrollView contentContainerStyle={styles.listPad}>
          <Pressable
            style={[styles.primaryBtn, { marginTop: 0, marginBottom: 14 }]}
            onPress={() => void refreshServerData()}
          >
            <Text style={styles.primaryBtnText}>Refresh All Admin Data</Text>
          </Pressable>

          {adminMetrics && (
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>Workspace Totals</Text>
              <Text style={styles.leadMeta}>
                Calls Today: {adminMetrics.totals.callsToday} · Total Calls:{' '}
                {adminMetrics.totals.totalCalls}
              </Text>
              <Text style={styles.leadMeta}>
                Found: {adminMetrics.totals.recordingsFound} · Missing:{' '}
                {adminMetrics.totals.recordingsMissing} · Uploaded:{' '}
                {adminMetrics.totals.uploaded}
              </Text>
            </View>
          )}

          <Text style={styles.sectionHeader}>All Call Executives</Text>
          {(adminMetrics?.executives || []).map((ex) => (
            <View key={ex.userId} style={styles.card}>
              <Text style={styles.leadName}>{ex.userName}</Text>
              <Text style={styles.leadMeta}>
                {ex.deviceModel} · Today: {ex.callsToday} · Total: {ex.totalCalls} · Found:{' '}
                {ex.recordingsFound} · Match: {ex.matchRatePct}%
              </Text>
            </View>
          ))}
        </ScrollView>
      )}

      {activeTab === 'leads' && (
        <FlatList
          data={leads}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.listPad}
          ListEmptyComponent={
            <Text style={styles.emptyText}>No leads assigned yet.</Text>
          }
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

      {activeTab === 'calls' && (
        <FlatList
          data={calls}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.listPad}
          ListEmptyComponent={
            <Text style={styles.emptyText}>No calls recorded yet.</Text>
          }
          renderItem={({ item }) => (
            <View style={styles.card}>
              <Text style={styles.leadName}>{item.lead_name}</Text>
              <Text style={styles.leadMeta}>
                {item.phone} · {item.duration_sec}s · {item.status.toUpperCase()}
                {item.matched_by ? ` (${item.matched_by})` : ''}
              </Text>
              <Text style={styles.leadMeta}>
                By {item.user_name} · {new Date(item.started_at).toLocaleString()}
              </Text>
            </View>
          )}
        />
      )}

      {activeTab === 'queue' && (
        <ScrollView contentContainerStyle={styles.listPad}>
          <Pressable
            style={[styles.primaryBtn, { marginTop: 0, marginBottom: 14 }]}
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
            await refreshServerData();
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
  authContainer: { flex: 1, backgroundColor: '#f8fafc' },
  authScroll: { flexGrow: 1, justifyContent: 'center', padding: 20 },
  authCard: {
    backgroundColor: '#ffffff',
    borderRadius: 12,
    padding: 20,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  brandTitle: { fontSize: 22, fontWeight: '700', color: '#0f172a' },
  authSubtitle: { fontSize: 13, color: '#64748b', marginTop: 4, marginBottom: 14 },
  roleSwitch: {
    flexDirection: 'row',
    backgroundColor: '#f1f5f9',
    borderRadius: 8,
    padding: 4,
    marginBottom: 8,
  },
  roleBtn: { flex: 1, paddingVertical: 8, alignItems: 'center', borderRadius: 6 },
  roleBtnActive: { backgroundColor: '#0f172a' },
  roleBtnText: { fontSize: 13, fontWeight: '600', color: '#475569' },
  roleBtnTextActive: { color: '#ffffff' },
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
  tabScroll: {
    maxHeight: 50,
    backgroundColor: '#ffffff',
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
  },
  tabRow: {
    flexDirection: 'row',
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 8,
    alignItems: 'center',
  },
  tabBtn: { paddingVertical: 6, paddingHorizontal: 12, borderRadius: 6 },
  tabBtnActive: { backgroundColor: '#0f172a' },
  tabText: { fontSize: 12, fontWeight: '600', color: '#475569' },
  tabTextActive: { color: '#ffffff' },
  listPad: { padding: 16, gap: 10 },
  sectionTitle: { fontSize: 15, fontWeight: '700', color: '#0f172a', marginBottom: 4 },
  sectionHeader: { fontSize: 13, fontWeight: '700', color: '#334155', marginBottom: 8 },
  emptyText: { textAlign: 'center', color: '#64748b', fontSize: 13, marginTop: 24 },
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
