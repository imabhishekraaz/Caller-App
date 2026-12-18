import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  KeyRound,
  Plus,
  RefreshCw,
  ShieldAlert,
  Smartphone,
  UserCheck,
  UserPlus,
  UserX,
} from 'lucide-react';
import type {
  BrandKey,
  DeviceDiagnosticLog,
  Lead,
  UserProfile,
} from '../types/callRecording.ts';
import { leadlineApi } from '../lib/apiClient.ts';

interface TeamLeadsViewProps {
  token: string;
  users: UserProfile[];
  leads: Lead[];
  onDataChanged: () => Promise<void>;
}

const BRAND_OPTIONS: Array<{ id: BrandKey; label: string }> = [
  { id: 'samsung', label: 'Samsung (One UI)' },
  { id: 'xiaomi', label: 'Xiaomi / Redmi / POCO' },
  { id: 'realme', label: 'Realme' },
  { id: 'oppo', label: 'Oppo' },
  { id: 'vivo', label: 'Vivo / iQOO' },
  { id: 'pixel', label: 'Google Pixel / Stock' },
];

const LEAD_STAGES: Lead['stage'][] = ['New', 'Qualified', 'Proposal', 'Negotiation'];

export function TeamLeadsView({
  token,
  users,
  leads,
  onDataChanged,
}: TeamLeadsViewProps) {
  const executives = users.filter((u) => u.role === 'executive');

  // Create Executive state
  const [execName, setExecName] = useState('');
  const [execEmail, setExecEmail] = useState('');
  const [execPassword, setExecPassword] = useState('');
  const [execBrand, setExecBrand] = useState<BrandKey>('samsung');
  const [execDeviceModel, setExecDeviceModel] = useState('');
  const [execAndroidVer, setExecAndroidVer] = useState<number>(14);
  const [creatingExec, setCreatingExec] = useState(false);

  // Inline password reset state
  const [resetTargetId, setResetTargetId] = useState<string | null>(null);
  const [resetPassword, setResetPassword] = useState('');
  const [updatingUserId, setUpdatingUserId] = useState<string | null>(null);

  // Create Lead state
  const [leadName, setLeadName] = useState('');
  const [leadCompany, setLeadCompany] = useState('');
  const [leadPhone, setLeadPhone] = useState('');
  const [leadStage, setLeadStage] = useState<Lead['stage']>('New');
  const [leadAssignedTo, setLeadAssignedTo] = useState<string>(executives[0]?.id || '');
  const [creatingLead, setCreatingLead] = useState(false);

  // Device Logs from MongoDB
  const [deviceLogs, setDeviceLogs] = useState<DeviceDiagnosticLog[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(true);

  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (!leadAssignedTo && executives.length > 0) {
      setLeadAssignedTo(executives[0].id);
    }
  }, [executives, leadAssignedTo]);

  const fetchLogs = async () => {
    setLoadingLogs(true);
    try {
      const res = await leadlineApi.getDeviceLogs(token);
      setDeviceLogs(res.logs);
    } catch {
      // ignore
    } finally {
      setLoadingLogs(false);
    }
  };

  useEffect(() => {
    void fetchLogs();
  }, [token]);

  const handleCreateExecutive = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setCreatingExec(true);
    try {
      const res = await leadlineApi.createUser(token, {
        name: execName.trim(),
        email: execEmail.trim().toLowerCase(),
        password: execPassword,
        phoneBrand: execBrand,
        deviceModel: execDeviceModel.trim() || 'Android Device',
        androidVersion: execAndroidVer,
      });
      setExecName('');
      setExecEmail('');
      setExecPassword('');
      setExecDeviceModel('');
      await onDataChanged();
      setFeedback({
        type: 'ok',
        text: `Call Executive ${res.user.name} (${res.user.email}) saved to MongoDB. They can sign in immediately.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to create executive.',
      });
    } finally {
      setCreatingExec(false);
    }
  };

  const handleSetPassword = async (userId: string) => {
    if (resetPassword.length < 6) {
      setFeedback({ type: 'err', text: 'Password must be at least 6 characters.' });
      return;
    }
    setFeedback(null);
    setUpdatingUserId(userId);
    try {
      const res = await leadlineApi.updateUser(token, userId, { password: resetPassword });
      setResetTargetId(null);
      setResetPassword('');
      await onDataChanged();
      setFeedback({
        type: 'ok',
        text: `Updated login password for ${res.user.name} (${res.user.email}).`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to update password.',
      });
    } finally {
      setUpdatingUserId(null);
    }
  };

  const handleToggleActive = async (user: UserProfile) => {
    setFeedback(null);
    setUpdatingUserId(user.id);
    try {
      const nextActive = user.active === false;
      const res = await leadlineApi.updateUser(token, user.id, { active: nextActive });
      await onDataChanged();
      setFeedback({
        type: 'ok',
        text: `${res.user.name} is now ${nextActive ? 'Active' : 'Deactivated'}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to update status.',
      });
    } finally {
      setUpdatingUserId(null);
    }
  };

  const handleCreateLead = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setCreatingLead(true);
    try {
      const res = await leadlineApi.createLead(token, {
        name: leadName.trim(),
        company: leadCompany.trim() || 'Direct Lead',
        phone: leadPhone.trim(),
        stage: leadStage,
        assignedTo: leadAssignedTo,
      });
      setLeadName('');
      setLeadCompany('');
      setLeadPhone('');
      await onDataChanged();
      setFeedback({
        type: 'ok',
        text: `Lead ${res.lead.name} saved to MongoDB and assigned.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to create lead.',
      });
    } finally {
      setCreatingLead(false);
    }
  };

  return (
    <div className="space-y-8">
      {feedback && (
        <div
          className={`px-4 py-3 text-xs rounded-md border flex items-center justify-between gap-4 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            onClick={() => setFeedback(null)}
            className="underline whitespace-nowrap shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Top Forms: Add Call Executive + Add & Assign Lead */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <section className="xl:col-span-6 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex items-center gap-2">
            <UserPlus className="w-4 h-4 text-slate-700" />
            <div>
              <h2 className="text-base font-semibold text-slate-900">Add Call Executive Account</h2>
              <p className="text-xs text-slate-500">
                Create executive credentials stored securely in MongoDB (salted scrypt hash)
              </p>
            </div>
          </div>

          <form onSubmit={(e) => void handleCreateExecutive(e)} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Full Name</label>
              <input
                type="text"
                required
                minLength={2}
                value={execName}
                onChange={(e) => setExecName(e.target.value)}
                placeholder="e.g. Amit Verma"
                className="w-full text-sm border border-slate-200 rounded-md px-3 py-1.5 text-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Login Email</label>
              <input
                type="email"
                required
                value={execEmail}
                onChange={(e) => setExecEmail(e.target.value)}
                placeholder="amit@leadline.io"
                className="w-full text-sm border border-slate-200 rounded-md px-3 py-1.5 text-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Password (min 6 chars)</label>
              <input
                type="password"
                required
                minLength={6}
                value={execPassword}
                onChange={(e) => setExecPassword(e.target.value)}
                placeholder="Set login password"
                className="w-full text-sm border border-slate-200 rounded-md px-3 py-1.5 text-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Android Brand</label>
              <select
                value={execBrand}
                onChange={(e) => setExecBrand(e.target.value as BrandKey)}
                className="w-full text-sm border border-slate-200 rounded-md px-2.5 py-1.5 bg-white text-slate-900"
              >
                {BRAND_OPTIONS.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Device Model</label>
              <input
                type="text"
                value={execDeviceModel}
                onChange={(e) => setExecDeviceModel(e.target.value)}
                placeholder="Galaxy A55 / Redmi Note 13"
                className="w-full text-sm border border-slate-200 rounded-md px-3 py-1.5 text-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Android Version</label>
              <select
                value={execAndroidVer}
                onChange={(e) => setExecAndroidVer(Number(e.target.value))}
                className="w-full text-sm border border-slate-200 rounded-md px-2.5 py-1.5 bg-white text-slate-900"
              >
                <option value={15}>Android 15</option>
                <option value={14}>Android 14</option>
                <option value={13}>Android 13</option>
                <option value={12}>Android 12</option>
                <option value={11}>Android 11</option>
              </select>
            </div>
            <div className="sm:col-span-2 pt-1">
              <button
                type="submit"
                disabled={creatingExec}
                className="px-4 py-2 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <UserPlus className="w-3.5 h-3.5" />
                {creatingExec ? 'Saving Executive...' : 'Create Call Executive'}
              </button>
            </div>
          </form>
        </section>

        <section className="xl:col-span-6 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Plus className="w-4 h-4 text-slate-700" />
            <div>
              <h2 className="text-base font-semibold text-slate-900">Create & Assign Lead</h2>
              <p className="text-xs text-slate-500">
                Executives only see leads assigned to their account
              </p>
            </div>
          </div>

          <form onSubmit={(e) => void handleCreateLead(e)} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Lead Name</label>
              <input
                type="text"
                required
                minLength={2}
                value={leadName}
                onChange={(e) => setLeadName(e.target.value)}
                placeholder="e.g. Suresh Raina"
                className="w-full text-sm border border-slate-200 rounded-md px-3 py-1.5 text-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Phone Number</label>
              <input
                type="tel"
                required
                minLength={7}
                value={leadPhone}
                onChange={(e) => setLeadPhone(e.target.value)}
                placeholder="+919876543210"
                className="w-full font-mono text-sm border border-slate-200 rounded-md px-3 py-1.5 text-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Company</label>
              <input
                type="text"
                value={leadCompany}
                onChange={(e) => setLeadCompany(e.target.value)}
                placeholder="Company Pvt Ltd"
                className="w-full text-sm border border-slate-200 rounded-md px-3 py-1.5 text-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Stage</label>
              <select
                value={leadStage}
                onChange={(e) => setLeadStage(e.target.value as Lead['stage'])}
                className="w-full text-sm border border-slate-200 rounded-md px-2.5 py-1.5 bg-white text-slate-900"
              >
                {LEAD_STAGES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Assign To Executive</label>
              <select
                required
                value={leadAssignedTo}
                onChange={(e) => setLeadAssignedTo(e.target.value)}
                className="w-full text-sm border border-slate-200 rounded-md px-2.5 py-1.5 bg-white text-slate-900"
              >
                {executives.map((ex) => (
                  <option key={ex.id} value={ex.id}>
                    {ex.name} ({ex.email})
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2 pt-1">
              <button
                type="submit"
                disabled={creatingLead || executives.length === 0}
                className="px-4 py-2 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                {creatingLead ? 'Saving Lead...' : 'Save & Assign Lead'}
              </button>
            </div>
          </form>
        </section>
      </div>

      {/* Call Executives Roster */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Call Executive Accounts ({executives.length})
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Set individual passwords so each executive logs in separately on web or Android
            </p>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                <th className="py-2.5 px-4">Executive</th>
                <th className="py-2.5 px-3">Device & Android</th>
                <th className="py-2.5 px-3">Login Password</th>
                <th className="py-2.5 px-3">Consent</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {executives.map((exec) => {
                const isActive = exec.active !== false;
                const isResetting = resetTargetId === exec.id;
                return (
                  <tr key={exec.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{exec.name}</div>
                      <div className="text-xs font-mono text-slate-500">{exec.email}</div>
                    </td>
                    <td className="py-3 px-3 text-xs text-slate-600 whitespace-nowrap">
                      {exec.phoneBrand.toUpperCase()} · {exec.deviceModel} (Android {exec.androidVersion})
                    </td>
                    <td className="py-3 px-3 text-xs whitespace-nowrap">
                      {exec.passwordConfigured ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Configured
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-amber-700 font-medium">
                          <ShieldAlert className="w-3.5 h-3.5" />
                          Not set yet
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-3 text-xs text-slate-600 whitespace-nowrap">
                      {exec.consentAcknowledgedAt
                        ? `Signed ${new Date(exec.consentAcknowledgedAt).toLocaleDateString()}`
                        : 'Pending'}
                    </td>
                    <td className="py-3 px-3 text-xs font-medium whitespace-nowrap">
                      <span className={isActive ? 'text-emerald-700' : 'text-red-700'}>
                        {isActive ? 'Active' : 'Deactivated'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      {isResetting ? (
                        <div className="inline-flex items-center gap-1.5">
                          <input
                            type="password"
                            minLength={6}
                            value={resetPassword}
                            onChange={(e) => setResetPassword(e.target.value)}
                            placeholder="New password (6+)"
                            className="w-36 text-xs border border-slate-300 rounded-md px-2 py-1 text-slate-900"
                          />
                          <button
                            onClick={() => void handleSetPassword(exec.id)}
                            disabled={updatingUserId === exec.id}
                            className="px-2.5 py-1 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800"
                          >
                            Save
                          </button>
                          <button
                            onClick={() => {
                              setResetTargetId(null);
                              setResetPassword('');
                            }}
                            className="px-2 py-1 text-xs text-slate-500 hover:text-slate-800"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <div className="inline-flex items-center gap-2">
                          <button
                            onClick={() => {
                              setResetTargetId(exec.id);
                              setResetPassword('');
                            }}
                            className="px-2.5 py-1 text-xs font-medium border border-slate-200 rounded-md text-slate-800 hover:bg-slate-100 inline-flex items-center gap-1"
                          >
                            <KeyRound className="w-3 h-3" />
                            {exec.passwordConfigured ? 'Reset Password' : 'Set Password'}
                          </button>
                          <button
                            onClick={() => void handleToggleActive(exec)}
                            disabled={updatingUserId === exec.id}
                            className="px-2.5 py-1 text-xs font-medium border border-slate-200 rounded-md text-slate-700 hover:bg-slate-100 inline-flex items-center gap-1"
                          >
                            {isActive ? (
                              <>
                                <UserX className="w-3 h-3 text-red-600" />
                                Deactivate
                              </>
                            ) : (
                              <>
                                <UserCheck className="w-3 h-3 text-emerald-600" />
                                Activate
                              </>
                            )}
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Assigned Leads Table */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200">
          <h2 className="text-base font-semibold text-slate-900">
            Assigned CRM Leads ({leads.length})
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                <th className="py-2.5 px-4">Lead</th>
                <th className="py-2.5 px-3">Company</th>
                <th className="py-2.5 px-3">Phone</th>
                <th className="py-2.5 px-3">Stage</th>
                <th className="py-2.5 px-4">Assigned Executive</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {leads.map((lead) => {
                const owner = users.find((u) => u.id === lead.assignedTo);
                return (
                  <tr key={lead.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4 font-medium text-slate-900">{lead.name}</td>
                    <td className="py-2.5 px-3 text-slate-600">{lead.company}</td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-xs text-slate-700">
                      {lead.phone}
                    </td>
                    <td className="py-2.5 px-3 text-xs font-medium text-slate-700">{lead.stage}</td>
                    <td className="py-2.5 px-4 text-xs text-slate-700">
                      {owner ? `${owner.name} (${owner.email})` : lead.assignedTo}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Persisted Device Diagnostic Logs */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <Smartphone className="w-4 h-4 text-slate-700" />
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Device Readiness & Diagnostic Logs
              </h2>
              <p className="text-xs text-slate-500">
                Reported by executive devices during setup verification and saved in MongoDB
              </p>
            </div>
          </div>
          <button
            onClick={() => void fetchLogs()}
            className="px-3 py-1.5 text-xs font-medium border border-slate-200 rounded-md text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>

        {loadingLogs ? (
          <div className="p-6 text-xs text-slate-500">Loading device logs...</div>
        ) : deviceLogs.length === 0 ? (
          <div className="p-6 text-xs text-slate-500">
            No device diagnostic checks logged yet. Executives can submit checks from the Setup tab on Android or Web.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-4">Executive</th>
                  <th className="py-2.5 px-3">Device</th>
                  <th className="py-2.5 px-3">Permissions</th>
                  <th className="py-2.5 px-3">Folder</th>
                  <th className="py-2.5 px-3">Auto-Record</th>
                  <th className="py-2.5 px-3">Battery</th>
                  <th className="py-2.5 px-3">Note</th>
                  <th className="py-2.5 px-4 text-right">Logged At</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {deviceLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4 font-medium text-slate-900">{log.userName}</td>
                    <td className="py-2.5 px-3 text-slate-600">
                      {log.phoneBrand.toUpperCase()} · {log.deviceModel}
                    </td>
                    <td className="py-2.5 px-3 font-medium">
                      <span className={log.permissionsOk ? 'text-emerald-700' : 'text-amber-700'}>
                        {log.permissionsOk ? 'Pass' : 'Missing'}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-medium">
                      <span className={log.folderReadable ? 'text-emerald-700' : 'text-amber-700'}>
                        {log.folderReadable ? 'Readable' : 'Blocked'}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-medium">
                      <span className={log.autoRecordActive ? 'text-emerald-700' : 'text-amber-700'}>
                        {log.autoRecordActive ? 'Verified' : 'Unverified'}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-medium">
                      <span className={log.batteryExempt ? 'text-emerald-700' : 'text-amber-700'}>
                        {log.batteryExempt ? 'Exempt' : 'Restricted'}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-slate-600 max-w-xs truncate">{log.note || '—'}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-500 whitespace-nowrap">
                      {new Date(log.createdAt).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
