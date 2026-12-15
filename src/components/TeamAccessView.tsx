import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  ClipboardCopy,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react';
import { apiRequest, EffectivePermissions, WorkspaceRole } from '../api/client';

interface TeamMemberRow {
  id: string;
  userId: string;
  email: string;
  name: string;
  systemRole: string;
  role: WorkspaceRole;
  canFinalApprove: boolean;
  canPublish: boolean;
  createdAt: string;
}

interface InvitationRow {
  id: string;
  email: string;
  role: WorkspaceRole;
  canFinalApprove: boolean;
  canPublish: boolean;
  invitedBy: string;
  expiresAt: string;
  status: 'pending' | 'accepted' | 'revoked' | 'expired';
}

interface TeamAccessViewProps {
  workspaceId: string;
  workspaceName: string;
  permissions: EffectivePermissions;
  onNotify: (msg: string) => void;
}

export const TeamAccessView: React.FC<TeamAccessViewProps> = ({
  workspaceId,
  workspaceName,
  permissions,
  onNotify,
}) => {
  const canManageTeam = Boolean(permissions.capabilities['team:manage']);
  const [members, setMembers] = useState<TeamMemberRow[]>([]);
  const [invitations, setInvitations] = useState<InvitationRow[]>([]);
  const [loading, setLoading] = useState(false);

  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<WorkspaceRole>('CLIENT_REVIEWER');
  const [canFinalApprove, setCanFinalApprove] = useState(false);
  const [canPublish, setCanPublish] = useState(false);
  const [expiresInHours, setExpiresInHours] = useState(72);
  const [createdInviteUrl, setCreatedInviteUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const loadTeam = useCallback(async () => {
    if (!canManageTeam) return;
    setLoading(true);
    try {
      const data = await apiRequest<{
        members: TeamMemberRow[];
        invitations: InvitationRow[];
      }>(`/api/workspaces/${workspaceId}/team`);
      setMembers(data.members);
      setInvitations(data.invitations);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load team members.');
    } finally {
      setLoading(false);
    }
  }, [canManageTeam, workspaceId, onNotify]);

  useEffect(() => {
    loadTeam();
  }, [loadTeam]);

  const handleCreateInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiRequest<{ inviteUrl: string }>(
        `/api/workspaces/${workspaceId}/invitations`,
        {
          method: 'POST',
          body: JSON.stringify({
            email: inviteEmail.trim(),
            role: inviteRole,
            canFinalApprove: inviteRole === 'ACCOUNT_MANAGER' ? canFinalApprove : inviteRole === 'ENCIF_ADMIN',
            canPublish: inviteRole === 'ACCOUNT_MANAGER' ? canPublish : inviteRole === 'ENCIF_ADMIN',
            expiresInHours,
          }),
        }
      );
      setCreatedInviteUrl(res.inviteUrl);
      setInviteEmail('');
      onNotify('Created one-time expiring workspace invitation.');
      await loadTeam();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not create invitation.');
    }
  };

  const handleRevokeInvite = async (invitationId: string) => {
    try {
      await apiRequest(`/api/workspaces/${workspaceId}/invitations/${invitationId}/revoke`, {
        method: 'POST',
      });
      onNotify('Invitation revoked.');
      await loadTeam();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not revoke invitation.');
    }
  };

  const handleUpdateMember = async (
    member: TeamMemberRow,
    patch: { role?: WorkspaceRole; canFinalApprove?: boolean; canPublish?: boolean }
  ) => {
    try {
      const role = patch.role ?? member.role;
      await apiRequest(`/api/workspaces/${workspaceId}/members/${member.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          role,
          canFinalApprove:
            role === 'ENCIF_ADMIN'
              ? true
              : role === 'ACCOUNT_MANAGER'
              ? patch.canFinalApprove ?? member.canFinalApprove
              : false,
          canPublish:
            role === 'ENCIF_ADMIN'
              ? true
              : role === 'ACCOUNT_MANAGER'
              ? patch.canPublish ?? member.canPublish
              : false,
        }),
      });
      onNotify(`Updated permissions for ${member.email}.`);
      await loadTeam();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update member.');
    }
  };

  const handleRemoveMember = async (member: TeamMemberRow) => {
    try {
      await apiRequest(`/api/workspaces/${workspaceId}/members/${member.id}`, {
        method: 'DELETE',
      });
      onNotify(`Removed ${member.email} from ${workspaceName}.`);
      await loadTeam();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not remove member.');
    }
  };

  if (!canManageTeam) {
    return (
      <div className="rounded-[24px] bg-[#111115] border border-[#22222B] p-6 space-y-3">
        <div className="flex items-center gap-2 text-[#F5C518]">
          <ShieldAlert className="w-5 h-5" />
          <h2 className="text-base font-extrabold text-white">
            Settings → Team & Access (ENCIF Admin Only)
          </h2>
        </div>
        <p className="text-xs text-zinc-400">
          Your current role in <strong className="text-white">{workspaceName}</strong> is{' '}
          <strong className="text-white">{permissions.role.replace(/_/g, ' ')}</strong>.
          Only ENCIF admins can invite members, assign roles, or grant final approval and publishing permissions.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="rounded-[22px] bg-[#111115] border border-[#22222B] p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <span className="px-2.5 py-0.5 rounded-full bg-[#4ADE80]/15 border border-[#4ADE80]/30 text-[#4ADE80] text-[11px] font-bold">
            SETTINGS → TEAM & ACCESS · SERVER-ENFORCED RBAC
          </span>
          <h2 className="mt-1.5 text-xl font-extrabold text-white flex items-center gap-2">
            <Users className="w-5 h-5 text-[#EE4216]" />
            {workspaceName} — Members & One-Time Invitations
          </h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            Invite-only workspace access. Invite tokens are hashed with SHA-256 in PostgreSQL and expire automatically.
          </p>
        </div>
      </div>

      {/* Create One-Time Invitation Form */}
      <form
        onSubmit={handleCreateInvite}
        className="rounded-[22px] bg-[#111115] border border-[#22222B] p-5 space-y-4"
      >
        <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
          <UserPlus className="w-4 h-4 text-[#F5C518]" />
          Create One-Time Expiring Invitation
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <div className="md:col-span-2">
            <label className="block text-[10px] font-bold uppercase text-zinc-400 mb-1">
              Invitee Email
            </label>
            <input
              required
              type="email"
              placeholder="reviewer@clientbrand.co.uk"
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              className="w-full rounded-xl bg-[#17171D] border border-[#282834] px-3 py-2 text-xs text-white"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-zinc-400 mb-1">
              Workspace Role
            </label>
            <select
              value={inviteRole}
              onChange={(e) => setInviteRole(e.target.value as WorkspaceRole)}
              className="w-full rounded-xl bg-[#17171D] border border-[#282834] px-3 py-2 text-xs font-semibold text-white"
            >
              <option value="CLIENT_REVIEWER">Client Reviewer</option>
              <option value="ACCOUNT_MANAGER">Account Manager</option>
              <option value="ENCIF_ADMIN">ENCIF Admin</option>
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-zinc-400 mb-1">
              Expiry (Hours)
            </label>
            <input
              type="number"
              min={1}
              max={168}
              value={expiresInHours}
              onChange={(e) => setExpiresInHours(Number(e.target.value))}
              className="w-full rounded-xl bg-[#17171D] border border-[#282834] px-3 py-2 text-xs text-white"
            />
          </div>
        </div>

        {inviteRole === 'ACCOUNT_MANAGER' && (
          <div className="flex flex-wrap items-center gap-5 rounded-xl bg-[#16161D] border border-[#252530] px-4 py-3 text-xs">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={canFinalApprove}
                onChange={(e) => setCanFinalApprove(e.target.checked)}
                className="rounded border-zinc-600"
              />
              <span className="font-semibold text-zinc-200">
                Grant Final Approval permission in this workspace
              </span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={canPublish}
                onChange={(e) => setCanPublish(e.target.checked)}
                className="rounded border-zinc-600"
              />
              <span className="font-semibold text-zinc-200">
                Grant Queue / Publishing permission in this workspace
              </span>
            </label>
          </div>
        )}

        <div className="flex items-center justify-between gap-3">
          <p className="text-[11px] text-zinc-400">
            Client Reviewers can upload media, review drafts, comment, and request changes — final approval, publishing, integrations, and team management are blocked server-side.
          </p>
          <button
            type="submit"
            className="px-4 py-2 rounded-xl bg-[#EE4216] hover:bg-[#FF5226] text-white text-xs font-extrabold shrink-0"
          >
            Generate Invite Link
          </button>
        </div>

        {createdInviteUrl && (
          <div className="rounded-xl bg-[#4ADE80]/10 border border-[#4ADE80]/35 p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-bold text-[#4ADE80]">
                One-time invitation link (shown once — copy now):
              </p>
              <code className="text-xs font-mono text-white break-all">{createdInviteUrl}</code>
            </div>
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(createdInviteUrl);
                } catch {
                  // ignore
                }
                setCopied(true);
                setTimeout(() => setCopied(false), 1800);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1A1A22] border border-white/15 text-xs font-bold text-white"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-[#4ADE80]" /> : <ClipboardCopy className="w-3.5 h-3.5" />}
              {copied ? 'Copied' : 'Copy Link'}
            </button>
          </div>
        )}
      </form>

      {/* Members Table */}
      <div className="rounded-[22px] bg-[#111115] border border-[#22222B] p-5 space-y-3">
        <h3 className="text-sm font-extrabold text-white">
          Workspace Members ({members.length}) {loading && '· Loading…'}
        </h3>
        <div className="space-y-2.5">
          {members.map((m) => (
            <div
              key={m.id}
              className="rounded-2xl bg-[#16161C] border border-[#252530] p-4 flex flex-wrap items-center justify-between gap-3"
            >
              <div>
                <p className="text-sm font-bold text-white">{m.name}</p>
                <p className="text-xs text-zinc-400">{m.email}</p>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <select
                  value={m.role}
                  onChange={(e) =>
                    handleUpdateMember(m, { role: e.target.value as WorkspaceRole })
                  }
                  className="rounded-xl bg-[#101014] border border-[#2C2C3A] px-3 py-1.5 text-xs font-bold text-white"
                >
                  <option value="ENCIF_ADMIN">ENCIF Admin</option>
                  <option value="ACCOUNT_MANAGER">Account Manager</option>
                  <option value="CLIENT_REVIEWER">Client Reviewer</option>
                </select>

                {m.role === 'ACCOUNT_MANAGER' && (
                  <>
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-zinc-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={m.canFinalApprove}
                        onChange={(e) =>
                          handleUpdateMember(m, { canFinalApprove: e.target.checked })
                        }
                      />
                      Final Approve
                    </label>
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-zinc-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={m.canPublish}
                        onChange={(e) =>
                          handleUpdateMember(m, { canPublish: e.target.checked })
                        }
                      />
                      Publish
                    </label>
                  </>
                )}

                {m.role === 'ENCIF_ADMIN' && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#4ADE80]">
                    <ShieldCheck className="w-3.5 h-3.5" /> Full Admin
                  </span>
                )}

                <button
                  type="button"
                  onClick={() => handleRemoveMember(m)}
                  className="p-2 rounded-lg bg-[#1F1F28] hover:bg-rose-500/20 text-zinc-400 hover:text-rose-300"
                  title="Remove from workspace"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Invitations History */}
      <div className="rounded-[22px] bg-[#111115] border border-[#22222B] p-5 space-y-3">
        <h3 className="text-sm font-extrabold text-white">
          Invitation Ledger ({invitations.length})
        </h3>
        {invitations.length === 0 ? (
          <p className="text-xs text-zinc-400">No invitations sent for this workspace yet.</p>
        ) : (
          <div className="space-y-2">
            {invitations.map((inv) => (
              <div
                key={inv.id}
                className="rounded-xl bg-[#16161C] border border-[#252530] p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div>
                  <p className="font-bold text-white">
                    {inv.email}{' '}
                    <span className="text-zinc-400 font-normal">
                      · {inv.role.replace(/_/g, ' ')}
                    </span>
                  </p>
                  <p className="text-[11px] text-zinc-500">
                    Invited by {inv.invitedBy} · Expires {new Date(inv.expiresAt).toLocaleString()}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                      inv.status === 'pending'
                        ? 'bg-[#F5C518]/15 text-[#F5C518]'
                        : inv.status === 'accepted'
                        ? 'bg-[#4ADE80]/15 text-[#4ADE80]'
                        : 'bg-zinc-800 text-zinc-400'
                    }`}
                  >
                    {inv.status}
                  </span>
                  {inv.status === 'pending' && (
                    <button
                      type="button"
                      onClick={() => handleRevokeInvite(inv.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 text-[11px] font-bold"
                    >
                      <XCircle className="w-3 h-3" /> Revoke
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
