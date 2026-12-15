import React from 'react';
import { BarChart3, ExternalLink, Info, MessageSquare, Tag } from 'lucide-react';
import { WorkspaceSnapshot } from '../api/client';
import { PlatformBadge } from './PlatformGlyph';

interface AnalyticsAndInboxProps {
  snapshot: WorkspaceSnapshot;
}

export const AnalyticsAndInbox: React.FC<AnalyticsAndInboxProps> = ({ snapshot }) => {
  const { workspace, accounts, variants, interactions, reportingStatus, inboxStatus } = snapshot;

  const publishedWithMetrics = variants.filter((v) => v.metrics.length > 0);
  const totals = publishedWithMetrics.reduce(
    (acc, v) => {
      const m = v.metrics[0];
      return {
        reach: acc.reach + (m?.reach ?? 0),
        engagement: acc.engagement + (m?.engagement ?? 0),
        clicks: acc.clicks + (m?.clicks ?? 0),
        enquiries: acc.enquiries + (m?.trackedEnquiries ?? 0),
      };
    },
    { reach: 0, engagement: 0, clicks: 0, enquiries: 0 }
  );

  return (
    <div className="space-y-6">
      <div className="rounded-[22px] bg-[#111115] border border-[#22222B] p-5 space-y-2">
        <h2 className="text-xl font-extrabold text-white flex items-center gap-2">
          <BarChart3 className="w-5 h-5 text-[#EE4216]" />
          Cross-Platform Reporting & Inbox — {workspace.name}
        </h2>
        <p className="text-xs text-zinc-400">
          Every figure below is read directly from PostgreSQL and labeled by its real source and availability. Simulated metrics and fake replies have been removed.
        </p>
        <div className="inline-flex items-center gap-2 rounded-xl bg-[#16161D] border border-[#262634] px-3 py-1.5 text-[11px] text-zinc-300">
          <Info className="w-3.5 h-3.5 text-[#F5C518]" />
          <span>
            <strong>Data Source Status:</strong> {reportingStatus.note}
          </span>
        </div>
      </div>

      {/* 4 Top KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {[
          {
            label: 'Synced Reach',
            value: publishedWithMetrics.length ? totals.reach.toLocaleString() : '—',
            accent: '#EE4216',
            source: publishedWithMetrics.length
              ? 'PostgreSQL PostMetricSnapshot'
              : 'Unavailable until provider sync',
          },
          {
            label: 'Synced Engagement',
            value: publishedWithMetrics.length ? totals.engagement.toLocaleString() : '—',
            accent: '#F5C518',
            source: publishedWithMetrics.length
              ? 'PostgreSQL PostMetricSnapshot'
              : 'Unavailable until provider sync',
          },
          {
            label: 'Tracked Clicks',
            value: publishedWithMetrics.length ? totals.clicks.toLocaleString() : '—',
            accent: '#38BDF8',
            source: publishedWithMetrics.length
              ? 'Provider API / UTM Tracker'
              : 'Unavailable until provider sync',
          },
          {
            label: 'Tracked Enquiries',
            value: publishedWithMetrics.length ? totals.enquiries.toLocaleString() : '—',
            accent: '#4ADE80',
            source: publishedWithMetrics.length
              ? 'ENCIF UTM Attribution'
              : 'Unavailable until UTM attribution linked',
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
              <Tag className="w-2.5 h-2.5" />
              {card.source}
            </p>
          </div>
        ))}
      </div>

      {/* Post-Level Metrics Table */}
      <div className="rounded-[22px] bg-[#111115] border border-[#22222B] p-5">
        <h3 className="text-sm font-extrabold text-white mb-3">
          Recorded Post Performance Snapshots ({publishedWithMetrics.length})
        </h3>
        {publishedWithMetrics.length === 0 ? (
          <p className="text-xs text-zinc-400">
            No synced metric snapshots recorded for {workspace.name} yet. Metrics appear here only after a verified provider sync writes real snapshots into PostgreSQL.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#23232D] text-[10px] uppercase text-zinc-500">
                  <th className="pb-2 pr-3">Post</th>
                  <th className="pb-2 px-2 text-right">Reach</th>
                  <th className="pb-2 px-2 text-right">Engage</th>
                  <th className="pb-2 px-2 text-right">Clicks</th>
                  <th className="pb-2 px-2 text-right">Enquiries</th>
                  <th className="pb-2 pl-3">Metric Source</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1D1D25]">
                {publishedWithMetrics.map((v) => {
                  const m = v.metrics[0];
                  const acc = accounts.find((a) => a.id === v.accountId);
                  return (
                    <tr key={v.id}>
                      <td className="py-3 pr-3">
                        <div className="flex items-center gap-2">
                          <PlatformBadge platformId={v.platformId} size="xs" />
                          <div>
                            <p className="font-bold text-white">{v.headline || v.caption.slice(0, 40)}</p>
                            <p className="text-[10px] text-zinc-400">{acc?.displayName}</p>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-2 text-right font-semibold text-white tabular-nums">
                        {m.reach.toLocaleString()}
                      </td>
                      <td className="py-3 px-2 text-right font-semibold text-[#F5C518] tabular-nums">
                        {m.engagement.toLocaleString()}
                      </td>
                      <td className="py-3 px-2 text-right font-semibold text-sky-300 tabular-nums">
                        {m.clicks.toLocaleString()}
                      </td>
                      <td className="py-3 px-2 text-right font-extrabold text-[#4ADE80] tabular-nums">
                        {m.trackedEnquiries}
                      </td>
                      <td className="py-3 pl-3">
                        <span className="px-2 py-0.5 rounded bg-[#181821] border border-[#282834] text-[10px] text-zinc-300">
                          {m.metricSource}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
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
