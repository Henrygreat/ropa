import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ChevronRight,
  Layers,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { adapterRegistry } from '../adapters/registry';
import { apiRequest, WorkspaceSnapshot } from '../api/client';
import { SERVICE_TIERS } from '../data/serviceTiers';
import {
  AnalyticsRange,
  computeRangeAnalytics,
  formatMetricValue,
  formatShortDateInTz,
  getSyncStatusDisplay,
} from '../utils/analyticsMetrics';
import { ConnectionStatePill, PlatformBadge } from './PlatformGlyph';
import {
  HatchedBarChart,
  PerformancePoint,
  RadialGateGauge,
  VermilionPerformanceCard,
} from './TelemetryWidgets';

interface OverviewDashboardProps {
  snapshot: WorkspaceSnapshot;
  onNavigate: (tab: string) => void;
  onRefreshSnapshot: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export const OverviewDashboard: React.FC<OverviewDashboardProps> = ({
  snapshot,
  onNavigate,
  onRefreshSnapshot,
  onNotify,
}) => {
  const { workspace, accounts, publishJobs, workerHeartbeats, reportingStatus } = snapshot;
  const [range, setRange] = useState<AnalyticsRange>('30D');
  const [syncing, setSyncing] = useState(false);

  const canSyncNow = Boolean(snapshot.permissions.capabilities['workspace:manage_settings']);
  const tz = workspace.timezone || 'Europe/London';
  const variants = snapshot.variants.filter((v) => v.status !== 'ARCHIVED');
  const tierKey = workspace.tier === 'TIER_550' ? 'tier_550' : 'tier_400';
  const tier = SERVICE_TIERS[tierKey];

  const analytics30d = useMemo(() => computeRangeAnalytics(snapshot, '30D'), [snapshot]);
  const analyticsAll = useMemo(() => computeRangeAnalytics(snapshot, 'ALL'), [snapshot]);
  const activeAnalytics = range === '30D' ? analytics30d : analyticsAll;

  const syncDisplay = getSyncStatusDisplay(snapshot);

  const buildSeries = (items: typeof analytics30d.syncedPostsInRange): PerformancePoint[] => {
    if (items.length === 0) {
      return [
        {
          label: range === '30D' ? 'Last 30D' : 'All Time',
          reach: null,
          views: null,
          engagement: null,
          deltaLabel: syncDisplay.label,
        },
      ];
    }
    return items.slice(-10).map((v) => {
      const m = v.metrics[0];
      return {
        label: formatShortDateInTz(v.publishedAt || v.scheduledFor, tz),
        postTitle: v.headline || v.caption.slice(0, 32),
        reach: m?.reach ?? null,
        views: m?.views ?? null,
        engagement: m?.engagement ?? null,
        deltaLabel: m?.metricSource || 'Meta Graph API',
      };
    });
  };

  const seriesByRange: Record<string, PerformancePoint[]> = {
    '30D': buildSeries(analytics30d.syncedPostsInRange),
    ALL: buildSeries(analyticsAll.syncedPostsInRange),
  };

  const handleSyncNow = async () => {
    setSyncing(true);
    try {
      const res = await apiRequest<{ summaryMessage?: string }>(
        `/api/workspaces/${workspace.id}/analytics/sync`,
        { method: 'POST', body: JSON.stringify({}) }
      );
      onNotify(res.summaryMessage || 'Analytics sync completed.');
      await onRefreshSnapshot();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Analytics sync failed.');
    } finally {
      setSyncing(false);
    }
  };

  const approvedCount = variants.filter(
    (v) => v.encifApproved && v.approvedVersion === v.contentVersion
  ).length;
  const pendingApprovalCount = variants.length - approvedCount;
  const productionFlagged = variants.filter((v) => v.status === 'NEEDS_PRODUCTION');
  const queuedJobs = publishJobs.filter(
    (j) => j.status === 'QUEUED' || j.status === 'RETRY_SCHEDULED'
  );
  const manualReadyCount = variants.filter(
    (v) => v.status === 'MANUAL_HANDOFF_READY'
  ).length;

  const gateReadinessScore =
    variants.length > 0 ? Math.round((approvedCount / variants.length) * 100) : 100;

  const latestWorker = workerHeartbeats[0] ?? null;

  const corePlatforms = ['LINKEDIN', 'INSTAGRAM', 'TIKTOK', 'YOUTUBE'] as const;
  const barColors = [
    { color: '#EE4216', textColor: '#FFFFFF' },
    { color: '#F5C518', textColor: '#09090B' },
    { color: '#FFFFFF', textColor: '#09090B' },
    { color: '#4ADE80', textColor: '#09090B' },
  ];

  const channelBars = corePlatforms.map((pid, idx) => {
    const adapter = adapterRegistry.get(pid.toLowerCase() as never);
    const platVariants = variants.filter((v) => v.platformId === pid);
    const pct =
      variants.length > 0
        ? Math.max(18, Math.round((platVariants.length / variants.length) * 100))
        : 18;
    return {
      label: adapter.name,
      sublabel: `${platVariants.length} draft${platVariants.length === 1 ? '' : 's'}`,
      pct,
      ...barColors[idx],
    };
  });

  const allAdapters = adapterRegistry.listAll();
  const permissionIssues = reportingStatus.permissionIssues || [];

  return (
    <div className="space-y-5">
      {/* Permission Denial / Reconnect Banner when Meta denies insights access */}
      {(syncDisplay.kind === 'FAILED' || permissionIssues.length > 0) && (
        <div className="rounded-[20px] bg-rose-500/10 border border-rose-500/35 px-5 py-3.5 flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <div className="space-y-1 min-w-0">
              <p className="text-xs font-extrabold text-rose-200">
                {syncDisplay.kind === 'FAILED'
                  ? 'Live Analytics Sync Failed'
                  : 'Insights Permissions Needed'}
              </p>
              {permissionIssues.length > 0 ? (
                <div className="space-y-1">
                  {permissionIssues.map((issue) => (
                    <p key={issue.accountId} className="text-xs text-zinc-200 break-words">
                      <strong>{issue.accountDisplayName}</strong> ({issue.platformId}):{' '}
                      {issue.missingPermissions.length > 0 && (
                        <span>
                          Missing permission(s):{' '}
                          <code className="px-1.5 py-0.5 rounded bg-black/40 text-rose-200 font-mono text-[11px]">
                            {issue.missingPermissions.join(', ')}
                          </code>
                          .{' '}
                        </span>
                      )}
                      {issue.needsReconnect
                        ? 'Reconnect required in Channels.'
                        : 'Reconnect not required.'}{' '}
                      <span className="text-zinc-400">{issue.reason}</span>
                    </p>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-zinc-200 break-words">{syncDisplay.detail}</p>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {permissionIssues.some((p) => p.needsReconnect) && (
              <button
                type="button"
                onClick={() => onNavigate('channels')}
                className="px-3 py-1.5 rounded-xl bg-rose-500 hover:bg-rose-400 text-white text-xs font-extrabold"
              >
                Reconnect in Channels
              </button>
            )}
            {canSyncNow && (
              <button
                type="button"
                disabled={syncing}
                onClick={handleSyncNow}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#1A1A22] hover:bg-[#252530] border border-[#343445] text-white text-xs font-bold disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                {syncing ? 'Syncing…' : 'Sync Now'}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Top Split: Left Tracked Enquiries (strictly separate) + Right Vermilion Synced Reach Card */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-5 rounded-[24px] bg-[#111115] border border-[#22222B] p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Tracked Enquiries ({range === '30D' ? '30D' : 'All'})
              </p>
              <span className="px-2.5 py-0.5 rounded-full bg-[#1B1B22] border border-[#2C2C38] text-[11px] font-bold text-[#F5C518]">
                £{tier.monthlyPriceGBP}/mo · {tier.name}
              </span>
            </div>

            <div className="mt-2.5 flex items-center gap-3 flex-wrap">
              <h2 className="text-4xl font-extrabold tracking-tight text-white tabular-nums">
                {formatMetricValue(activeAnalytics.totalEnquiries)}
                <span className="text-lg font-semibold text-zinc-500 ml-1.5">enquiries</span>
              </h2>
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#1C1C24] border border-[#2D2D3A] text-zinc-200 text-[11px] font-bold">
                {activeAnalytics.totalEnquiries !== null
                  ? 'Recorded conversions'
                  : 'No enquiry tracker linked'}
              </span>
            </div>
            <p className="mt-1.5 text-xs text-zinc-400">
              {activeAnalytics.totalEnquiries !== null
                ? `${activeAnalytics.enquiriesInRange.length} actual enquiry record(s) in ${
                    range === '30D' ? 'the last 30 days' : 'all time'
                  }. Kept separate from social metrics.`
                : 'Enquiries are counted separately only when Rupa has an actual enquiry record or tracked conversion.'}
            </p>

            {/* Separate Synced Social Summary Row (filtered by 30D / All) */}
            <div className="mt-3 pt-3 border-t border-[#1E1E26] flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-zinc-400">
                Synced Engagement ({range === '30D' ? '30D' : 'All'}):{' '}
                <strong className="text-white tabular-nums">
                  {formatMetricValue(activeAnalytics.totalEngagement)}
                </strong>
              </span>
              <span className="text-zinc-400">
                Synced Views:{' '}
                <strong className="text-white tabular-nums">
                  {formatMetricValue(activeAnalytics.totalViews)}
                </strong>
              </span>
            </div>
          </div>

          <div className="mt-5 grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => onNavigate('calendar')}
              className="text-left rounded-2xl bg-[#17171D] hover:bg-[#1D1D25] border border-[#24242E] p-4 transition-colors group"
            >
              <div className="flex items-center gap-2 text-xs font-medium text-zinc-400">
                <span className="w-[3px] h-3.5 rounded-full bg-[#4ADE80]" />
                Durable Jobs Queued
              </div>
              <div className="mt-2 flex items-baseline justify-between">
                <span className="text-2xl font-bold text-white tabular-nums">
                  {queuedJobs.length}
                </span>
                <ArrowUpRight className="w-3.5 h-3.5 text-zinc-500 group-hover:text-white" />
              </div>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('calendar')}
              className="text-left rounded-2xl bg-[#17171D] hover:bg-[#1D1D25] border border-[#24242E] p-4 transition-colors group"
            >
              <div className="flex items-center gap-2 text-xs font-medium text-zinc-400">
                <span className="w-[3px] h-3.5 rounded-full bg-[#EE4216]" />
                Production Flags
              </div>
              <div className="mt-2 flex items-baseline justify-between">
                <span className="text-2xl font-bold text-white tabular-nums">
                  {productionFlagged.length}
                </span>
                <ArrowUpRight className="w-3.5 h-3.5 text-zinc-500 group-hover:text-white" />
              </div>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('calendar')}
              className="text-left rounded-2xl bg-[#17171D] hover:bg-[#1D1D25] border border-[#24242E] p-4 transition-colors group"
            >
              <div className="flex items-center gap-2 text-xs font-medium text-zinc-400">
                <span className="w-[3px] h-3.5 rounded-full bg-[#F5C518]" />
                Manual Handoffs
              </div>
              <div className="mt-2 flex items-baseline justify-between">
                <span className="text-2xl font-bold text-white tabular-nums">
                  {manualReadyCount}
                </span>
                <ArrowUpRight className="w-3.5 h-3.5 text-zinc-500 group-hover:text-white" />
              </div>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('content')}
              className="text-left rounded-2xl bg-[#17171D] hover:bg-[#1D1D25] border border-[#24242E] p-4 transition-colors group"
            >
              <div className="flex items-center gap-2 text-xs font-medium text-zinc-400">
                <span className="w-[3px] h-3.5 rounded-full bg-sky-400" />
                Drafts / Monthly Plan
              </div>
              <div className="mt-2 flex items-baseline justify-between">
                <span className="text-2xl font-bold text-white tabular-nums">
                  {variants.length}
                  <span className="text-sm font-semibold text-zinc-500">
                    /{workspace.monthlyPostAllowance}
                  </span>
                </span>
                <ArrowUpRight className="w-3.5 h-3.5 text-zinc-500 group-hover:text-white" />
              </div>
            </button>
          </div>
        </div>

        <div className="xl:col-span-7">
          <VermilionPerformanceCard
            title={`Verified Cross-Platform Reach (${range === '30D' ? '30D' : 'All'})`}
            headlineValue={formatMetricValue(activeAnalytics.totalReach)}
            deltaLabel={syncDisplay.label}
            seriesByRange={seriesByRange}
            activeRange={range}
            onRangeChange={(r) => setRange(r === 'ALL' ? 'ALL' : '30D')}
            subtitle={`${workspace.name} · ${activeAnalytics.syncedPostsInRange.length} synced post${
              activeAnalytics.syncedPostsInRange.length === 1 ? '' : 's'
            } in ${range === '30D' ? 'last 30 days' : 'all time'}`}
            headerAction={
              canSyncNow ? (
                <button
                  type="button"
                  disabled={syncing}
                  onClick={handleSyncNow}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-black/25 hover:bg-black/40 border border-white/25 text-white text-[11px] font-bold transition-colors disabled:opacity-60"
                >
                  <RefreshCw className={`w-3 h-3 ${syncing ? 'animate-spin' : ''}`} />
                  {syncing ? 'Syncing…' : 'Sync Now'}
                </button>
              ) : undefined
            }
          />
        </div>
      </div>

      {/* Horizontal Connected Channel Pulse Strip */}
      <div className="rounded-[22px] bg-[#111115] border border-[#22222B] px-5 py-3.5 flex items-center gap-4 overflow-x-auto">
        <div className="flex items-center gap-2 pr-3 border-r border-[#24242E] shrink-0">
          <span className="text-xs font-bold uppercase tracking-wider text-zinc-400">
            Destinations
          </span>
          <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#1C1C23] text-zinc-300 tabular-nums">
            {accounts.length} configured
          </span>
        </div>

        <div className="flex items-center gap-5 flex-1 min-w-max">
          {accounts.length === 0 ? (
            <span className="text-xs text-zinc-400">
              No destinations added yet. Open Channels to connect a verified provider or add a manual destination.
            </span>
          ) : (
            accounts.slice(0, 6).map((acc) => (
              <button
                key={acc.id}
                type="button"
                onClick={() => onNavigate('channels')}
                className="flex items-center gap-3 pr-5 border-r border-[#1F1F27] last:border-r-0 hover:opacity-90 text-left"
              >
                <PlatformBadge platformId={acc.platformId} size="md" />
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-white truncate max-w-[130px]">
                      {acc.displayName}
                    </span>
                    <ConnectionStatePill state={acc.connectionState} />
                  </div>
                  <p className="text-[10px] text-zinc-400 mt-0.5">
                    {acc.eligibility.statusLabel}
                  </p>
                </div>
              </button>
            ))
          )}
        </div>

        <button
          type="button"
          onClick={() => onNavigate('channels')}
          className="w-8 h-8 rounded-full bg-[#1A1A22] hover:bg-[#262632] border border-[#2C2C38] flex items-center justify-center text-zinc-300 shrink-0"
          title="Manage all 11 channels"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>

      {/* Bottom 3-Column Bento Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 rounded-[24px] bg-[#111115] border border-[#22222B] p-6">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-bold text-white">Channel Draft Distribution</h3>
              <p className="text-xs text-zinc-500 mt-0.5">
                Persisted drafts across core channels in {workspace.name}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('analytics')}
              className="px-3 py-1.5 rounded-full bg-[#1A1A22] hover:bg-[#23232E] border border-[#2B2B36] text-xs font-semibold text-zinc-200"
            >
              Reports
            </button>
          </div>
          <HatchedBarChart items={channelBars} />
        </div>

        <div className="lg:col-span-3 rounded-[24px] bg-[#111115] border border-[#22222B] p-6 flex flex-col justify-between">
          <div className="flex items-start justify-between">
            <div>
              <p className="text-xs font-semibold text-zinc-400">ENCIF Approval Gate</p>
              <div className="mt-1.5 flex items-baseline gap-1">
                <span className="text-4xl font-extrabold text-white tabular-nums">
                  {gateReadinessScore}
                </span>
                <span className="text-sm font-semibold text-zinc-500">/100</span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('calendar')}
              className="w-8 h-8 rounded-full bg-[#1A1A22] hover:bg-[#252530] border border-[#2B2B36] flex items-center justify-center text-zinc-300"
            >
              <ArrowUpRight className="w-4 h-4" />
            </button>
          </div>

          <RadialGateGauge
            score={gateReadinessScore}
            caption={
              pendingApprovalCount > 0
                ? `${pendingApprovalCount} draft(s) awaiting current-version approval`
                : 'All active drafts approved on current content version'
            }
          />

          <div className="mt-3 pt-3 border-t border-[#1E1E26] flex items-center justify-between gap-2 text-[11px] text-zinc-400">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-[#4ADE80]" />
              Edits auto-revoke approval
            </span>
          </div>
        </div>

        <div className="lg:col-span-4 rounded-[24px] bg-[#111115] border border-[#22222B] p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-zinc-200">
                <Sparkles className="w-3.5 h-3.5 text-[#F5C518]" />
                Worker & Production Status
              </span>
              <Activity className="w-4 h-4 text-[#4ADE80]" />
            </div>

            <div className="mt-3 rounded-2xl bg-[#16161C] border border-[#252530] p-3 text-xs space-y-1">
              <p className="font-bold text-white">
                Background Worker:{' '}
                <span
                  className={
                    latestWorker?.status === 'healthy' ? 'text-[#4ADE80]' : 'text-[#F5C518]'
                  }
                >
                  {latestWorker ? latestWorker.status : 'No heartbeat recorded yet'}
                </span>
              </p>
              {latestWorker && (
                <p className="text-[11px] text-zinc-400">
                  Last poll: {new Date(latestWorker.lastPollAt).toLocaleTimeString()} · Jobs
                  processed: {latestWorker.jobsProcessed}
                </p>
              )}
              <p className="text-[11px] text-zinc-400">
                Analytics Sync:{' '}
                <strong
                  className={
                    syncDisplay.kind === 'SYNCED'
                      ? 'text-[#4ADE80]'
                      : syncDisplay.kind === 'FAILED'
                      ? 'text-rose-300'
                      : 'text-[#F5C518]'
                  }
                >
                  {syncDisplay.label}
                </strong>
              </p>
            </div>

            {productionFlagged.length > 0 ? (
              <div className="mt-3 rounded-2xl bg-[#EE4216]/10 border border-[#EE4216]/30 p-3 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-[#EE4216] shrink-0 mt-0.5" />
                <p className="text-xs text-zinc-200">
                  {productionFlagged.length} draft(s) flagged for missing media or vertical footage.
                </p>
              </div>
            ) : (
              <div className="mt-3 rounded-2xl bg-[#4ADE80]/10 border border-[#4ADE80]/25 p-3 flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-[#4ADE80] shrink-0 mt-0.5" />
                <p className="text-xs text-zinc-200">No unresolved production blockers.</p>
              </div>
            )}

            <div className="mt-4 flex flex-wrap gap-2">
              {snapshot.permissions.capabilities['content:manage_drafts'] && (
                <button
                  type="button"
                  onClick={() => onNavigate('composer')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#EE4216] hover:bg-[#FF5226] text-white text-xs font-bold"
                >
                  <Layers className="w-3.5 h-3.5" />
                  Open Composer
                </button>
              )}
              <button
                type="button"
                onClick={() => onNavigate('calendar')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1A1A22] hover:bg-[#23232E] border border-[#2B2B36] text-zinc-200 text-xs font-bold"
              >
                <Send className="w-3.5 h-3.5" />
                Calendar & Queue
              </button>
            </div>
          </div>

          <div className="mt-5 pt-4 border-t border-[#1E1E26]">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[11px] font-semibold text-zinc-400">
                11-Channel Adapter Catalog
              </span>
              <button
                type="button"
                onClick={() => onNavigate('channels')}
                className="text-[11px] font-semibold text-[#F5C518] hover:underline"
              >
                Manage
              </button>
            </div>
            <div className="flex items-center gap-1.5 flex-wrap">
              {allAdapters.map((a) => (
                <PlatformBadge key={a.id} platformId={a.id} size="xs" />
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
