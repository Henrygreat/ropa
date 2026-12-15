import React, { useEffect, useState } from 'react';
import { Lock, UserPlus } from 'lucide-react';
import { apiRequest, setCsrfToken } from '../api/client';

interface AuthGateProps {
  onAuthenticated: () => Promise<void>;
  onNavigatePath: (path: string) => void;
}

interface InvitePreview {
  email: string;
  role: string;
  canFinalApprove: boolean;
  canPublish: boolean;
  workspace: { id: string; name: string; industry: string };
  invitedBy: string;
  expiresAt: string;
  requiresPasswordSetup: boolean;
}

export const AuthGate: React.FC<AuthGateProps> = ({ onAuthenticated, onNavigatePath }) => {
  const params = new URLSearchParams(window.location.search);
  const initialInvite = params.get('invite') || '';

  const [inviteToken, setInviteToken] = useState(initialInvite);
  const [invitePreview, setInvitePreview] = useState<InvitePreview | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!inviteToken) {
      setInvitePreview(null);
      setInviteError(null);
      return;
    }
    apiRequest<InvitePreview>(`/api/invitations/${encodeURIComponent(inviteToken)}`)
      .then((data) => {
        setInvitePreview(data);
        setInviteError(null);
      })
      .catch((err) => {
        setInvitePreview(null);
        setInviteError(err instanceof Error ? err.message : 'Invalid invitation.');
      });
  }, [inviteToken]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await apiRequest<{ csrfToken: string }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      setCsrfToken(res.csrfToken);
      await onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleAcceptInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await apiRequest<{ csrfToken: string }>(
        `/api/invitations/${encodeURIComponent(inviteToken)}/accept`,
        {
          method: 'POST',
          body: JSON.stringify({
            name: name.trim() || undefined,
            password: password || undefined,
          }),
        }
      );
      setCsrfToken(res.csrfToken);
      window.history.replaceState({}, '', '/');
      await onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not accept invitation.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#08080A] text-white flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-[28px] bg-[#111115] border border-[#23232C] p-7 space-y-6 shadow-2xl">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-[#EE4216] to-[#B92808] flex items-center justify-center font-black text-base text-white shadow-lg shadow-[#EE4216]/30">
            RP
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-extrabold tracking-tight">Rupa by ENCIF</h1>
              <span className="px-2 py-0.5 rounded-full bg-[#1C1C24] border border-[#2D2D3A] text-[10px] font-bold text-[#4ADE80]">
                INVITE-ONLY
              </span>
            </div>
            <p className="text-xs text-zinc-400">
              Multi-Platform Social Studio · Role-Based Access
            </p>
          </div>
        </div>

        {inviteToken ? (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-[#F5C518] inline-flex items-center gap-1.5">
                <UserPlus className="w-4 h-4" /> Accept Workspace Invitation
              </span>
              <button
                type="button"
                onClick={() => {
                  setInviteToken('');
                  window.history.replaceState({}, '', '/');
                }}
                className="text-xs text-zinc-400 hover:text-white"
              >
                Back to sign in
              </button>
            </div>

            {inviteError ? (
              <div className="rounded-2xl bg-rose-500/15 border border-rose-500/35 p-4 text-xs text-rose-200">
                {inviteError}
              </div>
            ) : invitePreview ? (
              <form onSubmit={handleAcceptInvite} className="space-y-4">
                <div className="rounded-2xl bg-[#17171E] border border-[#282834] p-4 space-y-1 text-xs">
                  <p className="text-zinc-400">
                    Workspace:{' '}
                    <strong className="text-white">{invitePreview.workspace.name}</strong>
                  </p>
                  <p className="text-zinc-400">
                    Invited Email: <strong className="text-white">{invitePreview.email}</strong>
                  </p>
                  <p className="text-zinc-400">
                    Assigned Role:{' '}
                    <strong className="text-[#4ADE80]">
                      {invitePreview.role.replace(/_/g, ' ')}
                    </strong>
                  </p>
                  <p className="text-[11px] text-zinc-500">
                    Invited by {invitePreview.invitedBy} · Expires{' '}
                    {new Date(invitePreview.expiresAt).toLocaleString()}
                  </p>
                </div>

                {invitePreview.requiresPasswordSetup && (
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-zinc-400 mb-1">
                      Full Name
                    </label>
                    <input
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Your full name"
                      className="w-full rounded-xl bg-[#17171D] border border-[#292935] px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#EE4216]"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-[11px] font-bold uppercase text-zinc-400 mb-1">
                    {invitePreview.requiresPasswordSetup
                      ? 'Set Password (min 10 characters)'
                      : 'Confirm Existing Account Password'}
                  </label>
                  <input
                    required
                    type="password"
                    minLength={invitePreview.requiresPasswordSetup ? 10 : 1}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full rounded-xl bg-[#17171D] border border-[#292935] px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#EE4216]"
                  />
                </div>

                {error && (
                  <p className="text-xs text-rose-300 bg-rose-500/15 border border-rose-500/35 rounded-xl px-3 py-2">
                    {error}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-3 rounded-xl bg-[#4ADE80] hover:bg-[#3BD070] text-[#09090B] text-sm font-extrabold disabled:opacity-50"
                >
                  {busy ? 'Activating Account…' : 'Accept Invitation & Enter Rupa'}
                </button>
              </form>
            ) : (
              <p className="text-xs text-zinc-400">Verifying one-time invitation token…</p>
            )}
          </div>
        ) : (
          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-zinc-400 mb-1">
                Work Email
              </label>
              <input
                required
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@encif.co.uk"
                className="w-full rounded-xl bg-[#17171D] border border-[#292935] px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#EE4216]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-zinc-400 mb-1">
                Password
              </label>
              <input
                required
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••••••"
                className="w-full rounded-xl bg-[#17171D] border border-[#292935] px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#EE4216]"
              />
            </div>

            {error && (
              <p className="text-xs text-rose-300 bg-rose-500/15 border border-rose-500/35 rounded-xl px-3 py-2">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full inline-flex items-center justify-center gap-2 py-3 rounded-xl bg-[#EE4216] hover:bg-[#FF5226] text-white text-sm font-extrabold shadow-lg shadow-[#EE4216]/25 disabled:opacity-50"
            >
              <Lock className="w-4 h-4" />
              {busy ? 'Signing in…' : 'Sign In'}
            </button>
          </form>
        )}

        <div className="pt-4 border-t border-[#1F1F28] flex items-center justify-center gap-4 text-xs text-zinc-400">
          <a
            href="/terms"
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
              e.preventDefault();
              onNavigatePath('/terms');
            }}
            className="hover:text-white underline-offset-4 hover:underline transition-colors"
          >
            Terms of Service
          </a>
          <span className="text-zinc-700" aria-hidden="true">
            ·
          </span>
          <a
            href="/privacy"
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
              e.preventDefault();
              onNavigatePath('/privacy');
            }}
            className="hover:text-white underline-offset-4 hover:underline transition-colors"
          >
            Privacy Policy
          </a>
        </div>
      </div>
    </div>
  );
};
