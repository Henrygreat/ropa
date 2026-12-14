import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Calendar as CalendarIcon,
  CheckCircle2,
  ClipboardCopy,
  Download,
  ExternalLink,
  Filter,
  Link2,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Wrench,
} from 'lucide-react';
import { adapterRegistry } from '../adapters/registry';
import { RupaAppState } from '../data/demoSeed';
import { downloadManualHandoffKit } from '../engine/publishingQueue';
import { ChannelVariant, PlatformId, VariantStatus } from '../types/rupa';
import { PlatformBadge, PublishingModePill, VariantStatusPill } from './PlatformGlyph';

interface CalendarAndQueueProps {
  state: RupaAppState;
  onApproveVariant: (variantId: string) => void;
  onApproveCampaignBatch: (campaignId: string) => void;
  onResolveProductionWithVideo: (variantId: string) => void;
  onRunQueue: (variantIds: string[]) => void;
  onSetSimulatedFailure: (platformId: string | null) => void;
  onSaveManualHandoff: (
    variantId: string,
    updates: {
      reminderSetAt?: string;
      reminderNote?: string;
      livePostUrl?: string;
      incrementDownload?: boolean;
    }
  ) => void;
}

export const CalendarAndQueue: React.FC<CalendarAndQueueProps> = ({
  state,
  onApproveVariant,
  onApproveCampaignBatch,
  onResolveProductionWithVideo,
  onRunQueue,
  onSetSimulatedFailure,
  onSaveManualHandoff,
}) => {
  const [clientFilter, setClientFilter] = useState<string>(state.activeWorkspaceId);
  const [channelFilter, setChannelFilter] = useState<string>('all');
  const [campaignFilter, setCampaignFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [viewMode, setViewMode] = useState<'calendar' | 'queue'>('calendar');
  const [selectedHandoffId, setSelectedHandoffId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [liveUrlDraft, setLiveUrlDraft] = useState('');
  const [reminderDraft, setReminderDraft] = useState('');
  const [reminderNoteDraft, setReminderNoteDraft] = useState('');

  const allAdapters = adapterRegistry.listAll();

  const filteredVariants = useMemo(() => {
    return state.variants
      .filter((v) => (clientFilter === 'all' ? true : v.workspaceId === clientFilter))
      .filter((v) => (channelFilter === 'all' ? true : v.platformId === channelFilter))
      .filter((v) => (campaignFilter === 'all' ? true : v.campaignId === campaignFilter))
      .filter((v) => (statusFilter === 'all' ? true : v.status === statusFilter))
      .sort((a, b) => a.scheduledFor.localeCompare(b.scheduledFor));
  }, [state.variants, clientFilter, channelFilter, campaignFilter, statusFilter]);

  // Group by scheduled date for the Unified Calendar view
  const groupedByDate = useMemo(() => {
    const groups = new Map<string, ChannelVariant[]>();
    for (const v of filteredVariants) {
      const dateKey = v.scheduledFor.slice(0, 10);
      const list = groups.get(dateKey) ?? [];
      list.push(v);
      groups.set(dateKey, list);
    }
    return Array.from(groups.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [filteredVariants]);

  // Group by campaign for quick campaign-wide ENCIF batch approval
  const campaignsInScope = useMemo(() => {
    const ids = new Set(filteredVariants.map((v) => v.campaignId));
    return state.campaigns.filter((c) => ids.has(c.id));
  }, [filteredVariants, state.campaigns]);

  const openHandoffDrawer = (variant: ChannelVariant) => {
    setSelectedHandoffId(variant.id);
    setLiveUrlDraft(variant.manualHandoff.livePostUrl ?? '');
    setReminderDraft(
      variant.manualHandoff.reminderSetAt ?? variant.scheduledFor.slice(0, 16)
    );
    setReminderNoteDraft(
      variant.manualHandoff.reminderNote ??
        'Download attached approved asset, paste final caption, and log live URL here.'
    );
  };

  const activeHandoffVariant = state.variants.find((v) => v.id === selectedHandoffId) ?? null;

  const runnableIds = filteredVariants
    .filter(
      (v) =>
        v.status === 'scheduled' ||
        v.status === 'encif_approved' ||
        v.status === 'failed' ||
        v.status === 'pending_encif_approval'
    )
    .map((v) => v.id);

  const failedIds = filteredVariants.filter((v) => v.status === 'failed').map((v) => v.id);

  const copyCaption = async (variant: ChannelVariant) => {
    const full = `${variant.headline ? variant.headline + '\n\n' : ''}${variant.caption}${
      variant.hashtags.length ? '\n\n' + variant.hashtags.join(' ') : ''
    }`;
    try {
      await navigator.clipboard.writeText(full);
    } catch {
      // fallback ignored in restricted clipboard contexts
    }
    setCopiedId(variant.id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  return (
    <div className="space-y-5">
      {/* Top Filter & Queue Controls Bar */}
      <div className="rounded-[22px] bg-[#111115] border border-[#22222B] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-xl font-extrabold text-white flex items-center gap-2">
              <CalendarIcon className="w-5 h-5 text-[#EE4216]" />
              Unified Multi-Channel Calendar & Independent Queue
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Review & approve campaigns together or individually · Fault-isolated per-account execution with idempotent retries
            </p>
          </div>

          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-xl bg-[#17171E] border border-[#262632] p-1">
              <button
                type="button"
                onClick={() => setViewMode('calendar')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                  viewMode === 'calendar'
                    ? 'bg-[#EE4216] text-white'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                Calendar View
              </button>
              <button
                type="button"
                onClick={() => setViewMode('queue')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                  viewMode === 'queue'
                    ? 'bg-[#EE4216] text-white'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                Queue & Idempotency
              </button>
            </div>
          </div>
        </div>

        {/* 4-Way Filter Strip: Client, Channel, Campaign, Status */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-[#1E1E26]">
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-zinc-500 mb-1 flex items-center gap-1">
              <Filter className="w-3 h-3" /> Client Workspace
            </label>
            <select
              value={clientFilter}
              onChange={(e) => setClientFilter(e.target.value)}
              className="w-full rounded-xl bg-[#17171D] border border-[#282834] px-3 py-2 text-xs font-semibold text-white"
            >
              <option value="all">All Client Workspaces ({state.workspaces.length})</option>
              {state.workspaces.map((ws) => (
                <option key={ws.id} value={ws.id}>
                  {ws.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-zinc-500 mb-1">
              Channel (11-Adapter Catalog)
            </label>
            <select
              value={channelFilter}
              onChange={(e) => setChannelFilter(e.target.value)}
              className="w-full rounded-xl bg-[#17171D] border border-[#282834] px-3 py-2 text-xs font-semibold text-white"
            >
              <option value="all">All 11 Channels</option>
              {allAdapters.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} {a.optionalBusinessChannel ? '(Optional Business)' : ''}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-zinc-500 mb-1">
              Campaign
            </label>
            <select
              value={campaignFilter}
              onChange={(e) => setCampaignFilter(e.target.value)}
              className="w-full rounded-xl bg-[#17171D] border border-[#282834] px-3 py-2 text-xs font-semibold text-white"
            >
              <option value="all">All Campaigns</option>
              {state.campaigns.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-zinc-500 mb-1">
              Workflow Status
            </label>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="w-full rounded-xl bg-[#17171D] border border-[#282834] px-3 py-2 text-xs font-semibold text-white"
            >
              <option value="all">All Statuses</option>
              {(
                [
                  'needs_production',
                  'pending_encif_approval',
                  'scheduled',
                  'manual_handoff_ready',
                  'published_auto',
                  'published_manual',
                  'failed',
                ] as VariantStatus[]
              ).map((st) => (
                <option key={st} value={st}>
                  {st.replace(/_/g, ' ')}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Independent Queue Runner + Fault-Isolation Simulator Bar */}
        <div className="rounded-2xl bg-[#16161D] border border-[#262632] p-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-xs font-bold text-white inline-flex items-center gap-1.5">
              <ShieldAlert className="w-4 h-4 text-[#F5C518]" />
              Fault-Isolation Test:
            </span>
            <select
              value={state.simulatedFailurePlatformId ?? ''}
              onChange={(e) => onSetSimulatedFailure(e.target.value || null)}
              className="rounded-xl bg-[#101014] border border-[#2D2D3A] px-3 py-1.5 text-xs font-semibold text-zinc-200"
            >
              <option value="">No simulated channel error (All healthy)</option>
              <option value="instagram">Simulate Instagram API 429 Error</option>
              <option value="linkedin">Simulate LinkedIn API Timeout</option>
              <option value="tiktok">Simulate TikTok Token Expiry</option>
              <option value="youtube">Simulate YouTube Quota Error</option>
              <option value="facebook">Simulate Facebook Page Error</option>
            </select>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {campaignsInScope.map((camp) => {
              const unapprovedReady = filteredVariants.filter(
                (v) =>
                  v.campaignId === camp.id &&
                  !v.encifApproved &&
                  v.status !== 'needs_production'
              ).length;
              if (unapprovedReady === 0) return null;
              return (
                <button
                  key={camp.id}
                  type="button"
                  onClick={() => onApproveCampaignBatch(camp.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#F5C518] hover:bg-[#FACC15] text-[#09090B] text-xs font-extrabold"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Approve Campaign Batch ({unapprovedReady})
                </button>
              );
            })}

            {failedIds.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  onSetSimulatedFailure(null);
                  onRunQueue(failedIds);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-200 text-xs font-extrabold"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retry {failedIds.length} Failed (Idempotent)
              </button>
            )}

            <button
              type="button"
              onClick={() => onRunQueue(runnableIds)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#3BD070] text-[#09090B] text-xs font-extrabold shadow-sm"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              Run Independent Queue ({runnableIds.length})
            </button>
          </div>
        </div>
      </div>

      {/* Calendar or Queue Main Area */}
      {viewMode === 'calendar' ? (
        <div className="space-y-4">
          {groupedByDate.length === 0 ? (
            <div className="rounded-[22px] bg-[#111115] border border-[#22222B] p-10 text-center text-sm text-zinc-400">
              No scheduled or drafted posts match your current filters.
            </div>
          ) : (
            groupedByDate.map(([dateKey, items]) => (
              <div
                key={dateKey}
                className="rounded-[22px] bg-[#111115] border border-[#22222B] overflow-hidden"
              >
                <div className="px-5 py-3 bg-[#15151B] border-b border-[#22222B] flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <span className="text-xs font-extrabold text-white tracking-wide">
                      {new Date(`${dateKey}T12:00:00`).toLocaleDateString('en-GB', {
                        weekday: 'short',
                        day: 'numeric',
                        month: 'short',
                        year: 'numeric',
                      })}
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-[#22222D] text-[11px] font-bold text-zinc-300 tabular-nums">
                      {items.length} post{items.length === 1 ? '' : 's'}
                    </span>
                  </div>
                  <span className="text-[11px] text-zinc-500">
                    Each account executes independently in queue
                  </span>
                </div>

                <div className="divide-y divide-[#1D1D25]">
                  {items.map((variant) => {
                    const account = state.accounts.find((a) => a.id === variant.accountId);
                    const ws = state.workspaces.find((w) => w.id === variant.workspaceId);
                    const campaign = state.campaigns.find((c) => c.id === variant.campaignId);
                    const adapter = adapterRegistry.get(variant.platformId);
                    const attachedAssets = state.assets.filter((a) =>
                      variant.assetIds.includes(a.id)
                    );
                    const effMode = account
                      ? adapter.getEffectivePublishingMode(account, variant.formatId)
                      : 'connection_required';

                    return (
                      <div
                        key={variant.id}
                        className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-[#15151C]/70 transition-colors"
                      >
                        <div className="flex items-start gap-3.5 min-w-0 flex-1">
                          <PlatformBadge platformId={variant.platformId} size="md" />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-bold text-white">
                                {account?.displayName ?? adapter.name}
                              </span>
                              <span className="text-[11px] text-zinc-500">
                                ({ws?.name})
                              </span>
                              <PublishingModePill mode={effMode} compact />
                              <VariantStatusPill status={variant.status} />
                            </div>

                            <p className="text-xs font-semibold text-zinc-200 mt-1">
                              {variant.headline || campaign?.title}
                            </p>
                            <p className="text-xs text-zinc-400 line-clamp-2 mt-0.5">
                              {variant.caption}
                            </p>

                            <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-zinc-500">
                              <span className="font-mono text-zinc-300">
                                {variant.scheduledFor.slice(11, 16) || '09:00'} UTC
                              </span>
                              <span>·</span>
                              <span>{attachedAssets.length} asset(s)</span>
                              <span>·</span>
                              <span className="font-mono text-[10px] text-zinc-500">
                                key: {variant.queue.idempotencyKey.slice(-18)}
                              </span>
                              {variant.encifApproved ? (
                                <span className="text-[#4ADE80] font-semibold inline-flex items-center gap-1">
                                  <ShieldCheck className="w-3 h-3" />
                                  ENCIF Approved
                                </span>
                              ) : (
                                <span className="text-[#F5C518] font-semibold">
                                  Requires ENCIF Final Approval
                                </span>
                              )}
                            </div>

                            {variant.status === 'needs_production' && (
                              <div className="mt-2 inline-flex flex-wrap items-center gap-2 rounded-xl bg-[#EE4216]/12 border border-[#EE4216]/35 px-3 py-1.5 text-[11px] text-[#FF8968]">
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                <span>
                                  Flagged for production:{' '}
                                  {variant.productionFlags
                                    .filter((f) => !f.resolved)
                                    .map((f) => f.label)
                                    .join(', ')}
                                </span>
                              </div>
                            )}

                            {variant.status === 'failed' && variant.queue.errorMessage && (
                              <div className="mt-2 rounded-xl bg-rose-500/12 border border-rose-500/35 px-3 py-1.5 text-[11px] text-rose-300">
                                {variant.queue.errorMessage}
                              </div>
                            )}

                            {(variant.queue.externalPostUrl ||
                              variant.manualHandoff.livePostUrl) && (
                              <a
                                href={
                                  variant.queue.externalPostUrl ||
                                  variant.manualHandoff.livePostUrl
                                }
                                target="_blank"
                                rel="noreferrer"
                                className="mt-2 inline-flex items-center gap-1 text-[11px] font-semibold text-[#4ADE80] hover:underline"
                              >
                                <Link2 className="w-3 h-3" />
                                Live URL:{' '}
                                {variant.queue.externalPostUrl ||
                                  variant.manualHandoff.livePostUrl}
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            )}
                          </div>
                        </div>

                        {/* Per-Post Action Buttons */}
                        <div className="flex items-center gap-2 flex-wrap shrink-0">
                          {variant.status === 'needs_production' && (
                            <button
                              type="button"
                              onClick={() => onResolveProductionWithVideo(variant.id)}
                              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#EE4216] hover:bg-[#FF5226] text-white text-xs font-bold"
                            >
                              <Wrench className="w-3.5 h-3.5" />
                              Attach Approved 9:16 Video
                            </button>
                          )}

                          {!variant.encifApproved && variant.status !== 'needs_production' && (
                            <button
                              type="button"
                              onClick={() => onApproveVariant(variant.id)}
                              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#4ADE80]/15 hover:bg-[#4ADE80]/25 border border-[#4ADE80]/40 text-[#4ADE80] text-xs font-bold"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              ENCIF Approve
                            </button>
                          )}

                          {(effMode !== 'auto_publish' ||
                            variant.status === 'manual_handoff_ready' ||
                            variant.status === 'published_manual') && (
                            <button
                              type="button"
                              onClick={() => openHandoffDrawer(variant)}
                              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#F5C518]/15 hover:bg-[#F5C518]/25 border border-[#F5C518]/35 text-[#F5C518] text-xs font-bold"
                            >
                              <Download className="w-3.5 h-3.5" />
                              Manual Handoff
                            </button>
                          )}

                          {variant.encifApproved &&
                            effMode === 'auto_publish' &&
                            variant.status !== 'published_auto' && (
                              <button
                                type="button"
                                onClick={() => onRunQueue([variant.id])}
                                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#1C1C26] hover:bg-[#272736] border border-[#303042] text-white text-xs font-bold"
                              >
                                <Play className="w-3 h-3" />
                                {variant.status === 'failed' ? 'Retry Safe' : 'Publish Now'}
                              </button>
                            )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>
      ) : (
        /* Independent Queue & Idempotency Telemetry View */
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          <div className="xl:col-span-7 rounded-[22px] bg-[#111115] border border-[#22222B] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">
                Idempotency Ledger ({Object.keys(state.publishedIdempotencyLedger).length} locked keys)
              </h3>
              <span className="text-[11px] text-[#4ADE80] font-semibold">
                Duplicate-Post Protection Active
              </span>
            </div>
            <p className="text-xs text-zinc-400">
              Every published account job records a unique idempotency key. Retrying a partially failed campaign automatically skips every account already present in this ledger.
            </p>
            <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
              {Object.entries(state.publishedIdempotencyLedger).map(([key, rec]) => (
                <div
                  key={key}
                  className="rounded-xl bg-[#16161C] border border-[#24242F] p-3 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <PlatformBadge platformId={rec.platformId as PlatformId} size="xs" />
                    <div className="min-w-0">
                      <p className="text-[11px] font-mono text-zinc-200 truncate">{key}</p>
                      <p className="text-[10px] text-zinc-500">
                        External ID: {rec.externalPostId} · {rec.publishedAt.slice(0, 16)}
                      </p>
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded-full bg-[#4ADE80]/15 text-[#4ADE80] text-[10px] font-bold shrink-0">
                    LOCKED
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="xl:col-span-5 rounded-[22px] bg-[#111115] border border-[#22222B] p-5 space-y-3">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Terminal className="w-4 h-4 text-[#F5C518]" />
              Live Publishing Queue Audit Log
            </h3>
            <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1 font-mono text-[11px]">
              {state.queueLogs.map((entry) => (
                <div
                  key={entry.id}
                  className={`rounded-xl p-2.5 border ${
                    entry.level === 'success'
                      ? 'bg-[#4ADE80]/10 border-[#4ADE80]/25 text-[#86EFAC]'
                      : entry.level === 'error'
                      ? 'bg-rose-500/12 border-rose-500/35 text-rose-300'
                      : entry.level === 'warning'
                      ? 'bg-[#F5C518]/10 border-[#F5C518]/30 text-[#FDE047]'
                      : 'bg-[#16161C] border-[#252530] text-zinc-300'
                  }`}
                >
                  <span className="text-[10px] opacity-60 block mb-0.5">
                    {entry.timestamp.slice(11, 19)} UTC
                  </span>
                  {entry.message}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Manual Publishing Handoff Modal / Drawer */}
      {activeHandoffVariant && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-xl rounded-[26px] bg-[#121217] border border-[#2A2A36] p-6 space-y-4 shadow-2xl">
            {(() => {
              const adapter = adapterRegistry.get(activeHandoffVariant.platformId);
              const account = state.accounts.find(
                (a) => a.id === activeHandoffVariant.accountId
              );
              const attachedAssets = state.assets.filter((a) =>
                activeHandoffVariant.assetIds.includes(a.id)
              );

              return (
                <>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <PlatformBadge platformId={activeHandoffVariant.platformId} size="md" />
                      <div>
                        <h3 className="text-base font-extrabold text-white">
                          Manual Publishing Handoff · {adapter.name}
                        </h3>
                        <p className="text-xs text-zinc-400">
                          {account?.displayName} · ENCIF Approval:{' '}
                          {activeHandoffVariant.encifApproved ? 'Approved ✓' : 'Pending'}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedHandoffId(null)}
                      className="text-xs font-bold text-zinc-400 hover:text-white px-2.5 py-1 rounded-lg bg-[#1C1C24]"
                    >
                      Close
                    </button>
                  </div>

                  {/* Final Caption Copy Box */}
                  <div className="rounded-2xl bg-[#181820] border border-[#282834] p-4 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                        Final Approved Caption
                      </span>
                      <button
                        type="button"
                        onClick={() => copyCaption(activeHandoffVariant)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#252532] hover:bg-[#313142] text-xs font-bold text-white"
                      >
                        <ClipboardCopy className="w-3.5 h-3.5 text-[#F5C518]" />
                        {copiedId === activeHandoffVariant.id ? 'Copied!' : 'Copy Caption'}
                      </button>
                    </div>
                    <p className="text-xs text-zinc-200 whitespace-pre-line max-h-36 overflow-y-auto">
                      {activeHandoffVariant.headline
                        ? `${activeHandoffVariant.headline}\n\n`
                        : ''}
                      {activeHandoffVariant.caption}
                      {activeHandoffVariant.hashtags.length
                        ? `\n\n${activeHandoffVariant.hashtags.join(' ')}`
                        : ''}
                    </p>
                  </div>

                  {/* Downloadable Media & Handoff Brief */}
                  <div className="rounded-2xl bg-[#181820] border border-[#282834] p-4 flex items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-bold text-white">
                        Downloadable Media & Handoff Package
                      </p>
                      <p className="text-[11px] text-zinc-400 mt-0.5">
                        {attachedAssets.length
                          ? attachedAssets.map((a) => a.fileName).join(', ')
                          : 'Caption-only brief'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        downloadManualHandoffKit(
                          activeHandoffVariant,
                          adapter.name,
                          account?.displayName ?? adapter.name,
                          attachedAssets.map((a) => `${a.fileName} (${a.resolution})`)
                        );
                        onSaveManualHandoff(activeHandoffVariant.id, {
                          incrementDownload: true,
                        });
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#EE4216] hover:bg-[#FF5226] text-white text-xs font-bold shrink-0"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download Kit ({activeHandoffVariant.manualHandoff.downloadedAssetCount})
                    </button>
                  </div>

                  {/* Reminder & Live Post URL */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-zinc-400 mb-1 flex items-center gap-1">
                        <Bell className="w-3.5 h-3.5 text-[#F5C518]" />
                        ENCIF Posting Reminder
                      </label>
                      <input
                        type="datetime-local"
                        value={reminderDraft}
                        onChange={(e) => setReminderDraft(e.target.value)}
                        className="w-full rounded-xl bg-[#181820] border border-[#282834] px-3 py-2 text-xs text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-zinc-400 mb-1">
                        Reminder Note
                      </label>
                      <input
                        value={reminderNoteDraft}
                        onChange={(e) => setReminderNoteDraft(e.target.value)}
                        className="w-full rounded-xl bg-[#181820] border border-[#282834] px-3 py-2 text-xs text-white"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-zinc-400 mb-1 flex items-center gap-1">
                      <Link2 className="w-3.5 h-3.5 text-[#4ADE80]" />
                      Live Post URL (Paste after publishing to mark live & track in reporting)
                    </label>
                    <input
                      placeholder={`https://${adapter.id}.com/...`}
                      value={liveUrlDraft}
                      onChange={(e) => setLiveUrlDraft(e.target.value)}
                      className="w-full rounded-xl bg-[#181820] border border-[#282834] px-3.5 py-2.5 text-xs text-white font-mono focus:outline-none focus:border-[#4ADE80]"
                    />
                  </div>

                  <div className="flex items-center justify-end gap-2.5 pt-2">
                    <button
                      type="button"
                      onClick={() => {
                        onSaveManualHandoff(activeHandoffVariant.id, {
                          reminderSetAt: reminderDraft,
                          reminderNote: reminderNoteDraft,
                        });
                        setSelectedHandoffId(null);
                      }}
                      className="px-4 py-2 rounded-xl bg-[#1D1D26] hover:bg-[#272734] border border-[#2F2F3E] text-xs font-bold text-zinc-200"
                    >
                      Save Reminder
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onSaveManualHandoff(activeHandoffVariant.id, {
                          reminderSetAt: reminderDraft,
                          reminderNote: reminderNoteDraft,
                          livePostUrl: liveUrlDraft.trim() || `https://${adapter.id}.com/post/${activeHandoffVariant.id}`,
                        });
                        setSelectedHandoffId(null);
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#3BD070] text-[#09090B] text-xs font-extrabold"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Log Live URL & Mark Published
                    </button>
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      )}
    </div>
  );
};
