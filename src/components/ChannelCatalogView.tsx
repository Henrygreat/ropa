import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ExternalLink,
  Link2,
  Plus,
  Power,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  ApiChannelStatus,
  apiRequest,
  ConnectionState,
  EffectivePermissions,
} from '../api/client';
import { ConnectionStatePill, EligibilityPill, PlatformBadge } from './PlatformGlyph';

interface ChannelCatalogViewProps {
  workspaceId: string;
  workspaceName: string;
  permissions: EffectivePermissions;
  onRefreshSnapshot: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export const ChannelCatalogView: React.FC<ChannelCatalogViewProps> = ({
  workspaceId,
  workspaceName,
  permissions,
  onRefreshSnapshot,
  onNotify,
}) => {
  const [channels, setChannels] = useState<ApiChannelStatus[]>([]);
  const [loading, setLoading] = useState(true);
  const [manualModalPlatform, setManualModalPlatform] = useState<ApiChannelStatus | null>(null);
  const [manualName, setManualName] = useState('');
  const [manualHandle, setManualHandle] = useState('');
  const [manualType, setManualType] = useState('Manual Destination');
  const [busyId, setBusyId] = useState<string | null>(null);

  const canAddManual = Boolean(permissions.capabilities['integrations:manage_manual_destinations']);
  const canConnectOAuth = Boolean(permissions.capabilities['integrations:manage_live_oauth']);
  const canToggleAuto = Boolean(permissions.capabilities['integrations:toggle_auto_publish']);

  const loadChannels = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiRequest<{ channels: ApiChannelStatus[] }>(
        `/api/workspaces/${workspaceId}/channels/status`
      );
      setChannels(data.channels);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load channel status.');
    } finally {
      setLoading(false);
    }
  }, [workspaceId, onNotify]);

  useEffect(() => {
    loadChannels();
  }, [loadChannels]);

  const handleStartOAuth = async (channel: ApiChannelStatus) => {
    setBusyId(channel.platformId);
    try {
      const res = await apiRequest<{ authorizeUrl: string }>(
        `/api/workspaces/${workspaceId}/oauth/${channel.slug}/start`,
        { method: 'POST' }
      );
      window.location.href = res.authorizeUrl;
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to start OAuth connection.');
    } finally {
      setBusyId(null);
    }
  };

  const handleAddManual = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualModalPlatform || !manualName.trim()) return;
    setBusyId('manual-submit');
    try {
      await apiRequest(`/api/workspaces/${workspaceId}/accounts/manual`, {
        method: 'POST',
        body: JSON.stringify({
          platformId: manualModalPlatform.platformId,
          displayName: manualName.trim(),
          handle: manualHandle.trim(),
          accountType: manualType.trim(),
        }),
      });
      setManualModalPlatform(null);
      setManualName('');
      setManualHandle('');
      onNotify(`Added manual destination on ${manualModalPlatform.name} (Manual Only).`);
      await Promise.all([loadChannels(), onRefreshSnapshot()]);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add manual destination.');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleAutoPublish = async (accountId: string, nextEnabled: boolean) => {
    setBusyId(accountId);
    try {
      await apiRequest(`/api/workspaces/${workspaceId}/accounts/${accountId}/auto-publish`, {
        method: 'PATCH',
        body: JSON.stringify({ autoPublishEnabled: nextEnabled }),
      });
      onNotify(
        nextEnabled
          ? 'Auto-publishing enabled by ENCIF admin for this verified account.'
          : 'Auto-publishing disabled for this account.'
      );
      await Promise.all([loadChannels(), onRefreshSnapshot()]);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not change auto-publish state.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteAccount = async (accountId: string) => {
    setBusyId(accountId);
    try {
      await apiRequest(`/api/workspaces/${workspaceId}/accounts/${accountId}`, {
        method: 'DELETE',
      });
      onNotify('Removed destination from workspace.');
      await Promise.all([loadChannels(), onRefreshSnapshot()]);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to remove destination.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="rounded-[22px] bg-[#111115] border border-[#22222B] p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <span className="px-2.5 py-0.5 rounded-full bg-[#F5C518]/15 border border-[#F5C518]/35 text-[#F5C518] text-[11px] font-bold">
            11-CHANNEL ADAPTER CATALOG · HONEST PROVIDER STATES
          </span>
          <h2 className="mt-1.5 text-xl font-extrabold text-white">
            Channels & Verified Connections — {workspaceName}
          </h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            Accounts show verified backend state (<strong>Demo</strong>, <strong>Disconnected</strong>, <strong>Connected</strong>, or <strong>Manual Only</strong>) separately from publishing eligibility. Auto-publishing remains OFF until an ENCIF admin enables it on a verified account.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <ConnectionStatePill state="CONNECTED" />
          <ConnectionStatePill state="MANUAL_ONLY" />
          <ConnectionStatePill state="DISCONNECTED" />
          <ConnectionStatePill state="DEMO" />
        </div>
      </div>

      {/* Add Manual Destination Inline Form */}
      {manualModalPlatform && (
        <form
          onSubmit={handleAddManual}
          className="rounded-2xl bg-[#17171F] border border-[#F5C518]/50 p-4 flex flex-wrap items-end gap-3"
        >
          <div className="flex items-center gap-2 mr-2">
            <PlatformBadge platformId={manualModalPlatform.platformId} size="sm" showName />
            <ConnectionStatePill state="MANUAL_ONLY" />
          </div>
          <div className="flex-1 min-w-[180px]">
            <label className="block text-[10px] font-bold uppercase text-zinc-400 mb-1">
              Destination Name
            </label>
            <input
              required
              value={manualName}
              onChange={(e) => setManualName(e.target.value)}
              placeholder={`e.g. ${workspaceName} ${manualModalPlatform.name}`}
              className="w-full rounded-xl bg-[#101014] border border-[#2B2B38] px-3 py-2 text-xs text-white"
            />
          </div>
          <div className="w-44">
            <label className="block text-[10px] font-bold uppercase text-zinc-400 mb-1">
              Handle / Page
            </label>
            <input
              value={manualHandle}
              onChange={(e) => setManualHandle(e.target.value)}
              placeholder="@handle"
              className="w-full rounded-xl bg-[#101014] border border-[#2B2B38] px-3 py-2 text-xs text-white"
            />
          </div>
          <div className="w-44">
            <label className="block text-[10px] font-bold uppercase text-zinc-400 mb-1">
              Account Label
            </label>
            <input
              value={manualType}
              onChange={(e) => setManualType(e.target.value)}
              className="w-full rounded-xl bg-[#101014] border border-[#2B2B38] px-3 py-2 text-xs text-white"
            />
          </div>
          <button
            type="submit"
            disabled={busyId === 'manual-submit'}
            className="px-4 py-2 rounded-xl bg-[#F5C518] hover:bg-[#FACC15] text-[#09090B] text-xs font-extrabold"
          >
            Save Manual Destination
          </button>
          <button
            type="button"
            onClick={() => setManualModalPlatform(null)}
            className="px-3 py-2 rounded-xl bg-[#22222C] text-zinc-300 text-xs font-bold"
          >
            Cancel
          </button>
        </form>
      )}

      {loading ? (
        <div className="rounded-[22px] bg-[#111115] border border-[#22222B] p-8 text-center text-xs text-zinc-400">
          Loading verified channel status from PostgreSQL…
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {channels.map((ch) => {
            const cardState: ConnectionState = ch.accounts.some(
              (a) => a.connectionState === 'CONNECTED'
            )
              ? 'CONNECTED'
              : ch.accounts.some((a) => a.connectionState === 'DEMO')
              ? 'DEMO'
              : ch.accounts.some((a) => a.connectionState === 'MANUAL_ONLY')
              ? 'MANUAL_ONLY'
              : 'DISCONNECTED';

            return (
              <div
                key={ch.platformId}
                className="rounded-[22px] bg-[#111115] border border-[#22222B] p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-3">
                      <PlatformBadge platformId={ch.platformId} size="md" />
                      <div>
                        <h3 className="text-sm font-extrabold text-white">{ch.name}</h3>
                        <a
                          href={ch.officialDocsUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[10px] text-zinc-400 hover:text-[#F5C518]"
                        >
                          Official API Docs <ExternalLink className="w-2.5 h-2.5" />
                        </a>
                      </div>
                    </div>
                    <ConnectionStatePill state={cardState} />
                  </div>

                  {/* Provider Requirement & Blocker Box */}
                  <div className="rounded-xl bg-[#16161C] border border-[#24242F] p-3 space-y-2 text-[11px]">
                    <p className="text-zinc-300 leading-snug">{ch.accountRequirementNote}</p>
                    <div className="flex flex-wrap gap-1">
                      {Array.from(
                        new Set([
                          ...ch.requiredPublishScopes,
                          ...(ch.requiredInsightsScopes || []),
                        ])
                      ).map((s) => (
                        <span
                          key={s}
                          className="px-1.5 py-0.5 rounded bg-[#101014] border border-[#262632] text-[10px] font-mono text-zinc-400"
                        >
                          {s.replace('https://www.googleapis.com/auth/', '')}
                        </span>
                      ))}
                    </div>
                    {ch.blockerReason && (
                      <div className="rounded-lg bg-[#EE4216]/10 border border-[#EE4216]/30 px-2.5 py-1.5 text-[10px] text-[#FF8968] flex items-start gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>{ch.blockerReason}</span>
                      </div>
                    )}
                    {ch.supportsOAuthFlow && (
                      <p className="text-[10px] text-zinc-500 font-mono truncate" title={ch.callbackUrl}>
                        Callback: {ch.callbackUrl}
                      </p>
                    )}
                  </div>

                  {/* Persisted Workspace Accounts */}
                  <div className="space-y-2">
                    {ch.accounts.length === 0 ? (
                      <p className="text-[11px] text-zinc-500 italic">
                        No connected account or manual destination configured yet.
                      </p>
                    ) : (
                      ch.accounts.map((acc) => (
                        <div
                          key={acc.id}
                          className="rounded-xl bg-[#17171E] border border-[#262632] p-3 space-y-2"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-white truncate">
                                {acc.displayName}
                              </p>
                              <p className="text-[10px] text-zinc-400 truncate">
                                {acc.accountType} · {acc.handle}
                              </p>
                            </div>
                            <ConnectionStatePill state={acc.connectionState} />
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[10px] text-zinc-500">Eligibility:</span>
                            <EligibilityPill
                              eligible={acc.eligibility.eligibleForAutoPublish}
                              label={acc.eligibility.statusLabel}
                            />
                          </div>

                          {acc.eligibility.reasons.length > 0 && (
                            <p className="text-[10px] text-zinc-400 leading-snug">
                              {acc.eligibility.reasons[0]}
                            </p>
                          )}

                          {acc.connectionState === 'CONNECTED' &&
                            acc.insightsEligibility?.supported && (
                              <div
                                className={`rounded-lg px-2.5 py-1.5 text-[10px] border space-y-1 ${
                                  acc.insightsEligibility.eligibleForInsights
                                    ? 'bg-[#4ADE80]/10 border-[#4ADE80]/25 text-[#86EFAC]'
                                    : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
                                }`}
                              >
                                <p className="font-bold">
                                  {acc.insightsEligibility.eligibleForInsights
                                    ? 'Analytics Insights: Ready'
                                    : `Analytics Missing: ${
                                        acc.insightsEligibility.missingPermissions.join(', ') ||
                                        'Reconnect needed'
                                      }`}
                                </p>
                                {!acc.insightsEligibility.eligibleForInsights &&
                                  acc.insightsEligibility.reason && (
                                    <p className="text-[10px] text-zinc-300 leading-snug">
                                      {acc.insightsEligibility.reason}
                                    </p>
                                  )}
                              </div>
                            )}

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                            {canToggleAuto && acc.connectionState === 'CONNECTED' && (
                              <button
                                type="button"
                                disabled={busyId === acc.id}
                                onClick={() =>
                                  handleToggleAutoPublish(acc.id, !acc.autoPublishEnabled)
                                }
                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-bold border ${
                                  acc.autoPublishEnabled
                                    ? 'bg-[#4ADE80]/15 border-[#4ADE80]/35 text-[#4ADE80]'
                                    : 'bg-[#1F1F29] border-[#313140] text-zinc-200 hover:bg-[#2A2A38]'
                                }`}
                              >
                                <Power className="w-3 h-3" />
                                {acc.autoPublishEnabled
                                  ? 'Auto-Publish ON'
                                  : 'Enable Auto-Publish'}
                              </button>
                            )}
                            {canConnectOAuth &&
                              ch.supportsOAuthFlow &&
                              ch.configured &&
                              acc.connectionState === 'CONNECTED' &&
                              acc.insightsEligibility?.needsReconnect && (
                                <button
                                  type="button"
                                  disabled={busyId === ch.platformId}
                                  onClick={() => handleStartOAuth(ch)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-extrabold bg-rose-500 hover:bg-rose-400 text-white"
                                >
                                  <Link2 className="w-3 h-3" />
                                  Reconnect
                                </button>
                              )}
                            {canConnectOAuth && (
                              <button
                                type="button"
                                disabled={busyId === acc.id}
                                onClick={() => handleDeleteAccount(acc.id)}
                                className="ml-auto p-1.5 rounded-lg bg-[#20202A] hover:bg-rose-500/20 text-zinc-400 hover:text-rose-300"
                                title="Remove account"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {/* Distinct Actions: Connect Account (OAuth) vs Add Manual Destination */}
                <div className="pt-3 border-t border-[#1E1E26] flex flex-wrap items-center gap-2">
                  {ch.supportsOAuthFlow && (
                    <button
                      type="button"
                      disabled={!canConnectOAuth || !ch.configured || busyId === ch.platformId}
                      onClick={() => handleStartOAuth(ch)}
                      title={
                        !canConnectOAuth
                          ? 'ENCIF Admin required to connect live OAuth providers'
                          : !ch.configured
                          ? ch.blockerReason || 'Missing provider credentials'
                          : `Connect real ${ch.name} account via OAuth`
                      }
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-[#EE4216] hover:bg-[#FF5226] disabled:bg-[#1E1E27] disabled:text-zinc-500 text-white text-[11px] font-extrabold transition-colors"
                    >
                      <Link2 className="w-3.5 h-3.5" />
                      {!ch.configured
                        ? 'OAuth Credentials Pending'
                        : ch.accounts.some((a) => a.connectionState === 'CONNECTED')
                        ? 'Reconnect / Add Account'
                        : 'Connect Account'}
                    </button>
                  )}

                  {canAddManual && (
                    <button
                      type="button"
                      onClick={() => {
                        setManualModalPlatform(ch);
                        setManualName(`${workspaceName} ${ch.name}`);
                        setManualHandle('');
                      }}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-[#1A1A22] hover:bg-[#252532] border border-[#2D2D3B] text-zinc-100 text-[11px] font-bold"
                    >
                      <Plus className="w-3.5 h-3.5 text-[#F5C518]" />
                      Add Manual Destination
                    </button>
                  )}

                  {!canAddManual && !ch.supportsOAuthFlow && (
                    <span className="text-[11px] text-zinc-500 inline-flex items-center gap-1">
                      <ShieldCheck className="w-3.5 h-3.5" /> Read-only reviewer access
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
