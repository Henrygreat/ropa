import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowRight,
  Bell,
  Calendar as CalendarIcon,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCopy,
  Clock,
  Download,
  Edit3,
  ExternalLink,
  Film,
  Globe,
  Image as ImageIcon,
  Link2,
  MessageSquare,
  Play,
  Send,
  ShieldCheck,
  Terminal,
  Upload,
  X,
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
  initialSelectedVariantId?: string | null;
  onClearInitialVariant?: () => void;
  onRefreshSnapshot: () => Promise<void>;
  onNotify: (msg: string) => void;
}

type CalendarViewMode = 'month' | 'week' | 'list' | 'jobs';

const SIGNED_URL_DISPLAY_REGEX =
  /https?:\/\/[^\s"'<>)]*(?:X-Amz-Signature|X-Amz-Credential|X-Amz-Algorithm|X-Amz-Security-Token|r2\.cloudflarestorage\.com|\/api\/media\/signed\/|[?&]sig=|[?&]signature=|[?&]access_token=)[^\s"'<>)]*/gi;

function sanitizeErrorForDisplay(
  message: string | null | undefined,
  platformId?: string | null,
  errorCode?: string | null
): string | null {
  if (!message) return null;
  const code = (errorCode || '').toUpperCase();
  const lower = message.toLowerCase();
  const isIg = !platformId || platformId.toUpperCase() === 'INSTAGRAM';
  if (
    isIg &&
    (code.startsWith('META_9004') ||
      code.startsWith('META_36001') ||
      code === 'IG_CONTAINER_ERROR' ||
      code === 'IG_CONTAINER_EXPIRED' ||
      lower.includes('only photo or video can be accepted as media type') ||
      lower.includes('media download has failed') ||
      lower.includes('meta code 9004'))
  ) {
    return "Instagram couldn’t download the image";
  }
  return message.replace(SIGNED_URL_DISPLAY_REGEX, '[redacted media URL]');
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

function getWrittenStatusLabel(status: string, queueHealth?: ApiVariant['queueHealth']): string {
  if (status === 'SCHEDULED' && queueHealth?.isOrphanedScheduled) {
    return 'Blocked · No Active Job';
  }
  if (status === 'SCHEDULED' && queueHealth?.isOverdue && !queueHealth.workerHealthy) {
    return 'Overdue · Worker Offline';
  }
  if (status === 'SCHEDULED' && queueHealth?.activeJobStatus === 'RETRY_SCHEDULED') {
    return 'Retrying Auto-Publish';
  }
  if (queueHealth?.latestJobStatus === 'NEEDS_RECONCILIATION' && status === 'FAILED') {
    return 'Needs Reconciliation';
  }
  switch (status) {
    case 'SCHEDULED':
      return 'Scheduled';
    case 'MANUAL_HANDOFF_READY':
      return 'Awaiting Manual Posting';
    case 'PUBLISHED_AUTO':
    case 'PUBLISHED_MANUAL':
      return 'Published';
    case 'FAILED':
      return 'Failed';
    case 'NEEDS_PRODUCTION':
      return 'Needs Production';
    case 'PENDING_ENCIF_APPROVAL':
      return 'Pending Approval';
    case 'ENCIF_APPROVED':
      return 'Approved';
    case 'ARCHIVED':
      return 'Archived';
    default:
      return 'Draft';
  }
}

function isPublishedStatus(status: string): boolean {
  return status === 'PUBLISHED_AUTO' || status === 'PUBLISHED_MANUAL';
}

function getEffectiveCalendarIso(v: ApiVariant): string {
  if (isPublishedStatus(v.status) && v.publishedAt) {
    return v.publishedAt;
  }
  return v.scheduledFor;
}

function getDateKeyInTz(iso: string, timeZone: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

function formatTimeInTz(iso: string, timeZone: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(d);
  } catch {
    return d.toISOString().slice(11, 16);
  }
}

function formatDateTimeInTz(iso: string | null | undefined, timeZone: string): string {
  if (!iso) return 'Not published yet';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Invalid date';
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone,
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZoneName: 'short',
    }).format(d);
  } catch {
    return d.toLocaleString();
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

function buildMonthGrid(anchorDate: Date): Date[] {
  const year = anchorDate.getFullYear();
  const month = anchorDate.getMonth();
  const firstOfMonth = new Date(year, month, 1);
  // Monday-first grid (0=Mon..6=Sun)
  const startDow = (firstOfMonth.getDay() + 6) % 7;
  const gridStart = new Date(year, month, 1 - startDow);
  const days: Date[] = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(gridStart);
    d.setDate(gridStart.getDate() + i);
    days.push(d);
  }
  return days;
}

function buildWeekDays(anchorDate: Date): Date[] {
  const dow = (anchorDate.getDay() + 6) % 7;
  const monday = new Date(anchorDate);
  monday.setDate(anchorDate.getDate() - dow);
  const days: Date[] = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    days.push(d);
  }
  return days;
}

function localDateKey(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export const CalendarAndQueue: React.FC<CalendarAndQueueProps> = ({
  snapshot,
  initialSelectedVariantId,
  onClearInitialVariant,
  onRefreshSnapshot,
  onNotify,
}) => {
  const { workspace, accounts, assets, campaigns, variants, publishJobs, permissions, workerStatus } = snapshot;
  const tz = workspace.timezone || 'Europe/London';
  const workerHealthy = workerStatus ? workerStatus.healthy : snapshot.workerHeartbeats.length > 0;

  const canManageDrafts = Boolean(permissions.capabilities['content:manage_drafts']);
  const canFinalApprove = Boolean(permissions.capabilities['content:final_approve']);
  const canPublish = Boolean(permissions.capabilities['content:publish_or_queue']);
  const canManualHandoff = Boolean(permissions.capabilities['content:manual_handoff']);

  const [viewMode, setViewMode] = useState<CalendarViewMode>('month');
  const [anchorDate, setAnchorDate] = useState<Date>(() => new Date());
  const [channelFilter, setChannelFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('active');

  // Clicked calendar entry detail inspector
  const [selectedVariantId, setSelectedVariantId] = useState<string | null>(
    initialSelectedVariantId || null
  );

  useEffect(() => {
    if (!initialSelectedVariantId) return;
    setSelectedVariantId(initialSelectedVariantId);
    const match = variants.find((v) => v.id === initialSelectedVariantId);
    if (match) {
      const dt = new Date(getEffectiveCalendarIso(match));
      if (!Number.isNaN(dt.getTime())) setAnchorDate(dt);
    }
    onClearInitialVariant?.();
  }, [initialSelectedVariantId, variants, onClearInitialVariant]);

  // Full In-Place Edit Draft Modal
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

  // Manual Handoff + Mark as Published Modal
  const [handoffVariant, setHandoffVariant] = useState<ApiVariant | null>(null);
  const [liveUrlDraft, setLiveUrlDraft] = useState('');
  const [publishedAtDraft, setPublishedAtDraft] = useState('');
  const [reminderDraft, setReminderDraft] = useState('');
  const [reminderNoteDraft, setReminderNoteDraft] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedVariantId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !editingVariant && !handoffVariant) {
        setSelectedVariantId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedVariantId, editingVariant, handoffVariant]);

  // Comment / Request Changes state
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
        if (statusFilter === 'PUBLISHED') return isPublishedStatus(v.status);
        if (statusFilter === 'DRAFT_PENDING') {
          return (
            v.status === 'DRAFT' ||
            v.status === 'PENDING_ENCIF_APPROVAL' ||
            v.status === 'ENCIF_APPROVED'
          );
        }
        if (statusFilter === 'all') return true;
        return v.status === statusFilter;
      })
      .sort((a, b) =>
        getEffectiveCalendarIso(a).localeCompare(getEffectiveCalendarIso(b))
      );
  }, [variants, channelFilter, statusFilter]);

  const variantsByDateKey = useMemo(() => {
    const map = new Map<string, ApiVariant[]>();
    for (const v of filteredVariants) {
      const key = getDateKeyInTz(getEffectiveCalendarIso(v), tz);
      const list = map.get(key) ?? [];
      list.push(v);
      map.set(key, list);
    }
    return map;
  }, [filteredVariants, tz]);

  const selectedVariant = useMemo(
    () => variants.find((v) => v.id === selectedVariantId) ?? null,
    [variants, selectedVariantId]
  );

  const todayKey = useMemo(() => getDateKeyInTz(new Date().toISOString(), tz), [tz]);
  const monthDays = useMemo(() => buildMonthGrid(anchorDate), [anchorDate]);
  const weekDays = useMemo(() => buildWeekDays(anchorDate), [anchorDate]);

  const stepCalendar = (direction: -1 | 1) => {
    setAnchorDate((prev) => {
      const next = new Date(prev);
      if (viewMode === 'week') {
        next.setDate(prev.getDate() + direction * 7);
      } else {
        next.setMonth(prev.getMonth() + direction);
      }
      return next;
    });
  };

  const periodHeading = useMemo(() => {
    if (viewMode === 'week') {
      const first = weekDays[0];
      const last = weekDays[6];
      return `${first.toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
      })} – ${last.toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })}`;
    }
    return anchorDate.toLocaleDateString('en-GB', {
      month: 'long',
      year: 'numeric',
    });
  }, [anchorDate, viewMode, weekDays]);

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

  const openManualHandoff = (v: ApiVariant) => {
    setHandoffVariant(v);
    setLiveUrlDraft(v.liveManualUrl || '');
    setPublishedAtDraft(toDatetimeLocalValue(v.publishedAt || new Date().toISOString()));
    setReminderDraft(toDatetimeLocalValue(v.manualReminderAt || v.scheduledFor));
    setReminderNoteDraft(
      v.manualNote || 'Post the approved caption and attached media, then record the live URL and actual time.'
    );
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
      onNotify(`Uploaded "${file.name}" and attached it to this draft. Save to revalidate.`);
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
      onNotify('Final approval recorded for current content version.');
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
      if (selectedVariantId === variant.id) setSelectedVariantId(null);
      onNotify(
        res.cancelledJobsCount > 0
          ? `Archived draft and cancelled ${res.cancelledJobsCount} queued job(s).`
          : 'Archived draft and removed it from the active calendar and queue.'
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
      onNotify('Scheduled in the publishing queue. Status will become Published only after platform confirmation.');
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
          `Saved v${res.variant.contentVersion}. Approval was revoked and ${res.cancelledJobsCount} queued job(s) were cancelled — fresh approval required.`
        );
      } else if (res.validation && !res.validation.isValid) {
        onNotify(
          `Saved and revalidated: ${res.validation.blockers
            .map((b) => b.fixLabel)
            .join(', ')} still needed.`
        );
      } else {
        onNotify('Saved and revalidated. All blockers cleared.');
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

  const handleSaveManualHandoff = async (markAsPublished: boolean) => {
    if (!handoffVariant) return;
    try {
      await apiRequest(
        `/api/workspaces/${workspace.id}/variants/${handoffVariant.id}/manual-handoff`,
        {
          method: 'POST',
          body: JSON.stringify({
            reminderAt: reminderDraft ? new Date(reminderDraft).toISOString() : undefined,
            reminderNote: reminderNoteDraft,
            livePostUrl: markAsPublished ? liveUrlDraft.trim() : '',
            publishedAt:
              markAsPublished && publishedAtDraft
                ? new Date(publishedAtDraft).toISOString()
                : undefined,
            markAsPublished,
          }),
        }
      );
      setHandoffVariant(null);
      onNotify(
        markAsPublished
          ? 'Marked as Published with actual publication time and live URL.'
          : 'Saved manual posting reminder. Status remains Awaiting Manual Posting.'
      );
      await onRefreshSnapshot();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update manual handoff.');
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

  const renderCalendarChip = (v: ApiVariant, compact = false) => {
    const acc = accounts.find((a) => a.id === v.accountId);
    const camp = campaigns.find((c) => c.id === v.campaignId);
    const effectiveIso = getEffectiveCalendarIso(v);
    const timeLabel = formatTimeInTz(effectiveIso, tz);
    const writtenStatus = getWrittenStatusLabel(v.status, v.queueHealth);
    const published = isPublishedStatus(v.status);
    const hasQueueWarning = Boolean(
      v.queueHealth?.isOrphanedScheduled ||
        (v.queueHealth?.isOverdue && !v.queueHealth.workerHealthy) ||
        v.queueHealth?.activeJobStatus === 'RETRY_SCHEDULED'
    );

    const statusTint =
      v.status === 'NEEDS_PRODUCTION'
        ? 'border-[#EE4216]/55 bg-[#EE4216]/12'
        : published
        ? 'border-[#4ADE80]/40 bg-[#4ADE80]/10'
        : v.status === 'FAILED'
        ? 'border-rose-500/45 bg-rose-500/12'
        : hasQueueWarning
        ? 'border-amber-500/55 bg-amber-500/12'
        : v.status === 'SCHEDULED'
        ? 'border-sky-500/40 bg-sky-500/10'
        : v.status === 'MANUAL_HANDOFF_READY'
        ? 'border-amber-500/40 bg-amber-500/10'
        : 'border-[#2B2B38] bg-[#181820]';

    return (
      <button
        key={v.id}
        type="button"
        onClick={() => setSelectedVariantId(v.id)}
        className={`w-full text-left rounded-xl border p-2 transition-all hover:brightness-110 space-y-1 ${statusTint}`}
      >
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5 min-w-0">
            <PlatformBadge platformId={v.platformId} size="xs" />
            <span className="text-[11px] font-bold text-white truncate">
              {v.headline || camp?.title || 'Untitled'}
            </span>
          </div>
          <span className="text-[10px] font-mono text-zinc-300 shrink-0">{timeLabel}</span>
        </div>
        <div className="flex items-center justify-between gap-1 text-[10px]">
          <span className="text-zinc-300 truncate">{acc?.displayName || v.platformId}</span>
          <span
            className={`font-extrabold shrink-0 ${
              published
                ? 'text-[#4ADE80]'
                : v.status === 'FAILED'
                ? 'text-rose-300'
                : hasQueueWarning
                ? 'text-amber-300'
                : v.status === 'SCHEDULED'
                ? 'text-sky-300'
                : v.status === 'MANUAL_HANDOFF_READY'
                ? 'text-amber-300'
                : v.status === 'NEEDS_PRODUCTION'
                ? 'text-[#FF8968]'
                : 'text-zinc-400'
            }`}
          >
            {writtenStatus}
          </span>
        </div>
        {!compact && v.status === 'NEEDS_PRODUCTION' && (
          <p className="text-[10px] text-[#FF8968] truncate">
            Fix:{' '}
            {(v.productionFlags || [])
              .filter((f) => f.severity === 'blocker' && !f.resolved)
              .map((f) => defaultFixForFlag(f).fixLabel)
              .join(', ') || 'Needs production'}
          </p>
        )}
      </button>
    );
  };

  const renderVariantActions = (v: ApiVariant, layout: 'card' | 'dialogFooter') => {
    const acc = accounts.find((a) => a.id === v.accountId);
    const adapter = adapterRegistry.get(v.platformId.toLowerCase() as PlatformId);
    const isCurrentApproved = v.encifApproved && v.approvedVersion === v.contentVersion;
    const published = isPublishedStatus(v.status);
    const isArchived = v.status === 'ARCHIVED';
    const unresolvedFlags = (v.productionFlags || []).filter((f) => !f.resolved);
    const blockers = unresolvedFlags.filter((f) => f.severity === 'blocker');

    const btnBase =
      layout === 'dialogFooter'
        ? 'inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 sm:py-2 rounded-xl text-xs whitespace-normal text-center leading-snug max-w-full w-full sm:w-auto'
        : 'inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs whitespace-normal text-center leading-snug max-w-full w-full sm:w-auto';

    return (
      <div
        className={
          layout === 'dialogFooter'
            ? 'flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-end gap-2 w-full'
            : 'flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 pt-3 border-t border-[#1E1E27]'
        }
      >
        {canManageDrafts && !published && !isArchived && (
          <button
            type="button"
            onClick={() =>
              openEditDraft(
                v,
                blockers.length > 0 ? defaultFixForFlag(blockers[0]).fixTarget : 'caption'
              )
            }
            className={`${btnBase} bg-[#1A1A22] hover:bg-[#252532] border border-[#2D2D3B] font-bold text-zinc-200`}
          >
            <Edit3 className="w-3.5 h-3.5 shrink-0" />
            <span>Edit Draft</span>
          </button>
        )}

        {canFinalApprove && !isCurrentApproved && !isArchived && blockers.length === 0 && (
          <button
            type="button"
            disabled={busyActionId === v.id}
            onClick={() => handleApprove(v.id)}
            className={`${btnBase} bg-[#4ADE80]/15 hover:bg-[#4ADE80]/25 border border-[#4ADE80]/40 text-[#4ADE80] font-bold`}
          >
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            <span className="break-words">Approve for {acc?.displayName || adapter.name}</span>
          </button>
        )}

        {canPublish &&
          isCurrentApproved &&
          !isArchived &&
          acc?.eligibility.eligibleForAutoPublish &&
          v.status !== 'PUBLISHED_AUTO' &&
          v.queueHealth?.latestJobStatus !== 'NEEDS_RECONCILIATION' && (
            <button
              type="button"
              disabled={
                busyActionId === v.id ||
                Boolean(v.queueHealth && !v.queueHealth.autoPublishSupported)
              }
              title={
                v.queueHealth && !v.queueHealth.autoPublishSupported
                  ? v.queueHealth.autoPublishUnsupportedReason ||
                    'Format not supported for auto-publish'
                  : undefined
              }
              onClick={() => handleQueueJob(v.id)}
              className={`${btnBase} bg-[#EE4216] hover:bg-[#FF5226] disabled:opacity-45 disabled:cursor-not-allowed text-white font-extrabold`}
            >
              <Play className="w-3.5 h-3.5 shrink-0" />
              <span className="break-words">
                {v.status === 'FAILED' || v.queueHealth?.isOrphanedScheduled
                  ? 'Retry Auto-Publish'
                  : v.status === 'SCHEDULED' && v.queueHealth?.hasActiveJob
                  ? 'Queued for Auto-Publish'
                  : 'Schedule Auto-Publish'}{' '}
                → {acc?.displayName || adapter.name}
              </span>
            </button>
          )}

        {canManualHandoff && !isArchived && (
          <button
            type="button"
            onClick={() => openManualHandoff(v)}
            className={`${btnBase} bg-[#F5C518]/15 hover:bg-[#F5C518]/25 border border-[#F5C518]/35 text-[#F5C518] font-bold`}
          >
            <Download className="w-3.5 h-3.5 shrink-0" />
            <span>Manual Handoff</span>
          </button>
        )}

        {canManageDrafts && !published && !isArchived && (
          <button
            type="button"
            disabled={busyActionId === v.id}
            onClick={() => handleArchive(v)}
            className={`${btnBase} bg-[#1A1A22] hover:bg-rose-500/20 border border-[#2B2B38] hover:border-rose-500/40 text-zinc-400 hover:text-rose-200 font-bold`}
          >
            <Archive className="w-3.5 h-3.5 shrink-0" />
            <span>Archive</span>
          </button>
        )}
      </div>
    );
  };

  const renderVariantFullCard = (v: ApiVariant, mode: 'card' | 'dialog' = 'card') => {
    const acc = accounts.find((a) => a.id === v.accountId);
    const camp = campaigns.find((c) => c.id === v.campaignId);
    const adapter = adapterRegistry.get(v.platformId.toLowerCase() as PlatformId);
    const isCurrentApproved = v.encifApproved && v.approvedVersion === v.contentVersion;
    const published = isPublishedStatus(v.status);
    const isArchived = v.status === 'ARCHIVED';
    const unresolvedFlags = (v.productionFlags || []).filter((f) => !f.resolved);
    const blockers = unresolvedFlags.filter((f) => f.severity === 'blocker');
    const attachedAssets = assets.filter((a) => v.assetIds.includes(a.id));
    const liveUrl = v.externalPostUrl || v.liveManualUrl;
    const isDialog = mode === 'dialog';

    return (
      <div
        key={v.id}
        className={
          isDialog
            ? 'space-y-4 min-w-0 w-full'
            : `rounded-[22px] bg-[#111115] border p-4 sm:p-5 space-y-4 min-w-0 ${
                v.status === 'NEEDS_PRODUCTION'
                  ? 'border-[#EE4216]/50'
                  : isArchived
                  ? 'border-[#1E1E26] opacity-75'
                  : 'border-[#22222B]'
              }`
        }
      >
        {/* Full-Width Header & Content (never squeezed by action buttons) */}
        <div className="flex items-start gap-3 min-w-0 w-full">
          <div className="shrink-0">
            <PlatformBadge platformId={v.platformId} size="md" />
          </div>
          <div className="min-w-0 flex-1 space-y-2">
            {/* Exact Destination Line */}
            <div className="space-y-1.5 min-w-0">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 min-w-0">
                <span className="text-sm font-extrabold text-white break-words">
                  {workspace.name} · {adapter.name} · {acc?.displayName || v.platformId}
                </span>
                {acc?.handle && (
                  <span className="text-xs font-mono text-zinc-400 break-all">({acc.handle})</span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {acc && <ConnectionStatePill state={acc.connectionState} />}
                <VariantStatusPill status={v.status} />
                <span className="px-2 py-0.5 rounded bg-[#1A1A22] border border-[#2B2B38] text-[10px] font-mono text-zinc-300">
                  v{v.contentVersion}
                  {isCurrentApproved ? ` · Approved v${v.approvedVersion}` : ''}
                </span>
              </div>
            </div>

            <p className="text-sm sm:text-xs font-bold text-zinc-100 break-words">
              {v.headline || camp?.title}
            </p>
            <p className="text-xs text-zinc-300 whitespace-pre-line leading-relaxed break-words">
              {v.caption}
            </p>
            {v.hashtags.length > 0 && (
              <p className="text-xs font-mono text-sky-400 break-words">
                {v.hashtags.join(' ')}
              </p>
            )}

            {/* Planned vs Actual Time in Workspace TZ */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-zinc-400 pt-1">
              <span className="inline-flex items-center gap-1 min-w-0">
                <Clock className="w-3 h-3 text-sky-400 shrink-0" />
                <strong className="text-zinc-300">Planned:</strong>{' '}
                <span>{formatDateTimeInTz(v.scheduledFor, tz)}</span>
              </span>
              <span className="inline-flex items-center gap-1 min-w-0">
                <CheckCircle2
                  className={`w-3 h-3 shrink-0 ${v.publishedAt ? 'text-[#4ADE80]' : 'text-zinc-600'}`}
                />
                <strong className="text-zinc-300">Actual Published:</strong>{' '}
                <span>
                  {v.publishedAt ? formatDateTimeInTz(v.publishedAt, tz) : 'Not published yet'}
                </span>
              </span>
              <span>Format: {v.formatId}</span>
              <span>Media: {attachedAssets.length} file(s)</span>
            </div>

            {liveUrl && (
              <div className="pt-1">
                <a
                  href={liveUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#4ADE80]/15 border border-[#4ADE80]/35 text-[#4ADE80] text-xs font-extrabold hover:bg-[#4ADE80]/25 break-all max-w-full"
                >
                  <Link2 className="w-3.5 h-3.5 shrink-0" />
                  <span>View Live Post</span>
                  <ExternalLink className="w-3 h-3 shrink-0" />
                </a>
              </div>
            )}
          </div>
        </div>

        {/* Full-Width Validation Errors & Direct Fix Links */}
        {unresolvedFlags.length > 0 && !isArchived && (
          <div className="rounded-2xl bg-[#EE4216]/10 border border-[#EE4216]/35 p-3.5 space-y-2 w-full min-w-0">
            <div className="flex items-center gap-2 text-xs font-extrabold text-[#FF7652]">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span className="break-words">
                {blockers.length > 0
                  ? `${blockers.length} Validation Error${
                      blockers.length === 1 ? '' : 's'
                    } Blocking Approval`
                  : 'Production Warnings'}
              </span>
            </div>
            <div className="space-y-2">
              {unresolvedFlags.map((flag, idx) => {
                const { fixLabel, fixTarget } = defaultFixForFlag(flag);
                return (
                  <div
                    key={flag.id || `${flag.code}-${idx}`}
                    className="rounded-xl bg-[#14141A] border border-[#2C2C38] px-3 py-2.5 flex flex-wrap items-center justify-between gap-2.5 min-w-0"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold text-white break-words">{flag.label}</p>
                      <p className="text-[11px] text-zinc-300 mt-0.5 break-words">{flag.detail}</p>
                    </div>
                    {canManageDrafts && !published && (
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => openEditDraft(v, fixTarget)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#EE4216] hover:bg-[#FF5226] text-white text-[11px] font-extrabold"
                        >
                          {fixLabel}
                          <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                        </button>
                        {flag.code === 'needs_video_asset' && (
                          <button
                            type="button"
                            onClick={() => openEditDraft(v, 'format')}
                            className="px-2.5 py-1.5 rounded-lg bg-[#1F1F2A] hover:bg-[#2A2A38] text-zinc-200 text-[11px] font-bold"
                          >
                            Change format
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Full-Width Publishing Outcome, Failure Reason, Blocked Job or Unsupported Format Notice */}
        {!published &&
          !isArchived &&
          (v.queueHealth?.actionableIssue ||
            v.lastErrorDetail ||
            (isCurrentApproved &&
              acc?.eligibility.eligibleForAutoPublish &&
              v.queueHealth &&
              !v.queueHealth.autoPublishSupported)) && (
            <div
              className={`rounded-2xl border p-3.5 space-y-1.5 w-full min-w-0 ${
                v.status === 'FAILED' || v.queueHealth?.latestJobStatus === 'NEEDS_RECONCILIATION'
                  ? 'bg-rose-500/10 border-rose-500/40'
                  : 'bg-amber-500/10 border-amber-500/40'
              }`}
            >
              <div
                className={`flex items-start gap-2 text-xs font-extrabold ${
                  v.status === 'FAILED' || v.queueHealth?.latestJobStatus === 'NEEDS_RECONCILIATION'
                    ? 'text-rose-300'
                    : 'text-amber-300'
                }`}
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span className="break-words min-w-0">
                  {v.queueHealth?.latestJobStatus === 'NEEDS_RECONCILIATION'
                    ? 'Uncertain Provider Outcome — Verify Before Retrying'
                    : v.status === 'FAILED'
                    ? `Auto-Publish Failed${
                        v.queueHealth?.latestJobErrorCode || v.lastErrorCode
                          ? ` (${v.queueHealth?.latestJobErrorCode || v.lastErrorCode})`
                          : ''
                      }`
                    : v.queueHealth?.isOrphanedScheduled
                    ? 'Blocked — Marked Scheduled Without an Active Publishing Job'
                    : v.queueHealth?.isOverdue && !v.queueHealth.workerHealthy
                    ? 'Overdue — Publishing Worker Is Offline'
                    : v.queueHealth?.activeJobStatus === 'RETRY_SCHEDULED'
                    ? 'Temporary Provider Error — Automatic Retry Scheduled'
                    : 'Auto-Publish Format Blocked — Use Manual Handoff'}
                </span>
              </div>
              <p className="text-xs text-zinc-200 break-words leading-relaxed">
                {sanitizeErrorForDisplay(
                  v.queueHealth?.actionableIssue ||
                    v.lastErrorDetail ||
                    v.queueHealth?.autoPublishUnsupportedReason,
                  v.platformId,
                  v.queueHealth?.latestJobErrorCode || v.lastErrorCode
                )}
              </p>
              {v.lastAttemptAt && (
                <p className="text-[11px] text-zinc-400">
                  Last attempt: {formatDateTimeInTz(v.lastAttemptAt, tz)}
                </p>
              )}
            </div>
          )}

        {/* List-view Action Bar (Dialog renders actions in its own separate pinned footer) */}
        {!isDialog && renderVariantActions(v, 'card')}

        {/* Attached Media inside Dialog (full width, scrollable with content) */}
        {isDialog && v.assetIds.length > 0 && (
          <div className="rounded-2xl bg-[#15151C] border border-[#242430] p-3.5 sm:p-4 space-y-3 w-full min-w-0">
            <p className="text-xs font-bold text-white">Attached Media ({attachedAssets.length})</p>
            <div className="space-y-3">
              {attachedAssets.map((asset) => (
                <div
                  key={asset.id}
                  className="rounded-xl bg-[#111116] border border-[#262632] p-3 space-y-2.5 min-w-0"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2.5 min-w-0">
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      {asset.mediaType === 'IMAGE' ? (
                        <img
                          src={asset.downloadUrl}
                          alt={asset.title}
                          className="w-12 h-12 rounded-lg object-cover shrink-0 border border-white/10"
                        />
                      ) : (
                        <div className="w-12 h-12 rounded-lg bg-[#1C1C26] flex items-center justify-center shrink-0">
                          <Film className="w-5 h-5 text-sky-300" />
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold text-white break-words">{asset.title}</p>
                        <p className="text-[10px] text-zinc-400 break-all">
                          {asset.fileName} · {asset.aspectRatio}
                          {asset.durationSec ? ` · ${asset.durationSec}s` : ''}
                        </p>
                      </div>
                    </div>
                    <a
                      href={asset.downloadUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#1E1E28] hover:bg-[#2A2A38] text-xs font-bold text-white shrink-0"
                    >
                      <Download className="w-3.5 h-3.5" /> Download
                    </a>
                  </div>

                  {asset.mediaType === 'VIDEO' && (
                    <video
                      src={asset.downloadUrl}
                      controls
                      playsInline
                      className="w-full max-h-[360px] rounded-xl bg-black border border-white/10 object-contain"
                    />
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Comments & Request Changes */}
        <div className="pt-3 border-t border-[#1E1E27] space-y-2 min-w-0">
          {v.comments.length > 0 && (
            <div className="space-y-1.5">
              {v.comments.map((c) => (
                <div
                  key={c.id}
                  className={`rounded-xl px-3 py-2 text-xs border break-words ${
                    c.kind === 'APPROVAL_AUDIT'
                      ? 'bg-sky-500/10 border-sky-500/25 text-sky-200'
                      : c.kind === 'CHANGE_REQUEST'
                      ? 'bg-[#F5C518]/10 border-[#F5C518]/30 text-[#FDE047]'
                      : 'bg-[#16161D] border-[#252530] text-zinc-200'
                  }`}
                >
                  <span className="font-bold text-white">{c.author.name}</span>{' '}
                  <span className="text-[10px] opacity-70">
                    ({c.kind.replace(/_/g, ' ')} · {formatDateTimeInTz(c.createdAt, tz)})
                  </span>
                  <p className="mt-0.5 break-words">{c.body}</p>
                </div>
              ))}
            </div>
          )}

          {!isArchived && (
            <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 min-w-0">
              <input
                placeholder="Add review comment or request changes…"
                value={commentDrafts[v.id] || ''}
                onChange={(e) =>
                  setCommentDrafts((prev) => ({ ...prev, [v.id]: e.target.value }))
                }
                className="w-full sm:flex-1 min-w-0 rounded-xl bg-[#16161D] border border-[#282834] px-3 py-2 text-xs text-white"
              />
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busyActionId === v.id}
                  onClick={() => handlePostComment(v.id, false)}
                  className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl bg-[#1D1D26] hover:bg-[#272736] text-xs font-bold text-zinc-200 flex-1 sm:flex-none"
                >
                  <MessageSquare className="w-3.5 h-3.5 shrink-0" /> Comment
                </button>
                <button
                  type="button"
                  disabled={busyActionId === v.id}
                  onClick={() => handlePostComment(v.id, true)}
                  className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl bg-[#F5C518]/15 hover:bg-[#F5C518]/25 border border-[#F5C518]/35 text-[#F5C518] text-xs font-bold flex-1 sm:flex-none"
                >
                  <Send className="w-3.5 h-3.5 shrink-0" /> Request Changes
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {/* Live Publishing Worker Health Banner */}
      {!workerHealthy && (
        <div className="rounded-[20px] bg-rose-500/12 border border-rose-500/40 px-5 py-3.5 flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-rose-300 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="text-xs font-extrabold text-rose-200">
                Background Publishing Worker Offline ({workerStatus?.status || 'no_heartbeat_recorded'})
              </p>
              <p className="text-xs text-zinc-200">
                Scheduled Auto-Publish jobs will remain queued and will not be sent to Instagram, Facebook, or LinkedIn until the Rupa worker is running against this PostgreSQL database. Check <code className="font-mono text-rose-200">/api/readyz</code> and Coolify service logs.
              </p>
            </div>
          </div>
          <span className="px-2.5 py-1 rounded-full bg-rose-500/20 border border-rose-500/40 text-[10px] font-extrabold uppercase text-rose-200">
            Worker Down
          </span>
        </div>
      )}

      {/* Calendar Header, View Switcher, Date Nav & Filters */}
      <div className="rounded-[22px] bg-[#111115] border border-[#22222B] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-xl font-extrabold text-white flex items-center gap-2">
                <CalendarIcon className="w-5 h-5 text-[#EE4216]" />
                Publishing Calendar — {workspace.name}
              </h2>
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#191922] border border-[#2B2B38] text-[11px] font-semibold text-zinc-300">
                <Globe className="w-3 h-3 text-[#F5C518]" /> {tz}
              </span>
            </div>
            <p className="text-xs text-zinc-400 mt-0.5">
              Scheduled posts appear at their planned time; Published posts appear at their actual publication time. Click any entry to inspect caption, media, times, or live post URL.
            </p>
          </div>

          <div className="inline-flex rounded-xl bg-[#17171E] border border-[#262632] p-1">
            {(
              [
                { id: 'month', label: 'Month' },
                { id: 'week', label: 'Week' },
                { id: 'list', label: `List (${filteredVariants.length})` },
                { id: 'jobs', label: `Queue Jobs (${publishJobs.length})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setViewMode(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                  viewMode === tab.id
                    ? 'bg-[#EE4216] text-white'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Date Navigation + Platform & Publishing Status Filters */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#1E1E26]">
          {(viewMode === 'month' || viewMode === 'week') && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setAnchorDate(new Date())}
                className="px-3 py-1.5 rounded-xl bg-[#1A1A22] hover:bg-[#242430] border border-[#2D2D3B] text-xs font-bold text-white"
              >
                Today
              </button>
              <button
                type="button"
                onClick={() => stepCalendar(-1)}
                className="p-1.5 rounded-xl bg-[#1A1A22] hover:bg-[#242430] border border-[#2D2D3B] text-zinc-300"
                aria-label="Previous period"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => stepCalendar(1)}
                className="p-1.5 rounded-xl bg-[#1A1A22] hover:bg-[#242430] border border-[#2D2D3B] text-zinc-300"
                aria-label="Next period"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
              <span className="text-sm font-extrabold text-white ml-1">{periodHeading}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 ml-auto">
            <select
              aria-label="Filter by platform"
              value={channelFilter}
              onChange={(e) => setChannelFilter(e.target.value)}
              className="rounded-xl bg-[#17171D] border border-[#282834] px-3 py-1.5 text-xs font-semibold text-white"
            >
              <option value="all">All 11 Platforms</option>
              {adapterRegistry.listAll().map((a) => (
                <option key={a.id} value={a.id.toUpperCase()}>
                  {a.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by publishing status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-xl bg-[#17171D] border border-[#282834] px-3 py-1.5 text-xs font-semibold text-white"
            >
              <option value="active">All Active Statuses</option>
              <option value="SCHEDULED">Scheduled</option>
              <option value="MANUAL_HANDOFF_READY">Awaiting Manual Posting</option>
              <option value="PUBLISHED">Published</option>
              <option value="FAILED">Failed</option>
              <option value="NEEDS_PRODUCTION">Needs Production</option>
              <option value="DRAFT_PENDING">Draft / Pending / Approved</option>
              <option value="ARCHIVED">Archived ({archivedCount})</option>
              <option value="all">All (Including Archived)</option>
            </select>
          </div>
        </div>
      </div>

      {/* Main View: MONTH CALENDAR */}
      {viewMode === 'month' && (
        <div className="rounded-[22px] bg-[#111115] border border-[#22222B] overflow-hidden">
          <div className="grid grid-cols-7 border-b border-[#22222B] bg-[#15151C]">
            {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => (
              <div
                key={d}
                className="px-3 py-2.5 text-[11px] font-extrabold uppercase tracking-wider text-zinc-400 text-center"
              >
                {d}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7 divide-x divide-y divide-[#1D1D25]">
            {monthDays.map((day) => {
              const key = localDateKey(day);
              const inCurrentMonth = day.getMonth() === anchorDate.getMonth();
              const isToday = key === todayKey;
              const dayItems = variantsByDateKey.get(key) ?? [];
              return (
                <div
                  key={key}
                  className={`min-h-[126px] p-2 space-y-1.5 ${
                    inCurrentMonth ? 'bg-[#111115]' : 'bg-[#0C0C10] opacity-60'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={`text-xs font-bold px-1.5 py-0.5 rounded-md tabular-nums ${
                        isToday
                          ? 'bg-[#EE4216] text-white'
                          : 'text-zinc-400'
                      }`}
                    >
                      {day.getDate()}
                    </span>
                    {dayItems.length > 0 && (
                      <span className="text-[10px] font-bold text-zinc-500">
                        {dayItems.length}
                      </span>
                    )}
                  </div>
                  <div className="space-y-1">
                    {dayItems.map((v) => renderCalendarChip(v, true))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Main View: WEEK CALENDAR */}
      {viewMode === 'week' && (
        <div className="grid grid-cols-1 md:grid-cols-7 gap-3">
          {weekDays.map((day) => {
            const key = localDateKey(day);
            const isToday = key === todayKey;
            const dayItems = variantsByDateKey.get(key) ?? [];
            return (
              <div
                key={key}
                className={`rounded-[20px] bg-[#111115] border p-3 min-h-[260px] flex flex-col gap-2 ${
                  isToday ? 'border-[#EE4216]' : 'border-[#22222B]'
                }`}
              >
                <div className="pb-2 border-b border-[#1E1E26] flex items-center justify-between">
                  <div>
                    <p className="text-[10px] font-bold uppercase text-zinc-500">
                      {day.toLocaleDateString('en-GB', { weekday: 'short' })}
                    </p>
                    <p className="text-sm font-extrabold text-white">
                      {day.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
                    </p>
                  </div>
                  {isToday && (
                    <span className="px-2 py-0.5 rounded-full bg-[#EE4216] text-[10px] font-extrabold text-white">
                      Today
                    </span>
                  )}
                </div>
                <div className="space-y-2 flex-1">
                  {dayItems.length === 0 ? (
                    <p className="text-[11px] text-zinc-600 italic pt-2">No posts</p>
                  ) : (
                    dayItems.map((v) => renderCalendarChip(v, false))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Main View: LIST */}
      {viewMode === 'list' && (
        <div className="space-y-3">
          {filteredVariants.length === 0 ? (
            <div className="rounded-[22px] bg-[#111115] border border-[#22222B] p-10 text-center text-xs text-zinc-400">
              No posts match your current filters.
            </div>
          ) : (
            filteredVariants.map((v) => renderVariantFullCard(v))
          )}
        </div>
      )}

      {/* Secondary View: DURABLE PUBLISH JOBS */}
      {viewMode === 'jobs' && (
        <div className="rounded-[22px] bg-[#111115] border border-[#22222B] p-5 space-y-3">
          <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
            <Terminal className="w-4 h-4 text-[#F5C518]" />
            PostgreSQL PublishJob Queue ({publishJobs.length})
          </h3>
          {publishJobs.length === 0 ? (
            <p className="text-xs text-zinc-400">
              No durable auto-publish jobs queued yet. Automatic posts only record Published after the platform API confirms success.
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
                        Expected v{j.expectedContentVersion} · Attempts {j.attempts}/{j.maxAttempts}{' '}
                        · Next attempt {formatDateTimeInTz(j.nextAttemptAt, tz)}
                      </p>
                      {j.lastErrorMessage && (
                        <p className="text-[11px] text-rose-300 mt-1 break-words">
                          {sanitizeErrorForDisplay(j.lastErrorMessage, j.platformId, j.lastErrorCode)}
                        </p>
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

      {/* Clicked Calendar Entry Detail Modal (Viewport-capped, Full-Width Content, Separate Responsive Footer) */}
      {selectedVariant && (
        <div
          className="fixed inset-0 z-40 bg-black/80 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelectedVariantId(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Post Details"
            data-testid="post-details-dialog"
            className="w-full max-w-3xl max-h-full rounded-[22px] sm:rounded-[26px] bg-[#101014] border border-[#2A2A36] shadow-2xl flex flex-col overflow-hidden"
          >
            {/* Always-Visible Pinned Header */}
            <div className="shrink-0 flex items-center justify-between gap-3 px-4 py-3 sm:px-5 sm:py-3.5 border-b border-[#1E1E27] bg-[#13131A]">
              <span className="text-xs font-bold uppercase tracking-wider text-zinc-300 min-w-0 truncate">
                Post Details · {workspace.name} ({tz})
              </span>
              <button
                type="button"
                aria-label="Close Post Details"
                onClick={() => setSelectedVariantId(null)}
                className="shrink-0 p-1.5 rounded-lg bg-[#1C1C26] hover:bg-[#282838] text-zinc-300 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Scrollable Full-Width Body (never covered by footer) */}
            <div
              data-testid="post-details-body"
              className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden p-4 sm:p-5 space-y-4"
            >
              {renderVariantFullCard(selectedVariant, 'dialog')}
            </div>

            {/* Separate Pinned Responsive Action Footer */}
            <div
              data-testid="post-details-footer"
              className="shrink-0 border-t border-[#1E1E27] bg-[#13131A] px-4 py-3 sm:px-5 sm:py-3.5"
            >
              {renderVariantActions(selectedVariant, 'dialogFooter')}
            </div>
          </div>
        </div>
      )}

      {/* Full In-Place Edit Draft Modal */}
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
                    Destination: {workspace.name} ·{' '}
                    {accounts.find((a) => a.id === editingVariant.accountId)?.displayName ||
                      editingVariant.platformId}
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
                This draft is currently approved (v{editingVariant.approvedVersion}). Editing copy, format, or media increments to v
                {editingVariant.contentVersion + 1}, revokes approval, and cancels any queued publishing job.
              </div>
            )}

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
                  <CalendarClock className="w-3.5 h-3.5 text-[#F5C518]" /> Planned Schedule ({tz})
                </label>
                <input
                  type="datetime-local"
                  value={editScheduledFor}
                  onChange={(e) => setEditScheduledFor(e.target.value)}
                  className="w-full rounded-xl bg-[#181820] border border-[#282834] px-3 py-2 text-xs text-white"
                />
              </div>
            </div>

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
                    Attach from Content Bank or upload a flyer/video directly to clear media errors.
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
                  No files in {workspace.name} Content Bank yet — use “Upload & Attach Media”.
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
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border ${
                          selected
                            ? 'bg-[#4ADE80]/15 border-[#4ADE80]/50 text-[#86EFAC]'
                            : 'bg-[#111116] border-[#292936] text-zinc-300'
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

            <div
              className={`space-y-3 ${
                editFocusSection === 'caption'
                  ? 'p-3 rounded-2xl ring-1 ring-[#EE4216] bg-[#EE4216]/5'
                  : ''
              }`}
            >
              <div>
                <label className="block text-[11px] font-bold uppercase text-zinc-400 mb-1">
                  Title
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
                  Hashtags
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

      {/* Manual Handoff + Mark as Published Modal */}
      {handoffVariant && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-xl rounded-[26px] bg-[#121217] border border-[#2A2A36] p-6 space-y-4 shadow-2xl my-auto">
            {(() => {
              const acc = accounts.find((a) => a.id === handoffVariant.accountId);
              const adapter = adapterRegistry.get(
                handoffVariant.platformId.toLowerCase() as PlatformId
              );
              return (
                <>
                  <div className="flex items-start justify-between">
                    <div className="flex items-center gap-3">
                      <PlatformBadge platformId={handoffVariant.platformId} size="md" />
                      <div>
                        <h3 className="text-base font-extrabold text-white">
                          Manual Handoff · {getWrittenStatusLabel(handoffVariant.status)}
                        </h3>
                        <p className="text-xs text-zinc-400">
                          Downloading assets or passing the scheduled time never marks a post as Published.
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

                  {/* Exact Destination Box */}
                  <div className="rounded-2xl bg-[#171720] border border-[#2B2B39] p-3.5 text-xs space-y-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                      Post To Exact Destination
                    </span>
                    <p className="text-sm font-extrabold text-white">
                      {workspace.name} → {adapter.name} → {acc?.displayName || adapter.name}
                    </p>
                    {acc?.handle && (
                      <p className="font-mono text-[11px] text-[#F5C518]">{acc.handle}</p>
                    )}
                  </div>

                  {/* Approved Caption */}
                  <div className="rounded-2xl bg-[#181820] border border-[#282834] p-4 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold uppercase text-zinc-400">
                        Approved Caption (v{handoffVariant.contentVersion})
                      </span>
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
                      {handoffVariant.hashtags.length
                        ? `\n\n${handoffVariant.hashtags.join(' ')}`
                        : ''}
                    </p>
                  </div>

                  {/* Downloadable Media */}
                  <div className="rounded-2xl bg-[#181820] border border-[#282834] p-4 space-y-2">
                    <p className="text-xs font-bold text-white">Downloadable Media</p>
                    {handoffVariant.assetIds.length === 0 ? (
                      <p className="text-[11px] text-zinc-400">No media attached.</p>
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

                  {/* Mark as Published (Actual Publication Time + Live URL) */}
                  <div className="rounded-2xl bg-[#151A17] border border-[#4ADE80]/30 p-4 space-y-3">
                    <p className="text-xs font-extrabold text-[#4ADE80]">
                      Mark as Published (Record Actual Time & Live URL)
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-semibold text-zinc-300 mb-1">
                          Actual Publication Time ({tz})
                        </label>
                        <input
                          type="datetime-local"
                          value={publishedAtDraft}
                          onChange={(e) => setPublishedAtDraft(e.target.value)}
                          className="w-full rounded-xl bg-[#101014] border border-[#2A2A36] px-3 py-2 text-xs text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-zinc-300 mb-1 flex items-center gap-1">
                          <Link2 className="w-3.5 h-3.5 text-[#4ADE80]" /> Live Post URL
                        </label>
                        <input
                          placeholder="https://..."
                          value={liveUrlDraft}
                          onChange={(e) => setLiveUrlDraft(e.target.value)}
                          className="w-full rounded-xl bg-[#101014] border border-[#2A2A36] px-3 py-2 text-xs text-white font-mono"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Optional Reminder */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-zinc-400 mb-1 flex items-center gap-1">
                        <Bell className="w-3.5 h-3.5 text-[#F5C518]" /> Posting Reminder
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
                        Handoff Note
                      </label>
                      <input
                        value={reminderNoteDraft}
                        onChange={(e) => setReminderNoteDraft(e.target.value)}
                        className="w-full rounded-xl bg-[#181820] border border-[#282834] px-3 py-2 text-xs text-white"
                      />
                    </div>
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
                      <CheckCircle2 className="w-3.5 h-3.5" /> Mark as Published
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
