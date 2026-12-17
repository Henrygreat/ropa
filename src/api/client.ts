export type SystemRole = 'ENCIF_ADMIN' | 'STANDARD';
export type WorkspaceRole = 'ENCIF_ADMIN' | 'ACCOUNT_MANAGER' | 'CLIENT_REVIEWER';
export type ConnectionState = 'DEMO' | 'DISCONNECTED' | 'CONNECTED' | 'MANUAL_ONLY';

export interface EffectivePermissions {
  role: WorkspaceRole;
  isSystemAdmin: boolean;
  canFinalApprove: boolean;
  canPublish: boolean;
  capabilities: Record<string, boolean>;
}

export interface ConfirmedWorkspaceEvent {
  id: string;
  title: string;
  dateIso: string;
  timeLabel?: string;
  location?: string;
  notes?: string;
}

export interface ApiWorkspaceSummary {
  id: string;
  name: string;
  industry: string;
  website: string | null;
  timezone: string;
  spellingLocale: string;
  logoAssetId: string | null;
  brandPrimaryColor: string;
  brandSecondaryColor: string;
  brandTone: string | null;
  brandAudience: string | null;
  brandLocation: string | null;
  approvedFacts: string[];
  examplePosts: string[];
  confirmedEvents: ConfirmedWorkspaceEvent[];
  tier: 'TIER_400' | 'TIER_550';
  monthlyPostAllowance: number;
  encifApprovalMandatory: boolean;
  encifApprovalLead: string;
  isDemo: boolean;
  permissions: EffectivePermissions;
}

export interface AuthMeResponse {
  authenticated: boolean;
  appEnv: string;
  demoMode: boolean;
  csrfToken?: string;
  user?: {
    id: string;
    email: string;
    name: string;
    systemRole: SystemRole;
  };
  workspaces?: ApiWorkspaceSummary[];
}

export interface ApiAccount {
  id: string;
  workspaceId: string;
  platformId: string;
  displayName: string;
  handle: string;
  accountType: string;
  connected: boolean;
  verifiedLiveApi: boolean;
  publishingMode: string;
  connectionState: ConnectionState;
  externalAccountId: string | null;
  autoPublishEnabled: boolean;
  isTestAccount: boolean;
  grantedScopes: string[];
  blockerReason: string | null;
  tokenExpiresAt: string | null;
  lastVerifiedAt: string | null;
  eligibility: {
    eligibleForAutoPublish: boolean;
    statusLabel: string;
    reasons: string[];
  };
  insightsEligibility?: {
    supported: boolean;
    eligibleForInsights: boolean;
    missingPermissions: string[];
    needsReconnect: boolean;
    reason: string | null;
  };
}

export interface ApiChannelStatus {
  platformId: string;
  slug: string;
  name: string;
  supportsOAuthFlow: boolean;
  requiresPkce: boolean;
  supportsMultipleDestinations: boolean;
  multiDestinationNote: string;
  configured: boolean;
  missingEnvVars: string[];
  callbackUrl: string;
  blockerReason: string | null;
  requiredReadScopes: string[];
  requiredPublishScopes: string[];
  requiredInsightsScopes?: string[];
  officialDocsUrl: string;
  accountRequirementNote: string;
  accounts: ApiAccount[];
}

export interface PendingOAuthCandidate {
  externalAccountId: string;
  displayName: string;
  handle: string;
  accountType: string;
  linkedContext: string | null;
  grantedScopes: string[];
  blockerReason: string | null;
}

export interface PendingOAuthSelectionResponse {
  provider: string;
  providerName: string;
  workspaceId: string;
  workspaceName: string;
  mode: 'select_multiple' | 'confirm_single';
  expiresAt: string;
  candidates: PendingOAuthCandidate[];
}

export interface ApiAsset {
  id: string;
  workspaceId: string;
  title: string;
  mediaType: 'IMAGE' | 'VIDEO' | 'CAROUSEL' | 'AUDIO' | 'DOCUMENT';
  aspectRatio: string;
  resolution: string;
  durationSec: number | null;
  hasLicensedAudio: boolean;
  storageBackend?: 'LOCAL' | 'R2';
  storageKey?: string;
  storageStatus?: 'AVAILABLE' | 'MISSING_REPLACEMENT_REQUIRED';
  fileName: string;
  mimeType: string | null;
  sizeBytes: number | null;
  approvedByEncif: boolean;
  approvedAt: string | null;
  tags: string[];
  notes: string | null;
  downloadUrl: string;
  createdAt: string;
}

export interface ApiVariantComment {
  id: string;
  variantId: string;
  kind: 'COMMENT' | 'CHANGE_REQUEST' | 'APPROVAL_AUDIT';
  body: string;
  createdAt: string;
  author: {
    id: string;
    name: string;
    email: string;
    systemRole: SystemRole;
  };
}

export interface ApiPublishJob {
  id: string;
  variantId: string;
  workspaceId: string;
  accountId: string;
  platformId: string;
  expectedContentVersion: number;
  idempotencyKey: string;
  status:
    | 'QUEUED'
    | 'CLAIMED'
    | 'RETRY_SCHEDULED'
    | 'SUCCEEDED'
    | 'NEEDS_RECONCILIATION'
    | 'CANCELLED'
    | 'FAILED';
  scheduledFor: string;
  nextAttemptAt: string;
  attempts: number;
  maxAttempts: number;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  uncertainOutcome: boolean;
  externalPostId: string | null;
  externalPostUrl: string | null;
  completedAt: string | null;
  createdAt: string;
}

export interface ApiVariant {
  id: string;
  campaignId: string;
  workspaceId: string;
  accountId: string;
  platformId: string;
  formatId: string;
  headline: string | null;
  caption: string;
  hashtags: string[];
  ctaText: string | null;
  targetUrl: string | null;
  assetIds: string[];
  scheduledFor: string;
  publishedAt: string | null;
  status: string;
  contentVersion: number;
  approvedVersion: number | null;
  encifApproved: boolean;
  encifApprovedBy: string | null;
  encifApprovedAt: string | null;
  changeRequestedNote: string | null;
  productionFlags: Array<{
    id?: string;
    code: string;
    label: string;
    detail: string;
    fixLabel?: string;
    fixTarget?: 'media' | 'caption' | 'format' | 'schedule';
    severity: 'blocker' | 'warning';
    resolved: boolean;
  }>;
  idempotencyKey: string;
  externalPostId: string | null;
  externalPostUrl: string | null;
  lastAttemptAt?: string | null;
  lastErrorCode?: string | null;
  lastErrorDetail?: string | null;
  manualReminderAt: string | null;
  manualNote: string | null;
  liveManualUrl: string | null;
  queueHealth?: {
    hasActiveJob: boolean;
    activeJobId: string | null;
    activeJobStatus: string | null;
    latestJobStatus: string | null;
    latestJobErrorCode: string | null;
    latestJobErrorMessage: string | null;
    isOrphanedScheduled: boolean;
    isOverdue: boolean;
    workerHealthy: boolean;
    autoPublishSupported: boolean;
    autoPublishUnsupportedCode: string | null;
    autoPublishUnsupportedReason: string | null;
    actionableIssue: string | null;
  };
  metrics: Array<{
    id: string;
    externalPostId?: string | null;
    postType?: string | null;
    views?: number | null;
    reach: number | null;
    engagement: number | null;
    likes?: number | null;
    commentsCount?: number | null;
    shares?: number | null;
    saves?: number | null;
    clicks: number | null;
    trackedEnquiries: number | null;
    metricSource: string;
    enquirySource: string | null;
    availableMetrics?: string[];
    syncStatus?: 'AWAITING_FIRST_SYNC' | 'SYNCED' | 'FAILED' | string;
    lastAttemptedAt?: string | null;
    syncedAt: string | null;
    lastErrorCode?: string | null;
    lastErrorMessage?: string | null;
    missingPermissions?: string[];
    needsReconnect?: boolean;
  }>;
  comments: ApiVariantComment[];
  publishJobs: ApiPublishJob[];
}

export interface ApiCampaign {
  id: string;
  workspaceId: string;
  title: string;
  objective: string;
  coreIdea: string;
  targetAudience: string;
  keyTakeaways: string[];
  callToAction: string;
  landingUrl: string | null;
  utmCampaign: string;
  createdBy: string;
  createdAt: string;
}

export interface ApiInboxInteraction {
  id: string;
  workspaceId: string;
  accountId: string;
  platformId: string;
  kind: string;
  authorName: string;
  authorHandle: string;
  message: string;
  status: string;
  replyText: string | null;
  repliedAt: string | null;
  sourceLabel: string;
  canReplyViaApi: boolean;
  nativeUrl: string;
  receivedAt: string;
}

export interface ApiTrackedEnquiry {
  id: string;
  workspaceId: string;
  variantId: string | null;
  campaignId: string | null;
  source: string;
  contactName: string | null;
  summary: string;
  occurredAt: string;
  createdAt: string;
}

export interface ApiAnalyticsPermissionIssue {
  accountId: string;
  accountDisplayName: string;
  platformId: string;
  missingPermissions: string[];
  needsReconnect: boolean;
  reason: string;
}

export interface WorkspaceSnapshot {
  workspace: ApiWorkspaceSummary;
  permissions: EffectivePermissions;
  accounts: ApiAccount[];
  assets: ApiAsset[];
  campaigns: ApiCampaign[];
  variants: ApiVariant[];
  publishJobs: ApiPublishJob[];
  interactions: ApiInboxInteraction[];
  enquiries: ApiTrackedEnquiry[];
  workerHeartbeats: Array<{
    workerId: string;
    status: string;
    lastPollAt: string;
    lastSuccessAt: string | null;
    lastError: string | null;
    jobsProcessed: number;
  }>;
  workerStatus?: {
    healthy: boolean;
    status: string;
    workerId: string | null;
    lastPollAt: string | null;
    lastError: string | null;
    jobsProcessed: number;
  };
  reportingStatus: {
    mode: string;
    syncStatus: 'AWAITING_FIRST_SYNC' | 'SYNCED' | 'FAILED';
    lastSyncedAt: string | null;
    lastAttemptedAt: string | null;
    lastError: string | null;
    liveMetricsSyncedCount: number;
    failedMetricsCount: number;
    eligiblePublishedCount: number;
    enquiryCount: number;
    permissionIssues: ApiAnalyticsPermissionIssue[];
    note: string;
  };
  inboxStatus: {
    liveSyncedCount: number;
    note: string;
  };
}

let cachedCsrfToken = '';

export function setCsrfToken(token: string) {
  cachedCsrfToken = token;
}

function readCsrfCookie(): string {
  if (cachedCsrfToken) return cachedCsrfToken;
  const match = document.cookie.match(/(?:^|;\s*)rupa_csrf=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : '';
}

export class ApiError extends Error {
  status: number;
  code?: string;
  data?: unknown;

  constructor(message: string, status: number, data?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
    if (data && typeof data === 'object' && 'code' in data && typeof (data as { code: unknown }).code === 'string') {
      this.code = (data as { code: string }).code;
    }
  }
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers || {});
  const method = (options.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    const csrf = readCsrfCookie();
    if (csrf) headers.set('X-CSRF-Token', csrf);
    if (!(options.body instanceof FormData) && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
  }

  const res = await fetch(path, {
    ...options,
    headers,
    credentials: 'include',
  });

  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }

  if (!res.ok) {
    const message =
      json && typeof json === 'object' && 'error' in json && typeof (json as { error: unknown }).error === 'string'
        ? (json as { error: string }).error
        : `Request failed (${res.status})`;
    throw new ApiError(message, res.status, json);
  }

  return json as T;
}
