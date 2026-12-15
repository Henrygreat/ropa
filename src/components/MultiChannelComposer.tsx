import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  Check,
  CheckCircle2,
  Film,
  Image as ImageIcon,
  Layers,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Upload,
  Wand2,
} from 'lucide-react';
import { adapterRegistry } from '../adapters/registry';
import {
  ApiAccount,
  ApiAsset,
  apiRequest,
  WorkspaceSnapshot,
} from '../api/client';
import {
  CampaignBrief,
  ChannelVariant,
  ConnectedAccount,
  ContentAsset,
  PlatformId,
} from '../types/rupa';
import { ConnectionStatePill, EligibilityPill, PlatformBadge } from './PlatformGlyph';

interface MultiChannelComposerProps {
  snapshot: WorkspaceSnapshot;
  onRefreshSnapshot: () => Promise<void>;
  onNotify: (msg: string) => void;
  onNavigate: (tab: string) => void;
}

function apiAssetToLocal(a: ApiAsset): ContentAsset {
  return {
    id: a.id,
    workspaceId: a.workspaceId,
    title: a.title,
    type: a.mediaType.toLowerCase() as ContentAsset['type'],
    aspectRatio: (a.aspectRatio || '4:5') as ContentAsset['aspectRatio'],
    durationSec: a.durationSec ?? undefined,
    hasLicensedAudio: a.hasLicensedAudio,
    resolution: a.resolution,
    approvedByEncif: a.approvedByEncif,
    tags: a.tags,
    previewGradient: 'linear-gradient(135deg, #27272A 0%, #EE4216 100%)',
    previewAccent: '#4ADE80',
    previewLabel: `${a.aspectRatio} ${a.mediaType}`,
    fileName: a.fileName,
    fileSizeLabel: a.sizeBytes ? `${(a.sizeBytes / (1024 * 1024)).toFixed(1)} MB` : 'Stored',
    notes: a.notes || '',
  };
}

function apiAccountToLocal(a: ApiAccount): ConnectedAccount {
  return {
    id: a.id,
    workspaceId: a.workspaceId,
    platformId: a.platformId.toLowerCase() as PlatformId,
    displayName: a.displayName,
    handle: a.handle,
    accountType: a.accountType,
    connected: a.connectionState === 'CONNECTED',
    verifiedLiveApi: a.connectionState === 'CONNECTED',
    grantedScopes: a.grantedScopes,
    publishingMode:
      a.connectionState === 'CONNECTED' && a.eligibility.eligibleForAutoPublish
        ? 'auto_publish'
        : a.connectionState === 'MANUAL_ONLY'
        ? 'manual_publishing'
        : 'connection_required',
    followersCount: 0,
    followersDeltaPct: 0,
    sparkline: [],
    lastCheckedAt: a.lastVerifiedAt || '',
    connectionNote: a.blockerReason || '',
  };
}

export const MultiChannelComposer: React.FC<MultiChannelComposerProps> = ({
  snapshot,
  onRefreshSnapshot,
  onNotify,
  onNavigate,
}) => {
  const { workspace, accounts, assets, permissions } = snapshot;
  const canManageDrafts = Boolean(permissions.capabilities['content:manage_drafts']);

  const [title, setTitle] = useState('');
  const [objective, setObjective] = useState('Drive qualified client enquiries');
  const [coreIdea, setCoreIdea] = useState('');
  const [targetAudience, setTargetAudience] = useState('Clients & partners');
  const [takeawaysText, setTakeawaysText] = useState('');
  const [callToAction, setCallToAction] = useState('Book a consultation');
  const [landingUrl, setLandingUrl] = useState(workspace.website || 'https://example.com');
  const [selectedAssetIds, setSelectedAssetIds] = useState<string[]>([]);
  const [selectedAccountIds, setSelectedAccountIds] = useState<string[]>(() =>
    accounts.slice(0, 5).map((a) => a.id)
  );
  const [draftVariants, setDraftVariants] = useState<ChannelVariant[]>([]);
  const [activeVariantId, setActiveVariantId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const localAssets = useMemo(() => assets.map(apiAssetToLocal), [assets]);

  const handleUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('title', file.name.replace(/\.[^.]+$/, ''));
      const res = await apiRequest<{ asset: ApiAsset }>(
        `/api/workspaces/${workspace.id}/assets`,
        { method: 'POST', body: fd }
      );
      setSelectedAssetIds((prev) => [...prev, res.asset.id]);
      onNotify(`Uploaded "${file.name}" to workspace storage.`);
      await onRefreshSnapshot();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Media upload failed.');
    } finally {
      e.target.value = '';
    }
  };

  const handleGenerateDrafts = () => {
    if (!title.trim() || !coreIdea.trim()) {
      onNotify('Enter a Campaign Title and Core Idea before generating channel drafts.');
      return;
    }
    if (selectedAccountIds.length === 0) {
      onNotify('Select at least one destination account (add one in Channels if none exist).');
      return;
    }

    const brief: CampaignBrief = {
      id: `camp-draft-${Date.now()}`,
      workspaceId: workspace.id,
      title: title.trim(),
      objective: objective.trim(),
      coreIdea: coreIdea.trim(),
      targetAudience: targetAudience.trim(),
      keyTakeaways: takeawaysText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
      callToAction: callToAction.trim(),
      landingUrl: landingUrl.trim(),
      utmCampaign: title
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .slice(0, 32),
      primaryAssetIds: selectedAssetIds,
      createdAt: new Date().toISOString(),
      createdBy: workspace.encifApprovalLead,
    };

    const attached = localAssets.filter((a) => selectedAssetIds.includes(a.id));
    const generated: ChannelVariant[] = selectedAccountIds
      .map((accId, idx) => {
        const apiAcc = accounts.find((a) => a.id === accId);
        if (!apiAcc) return null;
        const localAcc = apiAccountToLocal(apiAcc);
        const adapter = adapterRegistry.get(localAcc.platformId);
        const fmt = adapter.getAvailableFormats(localAcc)[0] ?? adapter.defaultFormats[0];
        const scheduled = new Date(Date.now() + (idx + 2) * 3600 * 1000)
          .toISOString()
          .slice(0, 16);
        const draft = adapter.generateDraft(brief, localAcc, fmt.id, attached, scheduled);
        return { ...draft, id: `local-var-${Date.now()}-${idx}` };
      })
      .filter((v): v is ChannelVariant => v !== null);

    setDraftVariants(generated);
    setActiveVariantId(generated[0]?.id ?? null);
    onNotify(`Adapted brief into ${generated.length} channel-native draft(s). Review and persist to PostgreSQL.`);
  };

  const activeVariant =
    draftVariants.find((v) => v.id === activeVariantId) ?? draftVariants[0] ?? null;

  const updateVariant = (id: string, fn: (v: ChannelVariant) => ChannelVariant) => {
    setDraftVariants((prev) =>
      prev.map((v) => {
        if (v.id !== id) return v;
        const next = fn(v);
        const apiAcc = accounts.find((a) => a.id === next.accountId);
        if (!apiAcc) return next;
        const localAcc = apiAccountToLocal(apiAcc);
        const adapter = adapterRegistry.get(localAcc.platformId);
        const attached = localAssets.filter((a) => next.assetIds.includes(a.id));
        const val = adapter.validateVariant(next, localAcc, attached);
        return {
          ...next,
          productionFlags: val.productionFlags,
          status: val.isValidForScheduling ? 'draft' : 'needs_production',
        };
      })
    );
  };

  const handlePersistCampaign = async (submitForApproval: boolean) => {
    if (draftVariants.length === 0) return;
    setSaving(true);
    try {
      await apiRequest(`/api/workspaces/${workspace.id}/campaigns`, {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim() || 'Campaign',
          objective: objective.trim(),
          coreIdea: coreIdea.trim(),
          targetAudience: targetAudience.trim(),
          keyTakeaways: takeawaysText
            .split('\n')
            .map((s) => s.trim())
            .filter(Boolean),
          callToAction: callToAction.trim(),
          landingUrl: landingUrl.trim(),
          utmCampaign: title
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '_')
            .slice(0, 32),
          variants: draftVariants.map((v) => ({
            accountId: v.accountId,
            platformId: v.platformId.toUpperCase(),
            formatId: v.formatId,
            headline: v.headline || '',
            caption: v.caption,
            hashtags: v.hashtags,
            ctaText: v.ctaText || '',
            targetUrl: v.targetUrl || '',
            assetIds: v.assetIds,
            scheduledFor: new Date(v.scheduledFor).toISOString(),
            productionFlags: v.productionFlags,
            submitForApproval,
          })),
        }),
      });
      setDraftVariants([]);
      onNotify(
        submitForApproval
          ? 'Saved campaign & submitted drafts to PostgreSQL for ENCIF final approval.'
          : 'Saved campaign & drafts to PostgreSQL.'
      );
      await onRefreshSnapshot();
      onNavigate('calendar');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save campaign.');
    } finally {
      setSaving(false);
    }
  };

  if (!canManageDrafts) {
    return (
      <div className="rounded-[24px] bg-[#111115] border border-[#22222B] p-6 space-y-3">
        <div className="flex items-center gap-2 text-[#F5C518]">
          <ShieldAlert className="w-5 h-5" />
          <h2 className="text-base font-extrabold text-white">
            Composer (Account Manager / ENCIF Admin Only)
          </h2>
        </div>
        <p className="text-xs text-zinc-400">
          Your role (<strong className="text-white">{permissions.role.replace(/_/g, ' ')}</strong>) has review access. Upload materials in Content Bank & Plans or review drafts, comment, and request changes in Calendar & Queue.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="rounded-[22px] bg-[#111115] border border-[#22222B] p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <span className="px-2.5 py-0.5 rounded-full bg-[#EE4216]/20 border border-[#EE4216]/40 text-[#FF7652] text-[11px] font-bold">
            CREATE ONCE · ADAPT BY CHANNEL · POSTGRESQL PERSISTED
          </span>
          <h2 className="mt-1.5 text-xl font-extrabold text-white">
            Multi-Channel Campaign Composer — {workspace.name}
          </h2>
        </div>

        <button
          type="button"
          onClick={handleGenerateDrafts}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#EE4216] hover:bg-[#FF5226] text-white text-xs font-extrabold"
        >
          <Wand2 className="w-4 h-4" />
          Adapt to {selectedAccountIds.length} Account(s)
        </button>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Step 1: Brief & Media */}
        <div className="xl:col-span-7 rounded-[24px] bg-[#111115] border border-[#22222B] p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <span className="w-6 h-6 rounded-full bg-[#EE4216] text-white text-xs font-extrabold inline-flex items-center justify-center">
                1
              </span>
              Campaign Brief & Media
            </h3>
            <label className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#1A1A22] hover:bg-[#24242F] border border-[#2E2E3A] text-xs font-semibold text-zinc-200">
              <Upload className="w-3.5 h-3.5 text-[#F5C518]" />
              Upload Media File
              <input
                type="file"
                accept="image/*,video/*,application/pdf"
                onChange={handleUploadFile}
                className="hidden"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-[11px] font-semibold uppercase text-zinc-400 mb-1">
                Campaign Title
              </label>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Q1 Product Launch"
                className="w-full rounded-xl bg-[#17171D] border border-[#282833] px-3.5 py-2.5 text-sm text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase text-zinc-400 mb-1">
                Target Audience
              </label>
              <input
                value={targetAudience}
                onChange={(e) => setTargetAudience(e.target.value)}
                className="w-full rounded-xl bg-[#17171D] border border-[#282833] px-3.5 py-2.5 text-sm text-white"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold uppercase text-zinc-400 mb-1">
              Core Idea / Message
            </label>
            <textarea
              rows={3}
              value={coreIdea}
              onChange={(e) => setCoreIdea(e.target.value)}
              placeholder="Describe the core announcement or campaign angle..."
              className="w-full rounded-xl bg-[#17171D] border border-[#282833] px-3.5 py-2.5 text-sm text-white"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-[11px] font-semibold uppercase text-zinc-400 mb-1">
                Key Takeaways (1 per line)
              </label>
              <textarea
                rows={3}
                value={takeawaysText}
                onChange={(e) => setTakeawaysText(e.target.value)}
                placeholder="Takeaway 1&#10;Takeaway 2"
                className="w-full rounded-xl bg-[#17171D] border border-[#282833] px-3.5 py-2 text-xs text-zinc-200"
              />
            </div>
            <div className="space-y-3">
              <div>
                <label className="block text-[11px] font-semibold uppercase text-zinc-400 mb-1">
                  Call to Action
                </label>
                <input
                  value={callToAction}
                  onChange={(e) => setCallToAction(e.target.value)}
                  className="w-full rounded-xl bg-[#17171D] border border-[#282833] px-3.5 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase text-zinc-400 mb-1">
                  Landing URL (Auto-UTM)
                </label>
                <input
                  value={landingUrl}
                  onChange={(e) => setLandingUrl(e.target.value)}
                  className="w-full rounded-xl bg-[#17171D] border border-[#282833] px-3.5 py-2 text-xs text-zinc-200 font-mono"
                />
              </div>
            </div>
          </div>

          <div className="pt-2 border-t border-[#1E1E26]">
            <p className="text-[11px] font-bold uppercase text-zinc-400 mb-2">
              Content Bank Assets ({selectedAssetIds.length} attached)
            </p>
            {assets.length === 0 ? (
              <p className="text-xs text-zinc-500">
                No uploaded assets yet. Use “Upload Media File” above or upload in Content Bank.
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {assets.map((asset) => {
                  const picked = selectedAssetIds.includes(asset.id);
                  return (
                    <button
                      key={asset.id}
                      type="button"
                      onClick={() =>
                        setSelectedAssetIds((prev) =>
                          prev.includes(asset.id)
                            ? prev.filter((id) => id !== asset.id)
                            : [...prev, asset.id]
                        )
                      }
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border ${
                        picked
                          ? 'bg-[#EE4216]/15 border-[#EE4216] text-white'
                          : 'bg-[#17171D] border-[#262630] text-zinc-300'
                      }`}
                    >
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
        </div>

        {/* Step 2: Target Accounts */}
        <div className="xl:col-span-5 rounded-[24px] bg-[#111115] border border-[#22222B] p-6 flex flex-col justify-between">
          <div className="space-y-3">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <span className="w-6 h-6 rounded-full bg-[#F5C518] text-[#09090B] text-xs font-extrabold inline-flex items-center justify-center">
                2
              </span>
              Select Workspace Destinations ({selectedAccountIds.length})
            </h3>

            {accounts.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[#2C2C38] p-5 text-center space-y-2">
                <p className="text-xs text-zinc-400">
                  No destinations configured in {workspace.name} yet.
                </p>
                <button
                  type="button"
                  onClick={() => onNavigate('channels')}
                  className="px-3.5 py-2 rounded-xl bg-[#EE4216] text-white text-xs font-bold"
                >
                  Open Channels to Connect or Add Manual Destination
                </button>
              </div>
            ) : (
              <div className="space-y-2 max-h-[340px] overflow-y-auto pr-1">
                {accounts.map((acc) => {
                  const selected = selectedAccountIds.includes(acc.id);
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
                      className={`w-full text-left rounded-2xl p-3 border flex items-center justify-between gap-2 ${
                        selected
                          ? 'bg-[#191922] border-[#EE4216]'
                          : 'bg-[#15151B] border-[#24242E]'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <PlatformBadge platformId={acc.platformId} size="sm" />
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-white truncate">{acc.displayName}</p>
                          <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                            <ConnectionStatePill state={acc.connectionState} />
                            <EligibilityPill
                              eligible={acc.eligibility.eligibleForAutoPublish}
                              label={acc.eligibility.statusLabel}
                            />
                          </div>
                        </div>
                      </div>
                      <span
                        className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
                          selected
                            ? 'bg-[#EE4216] border-[#EE4216] text-white'
                            : 'border-zinc-600 text-transparent'
                        }`}
                      >
                        <Check className="w-3.5 h-3.5" />
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={handleGenerateDrafts}
            className="mt-4 w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-xl bg-white hover:bg-zinc-200 text-[#09090B] text-xs font-extrabold"
          >
            <Sparkles className="w-3.5 h-3.5" />
            Generate Channel-Adapted Drafts
          </button>
        </div>
      </div>

      {/* Step 3: Edit & Persist to PostgreSQL */}
      {draftVariants.length > 0 && activeVariant && (
        <div className="rounded-[24px] bg-[#111115] border border-[#22222B] p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#1E1E26]">
            <h3 className="text-base font-extrabold text-white flex items-center gap-2">
              <Layers className="w-4 h-4 text-[#4ADE80]" />
              Review Adapted Drafts ({draftVariants.length})
            </h3>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => handlePersistCampaign(false)}
                className="px-3.5 py-2 rounded-xl bg-[#1A1A22] hover:bg-[#252532] border border-[#2D2D3B] text-xs font-bold text-zinc-200"
              >
                {saving ? 'Saving…' : 'Save Drafts'}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => handlePersistCampaign(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#3BD070] text-[#09090B] text-xs font-extrabold"
              >
                <ShieldCheck className="w-4 h-4" />
                Save & Submit for ENCIF Approval
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            {draftVariants.map((v) => {
              const acc = accounts.find((a) => a.id === v.accountId);
              const isSelected = v.id === activeVariant.id;
              return (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => setActiveVariantId(v.id)}
                  className={`flex items-center gap-2 px-3 py-2 rounded-xl border shrink-0 text-xs font-bold ${
                    isSelected
                      ? 'bg-[#1D1D26] border-[#EE4216] text-white'
                      : 'bg-[#16161C] border-[#252530] text-zinc-300'
                  }`}
                >
                  <PlatformBadge platformId={v.platformId} size="xs" />
                  {acc?.displayName}
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-7 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-zinc-400 mb-1">
                    Headline / Title
                  </label>
                  <input
                    value={activeVariant.headline ?? ''}
                    onChange={(e) =>
                      updateVariant(activeVariant.id, (v) => ({
                        ...v,
                        headline: e.target.value,
                      }))
                    }
                    className="w-full rounded-xl bg-[#17171D] border border-[#282834] px-3 py-2 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-zinc-400 mb-1 flex items-center gap-1">
                    <CalendarClock className="w-3.5 h-3.5 text-[#F5C518]" /> Schedule Time
                  </label>
                  <input
                    type="datetime-local"
                    value={activeVariant.scheduledFor.slice(0, 16)}
                    onChange={(e) =>
                      updateVariant(activeVariant.id, (v) => ({
                        ...v,
                        scheduledFor: e.target.value,
                      }))
                    }
                    className="w-full rounded-xl bg-[#17171D] border border-[#282834] px-3 py-2 text-xs text-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[10px] font-bold uppercase text-zinc-400 mb-1">
                  Adapted Caption
                </label>
                <textarea
                  rows={6}
                  value={activeVariant.caption}
                  onChange={(e) =>
                    updateVariant(activeVariant.id, (v) => ({ ...v, caption: e.target.value }))
                  }
                  className="w-full rounded-xl bg-[#17171D] border border-[#282834] px-3.5 py-2.5 text-sm text-zinc-100"
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold uppercase text-zinc-400 mb-1">
                  Hashtags
                </label>
                <input
                  value={activeVariant.hashtags.join(' ')}
                  onChange={(e) =>
                    updateVariant(activeVariant.id, (v) => ({
                      ...v,
                      hashtags: e.target.value.split(/\s+/).filter(Boolean),
                    }))
                  }
                  className="w-full rounded-xl bg-[#17171D] border border-[#282834] px-3 py-2 text-xs text-sky-300 font-mono"
                />
              </div>
            </div>

            <div className="lg:col-span-5 rounded-2xl bg-[#15151B] border border-[#252530] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-white">Production & Format Checks</span>
                {activeVariant.productionFlags.some(
                  (f) => f.severity === 'blocker' && !f.resolved
                ) ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#EE4216]">
                    <AlertTriangle className="w-3.5 h-3.5" /> Flagged
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#4ADE80]">
                    <CheckCircle2 className="w-3.5 h-3.5" /> Ready
                  </span>
                )}
              </div>
              {activeVariant.productionFlags.length === 0 ? (
                <p className="text-xs text-zinc-400">
                  No production flags for this channel draft.
                </p>
              ) : (
                activeVariant.productionFlags.map((flag) => (
                  <div
                    key={flag.id}
                    className="rounded-xl bg-[#EE4216]/12 border border-[#EE4216]/35 p-3 text-xs space-y-1"
                  >
                    <p className="font-bold text-white">{flag.label}</p>
                    <p className="text-[11px] text-zinc-300">{flag.detail}</p>
                  </div>
                ))
              )}

              <button
                type="button"
                disabled={saving}
                onClick={() => handlePersistCampaign(true)}
                className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[#EE4216] hover:bg-[#FF5226] text-white text-xs font-extrabold"
              >
                <Send className="w-3.5 h-3.5" /> Save Campaign to Database
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
