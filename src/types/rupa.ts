export type PlatformId =
  | 'linkedin'
  | 'instagram'
  | 'facebook'
  | 'tiktok'
  | 'youtube'
  | 'x'
  | 'threads'
  | 'pinterest'
  | 'bluesky'
  | 'snapchat'
  | 'google_business';

export type ChannelCategory = 'primary_demo' | 'catalog' | 'optional_business';

export type PublishingMode = 'auto_publish' | 'manual_publishing' | 'connection_required';

export type ServiceTierId = 'tier_400' | 'tier_550';

export interface ServiceTierConfig {
  id: ServiceTierId;
  name: string;
  monthlyPriceGBP: number;
  tagline: string;
  monthlyPostAllowance: number;
  includedCoreChannels: number;
  manualHandoffChannelsIncluded: boolean;
  shortFormVideoProduction: boolean;
  encifFinalApprovalMandatory: true;
  reportingCadence: string;
  inboxManagementIncluded: boolean;
  deliverables: string[];
}

export type MediaType = 'image' | 'video' | 'carousel' | 'audio' | 'document';
export type AspectRatio = '16:9' | '9:16' | '1:1' | '4:5' | '2:3';

export interface ContentAsset {
  id: string;
  workspaceId: string;
  title: string;
  type: MediaType;
  aspectRatio: AspectRatio;
  durationSec?: number;
  hasLicensedAudio?: boolean;
  resolution: string;
  approvedByEncif: boolean;
  approvedAt?: string;
  tags: string[];
  previewGradient: string;
  previewAccent: string;
  previewLabel: string;
  dataUrl?: string; // populated for user uploads
  fileName: string;
  fileSizeLabel: string;
  notes: string;
}

export interface ConnectedAccount {
  id: string;
  workspaceId: string;
  platformId: PlatformId;
  displayName: string;
  handle: string;
  accountType: string; // e.g., 'Company Page', 'Founder Profile', 'Business Account', 'Creator', 'Location Profile'
  connected: boolean;
  verifiedLiveApi: boolean;
  grantedScopes: string[];
  publishingMode: PublishingMode;
  followersCount: number;
  followersDeltaPct: number;
  sparkline: number[];
  lastCheckedAt: string;
  connectionNote: string;
}

export interface PlatformFormatSpec {
  id: string;
  label: string;
  description: string;
  maxCaptionChars: number;
  maxHashtags: number;
  requiresMedia: boolean;
  acceptedMediaTypes: MediaType[];
  preferredAspectRatios: AspectRatio[];
  maxDurationSec?: number;
  requiresAudio?: boolean;
  supportsAutoPublish: boolean;
  requiredScopes: string[];
  productionHints: string[];
}

export interface ProductionFlag {
  id: string;
  code: 'needs_vertical_footage' | 'needs_video_asset' | 'needs_licensed_music' | 'needs_media' | 'needs_thumbnail' | 'needs_aspect_crop';
  label: string;
  detail: string;
  severity: 'blocker' | 'warning';
  resolved: boolean;
}

export interface ValidationResult {
  isValidForScheduling: boolean;
  errors: string[];
  warnings: string[];
  productionFlags: ProductionFlag[];
  effectivePublishingMode: PublishingMode;
  charCount: number;
  maxChars: number;
  hashtagCount: number;
  maxHashtags: number;
}

export type VariantStatus =
  | 'draft'
  | 'needs_production'
  | 'pending_encif_approval'
  | 'encif_approved'
  | 'scheduled'
  | 'publishing'
  | 'published_auto'
  | 'manual_handoff_ready'
  | 'published_manual'
  | 'failed';

export interface ManualHandoffState {
  reminderSetAt?: string;
  reminderNote?: string;
  livePostUrl?: string;
  handedOffBy?: string;
  completedAt?: string;
  downloadedAssetCount: number;
}

export interface QueueExecutionRecord {
  idempotencyKey: string;
  attemptCount: number;
  lastAttemptAt?: string;
  externalPostId?: string;
  externalPostUrl?: string;
  errorCode?: string;
  errorMessage?: string;
  succeededAt?: string;
}

export interface ChannelVariant {
  id: string;
  campaignId: string;
  workspaceId: string;
  platformId: PlatformId;
  accountId: string;
  formatId: string;
  headline?: string; // e.g. LinkedIn article title, YouTube Short title, Pinterest Pin title
  caption: string;
  hashtags: string[];
  ctaText?: string;
  targetUrl?: string;
  assetIds: string[];
  scheduledFor: string; // ISO string
  status: VariantStatus;
  encifApproved: boolean;
  encifApprovedBy?: string;
  encifApprovedAt?: string;
  productionFlags: ProductionFlag[];
  manualHandoff: ManualHandoffState;
  queue: QueueExecutionRecord;
  metrics?: PostPerformanceMetrics;
}

export interface CampaignBrief {
  id: string;
  workspaceId: string;
  title: string;
  objective: string;
  coreIdea: string;
  targetAudience: string;
  keyTakeaways: string[];
  callToAction: string;
  landingUrl: string;
  utmCampaign: string;
  primaryAssetIds: string[];
  createdAt: string;
  createdBy: string;
}

export interface PostPerformanceMetrics {
  reach: number;
  engagement: number;
  clicks: number;
  trackedEnquiries: number;
  metricSource: string;
  enquirySource: string;
  lastSyncedAt: string;
}

export interface InboxInteraction {
  id: string;
  workspaceId: string;
  platformId: PlatformId;
  accountId: string;
  variantId?: string;
  kind: 'comment' | 'dm' | 'review' | 'mention';
  authorName: string;
  authorHandle: string;
  message: string;
  timestamp: string;
  status: 'open' | 'replied' | 'escalated';
  replyText?: string;
  repliedAt?: string;
  sourceLabel: string;
  canReplyViaApi: boolean;
  nativeUrl: string;
}

export interface ClientWorkspace {
  id: string;
  name: string;
  industry: string;
  brandColor: string;
  initials: string;
  tierId: ServiceTierId;
  accountManager: string;
  website: string;
  monthlyPostsUsed: number;
  encifApprovalLead: string;
  notes: string;
}

export interface PlatformAdapter {
  id: PlatformId;
  name: string;
  shortName: string;
  category: ChannelCategory;
  optionalBusinessChannel?: boolean;
  brandColor: string;
  badgeText: string;
  tagline: string;
  officialDocsUrl: string;
  apiProviderLabel: string;
  requiredOAuthScopes: string[];
  supportsAutoPublishGlobally: boolean;
  supportsCommentsApi: boolean;
  supportsInboxApi: boolean;
  analyticsSourceLabel: string;
  defaultFormats: PlatformFormatSpec[];
  getAvailableFormats: (account: ConnectedAccount) => PlatformFormatSpec[];
  getEffectivePublishingMode: (account: ConnectedAccount, formatId: string) => PublishingMode;
  generateDraft: (
    brief: CampaignBrief,
    account: ConnectedAccount,
    formatId: string,
    attachedAssets: ContentAsset[],
    scheduledFor: string
  ) => Omit<ChannelVariant, 'id'>;
  validateVariant: (
    variant: ChannelVariant,
    account: ConnectedAccount,
    attachedAssets: ContentAsset[]
  ) => ValidationResult;
}
