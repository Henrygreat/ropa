import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowRight,
  Bell,
  Calendar as CalendarIcon,
  CalendarClock,
  Check,
  CheckCircle2,
  ClipboardCopy,
  Download,
  Edit3,
  ExternalLink,
  Film,
  Image as ImageIcon,
  Link2,
  MessageSquare,
  Play,
  Send,
  ShieldCheck,
  Terminal,
  Upload,
} from 'lucide-react';
import { adapterRegistry } from '../adapters/registry';
import { ApiAsset, apiRequest, ApiVariant, WorkspaceSnapshot } from '../api/client';
import { PlatformId } from '../types/rupa';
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

function defaultFixForFlag(flag: ApiVariant['productionFlags'][number]): {
  fixLabel: string;
  fixTarget: 'media' | 'caption' | 'format' | 'schedule';
} {
  if (flag.fixLabel && flag.fixTarget) {
    return { fixLabel: flag.fixLabel, fixTarget: flag.fixTarget };
  }
  switch (flag.code) {
    case 'needs_media':
      return { fixLabel: 'Attach an image', fixTarget: 'media' };
    case 'needs_video_asset':
      return { fixLabel: 'Attach a video', fixTarget: 'media' };
    case 'needs_vertical_footage':
      return { fixLabel: 'Attach a 9:16 vertical asset', fixTarget: 'media' };
    case 'needs_licensed_music':
      return { fixLabel: 'Attach video with licensed audio', fixTarget: 'media' };
    case 'needs_aspect_crop':
      return { fixLabel: 'Attach a 2:3 vertical image', fixTarget: 'media' };
    case 'empty_caption':
    case 'caption_too_long':
      return { fixLabel: 'Edit caption', fixTarget: 'caption' };
    default:
      return { fixLabel: 'Edit draft to fix', fixTarget: 'media' };
  }
}

function toDatetimeLocalValue(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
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
  const [statusFilter, setStatusFilter] = useState('active');
  const [viewMode, setViewMode] = useState<'calendar' | 'jobs'>('calendar');

  // Full In-Place Edit Draft Modal (edits caption, format, media, and schedule on the SAME draft!)
  const [editingVariant, setEditingVariant] = useState<ApiVariant | null>(null);
  const [editFocusSection, setEditFocusSection] = useState<
    'media' | 'caption' | 'format' | 'schedule'
  >('caption');
  const [editHeadline, setEditHeadline] = useState('');
  const [editCaption, setEditCaption] = useState('');
  const [editHashtags, setEditHashtags] = useState('');
  const [editFormatId, setEditFormatId] = useState('');
  const [editAssetIds, setEditAssetIds] = useState<string[]>([]);
  const [editScheduledFor, setEditScheduledFor] = useState('');
  const [editBusy, setEditBusy] = useState(false);
  const [editUploading, setEditUploading] = useState(false);

  // Manual Handoff modal
  const [handoffVariant, setHandoffVariant] = useState<ApiVariant | null>(null);
  const [liveUrlDraft, setLiveUrlDraft] = useState('');
  const [reminderDraft, setReminderDraft] = useState('');
  const [reminderNoteDraft, setReminderNoteDraft] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Comment / Request Changes state per variant
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const [busyActionId, setBusyActionId] = useState<string | null>(null);

  const archivedCount = useMemo(
    () => variants.filter((v) => v.status === 'ARCHIVED').length,
    [variants]
  );

  const filteredVariants = useMemo(() => {
    return variants
      .filter((v) => (channelFilter === 'all' ? true : v.platformId === channelFilter))
      .filter((v) => {
        if (statusFilter === 'active') return v.status !== 'ARCHIVED';
        if (statusFilter === 'all') return true;
        return v.status === statusFilter;
      });
  }, [variants, channelFilter, statusFilter]);

  const openEditDraft = (
    v: ApiVariant,
    focus: 'media' | 'caption' | 'format' | 'schedule' = 'caption'
  ) => {
    setEditingVariant(v);
    setEditFocusSection(focus);
    setEditHeadline(v.headline || '');
    setEditCaption(v.caption);
    setEditHashtags(v.hashtags.join(' '));
    setEditFormatId(v.formatId);
    setEditAssetIds(v.assetIds);
    setEditScheduledFor(toDatetimeLocalValue(v.scheduledFor));
  };

  const handleUploadAssetInModal = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setEditUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('title', file.name.replace(/\.[^.]+$/, ''));
      const res = await apiRequest<{ asset: ApiAsset }>(
        `/api/workspaces/${workspace.id}/assets`,
        { method: 'POST', body: fd }
      );
      setEditAssetIds((prev) =>
        prev.includes(res.asset.id) ? prev : [...prev, res.asset.id]
      );
      onNotify(`Uploaded "${file.name}" and attached it to this draft. Click Save Changes to revalidate.`);
      await onRefreshSnapshot();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Media upload failed.');
    } finally {
      setEditUploading(false);
      e.target.value = '';
    }
  };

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

  const handleArchive = async (variant: ApiVariant) => {
    setBusyActionId(variant.id);
    try {
      const res = await apiRequest<{ cancelledJobsCount: number }>(
        `/api/workspaces/${workspace.id}/variants/${variant.id}/archive`,
        { method: 'POST' }
      );
      onNotify(
        res.cancelledJobsCount > 0
          ? `Archived draft and removed it from the queue (${res.cancelledJobsCount} queued job(s) cancelled).`
          : 'Archived draft and removed it from the active queue.'
      );
      await onRefreshSnapshot();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not archive draft.');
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
        variant: ApiVariant;
        validation?: {
          isValid: boolean;
          blockers: Array<{ label: string; fixLabel: string }>;
        };
        approvalRevoked: boolean;
        cancelledJobsCount: number;
      }>(`/api/workspaces/${workspace.id}/variants/${editingVariant.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          headline: editHeadline,
          caption: editCaption,
          hashtags: editHashtags.split(/\s+/).filter(Boolean),
          formatId: editFormatId,
          assetIds: editAssetIds,
          scheduledFor: editScheduledFor ? new Date(editScheduledFor).toISOString() : undefined,
        }),
      });
      setEditingVariant(null);
      if (res.approvalRevoked) {
        onNotify(
          `Draft updated to v${res.variant.contentVersion} — previous approval revoked and ${res.cancelledJobsCount} queued job(s) cancelled. Fresh approval required.`
        );
      } else if (res.validation && !res.validation.isValid) {
        onNotify(
          `Draft saved and revalidated: ${res.validation.blockers.length} blocker(s) remain (${res.validation.blockers
            .map((b) => b.fixLabel)
            .join(', ')}).`
        );
      } else {
        onNotify('Draft updated and revalidated — all production blockers cleared.');
      }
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

  const editingFormats = useMemo(() => {
    if (!editingVariant) return [];
    const pid = editingVariant.platformId.toLowerCase() as PlatformId;
    try {
      return adapterRegistry.get(pid).defaultFormats;
    } catch {
      return [];
    }
  }, [editingVariant]);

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
              Edit caption, format, media, and schedule directly on existing drafts without duplicates. Saving revalidates automatically; editing approved content revokes approval and cancels queued jobs.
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
            <option value="active">Active Queue & Calendar (Excludes Archived)</option>
            <option value="NEEDS_PRODUCTION">Needs Production</option>
            <option value="DRAFT">Draft</option>
            <option value="PENDING_ENCIF_APPROVAL">Pending ENCIF Approval</option>
            <option value="ENCIF_APPROVED">ENCIF Approved</option>
            <option value="SCHEDULED">Scheduled (Durable Job)</option>
            <option value="MANUAL_HANDOFF_READY">Manual Handoff Ready</option>
            <option value="PUBLISHED_AUTO">Published (Auto)</option>
            <option value="PUBLISHED_MANUAL">Published (Manual)</option>
            <option value="FAILED">Failed</option>
            <option value="ARCHIVED">Archived ({archivedCount})</option>
            <option value="all">All Statuses (Including Archived)</option>
          </select>
        </div>
      </div>

      {viewMode === 'calendar' ? (
        <div className="space-y-3">
          {filteredVariants.length === 0 ? (
            <div className="rounded-[22px] bg-[#111115] border border-[#22222B] p-10 text-center text-xs text-zinc-400">
              No drafts match this filter. Create a campaign in the Composer or switch the status filter.
            </div>
          ) : (
            filteredVariants.map((v) => {
              const acc = accounts.find((a) => a.id === v.accountId);
              const camp = campaigns.find((c) => c.id === v.campaignId);
              const isCurrentApproved =
                v.encifApproved && v.approvedVersion === v.contentVersion;
              const isPublished =
                v.status === 'PUBLISHED_AUTO' || v.status === 'PUBLISHED_MANUAL';
              const isArchived = v.status === 'ARCHIVED';
              const unresolvedFlags = (v.productionFlags || []).filter((f) => !f.resolved);
              const blockers = unresolvedFlags.filter((f) => f.severity === 'blocker');
              const attachedAssets = assets.filter((a) => v.assetIds.includes(a.id));

              return (
                <div
                  key={v.id}
                  className={`rounded-[22px] bg-[#111115] border p-5 space-y-4 ${
                    v.status === 'NEEDS_PRODUCTION'
                      ? 'border-[#EE4216]/50'
                      : isArchived
                      ? 'border-[#1E1E26] opacity-75'
                      : 'border-[#22222B]'
                  }`}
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
                              : isArchived
                              ? ' · Archived'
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
                          <span>Format: {v.formatId}</span>
                          <span>·</span>
                          <span>
                            {attachedAssets.length} asset(s)
                            {attachedAssets.length > 0 &&
                              ` (${attachedAssets.map((a) => a.fileName).join(', ')})`}
                          </span>
                          {isCurrentApproved && v.encifApprovedBy && (
                            <span className="text-[#4ADE80] font-semibold inline-flex items-center gap-1">
                              <ShieldCheck className="w-3.5 h-3.5" />
                              Approved by {v.encifApprovedBy}
                            </span>
                          )}
                        </div>

                        {/* Exact Validation Errors & Direct Fix Links for Needs Production */}
                        {unresolvedFlags.length > 0 && !isArchived && (
                          <div className="mt-2 rounded-2xl bg-[#EE4216]/10 border border-[#EE4216]/35 p-3.5 space-y-2">
                            <div className="flex items-center gap-2 text-xs font-extrabold text-[#FF7652]">
                              <AlertTriangle className="w-4 h-4 shrink-0" />
                              <span>
                                {blockers.length > 0
                                  ? `${blockers.length} Validation Blocker${
                                      blockers.length === 1 ? '' : 's'
                                    } — Fix Before Approval`
                                  : 'Production Warnings'}
                              </span>
                            </div>
                            <div className="space-y-2">
                              {unresolvedFlags.map((flag, idx) => {
                                const { fixLabel, fixTarget } = defaultFixForFlag(flag);
                                return (
                                  <div
                                    key={flag.id || `${flag.code}-${idx}`}
                                    className="rounded-xl bg-[#14141A] border border-[#2C2C38] px-3 py-2.5 flex flex-wrap items-center justify-between gap-2.5"
                                  >
                                    <div className="min-w-0 flex-1">
                                      <p className="text-xs font-bold text-white">
                                        {flag.label}
                                        {flag.severity === 'blocker' && (
                                          <span className="ml-2 px-1.5 py-0.5 rounded bg-[#EE4216]/20 text-[#FF8968] text-[10px] font-extrabold uppercase">
                                            Blocker
                                          </span>
                                        )}
                                      </p>
                                      <p className="text-[11px] text-zinc-300 mt-0.5">
                                        {flag.detail}
                                      </p>
                                    </div>
                                    {canManageDrafts && !isPublished && (
                                      <button
                                        type="button"
                                        onClick={() => openEditDraft(v, fixTarget)}
                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#EE4216] hover:bg-[#FF5226] text-white text-[11px] font-extrabold shrink-0 transition-colors"
                                      >
                                        {fixLabel}
                                        <ArrowRight className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}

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

                    {/* Role-Aware Action Buttons */}
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {canManageDrafts && !isPublished && !isArchived && (
                        <button
                          type="button"
                          onClick={() =>
                            openEditDraft(
                              v,
                              blockers.length > 0
                                ? defaultFixForFlag(blockers[0]).fixTarget
                                : 'caption'
                            )
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#1A1A22] hover:bg-[#252532] border border-[#2D2D3B] text-xs font-bold text-zinc-200"
                        >
                          <Edit3 className="w-3.5 h-3.5" /> Edit Draft
                        </button>
                      )}

                      {canFinalApprove &&
                        !isCurrentApproved &&
                        !isArchived &&
                        blockers.length === 0 && (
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
                        !isArchived &&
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

                      {canManualHandoff && !isArchived && (
                        <button
                          type="button"
                          onClick={() => {
                            setHandoffVariant(v);
                            setLiveUrlDraft(v.liveManualUrl || '');
                            setReminderDraft(
                              toDatetimeLocalValue(v.manualReminderAt || v.scheduledFor)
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

                      {canManageDrafts && !isPublished && !isArchived && (
                        <button
                          type="button"
                          disabled={busyActionId === v.id}
                          onClick={() => handleArchive(v)}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#1A1A22] hover:bg-rose-500/20 border border-[#2B2B38] hover:border-rose-500/40 text-zinc-400 hover:text-rose-200 text-xs font-bold transition-colors"
                          title="Archive unpublished draft and remove from queue"
                        >
                          <Archive className="w-3.5 h-3.5" /> Archive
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

                    {!isArchived && (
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
                    )}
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

      {/* Full In-Place Edit Draft Modal (Caption, Format, Media, Schedule — zero duplicates!) */}
      {editingVariant && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveEdit}
            className="w-full max-w-2xl rounded-[26px] bg-[#121217] border border-[#2A2A36] p-6 space-y-4 shadow-2xl my-auto"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <PlatformBadge platformId={editingVariant.platformId} size="md" />
                <div>
                  <h3 className="text-base font-extrabold text-white">
                    Edit Existing Draft (v{editingVariant.contentVersion})
                  </h3>
                  <p className="text-xs text-zinc-400">
                    Updates this exact draft in place and revalidates automatically — no duplicate created.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditingVariant(null)}
                className="text-xs font-bold text-zinc-400 hover:text-white px-2.5 py-1 rounded-lg bg-[#1C1C24]"
              >
                Close
              </button>
            </div>

            {editingVariant.encifApproved && (
              <div className="rounded-xl bg-[#EE4216]/12 border border-[#EE4216]/35 p-3 text-xs text-[#FF8968]">
                This draft is currently ENCIF-approved (v{editingVariant.approvedVersion}). Editing copy, format, or media bumps the version to v
                {editingVariant.contentVersion + 1}, revokes approval, and cancels any queued publishing job automatically.
              </div>
            )}

            {/* Format & Schedule Row */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div
                className={
                  editFocusSection === 'format'
                    ? 'p-2.5 rounded-xl ring-1 ring-[#EE4216] bg-[#EE4216]/5'
                    : ''
                }
              >
                <label className="block text-[11px] font-bold uppercase text-zinc-400 mb-1">
                  Format
                </label>
                <select
                  value={editFormatId}
                  onChange={(e) => setEditFormatId(e.target.value)}
                  className="w-full rounded-xl bg-[#181820] border border-[#282834] px-3 py-2 text-xs font-semibold text-white"
                >
                  {editingFormats.map((fmt) => (
                    <option key={fmt.id} value={fmt.id}>
                      {fmt.label} (max {fmt.maxCaptionChars} chars)
                    </option>
                  ))}
                </select>
              </div>

              <div
                className={
                  editFocusSection === 'schedule'
                    ? 'p-2.5 rounded-xl ring-1 ring-[#EE4216] bg-[#EE4216]/5'
                    : ''
                }
              >
                <label className="block text-[11px] font-bold uppercase text-zinc-400 mb-1 flex items-center gap-1">
                  <CalendarClock className="w-3.5 h-3.5 text-[#F5C518]" /> Schedule Time
                </label>
                <input
                  type="datetime-local"
                  value={editScheduledFor}
                  onChange={(e) => setEditScheduledFor(e.target.value)}
                  className="w-full rounded-xl bg-[#181820] border border-[#282834] px-3 py-2 text-xs text-white"
                />
              </div>
            </div>

            {/* Media Picker & Direct Upload Section */}
            <div
              className={`rounded-2xl bg-[#16161E] border p-4 space-y-3 ${
                editFocusSection === 'media'
                  ? 'border-[#EE4216] ring-1 ring-[#EE4216]/40'
                  : 'border-[#272734]'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-bold text-white">
                    Attached Media ({editAssetIds.length} selected)
                  </p>
                  <p className="text-[11px] text-zinc-400">
                    Select from Content Bank or upload a new flyer/video directly to clear media blockers.
                  </p>
                </div>
                <label className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#EE4216] hover:bg-[#FF5226] text-white text-xs font-bold">
                  <Upload className="w-3.5 h-3.5" />
                  {editUploading ? 'Uploading…' : 'Upload & Attach Media'}
                  <input
                    type="file"
                    accept="image/*,video/*,application/pdf"
                    onChange={handleUploadAssetInModal}
                    className="hidden"
                  />
                </label>
              </div>

              {assets.length === 0 ? (
                <p className="text-xs text-zinc-500">
                  No files in {workspace.name} Content Bank yet — use “Upload & Attach Media” above.
                </p>
              ) : (
                <div className="flex flex-wrap gap-2 max-h-32 overflow-y-auto pr-1">
                  {assets.map((asset) => {
                    const selected = editAssetIds.includes(asset.id);
                    return (
                      <button
                        key={asset.id}
                        type="button"
                        onClick={() =>
                          setEditAssetIds((prev) =>
                            prev.includes(asset.id)
                              ? prev.filter((id) => id !== asset.id)
                              : [...prev, asset.id]
                          )
                        }
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all ${
                          selected
                            ? 'bg-[#4ADE80]/15 border-[#4ADE80]/50 text-[#86EFAC]'
                            : 'bg-[#111116] border-[#292936] text-zinc-300 hover:text-white'
                        }`}
                      >
                        {selected && <Check className="w-3 h-3 text-[#4ADE80]" />}
                        {asset.mediaType === 'VIDEO' ? (
                          <Film className="w-3.5 h-3.5" />
                        ) : (
                          <ImageIcon className="w-3.5 h-3.5" />
                        )}
                        {asset.title} ({asset.aspectRatio})
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Caption, Headline & Hashtags */}
            <div
              className={`space-y-3 ${
                editFocusSection === 'caption'
                  ? 'p-3 rounded-2xl ring-1 ring-[#EE4216] bg-[#EE4216]/5'
                  : ''
              }`}
            >
              <div>
                <label className="block text-[11px] font-bold uppercase text-zinc-400 mb-1">
                  Headline / Title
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
                  rows={5}
                  value={editCaption}
                  onChange={(e) => setEditCaption(e.target.value)}
                  className="w-full rounded-xl bg-[#181820] border border-[#282834] px-3 py-2 text-xs text-white"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-zinc-400 mb-1">
                  Hashtags (space-separated)
                </label>
                <input
                  value={editHashtags}
                  onChange={(e) => setEditHashtags(e.target.value)}
                  className="w-full rounded-xl bg-[#181820] border border-[#282834] px-3 py-2 text-xs text-sky-300 font-mono"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-[#1F1F28]">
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
                {editBusy ? 'Saving & Revalidating…' : 'Save & Revalidate Draft'}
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
