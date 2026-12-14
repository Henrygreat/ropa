import React, { useState } from 'react';
import {
  Building2,
  Check,
  CheckCircle2,
  Film,
  Image as ImageIcon,
  Music,
  Plus,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { RupaAppState } from '../data/demoSeed';
import { SERVICE_TIERS } from '../data/serviceTiers';
import { AspectRatio, ContentAsset, MediaType, ServiceTierId } from '../types/rupa';

interface ContentBankAndTiersProps {
  state: RupaAppState;
  onAddUploadedAsset: (asset: ContentAsset) => void;
  onToggleAssetApproval: (assetId: string) => void;
  onUpdateWorkspaceTier: (workspaceId: string, tierId: ServiceTierId) => void;
  onCreateWorkspace: (name: string, industry: string, tierId: ServiceTierId) => void;
}

export const ContentBankAndTiers: React.FC<ContentBankAndTiersProps> = ({
  state,
  onAddUploadedAsset,
  onToggleAssetApproval,
  onUpdateWorkspaceTier,
  onCreateWorkspace,
}) => {
  const workspace = state.workspaces.find((w) => w.id === state.activeWorkspaceId)!;
  const wsAssets = state.assets.filter((a) => a.workspaceId === workspace.id);

  const [showNewWs, setShowNewWs] = useState(false);
  const [newWsName, setNewWsName] = useState('');
  const [newWsIndustry, setNewWsIndustry] = useState('');
  const [newWsTier, setNewWsTier] = useState<ServiceTierId>('tier_550');

  const handleUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const isVideo = file.type.startsWith('video/');
    const mediaType: MediaType = isVideo ? 'video' : 'image';
    const aspectRatio: AspectRatio = isVideo ? '9:16' : '4:5';
    const reader = new FileReader();
    reader.onload = () => {
      onAddUploadedAsset({
        id: `asset-bank-${Date.now()}`,
        workspaceId: workspace.id,
        title: file.name.replace(/\.[^.]+$/, ''),
        type: mediaType,
        aspectRatio,
        durationSec: isVideo ? 30 : undefined,
        hasLicensedAudio: isVideo ? true : undefined,
        resolution: isVideo ? '1080 × 1920' : '2160 × 2700',
        approvedByEncif: false,
        tags: ['Uploaded', mediaType.toUpperCase()],
        previewGradient: 'linear-gradient(135deg, #EE4216 0%, #1F1F29 100%)',
        previewAccent: '#4ADE80',
        previewLabel: `UPLOADED ${mediaType.toUpperCase()}`,
        dataUrl: typeof reader.result === 'string' ? reader.result : undefined,
        fileName: file.name,
        fileSizeLabel: `${(file.size / (1024 * 1024)).toFixed(1)} MB`,
        notes: 'Uploaded into Rupa Content Bank — awaiting ENCIF brand approval.',
      });
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const submitNewWorkspace = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWsName.trim()) return;
    onCreateWorkspace(
      newWsName.trim(),
      newWsIndustry.trim() || 'Independent Brand',
      newWsTier
    );
    setNewWsName('');
    setNewWsIndustry('');
    setShowNewWs(false);
  };

  return (
    <div className="space-y-6">
      {/* Section 1: Approved Content Bank */}
      <div className="rounded-[24px] bg-[#111115] border border-[#22222B] p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <span className="px-2.5 py-0.5 rounded-full bg-[#4ADE80]/15 border border-[#4ADE80]/30 text-[#4ADE80] text-[11px] font-bold">
              ORIGINAL RUPA REQUIREMENT · APPROVED CONTENT BANK
            </span>
            <h2 className="mt-1.5 text-xl font-extrabold text-white">
              {workspace.name} — Approved Content Bank
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Central repository of ENCIF-approved stills, 9:16 vertical cuts, licensed audio reels, and 2:3 Pins ready for multi-channel adaptation.
            </p>
          </div>

          <label className="cursor-pointer inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#EE4216] hover:bg-[#FF5226] text-white text-xs font-extrabold">
            <Upload className="w-4 h-4" />
            Upload Asset to Bank
            <input
              type="file"
              accept="image/*,video/*"
              onChange={handleUpload}
              className="hidden"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {wsAssets.map((asset) => (
            <div
              key={asset.id}
              className="rounded-2xl bg-[#16161C] border border-[#252530] overflow-hidden flex flex-col justify-between"
            >
              <div>
                <div
                  className="h-36 relative flex flex-col items-center justify-center p-4 text-center"
                  style={{ background: asset.previewGradient }}
                >
                  {asset.dataUrl && asset.type === 'image' ? (
                    <img
                      src={asset.dataUrl}
                      alt={asset.title}
                      className="absolute inset-0 w-full h-full object-cover"
                    />
                  ) : (
                    <>
                      {asset.type === 'video' ? (
                        <Film className="w-7 h-7 text-white/90 mb-1.5" />
                      ) : (
                        <ImageIcon className="w-7 h-7 text-white/90 mb-1.5" />
                      )}
                      <span className="px-2.5 py-0.5 rounded-full bg-black/55 text-[10px] font-extrabold text-white border border-white/15">
                        {asset.previewLabel}
                      </span>
                    </>
                  )}
                  <span
                    className={`absolute top-3 right-3 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold border ${
                      asset.approvedByEncif
                        ? 'bg-[#4ADE80]/20 text-[#4ADE80] border-[#4ADE80]/40 backdrop-blur'
                        : 'bg-[#F5C518]/20 text-[#F5C518] border-[#F5C518]/40 backdrop-blur'
                    }`}
                  >
                    {asset.approvedByEncif ? 'ENCIF Approved ✓' : 'Pending Approval'}
                  </span>
                </div>

                <div className="p-4 space-y-2">
                  <h3 className="text-sm font-bold text-white leading-snug">{asset.title}</h3>
                  <p className="text-xs text-zinc-400 leading-relaxed">{asset.notes}</p>
                  <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px] text-zinc-300 font-mono">
                    <span className="px-2 py-0.5 rounded bg-[#101014] border border-[#262632]">
                      {asset.aspectRatio}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-[#101014] border border-[#262632]">
                      {asset.resolution}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-[#101014] border border-[#262632]">
                      {asset.fileSizeLabel}
                    </span>
                    {asset.type === 'video' && (
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border ${
                          asset.hasLicensedAudio
                            ? 'bg-[#4ADE80]/15 border-[#4ADE80]/30 text-[#4ADE80]'
                            : 'bg-[#EE4216]/15 border-[#EE4216]/35 text-[#FF8968]'
                        }`}
                      >
                        <Music className="w-3 h-3" />
                        {asset.hasLicensedAudio ? 'Audio OK' : 'No Audio'}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="px-4 py-3 border-t border-[#22222C] flex items-center justify-between">
                <span className="text-[11px] text-zinc-500 truncate max-w-[170px]">
                  {asset.fileName}
                </span>
                <button
                  type="button"
                  onClick={() => onToggleAssetApproval(asset.id)}
                  className={`px-3 py-1 rounded-lg text-[11px] font-bold transition-colors ${
                    asset.approvedByEncif
                      ? 'bg-[#20202A] hover:bg-[#2B2B38] text-zinc-300'
                      : 'bg-[#4ADE80] hover:bg-[#3BD070] text-[#09090B]'
                  }`}
                >
                  {asset.approvedByEncif ? 'Revoke' : 'Approve for Bank'}
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Section 2: Client Workspaces & £400 / £550 Service Configurations */}
      <div className="rounded-[24px] bg-[#111115] border border-[#22222B] p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <span className="px-2.5 py-0.5 rounded-full bg-[#F5C518]/15 border border-[#F5C518]/35 text-[#F5C518] text-[11px] font-bold">
              £400 & £550 SERVICE CONFIGURATIONS · ENCIF FINAL APPROVAL LOCK
            </span>
            <h2 className="mt-1.5 text-xl font-extrabold text-white flex items-center gap-2">
              <Building2 className="w-5 h-5 text-[#F5C518]" />
              Client Workspace Service Tier Configuration
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Assign each client workspace to Rupa’s £400 Core or £550 Multi-Channel Studio plan. Both packages enforce ENCIF final sign-off before publishing.
            </p>
          </div>

          <button
            type="button"
            onClick={() => setShowNewWs((v) => !v)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1A1A22] hover:bg-[#242430] border border-[#2E2E3B] text-xs font-bold text-white"
          >
            <Plus className="w-3.5 h-3.5 text-[#4ADE80]" />
            New Client Workspace
          </button>
        </div>

        {showNewWs && (
          <form
            onSubmit={submitNewWorkspace}
            className="rounded-2xl bg-[#17171F] border border-[#EE4216]/45 p-4 grid grid-cols-1 md:grid-cols-4 gap-3 items-end"
          >
            <div>
              <label className="block text-[10px] font-bold uppercase text-zinc-400 mb-1">
                Client Name
              </label>
              <input
                required
                placeholder="e.g. Northshore Roasters"
                value={newWsName}
                onChange={(e) => setNewWsName(e.target.value)}
                className="w-full rounded-xl bg-[#101014] border border-[#2C2C38] px-3 py-2 text-xs text-white"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase text-zinc-400 mb-1">
                Industry
              </label>
              <input
                placeholder="e.g. Specialty Coffee"
                value={newWsIndustry}
                onChange={(e) => setNewWsIndustry(e.target.value)}
                className="w-full rounded-xl bg-[#101014] border border-[#2C2C38] px-3 py-2 text-xs text-white"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase text-zinc-400 mb-1">
                Service Package
              </label>
              <select
                value={newWsTier}
                onChange={(e) => setNewWsTier(e.target.value as ServiceTierId)}
                className="w-full rounded-xl bg-[#101014] border border-[#2C2C38] px-3 py-2 text-xs text-white"
              >
                <option value="tier_400">£400/mo · Rupa Core</option>
                <option value="tier_550">£550/mo · Rupa Multi-Channel Studio</option>
              </select>
            </div>
            <button
              type="submit"
              className="px-4 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#3BD070] text-[#09090B] text-xs font-extrabold"
            >
              Create Workspace
            </button>
          </form>
        )}

        {/* Side-by-side £400 vs £550 Service Configuration Cards */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {(['tier_400', 'tier_550'] as ServiceTierId[]).map((tid) => {
            const cfg = SERVICE_TIERS[tid];
            const isActive = workspace.tierId === tid;
            return (
              <div
                key={tid}
                className={`rounded-2xl p-5 border transition-all ${
                  isActive
                    ? tid === 'tier_550'
                      ? 'bg-gradient-to-br from-[#EE4216]/20 via-[#16161C] to-[#121216] border-[#EE4216]'
                      : 'bg-[#17171F] border-[#F5C518]'
                    : 'bg-[#15151B] border-[#252530]'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-base font-extrabold text-white">{cfg.name}</h3>
                      {isActive && (
                        <span className="px-2.5 py-0.5 rounded-full bg-[#4ADE80]/20 text-[#4ADE80] text-[10px] font-extrabold">
                          ACTIVE FOR {workspace.name.toUpperCase()}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-zinc-400 mt-1">{cfg.tagline}</p>
                  </div>
                  <div className="text-right shrink-0">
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

                <div className="mt-5 pt-4 border-t border-white/10 flex items-center justify-between gap-3">
                  <span className="text-[11px] text-zinc-400 inline-flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-[#4ADE80]" />
                    ENCIF Final Approval: Mandatory
                  </span>
                  {!isActive ? (
                    <button
                      type="button"
                      onClick={() => onUpdateWorkspaceTier(workspace.id, tid)}
                      className="px-3.5 py-2 rounded-xl bg-white hover:bg-zinc-200 text-[#09090B] text-xs font-extrabold"
                    >
                      Switch {workspace.initials} to £{cfg.monthlyPriceGBP}
                    </button>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-xs font-bold text-[#4ADE80]">
                      <CheckCircle2 className="w-4 h-4" /> Configured
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
