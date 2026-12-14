import {
  CampaignBrief,
  ChannelVariant,
  ConnectedAccount,
  ContentAsset,
  PlatformAdapter,
  PlatformFormatSpec,
} from '../types/rupa';
import {
  buildIdempotencyKey,
  computeEffectivePublishingMode,
  evaluateProductionFlags,
  runStandardValidation,
} from './validation';

function buildUtmUrl(brief: CampaignBrief, platformId: string): string {
  if (!brief.landingUrl) return '';
  const sep = brief.landingUrl.includes('?') ? '&' : '?';
  return `${brief.landingUrl}${sep}utm_source=${platformId}&utm_medium=social&utm_campaign=${encodeURIComponent(
    brief.utmCampaign || 'rupa_campaign'
  )}`;
}

function makeBaseVariant(
  adapter: PlatformAdapter,
  brief: CampaignBrief,
  account: ConnectedAccount,
  format: PlatformFormatSpec,
  attachedAssets: ContentAsset[],
  scheduledFor: string,
  draft: {
    headline?: string;
    caption: string;
    hashtags: string[];
    ctaText?: string;
  }
): Omit<ChannelVariant, 'id'> {
  const productionFlags = evaluateProductionFlags(format, attachedAssets);
  const hasBlockers = productionFlags.some((f) => f.severity === 'blocker' && !f.resolved);
  const targetUrl = buildUtmUrl(brief, adapter.id);

  return {
    campaignId: brief.id,
    workspaceId: brief.workspaceId,
    platformId: adapter.id,
    accountId: account.id,
    formatId: format.id,
    headline: draft.headline,
    caption: draft.caption,
    hashtags: draft.hashtags,
    ctaText: draft.ctaText ?? brief.callToAction,
    targetUrl,
    assetIds: attachedAssets.map((a) => a.id),
    scheduledFor,
    status: hasBlockers ? 'needs_production' : 'draft',
    encifApproved: false,
    productionFlags,
    manualHandoff: {
      downloadedAssetCount: 0,
    },
    queue: {
      idempotencyKey: buildIdempotencyKey(
        brief.id,
        account.id,
        format.id,
        scheduledFor.slice(0, 16)
      ),
      attemptCount: 0,
    },
  };
}

function createAdapter(
  config: Omit<PlatformAdapter, 'getAvailableFormats' | 'getEffectivePublishingMode' | 'validateVariant' | 'generateDraft'> & {
    filterFormats?: (account: ConnectedAccount, formats: PlatformFormatSpec[]) => PlatformFormatSpec[];
    adaptBrief: (
      brief: CampaignBrief,
      account: ConnectedAccount,
      format: PlatformFormatSpec
    ) => {
      headline?: string;
      caption: string;
      hashtags: string[];
      ctaText?: string;
    };
  }
): PlatformAdapter {
  const adapter: PlatformAdapter = {
    id: config.id,
    name: config.name,
    shortName: config.shortName,
    category: config.category,
    optionalBusinessChannel: config.optionalBusinessChannel,
    brandColor: config.brandColor,
    badgeText: config.badgeText,
    tagline: config.tagline,
    officialDocsUrl: config.officialDocsUrl,
    apiProviderLabel: config.apiProviderLabel,
    requiredOAuthScopes: config.requiredOAuthScopes,
    supportsAutoPublishGlobally: config.supportsAutoPublishGlobally,
    supportsCommentsApi: config.supportsCommentsApi,
    supportsInboxApi: config.supportsInboxApi,
    analyticsSourceLabel: config.analyticsSourceLabel,
    defaultFormats: config.defaultFormats,
    getAvailableFormats(account) {
      if (config.filterFormats) {
        return config.filterFormats(account, config.defaultFormats);
      }
      return config.defaultFormats;
    },
    getEffectivePublishingMode(account, formatId) {
      const formats = adapter.getAvailableFormats(account);
      const format = formats.find((f) => f.id === formatId) ?? config.defaultFormats[0];
      return computeEffectivePublishingMode(adapter, account, format);
    },
    generateDraft(brief, account, formatId, attachedAssets, scheduledFor) {
      const formats = adapter.getAvailableFormats(account);
      const format = formats.find((f) => f.id === formatId) ?? formats[0] ?? config.defaultFormats[0];
      const adapted = config.adaptBrief(brief, account, format);
      return makeBaseVariant(adapter, brief, account, format, attachedAssets, scheduledFor, adapted);
    },
    validateVariant(variant, account, attachedAssets) {
      return runStandardValidation(adapter, variant, account, attachedAssets);
    },
  };
  return adapter;
}

export const BUILTIN_PLATFORM_ADAPTERS: PlatformAdapter[] = [
  // 1. LINKEDIN (Primary Demo)
  createAdapter({
    id: 'linkedin',
    name: 'LinkedIn',
    shortName: 'LI',
    category: 'primary_demo',
    brandColor: '#0A66C2',
    badgeText: 'in',
    tagline: 'B2B thought leadership, company updates & article-style breakdowns',
    officialDocsUrl: 'https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api',
    apiProviderLabel: 'LinkedIn Marketing Posts API',
    requiredOAuthScopes: ['w_organization_social', 'r_organization_social', 'w_member_social'],
    supportsAutoPublishGlobally: true,
    supportsCommentsApi: true,
    supportsInboxApi: false,
    analyticsSourceLabel: 'LinkedIn Marketing API',
    defaultFormats: [
      {
        id: 'li_article_post',
        label: 'Article-Style Post',
        description: 'Long-form structured insight post with hook, bullets & link CTA',
        maxCaptionChars: 3000,
        maxHashtags: 5,
        requiresMedia: false,
        acceptedMediaTypes: ['image', 'document', 'video', 'carousel'],
        preferredAspectRatios: ['16:9', '1:1', '4:5'],
        supportsAutoPublish: true,
        requiredScopes: ['w_organization_social'],
        productionHints: ['Optional 16:9 editorial header or PDF carousel deck'],
      },
      {
        id: 'li_founder_note',
        label: 'Executive Note',
        description: 'Personal perspective from founder profile with light formatting',
        maxCaptionChars: 3000,
        maxHashtags: 3,
        requiresMedia: false,
        acceptedMediaTypes: ['image', 'video'],
        preferredAspectRatios: ['1:1', '4:5'],
        supportsAutoPublish: true,
        requiredScopes: ['w_member_social'],
        productionHints: ['Candid studio photo performs +28% above stock'],
      },
    ],
    filterFormats: (account, formats) => {
      if (account.accountType.toLowerCase().includes('founder')) {
        return formats.filter((f) => f.id === 'li_founder_note' || f.id === 'li_article_post');
      }
      return formats.filter((f) => f.id === 'li_article_post');
    },
    adaptBrief: (brief, account, format) => {
      const points = brief.keyTakeaways.map((p, i) => `${i + 1}. ${p}`).join('\n');
      const isFounder = account.accountType.toLowerCase().includes('founder');
      return {
        headline: `${brief.title} — ${brief.objective}`,
        caption: isFounder
          ? `A behind-the-scenes reflection on ${brief.title.toLowerCase()}.\n\n${brief.coreIdea}\n\nWhat we focused on for ${brief.targetAudience}:\n${points}\n\n${brief.callToAction} -> ${buildUtmUrl(brief, 'linkedin')}`
          : `${brief.title}: why ${brief.targetAudience} are rethinking the standard.\n\n${brief.coreIdea}\n\nKey pillars behind this release:\n${points}\n\nRead the full breakdown & book a conversation:\n${brief.callToAction} -> ${buildUtmUrl(brief, 'linkedin')}`,
        hashtags: ['#BrandStrategy', '#IndustryInsights', '#ENCIF', '#Growth'],
        ctaText: brief.callToAction,
      };
    },
  }),

  // 2. INSTAGRAM (Primary Demo)
  createAdapter({
    id: 'instagram',
    name: 'Instagram',
    shortName: 'IG',
    category: 'primary_demo',
    brandColor: '#E1306C',
    badgeText: 'IG',
    tagline: 'Visual storytelling via Carousels, Feed Posts & Reels',
    officialDocsUrl: 'https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/content-publishing',
    apiProviderLabel: 'Meta Instagram Graph API',
    requiredOAuthScopes: ['instagram_basic', 'instagram_content_publish', 'instagram_manage_comments', 'instagram_manage_messages'],
    supportsAutoPublishGlobally: true,
    supportsCommentsApi: true,
    supportsInboxApi: true,
    analyticsSourceLabel: 'Meta Graph Insights API',
    defaultFormats: [
      {
        id: 'ig_carousel',
        label: 'Feed / Carousel Post',
        description: '4:5 or 1:1 editorial visual with punchy hook & saveable takeaways',
        maxCaptionChars: 2200,
        maxHashtags: 15,
        requiresMedia: true,
        acceptedMediaTypes: ['image', 'carousel'],
        preferredAspectRatios: ['4:5', '1:1'],
        supportsAutoPublish: true,
        requiredScopes: ['instagram_content_publish'],
        productionHints: ['4:5 portrait maximizes feed real estate'],
      },
      {
        id: 'ig_reel',
        label: 'Instagram Reel',
        description: 'Vertical 9:16 short-form motion video with cover & audio',
        maxCaptionChars: 2200,
        maxHashtags: 10,
        requiresMedia: true,
        acceptedMediaTypes: ['video'],
        preferredAspectRatios: ['9:16'],
        maxDurationSec: 90,
        requiresAudio: true,
        supportsAutoPublish: true,
        requiredScopes: ['instagram_content_publish'],
        productionHints: ['9:16 vertical video + licensed audio bed required'],
      },
    ],
    adaptBrief: (brief, _account, format) => {
      const bullets = brief.keyTakeaways.map((p) => `— ${p}`).join('\n');
      return {
        headline: brief.title,
        caption:
          format.id === 'ig_reel'
            ? `${brief.title} ✨\n\n${brief.coreIdea}\n\nWatch through for:\n${bullets}\n\nSave this for later & tap link in bio to ${brief.callToAction.toLowerCase()}.`
            : `${brief.title} — swipe through for the full story.\n\n${brief.coreIdea}\n\nInside this drop:\n${bullets}\n\n${brief.callToAction} via the link in our bio.`,
        hashtags: ['#SmallBatchCraft', '#DesignLed', '#VisualStorytelling', '#BehindTheScenes', '#UKBrands'],
        ctaText: 'Link in bio',
      };
    },
  }),

  // 3. FACEBOOK (Primary Demo)
  createAdapter({
    id: 'facebook',
    name: 'Facebook',
    shortName: 'FB',
    category: 'primary_demo',
    brandColor: '#1877F2',
    badgeText: 'f',
    tagline: 'Community updates, local awareness & direct link traffic',
    officialDocsUrl: 'https://developers.facebook.com/docs/pages-api/posts',
    apiProviderLabel: 'Meta Pages Graph API',
    requiredOAuthScopes: ['pages_manage_posts', 'pages_read_engagement', 'pages_messaging'],
    supportsAutoPublishGlobally: true,
    supportsCommentsApi: true,
    supportsInboxApi: true,
    analyticsSourceLabel: 'Meta Page Insights API',
    defaultFormats: [
      {
        id: 'fb_page_update',
        label: 'Page Update + Link',
        description: 'Warm community post with direct clickable UTM link & image/video',
        maxCaptionChars: 63206,
        maxHashtags: 4,
        requiresMedia: false,
        acceptedMediaTypes: ['image', 'video', 'carousel'],
        preferredAspectRatios: ['16:9', '1:1', '4:5'],
        supportsAutoPublish: true,
        requiredScopes: ['pages_manage_posts'],
        productionHints: ['Direct link preview card or clean 16:9 hero photo'],
      },
    ],
    adaptBrief: (brief) => {
      const points = brief.keyTakeaways.map((p) => `• ${p}`).join('\n');
      return {
        headline: brief.title,
        caption: `We’re excited to share ${brief.title} with our community!\n\n${brief.coreIdea}\n\nHere’s what you can expect:\n${points}\n\nHave a question? Drop a comment below or explore details here:\n${buildUtmUrl(brief, 'facebook')}`,
        hashtags: ['#CommunityUpdate', '#NewRelease'],
        ctaText: brief.callToAction,
      };
    },
  }),

  // 4. TIKTOK (Primary Demo)
  createAdapter({
    id: 'tiktok',
    name: 'TikTok',
    shortName: 'TT',
    category: 'primary_demo',
    brandColor: '#00F2EA',
    badgeText: 'TT',
    tagline: 'Fast-paced 9:16 vertical hooks, creator scripts & discovery',
    officialDocsUrl: 'https://developers.tiktok.com/doc/content-posting-api-get-started',
    apiProviderLabel: 'TikTok Content Posting API',
    requiredOAuthScopes: ['video.publish', 'video.upload', 'user.info.basic'],
    supportsAutoPublishGlobally: true,
    supportsCommentsApi: true,
    supportsInboxApi: false,
    analyticsSourceLabel: 'TikTok Display & Research API',
    defaultFormats: [
      {
        id: 'tt_video_draft',
        label: 'TikTok Video Draft (9:16)',
        description: 'Vertical video with 2-second hook, beat cuts & commercial audio',
        maxCaptionChars: 2200,
        maxHashtags: 6,
        requiresMedia: true,
        acceptedMediaTypes: ['video'],
        preferredAspectRatios: ['9:16'],
        maxDurationSec: 180,
        requiresAudio: true,
        supportsAutoPublish: true,
        requiredScopes: ['video.publish'],
        productionHints: ['Requires 9:16 raw footage + commercial-safe sound before scheduling'],
      },
    ],
    adaptBrief: (brief) => ({
      headline: `HOOK: ${brief.title}`,
      caption: `[0-2s Hook]: Wait until you see how we built ${brief.title}...\n\n${brief.coreIdea}\n\nBeat sheet:\n1) ${brief.keyTakeaways[0] ?? 'Show the problem fast'}\n2) ${brief.keyTakeaways[1] ?? 'Reveal the transformation'}\n3) CTA: ${brief.callToAction} (link in profile)`,
      hashtags: ['#TikTokMadeMeTryIt', '#BehindTheBrand', '#CraftedInUK', '#DayInTheStudio'],
      ctaText: 'Check bio link',
    }),
  }),

  // 5. YOUTUBE (Primary Demo)
  createAdapter({
    id: 'youtube',
    name: 'YouTube',
    shortName: 'YT',
    category: 'primary_demo',
    brandColor: '#FF0000',
    badgeText: 'YT',
    tagline: 'YouTube Shorts & evergreen searchable video assets',
    officialDocsUrl: 'https://developers.google.com/youtube/v3/docs/videos/insert',
    apiProviderLabel: 'YouTube Data API v3',
    requiredOAuthScopes: ['youtube.upload', 'youtube.force-ssl', 'yt-analytics.readonly'],
    supportsAutoPublishGlobally: true,
    supportsCommentsApi: true,
    supportsInboxApi: false,
    analyticsSourceLabel: 'YouTube Analytics API',
    defaultFormats: [
      {
        id: 'yt_short',
        label: 'YouTube Short (<=60s)',
        description: 'Vertical 9:16 Short with SEO title, pinned link description & audio',
        maxCaptionChars: 5000,
        maxHashtags: 5,
        requiresMedia: true,
        acceptedMediaTypes: ['video'],
        preferredAspectRatios: ['9:16'],
        maxDurationSec: 60,
        requiresAudio: true,
        supportsAutoPublish: true,
        requiredScopes: ['youtube.upload'],
        productionHints: ['Requires <=60s 9:16 vertical cut + clear opening frame'],
      },
      {
        id: 'yt_standard',
        label: 'Standard Video (16:9)',
        description: 'Landscape showcase video with chapter description',
        maxCaptionChars: 5000,
        maxHashtags: 8,
        requiresMedia: true,
        acceptedMediaTypes: ['video'],
        preferredAspectRatios: ['16:9'],
        supportsAutoPublish: true,
        requiredScopes: ['youtube.upload'],
        productionHints: ['Requires 16:9 video + custom thumbnail'],
      },
    ],
    adaptBrief: (brief, _account, format) => {
      const points = brief.keyTakeaways.map((p) => `• ${p}`).join('\n');
      return {
        headline: `${brief.title} | ${brief.objective}`.slice(0, 95),
        caption:
          format.id === 'yt_short'
            ? `${brief.coreIdea}\n\nWhat you’ll see in 45 seconds:\n${points}\n\n${brief.callToAction}: ${buildUtmUrl(brief, 'youtube')}\n\nSubscribe for weekly studio drops.`
            : `${brief.title}\n\n${brief.coreIdea}\n\nChapters & takeaways:\n${points}\n\nLearn more: ${buildUtmUrl(brief, 'youtube')}`,
        hashtags: ['#Shorts', '#StudioShowcase', '#HowItsMade'],
        ctaText: brief.callToAction,
      };
    },
  }),

  // 6. X (Catalog — Manual Handoff / API Tier Gated)
  createAdapter({
    id: 'x',
    name: 'X',
    shortName: 'X',
    category: 'catalog',
    brandColor: '#E4E4E7',
    badgeText: '𝕏',
    tagline: 'Concise commentary, real-time announcements & threads',
    officialDocsUrl: 'https://developer.x.com/en/docs/x-api/tweets/manage-tweets/introduction',
    apiProviderLabel: 'X API v2 (OAuth 2.0)',
    requiredOAuthScopes: ['tweet.write', 'tweet.read', 'users.read'],
    supportsAutoPublishGlobally: true,
    supportsCommentsApi: true,
    supportsInboxApi: false,
    analyticsSourceLabel: 'X API v2 / Manual URL Tracker',
    defaultFormats: [
      {
        id: 'x_post',
        label: 'Concise Post (280 chars)',
        description: 'Punchy hook + tracked link within 280 characters',
        maxCaptionChars: 280,
        maxHashtags: 2,
        requiresMedia: false,
        acceptedMediaTypes: ['image', 'video'],
        preferredAspectRatios: ['16:9', '1:1'],
        supportsAutoPublish: true,
        requiredScopes: ['tweet.write'],
        productionHints: ['Keep copy crisp under 240 chars to leave room for UTM URL'],
      },
    ],
    adaptBrief: (brief) => ({
      headline: brief.title,
      caption: `${brief.title}: ${brief.keyTakeaways[0] ?? brief.coreIdea.slice(0, 120)}. ${brief.callToAction} -> ${buildUtmUrl(brief, 'x')}`.slice(0, 260),
      hashtags: ['#Launch'],
      ctaText: brief.callToAction,
    }),
  }),

  // 7. THREADS (Catalog)
  createAdapter({
    id: 'threads',
    name: 'Threads',
    shortName: 'TH',
    category: 'catalog',
    brandColor: '#D4D4D8',
    badgeText: '@',
    tagline: 'Conversational brand voice & community dialogue',
    officialDocsUrl: 'https://developers.facebook.com/docs/threads',
    apiProviderLabel: 'Meta Threads API',
    requiredOAuthScopes: ['threads_basic', 'threads_content_publish', 'threads_manage_replies'],
    supportsAutoPublishGlobally: true,
    supportsCommentsApi: true,
    supportsInboxApi: false,
    analyticsSourceLabel: 'Threads Insights / Manual Tracking',
    defaultFormats: [
      {
        id: 'threads_note',
        label: 'Conversational Thread',
        description: 'Casual 500-char conversation starter with optional visual',
        maxCaptionChars: 500,
        maxHashtags: 1,
        requiresMedia: false,
        acceptedMediaTypes: ['image', 'video'],
        preferredAspectRatios: ['4:5', '1:1'],
        supportsAutoPublish: true,
        requiredScopes: ['threads_content_publish'],
        productionHints: ['End with an open question to spark replies'],
      },
    ],
    adaptBrief: (brief) => ({
      headline: brief.title,
      caption: `Unpopular opinion or honest studio note on ${brief.title.toLowerCase()}:\n\n${brief.coreIdea}\n\nCurious what ${brief.targetAudience.toLowerCase()} think — would you try this?`,
      hashtags: [],
      ctaText: 'Reply in thread',
    }),
  }),

  // 8. PINTEREST (Catalog)
  createAdapter({
    id: 'pinterest',
    name: 'Pinterest',
    shortName: 'PIN',
    category: 'catalog',
    brandColor: '#E60023',
    badgeText: 'P',
    tagline: 'High-intent visual search Pins with evergreen click-through',
    officialDocsUrl: 'https://developers.pinterest.com/docs/api/v5/pins-create',
    apiProviderLabel: 'Pinterest API v5',
    requiredOAuthScopes: ['pins:write', 'boards:read', 'boards:write'],
    supportsAutoPublishGlobally: true,
    supportsCommentsApi: false,
    supportsInboxApi: false,
    analyticsSourceLabel: 'Pinterest API v5 / UTM Tracker',
    defaultFormats: [
      {
        id: 'pin_standard',
        label: 'Pinterest Pin (2:3)',
        description: 'Search-optimized vertical Pin with destination URL',
        maxCaptionChars: 500,
        maxHashtags: 3,
        requiresMedia: true,
        acceptedMediaTypes: ['image', 'video'],
        preferredAspectRatios: ['2:3', '4:5'],
        supportsAutoPublish: true,
        requiredScopes: ['pins:write'],
        productionHints: ['2:3 vertical graphic (1000x1500px) with clean text overlay'],
      },
    ],
    adaptBrief: (brief) => ({
      headline: `${brief.title} — Ideas & Guide`,
      caption: `${brief.title}: ${brief.coreIdea} Key highlights: ${brief.keyTakeaways.slice(0, 2).join(' · ')}. Click through to ${brief.callToAction.toLowerCase()}.`,
      hashtags: ['#DesignInspiration', '#CuratedLiving'],
      ctaText: 'Visit site',
    }),
  }),

  // 9. BLUESKY (Catalog)
  createAdapter({
    id: 'bluesky',
    name: 'Bluesky',
    shortName: 'BSKY',
    category: 'catalog',
    brandColor: '#1185FE',
    badgeText: 'BS',
    tagline: 'Open AT Protocol microblogging & community updates',
    officialDocsUrl: 'https://docs.bsky.app/docs/tutorials/creating-a-post',
    apiProviderLabel: 'AT Protocol (app.bsky.feed.post)',
    requiredOAuthScopes: ['atproto.write', 'app.bsky.feed.post'],
    supportsAutoPublishGlobally: true,
    supportsCommentsApi: true,
    supportsInboxApi: false,
    analyticsSourceLabel: 'AT Protocol Metrics / UTM Tracker',
    defaultFormats: [
      {
        id: 'bsky_post',
        label: 'Bluesky Post (300 chars)',
        description: 'Direct concise post with image alt text & link card',
        maxCaptionChars: 300,
        maxHashtags: 2,
        requiresMedia: false,
        acceptedMediaTypes: ['image', 'video'],
        preferredAspectRatios: ['16:9', '1:1'],
        supportsAutoPublish: true,
        requiredScopes: ['app.bsky.feed.post'],
        productionHints: ['Include descriptive alt-text when publishing images'],
      },
    ],
    adaptBrief: (brief) => ({
      headline: brief.title,
      caption: `${brief.title} — ${brief.keyTakeaways[0] ?? brief.coreIdea.slice(0, 140)}\n\n${brief.callToAction}: ${buildUtmUrl(brief, 'bluesky')}`.slice(0, 285),
      hashtags: ['#OpenWeb'],
      ctaText: brief.callToAction,
    }),
  }),

  // 10. SNAPCHAT (Catalog — Manual Handoff Primary)
  createAdapter({
    id: 'snapchat',
    name: 'Snapchat',
    shortName: 'SNAP',
    category: 'catalog',
    brandColor: '#FFFC00',
    badgeText: 'SC',
    tagline: 'Public Profile Stories & Spotlight vertical clips (Manual Handoff)',
    officialDocsUrl: 'https://developers.snap.com/api/marketing-api/Public-Profile-API/Introduction',
    apiProviderLabel: 'Snap Public Profile API / Manual Handoff',
    requiredOAuthScopes: ['snapchat-profile-api'],
    supportsAutoPublishGlobally: false,
    supportsCommentsApi: false,
    supportsInboxApi: false,
    analyticsSourceLabel: 'Manual Handoff / Snap Insights Export',
    defaultFormats: [
      {
        id: 'snap_spotlight',
        label: 'Spotlight / Public Story (9:16)',
        description: 'Full-screen vertical snap prepared for manual ENCIF handoff',
        maxCaptionChars: 160,
        maxHashtags: 3,
        requiresMedia: true,
        acceptedMediaTypes: ['video', 'image'],
        preferredAspectRatios: ['9:16'],
        maxDurationSec: 60,
        requiresAudio: true,
        supportsAutoPublish: false,
        requiredScopes: ['snapchat-profile-api'],
        productionHints: ['Manual publishing required via Snapchat Public Profile app'],
      },
    ],
    adaptBrief: (brief) => ({
      headline: brief.title,
      caption: `${brief.title} — ${brief.keyTakeaways[0] ?? 'Swipe up for the full reveal.'}`.slice(0, 145),
      hashtags: ['#Spotlight'],
      ctaText: 'Swipe Up',
    }),
  }),

  // 11. GOOGLE BUSINESS PROFILE (Optional Business Channel)
  createAdapter({
    id: 'google_business',
    name: 'Google Business Profile',
    shortName: 'GBP',
    category: 'optional_business',
    optionalBusinessChannel: true,
    brandColor: '#34A853',
    badgeText: 'G',
    tagline: 'Optional local business channel for Search & Maps updates, offers & enquiries',
    officialDocsUrl: 'https://developers.google.com/my-business/reference/rest/v4/accounts.locations.localPosts',
    apiProviderLabel: 'Google Business Profile Local Posts API',
    requiredOAuthScopes: ['https://www.googleapis.com/auth/business.manage'],
    supportsAutoPublishGlobally: true,
    supportsCommentsApi: true,
    supportsInboxApi: false,
    analyticsSourceLabel: 'GBP Performance API + Tracked Calls/UTM',
    defaultFormats: [
      {
        id: 'gbp_local_update',
        label: 'Local Update / Offer Post',
        description: 'Appears on Google Search & Maps with Book / Learn More CTA button',
        maxCaptionChars: 1500,
        maxHashtags: 0,
        requiresMedia: false,
        acceptedMediaTypes: ['image'],
        preferredAspectRatios: ['16:9', '1:1'],
        supportsAutoPublish: true,
        requiredScopes: ['https://www.googleapis.com/auth/business.manage'],
        productionHints: ['Avoid hashtags on Google Business Profile; use clear local CTA & photo'],
      },
    ],
    adaptBrief: (brief) => ({
      headline: brief.title,
      caption: `${brief.title}\n\n${brief.coreIdea}\n\nHighlights:\n${brief.keyTakeaways.map((t) => `• ${t}`).join('\n')}\n\n${brief.callToAction} directly via our booking link.`,
      hashtags: [],
      ctaText: 'Book / Learn More',
    }),
  }),
];
