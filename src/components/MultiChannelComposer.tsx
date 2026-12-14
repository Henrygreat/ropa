import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  Check,
  CheckCircle2,
  ExternalLink,
  Film,
  Image as ImageIcon,
  Layers,
  Music,
  Plus,
  Send,
  ShieldCheck,
  Sparkles,
  Upload,
  Wand2,
} from 'lucide-react';
import { adapterRegistry } from '../adapters/registry';
import { DEMO_BRIEF_PRESETS, RupaAppState } from '../data/demoSeed';
import {
  AspectRatio,
  CampaignBrief,
  ChannelVariant,
  ConnectedAccount,
  ContentAsset,
  MediaType,
} from '../types/rupa';
import { PlatformBadge, PublishingModePill, VariantStatusPill } from './PlatformGlyph';

interface MultiChannelComposerProps {
  state: RupaAppState;
  onAddUploadedAsset: (asset: ContentAsset) => void;
  onSaveCampaignAndVariants: (
    brief: CampaignBrief,
    variants: ChannelVariant[],
    submitForEncif: boolean
  ) => void;
}

export const MultiChannelComposer: React.FC<MultiChannelComposerProps> = ({
  state,
  onAddUploadedAsset,
  onSaveCampaignAndVariants,
}) => {
  const workspace = state.workspaces.find((w) => w.id === state.activeWorkspaceId)!;
  const wsAccounts = useMemo(
    () => state.accounts.filter((a) => a.workspaceId === workspace.id),
    [state.accounts, workspace.id]
  );
  const wsAssets = useMemo(
    () => state.assets.filter((a) => a.workspaceId === workspace.id),
    [state.assets, workspace.id]
  );

  // Brief inputs
  const [title, setTitle] = useState(DEMO_BRIEF_PRESETS[0].title);
  const [objective, setObjective] = useState(DEMO_BRIEF_PRESETS[0].objective);
  const [coreIdea, setCoreIdea] = useState(DEMO_BRIEF_PRESETS[0].coreIdea);
  const [targetAudience, setTargetAudience] = useState(DEMO_BRIEF_PRESETS[0].targetAudience);
  const [takeawaysText, setTakeawaysText] = useState(
    DEMO_BRIEF_PRESETS[0].keyTakeaways.join('\n')
  );
  const [callToAction, setCallToAction] = useState(DEMO_BRIEF_PRESETS[0].callToAction);
  const [landingUrl, setLandingUrl] = useState(DEMO_BRIEF_PRESETS[0].landingUrl);
  const [selectedAssetIds, setSelectedAssetIds] = useState<string[]>(
    wsAssets[0] ? [wsAssets[0].id] : []
  );

  // Default selected accounts: the 5 core milestone demo networks (LI, IG, FB, TT, YT)
  const defaultDemoAccountIds = useMemo(() => {
    const coreSet = new Set(['linkedin', 'instagram', 'facebook', 'tiktok', 'youtube']);
    const picked: string[] = [];
    const seenPlatform = new Set<string>();
    for (const acc of wsAccounts) {
      if (coreSet.has(acc.platformId) && !seenPlatform.has(acc.platformId)) {
        picked.push(acc.id);
        seenPlatform.add(acc.platformId);
      }
    }
    return picked.length ? picked : wsAccounts.slice(0, 5).map((a) => a.id);
  }, [wsAccounts]);

  const [selectedAccountIds, setSelectedAccountIds] = useState<string[]>(defaultDemoAccountIds);
  const [draftVariants, setDraftVariants] = useState<ChannelVariant[]>([]);
  const [activeVariantId, setActiveVariantId] = useState<string | null>(null);
  const [feedbackBanner, setFeedbackBanner] = useState<string | null>(null);

  const loadPreset = (presetIndex: number) => {
    const preset = DEMO_BRIEF_PRESETS[presetIndex];
    if (!preset) return;
    setTitle(preset.title);
    setObjective(preset.objective);
    setCoreIdea(preset.coreIdea);
    setTargetAudience(preset.targetAudience);
    setTakeawaysText(preset.keyTakeaways.join('\n'));
    setCallToAction(preset.callToAction);
    setLandingUrl(preset.landingUrl);
    const validPresetAssets = preset.primaryAssetIds.filter((id) =>
      wsAssets.some((a) => a.id === id)
    );
    if (validPresetAssets.length) setSelectedAssetIds(validPresetAssets);
  };

  const toggleAccount = (accountId: string) => {
    setSelectedAccountIds((prev) =>
      prev.includes(accountId) ? prev.filter((id) => id !== accountId) : [...prev, accountId]
    );
  };

  const toggleBriefAsset = (assetId: string) => {
    setSelectedAssetIds((prev) =>
      prev.includes(assetId) ? prev.filter((id) => id !== assetId) : [...prev, assetId]
    );
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const isVideo = file.type.startsWith('video/');
    const mediaType: MediaType = isVideo ? 'video' : 'image';
    const aspectRatio: AspectRatio = isVideo ? '9:16' : '4:5';

    const reader = new FileReader();
    reader.onload = () => {
      const newAsset: ContentAsset = {
        id: `asset-up-${Date.now()}`,
        workspaceId: workspace.id,
        title: file.name.replace(/\.[^.]+$/, ''),
        type: mediaType,
        aspectRatio,
        durationSec: isVideo ? 30 : undefined,
        hasLicensedAudio: isVideo ? false : undefined,
        resolution: isVideo ? '1080 × 1920' : '2000 × 2500',
        approvedByEncif: false,
        tags: ['Direct Upload', mediaType.toUpperCase()],
        previewGradient: 'linear-gradient(135deg, #27272A 0%, #EE4216 100%)',
        previewAccent: '#F5C518',
        previewLabel: `UPLOADED ${mediaType.toUpperCase()}`,
        dataUrl: typeof reader.result === 'string' ? reader.result : undefined,
        fileName: file.name,
        fileSizeLabel: `${(file.size / (1024 * 1024)).toFixed(1)} MB`,
        notes: 'Uploaded directly inside Multi-Channel Composer (pending Content Bank approval).',
      };
      onAddUploadedAsset(newAsset);
      setSelectedAssetIds((prev) => [...prev, newAsset.id]);
      setFeedbackBanner(`Uploaded "${file.name}" and attached to campaign brief.`);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleGenerateAdaptedDrafts = () => {
    if (selectedAccountIds.length === 0) {
      setFeedbackBanner('Select at least one target account to generate adapted channel drafts.');
      return;
    }

    const campaignId = `camp-${Date.now()}`;
    const brief: CampaignBrief = {
      id: campaignId,
      workspaceId: workspace.id,
      title: title.trim() || 'Untitled Campaign',
      objective: objective.trim() || 'Brand awareness & enquiries',
      coreIdea: coreIdea.trim(),
      targetAudience: targetAudience.trim() || 'Target audience',
      keyTakeaways: takeawaysText
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean),
      callToAction: callToAction.trim() || 'Learn more',
      landingUrl: landingUrl.trim() || workspace.website,
      utmCampaign: (title || 'campaign')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .slice(0, 32),
      primaryAssetIds: selectedAssetIds,
      createdAt: new Date().toISOString(),
      createdBy: workspace.encifApprovalLead,
    };

    const attachedAssets = wsAssets.filter((a) => selectedAssetIds.includes(a.id));

    const generated: ChannelVariant[] = selectedAccountIds
      .map((accId, idx) => {
        const account = wsAccounts.find((a) => a.id === accId);
        if (!account) return null;
        const adapter = adapterRegistry.get(account.platformId);
        const availableFormats = adapter.getAvailableFormats(account);
        const defaultFormat = availableFormats[0] ?? adapter.defaultFormats[0];

        // Stagger scheduled times smartly across the upcoming 48h window
        const baseTime = new Date('2026-12-16T09:30:00');
        baseTime.setHours(baseTime.getHours() + idx * 3);
        const scheduledIso = baseTime.toISOString().slice(0, 16);

        const base = adapter.generateDraft(
          brief,
          account,
          defaultFormat.id,
          attachedAssets,
          scheduledIso
        );

        return {
          ...base,
          id: `var-gen-${Date.now()}-${idx}`,
        };
      })
      .filter((v): v is ChannelVariant => v !== null);

    setDraftVariants(generated);
    setActiveVariantId(generated[0]?.id ?? null);
    setFeedbackBanner(
      `Adapted 1 brief into ${generated.length} distinct channel-native draft(s) with per-platform validation & production checks.`
    );
  };

  const activeVariant = draftVariants.find((v) => v.id === activeVariantId) ?? draftVariants[0] ?? null;
  const activeAccount: ConnectedAccount | undefined = activeVariant
    ? wsAccounts.find((a) => a.id === activeVariant.accountId)
    : undefined;
  const activeAdapter = activeVariant ? adapterRegistry.get(activeVariant.platformId) : null;

  const updateVariant = (variantId: string, updater: (v: ChannelVariant) => ChannelVariant) => {
    setDraftVariants((prev) =>
      prev.map((v) => {
        if (v.id !== variantId) return v;
        const updated = updater(v);
        const acc = wsAccounts.find((a) => a.id === updated.accountId);
        if (!acc) return updated;
        const adapter = adapterRegistry.get(updated.platformId);
        const assets = wsAssets.filter((a) => updated.assetIds.includes(a.id));
        const val = adapter.validateVariant(updated, acc, assets);
        return {
          ...updated,
          productionFlags: val.productionFlags,
          status: val.isValidForScheduling ? 'draft' : 'needs_production',
        };
      })
    );
  };

  const handleCommitVariants = (submitForEncif: boolean, onlyVariantId?: string) => {
    const toSave = onlyVariantId
      ? draftVariants.filter((v) => v.id === onlyVariantId)
      : draftVariants;
    if (toSave.length === 0) return;

    const brief: CampaignBrief = {
      id: toSave[0].campaignId,
      workspaceId: workspace.id,
      title: title.trim() || 'Untitled Campaign',
      objective: objective.trim(),
      coreIdea: coreIdea.trim(),
      targetAudience: targetAudience.trim(),
      keyTakeaways: takeawaysText
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean),
      callToAction: callToAction.trim(),
      landingUrl: landingUrl.trim(),
      utmCampaign: (title || 'campaign').toLowerCase().replace(/[^a-z0-9]+/g, '_'),
      primaryAssetIds: selectedAssetIds,
      createdAt: new Date().toISOString(),
      createdBy: workspace.encifApprovalLead,
    };

    const processed = toSave.map((v) => {
      const acc = wsAccounts.find((a) => a.id === v.accountId)!;
      const adapter = adapterRegistry.get(v.platformId);
      const assets = wsAssets.filter((a) => v.assetIds.includes(a.id));
      const val = adapter.validateVariant(v, acc, assets);
      return {
        ...v,
        productionFlags: val.productionFlags,
        status: !val.isValidForScheduling
          ? ('needs_production' as const)
          : submitForEncif
          ? ('pending_encif_approval' as const)
          : ('draft' as const),
      };
    });

    onSaveCampaignAndVariants(brief, processed, submitForEncif);
    setFeedbackBanner(
      submitForEncif
        ? `Sent ${processed.length} channel version(s) to the Calendar & ENCIF Final Approval gate! Variants with production flags remain held until assets are cleared.`
        : `Saved ${processed.length} draft(s) to the Campaign Calendar.`
    );
  };

  const activeValidation = useMemo(() => {
    if (!activeVariant || !activeAccount || !activeAdapter) return null;
    const assets = wsAssets.filter((a) => activeVariant.assetIds.includes(a.id));
    return activeAdapter.validateVariant(activeVariant, activeAccount, assets);
  }, [activeVariant, activeAccount, activeAdapter, wsAssets]);

  const primaryAccounts = wsAccounts.filter(
    (a) => adapterRegistry.get(a.platformId).category === 'primary_demo'
  );
  const catalogAccounts = wsAccounts.filter(
    (a) => adapterRegistry.get(a.platformId).category !== 'primary_demo'
  );

  return (
    <div className="space-y-5">
      {/* Header Action Strip */}
      <div className="rounded-[22px] bg-[#111115] border border-[#22222B] p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-0.5 rounded-full bg-[#EE4216]/20 border border-[#EE4216]/40 text-[#FF7652] text-[11px] font-bold">
              CREATE ONCE · ADAPT BY CHANNEL
            </span>
            <span className="text-xs text-zinc-400">Workspace: {workspace.name}</span>
          </div>
          <h2 className="mt-1.5 text-xl font-extrabold text-white">
            Multi-Channel Campaign Composer
          </h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            Turn one campaign brief + media upload into tailored LinkedIn, Instagram, Facebook, TikTok, YouTube & catalog handoff drafts.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => loadPreset(0)}
            className="px-3 py-2 rounded-xl bg-[#1A1A22] hover:bg-[#23232E] border border-[#2C2C38] text-xs font-semibold text-zinc-200"
          >
            Demo Preset: Serum Launch
          </button>
          <button
            type="button"
            onClick={() => loadPreset(1)}
            className="px-3 py-2 rounded-xl bg-[#1A1A22] hover:bg-[#23232E] border border-[#2C2C38] text-xs font-semibold text-zinc-200"
          >
            Demo Preset: Refill Workshop
          </button>
          <button
            type="button"
            onClick={handleGenerateAdaptedDrafts}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#EE4216] hover:bg-[#FF5226] text-white text-xs font-extrabold shadow-lg shadow-[#EE4216]/25 transition-all"
          >
            <Wand2 className="w-4 h-4" />
            Generate {selectedAccountIds.length} Channel Drafts
          </button>
        </div>
      </div>

      {feedbackBanner && (
        <div className="rounded-2xl bg-[#4ADE80]/10 border border-[#4ADE80]/30 px-4 py-3 flex items-center justify-between gap-3 text-xs text-[#86EFAC]">
          <span className="inline-flex items-center gap-2 font-semibold">
            <Sparkles className="w-4 h-4 text-[#4ADE80] shrink-0" />
            {feedbackBanner}
          </span>
          <button
            type="button"
            onClick={() => setFeedbackBanner(null)}
            className="text-zinc-400 hover:text-white font-bold"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Step 1 & Step 2 Grid: Brief + Media | Target Accounts */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Step 1: Campaign Idea & Media */}
        <div className="xl:col-span-7 rounded-[24px] bg-[#111115] border border-[#22222B] p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <span className="w-6 h-6 rounded-full bg-[#EE4216] text-white text-xs font-extrabold inline-flex items-center justify-center">
                1
              </span>
              Master Campaign Brief & Media
            </h3>
            <label className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#1A1A22] hover:bg-[#24242F] border border-[#2E2E3A] text-xs font-semibold text-zinc-200">
              <Upload className="w-3.5 h-3.5 text-[#F5C518]" />
              Upload Local Media
              <input
                type="file"
                accept="image/*,video/*"
                onChange={handleFileUpload}
                className="hidden"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-zinc-400 mb-1">
                Campaign Title
              </label>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full rounded-xl bg-[#17171D] border border-[#282833] px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#EE4216]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-zinc-400 mb-1">
                Target Audience
              </label>
              <input
                value={targetAudience}
                onChange={(e) => setTargetAudience(e.target.value)}
                className="w-full rounded-xl bg-[#17171D] border border-[#282833] px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#EE4216]"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-zinc-400 mb-1">
              Core Idea / Announcement
            </label>
            <textarea
              rows={3}
              value={coreIdea}
              onChange={(e) => setCoreIdea(e.target.value)}
              className="w-full rounded-xl bg-[#17171D] border border-[#282833] px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#EE4216]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-zinc-400 mb-1">
                Key Takeaways (1 per line)
              </label>
              <textarea
                rows={3}
                value={takeawaysText}
                onChange={(e) => setTakeawaysText(e.target.value)}
                className="w-full rounded-xl bg-[#17171D] border border-[#282833] px-3.5 py-2 text-xs text-zinc-200 focus:outline-none focus:border-[#EE4216]"
              />
            </div>
            <div className="space-y-3">
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-zinc-400 mb-1">
                  Call to Action
                </label>
                <input
                  value={callToAction}
                  onChange={(e) => setCallToAction(e.target.value)}
                  className="w-full rounded-xl bg-[#17171D] border border-[#282833] px-3.5 py-2 text-xs text-white focus:outline-none focus:border-[#EE4216]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-zinc-400 mb-1">
                  Tracked Destination URL (Auto-UTM)
                </label>
                <input
                  value={landingUrl}
                  onChange={(e) => setLandingUrl(e.target.value)}
                  className="w-full rounded-xl bg-[#17171D] border border-[#282833] px-3.5 py-2 text-xs text-zinc-200 font-mono focus:outline-none focus:border-[#EE4216]"
                />
              </div>
            </div>
          </div>

          {/* Approved Content Bank Quick Picker */}
          <div className="pt-2 border-t border-[#1E1E26]">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                Attach Media from Approved Content Bank ({selectedAssetIds.length} selected)
              </span>
              <span className="text-[11px] text-zinc-500">
                Video channels auto-flag if only static images are attached
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
              {wsAssets.map((asset) => {
                const picked = selectedAssetIds.includes(asset.id);
                return (
                  <button
                    key={asset.id}
                    type="button"
                    onClick={() => toggleBriefAsset(asset.id)}
                    className={`text-left rounded-xl p-2.5 border transition-all flex items-center gap-2.5 ${
                      picked
                        ? 'bg-[#EE4216]/15 border-[#EE4216] ring-1 ring-[#EE4216]/40'
                        : 'bg-[#17171D] border-[#262630] hover:border-zinc-600'
                    }`}
                  >
                    <div
                      className="w-10 h-10 rounded-lg shrink-0 flex items-center justify-center border border-white/15 overflow-hidden"
                      style={{ background: asset.previewGradient }}
                    >
                      {asset.dataUrl && asset.type === 'image' ? (
                        <img
                          src={asset.dataUrl}
                          alt={asset.title}
                          className="w-full h-full object-cover"
                        />
                      ) : asset.type === 'video' ? (
                        <Film className="w-4 h-4 text-white" />
                      ) : (
                        <ImageIcon className="w-4 h-4 text-white" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold text-white truncate">{asset.title}</p>
                      <div className="flex items-center gap-1.5 mt-0.5 text-[10px] text-zinc-400">
                        <span>{asset.aspectRatio}</span>
                        <span>·</span>
                        <span>{asset.type}</span>
                        {asset.approvedByEncif && (
                          <span className="text-[#4ADE80] font-bold">✓ ENCIF</span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Step 2: Account & Channel Selector */}
        <div className="xl:col-span-5 rounded-[24px] bg-[#111115] border border-[#22222B] p-6 flex flex-col justify-between">
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <span className="w-6 h-6 rounded-full bg-[#F5C518] text-[#09090B] text-xs font-extrabold inline-flex items-center justify-center">
                  2
                </span>
                Select Target Accounts ({selectedAccountIds.length})
              </h3>
              <button
                type="button"
                onClick={() => setSelectedAccountIds(defaultDemoAccountIds)}
                className="text-[11px] font-bold text-[#F5C518] hover:underline"
              >
                Reset to 5 Core Demo
              </button>
            </div>

            {/* Core 5 Demo Channels */}
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 mb-2">
                Milestone Core Channels (Multi-Account Enabled)
              </p>
              <div className="space-y-2 max-h-[235px] overflow-y-auto pr-1">
                {primaryAccounts.map((acc) => {
                  const selected = selectedAccountIds.includes(acc.id);
                  const adapter = adapterRegistry.get(acc.platformId);
                  return (
                    <button
                      key={acc.id}
                      type="button"
                      onClick={() => toggleAccount(acc.id)}
                      className={`w-full text-left rounded-2xl p-3 border transition-all flex items-center justify-between gap-3 ${
                        selected
                          ? 'bg-[#191922] border-[#EE4216]'
                          : 'bg-[#15151B] border-[#24242E] hover:border-zinc-600'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <PlatformBadge platformId={acc.platformId} size="sm" />
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-white truncate">
                            {acc.displayName}
                          </p>
                          <p className="text-[11px] text-zinc-400 truncate">
                            {adapter.name} · {acc.accountType}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <PublishingModePill mode={acc.publishingMode} compact />
                        <span
                          className={`w-5 h-5 rounded-md border flex items-center justify-center ${
                            selected
                              ? 'bg-[#EE4216] border-[#EE4216] text-white'
                              : 'border-zinc-600 text-transparent'
                          }`}
                        >
                          <Check className="w-3.5 h-3.5" />
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Remaining Catalog & Optional GBP */}
            {catalogAccounts.length > 0 && (
              <div className="pt-3 border-t border-[#1E1E26]">
                <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 mb-2">
                  Catalog & Optional Business Channels (Manual Handoff / Connect)
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-[165px] overflow-y-auto pr-1">
                  {catalogAccounts.map((acc) => {
                    const selected = selectedAccountIds.includes(acc.id);
                    const adapter = adapterRegistry.get(acc.platformId);
                    return (
                      <button
                        key={acc.id}
                        type="button"
                        onClick={() => toggleAccount(acc.id)}
                        className={`text-left rounded-xl p-2.5 border transition-all flex items-center justify-between gap-2 ${
                          selected
                            ? 'bg-[#1B1B24] border-[#F5C518]'
                            : 'bg-[#15151B] border-[#23232D] hover:border-zinc-600'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <PlatformBadge platformId={acc.platformId} size="xs" />
                          <div className="min-w-0">
                            <p className="text-[11px] font-bold text-white truncate">
                              {adapter.name}
                            </p>
                            <p className="text-[10px] text-zinc-400 truncate">
                              {acc.publishingMode === 'connection_required'
                                ? 'Connect / Manual'
                                : 'Manual Handoff'}
                            </p>
                          </div>
                        </div>
                        <span
                          className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                            selected
                              ? 'bg-[#F5C518] border-[#F5C518] text-[#09090B]'
                              : 'border-zinc-600 text-transparent'
                          }`}
                        >
                          <Check className="w-3 h-3" />
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="mt-4 pt-4 border-t border-[#1E1E26] flex items-center justify-between gap-3">
            <span className="text-[11px] text-zinc-400">
              Only formats permitted by each account’s scopes are enabled.
            </span>
            <button
              type="button"
              onClick={handleGenerateAdaptedDrafts}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white hover:bg-zinc-200 text-[#09090B] text-xs font-extrabold shrink-0"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Adapt Now
            </button>
          </div>
        </div>
      </div>

      {/* Step 3: Generated Per-Channel Editable Drafts, Live Preview & Production Validation */}
      {draftVariants.length > 0 && activeVariant && activeAccount && activeAdapter && activeValidation && (
        <div className="rounded-[24px] bg-[#111115] border border-[#22222B] p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[#1E1E26]">
            <div>
              <h3 className="text-base font-extrabold text-white flex items-center gap-2">
                <span className="w-6 h-6 rounded-full bg-[#4ADE80] text-[#09090B] text-xs font-extrabold inline-flex items-center justify-center">
                  3
                </span>
                Adapted Channel Drafts ({draftVariants.length}) — Edit, Validate & Schedule
              </h3>
              <p className="text-xs text-zinc-400 mt-0.5">
                Each channel owns its own copy, format, media, production flags, and publishing timestamp.
              </p>
            </div>

            <div className="flex items-center gap-2.5 flex-wrap">
              <button
                type="button"
                onClick={() => handleCommitVariants(false)}
                className="px-3.5 py-2 rounded-xl bg-[#1A1A22] hover:bg-[#242430] border border-[#2C2C38] text-xs font-bold text-zinc-200"
              >
                Save All as Drafts
              </button>
              <button
                type="button"
                onClick={() => handleCommitVariants(true)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#3BD070] text-[#09090B] text-xs font-extrabold"
              >
                <ShieldCheck className="w-4 h-4" />
                Submit All to ENCIF Final Approval
              </button>
            </div>
          </div>

          {/* Channel Variant Tabs */}
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            {draftVariants.map((variant) => {
              const acc = wsAccounts.find((a) => a.id === variant.accountId);
              const adp = adapterRegistry.get(variant.platformId);
              const isSelected = variant.id === activeVariant.id;
              const hasBlocker = variant.productionFlags.some(
                (f) => f.severity === 'blocker' && !f.resolved
              );
              return (
                <button
                  key={variant.id}
                  type="button"
                  onClick={() => setActiveVariantId(variant.id)}
                  className={`flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl border transition-all shrink-0 ${
                    isSelected
                      ? 'bg-[#1D1D26] border-[#EE4216] shadow-md'
                      : 'bg-[#16161C] border-[#252530] hover:border-zinc-600'
                  }`}
                >
                  <PlatformBadge platformId={variant.platformId} size="xs" />
                  <div className="text-left">
                    <p className="text-xs font-bold text-white leading-tight">{adp.name}</p>
                    <p className="text-[10px] text-zinc-400 truncate max-w-[115px]">
                      {acc?.displayName}
                    </p>
                  </div>
                  {hasBlocker ? (
                    <span
                      className="w-2 h-2 rounded-full bg-[#EE4216]"
                      title="Production asset required"
                    />
                  ) : (
                    <span className="w-2 h-2 rounded-full bg-[#4ADE80]" title="Validated" />
                  )}
                </button>
              );
            })}
          </div>

          {/* Active Variant Editor + Authentic Platform Preview */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
            {/* Left: Editor, Format Selector, Assets, Production Flags */}
            <div className="xl:col-span-7 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 bg-[#16161C] border border-[#24242E] rounded-2xl p-3.5">
                <div className="flex items-center gap-3">
                  <PlatformBadge platformId={activeVariant.platformId} size="md" />
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-white">
                        {activeAdapter.name} · {activeAccount.displayName}
                      </span>
                      <PublishingModePill mode={activeValidation.effectivePublishingMode} />
                    </div>
                    <a
                      href={activeAdapter.officialDocsUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-[#F5C518] mt-0.5"
                    >
                      {activeAdapter.apiProviderLabel} · Official Docs
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                </div>
                <VariantStatusPill status={activeVariant.status} />
              </div>

              {/* Format & Schedule Row */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-zinc-400 mb-1">
                    Permitted Format ({activeAccount.accountType})
                  </label>
                  <select
                    value={activeVariant.formatId}
                    onChange={(e) =>
                      updateVariant(activeVariant.id, (v) => ({ ...v, formatId: e.target.value }))
                    }
                    className="w-full rounded-xl bg-[#17171D] border border-[#282833] px-3 py-2.5 text-xs font-semibold text-white focus:outline-none focus:border-[#EE4216]"
                  >
                    {activeAdapter.getAvailableFormats(activeAccount).map((fmt) => (
                      <option key={fmt.id} value={fmt.id}>
                        {fmt.label} (max {fmt.maxCaptionChars} chars)
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-zinc-400 mb-1 flex items-center gap-1">
                    <CalendarClock className="w-3.5 h-3.5 text-[#F5C518]" />
                    Independent Publish Time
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
                    className="w-full rounded-xl bg-[#17171D] border border-[#282833] px-3 py-2 text-xs text-white focus:outline-none focus:border-[#EE4216]"
                  />
                </div>
              </div>

              {/* Headline / Title */}
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-zinc-400 mb-1">
                  Title / Hook Line
                </label>
                <input
                  value={activeVariant.headline ?? ''}
                  onChange={(e) =>
                    updateVariant(activeVariant.id, (v) => ({ ...v, headline: e.target.value }))
                  }
                  className="w-full rounded-xl bg-[#17171D] border border-[#282833] px-3.5 py-2 text-sm text-white focus:outline-none focus:border-[#EE4216]"
                />
              </div>

              {/* Caption */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                    Channel-Adapted Caption
                  </label>
                  <span
                    className={`text-[11px] font-mono tabular-nums ${
                      activeValidation.charCount > activeValidation.maxChars
                        ? 'text-rose-400 font-bold'
                        : 'text-zinc-400'
                    }`}
                  >
                    {activeValidation.charCount} / {activeValidation.maxChars} chars
                  </span>
                </div>
                <textarea
                  rows={6}
                  value={activeVariant.caption}
                  onChange={(e) =>
                    updateVariant(activeVariant.id, (v) => ({ ...v, caption: e.target.value }))
                  }
                  className="w-full rounded-xl bg-[#17171D] border border-[#282833] px-3.5 py-2.5 text-sm text-zinc-100 leading-relaxed focus:outline-none focus:border-[#EE4216]"
                />
              </div>

              {/* Hashtags */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                    Hashtags (space-separated)
                  </label>
                  <span className="text-[11px] text-zinc-500">
                    {activeValidation.hashtagCount}/{activeValidation.maxHashtags} recommended
                  </span>
                </div>
                <input
                  value={activeVariant.hashtags.join(' ')}
                  onChange={(e) =>
                    updateVariant(activeVariant.id, (v) => ({
                      ...v,
                      hashtags: e.target.value
                        .split(/\s+/)
                        .map((t) => t.trim())
                        .filter(Boolean),
                    }))
                  }
                  className="w-full rounded-xl bg-[#17171D] border border-[#282833] px-3.5 py-2 text-xs text-sky-300 font-mono focus:outline-none focus:border-[#EE4216]"
                />
              </div>

              {/* Per-Variant Asset Override (lets ENCIF fix TikTok/YT vertical video flags in 1 click!) */}
              <div className="rounded-2xl bg-[#16161C] border border-[#24242E] p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-white flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-[#F5C518]" />
                    Version Media Assets (Swap per channel)
                  </span>
                  <span className="text-[11px] text-zinc-400">
                    Click to attach/detach from Content Bank
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {wsAssets.map((asset) => {
                    const attached = activeVariant.assetIds.includes(asset.id);
                    return (
                      <button
                        key={asset.id}
                        type="button"
                        onClick={() =>
                          updateVariant(activeVariant.id, (v) => ({
                            ...v,
                            assetIds: attached
                              ? v.assetIds.filter((id) => id !== asset.id)
                              : [...v.assetIds, asset.id],
                          }))
                        }
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-semibold border transition-all ${
                          attached
                            ? 'bg-[#4ADE80]/15 border-[#4ADE80]/45 text-[#86EFAC]'
                            : 'bg-[#111115] border-[#262632] text-zinc-400 hover:text-white'
                        }`}
                      >
                        {asset.type === 'video' ? (
                          <Film className="w-3 h-3" />
                        ) : (
                          <ImageIcon className="w-3 h-3" />
                        )}
                        {asset.title.slice(0, 28)} ({asset.aspectRatio})
                        {asset.hasLicensedAudio && (
                          <Music className="w-3 h-3 text-[#4ADE80]" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Production Flags & Format Validation Box */}
              <div className="rounded-2xl bg-[#15151B] border border-[#252530] p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-white">
                    Format Validation & Production Flags
                  </span>
                  {activeValidation.isValidForScheduling ? (
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#4ADE80]">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Ready for ENCIF Approval
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#EE4216]">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      Flagged for Production
                    </span>
                  )}
                </div>

                {activeValidation.productionFlags.length === 0 ? (
                  <p className="text-xs text-zinc-400">
                    All media, aspect-ratio, audio, and character constraints passed for{' '}
                    {activeAdapter.name}.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {activeValidation.productionFlags.map((flag) => (
                      <div
                        key={flag.id}
                        className={`rounded-xl p-3 border flex items-start justify-between gap-3 ${
                          flag.resolved
                            ? 'bg-[#4ADE80]/10 border-[#4ADE80]/25'
                            : flag.severity === 'blocker'
                            ? 'bg-[#EE4216]/12 border-[#EE4216]/40'
                            : 'bg-[#F5C518]/10 border-[#F5C518]/30'
                        }`}
                      >
                        <div>
                          <p className="text-xs font-bold text-white">
                            {flag.resolved ? '✓ Resolved: ' : '⚠ '}
                            {flag.label}
                          </p>
                          <p className="text-[11px] text-zinc-300 mt-0.5">{flag.detail}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            updateVariant(activeVariant.id, (v) => ({
                              ...v,
                              productionFlags: v.productionFlags.map((pf) =>
                                pf.code === flag.code
                                  ? { ...pf, resolved: !pf.resolved }
                                  : pf
                              ),
                            }))
                          }
                          className="px-2.5 py-1 rounded-lg bg-[#1A1A22] border border-white/15 text-[11px] font-bold text-white shrink-0 hover:bg-[#262634]"
                        >
                          {flag.resolved ? 'Re-Flag' : 'Mark Ready'}
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {activeValidation.warnings.map((w, i) => (
                  <p key={i} className="text-[11px] text-[#F5C518]">
                    Note: {w}
                  </p>
                ))}
              </div>
            </div>

            {/* Right: Live Channel-Native Visual Preview */}
            <div className="xl:col-span-5 flex flex-col justify-between">
              <div className="rounded-[22px] bg-[#0B0B0F] border border-[#24242F] p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                    Live {activeAdapter.name} Preview
                  </span>
                  <span className="text-[11px] text-zinc-500 font-mono">
                    {activeVariant.scheduledFor.replace('T', ' · ')}
                  </span>
                </div>

                {/* Mock Channel Frame */}
                <div
                  className={`rounded-2xl border border-[#282834] bg-[#14141A] overflow-hidden shadow-2xl ${
                    activeVariant.platformId === 'tiktok' ||
                    activeVariant.platformId === 'youtube' ||
                    activeVariant.platformId === 'snapchat'
                      ? 'max-w-[300px] mx-auto'
                      : ''
                  }`}
                >
                  {/* Account Header */}
                  <div className="px-4 py-3 flex items-center justify-between border-b border-[#22222C]">
                    <div className="flex items-center gap-2.5">
                      <PlatformBadge platformId={activeVariant.platformId} size="sm" />
                      <div>
                        <p className="text-xs font-bold text-white">
                          {activeAccount.displayName}
                        </p>
                        <p className="text-[10px] text-zinc-400">{activeAccount.handle}</p>
                      </div>
                    </div>
                    <span className="text-[10px] px-2 py-0.5 rounded bg-[#1E1E28] text-zinc-300">
                      {
                        activeAdapter
                          .getAvailableFormats(activeAccount)
                          .find((f) => f.id === activeVariant.formatId)?.label
                      }
                    </span>
                  </div>

                  {/* Media Canvas */}
                  {(() => {
                    const primaryAsset = wsAssets.find((a) =>
                      activeVariant.assetIds.includes(a.id)
                    );
                    const isVerticalFrame =
                      activeVariant.platformId === 'tiktok' ||
                      activeVariant.platformId === 'youtube' ||
                      activeVariant.platformId === 'snapchat';
                    return (
                      <div
                        className={`relative w-full flex flex-col items-center justify-center p-4 text-center ${
                          isVerticalFrame ? 'h-[260px]' : 'h-[175px]'
                        }`}
                        style={{
                          background:
                            primaryAsset?.previewGradient ??
                            'linear-gradient(135deg, #1E1E26 0%, #101014 100%)',
                        }}
                      >
                        {primaryAsset?.dataUrl && primaryAsset.type === 'image' ? (
                          <img
                            src={primaryAsset.dataUrl}
                            alt={primaryAsset.title}
                            className="absolute inset-0 w-full h-full object-cover"
                          />
                        ) : (
                          <>
                            <span className="px-2.5 py-1 rounded-full bg-black/50 backdrop-blur text-[10px] font-extrabold text-white border border-white/15">
                              {primaryAsset
                                ? primaryAsset.previewLabel
                                : 'TEXT-ONLY / NO ASSET ATTACHED'}
                            </span>
                            {primaryAsset && (
                              <p className="mt-2 text-xs font-bold text-white/95 max-w-[220px]">
                                {primaryAsset.title}
                              </p>
                            )}
                          </>
                        )}
                        {activeVariant.headline && isVerticalFrame && (
                          <div className="absolute bottom-3 left-3 right-3 rounded-xl bg-black/65 backdrop-blur px-3 py-2 text-left">
                            <p className="text-xs font-extrabold text-white line-clamp-2">
                              {activeVariant.headline}
                            </p>
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* Body Copy */}
                  <div className="p-4 space-y-2.5">
                    {activeVariant.headline &&
                      activeVariant.platformId !== 'tiktok' &&
                      activeVariant.platformId !== 'youtube' && (
                        <p className="text-sm font-extrabold text-white">
                          {activeVariant.headline}
                        </p>
                      )}
                    <p className="text-xs text-zinc-200 whitespace-pre-line leading-relaxed max-h-[160px] overflow-y-auto">
                      {activeVariant.caption}
                    </p>
                    {activeVariant.hashtags.length > 0 && (
                      <p className="text-xs text-sky-400 font-medium">
                        {activeVariant.hashtags.join(' ')}
                      </p>
                    )}
                    {activeVariant.ctaText && (
                      <div className="pt-2 border-t border-[#22222C] flex items-center justify-between text-[11px]">
                        <span className="font-bold text-[#F5C518]">
                          CTA: {activeVariant.ctaText}
                        </span>
                        <span className="text-zinc-500 font-mono">UTM Tracked</span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Single-Variant Submit Button */}
                <div className="pt-2 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => handleCommitVariants(false, activeVariant.id)}
                    className="flex-1 px-3 py-2.5 rounded-xl bg-[#1A1A22] hover:bg-[#23232E] border border-[#2C2C38] text-xs font-bold text-zinc-200"
                  >
                    Save This Version
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCommitVariants(true, activeVariant.id)}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-[#EE4216] hover:bg-[#FF5226] text-white text-xs font-extrabold"
                  >
                    <Send className="w-3.5 h-3.5" />
                    Send to ENCIF Gate
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
