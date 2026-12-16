import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarPlus,
  Check,
  CheckCircle2,
  Edit3,
  Film,
  Globe,
  Palette,
  Play,
  RefreshCw,
  Send,
  ShieldAlert,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import { adapterRegistry } from '../adapters/registry';
import { apiRequest, WorkspaceSnapshot } from '../api/client';
import { PlatformId } from '../types/rupa';
import { GraphicDesignSpec, GraphicsStudioModal } from './GraphicsStudioModal';
import { ConnectionStatePill, PlatformBadge } from './PlatformGlyph';
import { VideoStudioModal } from './VideoStudioModal';

interface StudioPlanEntry {
  id: string;
  planId: string;
  workspaceId: string;
  dayNumber: number;
  weekNumber: number;
  slotIndex: number;
  scheduledFor: string;
  accountId: string;
  platformId: string;
  formatId: string;
  objective: string;
  theme: string;
  topic: string;
  messageBrief: string;
  callToAction: string;
  requiredMediaKind: string;
  missingFacts: string[];
  missingAssets: string[];
  status: string;
  copyStatus: string;
  graphicStatus: string;
  copyError: string | null;
  graphicError: string | null;
  generatedHook: string | null;
  generatedCaption: string | null;
  generatedCta: string | null;
  generatedHashtags: string[];
  factSources: string[];
  copyUserEdited: boolean;
  graphicSpec: GraphicDesignSpec | null;
  renderedAssetId: string | null;
  linkedVariantId: string | null;
}

interface StudioProductionJob {
  id: string;
  scopeLabel: string;
  itemType: string;
  status: string;
  totalItems: number;
  completedItems: number;
  failedItems: number;
  estimatedTokens: number;
  estimatedCostUsd: number;
  providerLabel: string;
  createdAt: string;
}

interface StudioPlan {
  id: string;
  monthKey: string;
  daysInMonth: number;
  postsPerDay: number;
  plannedPostCount: number;
  timezone: string;
  campaignGoals: string[];
  briefSummary: string | null;
  status: string;
  entries: StudioPlanEntry[];
  productionJobs: StudioProductionJob[];
}

interface ContentStudioViewProps {
  snapshot: WorkspaceSnapshot;
  onRefreshSnapshot: () => Promise<void>;
  onNotify: (msg: string) => void;
  onNavigate: (tab: string) => void;
}

export const ContentStudioView: React.FC<ContentStudioViewProps> = ({
  snapshot,
  onRefreshSnapshot,
  onNotify,
  onNavigate,
}) => {
  const { workspace, accounts, assets, permissions } = snapshot;
  const canManage = Boolean(permissions.capabilities['content:manage_drafts']);

  const [plans, setPlans] = useState<StudioPlan[]>([]);
  const [activePlanId, setActivePlanId] = useState<string>('');
  const [activeWeek, setActiveWeek] = useState<number>(1);
  const [loading, setLoading] = useState(true);

  // Plan a Month builder state
  const [showBuilder, setShowBuilder] = useState(false);
  const [monthKey, setMonthKey] = useState('2027-04'); // 30-day default
  const [postsPerDay, setPostsPerDay] = useState<number>(2);
  const [goalsText, setGoalsText] = useState('Community awareness, Event attendance, Audience engagement');
  const [briefSummary, setBriefSummary] = useState('');
  const [selectedAccountIds, setSelectedAccountIds] = useState<string[]>(() =>
    accounts.map((a) => a.id)
  );
  const [previewInfo, setPreviewInfo] = useState<{
    daysInMonth: number;
    plannedPostCount: number;
    usageEstimate: { textProvider: string; imageProvider: string; estimatedCostUsd: number; estimatedTokens: number };
  } | null>(null);
  const [busy, setBusy] = useState(false);

  // Active writer/graphics modals
  const [editingEntry, setEditingEntry] = useState<StudioPlanEntry | null>(null);
  const [editTopic, setEditTopic] = useState('');
  const [editDay, setEditDay] = useState(1);
  const [editCaption, setEditCaption] = useState('');
  const [editHook, setEditHook] = useState('');
  const [editCta, setEditCta] = useState('');
  const [editHashtags, setEditHashtags] = useState('');
  const [graphicsEntry, setGraphicsEntry] = useState<StudioPlanEntry | null>(null);
  const [videoEntry, setVideoEntry] = useState<StudioPlanEntry | null>(null);

  const loadPlans = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ plans: StudioPlan[] }>(
        `/api/workspaces/${workspace.id}/studio/plans`
      );
      setPlans(res.plans);
      if (res.plans.length > 0) {
        setActivePlanId((prev) =>
          prev && res.plans.some((p) => p.id === prev) ? prev : res.plans[0].id
        );
      } else {
        setActivePlanId('');
        setShowBuilder(true);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load Content Studio plans.');
    } finally {
      setLoading(false);
    }
  }, [workspace.id, onNotify]);

  useEffect(() => {
    setSelectedAccountIds(accounts.map((a) => a.id));
    loadPlans();
  }, [workspace.id, loadPlans]);

  // Live preview of planned post count whenever monthKey, cadence, or destinations change
  useEffect(() => {
    if (!showBuilder || !canManage || selectedAccountIds.length === 0) {
      setPreviewInfo(null);
      return;
    }
    apiRequest<{
      daysInMonth: number;
      plannedPostCount: number;
      usageEstimate: { textProvider: string; imageProvider: string; estimatedCostUsd: number; estimatedTokens: number };
    }>(`/api/workspaces/${workspace.id}/studio/plans/preview`, {
      method: 'POST',
      body: JSON.stringify({
        monthKey,
        postsPerDay,
        campaignGoals: goalsText.split(',').map((s) => s.trim()).filter(Boolean),
        briefSummary,
        destinationAccountIds: selectedAccountIds,
      }),
    })
      .then((res) => setPreviewInfo(res))
      .catch(() => setPreviewInfo(null));
  }, [showBuilder, canManage, workspace.id, monthKey, postsPerDay, selectedAccountIds, goalsText, briefSummary]);

  const activePlan = useMemo(
    () => plans.find((p) => p.id === activePlanId) ?? plans[0] ?? null,
    [plans, activePlanId]
  );

  const weekEntries = useMemo(() => {
    if (!activePlan) return [];
    return activePlan.entries.filter((e) => e.weekNumber === activeWeek);
  }, [activePlan, activeWeek]);

  const handleCreatePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedAccountIds.length === 0) {
      onNotify('Select at least one destination account first.');
      return;
    }
    setBusy(true);
    try {
      const res = await apiRequest<{ plan: StudioPlan }>(
        `/api/workspaces/${workspace.id}/studio/plans`,
        {
          method: 'POST',
          body: JSON.stringify({
            monthKey,
            postsPerDay,
            campaignGoals: goalsText.split(',').map((s) => s.trim()).filter(Boolean),
            briefSummary,
            destinationAccountIds: selectedAccountIds,
          }),
        }
      );
      setShowBuilder(false);
      setActivePlanId(res.plan.id);
      setActiveWeek(1);
      onNotify(
        `Created ${res.plan.plannedPostCount}-post editable monthly plan for ${res.plan.monthKey} (${res.plan.timezone}).`
      );
      await loadPlans();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not create monthly plan.');
    } finally {
      setBusy(false);
    }
  };

  const handleApproveWeek = async (weekNumber: number) => {
    if (!activePlan) return;
    setBusy(true);
    try {
      const res = await apiRequest<{ approvedCount: number }>(
        `/api/workspaces/${workspace.id}/studio/plans/${activePlan.id}/approve-week`,
        { method: 'POST', body: JSON.stringify({ weekNumber }) }
      );
      onNotify(`Approved ${res.approvedCount} planned entries in Week ${weekNumber}.`);
      await loadPlans();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to approve week.');
    } finally {
      setBusy(false);
    }
  };

  const handleProduceWeek = async (weekNumber: number) => {
    if (!activePlan) return;
    setBusy(true);
    try {
      const est = await apiRequest<{
        estimate: { entryCount: number; estimatedTokens: number; estimatedCostUsd: number; textProvider: string };
      }>(`/api/workspaces/${workspace.id}/studio/plans/${activePlan.id}/estimate`, {
        method: 'POST',
        body: JSON.stringify({ weekNumber, itemType: 'BOTH' }),
      });
      const res = await apiRequest<{ job: StudioProductionJob }>(
        `/api/workspaces/${workspace.id}/studio/plans/${activePlan.id}/produce`,
        { method: 'POST', body: JSON.stringify({ weekNumber, itemType: 'BOTH' }) }
      );
      onNotify(
        `Produced Week ${weekNumber}: ${res.job.completedItems}/${res.job.totalItems} copy + layered graphics ready (Est. $${est.estimate.estimatedCostUsd.toFixed(4)} via ${est.estimate.textProvider}).`
      );
      await loadPlans();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Batch production failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleRegenerateElement = async (
    entryId: string,
    field: 'hook' | 'caption' | 'cta' | 'hashtags'
  ) => {
    setBusy(true);
    try {
      await apiRequest(`/api/workspaces/${workspace.id}/studio/entries/${entryId}/regenerate`, {
        method: 'POST',
        body: JSON.stringify({ field }),
      });
      onNotify(`Regenerated ${field} without resetting other fields or the rest of the month.`);
      await loadPlans();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Regeneration failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleRetryEntry = async (entryId: string, itemType: 'COPY' | 'GRAPHIC' | 'BOTH') => {
    setBusy(true);
    try {
      await apiRequest(`/api/workspaces/${workspace.id}/studio/entries/${entryId}/retry`, {
        method: 'POST',
        body: JSON.stringify({ itemType }),
      });
      onNotify(`Retried ${itemType.toLowerCase()} generation while preserving user edits.`);
      await loadPlans();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Retry failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSendToCalendar = async (entry: StudioPlanEntry) => {
    setBusy(true);
    try {
      const res = await apiRequest<{ deduplicated: boolean }>(
        `/api/workspaces/${workspace.id}/studio/entries/${entry.id}/send-to-calendar`,
        { method: 'POST' }
      );
      onNotify(
        res.deduplicated
          ? 'Updated existing draft in Calendar & Queue (no duplicate created).'
          : 'Sent to Calendar & Queue for ENCIF approval and publishing.'
      );
      await Promise.all([loadPlans(), onRefreshSnapshot()]);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not send to Calendar & Queue.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEntryEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEntry) return;
    setBusy(true);
    try {
      await apiRequest(`/api/workspaces/${workspace.id}/studio/entries/${editingEntry.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          topic: editTopic,
          dayNumber: editDay,
          generatedHook: editHook,
          generatedCaption: editCaption,
          generatedCta: editCta,
          generatedHashtags: editHashtags.split(/\s+/).filter(Boolean),
        }),
      });
      setEditingEntry(null);
      onNotify('Saved edits to plan entry (human edits are preserved on future retries).');
      await loadPlans();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save entry.');
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveEntry = async (entryId: string) => {
    try {
      await apiRequest(`/api/workspaces/${workspace.id}/studio/entries/${entryId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'REMOVED' }),
      });
      onNotify('Removed entry from monthly plan.');
      await loadPlans();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not remove entry.');
    }
  };

  if (!canManage) {
    return (
      <div className="rounded-[24px] bg-[#111115] border border-[#22222B] p-6 space-y-3">
        <div className="flex items-center gap-2 text-[#F5C518]">
          <ShieldAlert className="w-5 h-5" />
          <h2 className="text-base font-extrabold text-white">
            Rupa Content Studio (Account Manager / ENCIF Admin Only)
          </h2>
        </div>
        <p className="text-xs text-zinc-400">
          Your role (<strong className="text-white">{permissions.role.replace(/_/g, ' ')}</strong>) has review access. Review and comment on drafts in Calendar & Queue.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header Bar */}
      <div className="rounded-[22px] bg-[#111115] border border-[#22222B] p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="px-2.5 py-0.5 rounded-full bg-[#EE4216]/20 border border-[#EE4216]/40 text-[#FF7652] text-[11px] font-bold">
              RUPA CONTENT STUDIO · PLAN → WRITE → DESIGN → PUBLISH
            </span>
            <span className="inline-flex items-center gap-1 text-[11px] text-zinc-400">
              <Globe className="w-3 h-3 text-[#F5C518]" /> {workspace.timezone}
            </span>
          </div>
          <h2 className="mt-1.5 text-xl font-extrabold text-white">
            Monthly Planner, Content Writer & Layered Graphics Studio — {workspace.name}
          </h2>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {plans.length > 0 && (
            <select
              value={activePlan?.id || ''}
              onChange={(e) => setActivePlanId(e.target.value)}
              className="rounded-xl bg-[#17171D] border border-[#282834] px-3 py-2 text-xs font-bold text-white"
            >
              {plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.monthKey} · {p.plannedPostCount} posts ({p.postsPerDay}/day)
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={() => setShowBuilder((v) => !v)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#EE4216] hover:bg-[#FF5226] text-white text-xs font-extrabold"
          >
            <CalendarPlus className="w-4 h-4" /> Plan a Month
          </button>
        </div>
      </div>

      {/* PLAN A MONTH BUILDER */}
      {showBuilder && (
        <form
          onSubmit={handleCreatePlan}
          className="rounded-[24px] bg-[#111115] border border-[#EE4216]/45 p-6 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-extrabold text-white">Plan a Month for {workspace.name}</h3>
              <p className="text-xs text-zinc-400">
                Builds an editable month-long content plan from {workspace.name}’s brand profile, approved facts, confirmed events, and Content Bank before producing copy or artwork.
              </p>
            </div>
            {previewInfo && (
              <div className="rounded-2xl bg-[#181822] border border-[#2C2C3A] px-4 py-2.5 text-right">
                <p className="text-xs font-extrabold text-[#4ADE80] tabular-nums">
                  {previewInfo.plannedPostCount} planned posts ({previewInfo.daysInMonth} days × {postsPerDay}/day)
                </p>
                <p className="text-[10px] text-zinc-400">
                  Est. full-month generation: ${previewInfo.usageEstimate.estimatedCostUsd.toFixed(4)} ({previewInfo.usageEstimate.textProvider})
                </p>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
            <div>
              <label className="block text-[11px] font-bold uppercase text-zinc-400 mb-1">
                Target Month (YYYY-MM)
              </label>
              <input
                type="month"
                required
                value={monthKey}
                onChange={(e) => setMonthKey(e.target.value)}
                className="w-full rounded-xl bg-[#17171D] border border-[#282834] px-3 py-2 text-xs text-white"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase text-zinc-400 mb-1">
                Default Cadence Across Workspace
              </label>
              <div className="grid grid-cols-2 gap-2">
                {[2, 3].map((cadence) => (
                  <button
                    key={cadence}
                    type="button"
                    onClick={() => setPostsPerDay(cadence)}
                    className={`py-2 rounded-xl text-xs font-extrabold border ${
                      postsPerDay === cadence
                        ? 'bg-[#EE4216] border-[#EE4216] text-white'
                        : 'bg-[#17171D] border-[#282834] text-zinc-300'
                    }`}
                  >
                    {cadence} posts / day
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase text-zinc-400 mb-1">
                Campaign Goals (comma-separated)
              </label>
              <input
                value={goalsText}
                onChange={(e) => setGoalsText(e.target.value)}
                className="w-full rounded-xl bg-[#17171D] border border-[#282834] px-3 py-2 text-xs text-white"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase text-zinc-400 mb-1">
              Optional Monthly Brief (Leave blank to plan directly from Brand Profile & Approved Content Bank)
            </label>
            <textarea
              rows={2}
              value={briefSummary}
              onChange={(e) => setBriefSummary(e.target.value)}
              placeholder="Optional theme, seasonal series, or special announcements for this month..."
              className="w-full rounded-xl bg-[#17171D] border border-[#282834] px-3 py-2 text-xs text-white"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase text-zinc-400 mb-2">
              Confirmed Destinations ({selectedAccountIds.length} selected)
            </label>
            {accounts.length === 0 ? (
              <button
                type="button"
                onClick={() => onNavigate('channels')}
                className="px-3.5 py-2 rounded-xl bg-[#1A1A22] border border-[#2D2D3B] text-xs font-bold text-[#F5C518]"
              >
                Add or Connect Destinations in Channels first
              </button>
            ) : (
              <div className="flex flex-wrap gap-2">
                {accounts.map((acc) => {
                  const picked = selectedAccountIds.includes(acc.id);
                  return (
                    <button
                      key={acc.id}
                      type="button"
                      onClick={() =>
                        setSelectedAccountIds((prev) =>
                          prev.includes(acc.id)
                            ? prev.filter((id) => id !== acc.id)
                            : [...prev, acc.id]
                        )
                      }
                      className={`inline-flex items-center gap-2 px-3 py-2 rounded-xl border text-xs font-bold ${
                        picked
                          ? 'bg-[#1D1D28] border-[#EE4216] text-white'
                          : 'bg-[#15151B] border-[#252530] text-zinc-400'
                      }`}
                    >
                      <PlatformBadge platformId={acc.platformId} size="xs" />
                      <span>{acc.displayName}</span>
                      <ConnectionStatePill state={acc.connectionState} />
                      {picked && <Check className="w-3.5 h-3.5 text-[#4ADE80]" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            {plans.length > 0 && (
              <button
                type="button"
                onClick={() => setShowBuilder(false)}
                className="px-4 py-2 rounded-xl bg-[#1C1C26] text-xs font-bold text-zinc-300"
              >
                Cancel
              </button>
            )}
            <button
              type="submit"
              disabled={busy || selectedAccountIds.length === 0}
              className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-[#4ADE80] hover:bg-[#3BD070] disabled:opacity-40 text-[#09090B] text-xs font-extrabold"
            >
              <Wand2 className="w-4 h-4" />
              {busy
                ? 'Building Plan…'
                : `Generate ${previewInfo?.plannedPostCount ?? ''} Editable Plan Entries`}
            </button>
          </div>
        </form>
      )}

      {/* ACTIVE MONTHLY PLAN & WEEK-BY-WEEK PRODUCTION */}
      {loading ? (
        <div className="rounded-[22px] bg-[#111115] border border-[#22222B] p-8 text-center text-xs text-zinc-400">
          Loading Content Studio plans…
        </div>
      ) : activePlan ? (
        <div className="space-y-4">
          {/* Week Selector & Batch Actions */}
          <div className="rounded-[22px] bg-[#111115] border border-[#22222B] p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 flex-wrap">
              {[1, 2, 3, 4, 5].map((wk) => {
                const count = activePlan.entries.filter((e) => e.weekNumber === wk).length;
                if (count === 0) return null;
                return (
                  <button
                    key={wk}
                    type="button"
                    onClick={() => setActiveWeek(wk)}
                    className={`px-3.5 py-2 rounded-xl text-xs font-bold ${
                      activeWeek === wk
                        ? 'bg-white text-[#09090B]'
                        : 'bg-[#17171E] text-zinc-300 hover:bg-[#22222C]'
                    }`}
                  >
                    Week {wk} ({count})
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                disabled={busy}
                onClick={() => handleApproveWeek(activeWeek)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#F5C518]/15 hover:bg-[#F5C518]/25 border border-[#F5C518]/35 text-[#F5C518] text-xs font-extrabold"
              >
                <CheckCircle2 className="w-3.5 h-3.5" /> Approve Week {activeWeek}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleProduceWeek(activeWeek)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#EE4216] hover:bg-[#FF5226] text-white text-xs font-extrabold"
              >
                <Play className="w-3.5 h-3.5" /> Produce Week {activeWeek} Copy & Graphics
              </button>
            </div>
          </div>

          {/* Batch Job Progress Strip */}
          {activePlan.productionJobs.length > 0 && (
            <div className="rounded-2xl bg-[#14141A] border border-[#242430] px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="inline-flex items-center gap-2 text-zinc-200 font-semibold">
                <Sparkles className="w-4 h-4 text-[#4ADE80]" />
                Latest batch job: <strong>{activePlan.productionJobs[0].scopeLabel}</strong> —{' '}
                {activePlan.productionJobs[0].completedItems}/
                {activePlan.productionJobs[0].totalItems} completed (
                {activePlan.productionJobs[0].providerLabel})
              </span>
              <span className="text-[11px] font-mono text-zinc-400">
                Est. cost: ${activePlan.productionJobs[0].estimatedCostUsd.toFixed(4)}
              </span>
            </div>
          )}

          {/* Week Entries List */}
          <div className="space-y-3">
            {weekEntries.map((entry) => {
              const acc = accounts.find((a) => a.id === entry.accountId);
              const adapter = adapterRegistry.get(entry.platformId.toLowerCase() as PlatformId);
              const destLabel = `${workspace.name} · ${adapter.name} · ${acc?.displayName || adapter.name}`;

              return (
                <div
                  key={entry.id}
                  className="rounded-[22px] bg-[#111115] border border-[#22222B] p-5 space-y-3"
                >
                  <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <PlatformBadge platformId={entry.platformId} size="md" />
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="px-2 py-0.5 rounded bg-[#1B1B24] text-[10px] font-mono font-bold text-zinc-300">
                            Day {entry.dayNumber} · Slot {entry.slotIndex}
                          </span>
                          <span className="text-xs font-extrabold text-white">{destLabel}</span>
                          <span className="px-2 py-0.5 rounded-full bg-[#1C1C26] text-[10px] font-bold text-[#F5C518]">
                            {entry.theme}
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-zinc-800 text-[10px] font-bold text-zinc-200">
                            {entry.status.replace(/_/g, ' ')}
                          </span>
                        </div>

                        <p className="text-sm font-bold text-white">{entry.topic}</p>
                        <p className="text-xs text-zinc-400">
                          {entry.messageBrief} · Format: <code>{entry.formatId}</code> · Media:{' '}
                          <code>{entry.requiredMediaKind}</code>
                        </p>

                        {/* Flagged Missing Facts / Assets */}
                        {(entry.missingFacts.length > 0 || entry.missingAssets.length > 0) && (
                          <div className="rounded-xl bg-[#EE4216]/10 border border-[#EE4216]/35 px-3 py-2 text-[11px] text-[#FF8968] space-y-1">
                            {entry.missingFacts.map((f, i) => (
                              <p key={`f-${i}`} className="flex items-center gap-1.5">
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> Missing fact: {f}
                              </p>
                            ))}
                            {entry.missingAssets.map((a, i) => (
                              <p key={`a-${i}`} className="flex items-center gap-1.5">
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> Missing asset: {a}
                              </p>
                            ))}
                          </div>
                        )}

                        {/* Produced Copy Preview & Per-Element Regenerate Buttons */}
                        {entry.generatedCaption && (
                          <div className="rounded-2xl bg-[#16161D] border border-[#262632] p-3.5 space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[10px]">
                              <span className="font-bold uppercase text-[#4ADE80]">
                                Written Copy {entry.copyUserEdited ? '· Human Edited' : ''}
                              </span>
                              <div className="flex items-center gap-1.5 flex-wrap">
                                {(['hook', 'caption', 'cta', 'hashtags'] as const).map((field) => (
                                  <button
                                    key={field}
                                    type="button"
                                    disabled={busy}
                                    onClick={() => handleRegenerateElement(entry.id, field)}
                                    className="px-2 py-0.5 rounded bg-[#21212D] hover:bg-[#2D2D3D] text-zinc-200 font-bold"
                                  >
                                    Regen {field}
                                  </button>
                                ))}
                              </div>
                            </div>
                            <p className="text-xs text-zinc-200 whitespace-pre-line leading-relaxed">
                              {entry.generatedCaption}
                            </p>
                            {entry.generatedHashtags.length > 0 && (
                              <p className="text-xs font-mono text-sky-400">
                                {entry.generatedHashtags.join(' ')}
                              </p>
                            )}
                            {entry.factSources.length > 0 && (
                              <p className="text-[10px] text-zinc-500">
                                Traced to: {entry.factSources.join(' | ')}
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Per-Entry Actions */}
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingEntry(entry);
                          setEditTopic(entry.topic);
                          setEditDay(entry.dayNumber);
                          setEditHook(entry.generatedHook || '');
                          setEditCaption(entry.generatedCaption || entry.messageBrief);
                          setEditCta(entry.generatedCta || entry.callToAction);
                          setEditHashtags(entry.generatedHashtags.join(' '));
                        }}
                        className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-[#1A1A22] hover:bg-[#252532] border border-[#2D2D3B] text-xs font-bold text-zinc-200"
                      >
                        <Edit3 className="w-3.5 h-3.5" /> Edit
                      </button>

                      {entry.graphicSpec && (
                        <button
                          type="button"
                          onClick={() => setGraphicsEntry(entry)}
                          className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-[#F5C518]/15 hover:bg-[#F5C518]/25 border border-[#F5C518]/35 text-[#F5C518] text-xs font-bold"
                        >
                          <Palette className="w-3.5 h-3.5" /> Graphics Studio
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => setVideoEntry(entry)}
                        className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/35 text-sky-300 text-xs font-bold"
                      >
                        <Film className="w-3.5 h-3.5" /> Video Studio
                      </button>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleRetryEntry(entry.id, 'BOTH')}
                        className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl bg-[#1A1A22] hover:bg-[#252532] border border-[#2D2D3B] text-xs font-bold text-zinc-300"
                        title="Retry generation (preserves human edits)"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                      </button>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleSendToCalendar(entry)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#3BD070] text-[#09090B] text-xs font-extrabold"
                      >
                        <Send className="w-3.5 h-3.5" />
                        {entry.linkedVariantId ? 'Sync Calendar' : 'Send to Calendar'}
                      </button>

                      <button
                        type="button"
                        onClick={() => handleRemoveEntry(entry.id)}
                        className="p-2 rounded-xl bg-[#1A1A22] hover:bg-rose-500/20 text-zinc-400 hover:text-rose-300"
                        title="Remove entry"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* Edit Entry & Copy Modal */}
      {editingEntry && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEntryEdit}
            className="w-full max-w-xl rounded-[26px] bg-[#121217] border border-[#2A2A36] p-6 space-y-4 shadow-2xl"
          >
            <h3 className="text-base font-extrabold text-white">
              Edit Planned Post (Day {editingEntry.dayNumber})
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-[10px] font-bold uppercase text-zinc-400 mb-1">
                  Topic
                </label>
                <input
                  required
                  value={editTopic}
                  onChange={(e) => setEditTopic(e.target.value)}
                  className="w-full rounded-xl bg-[#181820] border border-[#282834] px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-zinc-400 mb-1">
                  Move to Day (1–31)
                </label>
                <input
                  type="number"
                  min={1}
                  max={31}
                  value={editDay}
                  onChange={(e) => setEditDay(Number(e.target.value))}
                  className="w-full rounded-xl bg-[#181820] border border-[#282834] px-3 py-2 text-xs text-white"
                />
              </div>
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase text-zinc-400 mb-1">Hook</label>
              <input
                value={editHook}
                onChange={(e) => setEditHook(e.target.value)}
                className="w-full rounded-xl bg-[#181820] border border-[#282834] px-3 py-2 text-xs text-white"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase text-zinc-400 mb-1">
                Caption
              </label>
              <textarea
                rows={5}
                value={editCaption}
                onChange={(e) => setEditCaption(e.target.value)}
                className="w-full rounded-xl bg-[#181820] border border-[#282834] px-3 py-2 text-xs text-white"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[10px] font-bold uppercase text-zinc-400 mb-1">CTA</label>
                <input
                  value={editCta}
                  onChange={(e) => setEditCta(e.target.value)}
                  className="w-full rounded-xl bg-[#181820] border border-[#282834] px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-zinc-400 mb-1">
                  Hashtags
                </label>
                <input
                  value={editHashtags}
                  onChange={(e) => setEditHashtags(e.target.value)}
                  className="w-full rounded-xl bg-[#181820] border border-[#282834] px-3 py-2 text-xs text-sky-300 font-mono"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingEntry(null)}
                className="px-4 py-2 rounded-xl bg-[#1D1D26] text-xs font-bold text-zinc-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 rounded-xl bg-[#EE4216] text-white text-xs font-extrabold"
              >
                Save Entry
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Layered Graphics Studio Modal */}
      {graphicsEntry && graphicsEntry.graphicSpec && (
        <GraphicsStudioModal
          workspaceId={workspace.id}
          workspaceName={workspace.name}
          entryId={graphicsEntry.id}
          destinationLabel={`${workspace.name} · ${graphicsEntry.platformId} · ${
            accounts.find((a) => a.id === graphicsEntry.accountId)?.displayName ||
            graphicsEntry.platformId
          }`}
          initialSpec={graphicsEntry.graphicSpec}
          assets={assets}
          onClose={() => setGraphicsEntry(null)}
          onSaved={async () => {
            setGraphicsEntry(null);
            await Promise.all([loadPlans(), onRefreshSnapshot()]);
          }}
          onNotify={onNotify}
        />
      )}

      {/* Video Studio Modal (9:16 Vertical Short-Form Editor & Background MP4 Render) */}
      {videoEntry && (
        <VideoStudioModal
          workspaceId={workspace.id}
          workspaceName={workspace.name}
          planEntryId={videoEntry.id}
          destinationLabel={`${workspace.name} · ${videoEntry.platformId} · ${
            accounts.find((a) => a.id === videoEntry.accountId)?.displayName ||
            videoEntry.platformId
          }`}
          assets={assets}
          onClose={() => setVideoEntry(null)}
          onRefreshAll={async () => {
            await Promise.all([loadPlans(), onRefreshSnapshot()]);
          }}
          onNotify={onNotify}
          onNavigateCalendar={() => onNavigate('calendar')}
        />
      )}
    </div>
  );
};
