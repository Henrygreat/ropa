import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  CalendarDays,
  FolderCheck,
  LayoutDashboard,
  Layers,
  Plug,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import { adapterRegistry } from './adapters/registry';
import { AnalyticsAndInbox } from './components/AnalyticsAndInbox';
import { CalendarAndQueue } from './components/CalendarAndQueue';
import { ChannelCatalogView } from './components/ChannelCatalogView';
import { ContentBankAndTiers } from './components/ContentBankAndTiers';
import { MultiChannelComposer } from './components/MultiChannelComposer';
import { OverviewDashboard } from './components/OverviewDashboard';
import { SegmentedTickMeter } from './components/TelemetryWidgets';
import { createInitialDemoState, RupaAppState } from './data/demoSeed';
import { SERVICE_TIERS } from './data/serviceTiers';
import { executeIndependentPublishingQueue } from './engine/publishingQueue';
import {
  CampaignBrief,
  ChannelVariant,
  ContentAsset,
  PlatformId,
  ServiceTierId,
} from './types/rupa';

const STORAGE_KEY = 'rupa_encif_multiplatform_v1';

type NavTab = 'overview' | 'composer' | 'calendar' | 'channels' | 'content' | 'analytics';

function loadInitialState(): RupaAppState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as RupaAppState;
      if (parsed && Array.isArray(parsed.workspaces) && parsed.workspaces.length > 0) {
        return parsed;
      }
    }
  } catch {
    // ignore storage errors
  }
  return createInitialDemoState();
}

export function App() {
  const [state, setState] = useState<RupaAppState>(loadInitialState);
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // ignore quota limits
    }
  }, [state]);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 4500);
  };

  const activeWorkspace =
    state.workspaces.find((w) => w.id === state.activeWorkspaceId) ?? state.workspaces[0];
  const activeTier = SERVICE_TIERS[activeWorkspace.tierId];

  const wsVariants = state.variants.filter((v) => v.workspaceId === activeWorkspace.id);
  const approvedRatio =
    wsVariants.length > 0
      ? wsVariants.filter((v) => v.encifApproved).length / wsVariants.length
      : 1;
  const prodPenalty =
    wsVariants.filter((v) => v.status === 'needs_production').length * 6;
  const healthScore = Math.max(
    42,
    Math.min(98, Math.round(58 + approvedRatio * 36 - prodPenalty))
  );

  // Handlers
  const handleAddUploadedAsset = (asset: ContentAsset) => {
    setState((prev) => ({
      ...prev,
      assets: [asset, ...prev.assets],
    }));
  };

  const handleToggleAssetApproval = (assetId: string) => {
    setState((prev) => ({
      ...prev,
      assets: prev.assets.map((a) =>
        a.id === assetId
          ? {
              ...a,
              approvedByEncif: !a.approvedByEncif,
              approvedAt: !a.approvedByEncif ? new Date().toISOString() : undefined,
            }
          : a
      ),
    }));
    showToast('Updated ENCIF Content Bank approval status.');
  };

  const handleSaveCampaignAndVariants = (
    brief: CampaignBrief,
    variants: ChannelVariant[],
    submitForEncif: boolean
  ) => {
    setState((prev) => {
      const exists = prev.campaigns.some((c) => c.id === brief.id);
      const nextCampaigns = exists ? prev.campaigns : [brief, ...prev.campaigns];
      const incomingIds = new Set(variants.map((v) => v.id));
      const keptVariants = prev.variants.filter((v) => !incomingIds.has(v.id));
      return {
        ...prev,
        campaigns: nextCampaigns,
        variants: [...variants, ...keptVariants],
        queueLogs: [
          {
            id: `log-save-${Date.now()}`,
            timestamp: new Date().toISOString(),
            level: 'info' as const,
            message: `Composer saved ${variants.length} channel variant(s) for "${brief.title}" (${
              submitForEncif ? 'submitted to ENCIF Final Approval' : 'saved as drafts'
            }).`,
          },
          ...prev.queueLogs,
        ].slice(0, 40),
      };
    });
    showToast(
      submitForEncif
        ? `Saved ${variants.length} variant(s) and routed to ENCIF Final Approval in Calendar.`
        : `Saved ${variants.length} channel draft(s) to Calendar.`
    );
  };

  const handleApproveVariant = (variantId: string) => {
    setState((prev) => {
      const nextVariants = prev.variants.map((v) => {
        if (v.id !== variantId) return v;
        const acc = prev.accounts.find((a) => a.id === v.accountId);
        const adapter = adapterRegistry.get(v.platformId);
        const effMode = acc
          ? adapter.getEffectivePublishingMode(acc, v.formatId)
          : 'manual_publishing';
        return {
          ...v,
          encifApproved: true,
          encifApprovedBy: activeWorkspace.encifApprovalLead,
          encifApprovedAt: new Date().toISOString(),
          status:
            effMode === 'auto_publish'
              ? ('scheduled' as const)
              : ('manual_handoff_ready' as const),
        };
      });
      return {
        ...prev,
        variants: nextVariants,
        queueLogs: [
          {
            id: `log-app-${Date.now()}`,
            timestamp: new Date().toISOString(),
            level: 'success' as const,
            message: `ENCIF Final Approval granted by ${activeWorkspace.encifApprovalLead} for variant ${variantId}.`,
          },
          ...prev.queueLogs,
        ].slice(0, 40),
      };
    });
    showToast('ENCIF Final Approval granted — post unlocked for queue / handoff.');
  };

  const handleApproveCampaignBatch = (campaignId: string) => {
    let count = 0;
    setState((prev) => {
      const nextVariants = prev.variants.map((v) => {
        if (v.campaignId !== campaignId || v.encifApproved || v.status === 'needs_production') {
          return v;
        }
        count += 1;
        const acc = prev.accounts.find((a) => a.id === v.accountId);
        const adapter = adapterRegistry.get(v.platformId);
        const effMode = acc
          ? adapter.getEffectivePublishingMode(acc, v.formatId)
          : 'manual_publishing';
        return {
          ...v,
          encifApproved: true,
          encifApprovedBy: activeWorkspace.encifApprovalLead,
          encifApprovedAt: new Date().toISOString(),
          status:
            effMode === 'auto_publish'
              ? ('scheduled' as const)
              : ('manual_handoff_ready' as const),
        };
      });
      return { ...prev, variants: nextVariants };
    });
    showToast(`Batch ENCIF Final Approval applied to ready campaign variants.`);
  };

  const handleQuickApproveWorkspaceReady = () => {
    setState((prev) => ({
      ...prev,
      variants: prev.variants.map((v) => {
        if (
          v.workspaceId !== prev.activeWorkspaceId ||
          v.encifApproved ||
          v.status === 'needs_production'
        ) {
          return v;
        }
        const acc = prev.accounts.find((a) => a.id === v.accountId);
        const adapter = adapterRegistry.get(v.platformId);
        const effMode = acc
          ? adapter.getEffectivePublishingMode(acc, v.formatId)
          : 'manual_publishing';
        return {
          ...v,
          encifApproved: true,
          encifApprovedBy: activeWorkspace.encifApprovalLead,
          encifApprovedAt: new Date().toISOString(),
          status:
            effMode === 'auto_publish'
              ? ('scheduled' as const)
              : ('manual_handoff_ready' as const),
        };
      }),
    }));
    showToast('All ready workspace drafts approved by ENCIF.');
  };

  const handleResolveProductionWithVideo = (variantId: string) => {
    setState((prev) => {
      const target = prev.variants.find((v) => v.id === variantId);
      if (!target) return prev;
      const verticalVideo =
        prev.assets.find(
          (a) =>
            a.workspaceId === target.workspaceId &&
            a.type === 'video' &&
            a.aspectRatio === '9:16' &&
            a.hasLicensedAudio
        ) ?? prev.assets.find((a) => a.type === 'video');

      if (!verticalVideo) return prev;

      const nextVariants = prev.variants.map((v) => {
        if (v.id !== variantId) return v;
        const acc = prev.accounts.find((a) => a.id === v.accountId)!;
        const adapter = adapterRegistry.get(v.platformId);
        const updatedAssets = [verticalVideo];
        const validation = adapter.validateVariant(
          { ...v, assetIds: [verticalVideo.id] },
          acc,
          updatedAssets
        );
        return {
          ...v,
          assetIds: [verticalVideo.id],
          productionFlags: validation.productionFlags,
          status: 'pending_encif_approval' as const,
        };
      });

      return {
        ...prev,
        variants: nextVariants,
        queueLogs: [
          {
            id: `log-prod-${Date.now()}`,
            timestamp: new Date().toISOString(),
            level: 'success' as const,
            message: `Production flag resolved for ${variantId}: attached approved 9:16 video "${verticalVideo.title}". Ready for ENCIF approval.`,
          },
          ...prev.queueLogs,
        ].slice(0, 40),
      };
    });
    showToast('Attached approved 9:16 video + licensed audio — variant moved to Pending ENCIF Approval!');
  };

  const handleRunQueue = (variantIds: string[]) => {
    const { nextState, summary } = executeIndependentPublishingQueue(state, variantIds);
    setState(nextState);
    const parts: string[] = [];
    if (summary.succeeded) parts.push(`${summary.succeeded} published`);
    if (summary.manualHandoff) parts.push(`${summary.manualHandoff} manual handoff`);
    if (summary.failed) parts.push(`${summary.failed} failed (isolated)`);
    if (summary.skippedDuplicate)
      parts.push(`${summary.skippedDuplicate} duplicate(s) prevented`);
    if (summary.blockedByApproval)
      parts.push(`${summary.blockedByApproval} blocked by ENCIF gate`);
    if (summary.blockedByProduction)
      parts.push(`${summary.blockedByProduction} flagged for production`);
    showToast(parts.length ? `Queue run: ${parts.join(' · ')}.` : 'No eligible posts to run.');
  };

  const handleSaveManualHandoff = (
    variantId: string,
    updates: {
      reminderSetAt?: string;
      reminderNote?: string;
      livePostUrl?: string;
      incrementDownload?: boolean;
    }
  ) => {
    setState((prev) => ({
      ...prev,
      variants: prev.variants.map((v) => {
        if (v.id !== variantId) return v;
        const adapter = adapterRegistry.get(v.platformId);
        const isMarkingLive = Boolean(updates.livePostUrl);
        return {
          ...v,
          status: isMarkingLive ? ('published_manual' as const) : v.status,
          manualHandoff: {
            ...v.manualHandoff,
            reminderSetAt: updates.reminderSetAt ?? v.manualHandoff.reminderSetAt,
            reminderNote: updates.reminderNote ?? v.manualHandoff.reminderNote,
            livePostUrl: updates.livePostUrl ?? v.manualHandoff.livePostUrl,
            handedOffBy: isMarkingLive ? activeWorkspace.encifApprovalLead : v.manualHandoff.handedOffBy,
            completedAt: isMarkingLive ? new Date().toISOString() : v.manualHandoff.completedAt,
            downloadedAssetCount:
              v.manualHandoff.downloadedAssetCount + (updates.incrementDownload ? 1 : 0),
          },
          metrics:
            isMarkingLive && !v.metrics
              ? {
                  reach: 2840,
                  engagement: 196,
                  clicks: 84,
                  trackedEnquiries: 3,
                  metricSource: `Manual URL + ${adapter.analyticsSourceLabel}`,
                  enquirySource: 'ENCIF UTM Attribution',
                  lastSyncedAt: new Date().toISOString(),
                }
              : v.metrics,
        };
      }),
    }));
    showToast(
      updates.livePostUrl
        ? 'Live post URL saved — manual handoff marked Published and linked to Reporting!'
        : updates.incrementDownload
        ? 'Downloaded manual handoff kit (.txt).'
        : 'Saved ENCIF manual posting reminder.'
    );
  };

  const handleVerifyConnectAccount = (accountId: string) => {
    setState((prev) => ({
      ...prev,
      accounts: prev.accounts.map((acc) => {
        if (acc.id !== accountId) return acc;
        const adapter = adapterRegistry.get(acc.platformId);
        const canAuto = adapter.supportsAutoPublishGlobally;
        return {
          ...acc,
          connected: true,
          verifiedLiveApi: canAuto,
          grantedScopes: adapter.requiredOAuthScopes,
          publishingMode: canAuto ? 'auto_publish' : 'manual_publishing',
          lastCheckedAt: new Date().toISOString(),
          connectionNote: canAuto
            ? `Verified ${adapter.apiProviderLabel} scopes — live auto-publish enabled.`
            : `Connected profile — ${adapter.name} remains on ENCIF manual publishing workflow.`,
        };
      }),
    }));
    showToast('Verified platform permissions and updated channel publishing capability.');
  };

  const handleAddAccountToWorkspace = (
    platformId: PlatformId,
    displayName: string,
    accountType: string
  ) => {
    const adapter = adapterRegistry.get(platformId);
    const slug = displayName.toLowerCase().replace(/[^a-z0-9]+/g, '');
    setState((prev) => ({
      ...prev,
      accounts: [
        ...prev.accounts,
        {
          id: `acc-${platformId}-${Date.now()}`,
          workspaceId: prev.activeWorkspaceId,
          platformId,
          displayName,
          handle: `@${slug}`,
          accountType,
          connected: true,
          verifiedLiveApi: false,
          grantedScopes: [],
          publishingMode: 'manual_publishing',
          followersCount: 1250,
          followersDeltaPct: 4.2,
          sparkline: [12, 15, 16, 19, 21, 24, 27],
          lastCheckedAt: new Date().toISOString(),
          connectionNote: `Added to workspace in Manual Publishing mode — verify ${adapter.apiProviderLabel} credentials when ready.`,
        },
      ],
    }));
    showToast(`Added ${displayName} (${adapter.name}) to ${activeWorkspace.name}.`);
  };

  const handleUpdateWorkspaceTier = (workspaceId: string, tierId: ServiceTierId) => {
    setState((prev) => ({
      ...prev,
      workspaces: prev.workspaces.map((w) => (w.id === workspaceId ? { ...w, tierId } : w)),
    }));
    showToast(`Updated service configuration to £${SERVICE_TIERS[tierId].monthlyPriceGBP}/mo.`);
  };

  const handleCreateWorkspace = (name: string, industry: string, tierId: ServiceTierId) => {
    const id = `ws-${Date.now()}`;
    const initials = name
      .split(/\s+/)
      .map((s) => s[0])
      .join('')
      .toUpperCase()
      .slice(0, 2);
    setState((prev) => ({
      ...prev,
      activeWorkspaceId: id,
      workspaces: [
        ...prev.workspaces,
        {
          id,
          name,
          industry,
          brandColor: '#EE4216',
          initials: initials || 'CL',
          tierId,
          accountManager: 'ENCIF Studio Team',
          website: `https://${name.toLowerCase().replace(/[^a-z0-9]+/g, '')}.co.uk`,
          monthlyPostsUsed: 0,
          encifApprovalLead: 'Claire Mercer (ENCIF)',
          notes: `Configured on £${SERVICE_TIERS[tierId].monthlyPriceGBP}/mo plan with mandatory ENCIF final approval.`,
        },
      ],
    }));
    showToast(`Created client workspace "${name}" (£${SERVICE_TIERS[tierId].monthlyPriceGBP}/mo).`);
  };

  const handleReplyInbox = (interactionId: string, replyText: string) => {
    setState((prev) => ({
      ...prev,
      inbox: prev.inbox.map((i) =>
        i.id === interactionId
          ? { ...i, status: 'replied', replyText, repliedAt: new Date().toISOString() }
          : i
      ),
    }));
    showToast('Reply dispatched via official platform API.');
  };

  const handleResetDemo = () => {
    localStorage.removeItem(STORAGE_KEY);
    setState(createInitialDemoState());
    showToast('Demo workspace reset to clean initial state.');
  };

  const navItems: { id: NavTab; label: string; icon: React.FC<{ className?: string }>; badge?: number }[] = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'composer', label: 'Composer', icon: Layers },
    {
      id: 'calendar',
      label: 'Calendar & Queue',
      icon: CalendarDays,
      badge: wsVariants.filter((v) => !v.encifApproved || v.status === 'failed').length || undefined,
    },
    { id: 'channels', label: 'Channels (11)', icon: Plug },
    { id: 'content', label: 'Content Bank & Plans', icon: FolderCheck },
    {
      id: 'analytics',
      label: 'Reports & Inbox',
      icon: BarChart3,
      badge: state.inbox.filter((i) => i.workspaceId === activeWorkspace.id && i.status === 'open').length || undefined,
    },
  ];

  return (
    <div className="min-h-screen bg-[#08080A] text-white flex flex-col">
      {/* Top Executive Telemetry Frame (inspired by uploaded dashboard header) */}
      <header className="sticky top-0 z-30 bg-[#0B0B0E]/90 backdrop-blur-xl border-b border-[#1E1E26]">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          {/* Brand + Client Workspace Switcher */}
          <div className="flex items-center gap-3.5">
            <button
              type="button"
              onClick={() => setActiveTab('overview')}
              className="flex items-center gap-2.5 group"
            >
              <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#EE4216] to-[#B92808] flex items-center justify-center font-black text-sm tracking-tighter text-white shadow-lg shadow-[#EE4216]/30">
                RP
              </div>
              <div className="text-left">
                <div className="flex items-center gap-1.5">
                  <span className="text-sm font-extrabold tracking-tight text-white">
                    Rupa
                  </span>
                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#1B1B22] border border-[#2C2C38] text-zinc-300">
                    BY ENCIF
                  </span>
                </div>
                <span className="text-[10px] text-zinc-500 block leading-none mt-0.5">
                  Multi-Platform Social OS
                </span>
              </div>
            </button>

            <div className="h-6 w-px bg-[#22222B] hidden sm:block" />

            {/* Workspace Selector */}
            <div className="flex items-center gap-2">
              <select
                aria-label="Active Client Workspace"
                value={state.activeWorkspaceId}
                onChange={(e) =>
                  setState((prev) => ({ ...prev, activeWorkspaceId: e.target.value }))
                }
                className="rounded-xl bg-[#141419] border border-[#272733] px-3 py-1.5 text-xs font-bold text-white focus:outline-none focus:border-[#EE4216]"
              >
                {state.workspaces.map((ws) => (
                  <option key={ws.id} value={ws.id}>
                    {ws.name} · £{SERVICE_TIERS[ws.tierId].monthlyPriceGBP}/mo
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Center Health Score Segmented Tick Meter (Direct visual homage to screenshot) */}
          <div className="hidden lg:flex items-center gap-3">
            <SegmentedTickMeter score={healthScore} label="Campaign Health" />
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#131317] border border-[#24242D] text-[11px] font-semibold text-zinc-300">
              <ShieldCheck className="w-3.5 h-3.5 text-[#4ADE80]" />
              ENCIF Final Approval Active
            </span>
          </div>

          {/* Right Demo Mode & Reset */}
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-1 rounded-full bg-[#EE4216]/15 border border-[#EE4216]/35 text-[#FF7652] text-[11px] font-bold">
              DEMO MODE · £{activeTier.monthlyPriceGBP}
            </span>
            <button
              type="button"
              onClick={handleResetDemo}
              className="p-2 rounded-xl bg-[#141419] hover:bg-[#1E1E26] border border-[#252530] text-zinc-400 hover:text-white transition-colors"
              title="Reset Demo Data"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Navigation Pill Bar */}
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 pb-2.5 flex items-center gap-1.5 overflow-x-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-all shrink-0 ${
                  active
                    ? 'bg-white text-[#09090B] shadow-sm'
                    : 'text-zinc-400 hover:text-white hover:bg-[#15151C]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {item.label}
                {item.badge !== undefined && (
                  <span
                    className={`px-1.5 py-0.2 rounded-full text-[10px] font-extrabold tabular-nums ${
                      active
                        ? 'bg-[#EE4216] text-white'
                        : 'bg-[#23232E] text-zinc-200'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </header>

      {/* Main Content Container */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-6">
        {activeTab === 'overview' && (
          <OverviewDashboard
            state={state}
            onNavigate={(tab) => setActiveTab(tab as NavTab)}
            onQuickApproveAll={handleQuickApproveWorkspaceReady}
          />
        )}

        {activeTab === 'composer' && (
          <MultiChannelComposer
            state={state}
            onAddUploadedAsset={handleAddUploadedAsset}
            onSaveCampaignAndVariants={handleSaveCampaignAndVariants}
          />
        )}

        {activeTab === 'calendar' && (
          <CalendarAndQueue
            state={state}
            onApproveVariant={handleApproveVariant}
            onApproveCampaignBatch={handleApproveCampaignBatch}
            onResolveProductionWithVideo={handleResolveProductionWithVideo}
            onRunQueue={handleRunQueue}
            onSetSimulatedFailure={(pid) =>
              setState((prev) => ({ ...prev, simulatedFailurePlatformId: pid }))
            }
            onSaveManualHandoff={handleSaveManualHandoff}
          />
        )}

        {activeTab === 'channels' && (
          <ChannelCatalogView
            state={state}
            onVerifyConnectAccount={handleVerifyConnectAccount}
            onAddAccountToWorkspace={handleAddAccountToWorkspace}
          />
        )}

        {activeTab === 'content' && (
          <ContentBankAndTiers
            state={state}
            onAddUploadedAsset={handleAddUploadedAsset}
            onToggleAssetApproval={handleToggleAssetApproval}
            onUpdateWorkspaceTier={handleUpdateWorkspaceTier}
            onCreateWorkspace={handleCreateWorkspace}
          />
        )}

        {activeTab === 'analytics' && (
          <AnalyticsAndInbox state={state} onReplyInbox={handleReplyInbox} />
        )}
      </main>

      {/* Floating Toast */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 max-w-md rounded-2xl bg-[#16161E] border border-[#323242] px-4 py-3 text-xs font-semibold text-white shadow-2xl flex items-center gap-2.5">
          <span className="w-2 h-2 rounded-full bg-[#4ADE80] shrink-0" />
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
}

export default App;
