import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  Download,
  Film,
  Globe,
  Image as ImageIcon,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { ApiAsset, ApiError, apiRequest, WorkspaceSnapshot } from '../api/client';
import { SERVICE_TIERS } from '../data/serviceTiers';
import { ServiceTierId } from '../types/rupa';

interface AssetDeleteReference {
  kind: 'variant' | 'studio_entry' | 'video_project' | 'workspace_logo';
  id: string;
  title: string;
  status: string;
  platformId?: string;
  accountName?: string;
  navTab: 'calendar' | 'studio' | 'content';
}

interface ContentBankAndTiersProps {
  snapshot: WorkspaceSnapshot;
  isSystemAdmin: boolean;
  onRefreshAll: () => Promise<void>;
  onSelectWorkspace: (workspaceId: string) => void;
  onNavigate?: (tab: string) => void;
  onOpenVariantInCalendar?: (variantId: string) => void;
  onNotify: (msg: string) => void;
}

function formatUploadDateInTz(iso: string, timeZone: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone,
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

export const ContentBankAndTiers: React.FC<ContentBankAndTiersProps> = ({
  snapshot,
  isSystemAdmin,
  onRefreshAll,
  onSelectWorkspace,
  onNavigate,
  onOpenVariantInCalendar,
  onNotify,
}) => {
  const { workspace, assets, permissions } = snapshot;
  const tz = workspace.timezone || 'Europe/London';
  const canApproveMedia = Boolean(permissions.capabilities['content:approve_media']);
  const canDeleteMedia = Boolean(permissions.capabilities['content:delete_media']);
  const canManageWorkspace = Boolean(permissions.capabilities['workspace:manage_settings']);
  const canEditBrandProfile = Boolean(permissions.capabilities['content:manage_drafts']);

  const [showNewWs, setShowNewWs] = useState(false);
  const [newWsName, setNewWsName] = useState('');
  const [newWsIndustry, setNewWsIndustry] = useState('');
  const [newWsTier, setNewWsTier] = useState<'TIER_400' | 'TIER_550'>('TIER_550');
  const [uploading, setUploading] = useState(false);
  const [brokenPreviewIds, setBrokenPreviewIds] = useState<Record<string, boolean>>({});
  const [deletedAssetIds, setDeletedAssetIds] = useState<Record<string, boolean>>({});

  // Delete File Confirmation Modal state
  const [deleteTarget, setDeleteTarget] = useState<ApiAsset | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteRetriable, setDeleteRetriable] = useState(false);
  const [deleteReferences, setDeleteReferences] = useState<AssetDeleteReference[]>([]);

  // Workspace Brand Profile & Time Zone form state
  const [bpIndustry, setBpIndustry] = useState(workspace.industry || '');
  const [bpTimezone, setBpTimezone] = useState(workspace.timezone || 'Europe/London');
  const [bpSpellingLocale, setBpSpellingLocale] = useState(workspace.spellingLocale || 'en-GB');
  const [bpLogoAssetId, setBpLogoAssetId] = useState(workspace.logoAssetId || '');
  const [bpPrimaryColor, setBpPrimaryColor] = useState(workspace.brandPrimaryColor || '#EE4216');
  const [bpSecondaryColor, setBpSecondaryColor] = useState(workspace.brandSecondaryColor || '#F5C518');
  const [bpTone, setBpTone] = useState(workspace.brandTone || '');
  const [bpAudience, setBpAudience] = useState(workspace.brandAudience || '');
  const [bpLocation, setBpLocation] = useState(workspace.brandLocation || '');
  const [bpFacts, setBpFacts] = useState((workspace.approvedFacts || []).join('\n'));
  const [bpExamples, setBpExamples] = useState((workspace.examplePosts || []).join('\n---\n'));
  const [bpEventsText, setBpEventsText] = useState(
    (workspace.confirmedEvents || [])
      .map((ev) => [ev.dateIso, ev.title, ev.timeLabel || '', ev.location || ''].join(' | '))
      .join('\n')
  );
  const [savingBrand, setSavingBrand] = useState(false);

  const imageAssets = assets.filter((a) => a.mediaType === 'IMAGE');

  useEffect(() => {
    setBpIndustry(workspace.industry || '');
    setBpTimezone(workspace.timezone || 'Europe/London');
    setBpSpellingLocale(workspace.spellingLocale || 'en-GB');
    setBpLogoAssetId(workspace.logoAssetId || '');
    setBpPrimaryColor(workspace.brandPrimaryColor || '#EE4216');
    setBpSecondaryColor(workspace.brandSecondaryColor || '#F5C518');
    setBpTone(workspace.brandTone || '');
    setBpAudience(workspace.brandAudience || '');
    setBpLocation(workspace.brandLocation || '');
    setBpFacts((workspace.approvedFacts || []).join('\n'));
    setBpExamples((workspace.examplePosts || []).join('\n---\n'));
    setBpEventsText(
      (workspace.confirmedEvents || [])
        .map((ev) => [ev.dateIso, ev.title, ev.timeLabel || '', ev.location || ''].join(' | '))
        .join('\n')
    );
  }, [
    workspace.id,
    workspace.industry,
    workspace.timezone,
    workspace.spellingLocale,
    workspace.logoAssetId,
    workspace.brandPrimaryColor,
    workspace.brandSecondaryColor,
    workspace.brandTone,
    workspace.brandAudience,
    workspace.brandLocation,
  ]);

  const handleSaveBrandProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingBrand(true);
    try {
      const confirmedEvents = bpEventsText
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line, idx) => {
          const parts = line.split('|').map((p) => p.trim());
          return {
            id: `ev_${idx + 1}`,
            dateIso: parts[0] || '',
            title: parts[1] || '',
            timeLabel: parts[2] || undefined,
            location: parts[3] || undefined,
          };
        })
        .filter((ev) => /^\d{4}-\d{2}-\d{2}$/.test(ev.dateIso) && ev.title.length > 0);

      await apiRequest(`/api/workspaces/${workspace.id}/brand-profile`, {
        method: 'PATCH',
        body: JSON.stringify({
          industry: bpIndustry.trim() || workspace.industry,
          timezone: bpTimezone.trim() || 'Europe/London',
          spellingLocale: bpSpellingLocale,
          logoAssetId: bpLogoAssetId || null,
          brandPrimaryColor: bpPrimaryColor,
          brandSecondaryColor: bpSecondaryColor,
          brandTone: bpTone.trim(),
          brandAudience: bpAudience.trim(),
          brandLocation: bpLocation.trim(),
          approvedFacts: bpFacts
            .split('\n')
            .map((s) => s.trim())
            .filter(Boolean),
          examplePosts: bpExamples
            .split(/\n---\n/)
            .map((s) => s.trim())
            .filter(Boolean),
          confirmedEvents,
        }),
      });
      onNotify(`Saved Brand Profile, Logo & Time Zone (${bpTimezone}) for ${workspace.name}.`);
      await onRefreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save brand profile.');
    } finally {
      setSavingBrand(false);
    }
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('title', file.name.replace(/\.[^.]+$/, ''));
      await apiRequest(`/api/workspaces/${workspace.id}/assets`, {
        method: 'POST',
        body: fd,
      });
      onNotify(`Uploaded "${file.name}" to ${workspace.name} Content Bank.`);
      await onRefreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleReplaceMissing = async (assetId: string, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      await apiRequest(`/api/workspaces/${workspace.id}/assets/${assetId}/replace`, {
        method: 'POST',
        body: fd,
      });
      onNotify(`Replaced missing file with "${file.name}" in persistent storage.`);
      await onRefreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Replacement upload failed.');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleToggleApproval = async (assetId: string, current: boolean) => {
    try {
      await apiRequest(`/api/workspaces/${workspace.id}/assets/${assetId}/approval`, {
        method: 'PATCH',
        body: JSON.stringify({ approvedByEncif: !current }),
      });
      onNotify(!current ? 'Asset approved for Content Bank.' : 'Asset approval revoked.');
      await onRefreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Permission denied.');
    }
  };

  const openDeleteDialog = (asset: ApiAsset) => {
    setDeleteTarget(asset);
    setDeleteError(null);
    setDeleteRetriable(false);
    setDeleteReferences([]);
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    setDeleteError(null);
    setDeleteRetriable(false);
    setDeleteReferences([]);
    try {
      const res = await apiRequest<{
        deleted: boolean;
        assetId: string;
        storageDeleted: boolean;
        alreadyMissing: boolean;
        sharedObjectPreserved: boolean;
      }>(`/api/workspaces/${workspace.id}/assets/${deleteTarget.id}`, {
        method: 'DELETE',
      });
      setDeletedAssetIds((prev) => ({ ...prev, [deleteTarget.id]: true }));
      const deletedTitle = deleteTarget.title;
      setDeleteTarget(null);
      onNotify(
        res.sharedObjectPreserved
          ? `Deleted "${deletedTitle}". The underlying stored file was preserved because another entry still uses it.`
          : res.alreadyMissing
          ? `Removed stale entry "${deletedTitle}" (stored file was already missing).`
          : `Deleted "${deletedTitle}" and removed its stored file.`
      );
      await onRefreshAll();
    } catch (err) {
      if (err instanceof ApiError && err.data && typeof err.data === 'object') {
        const payload = err.data as {
          references?: AssetDeleteReference[];
          retriable?: boolean;
        };
        if (Array.isArray(payload.references) && payload.references.length > 0) {
          setDeleteReferences(payload.references);
        }
        if (payload.retriable) {
          setDeleteRetriable(true);
        }
      }
      setDeleteError(err instanceof Error ? err.message : 'Could not delete file.');
    } finally {
      setDeleteBusy(false);
    }
  };

  const visibleAssets = assets.filter((a) => !deletedAssetIds[a.id]);

  const handleSwitchTier = async (tier: 'TIER_400' | 'TIER_550') => {
    try {
      await apiRequest(`/api/workspaces/${workspace.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ tier }),
      });
      onNotify(`Updated workspace tier to ${tier === 'TIER_550' ? '£550 Studio' : '£400 Core'}.`);
      await onRefreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update workspace tier.');
    }
  };

  const handleCreateWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWsName.trim()) return;
    try {
      const res = await apiRequest<{ workspace: { id: string; name: string } }>(
        '/api/workspaces',
        {
          method: 'POST',
          body: JSON.stringify({
            name: newWsName.trim(),
            industry: newWsIndustry.trim() || 'Independent Brand',
            tier: newWsTier,
          }),
        }
      );
      setNewWsName('');
      setNewWsIndustry('');
      setShowNewWs(false);
      onNotify(`Created client workspace "${res.workspace.name}".`);
      await onRefreshAll();
      onSelectWorkspace(res.workspace.id);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not create workspace.');
    }
  };

  const activeTierKey: ServiceTierId =
    workspace.tier === 'TIER_550' ? 'tier_550' : 'tier_400';

  return (
    <div className="space-y-6">
      {/* Approved Content Bank */}
      <div className="rounded-[24px] bg-[#111115] border border-[#22222B] p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <span className="px-2.5 py-0.5 rounded-full bg-[#4ADE80]/15 border border-[#4ADE80]/30 text-[#4ADE80] text-[11px] font-bold">
              APPROVED CONTENT BANK · AUTHENTICATED MEDIA STORAGE
            </span>
            <h2 className="mt-1.5 text-xl font-extrabold text-white">
              {workspace.name} — Content Bank ({visibleAssets.length})
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Files are stored in private persistent object storage (Cloudflare R2 when configured) and served exclusively to authenticated members of this workspace.
            </p>
          </div>

          <label className="cursor-pointer inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#EE4216] hover:bg-[#FF5226] text-white text-xs font-extrabold">
            <Upload className="w-4 h-4" />
            {uploading ? 'Uploading…' : 'Upload Material'}
            <input
              type="file"
              accept="image/*,video/*,application/pdf"
              onChange={handleUpload}
              className="hidden"
            />
          </label>
        </div>

        {visibleAssets.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#2C2C38] p-8 text-center text-xs text-zinc-400">
            No files uploaded to {workspace.name} yet. All workspace roles (including Client Reviewers) may upload brand material here.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {visibleAssets.map((asset) => {
              const previewBroken =
                Boolean(brokenPreviewIds[asset.id]) ||
                asset.storageStatus === 'MISSING_REPLACEMENT_REQUIRED';
              return (
                <div
                  key={asset.id}
                  className="rounded-2xl bg-[#16161C] border border-[#252530] overflow-hidden flex flex-col justify-between"
                >
                  <div>
                    <div className="h-32 bg-[#1D1D25] relative flex items-center justify-center overflow-hidden">
                      {asset.mediaType === 'IMAGE' && !previewBroken ? (
                        <img
                          src={asset.downloadUrl}
                          alt={asset.title}
                          onError={() =>
                            setBrokenPreviewIds((prev) => ({ ...prev, [asset.id]: true }))
                          }
                          className="w-full h-full object-cover"
                        />
                      ) : asset.mediaType === 'IMAGE' && previewBroken ? (
                        <div className="flex flex-col items-center gap-1 text-rose-300 px-3 text-center">
                          <AlertTriangle className="w-6 h-6" />
                          <span className="text-[10px] font-bold">Preview unavailable</span>
                        </div>
                      ) : (
                        <div className="flex flex-col items-center gap-1 text-zinc-300">
                          {asset.mediaType === 'VIDEO' ? (
                            <Film className="w-7 h-7" />
                          ) : (
                            <ImageIcon className="w-7 h-7" />
                          )}
                          <span className="text-[10px] font-bold">{asset.mediaType}</span>
                        </div>
                      )}
                      <span
                        className={`absolute top-2.5 right-2.5 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold border ${
                          asset.approvedByEncif
                            ? 'bg-[#4ADE80]/20 text-[#4ADE80] border-[#4ADE80]/40 backdrop-blur'
                            : 'bg-[#F5C518]/20 text-[#F5C518] border-[#F5C518]/40 backdrop-blur'
                        }`}
                      >
                        {asset.approvedByEncif ? 'ENCIF Approved ✓' : 'Pending Review'}
                      </span>
                    </div>
                    <div className="p-4 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-sm font-bold text-white truncate">{asset.title}</h3>
                        {asset.storageBackend && (
                          <span className="px-1.5 py-0.5 rounded bg-[#21212D] border border-[#303042] text-[9px] font-mono font-bold text-zinc-300 shrink-0">
                            {asset.storageBackend === 'R2' ? 'R2 Private' : 'Local'}
                          </span>
                        )}
                      </div>
                      {asset.storageStatus === 'MISSING_REPLACEMENT_REQUIRED' && (
                        <div className="rounded-xl bg-rose-500/15 border border-rose-500/40 px-2.5 py-2 text-[11px] text-rose-200 flex items-center justify-between gap-2">
                          <span className="font-bold">File missing — replace required</span>
                          <label className="cursor-pointer px-2 py-1 rounded-lg bg-rose-500 text-white text-[10px] font-extrabold shrink-0">
                            Replace File
                            <input
                              type="file"
                              accept="image/*,video/*,audio/*,application/pdf"
                              onChange={(e) => handleReplaceMissing(asset.id, e)}
                              className="hidden"
                            />
                          </label>
                        </div>
                      )}
                      <p className="text-xs text-zinc-400">{asset.notes}</p>
                      <p className="text-[11px] font-mono text-zinc-500 truncate">
                        {asset.aspectRatio} · {asset.fileName}
                      </p>
                      <p className="text-[10px] text-zinc-500">
                        Uploaded {formatUploadDateInTz(asset.createdAt, tz)}
                      </p>
                    </div>
                  </div>
                  <div className="px-4 py-3 border-t border-[#22222C] flex flex-wrap items-center justify-between gap-2">
                    <a
                      href={asset.downloadUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-bold text-zinc-300 hover:text-white"
                    >
                      <Download className="w-3.5 h-3.5" /> Open File
                    </a>
                    <div className="flex items-center gap-1.5">
                      {canApproveMedia && (
                        <button
                          type="button"
                          onClick={() => handleToggleApproval(asset.id, asset.approvedByEncif)}
                          className={`px-3 py-1 rounded-lg text-[11px] font-bold ${
                            asset.approvedByEncif
                              ? 'bg-[#20202A] text-zinc-300'
                              : 'bg-[#4ADE80] text-[#09090B]'
                          }`}
                        >
                          {asset.approvedByEncif ? 'Revoke' : 'Approve'}
                        </button>
                      )}
                      {canDeleteMedia && (
                        <button
                          type="button"
                          onClick={() => openDeleteDialog(asset)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#20202A] hover:bg-rose-500/20 border border-transparent hover:border-rose-500/40 text-[11px] font-bold text-zinc-300 hover:text-rose-200"
                        >
                          <Trash2 className="w-3 h-3" /> Delete File
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Brand Profile & Workspace Time Zone */}
      <form
        onSubmit={handleSaveBrandProfile}
        className="rounded-[24px] bg-[#111115] border border-[#22222B] p-6 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <span className="px-2.5 py-0.5 rounded-full bg-[#EE4216]/15 border border-[#EE4216]/35 text-[#FF7652] text-[11px] font-bold">
              WORKSPACE BRAND PROFILE & TIME ZONE
            </span>
            <h2 className="mt-1.5 text-xl font-extrabold text-white flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-[#F5C518]" />
              {workspace.name} — Brand Voice, Approved Facts & Calendar Time Zone
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Composer uses this profile to tailor captions and hashtags for {workspace.name}, and Calendar & Queue displays all planned and published times in this time zone.
            </p>
          </div>

          {canEditBrandProfile && (
            <button
              type="submit"
              disabled={savingBrand}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#3BD070] text-[#09090B] text-xs font-extrabold"
            >
              <Save className="w-3.5 h-3.5" />
              {savingBrand ? 'Saving…' : 'Save Brand Profile'}
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
          <div>
            <label className="block text-[11px] font-bold uppercase text-zinc-400 mb-1">
              Industry / Category
            </label>
            <input
              disabled={!canEditBrandProfile}
              value={bpIndustry}
              onChange={(e) => setBpIndustry(e.target.value)}
              placeholder="e.g. Church & Community Ministry"
              className="w-full rounded-xl bg-[#17171D] border border-[#282834] px-3 py-2 text-xs text-white disabled:opacity-60"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold uppercase text-zinc-400 mb-1">
              Location
            </label>
            <input
              disabled={!canEditBrandProfile}
              value={bpLocation}
              onChange={(e) => setBpLocation(e.target.value)}
              placeholder="e.g. Telford, Shropshire, UK"
              className="w-full rounded-xl bg-[#17171D] border border-[#282834] px-3 py-2 text-xs text-white disabled:opacity-60"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold uppercase text-zinc-400 mb-1 flex items-center gap-1">
              <Globe className="w-3.5 h-3.5 text-[#F5C518]" /> Workspace Time Zone
            </label>
            <select
              disabled={!canEditBrandProfile}
              value={bpTimezone}
              onChange={(e) => setBpTimezone(e.target.value)}
              className="w-full rounded-xl bg-[#17171D] border border-[#282834] px-3 py-2 text-xs font-semibold text-white disabled:opacity-60"
            >
              <option value="Europe/London">Europe/London (UK)</option>
              <option value="UTC">UTC</option>
              <option value="Europe/Dublin">Europe/Dublin</option>
              <option value="Europe/Paris">Europe/Paris (CET)</option>
              <option value="America/New_York">America/New_York (ET)</option>
              <option value="America/Chicago">America/Chicago (CT)</option>
              <option value="America/Los_Angeles">America/Los_Angeles (PT)</option>
              <option value="Africa/Lagos">Africa/Lagos (WAT)</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          <div>
            <label className="block text-[11px] font-bold uppercase text-zinc-400 mb-1">
              Brand Tone & Voice
            </label>
            <input
              disabled={!canEditBrandProfile}
              value={bpTone}
              onChange={(e) => setBpTone(e.target.value)}
              placeholder="e.g. Warm, welcoming, faith-filled and community-focused"
              className="w-full rounded-xl bg-[#17171D] border border-[#282834] px-3 py-2 text-xs text-white disabled:opacity-60"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold uppercase text-zinc-400 mb-1">
              Primary Audience
            </label>
            <input
              disabled={!canEditBrandProfile}
              value={bpAudience}
              onChange={(e) => setBpAudience(e.target.value)}
              placeholder="e.g. Families, young adults and local residents in Telford"
              className="w-full rounded-xl bg-[#17171D] border border-[#282834] px-3 py-2 text-xs text-white disabled:opacity-60"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3.5">
          <div>
            <label className="block text-[11px] font-bold uppercase text-zinc-400 mb-1">
              Spelling Preference
            </label>
            <select
              disabled={!canEditBrandProfile}
              value={bpSpellingLocale}
              onChange={(e) => setBpSpellingLocale(e.target.value)}
              className="w-full rounded-xl bg-[#17171D] border border-[#282834] px-3 py-2 text-xs font-semibold text-white disabled:opacity-60"
            >
              <option value="en-GB">UK English (en-GB)</option>
              <option value="en-US">US English (en-US)</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-bold uppercase text-zinc-400 mb-1">
              Workspace Logo (for Graphics Studio)
            </label>
            <select
              disabled={!canEditBrandProfile}
              value={bpLogoAssetId}
              onChange={(e) => setBpLogoAssetId(e.target.value)}
              className="w-full rounded-xl bg-[#17171D] border border-[#282834] px-3 py-2 text-xs text-white disabled:opacity-60"
            >
              <option value="">No logo selected (flags Graphics preflight)</option>
              {imageAssets.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.title} ({a.fileName})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-bold uppercase text-zinc-400 mb-1">
              Primary Brand Colour
            </label>
            <div className="flex items-center gap-2 rounded-xl bg-[#17171D] border border-[#282834] px-2.5 py-1.5">
              <input
                type="color"
                disabled={!canEditBrandProfile}
                value={bpPrimaryColor}
                onChange={(e) => setBpPrimaryColor(e.target.value)}
                className="w-7 h-6 rounded bg-transparent border-0"
              />
              <span className="text-xs font-mono text-zinc-200">{bpPrimaryColor}</span>
            </div>
          </div>
          <div>
            <label className="block text-[11px] font-bold uppercase text-zinc-400 mb-1">
              Secondary Accent Colour
            </label>
            <div className="flex items-center gap-2 rounded-xl bg-[#17171D] border border-[#282834] px-2.5 py-1.5">
              <input
                type="color"
                disabled={!canEditBrandProfile}
                value={bpSecondaryColor}
                onChange={(e) => setBpSecondaryColor(e.target.value)}
                className="w-7 h-6 rounded bg-transparent border-0"
              />
              <span className="text-xs font-mono text-zinc-200">{bpSecondaryColor}</span>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          <div>
            <label className="block text-[11px] font-bold uppercase text-zinc-400 mb-1">
              Approved Facts (1 per line — times, address, key info)
            </label>
            <textarea
              disabled={!canEditBrandProfile}
              rows={4}
              value={bpFacts}
              onChange={(e) => setBpFacts(e.target.value)}
              placeholder="Sunday Service at 10:00 AM&#10;Children's church available&#10;Warm welcome refreshments after service"
              className="w-full rounded-xl bg-[#17171D] border border-[#282834] px-3 py-2 text-xs text-zinc-200 disabled:opacity-60"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold uppercase text-zinc-400 mb-1">
              Confirmed Event Dates (1 per line: YYYY-MM-DD | Title | Time | Location)
            </label>
            <textarea
              disabled={!canEditBrandProfile}
              rows={4}
              value={bpEventsText}
              onChange={(e) => setBpEventsText(e.target.value)}
              placeholder="2027-04-04 | Easter Sunday Celebration | 10:00 AM | Telford Centre&#10;2027-04-18 | Community Prayer Evening | 6:30 PM | Main Sanctuary"
              className="w-full rounded-xl bg-[#17171D] border border-[#282834] px-3 py-2 text-xs text-zinc-200 disabled:opacity-60"
            />
          </div>
        </div>

        <div>
          <label className="block text-[11px] font-bold uppercase text-zinc-400 mb-1">
            Example Posts (separate multiple examples with --- on a new line)
          </label>
          <textarea
            disabled={!canEditBrandProfile}
            rows={3}
            value={bpExamples}
            onChange={(e) => setBpExamples(e.target.value)}
            placeholder="Paste 1–2 past captions that reflect your preferred style..."
            className="w-full rounded-xl bg-[#17171D] border border-[#282834] px-3 py-2 text-xs text-zinc-200 disabled:opacity-60"
          />
        </div>
      </form>

      {/* £400 & £550 Service Configurations */}
      <div className="rounded-[24px] bg-[#111115] border border-[#22222B] p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <span className="px-2.5 py-0.5 rounded-full bg-[#F5C518]/15 border border-[#F5C518]/35 text-[#F5C518] text-[11px] font-bold">
              £400 & £550 SERVICE CONFIGURATIONS · MANDATORY ENCIF FINAL APPROVAL
            </span>
            <h2 className="mt-1.5 text-xl font-extrabold text-white flex items-center gap-2">
              <Building2 className="w-5 h-5 text-[#F5C518]" />
              Client Workspace Service Tier
            </h2>
          </div>

          {isSystemAdmin && (
            <button
              type="button"
              onClick={() => setShowNewWs((v) => !v)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1A1A22] hover:bg-[#242430] border border-[#2E2E3B] text-xs font-bold text-white"
            >
              <Plus className="w-3.5 h-3.5 text-[#4ADE80]" /> New Client Workspace
            </button>
          )}
        </div>

        {showNewWs && isSystemAdmin && (
          <form
            onSubmit={handleCreateWorkspace}
            className="rounded-2xl bg-[#17171F] border border-[#EE4216]/45 p-4 grid grid-cols-1 md:grid-cols-4 gap-3 items-end"
          >
            <div>
              <label className="block text-[10px] font-bold uppercase text-zinc-400 mb-1">
                Client Name
              </label>
              <input
                required
                value={newWsName}
                onChange={(e) => setNewWsName(e.target.value)}
                placeholder="Client workspace name"
                className="w-full rounded-xl bg-[#101014] border border-[#2C2C38] px-3 py-2 text-xs text-white"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase text-zinc-400 mb-1">
                Industry
              </label>
              <input
                value={newWsIndustry}
                onChange={(e) => setNewWsIndustry(e.target.value)}
                placeholder="e.g. Hospitality"
                className="w-full rounded-xl bg-[#101014] border border-[#2C2C38] px-3 py-2 text-xs text-white"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase text-zinc-400 mb-1">
                Service Package
              </label>
              <select
                value={newWsTier}
                onChange={(e) => setNewWsTier(e.target.value as 'TIER_400' | 'TIER_550')}
                className="w-full rounded-xl bg-[#101014] border border-[#2C2C38] px-3 py-2 text-xs text-white"
              >
                <option value="TIER_400">£400/mo · Rupa Core</option>
                <option value="TIER_550">£550/mo · Rupa Multi-Channel Studio</option>
              </select>
            </div>
            <button
              type="submit"
              className="px-4 py-2 rounded-xl bg-[#4ADE80] text-[#09090B] text-xs font-extrabold"
            >
              Create Workspace
            </button>
          </form>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {(['tier_400', 'tier_550'] as ServiceTierId[]).map((tid) => {
            const cfg = SERVICE_TIERS[tid];
            const isActive = activeTierKey === tid;
            const dbTier = tid === 'tier_550' ? 'TIER_550' : 'TIER_400';
            return (
              <div
                key={tid}
                className={`rounded-2xl p-5 border ${
                  isActive
                    ? tid === 'tier_550'
                      ? 'bg-gradient-to-br from-[#EE4216]/20 via-[#16161C] to-[#121216] border-[#EE4216]'
                      : 'bg-[#17171F] border-[#F5C518]'
                    : 'bg-[#15151B] border-[#252530]'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-base font-extrabold text-white">{cfg.name}</h3>
                    <p className="text-xs text-zinc-400 mt-1">{cfg.tagline}</p>
                  </div>
                  <div className="text-right">
                    <span className="text-3xl font-extrabold text-white tabular-nums">
                      £{cfg.monthlyPriceGBP}
                    </span>
                    <span className="text-xs text-zinc-400 block">/month</span>
                  </div>
                </div>

                <ul className="mt-4 space-y-2">
                  {cfg.deliverables.map((item) => (
                    <li key={item} className="flex items-start gap-2 text-xs text-zinc-200">
                      <Check className="w-4 h-4 text-[#4ADE80] shrink-0 mt-0.5" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>

                <div className="mt-5 pt-4 border-t border-white/10 flex items-center justify-between">
                  <span className="text-[11px] text-zinc-400 inline-flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-[#4ADE80]" /> ENCIF Final Approval Locked
                  </span>
                  {isActive ? (
                    <span className="inline-flex items-center gap-1 text-xs font-bold text-[#4ADE80]">
                      <CheckCircle2 className="w-4 h-4" /> Active
                    </span>
                  ) : canManageWorkspace ? (
                    <button
                      type="button"
                      onClick={() => handleSwitchTier(dbTier)}
                      className="px-3.5 py-2 rounded-xl bg-white hover:bg-zinc-200 text-[#09090B] text-xs font-extrabold"
                    >
                      Switch to £{cfg.monthlyPriceGBP}
                    </button>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      {/* Delete File Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-[26px] bg-[#121217] border border-[#2A2A36] p-6 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-rose-500/15 border border-rose-500/35 flex items-center justify-center shrink-0">
                  <Trash2 className="w-5 h-5 text-rose-300" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-white">Delete File from Content Bank?</h3>
                  <p className="text-xs text-zinc-400">
                    Removes this Content Bank entry and cleans up its stored file if nothing else uses it.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={deleteBusy}
                onClick={() => setDeleteTarget(null)}
                className="p-1.5 rounded-lg bg-[#1C1C24] text-zinc-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Exact Selected Entry Details (Distinguishes Duplicate Uploads) */}
            <div className="rounded-2xl bg-[#181820] border border-[#2A2A38] p-4 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-zinc-400">Title</span>
                <span className="font-bold text-white text-right">{deleteTarget.title}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-zinc-400">Filename</span>
                <span className="font-mono text-zinc-200 text-right truncate max-w-[280px]">
                  {deleteTarget.fileName}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-zinc-400">Uploaded</span>
                <span className="font-semibold text-zinc-200 text-right">
                  {formatUploadDateInTz(deleteTarget.createdAt, tz)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-zinc-400">Status & Storage</span>
                <span className="font-mono text-[11px] text-zinc-300">
                  {deleteTarget.approvedByEncif ? 'ENCIF Approved' : 'Pending Review'} ·{' '}
                  {deleteTarget.storageBackend === 'R2' ? 'R2 Private' : 'Local'}
                  {deleteTarget.storageStatus === 'MISSING_REPLACEMENT_REQUIRED'
                    ? ' (File Missing)'
                    : ''}
                </span>
              </div>
            </div>

            {/* Blocking References Error + Actionable Links to Affected Posts */}
            {deleteError && (
              <div className="rounded-2xl bg-rose-500/10 border border-rose-500/40 p-4 space-y-2.5">
                <div className="flex items-start gap-2 text-xs text-rose-200 font-bold">
                  <AlertTriangle className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
                  <span>{deleteError}</span>
                </div>

                {deleteReferences.length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    <p className="text-[11px] font-bold uppercase text-zinc-300">
                      Affected Posts / Items ({deleteReferences.length})
                    </p>
                    {deleteReferences.map((ref) => (
                      <button
                        key={`${ref.kind}-${ref.id}`}
                        type="button"
                        onClick={() => {
                          setDeleteTarget(null);
                          if (ref.kind === 'variant' && onOpenVariantInCalendar) {
                            onOpenVariantInCalendar(ref.id);
                          } else if (ref.navTab !== 'content' && onNavigate) {
                            onNavigate(ref.navTab);
                          }
                        }}
                        className="w-full text-left rounded-xl bg-[#14141B] hover:bg-[#1E1E2A] border border-[#2D2D3D] px-3 py-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-bold text-white truncate">{ref.title}</p>
                          <p className="text-[10px] text-zinc-400">
                            {ref.platformId ? `${ref.platformId} · ` : ''}
                            {ref.accountName ? `${ref.accountName} · ` : ''}
                            {ref.status.replace(/_/g, ' ')}
                          </p>
                        </div>
                        <span className="inline-flex items-center gap-1 text-[11px] font-extrabold text-[#FF8968] shrink-0">
                          {ref.kind === 'variant'
                            ? 'Open Post'
                            : ref.kind === 'workspace_logo'
                            ? 'Brand Profile'
                            : 'Open Studio'}
                          <ArrowRight className="w-3.5 h-3.5" />
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-[#1F1F28]">
              <button
                type="button"
                disabled={deleteBusy}
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 rounded-xl bg-[#1D1D26] text-xs font-bold text-zinc-300"
              >
                Cancel
              </button>
              {deleteReferences.length === 0 && (
                <button
                  type="button"
                  disabled={deleteBusy}
                  onClick={handleConfirmDelete}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-45 text-white text-xs font-extrabold"
                >
                  {deleteRetriable ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5" />
                      {deleteBusy ? 'Retrying…' : 'Retry Delete'}
                    </>
                  ) : (
                    <>
                      <Trash2 className="w-3.5 h-3.5" />
                      {deleteBusy ? 'Deleting…' : 'Confirm Delete File'}
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
