import React from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ChevronRight,
  Layers,
  Send,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { adapterRegistry } from '../adapters/registry';
import { RupaAppState } from '../data/demoSeed';
import { SERVICE_TIERS } from '../data/serviceTiers';
import { PlatformBadge, PublishingModePill } from './PlatformGlyph';
import {
  HatchedBarChart,
  MiniSparkline,
  PerformancePoint,
  RadialGateGauge,
  VermilionPerformanceCard,
} from './TelemetryWidgets';

interface OverviewDashboardProps {
  state: RupaAppState;
  onNavigate: (tab: string) => void;
  onQuickApproveAll: () => void;
}

export const OverviewDashboard: React.FC<OverviewDashboardProps> = ({
  state,
  onNavigate,
  onQuickApproveAll,
}) => {
  const workspace = state.workspaces.find((w) => w.id === state.activeWorkspaceId)!;
  const tier = SERVICE_TIERS[workspace.tierId];
  const wsAccounts = state.accounts.filter((a) => a.workspaceId === workspace.id);
  const wsVariants = state.variants.filter((v) => v.workspaceId === workspace.id);

  const publishedVariants = wsVariants.filter(
    (v) => v.status === 'published_auto' || v.status === 'published_manual'
  );
  const totalReach = publishedVariants.reduce((sum, v) => sum + (v.metrics?.reach ?? 0), 0);
  const totalEngagement = publishedVariants.reduce(
    (sum, v) => sum + (v.metrics?.engagement ?? 0),
    0
  );
  const totalEnquiries = publishedVariants.reduce(
    (sum, v) => sum + (v.metrics?.trackedEnquiries ?? 0),
    0
  );

  const pendingEncifCount = wsVariants.filter((v) => !v.encifApproved).length;
  const approvedCount = wsVariants.filter((v) => v.encifApproved).length;
  const productionFlagged = wsVariants.filter((v) => v.status === 'needs_production');
  const manualReadyCount = wsVariants.filter(
    (v) => v.status === 'manual_handoff_ready'
  ).length;
  const autoQueuedCount = wsVariants.filter((v) => v.status === 'scheduled').length;

  const gateReadinessScore =
    wsVariants.length > 0 ? Math.round((approvedCount / wsVariants.length) * 100) : 100;

  const seriesByRange: Record<string, PerformancePoint[]> = {
    '7D': [
      { label: 'Mon', reach: 14200, enquiries: 8, deltaLabel: '+9.2% vs prior' },
      { label: 'Tue', reach: 18900, enquiries: 11, deltaLabel: '+12.4% vs prior' },
      { label: 'Wed', reach: 22400, enquiries: 14, deltaLabel: '+15.8% vs prior' },
      { label: 'Thu', reach: 29100, enquiries: 19, deltaLabel: '+21.0% vs prior' },
      { label: 'Fri', reach: 38400, enquiries: 24, deltaLabel: '+24.6% vs prior' },
      { label: 'Sat', reach: 44100, enquiries: 29, deltaLabel: '+18.1% vs prior' },
      { label: 'Sun', reach: Math.max(46800, totalReach), enquiries: Math.max(31, totalEnquiries), deltaLabel: '+19.4% vs prior' },
    ],
    '30D': [
      { label: 'W1', reach: 34500, enquiries: 21, deltaLabel: '+6.1% MoM' },
      { label: 'W2', reach: 52100, enquiries: 34, deltaLabel: '+11.8% MoM' },
      { label: 'W3', reach: 81400, enquiries: 51, deltaLabel: '+16.5% MoM' },
      { label: 'W4', reach: Math.max(118200, totalReach), enquiries: Math.max(79, totalEnquiries), deltaLabel: '+22.4% MoM' },
    ],
    '90D': [
      { label: 'Oct', reach: 68400, enquiries: 42, deltaLabel: '+10.2% QoQ' },
      { label: 'Nov', reach: 104200, enquiries: 69, deltaLabel: '+15.9% QoQ' },
      { label: 'Dec', reach: Math.max(143850, totalReach), enquiries: Math.max(93, totalEnquiries), deltaLabel: '+18.4% QoQ' },
    ],
    '1Y': [
      { label: 'Jan', reach: 31200, enquiries: 18, deltaLabel: '+4.1%' },
      { label: 'Mar', reach: 44800, enquiries: 29, deltaLabel: '+8.9%' },
      { label: 'May', reach: 69500, enquiries: 44, deltaLabel: '+15.4%' },
      { label: 'Jul', reach: 112400, enquiries: 71, deltaLabel: '+26.2%' },
      { label: 'Sep', reach: 96300, enquiries: 63, deltaLabel: '+14.8%' },
      { label: 'Dec', reach: Math.max(143850, totalReach), enquiries: Math.max(93, totalEnquiries), deltaLabel: '+18.4%' },
    ],
  };

  // Allocation / Channel readiness bars
  const corePlatforms = ['linkedin', 'instagram', 'tiktok', 'youtube'] as const;
  const barColors = [
    { color: '#EE4216', textColor: '#FFFFFF' },
    { color: '#F5C518', textColor: '#09090B' },
    { color: '#FFFFFF', textColor: '#09090B' },
    { color: '#4ADE80', textColor: '#09090B' },
  ];

  const channelBars = corePlatforms.map((pid, idx) => {
    const adapter = adapterRegistry.get(pid);
    const platVariants = wsVariants.filter((v) => v.platformId === pid);
    const platReach = platVariants.reduce((s, v) => s + (v.metrics?.reach ?? 0), 0);
    const pct =
      totalReach > 0
        ? Math.max(22, Math.min(94, Math.round((platReach / totalReach) * 100) + 18))
        : 45 + idx * 12;
    return {
      label: adapter.name,
      sublabel: `${platVariants.length} post${platVariants.length === 1 ? '' : 's'}`,
      pct,
      ...barColors[idx],
    };
  });

  const allAdapters = adapterRegistry.listAll();

  return (
    <div className="space-y-5">
      {/* Top Split: Left KPI Summary + Right Vermilion Hero Performance Card */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Left Obsidian KPI Panel */}
        <div className="xl:col-span-5 rounded-[24px] bg-[#111115] border border-[#22222B] p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Tracked Enquiries & Engagement
              </p>
              <span className="px-2.5 py-0.5 rounded-full bg-[#1B1B22] border border-[#2C2C38] text-[11px] font-bold text-[#F5C518]">
                £{tier.monthlyPriceGBP}/mo · {tier.name}
              </span>
            </div>

            <div className="mt-2.5 flex items-center gap-3">
              <h2 className="text-4xl font-extrabold tracking-tight text-white tabular-nums">
                {totalEnquiries.toLocaleString()}
                <span className="text-lg font-semibold text-zinc-500 ml-1.5">leads</span>
              </h2>
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#4ADE80] text-[#09090B] text-xs font-extrabold tabular-nums">
                ↗ 18.4%
              </span>
            </div>
            <p className="mt-1 text-xs text-zinc-500">
              {totalEngagement.toLocaleString()} verified interactions across{' '}
              {wsAccounts.filter((a) => a.connected).length} connected accounts · Source: Native APIs + ENCIF UTM
            </p>
          </div>

          {/* 2x2 Sub-Metric Tiles (modeled on Stocks / Bonds / ETFs / REITs) */}
          <div className="mt-6 grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => onNavigate('calendar')}
              className="text-left rounded-2xl bg-[#17171D] hover:bg-[#1D1D25] border border-[#24242E] p-4 transition-colors group"
            >
              <div className="flex items-center gap-2 text-xs font-medium text-zinc-400">
                <span className="w-[3px] h-3.5 rounded-full bg-[#4ADE80]" />
                Auto-Publish Queued
              </div>
              <div className="mt-2 flex items-baseline justify-between">
                <span className="text-2xl font-bold text-white tabular-nums">
                  {autoQueuedCount}
                </span>
                <ArrowUpRight className="w-3.5 h-3.5 text-zinc-500 group-hover:text-white transition-colors" />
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
                <ArrowUpRight className="w-3.5 h-3.5 text-zinc-500 group-hover:text-white transition-colors" />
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
                <ArrowUpRight className="w-3.5 h-3.5 text-zinc-500 group-hover:text-white transition-colors" />
              </div>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('content')}
              className="text-left rounded-2xl bg-[#17171D] hover:bg-[#1D1D25] border border-[#24242E] p-4 transition-colors group"
            >
              <div className="flex items-center gap-2 text-xs font-medium text-zinc-400">
                <span className="w-[3px] h-3.5 rounded-full bg-sky-400" />
                Monthly Plan Usage
              </div>
              <div className="mt-2 flex items-baseline justify-between">
                <span className="text-2xl font-bold text-white tabular-nums">
                  {workspace.monthlyPostsUsed}
                  <span className="text-sm font-semibold text-zinc-500">
                    /{tier.monthlyPostAllowance}
                  </span>
                </span>
                <ArrowUpRight className="w-3.5 h-3.5 text-zinc-500 group-hover:text-white transition-colors" />
              </div>
            </button>
          </div>
        </div>

        {/* Right Hero Vermilion Performance Card */}
        <div className="xl:col-span-7">
          <VermilionPerformanceCard
            title="Cross-Platform Campaign Reach"
            headlineValue={totalReach.toLocaleString()}
            deltaLabel="+18.4%"
            seriesByRange={seriesByRange}
            subtitle={`Aggregated live reach for ${workspace.name} · Demo Mode active with 5 auto-adapted channels + 6 manual catalog channels`}
          />
        </div>
      </div>

      {/* Horizontal Connected Channel Pulse Strip (modeled directly on Watchlist bar) */}
      <div className="rounded-[22px] bg-[#111115] border border-[#22222B] px-5 py-3.5 flex items-center gap-4 overflow-x-auto">
        <div className="flex items-center gap-2 pr-3 border-r border-[#24242E] shrink-0">
          <span className="text-xs font-bold uppercase tracking-wider text-zinc-400">
            Channel Pulse
          </span>
          <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#1C1C23] text-zinc-300 tabular-nums">
            {wsAccounts.length} accounts
          </span>
        </div>

        <div className="flex items-center gap-5 flex-1 min-w-max">
          {wsAccounts.slice(0, 6).map((acc) => (
            <button
              key={acc.id}
              type="button"
              onClick={() => onNavigate('channels')}
              className="flex items-center gap-3 pr-5 border-r border-[#1F1F27] last:border-r-0 hover:opacity-90 transition-opacity text-left"
            >
              <PlatformBadge platformId={acc.platformId} size="md" />
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-white truncate max-w-[125px]">
                    {acc.displayName}
                  </span>
                  <PublishingModePill mode={acc.publishingMode} compact />
                </div>
                <div className="mt-0.5 flex items-center gap-1.5 text-xs tabular-nums">
                  <span className="font-semibold text-zinc-200">
                    {(acc.followersCount / 1000).toFixed(1)}k
                  </span>
                  <span
                    className={
                      acc.followersDeltaPct >= 0 ? 'text-[#4ADE80]' : 'text-[#EE4216]'
                    }
                  >
                    {acc.followersDeltaPct >= 0 ? '+' : ''}
                    {acc.followersDeltaPct}%
                  </span>
                </div>
              </div>
              <MiniSparkline
                values={acc.sparkline}
                positive={acc.followersDeltaPct >= 0}
              />
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => onNavigate('channels')}
          className="w-8 h-8 rounded-full bg-[#1A1A22] hover:bg-[#262632] border border-[#2C2C38] flex items-center justify-center text-zinc-300 shrink-0"
          title="View all 11 platform adapters"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>

      {/* Bottom 3-Column Bento Row (modeled on Allocation Performance / Risk Score / Industry Insights) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Channel Share & Output Bars */}
        <div className="lg:col-span-5 rounded-[24px] bg-[#111115] border border-[#22222B] p-6">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-bold text-white">Channel Performance Mix</h3>
              <p className="text-xs text-zinc-500 mt-0.5">
                Relative reach velocity across core auto-adapted networks
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('analytics')}
              className="px-3 py-1.5 rounded-full bg-[#1A1A22] hover:bg-[#23232E] border border-[#2B2B36] text-xs font-semibold text-zinc-200"
            >
              Full Report
            </button>
          </div>
          <HatchedBarChart items={channelBars} />
        </div>

        {/* ENCIF Approval Gate Score (modeled on Risk Score gauge) */}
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
              title="Open Approval Queue"
            >
              <ArrowUpRight className="w-4 h-4" />
            </button>
          </div>

          <RadialGateGauge
            score={gateReadinessScore}
            caption={
              pendingEncifCount > 0
                ? `${pendingEncifCount} draft(s) awaiting ENCIF final sign-off`
                : 'All scheduled campaign variants ENCIF-approved'
            }
          />

          <div className="mt-3 pt-3 border-t border-[#1E1E26] flex items-center justify-between gap-2">
            <span className="text-[11px] text-zinc-400 inline-flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-[#4ADE80]" />
              Mandatory pre-publish lock
            </span>
            {pendingEncifCount > 0 && (
              <button
                type="button"
                onClick={onQuickApproveAll}
                className="text-[11px] font-bold text-[#4ADE80] hover:underline"
              >
                Approve Ready
              </button>
            )}
          </div>
        </div>

        {/* Production Flags & 11-Channel Adapter Insights (modeled on Industry Insights card) */}
        <div className="lg:col-span-4 rounded-[24px] bg-[#111115] border border-[#22222B] p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-zinc-200">
                <Sparkles className="w-3.5 h-3.5 text-[#F5C518]" />
                Production & Adapter Insights
              </span>
              <button
                type="button"
                onClick={() => onNavigate('composer')}
                className="w-8 h-8 rounded-full bg-[#1A1A22] hover:bg-[#252530] border border-[#2B2B36] flex items-center justify-center text-zinc-300"
                title="Open Multi-Channel Composer"
              >
                <ArrowUpRight className="w-4 h-4" />
              </button>
            </div>

            {productionFlagged.length > 0 ? (
              <div className="mt-4 rounded-2xl bg-[#EE4216]/10 border border-[#EE4216]/30 p-3.5">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-[#EE4216] shrink-0 mt-0.5" />
                  <div>
                    <p className="text-xs font-bold text-white">
                      {productionFlagged.length} variant flagged for production before scheduling
                    </p>
                    <p className="text-xs text-zinc-300 mt-1 leading-relaxed">
                      TikTok draft needs 9:16 vertical footage & licensed audio. Swap in the approved vertical clip from the Content Bank in one click.
                    </p>
                  </div>
                </div>
              </div>
            ) : (
              <div className="mt-4 rounded-2xl bg-[#4ADE80]/10 border border-[#4ADE80]/25 p-3.5 flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[#4ADE80] shrink-0 mt-0.5" />
                <p className="text-xs text-zinc-200 leading-relaxed">
                  All active campaign variants have cleared asset, aspect-ratio, and audio validation checks.
                </p>
              </div>
            )}

            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => onNavigate('composer')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#EE4216] hover:bg-[#FF5226] text-white text-xs font-bold transition-colors"
              >
                <Layers className="w-3.5 h-3.5" />
                Adapt 1 Brief → 5+ Channels
              </button>
              <button
                type="button"
                onClick={() => onNavigate('calendar')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1A1A22] hover:bg-[#23232E] border border-[#2B2B36] text-zinc-200 text-xs font-bold transition-colors"
              >
                <Send className="w-3.5 h-3.5" />
                Open Queue
              </button>
            </div>
          </div>

          {/* Circular Platform Catalog Strip (modeled on bottom media logos in Industry Insights) */}
          <div className="mt-5 pt-4 border-t border-[#1E1E26]">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[11px] font-semibold text-zinc-400">
                11-Channel Adapter Catalog (+ GBP Optional)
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
