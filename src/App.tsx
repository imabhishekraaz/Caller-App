import React, { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  Bug,
  Code2,
  LogOut,
  PhoneCall,
  Settings2,
  Shield,
} from 'lucide-react';
import type {
  BrandFolderConfig,
  DeviceCallLogEntry,
  Lead,
  MatchResult,
  ScannedAudioFile,
  UserProfile,
} from './types/callRecording.ts';
import { leadlineApi } from './lib/apiClient.ts';
import { AdminPanelView } from './components/AdminPanelView.tsx';
import { ExecutiveSimulatorView } from './components/ExecutiveSimulatorView.tsx';
import { SetupConfigView } from './components/SetupConfigView.tsx';
import { DebugInspectorView } from './components/DebugInspectorView.tsx';
import { CodeAndChecklistView } from './components/CodeAndChecklistView.tsx';

type NavTab = 'admin' | 'simulator' | 'setup' | 'debug' | 'code';

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'admin', label: 'Admin Panel', icon: BarChart3 },
  { id: 'simulator', label: 'Executive Dialer', icon: PhoneCall },
  { id: 'setup', label: 'Setup & Brands', icon: Settings2 },
  { id: 'debug', label: 'Debug Screen', icon: Bug },
  { id: 'code', label: 'RN Code & Tests', icon: Code2 },
];

export default function App() {
  const [token, setToken] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [workspaceInitialized, setWorkspaceInitialized] = useState(true);
  const [envPasscodeConfigured, setEnvPasscodeConfigured] = useState(false);

  const [passwordInput, setPasswordInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authSubmitting, setAuthSubmitting] = useState(false);

  const [activeTab, setActiveTab] = useState<NavTab>('admin');
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [brandConfigs, setBrandConfigs] = useState<BrandFolderConfig[]>([]);
  const [refreshTick, setRefreshTick] = useState(0);

  const [debugSnapshot, setDebugSnapshot] = useState<{
    callLogs: DeviceCallLogEntry[];
    folderFiles: ScannedAudioFile[];
    lastMatch: MatchResult | null;
    brandConfig: BrandFolderConfig;
  } | null>(null);

  useEffect(() => {
    leadlineApi
      .authStatus(null)
      .then((res) => {
        setWorkspaceInitialized(res.initialized);
        setEnvPasscodeConfigured(res.envPasscodeConfigured);
      })
      .catch(() => {})
      .finally(() => setAuthChecked(true));
  }, []);

  const loadWorkspaceData = useCallback(async (authToken: string) => {
    const [uRes, lRes, bRes] = await Promise.all([
      leadlineApi.getUsers(authToken),
      leadlineApi.getLeads(authToken),
      leadlineApi.getBrandConfigs(authToken),
    ]);
    setUsers(uRes.users);
    setLeads(lRes.leads);
    setBrandConfigs(bRes.brands);
  }, []);

  useEffect(() => {
    if (!token) return;
    void loadWorkspaceData(token);
  }, [token, loadWorkspaceData]);

  const handleBootstrap = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthSubmitting(true);
    try {
      const res = await leadlineApi.bootstrapAdmin(passwordInput);
      setToken(res.token);
      setCurrentUser(res.user);
      setWorkspaceInitialized(true);
      setPasswordInput('');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Setup failed.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthSubmitting(true);
    try {
      const res = await leadlineApi.login(passwordInput, 'admin@leadline.io');
      setToken(res.token);
      setCurrentUser(res.user);
      setPasswordInput('');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign in failed.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleSignOut = () => {
    setToken(null);
    setCurrentUser(null);
    setUsers([]);
    setLeads([]);
  };

  if (!authChecked) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm text-slate-600">
        Loading LeadLine Call Recording workspace...
      </div>
    );
  }

  if (!token || !currentUser) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-7 space-y-6">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-slate-900">
              <Shield className="w-5 h-5" />
              <h1 className="text-xl font-semibold tracking-tight">LeadLine Call Recording</h1>
            </div>
            <p className="text-sm text-slate-600">
              {!workspaceInitialized
                ? 'Set an admin password to initialize the LeadLine operations console and Android device sync APIs.'
                : envPasscodeConfigured
                ? 'Enter your configured server admin passcode to access call recordings and executive metrics.'
                : 'Sign in with your workspace admin password to access recordings and executive tools.'}
            </p>
          </div>

          {authError && (
            <div className="px-3.5 py-2.5 bg-red-50 border border-red-200 text-red-700 text-xs rounded-md">
              {authError}
            </div>
          )}

          <form
            onSubmit={!workspaceInitialized ? handleBootstrap : handleLogin}
            className="space-y-4"
          >
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                {!workspaceInitialized ? 'Create Admin Password (min 6 characters)' : 'Admin Password'}
              </label>
              <input
                type="password"
                required
                minLength={6}
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                placeholder="Enter password..."
                className="w-full text-sm border border-slate-200 rounded-md px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
              />
            </div>
            <button
              type="submit"
              disabled={authSubmitting}
              className="w-full py-2.5 px-4 bg-slate-900 hover:bg-slate-800 text-white text-sm font-medium rounded-md transition-colors disabled:opacity-50"
            >
              {authSubmitting
                ? 'Verifying...'
                : !workspaceInitialized
                ? 'Claim Admin Workspace'
                : 'Sign In'}
            </button>
          </form>

          <div className="pt-4 border-t border-slate-100 text-xs text-slate-500">
            Owner & Admin access control is enforced server-side on every recording stream and upload endpoint.
          </div>
        </div>
      </div>
    );
  }

  const activeNavLabel = NAV_ITEMS.find((n) => n.id === activeTab)?.label || 'Admin Panel';

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
      {/* Left Sidebar Navigation (240px) */}
      <aside className="w-full lg:w-60 bg-white border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col justify-between shrink-0">
        <div>
          <div className="h-14 px-5 border-b border-slate-200 flex items-center">
            <span className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
              LeadLine
            </span>
          </div>
          <nav className="p-3 flex lg:flex-col gap-1 overflow-x-auto">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setActiveTab(item.id)}
                  className={`flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    isActive
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="hidden lg:block p-4 border-t border-slate-200 space-y-3">
          <div className="text-xs">
            <div className="font-medium text-slate-900">{currentUser.name}</div>
            <div className="text-slate-500">{currentUser.email} · Admin</div>
          </div>
          <button
            onClick={handleSignOut}
            className="w-full py-1.5 px-3 text-xs font-medium border border-slate-200 rounded-md text-slate-700 hover:bg-slate-50 inline-flex items-center justify-center gap-1.5"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Strict 3-Zone Top Header */}
        <header className="h-14 bg-white border-b border-slate-200 px-6 flex items-center justify-between gap-8 shrink-0">
          <div className="text-sm font-medium text-slate-600 whitespace-nowrap truncate">
            LeadLine <span className="mx-1.5 text-slate-300">/</span>{' '}
            <span className="text-slate-900 font-semibold">{activeNavLabel}</span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              onClick={() => setActiveTab(activeTab === 'simulator' ? 'admin' : 'simulator')}
              className="px-4 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              {activeTab === 'simulator' ? 'View Admin Panel' : 'Open Executive Dialer'}
            </button>
          </div>
        </header>

        <main className="flex-1 p-6 lg:p-8 max-w-[1400px] w-full mx-auto">
          {activeTab === 'admin' && (
            <AdminPanelView
              key={`admin_${refreshTick}`}
              token={token}
              users={users}
              onJumpToSimulator={() => setActiveTab('simulator')}
            />
          )}

          {activeTab === 'simulator' && (
            <ExecutiveSimulatorView
              adminToken={token}
              users={users}
              leads={leads}
              brandConfigs={brandConfigs}
              onCallSynced={() => setRefreshTick((t) => t + 1)}
              onCaptureDebugSnapshot={(snap) => setDebugSnapshot(snap)}
            />
          )}

          {activeTab === 'setup' && (
            <SetupConfigView
              token={token}
              brandConfigs={brandConfigs}
              onConfigsUpdated={(updated) => setBrandConfigs(updated)}
            />
          )}

          {activeTab === 'debug' && (
            <DebugInspectorView
              brandConfigs={brandConfigs}
              capturedSnapshot={debugSnapshot}
            />
          )}

          {activeTab === 'code' && <CodeAndChecklistView />}
        </main>
      </div>
    </div>
  );
}
