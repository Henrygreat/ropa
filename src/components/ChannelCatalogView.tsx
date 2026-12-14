import React, { useState } from 'react';
import {
  CheckCircle2,
  Code2,
  ExternalLink,
  Plug,
  Plus,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { adapterRegistry } from '../adapters/registry';
import { RupaAppState } from '../data/demoSeed';
import { ConnectedAccount, PlatformId } from '../types/rupa';
import { PlatformBadge, PublishingModePill } from './PlatformGlyph';

interface ChannelCatalogViewProps {
  state: RupaAppState;
  onVerifyConnectAccount: (accountId: string) => void;
  onAddAccountToWorkspace: (platformId: PlatformId, displayName: string, accountType: string) => void;
}

export const ChannelCatalogView: React.FC<ChannelCatalogViewProps> = ({
  state,
  onVerifyConnectAccount,
  onAddAccountToWorkspace,
}) => {
  const workspace = state.workspaces.find((w) => w.id === state.activeWorkspaceId)!;
  const wsAccounts = state.accounts.filter((a) => a.workspaceId === workspace.id);
  const allAdapters = adapterRegistry.listAll();

  const [addingPlatform, setAddingPlatform] = useState<PlatformId | null>(null);
  const [newAccName, setNewAccName] = useState('');
  const [newAccType, setNewAccType] = useState('Secondary Brand Account');

  const handleCreateAccount = (e: React.FormEvent) => {
    e.preventDefault();
    if (!addingPlatform || !newAccName.trim()) return;
    onAddAccountToWorkspace(addingPlatform, newAccName.trim(), newAccType.trim());
    setNewAccName('');
    setAddingPlatform(null);
  };

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="rounded-[22px] bg-[#111115] border border-[#22222B] p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-0.5 rounded-full bg-[#F5C518]/15 border border-[#F5C518]/35 text-[#F5C518] text-[11px] font-bold">
              PLATFORM ADAPTER ARCHITECTURE · 11 CHANNELS
            </span>
          </div>
          <h2 className="mt-1.5 text-xl font-extrabold text-white">
            Channel Catalog & Progressive Live Verification
          </h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            Verify official platform APIs channel-by-channel as credentials arrive. Accounts without auto-publish scopes stay ready for ENCIF manual handoff.
          </p>
        </div>

        <div className="flex items-center gap-3 text-xs">
          <div className="rounded-xl bg-[#16161D] border border-[#252530] px-3.5 py-2">
            <span className="text-zinc-400">Auto-Publish Ready: </span>
            <span className="font-extrabold text-[#4ADE80] tabular-nums">
              {wsAccounts.filter((a) => a.publishingMode === 'auto_publish').length}
            </span>
          </div>
          <div className="rounded-xl bg-[#16161D] border border-[#252530] px-3.5 py-2">
            <span className="text-zinc-400">Manual Handoff: </span>
            <span className="font-extrabold text-[#F5C518] tabular-nums">
              {wsAccounts.filter((a) => a.publishingMode === 'manual_publishing').length}
            </span>
          </div>
        </div>
      </div>

      {/* Add Multi-Account Inline Form */}
      {addingPlatform && (
        <form
          onSubmit={handleCreateAccount}
          className="rounded-2xl bg-[#17171F] border border-[#EE4216]/50 p-4 flex flex-wrap items-end gap-3"
        >
          <div className="flex items-center gap-2 mr-2">
            <PlatformBadge platformId={addingPlatform} size="sm" showName />
          </div>
          <div className="flex-1 min-w-[180px]">
            <label className="block text-[10px] font-bold uppercase text-zinc-400 mb-1">
              Account Display Name (Multi-account per platform)
            </label>
            <input
              required
              placeholder="e.g. Regional UK Page or Founder Handle"
              value={newAccName}
              onChange={(e) => setNewAccName(e.target.value)}
              className="w-full rounded-xl bg-[#101014] border border-[#2B2B38] px-3 py-2 text-xs text-white"
            />
          </div>
          <div className="w-52">
            <label className="block text-[10px] font-bold uppercase text-zinc-400 mb-1">
              Account Type
            </label>
            <input
              value={newAccType}
              onChange={(e) => setNewAccType(e.target.value)}
              className="w-full rounded-xl bg-[#101014] border border-[#2B2B38] px-3 py-2 text-xs text-white"
            />
          </div>
          <button
            type="submit"
            className="px-4 py-2 rounded-xl bg-[#EE4216] hover:bg-[#FF5226] text-white text-xs font-extrabold"
          >
            Add Account
          </button>
          <button
            type="button"
            onClick={() => setAddingPlatform(null)}
            className="px-3 py-2 rounded-xl bg-[#22222C] text-zinc-300 text-xs font-bold"
          >
            Cancel
          </button>
        </form>
      )}

      {/* 11-Channel Adapter Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {allAdapters.map((adapter) => {
          const matchingAccounts: ConnectedAccount[] = wsAccounts.filter(
            (a) => a.platformId === adapter.id
          );

          return (
            <div
              key={adapter.id}
              className="rounded-[22px] bg-[#111115] border border-[#22222B] p-5 flex flex-col justify-between gap-4"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <PlatformBadge platformId={adapter.id} size="md" />
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-sm font-extrabold text-white">{adapter.name}</h3>
                        {adapter.category === 'primary_demo' && (
                          <span className="px-2 py-0.5 rounded-full bg-[#EE4216]/20 text-[#FF7652] text-[10px] font-bold">
                            Milestone Demo
                          </span>
                        )}
                        {adapter.optionalBusinessChannel && (
                          <span className="px-2 py-0.5 rounded-full bg-[#4ADE80]/15 text-[#4ADE80] text-[10px] font-bold">
                            Optional Business
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-zinc-400 mt-0.5">{adapter.tagline}</p>
                    </div>
                  </div>
                </div>

                {/* Official Docs & Scopes */}
                <div className="mt-3.5 rounded-xl bg-[#16161C] border border-[#24242F] p-3 space-y-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-zinc-300">
                      {adapter.apiProviderLabel}
                    </span>
                    <a
                      href={adapter.officialDocsUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[#F5C518] hover:underline font-semibold"
                    >
                      Docs <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {adapter.requiredOAuthScopes.map((scope) => (
                      <span
                        key={scope}
                        className="px-1.5 py-0.5 rounded bg-[#101014] border border-[#262632] text-[10px] font-mono text-zinc-400"
                      >
                        {scope.replace('https://www.googleapis.com/auth/', '')}
                      </span>
                    ))}
                  </div>
                  <div className="flex items-center gap-3 text-[10px] text-zinc-400 pt-1">
                    <span>
                      Comments API:{' '}
                      <strong className={adapter.supportsCommentsApi ? 'text-[#4ADE80]' : 'text-zinc-500'}>
                        {adapter.supportsCommentsApi ? 'Yes' : 'Manual'}
                      </strong>
                    </span>
                    <span>·</span>
                    <span>
                      Inbox API:{' '}
                      <strong className={adapter.supportsInboxApi ? 'text-[#4ADE80]' : 'text-zinc-500'}>
                        {adapter.supportsInboxApi ? 'Yes' : 'Native Link'}
                      </strong>
                    </span>
                  </div>
                </div>

                {/* Workspace Accounts for this Channel */}
                <div className="mt-3.5 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                      {workspace.name} Accounts ({matchingAccounts.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setAddingPlatform(adapter.id);
                        setNewAccName(`${workspace.name} ${adapter.name}`);
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-bold text-zinc-300 hover:text-white"
                    >
                      <Plus className="w-3 h-3" /> Add Account
                    </button>
                  </div>

                  {matchingAccounts.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-[#2C2C38] p-3 text-center">
                      <p className="text-[11px] text-zinc-400">
                        No {adapter.name} account linked in {workspace.name}.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setAddingPlatform(adapter.id);
                          setNewAccName(`${workspace.name} ${adapter.name}`);
                        }}
                        className="mt-1.5 text-[11px] font-bold text-[#F5C518] hover:underline"
                      >
                        + Prepare Manual / Connect Account
                      </button>
                    </div>
                  ) : (
                    matchingAccounts.map((acc) => (
                      <div
                        key={acc.id}
                        className="rounded-xl bg-[#17171E] border border-[#262632] p-3 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-white truncate">
                              {acc.displayName}
                            </p>
                            <p className="text-[10px] text-zinc-400 truncate">
                              {acc.accountType} · {acc.handle}
                            </p>
                          </div>
                          <PublishingModePill mode={acc.publishingMode} compact />
                        </div>

                        <p className="text-[11px] text-zinc-400 leading-snug">
                          {acc.connectionNote}
                        </p>

                        {acc.publishingMode !== 'auto_publish' && (
                          <button
                            type="button"
                            onClick={() => onVerifyConnectAccount(acc.id)}
                            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#22222E] hover:bg-[#2C2C3C] border border-[#323244] text-[11px] font-bold text-white"
                          >
                            <Plug className="w-3 h-3 text-[#4ADE80]" />
                            {adapter.supportsAutoPublishGlobally
                              ? 'Verify Credentials & Enable Auto-Publish'
                              : 'Connect Profile (Manual Handoff Only)'}
                          </button>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="pt-3 border-t border-[#1E1E26] flex items-center justify-between text-[11px] text-zinc-500">
                <span>
                  {adapter.defaultFormats.length} supported format
                  {adapter.defaultFormats.length === 1 ? '' : 's'}
                </span>
                <span className="inline-flex items-center gap-1 text-zinc-300 font-semibold">
                  <ShieldCheck className="w-3.5 h-3.5 text-[#4ADE80]" />
                  Adapter Active
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Adapter Architecture Extensibility Card */}
      <div className="rounded-[22px] bg-[#111115] border border-[#22222B] p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#EE4216]/15 border border-[#EE4216]/35 flex items-center justify-center text-[#EE4216] shrink-0">
            <Code2 className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
              Extensible Platform Adapter Registry
              <Sparkles className="w-3.5 h-3.5 text-[#F5C518]" />
            </h3>
            <p className="text-xs text-zinc-400 mt-1 max-w-3xl leading-relaxed">
              Every social network implements the standardized <code className="text-zinc-200 font-mono">PlatformAdapter</code> interface (<code className="text-zinc-200 font-mono">getAvailableFormats</code>, <code className="text-zinc-200 font-mono">generateDraft</code>, <code className="text-zinc-200 font-mono">validateVariant</code>, <code className="text-zinc-200 font-mono">getEffectivePublishingMode</code>) registered inside <code className="text-zinc-200 font-mono">src/adapters/registry.ts</code>. ENCIF can add future networks without rebuilding the composer, calendar, or publishing queue.
            </p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#4ADE80]/15 border border-[#4ADE80]/30 text-[#4ADE80] text-xs font-bold shrink-0">
          <CheckCircle2 className="w-3.5 h-3.5" />
          Zero-Refactor Extensible
        </span>
      </div>
    </div>
  );
};
