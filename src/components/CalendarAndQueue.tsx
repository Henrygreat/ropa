import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Calendar as CalendarIcon,
  CheckCircle2,
  ClipboardCopy,
  Download,
  Edit3,
  ExternalLink,
  Link2,
  MessageSquare,
  Play,
  Send,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { adapterRegistry } from '../adapters/registry';
import { apiRequest, ApiVariant, WorkspaceSnapshot } from '../api/client';
import {
  ConnectionStatePill,
  EligibilityPill,
  PlatformBadge,
  VariantStatusPill,
} from './PlatformGlyph';

interface CalendarAndQueueProps {
  snapshot: WorkspaceSnapshot;
  onRefreshSnapshot: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export const CalendarAndQueue: React.FC<CalendarAndQueueProps> = ({
  snapshot,
  onRefreshSnapshot,
  onNotify,
}) => {
  const { workspace, accounts, assets, campaigns, variants, publishJobs, permissions } = snapshot;

  const canManageDrafts = Boolean(permissions.capabilities['content:manage_drafts']);
  const canFinalApprove = Boolean(permissions.capabilities['content:final_approve']);
  const canPublish = Boolean(permissions.capabilities['content:publish_or_queue']);
  const canManualHandoff = Boolean(permissions.capabilities['content:manual_handoff']);

  const [channelFilter, setChannelFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [viewMode, setViewMode] = useState<'calendar' | 'jobs'>('calendar');

  // Inline Edit modal (demonstrates contentVersion increment + approval revocation + job cancellation)
  const [editingVariant, setEditingVariant] = useState<ApiVariant | null>(null);
  const [editHeadline, setEditHeadline] = useState('');
  const [editCaption, setEditCaption] = useState('');
  const [editBusy, setEditBusy] = useState(false);

  // Manual Handoff modal
  const [handoffVariant, setHandoffVariant] = useState<ApiVariant | null>(null);
  const [liveUrlDraft, setLiveUrlDraft] = useState('');
  const [reminderDraft, setReminderDraft] = useState('');
  const [reminderNoteDraft, setReminderNoteDraft] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Comment / Request Changes state per variant
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const [busyActionId, setBusyActionId] = useState<string | null>(null);

  const filteredVariants = useMemo(() => {
    return variants
      .filter((v) => (channelFilter === 'all' ? true : v.platformId === channelFilter))
      .filter((v) => (statusFilter === 'all' ? true : v.status === statusFilter));
  }, [variants, channelFilter, statusFilter]);

  const handleApprove = async (variantId: string) => {
    setBusyActionId(variantId);
    try {
      await apiRequest(`/api/workspaces/${workspace.id}/variants/${variantId}/approve`, {
        method: 'POST',
      });
      onNotify('Final ENCIF approval recorded for current content version.');
      await onRefreshSnapshot();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Approval denied.');
    } finally {
      setBusyActionId(null);
    }
  };

  const handleQueueJob = async (variantId: string) => {
    setBusyActionId(variantId);
    try {
      await apiRequest(`/api/workspaces/${workspace.id}/variants/${variantId}/queue`, {
        method: 'POST',
      });
      onNotify('Durable publishing job queued in PostgreSQL.');
      await onRefreshSnapshot();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to queue publishing job.');
    } finally {
      setBusyActionId(null);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingVariant) return;
    setEditBusy(true);
    try {
      const res = await apiRequest<{
        approvalRevoked: boolean;
        cancelledJobsCount: number;
      }>(`/api/workspaces/${workspace.id}/variants/${editingVariant.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          headline: editHeadline,
          caption: editCaption,
        }),
      });
      setEditingVariant(null);
      onNotify(
        res.approvalRevoked
          ? `Draft edited — approval revoked and ${res.cancelledJobsCount} queued job(s) cancelled. Fresh ENCIF approval required.`
          : 'Draft updated in PostgreSQL.'
      );
      await onRefreshSnapshot();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update draft.');
    } finally {
      setEditBusy(false);
    }
  };

  const handlePostComment = async (variantId: string, requestChanges: boolean) => {
    const body = (commentDrafts[variantId] || '').trim();
    if (!body) return;
    setBusyActionId(variantId);
    try {
      await apiRequest(`/api/workspaces/${workspace.id}/variants/${variantId}/comments`, {
        method: 'POST',
        body: JSON.stringify({ body, requestChanges }),
      });
      setCommentDrafts((prev) => ({ ...prev, [variantId]: '' }));
      onNotify(requestChanges ? 'Change request recorded on draft.' : 'Review comment added.');
      await onRefreshSnapshot();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not post comment.');
    } finally {
      setBusyActionId(null);
    }
  };

  const handleSaveManualHandoff = async (markLive: boolean) => {
    if (!handoffVariant) return;
    try {
      await apiRequest(
        `/api/workspaces/${workspace.id}/variants/${handoffVariant.id}/manual-handoff`,
        {
          method: 'POST',
          body: JSON.stringify({
            reminderAt: reminderDraft ? new Date(reminderDraft).toISOString() : undefined,
            reminderNote: reminderNoteDraft,
            livePostUrl: markLive ? liveUrlDraft.trim() : '',
          }),
        }
      );
      setHandoffVariant(null);
      onNotify(
        markLive
          ? 'Live manual URL recorded in PostgreSQL — marked Published (Manual).'
          : 'Manual handoff reminder saved.'
      );
      await onRefreshSnapshot();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save manual handoff.');
    }
  };

  const copyCaption = async (v: ApiVariant) => {
    const text = `${v.headline ? `${v.headline}\n\n` : ''}${v.caption}${
      v.hashtags.length ? `\n\n${v.hashtags.join(' ')}` : ''
    }`;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // ignore
    }
    setCopiedId(v.id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  return (
    <div className="space-y-5">
      {/* Header & Filters */}
      <div className="rounded-[22px] bg-[#111115] border border-[#22222B] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-xl font-extrabold text-white flex items-center gap-2">
              <CalendarIcon className="w-5 h-5 text-[#EE4216]" />
              Unified Calendar, Review & Durable Queue — {workspace.name}
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Approvals are pinned to content versions (v1, v2…). Editing approved copy or media automatically revokes approval and cancels queued worker jobs.
            </p>
          </div>

          <div className="inline-flex rounded-xl bg-[#17171E] border border-[#262632] p-1">
            <button
              type="button"
              onClick={() => setViewMode('calendar')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold ${
                viewMode === 'calendar' ? 'bg-[#EE4216] text-white' : 'text-zinc-400 hover:text-white'
              }`}
            >
              Drafts & Calendar ({filteredVariants.length})
            </button>
            <button
              type="button"
              onClick={() => setViewMode('jobs')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold ${
                viewMode === 'jobs' ? 'bg-[#EE4216] text-white' : 'text-zinc-400 hover:text-white'
              }`}
            >
              Durable Publish Jobs ({publishJobs.length})
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[#1E1E26]">
          <select
            value={channelFilter}
            onChange={(e) => setChannelFilter(e.target.value)}
            className="rounded-xl bg-[#17171D] border border-[#282834] px-3 py-2 text-xs font-semibold text-white"
          >
            <option value="all">All 11 Channels</option>
            {adapterRegistry.listAll().map((a) => (
              <option key={a.id} value={a.id.toUpperCase()}>
                {a.name}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-xl bg-[#17171D] border border-[#282834] px-3 py-2 text-xs font-semibold text-white"
          >
            <option value="all">All Statuses</option>
            {[
              'DRAFT',
              'NEEDS_PRODUCTION',
              'PENDING_ENCIF_APPROVAL',
              'ENCIF_APPROVED',
              'SCHEDULED',
              'MANUAL_HANDOFF_READY',
              'PUBLISHED_AUTO',
              'PUBLISHED_MANUAL',
              'FAILED',
            ].map((s) => (
              <option key={s} value={s}>
                {s.replace(/_/g, ' ')}
              </option>
            ))}
          </select>
        </div>
      </div>

      {viewMode === 'calendar' ? (
        <div className="space-y-3">
          {filteredVariants.length === 0 ? (
            <div className="rounded-[22px] bg-[#111115] border border-[#22222B] p-10 text-center text-xs text-zinc-400">
              No persisted drafts found for this filter. Create a campaign in the Composer to begin.
            </div>
          ) : (
            filteredVariants.map((v) => {
              const acc = accounts.find((a) => a.id === v.accountId);
              const camp = campaigns.find((c) => c.id === v.campaignId);
              const isCurrentApproved =
                v.encifApproved && v.approvedVersion === v.contentVersion;

              return (
                <div
                  key={v.id}
                  className="rounded-[22px] bg-[#111115] border border-[#22222B] p-5 space-y-4"
                >
                  <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                    <div className="flex items-start gap-3.5 min-w-0 flex-1">
                      <PlatformBadge platformId={v.platformId} size="md" />
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-extrabold text-white">
                            {acc?.displayName || v.platformId}
                          </span>
                          {acc && <ConnectionStatePill state={acc.connectionState} />}
                          {acc && (
                            <EligibilityPill
                              eligible={acc.eligibility.eligibleForAutoPublish}
                              label={acc.eligibility.statusLabel}
                            />
                          )}
                          <VariantStatusPill status={v.status} />
                          <span className="px-2 py-0.5 rounded bg-[#1A1A22] border border-[#2B2B38] text-[10px] font-mono text-zinc-300">
                            v{v.contentVersion}
                            {isCurrentApproved
                              ? ` · Approved v${v.approvedVersion}`
                              : ' · Unapproved'}
                          </span>
                        </div>

                        <p className="text-xs font-bold text-zinc-200">
                          {v.headline || camp?.title}
                        </p>
                        <p className="text-xs text-zinc-300 whitespace-pre-line leading-relaxed">
                          {v.caption}
                        </p>

                        <div className="flex flex-wrap items-center gap-3 text-[11px] text-zinc-500 pt-1">
                          <span className="font-mono text-zinc-300">
                            Scheduled: {new Date(v.scheduledFor).toLocaleString()}
                          </span>
                          <span>·</span>
                          <span>{v.assetIds.length} asset(s)</span>
                          {isCurrentApproved && v.encifApprovedBy && (
                            <span className="text-[#4ADE80] font-semibold inline-flex items-center gap-1">
                              <ShieldCheck className="w-3.5 h-3.5" />
                              Approved by {v.encifApprovedBy}
                            </span>
                          )}
                        </div>

                        {v.changeRequestedNote && (
                          <div className="rounded-xl bg-[#F5C518]/12 border border-[#F5C518]/35 px-3 py-2 text-xs text-[#FDE047] flex items-start gap-2">
                            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                            <span>
                              <strong>Changes requested:</strong> {v.changeRequestedNote}
                            </span>
                          </div>
                        )}

                        {(v.externalPostUrl || v.liveManualUrl) && (
                          <a
                            href={v.externalPostUrl || v.liveManualUrl || '#'}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-semibold text-[#4ADE80] hover:underline"
                          >
                            <Link2 className="w-3.5 h-3.5" />
                            {v.externalPostUrl || v.liveManualUrl}
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                    </div>

                    {/* Role-Aware Action Buttons (Server also enforces 403!) */}
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {canManageDrafts &&
                        v.status !== 'PUBLISHED_AUTO' &&
                        v.status !== 'PUBLISHED_MANUAL' && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingVariant(v);
                              setEditHeadline(v.headline || '');
                              setEditCaption(v.caption);
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#1A1A22] hover:bg-[#252532] border border-[#2D2D3B] text-xs font-bold text-zinc-200"
                          >
                            <Edit3 className="w-3.5 h-3.5" /> Edit Copy
                          </button>
                        )}

                      {canFinalApprove && !isCurrentApproved && (
                        <button
                          type="button"
                          disabled={busyActionId === v.id}
                          onClick={() => handleApprove(v.id)}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#4ADE80]/15 hover:bg-[#4ADE80]/25 border border-[#4ADE80]/40 text-[#4ADE80] text-xs font-bold"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Final Approve v{v.contentVersion}
                        </button>
                      )}

                      {canPublish &&
                        isCurrentApproved &&
                        acc?.eligibility.eligibleForAutoPublish &&
                        v.status !== 'PUBLISHED_AUTO' && (
                          <button
                            type="button"
                            disabled={busyActionId === v.id}
                            onClick={() => handleQueueJob(v.id)}
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#EE4216] hover:bg-[#FF5226] text-white text-xs font-extrabold"
                          >
                            <Play className="w-3.5 h-3.5" /> Queue Auto-Publish
                          </button>
                        )}

                      {canManualHandoff && (
                        <button
                          type="button"
                          onClick={() => {
                            setHandoffVariant(v);
                            setLiveUrlDraft(v.liveManualUrl || '');
                            setReminderDraft(
                              (v.manualReminderAt || v.scheduledFor).slice(0, 16)
                            );
                            setReminderNoteDraft(
                              v.manualNote || 'Copy approved caption, attach media, paste live URL.'
                            );
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#F5C518]/15 hover:bg-[#F5C518]/25 border border-[#F5C518]/35 text-[#F5C518] text-xs font-bold"
                        >
                          <Download className="w-3.5 h-3.5" /> Manual Handoff
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Review Comments & Client Reviewer Change Request Bar */}
                  <div className="pt-3 border-t border-[#1E1E27] space-y-2.5">
                    {v.comments.length > 0 && (
                      <div className="space-y-1.5">
                        {v.comments.map((c) => (
                          <div
                            key={c.id}
                            className={`rounded-xl px-3 py-2 text-xs border ${
                              c.kind === 'APPROVAL_AUDIT'
                                ? 'bg-sky-500/10 border-sky-500/25 text-sky-200'
                                : c.kind === 'CHANGE_REQUEST'
                                ? 'bg-[#F5C518]/10 border-[#F5C518]/30 text-[#FDE047]'
                                : 'bg-[#16161D] border-[#252530] text-zinc-200'
                            }`}
                          >
                            <span className="font-bold text-white">{c.author.name}</span>{' '}
                            <span className="text-[10px] opacity-70">
                              ({c.kind.replace(/_/g, ' ')} ·{' '}
                              {new Date(c.createdAt).toLocaleString()})
                            </span>
                            <p className="mt-0.5">{c.body}</p>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        placeholder="Add review comment or change request note…"
                        value={commentDrafts[v.id] || ''}
                        onChange={(e) =>
                          setCommentDrafts((prev) => ({ ...prev, [v.id]: e.target.value }))
                        }
                        className="flex-1 min-w-[200px] rounded-xl bg-[#16161D] border border-[#282834] px-3 py-2 text-xs text-white"
                      />
                      <button
                        type="button"
                        disabled={busyActionId === v.id}
                        onClick={() => handlePostComment(v.id, false)}
                        className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-[#1D1D26] hover:bg-[#272736] text-xs font-bold text-zinc-200"
                      >
                        <MessageSquare className="w-3.5 h-3.5" /> Comment
                      </button>
                      <button
                        type="button"
                        disabled={busyActionId === v.id}
                        onClick={() => handlePostComment(v.id, true)}
                        className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-[#F5C518]/15 hover:bg-[#F5C518]/25 border border-[#F5C518]/35 text-[#F5C518] text-xs font-bold"
                      >
                        <Send className="w-3.5 h-3.5" /> Request Changes
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      ) : (
        /* Durable PostgreSQL Publish Jobs Ledger */
        <div className="rounded-[22px] bg-[#111115] border border-[#22222B] p-5 space-y-3">
          <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
            <Terminal className="w-4 h-4 text-[#F5C518]" />
            PostgreSQL PublishJob Queue ({publishJobs.length})
          </h3>
          {publishJobs.length === 0 ? (
            <p className="text-xs text-zinc-400">
              No durable auto-publish jobs queued yet. Jobs require ENCIF approval on the current version and an admin-enabled Connected account.
            </p>
          ) : (
            <div className="space-y-2">
              {publishJobs.map((j) => (
                <div
                  key={j.id}
                  className="rounded-xl bg-[#16161C] border border-[#252530] p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <PlatformBadge platformId={j.platformId} size="xs" />
                    <div className="min-w-0">
                      <p className="font-mono text-[11px] text-white truncate">
                        {j.idempotencyKey}
                      </p>
                      <p className="text-[10px] text-zinc-400">
                        Expected v{j.expectedContentVersion} · Attempts {j.attempts}/{j.maxAttempts} · Next attempt{' '}
                        {new Date(j.nextAttemptAt).toLocaleString()}
                      </p>
                      {j.lastErrorMessage && (
                        <p className="text-[11px] text-rose-300 mt-1">{j.lastErrorMessage}</p>
                      )}
                    </div>
                  </div>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase ${
                      j.status === 'SUCCEEDED'
                        ? 'bg-[#4ADE80]/15 text-[#4ADE80]'
                        : j.status === 'CANCELLED'
                        ? 'bg-zinc-800 text-zinc-400'
                        : j.status === 'NEEDS_RECONCILIATION'
                        ? 'bg-[#EE4216]/20 text-[#FF8968]'
                        : 'bg-sky-500/15 text-sky-300'
                    }`}
                  >
                    {j.status.replace(/_/g, ' ')}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Edit Copy Modal (explicitly warns about approval revocation & job cancellation) */}
      {editingVariant && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEdit}
            className="w-full max-w-lg rounded-[26px] bg-[#121217] border border-[#2A2A36] p-6 space-y-4 shadow-2xl"
          >
            <h3 className="text-base font-extrabold text-white">
              Edit Draft (Current v{editingVariant.contentVersion})
            </h3>
            {editingVariant.encifApproved && (
              <div className="rounded-xl bg-[#EE4216]/12 border border-[#EE4216]/35 p-3 text-xs text-[#FF8968]">
                This version is currently ENCIF-approved. Saving edits increments the version to v
                {editingVariant.contentVersion + 1}, revokes approval, and cancels any queued publishing job automatically.
              </div>
            )}
            <div>
              <label className="block text-[11px] font-bold uppercase text-zinc-400 mb-1">
                Headline
              </label>
              <input
                value={editHeadline}
                onChange={(e) => setEditHeadline(e.target.value)}
                className="w-full rounded-xl bg-[#181820] border border-[#282834] px-3 py-2 text-xs text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase text-zinc-400 mb-1">
                Caption
              </label>
              <textarea
                required
                rows={6}
                value={editCaption}
                onChange={(e) => setEditCaption(e.target.value)}
                className="w-full rounded-xl bg-[#181820] border border-[#282834] px-3 py-2 text-xs text-white"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingVariant(null)}
                className="px-4 py-2 rounded-xl bg-[#1D1D26] text-xs font-bold text-zinc-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={editBusy}
                className="px-4 py-2 rounded-xl bg-[#EE4216] hover:bg-[#FF5226] text-white text-xs font-extrabold"
              >
                {editBusy ? 'Saving…' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Manual Handoff Modal */}
      {handoffVariant && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-xl rounded-[26px] bg-[#121217] border border-[#2A2A36] p-6 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-3">
                <PlatformBadge platformId={handoffVariant.platformId} size="md" />
                <div>
                  <h3 className="text-base font-extrabold text-white">Manual Publishing Handoff</h3>
                  <p className="text-xs text-zinc-400">
                    v{handoffVariant.contentVersion} · ENCIF Approval:{' '}
                    {handoffVariant.encifApproved &&
                    handoffVariant.approvedVersion === handoffVariant.contentVersion
                      ? 'Approved ✓'
                      : 'Required before logging live URL'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setHandoffVariant(null)}
                className="text-xs font-bold text-zinc-400 hover:text-white px-2.5 py-1 rounded-lg bg-[#1C1C24]"
              >
                Close
              </button>
            </div>

            <div className="rounded-2xl bg-[#181820] border border-[#282834] p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase text-zinc-400">Final Caption</span>
                <button
                  type="button"
                  onClick={() => copyCaption(handoffVariant)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#252532] text-xs font-bold text-white"
                >
                  <ClipboardCopy className="w-3.5 h-3.5 text-[#F5C518]" />
                  {copiedId === handoffVariant.id ? 'Copied!' : 'Copy Caption'}
                </button>
              </div>
              <p className="text-xs text-zinc-200 whitespace-pre-line max-h-36 overflow-y-auto">
                {handoffVariant.headline ? `${handoffVariant.headline}\n\n` : ''}
                {handoffVariant.caption}
                {handoffVariant.hashtags.length ? `\n\n${handoffVariant.hashtags.join(' ')}` : ''}
              </p>
            </div>

            {/* Authenticated Media Downloads */}
            <div className="rounded-2xl bg-[#181820] border border-[#282834] p-4 space-y-2">
              <p className="text-xs font-bold text-white">Attached Media Files</p>
              {handoffVariant.assetIds.length === 0 ? (
                <p className="text-[11px] text-zinc-400">Text-only post (no media attached).</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {assets
                    .filter((a) => handoffVariant.assetIds.includes(a.id))
                    .map((asset) => (
                      <a
                        key={asset.id}
                        href={asset.downloadUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#EE4216] text-white text-xs font-bold"
                      >
                        <Download className="w-3.5 h-3.5" /> {asset.fileName}
                      </a>
                    ))}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-zinc-400 mb-1 flex items-center gap-1">
                  <Bell className="w-3.5 h-3.5 text-[#F5C518]" /> Reminder Time
                </label>
                <input
                  type="datetime-local"
                  value={reminderDraft}
                  onChange={(e) => setReminderDraft(e.target.value)}
                  className="w-full rounded-xl bg-[#181820] border border-[#282834] px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-zinc-400 mb-1">Note</label>
                <input
                  value={reminderNoteDraft}
                  onChange={(e) => setReminderNoteDraft(e.target.value)}
                  className="w-full rounded-xl bg-[#181820] border border-[#282834] px-3 py-2 text-xs text-white"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-zinc-400 mb-1 flex items-center gap-1">
                <Link2 className="w-3.5 h-3.5 text-[#4ADE80]" /> Live Post URL
              </label>
              <input
                placeholder="https://..."
                value={liveUrlDraft}
                onChange={(e) => setLiveUrlDraft(e.target.value)}
                className="w-full rounded-xl bg-[#181820] border border-[#282834] px-3.5 py-2.5 text-xs text-white font-mono"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => handleSaveManualHandoff(false)}
                className="px-4 py-2 rounded-xl bg-[#1D1D26] text-xs font-bold text-zinc-200"
              >
                Save Reminder
              </button>
              <button
                type="button"
                disabled={!liveUrlDraft.trim()}
                onClick={() => handleSaveManualHandoff(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#4ADE80] disabled:opacity-40 text-[#09090B] text-xs font-extrabold"
              >
                <CheckCircle2 className="w-3.5 h-3.5" /> Record Live URL
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
