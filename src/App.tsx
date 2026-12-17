import React, { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  CalendarDays,
  FolderCheck,
  LayoutDashboard,
  Layers,
  LogOut,
  Plug,
  Settings,
  ShieldCheck,
  Wand2,
} from 'lucide-react';
import {
  apiRequest,
  AuthMeResponse,
  setCsrfToken,
  WorkspaceSnapshot,
} from './api/client';
import { AnalyticsAndInbox } from './components/AnalyticsAndInbox';
import { AuthGate } from './components/AuthGate';
import { CalendarAndQueue } from './components/CalendarAndQueue';
import { ChannelCatalogView } from './components/ChannelCatalogView';
import { ContentBankAndTiers } from './components/ContentBankAndTiers';
import { ContentStudioView } from './components/ContentStudioView';
import { LegalPage } from './components/LegalPage';
import { MultiChannelComposer } from './components/MultiChannelComposer';
import { OAuthConfirmModal } from './components/OAuthConfirmModal';
import { OverviewDashboard } from './components/OverviewDashboard';
import { TeamAccessView } from './components/TeamAccessView';
import { SegmentedTickMeter } from './components/TelemetryWidgets';

type NavTab =
  | 'overview'
  | 'studio'
  | 'composer'
  | 'calendar'
  | 'channels'
  | 'content'
  | 'analytics'
  | 'settings';

export function App() {
  const [pathname, setPathname] = useState<string>(() =>
    window.location.pathname.replace(/\/+$/, '') || '/'
  );
  const [auth, setAuth] = useState<AuthMeResponse | null>(null);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>('');
  const [snapshot, setSnapshot] = useState<WorkspaceSnapshot | null>(null);
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [toast, setToast] = useState<string | null>(null);
  const [loadingSnapshot, setLoadingSnapshot] = useState(false);
  const [pendingOAuthToken, setPendingOAuthToken] = useState<string | null>(null);
  const [focusedCalendarVariantId, setFocusedCalendarVariantId] = useState<string | null>(null);

  const navigatePath = useCallback((nextPath: string) => {
    const normalized = nextPath.replace(/\/+$/, '') || '/';
    if (window.location.pathname !== normalized) {
      window.history.pushState({}, '', normalized);
    }
    setPathname(normalized);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setPathname(window.location.pathname.replace(/\/+$/, '') || '/');
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 5000);
  }, []);

  // Inspect OAuth callback query flags once on load
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const tab = params.get('tab');
    const oauthErr = params.get('oauthError');
    const oauthSelection = params.get('oauthSelection');
    const wsFromCallback = params.get('workspaceId');
    if (tab && ['overview', 'studio', 'composer', 'calendar', 'channels', 'content', 'analytics', 'settings'].includes(tab)) {
      setActiveTab(tab as NavTab);
    }
    if (wsFromCallback) {
      setActiveWorkspaceId(wsFromCallback);
    }
    if (oauthErr) {
      showToast(`Provider OAuth error: ${oauthErr}`);
      window.history.replaceState({}, '', '/');
    } else if (oauthSelection) {
      setPendingOAuthToken(oauthSelection);
      setActiveTab('channels');
      window.history.replaceState({}, '', '/');
    }
  }, [showToast]);

  const refreshAuth = useCallback(async () => {
    const data = await apiRequest<AuthMeResponse>('/api/auth/me');
    if (data.csrfToken) setCsrfToken(data.csrfToken);
    setAuth(data);
    if (data.authenticated && data.workspaces && data.workspaces.length > 0) {
      setActiveWorkspaceId((prev) =>
        prev && data.workspaces!.some((w) => w.id === prev)
          ? prev
          : data.workspaces![0].id
      );
    } else {
      setActiveWorkspaceId('');
      setSnapshot(null);
    }
  }, []);

  const refreshSnapshot = useCallback(async () => {
    if (!activeWorkspaceId) return;
    setLoadingSnapshot(true);
    try {
      const snap = await apiRequest<WorkspaceSnapshot>(
        `/api/workspaces/${activeWorkspaceId}/snapshot`
      );
      setSnapshot(snap);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load workspace.');
    } finally {
      setLoadingSnapshot(false);
    }
  }, [activeWorkspaceId, showToast]);

  useEffect(() => {
    refreshAuth().catch(() => {
      setAuth({ authenticated: false, appEnv: 'production', demoMode: false });
    });
  }, [refreshAuth]);

  useEffect(() => {
    if (auth?.authenticated && activeWorkspaceId) {
      refreshSnapshot();
    }
  }, [auth?.authenticated, activeWorkspaceId, refreshSnapshot]);

  const handleLogout = async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setCsrfToken('');
    setSnapshot(null);
    await refreshAuth();
  };

  // Public legal routes must always render immediately without requiring sign-in
  if (pathname === '/terms') {
    return <LegalPage page="terms" onNavigatePath={navigatePath} />;
  }
  if (pathname === '/privacy') {
    return <LegalPage page="privacy" onNavigatePath={navigatePath} />;
  }

  if (!auth) {
    return (
      <div className="min-h-screen bg-[#08080A] text-zinc-400 flex items-center justify-center text-xs">
        Verifying authenticated session…
      </div>
    );
  }

  if (!auth.authenticated || !auth.user) {
    return <AuthGate onAuthenticated={refreshAuth} onNavigatePath={navigatePath} />;
  }

  const workspaces = auth.workspaces || [];
  const activeWorkspace = workspaces.find((w) => w.id === activeWorkspaceId) ?? workspaces[0];

  const activeVariants = snapshot
    ? snapshot.variants.filter((v) => v.status !== 'ARCHIVED')
    : [];
  const approvedRatio =
    activeVariants.length > 0
      ? activeVariants.filter(
          (v) => v.encifApproved && v.approvedVersion === v.contentVersion
        ).length / activeVariants.length
      : 1;
  const healthScore = Math.max(40, Math.min(100, Math.round(60 + approvedRatio * 40)));

  const navItems: {
    id: NavTab;
    label: string;
    icon: React.FC<{ className?: string }>;
    badge?: number;
  }[] = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'studio', label: 'Content Studio', icon: Wand2 },
    { id: 'composer', label: 'Composer', icon: Layers },
    {
      id: 'calendar',
      label: 'Calendar & Queue',
      icon: CalendarDays,
      badge:
        activeVariants.filter(
          (v) => !v.encifApproved || v.approvedVersion !== v.contentVersion
        ).length || undefined,
    },
    { id: 'channels', label: 'Channels (11)', icon: Plug },
    { id: 'content', label: 'Content Bank & Plans', icon: FolderCheck },
    { id: 'analytics', label: 'Reports & Inbox', icon: BarChart3 },
    { id: 'settings', label: 'Team & Access', icon: Settings },
  ];

  return (
    <div className="min-h-screen bg-[#08080A] text-white flex flex-col">
      <header className="sticky top-0 z-30 bg-[#0B0B0E]/90 backdrop-blur-xl border-b border-[#1E1E26]">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3.5">
            <button
              type="button"
              onClick={() => setActiveTab('overview')}
              className="flex items-center gap-2.5"
            >
              <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#EE4216] to-[#B92808] flex items-center justify-center font-black text-sm text-white shadow-lg shadow-[#EE4216]/30">
                RP
              </div>
              <div className="text-left">
                <div className="flex items-center gap-1.5">
                  <span className="text-sm font-extrabold tracking-tight text-white">Rupa</span>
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

            {workspaces.length > 0 && (
              <select
                aria-label="Active Client Workspace"
                value={activeWorkspace?.id || ''}
                onChange={(e) => setActiveWorkspaceId(e.target.value)}
                className="rounded-xl bg-[#141419] border border-[#272733] px-3 py-1.5 text-xs font-bold text-white"
              >
                {workspaces.map((ws) => (
                  <option key={ws.id} value={ws.id}>
                    {ws.name} · £{ws.tier === 'TIER_550' ? 550 : 400}/mo
                    {ws.isDemo ? ' (Demo)' : ''}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="hidden lg:flex items-center gap-3">
            <SegmentedTickMeter score={healthScore} label="Approval Health" />
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#131317] border border-[#24242D] text-[11px] font-semibold text-zinc-300">
              <ShieldCheck className="w-3.5 h-3.5 text-[#4ADE80]" />
              {snapshot
                ? snapshot.permissions.role.replace(/_/g, ' ')
                : auth.user.systemRole.replace(/_/g, ' ')}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <span className="hidden sm:inline text-xs text-zinc-400">{auth.user.email}</span>
            {auth.demoMode && (
              <span className="px-2.5 py-1 rounded-full bg-sky-500/15 border border-sky-500/35 text-sky-300 text-[10px] font-bold">
                DEMO ENV
              </span>
            )}
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#141419] hover:bg-[#1E1E26] border border-[#252530] text-xs font-bold text-zinc-300 hover:text-white"
            >
              <LogOut className="w-3.5 h-3.5" /> Sign Out
            </button>
          </div>
        </div>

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
                    className={`px-1.5 rounded-full text-[10px] font-extrabold tabular-nums ${
                      active ? 'bg-[#EE4216] text-white' : 'bg-[#23232E] text-zinc-200'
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

      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-6">
        {!activeWorkspace ? (
          <div className="rounded-[24px] bg-[#111115] border border-[#22222B] p-8 max-w-lg mx-auto text-center space-y-4">
            <h2 className="text-lg font-extrabold text-white">No Client Workspaces Yet</h2>
            <p className="text-xs text-zinc-400">
              {auth.user.systemRole === 'ENCIF_ADMIN'
                ? 'Create your first client workspace in PostgreSQL to begin configuring channels, content, and team invitations.'
                : 'You are not assigned to any workspaces yet. Ask an ENCIF admin to send you an invitation.'}
            </p>
            {auth.user.systemRole === 'ENCIF_ADMIN' && (
              <button
                type="button"
                onClick={async () => {
                  const name = window.prompt('Client Workspace Name:');
                  if (!name?.trim()) return;
                  await apiRequest('/api/workspaces', {
                    method: 'POST',
                    body: JSON.stringify({
                      name: name.trim(),
                      industry: 'Client Brand',
                      tier: 'TIER_550',
                    }),
                  });
                  await refreshAuth();
                }}
                className="px-4 py-2.5 rounded-xl bg-[#EE4216] text-white text-xs font-extrabold"
              >
                Create First Client Workspace
              </button>
            )}
          </div>
        ) : !snapshot || loadingSnapshot ? (
          <div className="rounded-[24px] bg-[#111115] border border-[#22222B] p-10 text-center text-xs text-zinc-400">
            Loading workspace data from PostgreSQL…
          </div>
        ) : (
          <>
            {activeTab === 'overview' && (
              <OverviewDashboard
                snapshot={snapshot}
                onNavigate={(t) => setActiveTab(t as NavTab)}
                onRefreshSnapshot={refreshSnapshot}
                onNotify={showToast}
              />
            )}

            {activeTab === 'studio' && (
              <ContentStudioView
                snapshot={snapshot}
                onRefreshSnapshot={refreshSnapshot}
                onNotify={showToast}
                onNavigate={(t) => setActiveTab(t as NavTab)}
              />
            )}

            {activeTab === 'composer' && (
              <MultiChannelComposer
                snapshot={snapshot}
                onRefreshSnapshot={refreshSnapshot}
                onNotify={showToast}
                onNavigate={(t) => setActiveTab(t as NavTab)}
              />
            )}

            {activeTab === 'calendar' && (
              <CalendarAndQueue
                snapshot={snapshot}
                initialSelectedVariantId={focusedCalendarVariantId}
                onClearInitialVariant={() => setFocusedCalendarVariantId(null)}
                onRefreshSnapshot={refreshSnapshot}
                onNotify={showToast}
              />
            )}

            {activeTab === 'channels' && (
              <ChannelCatalogView
                workspaceId={snapshot.workspace.id}
                workspaceName={snapshot.workspace.name}
                permissions={snapshot.permissions}
                onRefreshSnapshot={refreshSnapshot}
                onNotify={showToast}
              />
            )}

            {activeTab === 'content' && (
              <ContentBankAndTiers
                snapshot={snapshot}
                isSystemAdmin={auth.user.systemRole === 'ENCIF_ADMIN'}
                onRefreshAll={async () => {
                  await refreshAuth();
                  await refreshSnapshot();
                }}
                onSelectWorkspace={setActiveWorkspaceId}
                onNavigate={(t) => setActiveTab(t as NavTab)}
                onOpenVariantInCalendar={(variantId) => {
                  setFocusedCalendarVariantId(variantId);
                  setActiveTab('calendar');
                }}
                onNotify={showToast}
              />
            )}

            {activeTab === 'analytics' && (
              <AnalyticsAndInbox
                snapshot={snapshot}
                onRefreshSnapshot={refreshSnapshot}
                onNavigate={(t) => setActiveTab(t as NavTab)}
                onNotify={showToast}
              />
            )}

            {activeTab === 'settings' && (
              <TeamAccessView
                workspaceId={snapshot.workspace.id}
                workspaceName={snapshot.workspace.name}
                permissions={snapshot.permissions}
                onNotify={showToast}
              />
            )}
          </>
        )}
      </main>

      {pendingOAuthToken && (
        <OAuthConfirmModal
          selectionToken={pendingOAuthToken}
          onClose={() => setPendingOAuthToken(null)}
          onError={(msg) => showToast(msg)}
          onConfirmed={async (providerName, displayName, wsId) => {
            setPendingOAuthToken(null);
            setActiveWorkspaceId(wsId);
            showToast(
              `Confirmed and saved ${providerName} destination "${displayName}". Auto-publish remains OFF until enabled by ENCIF admin.`
            );
            await refreshSnapshot();
          }}
        />
      )}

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
