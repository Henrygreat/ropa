import React from 'react';
import { adapterRegistry } from '../adapters/registry';
import { PlatformId, PublishingMode, VariantStatus } from '../types/rupa';

export const PlatformBadge: React.FC<{
  platformId: PlatformId;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  showName?: boolean;
}> = ({ platformId, size = 'md', showName = false }) => {
  const adapter = adapterRegistry.get(platformId);
  const sizeClass =
    size === 'xs'
      ? 'w-5 h-5 text-[9px]'
      : size === 'sm'
      ? 'w-7 h-7 text-[11px]'
      : size === 'lg'
      ? 'w-10 h-10 text-sm'
      : 'w-8 h-8 text-xs';

  const isLightBg = platformId === 'snapchat' || platformId === 'x' || platformId === 'threads';

  return (
    <span className="inline-flex items-center gap-2 shrink-0">
      <span
        className={`${sizeClass} rounded-full flex items-center justify-center font-extrabold tracking-tight border border-white/15 shadow-sm`}
        style={{
          backgroundColor: adapter.brandColor,
          color: isLightBg ? '#09090B' : '#FFFFFF',
        }}
        title={adapter.name}
      >
        {adapter.badgeText}
      </span>
      {showName && (
        <span className="text-sm font-semibold text-zinc-100">{adapter.name}</span>
      )}
    </span>
  );
};

export const PublishingModePill: React.FC<{ mode: PublishingMode; compact?: boolean }> = ({
  mode,
  compact = false,
}) => {
  if (mode === 'auto_publish') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#4ADE80]/15 text-[#4ADE80] border border-[#4ADE80]/30">
        <span className="w-1.5 h-1.5 rounded-full bg-[#4ADE80]" />
        {compact ? 'Auto' : 'Auto-Publish'}
      </span>
    );
  }
  if (mode === 'manual_publishing') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#F5C518]/15 text-[#F5C518] border border-[#F5C518]/30">
        <span className="w-1.5 h-1.5 rounded-full bg-[#F5C518]" />
        {compact ? 'Manual' : 'Manual Publishing'}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-zinc-800 text-zinc-300 border border-zinc-700">
      <span className="w-1.5 h-1.5 rounded-full bg-zinc-500" />
      {compact ? 'Connect' : 'Connection Required'}
    </span>
  );
};

export const VariantStatusPill: React.FC<{ status: VariantStatus }> = ({ status }) => {
  const styles: Record<VariantStatus, { label: string; cls: string }> = {
    draft: {
      label: 'Draft',
      cls: 'bg-zinc-800 text-zinc-300 border-zinc-700',
    },
    needs_production: {
      label: 'Needs Production',
      cls: 'bg-[#EE4216]/20 text-[#FF7652] border-[#EE4216]/40',
    },
    pending_encif_approval: {
      label: 'Pending ENCIF Approval',
      cls: 'bg-[#F5C518]/15 text-[#F5C518] border-[#F5C518]/35',
    },
    encif_approved: {
      label: 'ENCIF Approved',
      cls: 'bg-[#4ADE80]/15 text-[#4ADE80] border-[#4ADE80]/30',
    },
    scheduled: {
      label: 'Queued · Approved',
      cls: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
    },
    publishing: {
      label: 'Publishing…',
      cls: 'bg-sky-500/20 text-sky-200 border-sky-400/40',
    },
    published_auto: {
      label: 'Published (Auto)',
      cls: 'bg-[#4ADE80]/20 text-[#4ADE80] border-[#4ADE80]/40',
    },
    manual_handoff_ready: {
      label: 'Manual Handoff Ready',
      cls: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
    },
    published_manual: {
      label: 'Published (Manual)',
      cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
    },
    failed: {
      label: 'Failed · Retry Safe',
      cls: 'bg-rose-500/20 text-rose-300 border-rose-500/40',
    },
  };

  const cfg = styles[status];
  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border whitespace-nowrap ${cfg.cls}`}
    >
      {cfg.label}
    </span>
  );
};
