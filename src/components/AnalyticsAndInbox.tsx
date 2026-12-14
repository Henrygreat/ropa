import React, { useMemo, useState } from 'react';
import {
  BarChart3,
  CheckCircle2,
  ExternalLink,
  MessageSquare,
  Send,
  Tag,
} from 'lucide-react';
import { adapterRegistry } from '../adapters/registry';
import { RupaAppState } from '../data/demoSeed';
import { PlatformBadge } from './PlatformGlyph';

interface AnalyticsAndInboxProps {
  state: RupaAppState;
  onReplyInbox: (interactionId: string, replyText: string) => void;
}

export const AnalyticsAndInbox: React.FC<AnalyticsAndInboxProps> = ({
  state,
  onReplyInbox,
}) => {
  const [clientFilter, setClientFilter] = useState<string>(state.activeWorkspaceId);
  const [platformFilter, setPlatformFilter] = useState<string>('all');
  const [campaignFilter, setCampaignFilter] = useState<string>('all');
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});

  const publishedPosts = useMemo(() => {
    return state.variants
      .filter((v) => v.metrics && (v.status === 'published_auto' || v.status === 'published_manual'))
      .filter((v) => (clientFilter === 'all' ? true : v.workspaceId === clientFilter))
      .filter((v) => (platformFilter === 'all' ? true : v.platformId === platformFilter))
      .filter((v) => (campaignFilter === 'all' ? true : v.campaignId === campaignFilter));
  }, [state.variants, clientFilter, platformFilter, campaignFilter]);

  const totals = useMemo(() => {
    return publishedPosts.reduce(
      (acc, v) => ({
        reach: acc.reach + (v.metrics?.reach ?? 0),
        engagement: acc.engagement + (v.metrics?.engagement ?? 0),
        clicks: acc.clicks + (v.metrics?.clicks ?? 0),
        enquiries: acc.enquiries + (v.metrics?.trackedEnquiries ?? 0),
      }),
      { reach: 0, engagement: 0, clicks: 0, enquiries: 0 }
    );
  }, [publishedPosts]);

  // Platform rollup table
  const platformRollup = useMemo(() => {
    const map = new Map<
      string,
      {
        platformId: string;
        posts: number;
        reach: number;
        engagement: number;
        clicks: number;
        enquiries: number;
        source: string;
      }
    >();
    for (const v of publishedPosts) {
      const cur = map.get(v.platformId) ?? {
        platformId: v.platformId,
        posts: 0,
        reach: 0,
        engagement: 0,
        clicks: 0,
        enquiries: 0,
        source: v.metrics?.metricSource ?? adapterRegistry.get(v.platformId).analyticsSourceLabel,
      };
      cur.posts += 1;
      cur.reach += v.metrics?.reach ?? 0;
      cur.engagement += v.metrics?.engagement ?? 0;
      cur.clicks += v.metrics?.clicks ?? 0;
      cur.enquiries += v.metrics?.trackedEnquiries ?? 0;
      map.set(v.platformId, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.reach - a.reach);
  }, [publishedPosts]);

  const filteredInbox = useMemo(() => {
    return state.inbox
      .filter((i) => (clientFilter === 'all' ? true : i.workspaceId === clientFilter))
      .filter((i) => (platformFilter === 'all' ? true : i.platformId === platformFilter));
  }, [state.inbox, clientFilter, platformFilter]);

  const submitReply = (id: string) => {
    const text = (replyDrafts[id] ?? '').trim();
    if (!text) return;
    onReplyInbox(id, text);
    setReplyDrafts((prev) => ({ ...prev, [id]: '' }));
  };

  return (
    <div className="space-y-6">
      {/* Header + Filters */}
      <div className="rounded-[22px] bg-[#111115] border border-[#22222B] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-xl font-extrabold text-white flex items-center gap-2">
              <BarChart3 className="w-5 h-5 text-[#EE4216]" />
              Cross-Platform Reporting & Unified Comments Inbox
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Results by client, campaign, platform and post — with explicit source labels on every metric and API-scoped reply actions.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-[#1E1E26]">
          <select
            value={clientFilter}
            onChange={(e) => setClientFilter(e.target.value)}
            className="rounded-xl bg-[#17171D] border border-[#282834] px-3 py-2 text-xs font-semibold text-white"
          >
            <option value="all">All Clients</option>
            {state.workspaces.map((ws) => (
              <option key={ws.id} value={ws.id}>
                {ws.name}
              </option>
            ))}
          </select>

          <select
            value={campaignFilter}
            onChange={(e) => setCampaignFilter(e.target.value)}
            className="rounded-xl bg-[#17171D] border border-[#282834] px-3 py-2 text-xs font-semibold text-white"
          >
            <option value="all">All Campaigns</option>
            {state.campaigns.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>

          <select
            value={platformFilter}
            onChange={(e) => setPlatformFilter(e.target.value)}
            className="rounded-xl bg-[#17171D] border border-[#282834] px-3 py-2 text-xs font-semibold text-white"
          >
            <option value="all">All Platforms</option>
            {adapterRegistry.listAll().map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* 4 Top Metric Cards with Explicit Source Labels */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {[
          {
            label: 'Total Reach',
            value: totals.reach.toLocaleString(),
            accent: '#EE4216',
            source: 'Platform Native APIs + Manual URL Logs',
          },
          {
            label: 'Total Engagement',
            value: totals.engagement.toLocaleString(),
            accent: '#F5C518',
            source: 'Likes, Comments, Shares, Saves (Native APIs)',
          },
          {
            label: 'Outbound Clicks',
            value: totals.clicks.toLocaleString(),
            accent: '#38BDF8',
            source: 'Platform Link Insights + ENCIF UTM',
          },
          {
            label: 'Tracked Enquiries',
            value: totals.enquiries.toLocaleString(),
            accent: '#4ADE80',
            source: 'ENCIF UTM Attribution & Form Tracker',
          },
        ].map((card) => (
          <div
            key={card.label}
            className="rounded-[22px] bg-[#111115] border border-[#22222B] p-5"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-zinc-400">
              <span
                className="w-1 h-4 rounded-full"
                style={{ backgroundColor: card.accent }}
              />
              {card.label}
            </div>
            <p className="mt-2.5 text-3xl font-extrabold text-white tabular-nums">
              {card.value}
            </p>
            <p className="mt-2 inline-flex items-center gap-1 text-[10px] text-zinc-400 bg-[#17171E] border border-[#252530] px-2 py-0.5 rounded-full">
              <Tag className="w-2.5 h-2.5 text-zinc-400" />
              Source: {card.source}
            </p>
          </div>
        ))}
      </div>

      {/* Platform Rollup + Post-Level Breakdown Table */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-5 rounded-[22px] bg-[#111115] border border-[#22222B] p-5 space-y-3">
          <h3 className="text-sm font-extrabold text-white">Results by Platform</h3>
          <div className="space-y-2.5">
            {platformRollup.map((row) => {
              const adapter = adapterRegistry.get(row.platformId as never);
              return (
                <div
                  key={row.platformId}
                  className="rounded-2xl bg-[#16161C] border border-[#252530] p-3.5 space-y-2"
                >
                  <div className="flex items-center justify-between">
                    <PlatformBadge platformId={adapter.id} size="sm" showName />
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#101014] border border-[#272734] text-zinc-300 font-semibold">
                      Source: {row.source}
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-2 text-center pt-1">
                    <div className="rounded-lg bg-[#111116] p-2">
                      <span className="block text-[10px] text-zinc-500">Reach</span>
                      <span className="text-xs font-bold text-white tabular-nums">
                        {row.reach.toLocaleString()}
                      </span>
                    </div>
                    <div className="rounded-lg bg-[#111116] p-2">
                      <span className="block text-[10px] text-zinc-500">Engage</span>
                      <span className="text-xs font-bold text-[#F5C518] tabular-nums">
                        {row.engagement.toLocaleString()}
                      </span>
                    </div>
                    <div className="rounded-lg bg-[#111116] p-2">
                      <span className="block text-[10px] text-zinc-500">Clicks</span>
                      <span className="text-xs font-bold text-sky-300 tabular-nums">
                        {row.clicks.toLocaleString()}
                      </span>
                    </div>
                    <div className="rounded-lg bg-[#111116] p-2">
                      <span className="block text-[10px] text-zinc-500">Enquiries</span>
                      <span className="text-xs font-bold text-[#4ADE80] tabular-nums">
                        {row.enquiries}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
            {platformRollup.length === 0 && (
              <p className="text-xs text-zinc-400">No published metrics match this filter yet.</p>
            )}
          </div>
        </div>

        {/* Post-Level Performance Table */}
        <div className="xl:col-span-7 rounded-[22px] bg-[#111115] border border-[#22222B] p-5 overflow-hidden">
          <h3 className="text-sm font-extrabold text-white mb-3">
            Post-Level Performance & Metric Source Audit ({publishedPosts.length})
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#23232D] text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                  <th className="pb-2.5 pr-3">Channel & Post</th>
                  <th className="pb-2.5 px-2 text-right">Reach</th>
                  <th className="pb-2.5 px-2 text-right">Engage</th>
                  <th className="pb-2.5 px-2 text-right">Clicks</th>
                  <th className="pb-2.5 px-2 text-right">Enquiries</th>
                  <th className="pb-2.5 pl-3">Data Source</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1D1D25] text-xs">
                {publishedPosts.map((post) => {
                  const acc = state.accounts.find((a) => a.id === post.accountId);
                  return (
                    <tr key={post.id} className="hover:bg-[#16161D]">
                      <td className="py-3 pr-3">
                        <div className="flex items-center gap-2.5">
                          <PlatformBadge platformId={post.platformId} size="xs" />
                          <div className="min-w-0">
                            <p className="font-bold text-white truncate max-w-[200px]">
                              {post.headline || post.caption.slice(0, 40)}
                            </p>
                            <p className="text-[10px] text-zinc-400">{acc?.displayName}</p>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-2 text-right font-semibold text-white tabular-nums">
                        {post.metrics?.reach.toLocaleString()}
                      </td>
                      <td className="py-3 px-2 text-right font-semibold text-[#F5C518] tabular-nums">
                        {post.metrics?.engagement.toLocaleString()}
                      </td>
                      <td className="py-3 px-2 text-right font-semibold text-sky-300 tabular-nums">
                        {post.metrics?.clicks.toLocaleString()}
                      </td>
                      <td className="py-3 px-2 text-right font-extrabold text-[#4ADE80] tabular-nums">
                        {post.metrics?.trackedEnquiries}
                      </td>
                      <td className="py-3 pl-3">
                        <span className="inline-block px-2 py-0.5 rounded bg-[#181821] border border-[#282834] text-[10px] text-zinc-300 whitespace-nowrap">
                          {post.metrics?.metricSource}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Unified Inbox & Comments Section */}
      <div className="rounded-[24px] bg-[#111115] border border-[#22222B] p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-extrabold text-white flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-[#4ADE80]" />
              Unified Comments & Inbox Management ({filteredInbox.length})
            </h3>
            <p className="text-xs text-zinc-400 mt-0.5">
              Reply directly where the connected platform adapter exposes Comments/Inbox APIs; open native link where platform permissions restrict direct replies.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {filteredInbox.map((item) => {
            const acc = state.accounts.find((a) => a.id === item.accountId);
            return (
              <div
                key={item.id}
                className="rounded-2xl bg-[#16161C] border border-[#252530] p-4 flex flex-col justify-between gap-3"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <PlatformBadge platformId={item.platformId} size="sm" />
                      <div>
                        <p className="text-xs font-bold text-white">
                          {item.authorName}{' '}
                          <span className="text-zinc-400 font-normal">
                            ({item.authorHandle})
                          </span>
                        </p>
                        <p className="text-[10px] text-zinc-500">
                          {acc?.displayName} · {item.kind.toUpperCase()} ·{' '}
                          {item.sourceLabel}
                        </p>
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        item.status === 'replied'
                          ? 'bg-[#4ADE80]/15 text-[#4ADE80]'
                          : 'bg-[#F5C518]/15 text-[#F5C518]'
                      }`}
                    >
                      {item.status === 'replied' ? 'Replied ✓' : 'Open'}
                    </span>
                  </div>

                  <p className="mt-3 text-xs text-zinc-200 leading-relaxed bg-[#111116] rounded-xl p-3 border border-[#22222C]">
                    “{item.message}”
                  </p>

                  {item.replyText && (
                    <div className="mt-2.5 rounded-xl bg-[#4ADE80]/10 border border-[#4ADE80]/25 p-3 text-xs text-[#86EFAC]">
                      <span className="font-bold text-[#4ADE80] block text-[10px] uppercase mb-0.5">
                        ENCIF Reply Sent via {item.sourceLabel}
                      </span>
                      {item.replyText}
                    </div>
                  )}
                </div>

                {item.canReplyViaApi ? (
                  <div className="flex items-center gap-2 pt-2 border-t border-[#22222C]">
                    <input
                      placeholder="Write ENCIF response via official API..."
                      value={replyDrafts[item.id] ?? ''}
                      onChange={(e) =>
                        setReplyDrafts((prev) => ({ ...prev, [item.id]: e.target.value }))
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') submitReply(item.id);
                      }}
                      className="flex-1 rounded-xl bg-[#101014] border border-[#2A2A36] px-3 py-2 text-xs text-white focus:outline-none focus:border-[#4ADE80]"
                    />
                    <button
                      type="button"
                      onClick={() => submitReply(item.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#3BD070] text-[#09090B] text-xs font-extrabold"
                    >
                      <Send className="w-3.5 h-3.5" />
                      Reply
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center justify-between pt-2 border-t border-[#22222C] text-[11px]">
                    <span className="text-zinc-400">
                      Direct API reply unavailable until OAuth verified
                    </span>
                    <a
                      href={item.nativeUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-bold text-[#F5C518] hover:underline"
                    >
                      Open Native Thread <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
