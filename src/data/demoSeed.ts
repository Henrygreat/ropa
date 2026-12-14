import {
  CampaignBrief,
  ChannelVariant,
  ClientWorkspace,
  ConnectedAccount,
  ContentAsset,
  InboxInteraction,
} from '../types/rupa';
import { adapterRegistry } from '../adapters/registry';

export interface RupaAppState {
  activeWorkspaceId: string;
  workspaces: ClientWorkspace[];
  accounts: ConnectedAccount[];
  assets: ContentAsset[];
  campaigns: CampaignBrief[];
  variants: ChannelVariant[];
  inbox: InboxInteraction[];
  publishedIdempotencyLedger: Record<
    string,
    {
      variantId: string;
      accountId: string;
      platformId: string;
      externalPostId: string;
      externalPostUrl: string;
      publishedAt: string;
    }
  >;
  queueLogs: {
    id: string;
    timestamp: string;
    level: 'info' | 'success' | 'warning' | 'error';
    message: string;
  }[];
  simulatedFailurePlatformId: string | null;
}

export const DEMO_BRIEF_PRESETS: Array<Omit<CampaignBrief, 'id' | 'workspaceId' | 'createdAt' | 'createdBy'>> = [
  {
    title: 'Winter Solstice Botanical Serum Launch',
    objective: 'Drive pre-order enquiries & trade stockist conversations',
    coreIdea:
      'We spent 14 months cold-pressing UK-grown sea buckthorn and wild chamomile in small numbered batches to create a barrier-repair serum built for harsh winter air.',
    targetAudience: 'Independent skincare retailers & ingredient-conscious buyers',
    keyTakeaways: [
      'Cold-pressed within 48 hours of harvest in Devon for maximum potency',
      'Zero synthetic fragrance, 100% refillable amber apothecary glass',
      'First 200 bottles include a complimentary winter ritual consultation',
    ],
    callToAction: 'Reserve your batch or request a trade sample',
    landingUrl: 'https://aureliabotanicals.co.uk/winter-solstice',
    utmCampaign: 'winter_solstice_launch',
    primaryAssetIds: ['asset-hero-editorial'],
  },
  {
    title: 'Q1 Refill Bar Pop-Up & Workshop',
    objective: 'Fill 40 in-studio seats & boost local Maps bookings',
    coreIdea:
      'Our Shoreditch atelier is opening its refill bar every Saturday in January so clients can blend custom botanical body oils and bring back empty glass vessels for 20% off.',
    targetAudience: 'East London local shoppers & returning Aurelia clients',
    keyTakeaways: [
      'Bring any clean Aurelia bottle for instant 20% refill credit',
      '1-on-1 formulation bar led by founder Maya Lin',
      'Live blending demos every hour from 11am to 4pm',
    ],
    callToAction: 'Book your complimentary studio slot',
    landingUrl: 'https://aureliabotanicals.co.uk/refill-bar',
    utmCampaign: 'q1_refill_bar',
    primaryAssetIds: ['asset-vertical-reel', 'asset-hero-editorial'],
  },
];

export function createInitialDemoState(): RupaAppState {
  const workspaces: ClientWorkspace[] = [
    {
      id: 'ws-aurelia',
      name: 'Aurelia Botanicals',
      industry: 'Clean Skincare & Apothecary',
      brandColor: '#EE4216',
      initials: 'AB',
      tierId: 'tier_550',
      accountManager: 'ENCIF Studio Team',
      website: 'https://aureliabotanicals.co.uk',
      monthlyPostsUsed: 16,
      encifApprovalLead: 'Claire Mercer (ENCIF)',
      notes: 'Flagship £550 Multi-Channel Studio client with dual LinkedIn accounts & GBP local store.',
    },
    {
      id: 'ws-kestrel',
      name: 'Kestrel Architecture',
      industry: 'Timber & Passive House Studio',
      brandColor: '#F5C518',
      initials: 'KA',
      tierId: 'tier_400',
      accountManager: 'ENCIF Studio Team',
      website: 'https://kestrelarch.co.uk',
      monthlyPostsUsed: 9,
      encifApprovalLead: 'Claire Mercer (ENCIF)',
      notes: '£400 Core client focusing on LinkedIn B2B case studies, Instagram reels & GBP updates.',
    },
    {
      id: 'ws-harbour',
      name: 'Harbour & Hearth',
      industry: 'Coastal Bakery & Roastery',
      brandColor: '#4ADE80',
      initials: 'HH',
      tierId: 'tier_550',
      accountManager: 'ENCIF Studio Team',
      website: 'https://harbourhearth.co.uk',
      monthlyPostsUsed: 19,
      encifApprovalLead: 'David Okafor (ENCIF)',
      notes: '£550 Studio client running TikTok, Shorts, IG Reels and seasonal Pinterest Pins.',
    },
  ];

  const accounts: ConnectedAccount[] = [
    // Aurelia Botanicals — Multiple accounts per platform + full 11-channel catalog coverage
    {
      id: 'acc-au-li-co',
      workspaceId: 'ws-aurelia',
      platformId: 'linkedin',
      displayName: 'Aurelia Botanicals UK',
      handle: 'company/aurelia-botanicals',
      accountType: 'Company Page',
      connected: true,
      verifiedLiveApi: true,
      grantedScopes: ['w_organization_social', 'r_organization_social'],
      publishingMode: 'auto_publish',
      followersCount: 14820,
      followersDeltaPct: 6.4,
      sparkline: [32, 38, 36, 44, 51, 58, 66],
      lastCheckedAt: '2026-12-14T22:10:00Z',
      connectionNote: 'Verified LinkedIn Marketing API token (Company Page scopes active).',
    },
    {
      id: 'acc-au-li-founder',
      workspaceId: 'ws-aurelia',
      platformId: 'linkedin',
      displayName: 'Maya Lin · Founder',
      handle: 'in/mayalin-aurelia',
      accountType: 'Founder Profile',
      connected: true,
      verifiedLiveApi: true,
      grantedScopes: ['w_member_social'],
      publishingMode: 'auto_publish',
      followersCount: 9340,
      followersDeltaPct: 11.2,
      sparkline: [20, 25, 31, 34, 46, 54, 68],
      lastCheckedAt: '2026-12-14T22:10:00Z',
      connectionNote: 'Second LinkedIn account in workspace — personal executive note format enabled.',
    },
    {
      id: 'acc-au-ig-main',
      workspaceId: 'ws-aurelia',
      platformId: 'instagram',
      displayName: '@aureliabotanicals',
      handle: '@aureliabotanicals',
      accountType: 'Business Account',
      connected: true,
      verifiedLiveApi: true,
      grantedScopes: [
        'instagram_basic',
        'instagram_content_publish',
        'instagram_manage_comments',
        'instagram_manage_messages',
      ],
      publishingMode: 'auto_publish',
      followersCount: 38450,
      followersDeltaPct: 4.8,
      sparkline: [48, 52, 50, 56, 61, 63, 70],
      lastCheckedAt: '2026-12-14T22:15:00Z',
      connectionNote: 'Meta Graph API connected with Carousel, Feed, Reel & Comments scopes.',
    },
    {
      id: 'acc-au-fb-main',
      workspaceId: 'ws-aurelia',
      platformId: 'facebook',
      displayName: 'Aurelia Botanicals Atelier',
      handle: 'fb.com/aureliabotanicals',
      accountType: 'Facebook Page',
      connected: true,
      verifiedLiveApi: true,
      grantedScopes: ['pages_manage_posts', 'pages_read_engagement', 'pages_messaging'],
      publishingMode: 'auto_publish',
      followersCount: 19210,
      followersDeltaPct: 2.1,
      sparkline: [40, 41, 43, 42, 45, 48, 50],
      lastCheckedAt: '2026-12-14T22:15:00Z',
      connectionNote: 'Meta Pages API active with direct link posting and inbox messaging.',
    },
    {
      id: 'acc-au-tt-main',
      workspaceId: 'ws-aurelia',
      platformId: 'tiktok',
      displayName: '@aurelia.studio',
      handle: '@aurelia.studio',
      accountType: 'Business Account',
      connected: true,
      verifiedLiveApi: true,
      grantedScopes: ['video.publish', 'video.upload', 'user.info.basic'],
      publishingMode: 'auto_publish',
      followersCount: 26700,
      followersDeltaPct: 18.6,
      sparkline: [18, 24, 30, 45, 52, 74, 88],
      lastCheckedAt: '2026-12-14T21:40:00Z',
      connectionNote: 'TikTok Content Posting API verified (requires 9:16 video + commercial sound).',
    },
    {
      id: 'acc-au-yt-main',
      workspaceId: 'ws-aurelia',
      platformId: 'youtube',
      displayName: 'Aurelia Botanicals TV',
      handle: '@AureliaBotanicals',
      accountType: 'Brand Channel',
      connected: true,
      verifiedLiveApi: true,
      grantedScopes: ['youtube.upload', 'youtube.force-ssl', 'yt-analytics.readonly'],
      publishingMode: 'auto_publish',
      followersCount: 8910,
      followersDeltaPct: 9.3,
      sparkline: [22, 26, 29, 35, 39, 44, 52],
      lastCheckedAt: '2026-12-14T21:45:00Z',
      connectionNote: 'YouTube Data API v3 connected for Shorts & 16:9 brand uploads.',
    },
    // Remaining Catalog Channels for ENCIF Manual Handoff / Progressive Live Verification
    {
      id: 'acc-au-pin',
      workspaceId: 'ws-aurelia',
      platformId: 'pinterest',
      displayName: 'Aurelia Rituals Board',
      handle: 'pinterest.com/aureliarituals',
      accountType: 'Business Profile',
      connected: true,
      verifiedLiveApi: false,
      grantedScopes: ['boards:read'],
      publishingMode: 'manual_publishing',
      followersCount: 11400,
      followersDeltaPct: 5.7,
      sparkline: [30, 32, 34, 39, 41, 46, 49],
      lastCheckedAt: '2026-12-14T20:00:00Z',
      connectionNote: 'Prepared for ENCIF manual handoff until Pinterest v5 pins:write approval completes.',
    },
    {
      id: 'acc-au-x',
      workspaceId: 'ws-aurelia',
      platformId: 'x',
      displayName: '@AureliaUK',
      handle: '@AureliaUK',
      accountType: 'Brand Handle',
      connected: true,
      verifiedLiveApi: false,
      grantedScopes: [],
      publishingMode: 'manual_publishing',
      followersCount: 6420,
      followersDeltaPct: 1.4,
      sparkline: [25, 24, 26, 28, 27, 29, 31],
      lastCheckedAt: '2026-12-14T19:00:00Z',
      connectionNote: 'Manual publishing mode active (X API Basic tier credentials pending).',
    },
    {
      id: 'acc-au-threads',
      workspaceId: 'ws-aurelia',
      platformId: 'threads',
      displayName: '@aureliabotanicals',
      handle: '@aureliabotanicals',
      accountType: 'Linked IG Profile',
      connected: false,
      verifiedLiveApi: false,
      grantedScopes: [],
      publishingMode: 'connection_required',
      followersCount: 4180,
      followersDeltaPct: 7.2,
      sparkline: [12, 16, 19, 21, 25, 29, 34],
      lastCheckedAt: '2026-12-14T18:00:00Z',
      connectionNote: 'Connect Meta Threads API permissions or use ENCIF manual handoff.',
    },
    {
      id: 'acc-au-bsky',
      workspaceId: 'ws-aurelia',
      platformId: 'bluesky',
      displayName: 'aurelia.bsky.social',
      handle: '@aurelia.bsky.social',
      accountType: 'AT Protocol Handle',
      connected: false,
      verifiedLiveApi: false,
      grantedScopes: [],
      publishingMode: 'connection_required',
      followersCount: 1940,
      followersDeltaPct: 14.5,
      sparkline: [8, 12, 18, 24, 29, 36, 44],
      lastCheckedAt: '2026-12-14T18:00:00Z',
      connectionNote: 'App password connection required for AT Protocol auto-publish; manual handoff available.',
    },
    {
      id: 'acc-au-snap',
      workspaceId: 'ws-aurelia',
      platformId: 'snapchat',
      displayName: 'Aurelia Studio Public',
      handle: '@aureliastudio',
      accountType: 'Public Profile',
      connected: true,
      verifiedLiveApi: false,
      grantedScopes: [],
      publishingMode: 'manual_publishing',
      followersCount: 3120,
      followersDeltaPct: 3.1,
      sparkline: [15, 16, 17, 19, 20, 21, 23],
      lastCheckedAt: '2026-12-14T18:00:00Z',
      connectionNote: 'Manual publishing workflow with downloadable 9:16 kit & live URL logging.',
    },
    {
      id: 'acc-au-gbp',
      workspaceId: 'ws-aurelia',
      platformId: 'google_business',
      displayName: 'Aurelia Botanicals — Shoreditch',
      handle: 'Google Maps · E2 7DP',
      accountType: 'Optional Business Location',
      connected: true,
      verifiedLiveApi: false,
      grantedScopes: ['https://www.googleapis.com/auth/business.manage'],
      publishingMode: 'manual_publishing',
      followersCount: 2840,
      followersDeltaPct: 12.8,
      sparkline: [22, 27, 30, 34, 41, 49, 58],
      lastCheckedAt: '2026-12-14T20:30:00Z',
      connectionNote: 'Optional GBP channel — manual handoff active; verify OAuth to enable auto Local Posts.',
    },

    // Kestrel Architecture (£400 Core Workspace)
    {
      id: 'acc-ke-li',
      workspaceId: 'ws-kestrel',
      platformId: 'linkedin',
      displayName: 'Kestrel Architecture LLP',
      handle: 'company/kestrel-arch',
      accountType: 'Company Page',
      connected: true,
      verifiedLiveApi: true,
      grantedScopes: ['w_organization_social', 'r_organization_social'],
      publishingMode: 'auto_publish',
      followersCount: 6890,
      followersDeltaPct: 4.1,
      sparkline: [28, 30, 31, 35, 37, 40, 43],
      lastCheckedAt: '2026-12-14T21:00:00Z',
      connectionNote: 'LinkedIn API connected for B2B project journals.',
    },
    {
      id: 'acc-ke-ig',
      workspaceId: 'ws-kestrel',
      platformId: 'instagram',
      displayName: '@kestrel.architecture',
      handle: '@kestrel.architecture',
      accountType: 'Business Account',
      connected: true,
      verifiedLiveApi: true,
      grantedScopes: ['instagram_basic', 'instagram_content_publish', 'instagram_manage_comments'],
      publishingMode: 'auto_publish',
      followersCount: 15200,
      followersDeltaPct: 5.5,
      sparkline: [36, 40, 42, 46, 51, 55, 59],
      lastCheckedAt: '2026-12-14T21:00:00Z',
      connectionNote: 'Meta Graph API connected for project photography carousels.',
    },
    {
      id: 'acc-ke-gbp',
      workspaceId: 'ws-kestrel',
      platformId: 'google_business',
      displayName: 'Kestrel Studio Bristol',
      handle: 'Google Maps · BS1 4TR',
      accountType: 'Optional Business Location',
      connected: true,
      verifiedLiveApi: true,
      grantedScopes: ['https://www.googleapis.com/auth/business.manage'],
      publishingMode: 'auto_publish',
      followersCount: 1420,
      followersDeltaPct: 8.2,
      sparkline: [14, 18, 22, 24, 28, 31, 36],
      lastCheckedAt: '2026-12-14T21:00:00Z',
      connectionNote: 'GBP Local Posts verified for studio open-house updates.',
    },

    // Harbour & Hearth (£550 Studio Workspace)
    {
      id: 'acc-hh-ig',
      workspaceId: 'ws-harbour',
      platformId: 'instagram',
      displayName: '@harbourandhearth',
      handle: '@harbourandhearth',
      accountType: 'Business Account',
      connected: true,
      verifiedLiveApi: true,
      grantedScopes: ['instagram_basic', 'instagram_content_publish', 'instagram_manage_comments', 'instagram_manage_messages'],
      publishingMode: 'auto_publish',
      followersCount: 22400,
      followersDeltaPct: 9.1,
      sparkline: [42, 46, 52, 58, 60, 67, 75],
      lastCheckedAt: '2026-12-14T21:30:00Z',
      connectionNote: 'Instagram Graph API verified.',
    },
    {
      id: 'acc-hh-tt',
      workspaceId: 'ws-harbour',
      platformId: 'tiktok',
      displayName: '@harbourhearth',
      handle: '@harbourhearth',
      accountType: 'Business Account',
      connected: true,
      verifiedLiveApi: true,
      grantedScopes: ['video.publish', 'video.upload', 'user.info.basic'],
      publishingMode: 'auto_publish',
      followersCount: 31800,
      followersDeltaPct: 22.4,
      sparkline: [25, 34, 41, 55, 68, 79, 94],
      lastCheckedAt: '2026-12-14T21:30:00Z',
      connectionNote: 'TikTok Content Posting API verified.',
    },
    {
      id: 'acc-hh-fb',
      workspaceId: 'ws-harbour',
      platformId: 'facebook',
      displayName: 'Harbour & Hearth Bakery',
      handle: 'fb.com/harbourhearth',
      accountType: 'Facebook Page',
      connected: true,
      verifiedLiveApi: true,
      grantedScopes: ['pages_manage_posts', 'pages_read_engagement', 'pages_messaging'],
      publishingMode: 'auto_publish',
      followersCount: 12900,
      followersDeltaPct: 3.4,
      sparkline: [30, 31, 33, 35, 36, 38, 40],
      lastCheckedAt: '2026-12-14T21:30:00Z',
      connectionNote: 'Meta Pages API verified.',
    },
  ];

  const assets: ContentAsset[] = [
    {
      id: 'asset-hero-editorial',
      workspaceId: 'ws-aurelia',
      title: 'Amber Apothecary Bottle — Editorial Still',
      type: 'image',
      aspectRatio: '4:5',
      resolution: '2160 × 2700',
      approvedByEncif: true,
      approvedAt: '2026-12-12T14:20:00Z',
      tags: ['Winter Solstice', 'Hero Still', 'IG / LI / FB'],
      previewGradient: 'linear-gradient(135deg, #EE4216 0%, #6D1D0D 52%, #141417 100%)',
      previewAccent: '#F5C518',
      previewLabel: '4:5 EDITORIAL PHOTO',
      fileName: 'aurelia-winter-serum-4x5.jpg',
      fileSizeLabel: '3.4 MB',
      notes: 'Colour-graded master hero photo approved by ENCIF brand director.',
    },
    {
      id: 'asset-vertical-reel',
      workspaceId: 'ws-aurelia',
      title: 'Cold-Press Extraction — 9:16 Vertical Cut (Licensed Audio)',
      type: 'video',
      aspectRatio: '9:16',
      durationSec: 34,
      hasLicensedAudio: true,
      resolution: '1080 × 1920',
      approvedByEncif: true,
      approvedAt: '2026-12-13T11:05:00Z',
      tags: ['TikTok', 'YouTube Short', 'IG Reel', 'Licensed Audio'],
      previewGradient: 'linear-gradient(160deg, #1E293B 0%, #EE4216 62%, #F5C518 100%)',
      previewAccent: '#4ADE80',
      previewLabel: '9:16 VIDEO · 0:34 · AUDIO OK',
      fileName: 'aurelia-coldpress-9x16-master.mp4',
      fileSizeLabel: '24.8 MB',
      notes: 'Cleared Epidemic Sound ambient acoustic bed embedded; safe for TikTok Business & Shorts.',
    },
    {
      id: 'asset-raw-broll-silent',
      workspaceId: 'ws-aurelia',
      title: 'Atelier Pouring B-Roll — Silent Raw Cut (Needs Music)',
      type: 'video',
      aspectRatio: '9:16',
      durationSec: 22,
      hasLicensedAudio: false,
      resolution: '1080 × 1920',
      approvedByEncif: true,
      approvedAt: '2026-12-13T16:40:00Z',
      tags: ['B-Roll', 'Needs Music', 'Vertical'],
      previewGradient: 'linear-gradient(155deg, #27272A 0%, #52525B 50%, #18181B 100%)',
      previewAccent: '#FACC15',
      previewLabel: '9:16 RAW · 0:22 · NO AUDIO',
      fileName: 'aurelia-pouring-broll-silent.mp4',
      fileSizeLabel: '16.2 MB',
      notes: 'Clean macro shots — requires licensed audio track before TikTok/Reels scheduling.',
    },
    {
      id: 'asset-landscape-header',
      workspaceId: 'ws-aurelia',
      title: 'Devon Sea Buckthorn Harvest — 16:9 Case Study Banner',
      type: 'image',
      aspectRatio: '16:9',
      resolution: '2560 × 1440',
      approvedByEncif: true,
      approvedAt: '2026-12-11T09:15:00Z',
      tags: ['LinkedIn', 'Facebook', 'Google Business'],
      previewGradient: 'linear-gradient(135deg, #15803D 0%, #0F172A 65%, #F5C518 100%)',
      previewAccent: '#4ADE80',
      previewLabel: '16:9 LANDSCAPE HEADER',
      fileName: 'aurelia-devon-harvest-16x9.jpg',
      fileSizeLabel: '2.9 MB',
      notes: 'Ideal for LinkedIn article cards, Facebook links and GBP Local Updates.',
    },
    {
      id: 'asset-pin-vertical',
      workspaceId: 'ws-aurelia',
      title: 'Winter Skin Ritual Guide — 2:3 Pinterest Pin Graphic',
      type: 'image',
      aspectRatio: '2:3',
      resolution: '1000 × 1500',
      approvedByEncif: true,
      approvedAt: '2026-12-12T17:50:00Z',
      tags: ['Pinterest', 'Infographic', 'Evergreen'],
      previewGradient: 'linear-gradient(180deg, #991B1B 0%, #EE4216 48%, #18181B 100%)',
      previewAccent: '#FFFFFF',
      previewLabel: '2:3 PINTEREST PIN',
      fileName: 'aurelia-winter-ritual-pin-2x3.png',
      fileSizeLabel: '1.8 MB',
      notes: 'SEO title overlay baked in for high click-through on Pinterest boards.',
    },
    {
      id: 'asset-kestrel-timber',
      workspaceId: 'ws-kestrel',
      title: 'Cross-Laminated Timber Courtyard — Daylight Study',
      type: 'image',
      aspectRatio: '4:5',
      resolution: '2000 × 2500',
      approvedByEncif: true,
      approvedAt: '2026-12-10T10:00:00Z',
      tags: ['Architecture', 'Passive House'],
      previewGradient: 'linear-gradient(135deg, #CA8A04 0%, #27272A 68%, #09090B 100%)',
      previewAccent: '#FACC15',
      previewLabel: '4:5 ARCHITECTURAL STILL',
      fileName: 'kestrel-clt-courtyard-4x5.jpg',
      fileSizeLabel: '4.1 MB',
      notes: 'Approved project photography from Cotswolds passive-house completion.',
    },
    {
      id: 'asset-harbour-sourdough',
      workspaceId: 'ws-harbour',
      title: '5am Wood-Fired Sourdough Bake — 9:16 Vertical Reel',
      type: 'video',
      aspectRatio: '9:16',
      durationSec: 28,
      hasLicensedAudio: true,
      resolution: '1080 × 1920',
      approvedByEncif: true,
      approvedAt: '2026-12-13T07:30:00Z',
      tags: ['Bakery', 'Reels', 'TikTok'],
      previewGradient: 'linear-gradient(145deg, #065F46 0%, #10B981 55%, #09090B 100%)',
      previewAccent: '#4ADE80',
      previewLabel: '9:16 VIDEO · 0:28 · AUDIO OK',
      fileName: 'harbour-sourdough-5am-9x16.mp4',
      fileSizeLabel: '19.5 MB',
      notes: 'Approved vertical reel with crisp crust ASMR + licensed acoustic bed.',
    },
  ];

  const mainBrief: CampaignBrief = {
    id: 'camp-winter-solstice',
    workspaceId: 'ws-aurelia',
    ...DEMO_BRIEF_PRESETS[0],
    createdAt: '2026-12-14T09:00:00Z',
    createdBy: 'Claire Mercer (ENCIF)',
  };

  const kestrelBrief: CampaignBrief = {
    id: 'camp-kestrel-passive',
    workspaceId: 'ws-kestrel',
    title: 'Low-Carbon Timber Extension Case Study',
    objective: 'Generate residential & commercial architecture enquiries',
    coreIdea:
      'By replacing structural steel with UK-sourced cross-laminated timber, our Bristol studio cut embodied carbon by 61% while accelerating on-site assembly to 9 days.',
    targetAudience: 'Private homeowners & sustainable property developers',
    keyTakeaways: [
      '61% lower embodied carbon compared to conventional masonry',
      'Precision CNC joinery reduced site assembly to 9 working days',
      'Triple-glazed passive solar courtyard keeps heating bills under £320/yr',
    ],
    callToAction: 'Download the technical dossier or book a feasibility call',
    landingUrl: 'https://kestrelarch.co.uk/timber-case-study',
    utmCampaign: 'timber_case_study',
    primaryAssetIds: ['asset-kestrel-timber'],
    createdAt: '2026-12-13T10:00:00Z',
    createdBy: 'Claire Mercer (ENCIF)',
  };

  const findAcc = (id: string) => accounts.find((a) => a.id === id)!;
  const findAsset = (id: string) => assets.find((a) => a.id === id)!;

  // Build authentic initial variants showcasing every core workflow state
  const liVariantBase = adapterRegistry
    .get('linkedin')
    .generateDraft(
      mainBrief,
      findAcc('acc-au-li-co'),
      'li_article_post',
      [findAsset('asset-landscape-header')],
      '2026-12-15T09:30:00'
    );

  const igVariantBase = adapterRegistry
    .get('instagram')
    .generateDraft(
      mainBrief,
      findAcc('acc-au-ig-main'),
      'ig_carousel',
      [findAsset('asset-hero-editorial')],
      '2026-12-15T12:00:00'
    );

  const fbVariantBase = adapterRegistry
    .get('facebook')
    .generateDraft(
      mainBrief,
      findAcc('acc-au-fb-main'),
      'fb_page_update',
      [findAsset('asset-landscape-header')],
      '2026-12-15T14:30:00'
    );

  // TikTok intentionally starts with the static editorial photo so user immediately sees
  // the real-time Production Flag ("Needs Video Footage" + "Needs 9:16 Vertical Cut")
  // and can resolve it in 1 click from the Approved Content Bank!
  const ttVariantBase = adapterRegistry
    .get('tiktok')
    .generateDraft(
      mainBrief,
      findAcc('acc-au-tt-main'),
      'tt_video_draft',
      [findAsset('asset-hero-editorial')],
      '2026-12-16T18:00:00'
    );

  const ytVariantBase = adapterRegistry
    .get('youtube')
    .generateDraft(
      mainBrief,
      findAcc('acc-au-yt-main'),
      'yt_short',
      [findAsset('asset-vertical-reel')],
      '2026-12-16T17:00:00'
    );

  // Manual handoff catalog examples: Pinterest Pin & Google Business Profile
  const pinVariantBase = adapterRegistry
    .get('pinterest')
    .generateDraft(
      mainBrief,
      findAcc('acc-au-pin'),
      'pin_standard',
      [findAsset('asset-pin-vertical')],
      '2026-12-17T11:00:00'
    );

  const gbpVariantBase = adapterRegistry
    .get('google_business')
    .generateDraft(
      mainBrief,
      findAcc('acc-au-gbp'),
      'gbp_local_update',
      [findAsset('asset-landscape-header')],
      '2026-12-17T10:00:00'
    );

  // Also include a previously published Founder LinkedIn post for live metrics & reporting
  const liFounderPublishedBase = adapterRegistry
    .get('linkedin')
    .generateDraft(
      mainBrief,
      findAcc('acc-au-li-founder'),
      'li_founder_note',
      [findAsset('asset-hero-editorial')],
      '2026-12-12T08:45:00'
    );

  // Kestrel workspace published & scheduled items
  const kestrelLiBase = adapterRegistry
    .get('linkedin')
    .generateDraft(
      kestrelBrief,
      findAcc('acc-ke-li'),
      'li_article_post',
      [findAsset('asset-kestrel-timber')],
      '2026-12-14T09:00:00'
    );

  const kestrelIgBase = adapterRegistry
    .get('instagram')
    .generateDraft(
      kestrelBrief,
      findAcc('acc-ke-ig'),
      'ig_carousel',
      [findAsset('asset-kestrel-timber')],
      '2026-12-16T12:30:00'
    );

  const variants: ChannelVariant[] = [
    {
      ...liVariantBase,
      id: 'var-au-li-1',
      status: 'scheduled',
      encifApproved: true,
      encifApprovedBy: 'Claire Mercer (ENCIF)',
      encifApprovedAt: '2026-12-14T15:20:00Z',
    },
    {
      ...igVariantBase,
      id: 'var-au-ig-1',
      status: 'scheduled',
      encifApproved: true,
      encifApprovedBy: 'Claire Mercer (ENCIF)',
      encifApprovedAt: '2026-12-14T15:22:00Z',
    },
    {
      ...fbVariantBase,
      id: 'var-au-fb-1',
      status: 'pending_encif_approval',
      encifApproved: false,
    },
    {
      ...ttVariantBase,
      id: 'var-au-tt-1',
      status: 'needs_production',
      encifApproved: false,
    },
    {
      ...ytVariantBase,
      id: 'var-au-yt-1',
      status: 'scheduled',
      encifApproved: true,
      encifApprovedBy: 'Claire Mercer (ENCIF)',
      encifApprovedAt: '2026-12-14T15:30:00Z',
    },
    {
      ...pinVariantBase,
      id: 'var-au-pin-1',
      status: 'manual_handoff_ready',
      encifApproved: true,
      encifApprovedBy: 'Claire Mercer (ENCIF)',
      encifApprovedAt: '2026-12-14T16:00:00Z',
      manualHandoff: {
        reminderSetAt: '2026-12-17T10:45',
        reminderNote: 'Upload to Winter Skincare Rituals board with UTM link',
        downloadedAssetCount: 1,
      },
    },
    {
      ...gbpVariantBase,
      id: 'var-au-gbp-1',
      status: 'manual_handoff_ready',
      encifApproved: true,
      encifApprovedBy: 'Claire Mercer (ENCIF)',
      encifApprovedAt: '2026-12-14T16:10:00Z',
      manualHandoff: {
        reminderSetAt: '2026-12-17T09:45',
        reminderNote: 'Post as Shoreditch Offer Update with Reserve CTA button',
        downloadedAssetCount: 0,
      },
    },
    {
      ...liFounderPublishedBase,
      id: 'var-au-li-founder-pub',
      status: 'published_auto',
      encifApproved: true,
      encifApprovedBy: 'Claire Mercer (ENCIF)',
      encifApprovedAt: '2026-12-11T17:00:00Z',
      queue: {
        ...liFounderPublishedBase.queue,
        attemptCount: 1,
        lastAttemptAt: '2026-12-12T08:45:03Z',
        succeededAt: '2026-12-12T08:45:04Z',
        externalPostId: 'urn:li:share:727389102938',
        externalPostUrl: 'https://www.linkedin.com/feed/update/urn:li:share:727389102938',
      },
      metrics: {
        reach: 18420,
        engagement: 1142,
        clicks: 418,
        trackedEnquiries: 19,
        metricSource: 'LinkedIn Marketing API',
        enquirySource: 'ENCIF UTM Attribution',
        lastSyncedAt: '2026-12-14T22:00:00Z',
      },
    },
    {
      ...kestrelLiBase,
      id: 'var-ke-li-pub',
      status: 'published_auto',
      encifApproved: true,
      encifApprovedBy: 'Claire Mercer (ENCIF)',
      encifApprovedAt: '2026-12-13T16:00:00Z',
      queue: {
        ...kestrelLiBase.queue,
        attemptCount: 1,
        lastAttemptAt: '2026-12-14T09:00:02Z',
        succeededAt: '2026-12-14T09:00:03Z',
        externalPostId: 'urn:li:share:727401994120',
        externalPostUrl: 'https://www.linkedin.com/feed/update/urn:li:share:727401994120',
      },
      metrics: {
        reach: 12640,
        engagement: 684,
        clicks: 295,
        trackedEnquiries: 11,
        metricSource: 'LinkedIn Marketing API',
        enquirySource: 'ENCIF UTM Attribution',
        lastSyncedAt: '2026-12-14T22:00:00Z',
      },
    },
    {
      ...kestrelIgBase,
      id: 'var-ke-ig-1',
      status: 'pending_encif_approval',
      encifApproved: false,
    },
  ];

  // Add realistic baseline published telemetry for Aurelia across IG, FB, TT, YT so cross-platform charts & tables shine immediately
  const baselinePublished: ChannelVariant[] = [
    {
      ...adapterRegistry
        .get('instagram')
        .generateDraft(
          mainBrief,
          findAcc('acc-au-ig-main'),
          'ig_reel',
          [findAsset('asset-vertical-reel')],
          '2026-12-10T18:00:00'
        ),
      id: 'var-au-ig-pub-0',
      status: 'published_auto',
      encifApproved: true,
      encifApprovedBy: 'Claire Mercer (ENCIF)',
      encifApprovedAt: '2026-12-09T16:00:00Z',
      queue: {
        idempotencyKey: 'rupa:camp-winter-solstice:acc-au-ig-main:ig_reel:2026-12-10T18:00',
        attemptCount: 1,
        lastAttemptAt: '2026-12-10T18:00:02Z',
        succeededAt: '2026-12-10T18:00:04Z',
        externalPostId: 'ig_media_1804920194',
        externalPostUrl: 'https://www.instagram.com/reel/C_winterSolsticeDemo/',
      },
      metrics: {
        reach: 34280,
        engagement: 2940,
        clicks: 612,
        trackedEnquiries: 27,
        metricSource: 'Meta Graph Insights API',
        enquirySource: 'ENCIF UTM Attribution',
        lastSyncedAt: '2026-12-14T22:00:00Z',
      },
    },
    {
      ...adapterRegistry
        .get('tiktok')
        .generateDraft(
          mainBrief,
          findAcc('acc-au-tt-main'),
          'tt_video_draft',
          [findAsset('asset-vertical-reel')],
          '2026-12-11T19:00:00'
        ),
      id: 'var-au-tt-pub-0',
      status: 'published_auto',
      encifApproved: true,
      encifApprovedBy: 'Claire Mercer (ENCIF)',
      encifApprovedAt: '2026-12-10T17:15:00Z',
      queue: {
        idempotencyKey: 'rupa:camp-winter-solstice:acc-au-tt-main:tt_video_draft:2026-12-11T19:00',
        attemptCount: 1,
        lastAttemptAt: '2026-12-11T19:00:01Z',
        succeededAt: '2026-12-11T19:00:05Z',
        externalPostId: 'tt_pub_74492019482',
        externalPostUrl: 'https://www.tiktok.com/@aurelia.studio/video/74492019482',
      },
      metrics: {
        reach: 48910,
        engagement: 4320,
        clicks: 520,
        trackedEnquiries: 16,
        metricSource: 'TikTok Display & Research API',
        enquirySource: 'ENCIF UTM Attribution',
        lastSyncedAt: '2026-12-14T22:00:00Z',
      },
    },
    {
      ...adapterRegistry
        .get('youtube')
        .generateDraft(
          mainBrief,
          findAcc('acc-au-yt-main'),
          'yt_short',
          [findAsset('asset-vertical-reel')],
          '2026-12-11T16:30:00'
        ),
      id: 'var-au-yt-pub-0',
      status: 'published_auto',
      encifApproved: true,
      encifApprovedBy: 'Claire Mercer (ENCIF)',
      encifApprovedAt: '2026-12-10T17:20:00Z',
      queue: {
        idempotencyKey: 'rupa:camp-winter-solstice:acc-au-yt-main:yt_short:2026-12-11T16:30',
        attemptCount: 1,
        lastAttemptAt: '2026-12-11T16:30:01Z',
        succeededAt: '2026-12-11T16:30:04Z',
        externalPostId: 'yt_short_v9Kx82LmQ',
        externalPostUrl: 'https://youtube.com/shorts/v9Kx82LmQ',
      },
      metrics: {
        reach: 21540,
        engagement: 1580,
        clicks: 334,
        trackedEnquiries: 14,
        metricSource: 'YouTube Analytics API',
        enquirySource: 'ENCIF UTM Attribution',
        lastSyncedAt: '2026-12-14T22:00:00Z',
      },
    },
    {
      ...adapterRegistry
        .get('facebook')
        .generateDraft(
          mainBrief,
          findAcc('acc-au-fb-main'),
          'fb_page_update',
          [findAsset('asset-landscape-header')],
          '2026-12-12T13:00:00'
        ),
      id: 'var-au-fb-pub-0',
      status: 'published_auto',
      encifApproved: true,
      encifApprovedBy: 'Claire Mercer (ENCIF)',
      encifApprovedAt: '2026-12-11T15:00:00Z',
      queue: {
        idempotencyKey: 'rupa:camp-winter-solstice:acc-au-fb-main:fb_page_update:2026-12-12T13:00',
        attemptCount: 1,
        lastAttemptAt: '2026-12-12T13:00:02Z',
        succeededAt: '2026-12-12T13:00:03Z',
        externalPostId: 'fb_post_9920184712',
        externalPostUrl: 'https://facebook.com/aureliabotanicals/posts/9920184712',
      },
      metrics: {
        reach: 11290,
        engagement: 745,
        clicks: 289,
        trackedEnquiries: 9,
        metricSource: 'Meta Page Insights API',
        enquirySource: 'ENCIF UTM Attribution',
        lastSyncedAt: '2026-12-14T22:00:00Z',
      },
    },
    {
      ...adapterRegistry
        .get('pinterest')
        .generateDraft(
          mainBrief,
          findAcc('acc-au-pin'),
          'pin_standard',
          [findAsset('asset-pin-vertical')],
          '2026-12-13T11:00:00'
        ),
      id: 'var-au-pin-pub-0',
      status: 'published_manual',
      encifApproved: true,
      encifApprovedBy: 'Claire Mercer (ENCIF)',
      encifApprovedAt: '2026-12-12T18:00:00Z',
      manualHandoff: {
        livePostUrl: 'https://www.pinterest.co.uk/pin/891048291042/',
        handedOffBy: 'Claire Mercer (ENCIF)',
        completedAt: '2026-12-13T11:06:00Z',
        downloadedAssetCount: 1,
      },
      metrics: {
        reach: 9410,
        engagement: 612,
        clicks: 384,
        trackedEnquiries: 8,
        metricSource: 'Manual URL + UTM Tracker',
        enquirySource: 'ENCIF UTM Attribution',
        lastSyncedAt: '2026-12-14T22:00:00Z',
      },
    },
  ];

  const allVariants = [...variants, ...baselinePublished];

  const publishedIdempotencyLedger: RupaAppState['publishedIdempotencyLedger'] = {};
  for (const v of allVariants) {
    if (v.status === 'published_auto' && v.queue.externalPostId && v.queue.externalPostUrl) {
      publishedIdempotencyLedger[v.queue.idempotencyKey] = {
        variantId: v.id,
        accountId: v.accountId,
        platformId: v.platformId,
        externalPostId: v.queue.externalPostId,
        externalPostUrl: v.queue.externalPostUrl,
        publishedAt: v.queue.succeededAt ?? v.scheduledFor,
      };
    }
  }

  const inbox: InboxInteraction[] = [
    {
      id: 'inb-1',
      workspaceId: 'ws-aurelia',
      platformId: 'instagram',
      accountId: 'acc-au-ig-main',
      variantId: 'var-au-ig-pub-0',
      kind: 'comment',
      authorName: 'Sienna Ward',
      authorHandle: '@sienna.interiors',
      message: 'Is the Winter Solstice serum safe for rosacea-prone skin? Love that it is refillable!',
      timestamp: '2026-12-14T21:18:00Z',
      status: 'open',
      sourceLabel: 'Meta Instagram Comments API',
      canReplyViaApi: true,
      nativeUrl: 'https://www.instagram.com/reel/C_winterSolsticeDemo/',
    },
    {
      id: 'inb-2',
      workspaceId: 'ws-aurelia',
      platformId: 'linkedin',
      accountId: 'acc-au-li-founder',
      variantId: 'var-au-li-founder-pub',
      kind: 'comment',
      authorName: 'Oliver Grant',
      authorHandle: 'Buyer · Albion Concept Stores',
      message: 'Would love to sample the Devon sea buckthorn batch for our 4 London concept stores in Q1.',
      timestamp: '2026-12-14T19:42:00Z',
      status: 'open',
      sourceLabel: 'LinkedIn Comments API',
      canReplyViaApi: true,
      nativeUrl: 'https://www.linkedin.com/feed/update/urn:li:share:727389102938',
    },
    {
      id: 'inb-3',
      workspaceId: 'ws-aurelia',
      platformId: 'facebook',
      accountId: 'acc-au-fb-main',
      kind: 'dm',
      authorName: 'Hannah Pritchard',
      authorHandle: 'Messenger Enquiry',
      message: 'Hi! Are there still spaces left for the Saturday refill bar in Shoreditch?',
      timestamp: '2026-12-14T18:10:00Z',
      status: 'replied',
      replyText: 'Hi Hannah! Yes — we have 6 slots open for Saturday 11am and 2pm. Here is your direct booking link.',
      repliedAt: '2026-12-14T18:24:00Z',
      sourceLabel: 'Meta Messenger API',
      canReplyViaApi: true,
      nativeUrl: 'https://facebook.com/aureliabotanicals',
    },
    {
      id: 'inb-4',
      workspaceId: 'ws-aurelia',
      platformId: 'youtube',
      accountId: 'acc-au-yt-main',
      variantId: 'var-au-yt-pub-0',
      kind: 'comment',
      authorName: 'Botanical Lab UK',
      authorHandle: '@BotanicalLabUK',
      message: 'Incredible colour on that cold-pressed sea buckthorn oil. What temperature do you press at?',
      timestamp: '2026-12-14T16:05:00Z',
      status: 'open',
      sourceLabel: 'YouTube Data API v3 (CommentThreads)',
      canReplyViaApi: true,
      nativeUrl: 'https://youtube.com/shorts/v9Kx82LmQ',
    },
    {
      id: 'inb-5',
      workspaceId: 'ws-aurelia',
      platformId: 'google_business',
      accountId: 'acc-au-gbp',
      kind: 'review',
      authorName: 'Priya Nair',
      authorHandle: 'Google Maps · 5★ Review',
      message: 'Popped into the Shoreditch apothecary for a refill — zero waste packaging and super knowledgeable staff.',
      timestamp: '2026-12-13T15:30:00Z',
      status: 'open',
      sourceLabel: 'GBP Reviews (Native Link — OAuth Pending)',
      canReplyViaApi: false,
      nativeUrl: 'https://business.google.com/',
    },
    {
      id: 'inb-6',
      workspaceId: 'ws-kestrel',
      platformId: 'linkedin',
      accountId: 'acc-ke-li',
      variantId: 'var-ke-li-pub',
      kind: 'comment',
      authorName: 'Marcus Bell',
      authorHandle: 'Director · Severn Eco Homes',
      message: '9-day on-site CLT assembly is impressive. Who fabricated the CNC joinery?',
      timestamp: '2026-12-14T14:20:00Z',
      status: 'open',
      sourceLabel: 'LinkedIn Comments API',
      canReplyViaApi: true,
      nativeUrl: 'https://www.linkedin.com/feed/update/urn:li:share:727401994120',
    },
  ];

  return {
    activeWorkspaceId: 'ws-aurelia',
    workspaces,
    accounts,
    assets,
    campaigns: [mainBrief, kestrelBrief],
    variants: allVariants,
    inbox,
    publishedIdempotencyLedger,
    queueLogs: [
      {
        id: 'log-init-1',
        timestamp: '2026-12-14T22:00:00Z',
        level: 'info',
        message: 'Rupa Demo Mode active · 11 platform adapters registered · ENCIF Final Approval gate enforced.',
      },
      {
        id: 'log-init-2',
        timestamp: '2026-12-14T22:05:00Z',
        level: 'warning',
        message: 'TikTok draft (var-au-tt-1) flagged for production: attach 9:16 vertical video before scheduling.',
      },
    ],
    simulatedFailurePlatformId: null,
  };
}
