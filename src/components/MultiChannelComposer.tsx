import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  Check,
  CheckCircle2,
  Film,
  Image as ImageIcon,
  Layers,
  MapPin,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Upload,
  Wand2,
} from 'lucide-react';
import { generateBrandAdaptedDraft } from '../adapters/brandGenerator';
import { adapterRegistry } from '../adapters/registry';
import { evaluateProductionFlags } from '../adapters/validation';
import {
  ApiAsset,
  apiRequest,
  WorkspaceSnapshot,
} from '../api/client';
import {
  ChannelVariant,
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

export const MultiChannelComposer: React.FC<MultiChannelComposerProps> = ({
  snapshot,
  onRefreshSnapshot,
  onNotify,
  onNavigate,
}) => {
  const { workspace, accounts, assets, permissions } = snapshot;
  const canManageDrafts = Boolean(permissions.capabilities['content:manage_drafts']);

  const [title, setTitle] = useState('');
  const [objective, setObjective] = useState('');
  const [coreIdea, setCoreIdea] = useState('');
  const [targetAudience, setTargetAudience] = useState(workspace.brandAudience || '');
  const [takeawaysText, setTakeawaysText] = useState('');
  const [callToAction, setCallToAction] = useState('');
  const [landingUrl, setLandingUrl] = useState(workspace.website || '');
  const [selectedAssetIds, setSelectedAssetIds] = useState<string[]>([]);
  const [selectedAccountIds, setSelectedAccountIds] = useState<string[]>(() =>
    accounts.slice(0, 5).map((a) => a.id)
  );
  const [draftVariants, setDraftVariants] = useState<ChannelVariant[]>([]);
  const [activeVariantId, setActiveVariantId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Sync workspace defaults cleanly when switching workspaces
  useEffect(() => {
    setTargetAudience(workspace.brandAudience || '');
    setLandingUrl(workspace.website || '');
    setSelectedAccountIds(accounts.slice(0, 5).map((a) => a.id));
    setSelectedAssetIds([]);
    setDraftVariants([]);
    setActiveVariantId(null);
    setStatusMessage(null);
  }, [workspace.id]);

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
      onNotify(`Uploaded "${file.name}" to ${workspace.name}.`);
      await onRefreshSnapshot();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Media upload failed.');
    } finally {
      e.target.value = '';
    }
  };

  const handleGenerateDrafts = () => {
    if (!title.trim() || !coreIdea.trim()) {
      onNotify('Enter a campaign title and core message before generating drafts.');
      return;
    }
    if (selectedAccountIds.length === 0) {
      onNotify('Select at least one destination account first.');
      return;
    }

    const utmSlug = title
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .slice(0, 32);
    const takeaways = takeawaysText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);

    const attached = localAssets.filter((a) => selectedAssetIds.includes(a.id));
    const generated: ChannelVariant[] = selectedAccountIds
      .map((accId, idx) => {
        const apiAcc = accounts.find((a) => a.id === accId);
        if (!apiAcc) return null;
        const pid = apiAcc.platformId.toLowerCase() as PlatformId;
        const adapter = adapterRegistry.get(pid);
        const fmt = adapter.defaultFormats[0];
        const scheduled = new Date(Date.now() + (idx + 2) * 3600 * 1000)
          .toISOString()
          .slice(0, 16);

        const brandDraft = generateBrandAdaptedDraft({
          brand: workspace,
          brief: {
            title: title.trim(),
            objective: objective.trim(),
            coreIdea: coreIdea.trim(),
            targetAudience: targetAudience.trim(),
            keyTakeaways: takeaways,
            callToAction: callToAction.trim(),
            landingUrl: landingUrl.trim(),
            utmCampaign: utmSlug,
          },
          platformId: pid,
          formatId: fmt.id,
          maxCaptionChars: fmt.maxCaptionChars,
          maxHashtags: fmt.maxHashtags,
          accountDisplayName: apiAcc.displayName,
        });

        const flags = evaluateProductionFlags(fmt, attached);
        const hasBlocker = flags.some((f) => f.severity === 'blocker' && !f.resolved);

        return {
          id: `local-var-${Date.now()}-${idx}`,
          campaignId: `camp-draft-${Date.now()}`,
          workspaceId: workspace.id,
          platformId: pid,
          accountId: apiAcc.id,
          formatId: fmt.id,
          headline: brandDraft.headline,
          caption: brandDraft.caption,
          hashtags: brandDraft.hashtags,
          ctaText: brandDraft.ctaText,
          targetUrl: brandDraft.targetUrl,
          assetIds: attached.map((a) => a.id),
          scheduledFor: scheduled,
          status: hasBlocker ? 'needs_production' : 'draft',
          encifApproved: false,
          productionFlags: flags,
          manualHandoff: { downloadedAssetCount: 0 },
          queue: {
            idempotencyKey: `draft:${apiAcc.id}:${fmt.id}:${Date.now()}`,
            attemptCount: 0,
          },
        } as ChannelVariant;
      })
      .filter((v): v is ChannelVariant => v !== null);

    setDraftVariants(generated);
    setActiveVariantId(generated[0]?.id ?? null);
    const plainFeedback =
      generated.length === 1
        ? '1 draft ready to review. Save it to add it to Calendar & Queue.'
        : `${generated.length} drafts ready to review. Save them to add them to Calendar & Queue.`;
    setStatusMessage(plainFeedback);
    onNotify(plainFeedback);
  };

  const activeVariant =
    draftVariants.find((v) => v.id === activeVariantId) ?? draftVariants[0] ?? null;
  const activeAccount = activeVariant
    ? accounts.find((a) => a.id === activeVariant.accountId)
    : null;
  const activeAdapter = activeVariant ? adapterRegistry.get(activeVariant.platformId) : null;

  const updateVariant = (id: string, fn: (v: ChannelVariant) => ChannelVariant) => {
    setDraftVariants((prev) =>
      prev.map((v) => {
        if (v.id !== id) return v;
        const next = fn(v);
        const adapter = adapterRegistry.get(next.platformId);
        const fmt =
          adapter.defaultFormats.find((f) => f.id === next.formatId) ??
          adapter.defaultFormats[0];
        const attached = localAssets.filter((a) => next.assetIds.includes(a.id));
        const flags = evaluateProductionFlags(fmt, attached);
        const hasBlocker = flags.some((f) => f.severity === 'blocker' && !f.resolved);
        return {
          ...next,
          productionFlags: flags,
          status: hasBlocker ? 'needs_production' : 'draft',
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
          objective: objective.trim() || 'Campaign update',
          coreIdea: coreIdea.trim(),
          targetAudience: targetAudience.trim() || workspace.brandAudience || 'Audience',
          keyTakeaways: takeawaysText
            .split('\n')
            .map((s) => s.trim())
            .filter(Boolean),
          callToAction: callToAction.trim() || 'Learn more',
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
      const count = draftVariants.length;
      setDraftVariants([]);
      setStatusMessage(null);
      onNotify(
        submitForApproval
          ? `Saved ${count} draft${count === 1 ? '' : 's'} to Calendar & Queue for ENCIF approval.`
          : `Saved ${count} draft${count === 1 ? '' : 's'} to Calendar & Queue.`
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
            BRAND-PROFILE COMPOSER · {workspace.name.toUpperCase()}
          </span>
          <h2 className="mt-1.5 text-xl font-extrabold text-white">
            Multi-Channel Campaign Composer
          </h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            Generates channel captions and editable hashtags from {workspace.name}’s brand profile and your campaign brief.
          </p>
        </div>

        <button
          type="button"
          onClick={handleGenerateDrafts}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#EE4216] hover:bg-[#FF5226] text-white text-xs font-extrabold shadow-lg shadow-[#EE4216]/25"
        >
          <Wand2 className="w-4 h-4" />
          Generate Drafts
        </button>
      </div>

      {/* Active Client Brand Profile Context Strip */}
      <div className="rounded-2xl bg-[#14141A] border border-[#242430] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-zinc-300">
          <span>
            <strong className="text-white">Brand Profile:</strong> {workspace.industry}
          </span>
          {workspace.brandLocation && (
            <span className="inline-flex items-center gap-1 text-zinc-300">
              <MapPin className="w-3.5 h-3.5 text-[#F5C518]" /> {workspace.brandLocation}
            </span>
          )}
          {workspace.brandTone && (
            <span>
              <strong className="text-zinc-400">Tone:</strong> {workspace.brandTone}
            </span>
          )}
          <span>
            <strong className="text-zinc-400">Approved facts:</strong>{' '}
            {workspace.approvedFacts.length}
          </span>
          <span className="font-mono text-[11px] text-zinc-400">TZ: {workspace.timezone}</span>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('content')}
          className="text-[11px] font-bold text-[#F5C518] hover:underline shrink-0"
        >
          Edit Brand Profile
        </button>
      </div>

      {statusMessage && (
        <div className="rounded-2xl bg-[#4ADE80]/12 border border-[#4ADE80]/35 px-4 py-3 flex items-center justify-between gap-3 text-xs text-[#86EFAC]">
          <span className="inline-flex items-center gap-2 font-bold">
            <Sparkles className="w-4 h-4 text-[#4ADE80] shrink-0" />
            {statusMessage}
          </span>
          <button
            type="button"
            onClick={() => setStatusMessage(null)}
            className="text-zinc-400 hover:text-white font-bold"
          >
            Dismiss
          </button>
        </div>
      )}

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
                placeholder="e.g. Sunday Service Invitation"
                className="w-full rounded-xl bg-[#17171D] border border-[#282833] px-3.5 py-2.5 text-sm text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase text-zinc-400 mb-1">
                Target Audience (from Brand Profile)
              </label>
              <input
                value={targetAudience}
                onChange={(e) => setTargetAudience(e.target.value)}
                placeholder="Who is this post for?"
                className="w-full rounded-xl bg-[#17171D] border border-[#282833] px-3.5 py-2.5 text-sm text-white"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold uppercase text-zinc-400 mb-1">
              Core Message
            </label>
            <textarea
              rows={3}
              value={coreIdea}
              onChange={(e) => setCoreIdea(e.target.value)}
              placeholder="Write the key announcement, event details, or story..."
              className="w-full rounded-xl bg-[#17171D] border border-[#282833] px-3.5 py-2.5 text-sm text-white"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-[11px] font-semibold uppercase text-zinc-400 mb-1">
                Key Details / Takeaways (1 per line, optional)
              </label>
              <textarea
                rows={3}
                value={takeawaysText}
                onChange={(e) => setTakeawaysText(e.target.value)}
                placeholder="Optional bullet points..."
                className="w-full rounded-xl bg-[#17171D] border border-[#282833] px-3.5 py-2 text-xs text-zinc-200"
              />
            </div>
            <div className="space-y-3">
              <div>
                <label className="block text-[11px] font-semibold uppercase text-zinc-400 mb-1">
                  Call to Action (optional)
                </label>
                <input
                  value={callToAction}
                  onChange={(e) => setCallToAction(e.target.value)}
                  placeholder="e.g. Join us this Sunday at 10am"
                  className="w-full rounded-xl bg-[#17171D] border border-[#282833] px-3.5 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase text-zinc-400 mb-1">
                  Destination Link (optional)
                </label>
                <input
                  value={landingUrl}
                  onChange={(e) => setLandingUrl(e.target.value)}
                  placeholder="https://..."
                  className="w-full rounded-xl bg-[#17171D] border border-[#282833] px-3.5 py-2 text-xs text-zinc-200 font-mono"
                />
              </div>
            </div>
          </div>

          <div className="pt-2 border-t border-[#1E1E26]">
            <p className="text-[11px] font-bold uppercase text-zinc-400 mb-2">
              Content Bank Media ({selectedAssetIds.length} attached)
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

        {/* Step 2: Exact Target Destinations */}
        <div className="xl:col-span-5 rounded-[24px] bg-[#111115] border border-[#22222B] p-6 flex flex-col justify-between">
          <div className="space-y-3">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <span className="w-6 h-6 rounded-full bg-[#F5C518] text-[#09090B] text-xs font-extrabold inline-flex items-center justify-center">
                2
              </span>
              Select Exact Destinations ({selectedAccountIds.length})
            </h3>
            <p className="text-[11px] text-zinc-400">
              Showing confirmed workspace destinations for <strong className="text-white">{workspace.name}</strong>.
            </p>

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
                  const adapter = adapterRegistry.get(acc.platformId.toLowerCase() as PlatformId);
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
                          <p className="text-xs font-bold text-white truncate">
                            {acc.displayName}
                          </p>
                          <p className="text-[10px] text-zinc-400 truncate">
                            {workspace.name} · {adapter.name} · {acc.handle}
                          </p>
                          <div className="flex items-center gap-1.5 mt-1 flex-wrap">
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
            Generate Drafts
          </button>
        </div>
      </div>

      {/* Step 3: Review & Save Drafts */}
      {draftVariants.length > 0 && activeVariant && activeAccount && activeAdapter && (
        <div className="rounded-[24px] bg-[#111115] border border-[#22222B] p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#1E1E26]">
            <div>
              <h3 className="text-base font-extrabold text-white flex items-center gap-2">
                <Layers className="w-4 h-4 text-[#4ADE80]" />
                Review Generated Drafts ({draftVariants.length})
              </h3>
              <p className="text-xs text-zinc-400 mt-0.5">
                Destination:{' '}
                <strong className="text-white">
                  {workspace.name} · {activeAdapter.name} · {activeAccount.displayName} (
                  {activeAccount.handle})
                </strong>
              </p>
            </div>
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
                Save & Submit for Approval
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            {draftVariants.map((v) => {
              const acc = accounts.find((a) => a.id === v.accountId);
              const adp = adapterRegistry.get(v.platformId);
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
                  <span>
                    {adp.name} · {acc?.displayName}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-7 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-zinc-400 mb-1">
                    Format
                  </label>
                  <select
                    value={activeVariant.formatId}
                    onChange={(e) =>
                      updateVariant(activeVariant.id, (v) => ({
                        ...v,
                        formatId: e.target.value,
                      }))
                    }
                    className="w-full rounded-xl bg-[#17171D] border border-[#282834] px-3 py-2 text-xs font-semibold text-white"
                  >
                    {activeAdapter.defaultFormats.map((fmt) => (
                      <option key={fmt.id} value={fmt.id}>
                        {fmt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-zinc-400 mb-1 flex items-center gap-1">
                    <CalendarClock className="w-3.5 h-3.5 text-[#F5C518]" /> Planned Time (
                    {workspace.timezone})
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
                  Title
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
                <label className="block text-[10px] font-bold uppercase text-zinc-400 mb-1">
                  Caption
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
                  Editable Hashtags (blank when context is minimal)
                </label>
                <input
                  value={activeVariant.hashtags.join(' ')}
                  placeholder="Optional space-separated hashtags"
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
              <div className="rounded-xl bg-[#111116] border border-[#242430] p-3 text-xs space-y-1">
                <p className="text-[10px] font-bold uppercase text-zinc-500">Confirmed Destination</p>
                <p className="font-bold text-white">
                  {workspace.name} · {activeAdapter.name}
                </p>
                <p className="text-zinc-300">
                  {activeAccount.displayName}{' '}
                  <span className="font-mono text-zinc-400">({activeAccount.handle})</span>
                </p>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-white">Validation Checks</span>
                {activeVariant.productionFlags.some(
                  (f) => f.severity === 'blocker' && !f.resolved
                ) ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#EE4216]">
                    <AlertTriangle className="w-3.5 h-3.5" /> Needs Production
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#4ADE80]">
                    <CheckCircle2 className="w-3.5 h-3.5" /> Ready
                  </span>
                )}
              </div>

              {activeVariant.productionFlags.length === 0 ? (
                <p className="text-xs text-zinc-400">
                  All required media and format checks passed.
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
                <Send className="w-3.5 h-3.5" /> Save to Calendar & Queue
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
