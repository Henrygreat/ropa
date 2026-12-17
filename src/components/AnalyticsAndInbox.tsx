import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Clock,
  ExternalLink,
  Inbox,
  Info,
  MessageSquare,
  Plus,
  RefreshCw,
  Tag,
} from 'lucide-react';
import { apiRequest, WorkspaceSnapshot } from '../api/client';
import {
  AnalyticsRange,
  computeRangeAnalytics,
  formatMetricValue,
  formatShortDateInTz,
  formatSyncTimestamp,
  getSyncStatusDisplay,
} from '../utils/analyticsMetrics';
import { PlatformBadge } from './PlatformGlyph';

interface AnalyticsAndInboxProps {
  snapshot: WorkspaceSnapshot;
  onRefreshSnapshot: () => Promise<void>;
  onNavigate: (tab: string) => void;
  onNotify: (msg: string) => void;
}

export const AnalyticsAndInbox: React.FC<AnalyticsAndInboxProps> = ({
  snapshot,
  onRefreshSnapshot,
  onNavigate,
  onNotify,
}) => {
  const { workspace, accounts, interactions, reportingStatus, inboxStatus } = snapshot;
  const [range, setRange] = useState<AnalyticsRange>('30D');
  const [syncing, setSyncing] = useState(false);
  const [showEnquiryForm, setShowEnquiryForm] = useState(false);
  const [enquirySource, setEnquirySource] = useState('manual_enquiry');
  const [enquiryContact, setEnquiryContact] = useState('');
  const [enquirySummary, setEnquirySummary] = useState('');
  const [enquiryVariantId, setEnquiryVariantId] = useState('');
  const [savingEnquiry, setSavingEnquiry] = useState(false);

  const canSyncNow = Boolean(snapshot.permissions.capabilities['workspace:manage_settings']);
  const canLogEnquiry = Boolean(snapshot.permissions.capabilities['content:manage_drafts']);
  const tz = workspace.timezone || 'Europe/London';

  const analytics = useMemo(() => computeRangeAnalytics(snapshot, range), [snapshot, range]);
  const syncDisplay = getSyncStatusDisplay(snapshot);
  const permissionIssues = reportingStatus.permissionIssues || [];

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

  const handleLogEnquiry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!enquirySummary.trim()) return;
    setSavingEnquiry(true);
    try {
      await apiRequest(`/api/workspaces/${workspace.id}/enquiries`, {
        method: 'POST',
        body: JSON.stringify({
          source: enquirySource,
          contactName: enquiryContact.trim() || undefined,
          summary: enquirySummary.trim(),
          variantId: enquiryVariantId || null,
        }),
      });
      setEnquiryContact('');
      setEnquirySummary('');
      setEnquiryVariantId('');
      setShowEnquiryForm(false);
      onNotify('Tracked enquiry recorded.');
      await onRefreshSnapshot();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not record enquiry.');
    } finally {
      setSavingEnquiry(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header + 30D / All Switcher + Admin Sync Now + Honest Sync Status */}
      <div className="rounded-[22px] bg-[#111115] border border-[#22222B] p-5 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-xl font-extrabold text-white flex items-center gap-2">
              <BarChart3 className="w-5 h-5 text-[#EE4216]" />
              Cross-Platform Reporting & Inbox — {workspace.name}
            </h2>
            <p className="text-xs text-zinc-400">
              Live provider metrics read from PostgreSQL snapshots. Unavailable metrics show a dash (—); zero (0) appears only when confirmed by the source.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* 30D / All Filter */}
            <div
              role="group"
              aria-label="Reporting date range"
              className="flex items-center gap-1 bg-[#181820] p-1 rounded-full border border-[#2B2B38]"
            >
              {(['30D', 'ALL'] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRange(r)}
                  className={`px-3 py-1 rounded-full text-xs font-bold transition-colors ${
                    range === r
                      ? 'bg-white text-[#09090B]'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  {r === 'ALL' ? 'All' : '30D'}
                </button>
              ))}
            </div>

            {canSyncNow && (
              <button
                type="button"
                disabled={syncing}
                onClick={handleSyncNow}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#EE4216] hover:bg-[#FF5226] text-white text-xs font-extrabold disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                {syncing ? 'Syncing…' : 'Sync Now'}
              </button>
            )}
          </div>
        </div>

        {/* Sync Status Pill */}
        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full font-bold border ${
              syncDisplay.kind === 'SYNCED'
                ? 'bg-[#4ADE80]/10 border-[#4ADE80]/30 text-[#4ADE80]'
                : syncDisplay.kind === 'FAILED'
                ? 'bg-rose-500/15 border-rose-500/35 text-rose-300'
                : 'bg-[#F5C518]/10 border-[#F5C518]/30 text-[#F5C518]'
            }`}
          >
            {syncDisplay.kind === 'SYNCED' ? (
              <CheckCircle2 className="w-3.5 h-3.5" />
            ) : syncDisplay.kind === 'FAILED' ? (
              <AlertTriangle className="w-3.5 h-3.5" />
            ) : (
              <Clock className="w-3.5 h-3.5" />
            )}
            {syncDisplay.label}
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-xl bg-[#16161D] border border-[#262634] px-3 py-1 text-[11px] text-zinc-300">
            <Info className="w-3.5 h-3.5 text-[#F5C518] shrink-0" />
            <span>
              <strong>Scope:</strong> {range === '30D' ? 'Last 30 days' : 'All time'} ({tz}) ·{' '}
              {analytics.syncedPostsInRange.length} synced post
              {analytics.syncedPostsInRange.length === 1 ? '' : 's'}
            </span>
          </span>
        </div>

        {/* Provider Permission Denial & Reconnect Guidance */}
        {(syncDisplay.kind === 'FAILED' || permissionIssues.length > 0) && (
          <div className="rounded-2xl bg-rose-500/10 border border-rose-500/35 p-4 space-y-2">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1.5 min-w-0 flex-1">
                <p className="text-xs font-extrabold text-rose-200 flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  {permissionIssues.length > 0
                    ? 'Provider Permission Denial / Reconnect Required'
                    : 'Analytics Sync Failed'}
                </p>
                {permissionIssues.length > 0 ? (
                  permissionIssues.map((issue) => (
                    <div key={issue.accountId} className="text-xs text-zinc-200 space-y-0.5">
                      <p className="break-words">
                        <strong>{issue.accountDisplayName}</strong> ({issue.platformId}) —{' '}
                        {issue.missingPermissions.length > 0 && (
                          <>
                            Missing permission(s):{' '}
                            <code className="px-1.5 py-0.5 rounded bg-black/40 text-rose-200 font-mono text-[11px]">
                              {issue.missingPermissions.join(', ')}
                            </code>
                            .{' '}
                          </>
                        )}
                        <strong className={issue.needsReconnect ? 'text-rose-200' : 'text-zinc-300'}>
                          {issue.needsReconnect
                            ? 'Account needs reconnecting.'
                            : 'Reconnect not required.'}
                        </strong>
                      </p>
                      <p className="text-[11px] text-zinc-400 break-words">{issue.reason}</p>
                    </div>
                  ))
                ) : (
                  <p className="text-xs text-zinc-200 break-words">{syncDisplay.detail}</p>
                )}
              </div>
              {permissionIssues.some((p) => p.needsReconnect) && (
                <button
                  type="button"
                  onClick={() => onNavigate('channels')}
                  className="px-3 py-1.5 rounded-xl bg-rose-500 hover:bg-rose-400 text-white text-xs font-extrabold shrink-0"
                >
                  Reconnect Account in Channels
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* 4 Provider Social KPI Cards (Strictly Social Metrics — Dash when Unavailable, 0 only when Confirmed) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {[
          {
            label: `Synced Reach (${range === '30D' ? '30D' : 'All'})`,
            value: formatMetricValue(analytics.totalReach),
            accent: '#EE4216',
            source:
              analytics.totalReach !== null
                ? 'Meta Graph API (reach / unique views)'
                : 'Unavailable until synced',
          },
          {
            label: `Synced Views (${range === '30D' ? '30D' : 'All'})`,
            value: formatMetricValue(analytics.totalViews),
            accent: '#A855F7',
            source:
              analytics.totalViews !== null
                ? 'Meta Graph API (views / post_media_view)'
                : 'Unavailable until synced',
          },
          {
            label: `Synced Engagement (${range === '30D' ? '30D' : 'All'})`,
            value: formatMetricValue(analytics.totalEngagement),
            accent: '#F5C518',
            source:
              analytics.totalEngagement !== null
                ? 'Meta Graph API (interactions / reactions+comments+shares)'
                : 'Unavailable until synced',
          },
          {
            label: `Tracked Clicks (${range === '30D' ? '30D' : 'All'})`,
            value: formatMetricValue(analytics.totalClicks),
            accent: '#38BDF8',
            source:
              analytics.totalClicks !== null
                ? 'Confirmed Click Tracker'
                : 'Not exposed by IG/FB post insights',
          },
        ].map((card) => (
          <div
            key={card.label}
            className="rounded-[22px] bg-[#111115] border border-[#22222B] p-5"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-zinc-400">
              <span className="w-1 h-4 rounded-full" style={{ backgroundColor: card.accent }} />
              {card.label}
            </div>
            <p className="mt-2.5 text-3xl font-extrabold text-white tabular-nums">{card.value}</p>
            <p className="mt-2 inline-flex items-center gap-1 text-[10px] text-zinc-400 bg-[#17171E] border border-[#252530] px-2 py-0.5 rounded-full">
              <Tag className="w-2.5 h-2.5 shrink-0" />
              <span className="truncate">{card.source}</span>
            </p>
          </div>
        ))}
      </div>

      {/* Post-Level Metrics Table */}
      <div className="rounded-[22px] bg-[#111115] border border-[#22222B] p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-extrabold text-white">
            Published Post Performance ({analytics.publishedPostsInRange.length} in{' '}
            {range === '30D' ? 'Last 30 Days' : 'All Time'})
          </h3>
          <span className="text-[11px] text-zinc-400">
            Instagram: views, reach, likes, comments, shares, saved · Facebook: post_media_view,
            post_total_media_view_unique, reactions, comments, shares
          </span>
        </div>

        {analytics.publishedPostsInRange.length === 0 ? (
          <p className="text-xs text-zinc-400">
            No published posts in the selected {range === '30D' ? '30-day' : 'all-time'} range yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#23232D] text-[10px] uppercase text-zinc-500">
                  <th className="pb-2 pr-3">Post & Provider ID</th>
                  <th className="pb-2 px-2">Published</th>
                  <th className="pb-2 px-2 text-right">Reach</th>
                  <th className="pb-2 px-2 text-right">Views</th>
                  <th className="pb-2 px-2 text-right">Engagement</th>
                  <th className="pb-2 px-2 text-right">Clicks</th>
                  <th className="pb-2 pl-3">Sync Status & Source</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1D1D25]">
                {analytics.publishedPostsInRange.map((v) => {
                  const m = v.metrics[0] || null;
                  const acc = accounts.find((a) => a.id === v.accountId);
                  const rowSyncStatus = m?.syncStatus || 'AWAITING_FIRST_SYNC';
                  return (
                    <tr key={v.id}>
                      <td className="py-3 pr-3">
                        <div className="flex items-start gap-2">
                          <PlatformBadge platformId={v.platformId} size="xs" />
                          <div className="min-w-0">
                            <p className="font-bold text-white break-words">
                              {v.headline || v.caption.slice(0, 48)}
                            </p>
                            <p className="text-[10px] text-zinc-400">
                              {acc?.displayName || v.platformId}
                              {m?.postType ? ` · ${m.postType}` : ''}
                              {v.externalPostId ? ` · ID: ${v.externalPostId}` : ' · No provider post ID'}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-2 text-zinc-300 whitespace-nowrap">
                        {formatShortDateInTz(v.publishedAt || v.scheduledFor, tz)}
                      </td>
                      <td className="py-3 px-2 text-right font-semibold text-white tabular-nums">
                        {formatMetricValue(rowSyncStatus === 'SYNCED' ? m?.reach : null)}
                      </td>
                      <td className="py-3 px-2 text-right font-semibold text-purple-300 tabular-nums">
                        {formatMetricValue(rowSyncStatus === 'SYNCED' ? m?.views : null)}
                      </td>
                      <td className="py-3 px-2 text-right font-semibold text-[#F5C518] tabular-nums">
                        {formatMetricValue(rowSyncStatus === 'SYNCED' ? m?.engagement : null)}
                      </td>
                      <td className="py-3 px-2 text-right font-semibold text-sky-300 tabular-nums">
                        {formatMetricValue(rowSyncStatus === 'SYNCED' ? m?.clicks : null)}
                      </td>
                      <td className="py-3 pl-3">
                        {rowSyncStatus === 'SYNCED' && m ? (
                          <div className="space-y-0.5">
                            <span className="inline-block px-2 py-0.5 rounded bg-[#4ADE80]/10 border border-[#4ADE80]/30 text-[10px] font-bold text-[#4ADE80]">
                              Last synced {formatSyncTimestamp(m.syncedAt, tz)}
                            </span>
                            <p className="text-[10px] text-zinc-400">{m.metricSource}</p>
                          </div>
                        ) : rowSyncStatus === 'FAILED' && m ? (
                          <div className="space-y-0.5 max-w-xs">
                            <span className="inline-block px-2 py-0.5 rounded bg-rose-500/15 border border-rose-500/35 text-[10px] font-bold text-rose-300">
                              Sync failed{m.needsReconnect ? ' · Reconnect needed' : ''}
                            </span>
                            {m.missingPermissions && m.missingPermissions.length > 0 && (
                              <p className="text-[10px] font-mono text-rose-200">
                                Missing: {m.missingPermissions.join(', ')}
                              </p>
                            )}
                            {m.lastErrorMessage && (
                              <p className="text-[10px] text-zinc-400 break-words">
                                {m.lastErrorMessage}
                              </p>
                            )}
                          </div>
                        ) : (
                          <span className="inline-block px-2 py-0.5 rounded bg-[#181821] border border-[#282834] text-[10px] text-zinc-400">
                            Awaiting first sync
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Strictly Separate Tracked Enquiries & Conversions Section */}
      <div className="rounded-[24px] bg-[#111115] border border-[#22222B] p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-extrabold text-white flex items-center gap-2">
              <Inbox className="w-4 h-4 text-[#4ADE80]" />
              Tracked Enquiries & Conversions ({formatMetricValue(analytics.totalEnquiries)})
            </h3>
            <p className="text-xs text-zinc-400 mt-0.5">
              Kept strictly separate from platform reach and engagement. Counted only from actual enquiry records or tracked conversions in PostgreSQL ({range === '30D' ? 'Last 30 days' : 'All time'}).
            </p>
          </div>
          {canLogEnquiry && (
            <button
              type="button"
              onClick={() => setShowEnquiryForm((prev) => !prev)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#1A1A22] hover:bg-[#242430] border border-[#2D2D3B] text-xs font-bold text-white"
            >
              <Plus className="w-3.5 h-3.5" />
              Record Enquiry
            </button>
          )}
        </div>

        {showEnquiryForm && (
          <form
            onSubmit={handleLogEnquiry}
            className="rounded-2xl bg-[#16161C] border border-[#262634] p-4 grid grid-cols-1 md:grid-cols-2 gap-3 text-xs"
          >
            <div>
              <label className="block text-[11px] font-bold text-zinc-300 mb-1">Source</label>
              <select
                value={enquirySource}
                onChange={(e) => setEnquirySource(e.target.value)}
                className="w-full rounded-xl bg-[#101015] border border-[#2B2B38] px-3 py-2 text-white"
              >
                <option value="manual_enquiry">Manual Client Enquiry</option>
                <option value="utm_conversion">UTM Tracked Conversion</option>
                <option value="crm_webhook">CRM / Website Form</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-zinc-300 mb-1">
                Contact Name (optional)
              </label>
              <input
                type="text"
                value={enquiryContact}
                onChange={(e) => setEnquiryContact(e.target.value)}
                placeholder="e.g. Visitor enquiry"
                className="w-full rounded-xl bg-[#101015] border border-[#2B2B38] px-3 py-2 text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-zinc-300 mb-1">
                Attributed Post (optional)
              </label>
              <select
                value={enquiryVariantId}
                onChange={(e) => setEnquiryVariantId(e.target.value)}
                className="w-full rounded-xl bg-[#101015] border border-[#2B2B38] px-3 py-2 text-white"
              >
                <option value="">Workspace-level (unattributed)</option>
                {analytics.publishedPostsInRange.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.platformId} · {v.headline || v.caption.slice(0, 40)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-zinc-300 mb-1">Summary</label>
              <input
                type="text"
                required
                value={enquirySummary}
                onChange={(e) => setEnquirySummary(e.target.value)}
                placeholder="e.g. Asked about Sunday service time via link in bio"
                className="w-full rounded-xl bg-[#101015] border border-[#2B2B38] px-3 py-2 text-white"
              />
            </div>
            <div className="md:col-span-2 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowEnquiryForm(false)}
                className="px-3 py-1.5 rounded-xl bg-[#1E1E28] text-zinc-300 font-bold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingEnquiry}
                className="px-4 py-1.5 rounded-xl bg-[#4ADE80] text-[#09090B] font-extrabold disabled:opacity-50"
              >
                {savingEnquiry ? 'Saving…' : 'Save Enquiry Record'}
              </button>
            </div>
          </form>
        )}

        {analytics.enquiriesInRange.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#2C2C38] p-5 text-center text-xs text-zinc-400">
            {analytics.totalEnquiries === null
              ? 'No enquiry records or tracked conversions have been logged for this workspace yet (displayed as —).'
              : 'No tracked enquiries occurred in the last 30 days (confirmed 0 in 30D).'}
          </div>
        ) : (
          <div className="space-y-2">
            {analytics.enquiriesInRange.map((eq) => (
              <div
                key={eq.id}
                className="rounded-xl bg-[#16161C] border border-[#252530] px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-bold text-white break-words">{eq.summary}</p>
                  <p className="text-[11px] text-zinc-400">
                    {eq.contactName ? `${eq.contactName} · ` : ''}Source: {eq.source}
                  </p>
                </div>
                <span className="text-[11px] text-zinc-400 shrink-0">
                  {formatSyncTimestamp(eq.occurredAt, tz)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Honest Unified Inbox */}
      <div className="rounded-[24px] bg-[#111115] border border-[#22222B] p-6 space-y-4">
        <div>
          <h3 className="text-base font-extrabold text-white flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-[#4ADE80]" />
            Provider Comments & Inbox ({interactions.length})
          </h3>
          <p className="text-xs text-zinc-400 mt-0.5">{inboxStatus.note}</p>
        </div>

        {interactions.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#2C2C38] p-6 text-center text-xs text-zinc-400">
            Inbox unavailable until a verified provider connection with comment/message scopes syncs live interactions.
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {interactions.map((item) => (
              <div
                key={item.id}
                className="rounded-2xl bg-[#16161C] border border-[#252530] p-4 space-y-2.5"
              >
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-2.5">
                    <PlatformBadge platformId={item.platformId} size="sm" />
                    <div>
                      <p className="text-xs font-bold text-white">{item.authorName}</p>
                      <p className="text-[10px] text-zinc-500">
                        {item.kind.toUpperCase()} · Source: {item.sourceLabel}
                      </p>
                    </div>
                  </div>
                  <a
                    href={item.nativeUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-[#F5C518] hover:underline"
                  >
                    Open Native <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
                <p className="text-xs text-zinc-200 bg-[#111116] rounded-xl p-3 border border-[#22222C]">
                  “{item.message}”
                </p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
