import React, { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  Bug,
  Code2,
  Eye,
  EyeOff,
  LogOut,
  PhoneCall,
  Settings2,
  Shield,
  Users,
} from 'lucide-react';
import type {
  BrandFolderConfig,
  DeviceCallLogEntry,
  Lead,
  MatchResult,
  ScannedAudioFile,
  UserProfile,
  UserRole,
} from './types/callRecording.ts';
import { leadlineApi } from './lib/apiClient.ts';
import { AdminPanelView } from './components/AdminPanelView.tsx';
import { TeamLeadsView } from './components/TeamLeadsView.tsx';
import { ExecutiveSimulatorView } from './components/ExecutiveSimulatorView.tsx';
import { ExecutiveWorkspaceView } from './components/ExecutiveWorkspaceView.tsx';
import { SetupConfigView } from './components/SetupConfigView.tsx';
import { DebugInspectorView } from './components/DebugInspectorView.tsx';
import { CodeAndChecklistView } from './components/CodeAndChecklistView.tsx';

type NavTab = 'admin' | 'team' | 'simulator' | 'workspace' | 'setup' | 'debug' | 'code';

const ADMIN_NAV_ITEMS: Array<{
  id: NavTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'admin', label: 'Admin Panel', icon: BarChart3 },
  { id: 'team', label: 'Team & Leads', icon: Users },
  { id: 'simulator', label: 'Executive Dialer', icon: PhoneCall },
  { id: 'setup', label: 'Setup & Brands', icon: Settings2 },
  { id: 'debug', label: 'Debug Screen', icon: Bug },
  { id: 'code', label: 'RN Code & Tests', icon: Code2 },
];

const EXEC_NAV_ITEMS: Array<{
  id: NavTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'workspace', label: 'My Calls & Leads', icon: PhoneCall },
  { id: 'setup', label: 'Setup & Device', icon: Settings2 },
  { id: 'debug', label: 'Debug Screen', icon: Bug },
];

export default function App() {
  const [token, setToken] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [workspaceInitialized, setWorkspaceInitialized] = useState(true);
  const [envPasscodeConfigured, setEnvPasscodeConfigured] = useState(false);

  const [loginRole, setLoginRole] = useState<UserRole>('executive');
  const [emailInput, setEmailInput] = useState('');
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
      setActiveTab('admin');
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
      const email = loginRole === 'admin' ? 'admin@leadline.io' : emailInput.trim().toLowerCase();
      const res = await leadlineApi.login(passwordInput, email, loginRole);
      setToken(res.token);
      setCurrentUser(res.user);
      setActiveTab(res.user.role === 'admin' ? 'admin' : 'workspace');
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
    setPasswordInput('');
    setAuthError(null);
  };

  if (!authChecked) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm text-slate-600">
        Loading LeadLine Call Recording workspace...
      </div>
    );
  }

  if (!token || !currentUser) {
    const isAdminSetup = !workspaceInitialized;
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-7 space-y-6">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-slate-900">
              <Shield className="w-5 h-5" />
              <h1 className="text-xl font-semibold tracking-tight">LeadLine Call Recording</h1>
            </div>
            <p className="text-sm text-slate-600">
              {isAdminSetup
                ? 'Set an Admin password to initialize your LeadLine MongoDB workspace.'
                : loginRole === 'admin'
                ? envPasscodeConfigured
                  ? 'Sign in as Admin with your server passcode to view all calls, recordings, and team accounts.'
                  : 'Sign in as Admin to manage call executives, leads, and listen to all recordings.'
                : 'Sign in with your Call Executive email and password to view your assigned leads and calls.'}
            </p>
          </div>

          {!isAdminSetup && (
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-md">
              <button
                type="button"
                onClick={() => {
                  setLoginRole('executive');
                  setAuthError(null);
                }}
                className={`py-2 text-xs font-medium rounded-sm transition-colors ${
                  loginRole === 'executive'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Call Executive Login
              </button>
              <button
                type="button"
                onClick={() => {
                  setLoginRole('admin');
                  setAuthError(null);
                }}
                className={`py-2 text-xs font-medium rounded-sm transition-colors ${
                  loginRole === 'admin'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Admin Login
              </button>
            </div>
          )}

          {authError && (
            <div className="px-3.5 py-2.5 bg-red-50 border border-red-200 text-red-700 text-xs rounded-md">
              {authError}
            </div>
          )}

          <form
            onSubmit={isAdminSetup ? handleBootstrap : handleLogin}
            className="space-y-4"
          >
            {!isAdminSetup && loginRole === 'executive' && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Executive Email
                </label>
                <input
                  type="email"
                  required
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  placeholder="e.g. rohan@leadline.io"
                  className="w-full text-sm border border-slate-200 rounded-md px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                {isAdminSetup
                  ? 'Create Admin Password (min 6 characters)'
                  : loginRole === 'admin'
                  ? 'Admin Password / Passcode'
                  : 'Executive Password'}
              </label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={isAdminSetup ? 6 : undefined}
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  placeholder="Enter password..."
                  className="w-full text-sm border border-slate-200 rounded-md pl-3 pr-10 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((s) => !s)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={authSubmitting}
              className="w-full py-2.5 px-4 bg-slate-900 hover:bg-slate-800 text-white text-sm font-medium rounded-md transition-colors disabled:opacity-50"
            >
              {authSubmitting
                ? 'Verifying...'
                : isAdminSetup
                ? 'Claim Admin Workspace'
                : loginRole === 'admin'
                ? 'Sign In as Admin'
                : 'Sign In as Call Executive'}
            </button>
          </form>

          <div className="pt-4 border-t border-slate-100 text-xs text-slate-500">
            {loginRole === 'executive' && !isAdminSetup
              ? 'New executive? Ask your Admin to create your account and set your password under Team & Leads.'
              : 'All users, leads, calls, recordings, and device logs are stored persistently in MongoDB.'}
          </div>
        </div>
      </div>
    );
  }

  const isAdmin = currentUser.role === 'admin';
  const navItems = isAdmin ? ADMIN_NAV_ITEMS : EXEC_NAV_ITEMS;
  const activeNavLabel =
    navItems.find((n) => n.id === activeTab)?.label || (isAdmin ? 'Admin Panel' : 'My Calls & Leads');

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
      {/* Left Sidebar Navigation (240px) */}
      <aside className="w-full lg:w-60 bg-white border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col justify-between shrink-0">
        <div>
          <div className="h-14 px-5 border-b border-slate-200 flex items-center justify-between">
            <span className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
              LeadLine
            </span>
            <button
              onClick={handleSignOut}
              className="lg:hidden text-xs font-medium text-slate-600 hover:text-slate-900 inline-flex items-center gap-1"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
          <nav className="p-3 flex lg:flex-col gap-1 overflow-x-auto">
            {navItems.map((item) => {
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
            <div className="text-slate-500 truncate">
              {currentUser.email} · {isAdmin ? 'Admin' : 'Call Executive'}
            </div>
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
            {isAdmin ? (
              <button
                onClick={() => setActiveTab(activeTab === 'team' ? 'admin' : 'team')}
                className="px-4 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              >
                {activeTab === 'team' ? 'View Admin Panel' : 'Manage Team & Leads'}
              </button>
            ) : (
              <span className="text-xs text-slate-500 whitespace-nowrap">
                {currentUser.name} · Executive Scope
              </span>
            )}
          </div>
        </header>

        <main className="flex-1 p-6 lg:p-8 max-w-[1400px] w-full mx-auto">
          {isAdmin && activeTab === 'admin' && (
            <AdminPanelView
              key={`admin_${refreshTick}`}
              token={token}
              users={users}
              onJumpToSimulator={() => setActiveTab('simulator')}
            />
          )}

          {isAdmin && activeTab === 'team' && (
            <TeamLeadsView
              token={token}
              users={users}
              leads={leads}
              onDataChanged={() => loadWorkspaceData(token)}
            />
          )}

          {isAdmin && activeTab === 'simulator' && (
            <ExecutiveSimulatorView
              adminToken={token}
              users={users}
              leads={leads}
              brandConfigs={brandConfigs}
              onCallSynced={() => setRefreshTick((t) => t + 1)}
              onCaptureDebugSnapshot={(snap) => setDebugSnapshot(snap)}
            />
          )}

          {!isAdmin && activeTab === 'workspace' && (
            <ExecutiveWorkspaceView
              token={token}
              currentUser={currentUser}
              leads={leads}
              brandConfigs={brandConfigs}
              onUserUpdated={(updated) => setCurrentUser(updated)}
              onCaptureDebugSnapshot={(snap) => setDebugSnapshot(snap)}
            />
          )}

          {activeTab === 'setup' && (
            <SetupConfigView
              token={token}
              userRole={currentUser.role}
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

          {isAdmin && activeTab === 'code' && <CodeAndChecklistView />}
        </main>
      </div>
    </div>
  );
}
