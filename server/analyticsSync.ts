import { PlatformId, PrismaClient } from '@prisma/client';
import { decryptSecret } from './crypto.js';
import { redactSignedUrls } from './errorSanitizer.js';
import { evaluateInsightsEligibility } from './oauthProviders.js';

const META_GRAPH_VERSION = 'v21.0';
const META_GRAPH_BASE = `https://graph.facebook.com/${META_GRAPH_VERSION}`;

// Injectable fetch hook strictly for NODE_ENV === 'test' deterministic analytics tests
let testAnalyticsFetchOverride: typeof fetch | null = null;

export function setAnalyticsFetchForTests(fn: typeof fetch | null) {
  if (process.env.NODE_ENV !== 'test') {
    throw new Error('setAnalyticsFetchForTests may only be used when NODE_ENV === "test".');
  }
  testAnalyticsFetchOverride = fn;
}

function getAnalyticsFetch(): typeof fetch {
  if (process.env.NODE_ENV === 'test' && testAnalyticsFetchOverride) {
    return testAnalyticsFetchOverride;
  }
  return fetch;
}

/**
 * Current official Meta Graph API (v21/v22+) metric availability reference per post type.
 * - Instagram Media Insights: unified `views` replaced deprecated `impressions`/`plays`;
 *   `reach`, `likes`, `comments`, `shares`, `saved`, `total_interactions` are supported on
 *   IMAGE, CAROUSEL_ALBUM (parent), and REELS/VIDEO. Post-level outbound link clicks are NOT exposed.
 * - Facebook Page Post Insights: `post_media_view` and `post_total_media_view_unique` replaced
 *   deprecated `post_impressions` / `post_impressions_unique`; `post_clicks` and
 *   `post_reactions_by_type_total` are deprecated on `/insights`, so engagement is read from
 *   the post node fields `reactions.summary(total_count)`, `comments.summary(total_count)`, `shares`.
 */
export const PROVIDER_POST_METRIC_DOCS = {
  INSTAGRAM: {
    requiredPermissions: ['instagram_basic', 'instagram_manage_insights'],
    byPostType: {
      IMAGE: ['views', 'reach', 'likes', 'comments', 'shares', 'saved', 'total_interactions'],
      CAROUSEL_ALBUM: ['views', 'reach', 'likes', 'comments', 'shares', 'saved', 'total_interactions'],
      REELS: ['views', 'reach', 'likes', 'comments', 'shares', 'saved', 'total_interactions'],
      VIDEO: ['views', 'reach', 'likes', 'comments', 'shares', 'saved', 'total_interactions'],
    },
    unavailableMetrics: ['clicks'],
    docsUrl: 'https://developers.facebook.com/docs/instagram-platform/reference/instagram-media/insights',
  },
  FACEBOOK: {
    requiredPermissions: ['pages_read_engagement', 'pages_read_user_content', 'read_insights'],
    byPostType: {
      FB_FEED: ['post_media_view', 'post_total_media_view_unique', 'reactions', 'comments', 'shares'],
      FB_PHOTO: ['post_media_view', 'post_total_media_view_unique', 'reactions', 'comments', 'shares'],
      FB_VIDEO: ['post_media_view', 'post_total_media_view_unique', 'reactions', 'comments', 'shares'],
    },
    endpointScopes: {
      postObjectEngagement: 'GET /{post-id}?fields=shares,reactions.summary(true).limit(0) requires pages_read_engagement',
      postObjectComments: 'GET /{post-id}?fields=comments.summary(true).limit(0) requires pages_read_user_content',
      postInsights: 'GET /{post-id}/insights?metric=post_media_view,post_total_media_view_unique requires read_insights + pages_read_engagement',
    },
    unavailableMetrics: ['clicks'],
    docsUrl: 'https://developers.facebook.com/docs/graph-api/reference/v21.0/insights',
  },
} as const;

interface MetaGraphErrorPayload {
  message?: string;
  type?: string;
  code?: number;
  error_subcode?: number;
  error_user_msg?: string;
}

async function fetchMetaJson(
  httpFetch: typeof fetch,
  url: string
): Promise<{
  ok: boolean;
  status: number;
  json: Record<string, any>;
  error?: MetaGraphErrorPayload;
}> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const res = await httpFetch(url, { method: 'GET', signal: controller.signal });
    const text = await res.text();
    let json: Record<string, any> = {};
    try {
      json = text ? (JSON.parse(text) as Record<string, any>) : {};
    } catch {
      json = {};
    }
    const errObj =
      json && typeof json.error === 'object' && json.error
        ? (json.error as MetaGraphErrorPayload)
        : undefined;
    return { ok: res.ok && !errObj, status: res.status, json, error: errObj };
  } finally {
    clearTimeout(timer);
  }
}

function parseMetaPermissionError(params: {
  platformId: 'INSTAGRAM' | 'FACEBOOK';
  status: number;
  error?: MetaGraphErrorPayload;
  grantedScopes: string[];
  endpointKind: 'insights' | 'object';
}): {
  isPermissionError: boolean;
  isInvalidMetricError: boolean;
  missingPermissions: string[];
  needsReconnect: boolean;
  errorCode: string;
  errorMessage: string;
} {
  const code = params.error?.code;
  const subcode = params.error?.error_subcode;
  const rawMsg = params.error?.error_user_msg || params.error?.message || `HTTP ${params.status}`;
  const lower = rawMsg.toLowerCase();
  const codeTag = code ? `META_${code}${subcode ? `_${subcode}` : ''}` : `HTTP_${params.status}`;

  // Detect invalid/unsupported metric (#100) separately from permission denial
  const isInvalidMetricError =
    code === 100 &&
    (lower.includes('valid insights metric') ||
      lower.includes('must be one of') ||
      lower.includes('metric') ||
      lower.includes('not supported'));

  if (isInvalidMetricError) {
    return {
      isPermissionError: false,
      isInvalidMetricError: true,
      missingPermissions: [],
      needsReconnect: false,
      errorCode: codeTag,
      errorMessage: redactSignedUrls(rawMsg) || 'Unsupported insights metric for this post type.',
    };
  }

  // Detect expired/revoked OAuth token (#190)
  if (code === 190 || lower.includes('access token') || lower.includes('session has expired')) {
    return {
      isPermissionError: true,
      isInvalidMetricError: false,
      missingPermissions: [],
      needsReconnect: true,
      errorCode: codeTag,
      errorMessage: `${
        params.platformId === 'INSTAGRAM' ? 'Instagram' : 'Facebook'
      } OAuth access token expired or was revoked (${codeTag}). Reconnect this account in Channels to resume live analytics sync.`,
    };
  }

  const detectedPerms = new Set<string>();
  const knownScopes = [
    'instagram_manage_insights',
    'instagram_basic',
    'read_insights',
    'pages_read_engagement',
    'pages_show_list',
    'pages_read_user_content',
  ];
  for (const s of knownScopes) {
    if (lower.includes(s)) detectedPerms.add(s);
  }

  const isPermCode =
    code === 10 ||
    code === 200 ||
    code === 294 ||
    params.status === 401 ||
    params.status === 403 ||
    lower.includes('permission') ||
    lower.includes('not authorized') ||
    lower.includes('requires the');

  if (isPermCode) {
    if (detectedPerms.size === 0) {
      if (params.platformId === 'INSTAGRAM') {
        if (params.endpointKind === 'insights') detectedPerms.add('instagram_manage_insights');
        if (!params.grantedScopes.includes('instagram_manage_insights')) {
          detectedPerms.add('instagram_manage_insights');
        }
        if (!params.grantedScopes.includes('instagram_basic')) {
          detectedPerms.add('instagram_basic');
        }
      } else {
        if (params.endpointKind === 'insights') {
          if (!params.grantedScopes.includes('read_insights')) detectedPerms.add('read_insights');
          if (!params.grantedScopes.includes('pages_read_engagement')) {
            detectedPerms.add('pages_read_engagement');
          }
          if (detectedPerms.size === 0) detectedPerms.add('read_insights');
        } else {
          if (!params.grantedScopes.includes('pages_read_engagement')) {
            detectedPerms.add('pages_read_engagement');
          }
          if (!params.grantedScopes.includes('pages_read_user_content')) {
            detectedPerms.add('pages_read_user_content');
          }
          if (detectedPerms.size === 0) {
            detectedPerms.add('pages_read_user_content');
          }
        }
      }
    }

    const permList = Array.from(detectedPerms);
    const label = params.platformId === 'INSTAGRAM' ? 'Instagram' : 'Facebook';
    return {
      isPermissionError: true,
      isInvalidMetricError: false,
      missingPermissions: permList,
      needsReconnect: true,
      errorCode: codeTag,
      errorMessage: `Provider denied ${label} insights access. Missing permission(s): ${permList.join(
        ', '
      )}. Reconnect this ${label} account in Channels and grant Insights access.`,
    };
  }

  // Non-permission Meta limits (e.g., Facebook Page < 100 followers or brand-new post not yet indexed)
  return {
    isPermissionError: false,
    isInvalidMetricError: false,
    missingPermissions: [],
    needsReconnect: false,
    errorCode: codeTag,
    errorMessage:
      redactSignedUrls(`${rawMsg} (Meta code ${code ?? params.status})`) ||
      'Provider insights request failed.',
  };
}

function extractInsightMetricValue(
  data: Array<{ name?: string; values?: Array<{ value?: unknown }> }> | undefined,
  metricName: string
): number | null {
  if (!Array.isArray(data)) return null;
  const entry = data.find((d) => d?.name === metricName);
  if (!entry || !Array.isArray(entry.values) || entry.values.length === 0) return null;
  const raw = entry.values[0]?.value;
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.max(0, Math.round(raw));
  if (typeof raw === 'string' && raw.trim() !== '' && Number.isFinite(Number(raw))) {
    return Math.max(0, Math.round(Number(raw)));
  }
  return null;
}

function asNonNegInt(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.max(0, Math.round(value));
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) {
    return Math.max(0, Math.round(Number(value)));
  }
  return null;
}

export interface PostAnalyticsSyncTrace {
  variantId: string;
  platformId: PlatformId;
  accountId: string;
  accountDisplayName: string;
  externalPostId: string | null;
  postType: string | null;
  syncStatus: 'SYNCED' | 'FAILED' | 'SKIPPED';
  metrics: {
    views: number | null;
    reach: number | null;
    engagement: number | null;
    likes: number | null;
    commentsCount: number | null;
    shares: number | null;
    saves: number | null;
    clicks: number | null;
  };
  availableMetrics: string[];
  metricSource: string;
  missingPermissions: string[];
  needsReconnect: boolean;
  errorCode: string | null;
  errorMessage: string | null;
  syncedAt: string | null;
}

async function fetchInstagramPostMetrics(params: {
  externalPostId: string;
  formatId: string;
  accessToken: string;
  grantedScopes: string[];
  httpFetch: typeof fetch;
}): Promise<{
  ok: boolean;
  postType: string;
  views: number | null;
  reach: number | null;
  engagement: number | null;
  likes: number | null;
  commentsCount: number | null;
  shares: number | null;
  saves: number | null;
  clicks: null;
  availableMetrics: string[];
  metricSource: string;
  missingPermissions: string[];
  needsReconnect: boolean;
  errorCode: string | null;
  errorMessage: string | null;
}> {
  const { externalPostId, formatId, accessToken, grantedScopes, httpFetch } = params;

  // Step 1: Read Instagram Media node metadata + basic organic counts (instagram_basic)
  const mediaUrl = `${META_GRAPH_BASE}/${encodeURIComponent(
    externalPostId
  )}?fields=id,media_type,media_product_type,like_count,comments_count,permalink&access_token=${encodeURIComponent(
    accessToken
  )}`;
  const mediaRes = await fetchMetaJson(httpFetch, mediaUrl);

  let detectedType =
    formatId === 'ig_reel'
      ? 'REELS'
      : formatId === 'ig_carousel'
      ? 'CAROUSEL_ALBUM'
      : 'IMAGE';
  let baseLikes: number | null = null;
  let baseComments: number | null = null;

  if (mediaRes.ok) {
    const productType = String(mediaRes.json.media_product_type || '').toUpperCase();
    const mediaType = String(mediaRes.json.media_type || '').toUpperCase();
    if (productType === 'REELS') detectedType = 'REELS';
    else if (mediaType === 'CAROUSEL_ALBUM') detectedType = 'CAROUSEL_ALBUM';
    else if (mediaType === 'VIDEO') detectedType = 'VIDEO';
    else if (mediaType === 'IMAGE') detectedType = 'IMAGE';

    baseLikes = asNonNegInt(mediaRes.json.like_count);
    baseComments = asNonNegInt(mediaRes.json.comments_count);
  } else {
    const parsed = parseMetaPermissionError({
      platformId: 'INSTAGRAM',
      status: mediaRes.status,
      error: mediaRes.error,
      grantedScopes,
      endpointKind: 'object',
    });
    if (parsed.isPermissionError) {
      return {
        ok: false,
        postType: detectedType,
        views: null,
        reach: null,
        engagement: null,
        likes: null,
        commentsCount: null,
        shares: null,
        saves: null,
        clicks: null,
        availableMetrics: [],
        metricSource: `Instagram Graph API ${META_GRAPH_VERSION} (Access Denied)`,
        missingPermissions: parsed.missingPermissions,
        needsReconnect: parsed.needsReconnect,
        errorCode: parsed.errorCode,
        errorMessage: parsed.errorMessage,
      };
    }
  }

  // Step 2: Query current official Instagram Media Insights metrics (v21/v22+ — NO deprecated impressions/plays!)
  const requestedMetrics = [
    'views',
    'reach',
    'likes',
    'comments',
    'shares',
    'saved',
    'total_interactions',
  ];
  const insightsUrl = `${META_GRAPH_BASE}/${encodeURIComponent(
    externalPostId
  )}/insights?metric=${requestedMetrics.join(',')}&access_token=${encodeURIComponent(accessToken)}`;
  let insightsRes = await fetchMetaJson(httpFetch, insightsUrl);

  let insightRows: Array<{ name?: string; values?: Array<{ value?: unknown }> }> = [];

  if (insightsRes.ok) {
    insightRows = Array.isArray(insightsRes.json.data) ? insightsRes.json.data : [];
  } else {
    const parsed = parseMetaPermissionError({
      platformId: 'INSTAGRAM',
      status: insightsRes.status,
      error: insightsRes.error,
      grantedScopes,
      endpointKind: 'insights',
    });

    if (parsed.isInvalidMetricError) {
      // Meta rejects the entire batch if one metric isn't supported for this media product type;
      // probe each supported metric individually so we still capture all real available metrics.
      for (const m of requestedMetrics) {
        const singleUrl = `${META_GRAPH_BASE}/${encodeURIComponent(
          externalPostId
        )}/insights?metric=${m}&access_token=${encodeURIComponent(accessToken)}`;
        const singleRes = await fetchMetaJson(httpFetch, singleUrl);
        if (singleRes.ok && Array.isArray(singleRes.json.data)) {
          insightRows.push(...singleRes.json.data);
        }
      }
      if (insightRows.length === 0) {
        return {
          ok: false,
          postType: detectedType,
          views: null,
          reach: null,
          engagement: null,
          likes: baseLikes,
          commentsCount: baseComments,
          shares: null,
          saves: null,
          clicks: null,
          availableMetrics: [],
          metricSource: `Instagram Graph API ${META_GRAPH_VERSION} (Insights Unavailable)`,
          missingPermissions: [],
          needsReconnect: false,
          errorCode: parsed.errorCode,
          errorMessage: parsed.errorMessage,
        };
      }
    } else {
      return {
        ok: false,
        postType: detectedType,
        views: null,
        reach: null,
        engagement: null,
        likes: null,
        commentsCount: null,
        shares: null,
        saves: null,
        clicks: null,
        availableMetrics: [],
        metricSource: `Instagram Graph API ${META_GRAPH_VERSION} (Insights Error)`,
        missingPermissions: parsed.missingPermissions,
        needsReconnect: parsed.needsReconnect,
        errorCode: parsed.errorCode,
        errorMessage: parsed.errorMessage,
      };
    }
  }

  const views = extractInsightMetricValue(insightRows, 'views');
  const reach = extractInsightMetricValue(insightRows, 'reach');
  const likes = extractInsightMetricValue(insightRows, 'likes') ?? baseLikes;
  const commentsCount = extractInsightMetricValue(insightRows, 'comments') ?? baseComments;
  const shares = extractInsightMetricValue(insightRows, 'shares');
  const saves = extractInsightMetricValue(insightRows, 'saved');
  const totalInteractions = extractInsightMetricValue(insightRows, 'total_interactions');

  // Compute engagement strictly from confirmed metrics (never synthesize 0 when all are null)
  let engagement: number | null = totalInteractions;
  if (engagement === null) {
    const parts = [likes, commentsCount, shares, saves].filter(
      (n): n is number => typeof n === 'number'
    );
    if (parts.length > 0) {
      engagement = parts.reduce((sum, n) => sum + n, 0);
    }
  }

  const availableMetrics: string[] = [];
  if (views !== null) availableMetrics.push('views');
  if (reach !== null) availableMetrics.push('reach');
  if (engagement !== null) availableMetrics.push('engagement');
  if (likes !== null) availableMetrics.push('likes');
  if (commentsCount !== null) availableMetrics.push('comments');
  if (shares !== null) availableMetrics.push('shares');
  if (saves !== null) availableMetrics.push('saved');

  return {
    ok: true,
    postType: detectedType,
    views,
    reach,
    engagement,
    likes,
    commentsCount,
    shares,
    saves,
    // Instagram Media Insights does NOT expose post-level link clicks
    clicks: null,
    availableMetrics,
    metricSource: `Instagram Graph API ${META_GRAPH_VERSION} (${detectedType} Insights)`,
    missingPermissions: [],
    needsReconnect: false,
    errorCode: null,
    errorMessage: null,
  };
}

async function fetchFacebookPostMetrics(params: {
  externalPostId: string;
  formatId: string;
  accessToken: string;
  grantedScopes: string[];
  httpFetch: typeof fetch;
}): Promise<{
  ok: boolean;
  postType: string;
  views: number | null;
  reach: number | null;
  engagement: number | null;
  likes: number | null;
  commentsCount: number | null;
  shares: number | null;
  saves: null;
  clicks: null;
  availableMetrics: string[];
  metricSource: string;
  missingPermissions: string[];
  needsReconnect: boolean;
  errorCode: string | null;
  errorMessage: string | null;
}> {
  const { externalPostId, formatId, accessToken, grantedScopes, httpFetch } = params;
  const postType =
    formatId.includes('video') || formatId.includes('reel')
      ? 'FB_VIDEO'
      : formatId.includes('photo')
      ? 'FB_PHOTO'
      : 'FB_FEED';

  // Step 1: Read Page Post object engagement counters:
  // - `shares` and `reactions.summary(true).limit(0)` require `pages_read_engagement`.
  // - `comments.summary(true).limit(0)` reads user-generated comments and requires `pages_read_user_content`.
  // Avoids deprecated `post_reactions_by_type_total` on /insights.
  const objUrl = `${META_GRAPH_BASE}/${encodeURIComponent(
    externalPostId
  )}?fields=id,permalink_url,shares,reactions.summary(true).limit(0),comments.summary(true).limit(0)&access_token=${encodeURIComponent(
    accessToken
  )}`;
  const objRes = await fetchMetaJson(httpFetch, objUrl);

  let likes: number | null = null;
  let commentsCount: number | null = null;
  let shares: number | null = null;
  let objPermFailure: ReturnType<typeof parseMetaPermissionError> | null = null;

  if (objRes.ok) {
    likes = asNonNegInt(objRes.json.reactions?.summary?.total_count);
    commentsCount = asNonNegInt(objRes.json.comments?.summary?.total_count);
    // Note: Facebook omits the `shares` field when a post has 0 shares, so only count shares when present
    shares = asNonNegInt(objRes.json.shares?.count);
  } else {
    const parsed = parseMetaPermissionError({
      platformId: 'FACEBOOK',
      status: objRes.status,
      error: objRes.error,
      grantedScopes,
      endpointKind: 'object',
    });
    if (parsed.isPermissionError) {
      objPermFailure = parsed;
    }
  }

  // Step 2: Query current official Facebook Page Post Insights metrics (v21/v22+)
  // Uses `post_media_view` and `post_total_media_view_unique` — NEVER deprecated `post_impressions` or `post_clicks`.
  const fbMetrics = ['post_media_view', 'post_total_media_view_unique'];
  const insightsUrl = `${META_GRAPH_BASE}/${encodeURIComponent(
    externalPostId
  )}/insights?metric=${fbMetrics.join(',')}&period=lifetime&access_token=${encodeURIComponent(
    accessToken
  )}`;
  const insightsRes = await fetchMetaJson(httpFetch, insightsUrl);

  let insightRows: Array<{ name?: string; values?: Array<{ value?: unknown }> }> = [];
  let insightsPermFailure: ReturnType<typeof parseMetaPermissionError> | null = null;
  let insightsOtherFailure: { errorCode: string; errorMessage: string } | null = null;

  if (insightsRes.ok) {
    insightRows = Array.isArray(insightsRes.json.data) ? insightsRes.json.data : [];
  } else {
    const parsed = parseMetaPermissionError({
      platformId: 'FACEBOOK',
      status: insightsRes.status,
      error: insightsRes.error,
      grantedScopes,
      endpointKind: 'insights',
    });
    if (parsed.isInvalidMetricError) {
      for (const m of fbMetrics) {
        const singleUrl = `${META_GRAPH_BASE}/${encodeURIComponent(
          externalPostId
        )}/insights?metric=${m}&period=lifetime&access_token=${encodeURIComponent(accessToken)}`;
        const singleRes = await fetchMetaJson(httpFetch, singleUrl);
        if (singleRes.ok && Array.isArray(singleRes.json.data)) {
          insightRows.push(...singleRes.json.data);
        }
      }
    } else if (parsed.isPermissionError) {
      insightsPermFailure = parsed;
    } else {
      insightsOtherFailure = {
        errorCode: parsed.errorCode,
        errorMessage: parsed.errorMessage,
      };
    }
  }

  if (objPermFailure || insightsPermFailure) {
    const missingSet = new Set<string>([
      ...(objPermFailure?.missingPermissions || []),
      ...(insightsPermFailure?.missingPermissions || []),
    ]);
    const primary = insightsPermFailure || objPermFailure!;
    const missingPermissions = Array.from(missingSet);
    return {
      ok: false,
      postType,
      views: null,
      reach: null,
      engagement: null,
      likes: null,
      commentsCount: null,
      shares: null,
      saves: null,
      clicks: null,
      availableMetrics: [],
      metricSource: `Facebook Graph API ${META_GRAPH_VERSION} (Access Denied)`,
      missingPermissions,
      needsReconnect: primary.needsReconnect,
      errorCode: primary.errorCode,
      errorMessage:
        missingPermissions.length > 0
          ? `Provider denied Facebook insights access. Missing permission(s): ${missingPermissions.join(
              ', '
            )}. Reconnect this Facebook Page in Channels and grant Insights access.`
          : primary.errorMessage,
    };
  }

  const views = extractInsightMetricValue(insightRows, 'post_media_view');
  const reach = extractInsightMetricValue(insightRows, 'post_total_media_view_unique');

  const engParts = [likes, commentsCount, shares].filter(
    (n): n is number => typeof n === 'number'
  );
  const engagement = engParts.length > 0 ? engParts.reduce((s, n) => s + n, 0) : null;

  if (views === null && reach === null && engagement === null && insightsOtherFailure) {
    return {
      ok: false,
      postType,
      views: null,
      reach: null,
      engagement: null,
      likes: null,
      commentsCount: null,
      shares: null,
      saves: null,
      clicks: null,
      availableMetrics: [],
      metricSource: `Facebook Graph API ${META_GRAPH_VERSION} (Insights Error)`,
      missingPermissions: [],
      needsReconnect: false,
      errorCode: insightsOtherFailure.errorCode,
      errorMessage: insightsOtherFailure.errorMessage,
    };
  }

  const availableMetrics: string[] = [];
  if (views !== null) availableMetrics.push('post_media_view');
  if (reach !== null) availableMetrics.push('post_total_media_view_unique');
  if (engagement !== null) availableMetrics.push('engagement');
  if (likes !== null) availableMetrics.push('reactions');
  if (commentsCount !== null) availableMetrics.push('comments');
  if (shares !== null) availableMetrics.push('shares');

  return {
    ok: true,
    postType,
    views,
    reach,
    engagement,
    likes,
    commentsCount,
    shares,
    saves: null,
    // Meta deprecated `post_clicks` on Graph API v13+/v21+; keep strictly null (dash)
    clicks: null,
    availableMetrics,
    metricSource: `Facebook Graph API ${META_GRAPH_VERSION} (${postType} Insights)`,
    missingPermissions: [],
    needsReconnect: false,
    errorCode: null,
    errorMessage: null,
  };
}

export interface WorkspaceAnalyticsSyncResult {
  workspaceId: string;
  attemptedAt: string;
  status: 'AWAITING_FIRST_SYNC' | 'SYNCED' | 'FAILED';
  syncedCount: number;
  failedCount: number;
  skippedCount: number;
  summaryMessage: string;
  traces: PostAnalyticsSyncTrace[];
}

/**
 * Syncs live provider analytics for all published Facebook & Instagram posts in a workspace
 * that have a confirmed provider `externalPostId`.
 * - Upserts one canonical `PostMetricSnapshot` row per `variantId` (idempotent — zero double counting).
 * - Preserves `null` for unavailable metrics so UI renders `—` and displays `0` ONLY when the provider confirms `0`.
 * - Records exact missing permissions and `needsReconnect` when Meta denies access.
 */
export async function syncWorkspaceAnalytics(
  db: PrismaClient,
  workspaceId: string,
  options?: { variantId?: string }
): Promise<WorkspaceAnalyticsSyncResult> {
  const attemptedAt = new Date();
  const httpFetch = getAnalyticsFetch();

  const variants = await db.channelVariant.findMany({
    where: {
      workspaceId,
      ...(options?.variantId ? { id: options.variantId } : {}),
      status: { in: ['PUBLISHED_AUTO', 'PUBLISHED_MANUAL'] },
      platformId: { in: ['INSTAGRAM', 'FACEBOOK'] },
      externalPostId: { not: null },
    },
    include: { account: true },
    orderBy: { publishedAt: 'desc' },
  });

  const traces: PostAnalyticsSyncTrace[] = [];

  if (variants.length === 0) {
    // Do not overwrite an existing SYNCED timestamp if a specific variant wasn't eligible;
    // when the workspace truly has 0 live-synced posts, remain AWAITING_FIRST_SYNC.
    const existingSynced = await db.postMetricSnapshot.count({
      where: { variant: { workspaceId }, syncStatus: 'SYNCED' },
    });
    const nextStatus = existingSynced > 0 ? 'SYNCED' : 'AWAITING_FIRST_SYNC';
    await db.clientWorkspace.update({
      where: { id: workspaceId },
      data: {
        analyticsSyncStatus: nextStatus,
        lastAnalyticsAttemptAt: attemptedAt,
        lastAnalyticsSyncError: null,
      },
    });
    return {
      workspaceId,
      attemptedAt: attemptedAt.toISOString(),
      status: nextStatus,
      syncedCount: 0,
      failedCount: 0,
      skippedCount: 0,
      summaryMessage:
        'No published Facebook or Instagram posts with a provider post ID were found in this workspace yet.',
      traces: [],
    };
  }

  let syncedCount = 0;
  let failedCount = 0;
  let skippedCount = 0;

  for (const variant of variants) {
    const externalPostId = variant.externalPostId?.trim() || null;
    if (!externalPostId) {
      skippedCount += 1;
      continue;
    }

    const account = variant.account;
    const preCheck = evaluateInsightsEligibility(account);

    if (account.connectionState !== 'CONNECTED' || !account.encryptedAccessToken) {
      const errMsg =
        preCheck.reason ||
        `${account.displayName} is not connected via live OAuth. Reconnect in Channels to sync analytics.`;
      const missingPermissions = preCheck.missingPermissions;
      await db.postMetricSnapshot.upsert({
        where: { variantId: variant.id },
        create: {
          variantId: variant.id,
          externalPostId,
          syncStatus: 'FAILED',
          metricSource: `${account.platformId} (Not Connected)`,
          lastAttemptedAt: attemptedAt,
          lastErrorCode: 'ACCOUNT_NOT_CONNECTED',
          lastErrorMessage: errMsg,
          missingPermissions,
          needsReconnect: true,
        },
        update: {
          externalPostId,
          syncStatus: 'FAILED',
          lastAttemptedAt: attemptedAt,
          lastErrorCode: 'ACCOUNT_NOT_CONNECTED',
          lastErrorMessage: errMsg,
          missingPermissions,
          needsReconnect: true,
        },
      });
      failedCount += 1;
      traces.push({
        variantId: variant.id,
        platformId: variant.platformId,
        accountId: account.id,
        accountDisplayName: account.displayName,
        externalPostId,
        postType: null,
        syncStatus: 'FAILED',
        metrics: {
          views: null,
          reach: null,
          engagement: null,
          likes: null,
          commentsCount: null,
          shares: null,
          saves: null,
          clicks: null,
        },
        availableMetrics: [],
        metricSource: `${account.platformId} (Not Connected)`,
        missingPermissions,
        needsReconnect: true,
        errorCode: 'ACCOUNT_NOT_CONNECTED',
        errorMessage: errMsg,
        syncedAt: null,
      });
      continue;
    }

    if (account.tokenExpiresAt && account.tokenExpiresAt.getTime() <= Date.now()) {
      const errMsg = `${account.displayName} OAuth token has expired. Reconnect this account in Channels to resume analytics sync.`;
      await db.postMetricSnapshot.upsert({
        where: { variantId: variant.id },
        create: {
          variantId: variant.id,
          externalPostId,
          syncStatus: 'FAILED',
          metricSource: `${account.platformId} (Token Expired)`,
          lastAttemptedAt: attemptedAt,
          lastErrorCode: 'TOKEN_EXPIRED',
          lastErrorMessage: errMsg,
          missingPermissions: [],
          needsReconnect: true,
        },
        update: {
          externalPostId,
          syncStatus: 'FAILED',
          lastAttemptedAt: attemptedAt,
          lastErrorCode: 'TOKEN_EXPIRED',
          lastErrorMessage: errMsg,
          missingPermissions: [],
          needsReconnect: true,
        },
      });
      failedCount += 1;
      traces.push({
        variantId: variant.id,
        platformId: variant.platformId,
        accountId: account.id,
        accountDisplayName: account.displayName,
        externalPostId,
        postType: null,
        syncStatus: 'FAILED',
        metrics: {
          views: null,
          reach: null,
          engagement: null,
          likes: null,
          commentsCount: null,
          shares: null,
          saves: null,
          clicks: null,
        },
        availableMetrics: [],
        metricSource: `${account.platformId} (Token Expired)`,
        missingPermissions: [],
        needsReconnect: true,
        errorCode: 'TOKEN_EXPIRED',
        errorMessage: errMsg,
        syncedAt: null,
      });
      continue;
    }

    let accessToken: string;
    try {
      accessToken = decryptSecret(account.encryptedAccessToken);
    } catch {
      const errMsg =
        'Failed to decrypt provider OAuth token. Confirm web and worker share the exact same TOKEN_ENCRYPTION_KEY.';
      await db.postMetricSnapshot.upsert({
        where: { variantId: variant.id },
        create: {
          variantId: variant.id,
          externalPostId,
          syncStatus: 'FAILED',
          metricSource: `${account.platformId} (Decrypt Error)`,
          lastAttemptedAt: attemptedAt,
          lastErrorCode: 'TOKEN_DECRYPT_FAILED',
          lastErrorMessage: errMsg,
          missingPermissions: [],
          needsReconnect: false,
        },
        update: {
          externalPostId,
          syncStatus: 'FAILED',
          lastAttemptedAt: attemptedAt,
          lastErrorCode: 'TOKEN_DECRYPT_FAILED',
          lastErrorMessage: errMsg,
          missingPermissions: [],
          needsReconnect: false,
        },
      });
      failedCount += 1;
      traces.push({
        variantId: variant.id,
        platformId: variant.platformId,
        accountId: account.id,
        accountDisplayName: account.displayName,
        externalPostId,
        postType: null,
        syncStatus: 'FAILED',
        metrics: {
          views: null,
          reach: null,
          engagement: null,
          likes: null,
          commentsCount: null,
          shares: null,
          saves: null,
          clicks: null,
        },
        availableMetrics: [],
        metricSource: `${account.platformId} (Decrypt Error)`,
        missingPermissions: [],
        needsReconnect: false,
        errorCode: 'TOKEN_DECRYPT_FAILED',
        errorMessage: errMsg,
        syncedAt: null,
      });
      continue;
    }

    try {
      const result =
        variant.platformId === 'INSTAGRAM'
          ? await fetchInstagramPostMetrics({
              externalPostId,
              formatId: variant.formatId,
              accessToken,
              grantedScopes: account.grantedScopes,
              httpFetch,
            })
          : await fetchFacebookPostMetrics({
              externalPostId,
              formatId: variant.formatId,
              accessToken,
              grantedScopes: account.grantedScopes,
              httpFetch,
            });

      if (result.ok) {
        const syncedAt = new Date();
        await db.postMetricSnapshot.upsert({
          where: { variantId: variant.id },
          create: {
            variantId: variant.id,
            externalPostId,
            postType: result.postType,
            views: result.views,
            reach: result.reach,
            engagement: result.engagement,
            likes: result.likes,
            commentsCount: result.commentsCount,
            shares: result.shares,
            saves: result.saves,
            clicks: result.clicks,
            trackedEnquiries: null,
            metricSource: result.metricSource,
            enquirySource: null,
            availableMetrics: result.availableMetrics,
            syncStatus: 'SYNCED',
            lastAttemptedAt: attemptedAt,
            syncedAt,
            lastErrorCode: null,
            lastErrorMessage: null,
            missingPermissions: [],
            needsReconnect: false,
          },
          update: {
            externalPostId,
            postType: result.postType,
            views: result.views,
            reach: result.reach,
            engagement: result.engagement,
            likes: result.likes,
            commentsCount: result.commentsCount,
            shares: result.shares,
            saves: result.saves,
            clicks: result.clicks,
            metricSource: result.metricSource,
            availableMetrics: result.availableMetrics,
            syncStatus: 'SYNCED',
            lastAttemptedAt: attemptedAt,
            syncedAt,
            lastErrorCode: null,
            lastErrorMessage: null,
            missingPermissions: [],
            needsReconnect: false,
          },
        });
        syncedCount += 1;
        traces.push({
          variantId: variant.id,
          platformId: variant.platformId,
          accountId: account.id,
          accountDisplayName: account.displayName,
          externalPostId,
          postType: result.postType,
          syncStatus: 'SYNCED',
          metrics: {
            views: result.views,
            reach: result.reach,
            engagement: result.engagement,
            likes: result.likes,
            commentsCount: result.commentsCount,
            shares: result.shares,
            saves: result.saves,
            clicks: result.clicks,
          },
          availableMetrics: result.availableMetrics,
          metricSource: result.metricSource,
          missingPermissions: [],
          needsReconnect: false,
          errorCode: null,
          errorMessage: null,
          syncedAt: syncedAt.toISOString(),
        });
      } else {
        await db.postMetricSnapshot.upsert({
          where: { variantId: variant.id },
          create: {
            variantId: variant.id,
            externalPostId,
            postType: result.postType,
            views: null,
            reach: null,
            engagement: null,
            likes: null,
            commentsCount: null,
            shares: null,
            saves: null,
            clicks: null,
            trackedEnquiries: null,
            metricSource: result.metricSource,
            enquirySource: null,
            availableMetrics: [],
            syncStatus: 'FAILED',
            lastAttemptedAt: attemptedAt,
            syncedAt: null,
            lastErrorCode: result.errorCode,
            lastErrorMessage: result.errorMessage,
            missingPermissions: result.missingPermissions,
            needsReconnect: result.needsReconnect,
          },
          update: {
            externalPostId,
            postType: result.postType,
            metricSource: result.metricSource,
            syncStatus: 'FAILED',
            lastAttemptedAt: attemptedAt,
            lastErrorCode: result.errorCode,
            lastErrorMessage: result.errorMessage,
            missingPermissions: result.missingPermissions,
            needsReconnect: result.needsReconnect,
          },
        });
        failedCount += 1;
        traces.push({
          variantId: variant.id,
          platformId: variant.platformId,
          accountId: account.id,
          accountDisplayName: account.displayName,
          externalPostId,
          postType: result.postType,
          syncStatus: 'FAILED',
          metrics: {
            views: null,
            reach: null,
            engagement: null,
            likes: null,
            commentsCount: null,
            shares: null,
            saves: null,
            clicks: null,
          },
          availableMetrics: [],
          metricSource: result.metricSource,
          missingPermissions: result.missingPermissions,
          needsReconnect: result.needsReconnect,
          errorCode: result.errorCode,
          errorMessage: result.errorMessage,
          syncedAt: null,
        });
      }
    } catch (err) {
      const errMsg =
        redactSignedUrls(err instanceof Error ? err.message : 'Network error during insights sync') ||
        'Network error during insights sync.';
      await db.postMetricSnapshot.upsert({
        where: { variantId: variant.id },
        create: {
          variantId: variant.id,
          externalPostId,
          syncStatus: 'FAILED',
          metricSource: `${account.platformId} (Network Error)`,
          lastAttemptedAt: attemptedAt,
          lastErrorCode: 'NETWORK_ERROR',
          lastErrorMessage: errMsg,
          missingPermissions: [],
          needsReconnect: false,
        },
        update: {
          externalPostId,
          syncStatus: 'FAILED',
          lastAttemptedAt: attemptedAt,
          lastErrorCode: 'NETWORK_ERROR',
          lastErrorMessage: errMsg,
          missingPermissions: [],
          needsReconnect: false,
        },
      });
      failedCount += 1;
      traces.push({
        variantId: variant.id,
        platformId: variant.platformId,
        accountId: account.id,
        accountDisplayName: account.displayName,
        externalPostId,
        postType: null,
        syncStatus: 'FAILED',
        metrics: {
          views: null,
          reach: null,
          engagement: null,
          likes: null,
          commentsCount: null,
          shares: null,
          saves: null,
          clicks: null,
        },
        availableMetrics: [],
        metricSource: `${account.platformId} (Network Error)`,
        missingPermissions: [],
        needsReconnect: false,
        errorCode: 'NETWORK_ERROR',
        errorMessage: errMsg,
        syncedAt: null,
      });
    }
  }

  const firstError = traces.find((t) => t.syncStatus === 'FAILED')?.errorMessage || null;
  const finalStatus: 'AWAITING_FIRST_SYNC' | 'SYNCED' | 'FAILED' =
    failedCount > 0 && syncedCount === 0
      ? 'FAILED'
      : syncedCount > 0 && failedCount === 0
      ? 'SYNCED'
      : failedCount > 0
      ? 'FAILED'
      : 'AWAITING_FIRST_SYNC';

  await db.clientWorkspace.update({
    where: { id: workspaceId },
    data: {
      analyticsSyncStatus: finalStatus,
      lastAnalyticsAttemptAt: attemptedAt,
      ...(syncedCount > 0 ? { lastAnalyticsSyncAt: attemptedAt } : {}),
      lastAnalyticsSyncError: firstError,
    },
  });

  const summaryMessage =
    failedCount === 0
      ? `Synced live metrics for ${syncedCount} published post${syncedCount === 1 ? '' : 's'}.`
      : syncedCount > 0
      ? `Synced ${syncedCount} post${syncedCount === 1 ? '' : 's'}; ${failedCount} failed (${
          firstError || 'provider error'
        }).`
      : `Sync failed for ${failedCount} post${failedCount === 1 ? '' : 's'}: ${
          firstError || 'provider error'
        }`;

  return {
    workspaceId,
    attemptedAt: attemptedAt.toISOString(),
    status: finalStatus,
    syncedCount,
    failedCount,
    skippedCount,
    summaryMessage,
    traces,
  };
}

/**
 * Background worker periodic sync across all non-demo workspaces that have published
 * Facebook/Instagram posts with provider post IDs. Never throws to interrupt publishing.
 */
export async function syncAllWorkspacesAnalytics(db: PrismaClient): Promise<{
  workspacesChecked: number;
  totalSynced: number;
  totalFailed: number;
}> {
  const workspaces = await db.clientWorkspace.findMany({
    where: {
      isDemo: false,
      variants: {
        some: {
          status: { in: ['PUBLISHED_AUTO', 'PUBLISHED_MANUAL'] },
          platformId: { in: ['INSTAGRAM', 'FACEBOOK'] },
          externalPostId: { not: null },
        },
      },
    },
    select: { id: true },
  });

  let totalSynced = 0;
  let totalFailed = 0;
  for (const ws of workspaces) {
    try {
      const res = await syncWorkspaceAnalytics(db, ws.id);
      totalSynced += res.syncedCount;
      totalFailed += res.failedCount;
    } catch {
      totalFailed += 1;
    }
  }
  return {
    workspacesChecked: workspaces.length,
    totalSynced,
    totalFailed,
  };
}
