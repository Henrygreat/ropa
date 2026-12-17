import { PlatformId } from '@prisma/client';

export interface ProviderOAuthConfig {
  platformId: PlatformId;
  slug: string;
  name: string;
  supportsOAuthFlow: boolean;
  requiresPkce: boolean;
  supportsMultipleDestinations: boolean;
  multiDestinationNote: string;
  envKeys: {
    clientId: string;
    clientSecret: string;
    redirectUri: string;
  };
  defaultCallbackPath: string;
  requiredReadScopes: string[];
  requiredPublishScopes: string[];
  requiredInsightsScopes: string[];
  officialDocsUrl: string;
  accountRequirementNote: string;
}

export const PROVIDER_CATALOG: Record<PlatformId, ProviderOAuthConfig> = {
  LINKEDIN: {
    platformId: 'LINKEDIN',
    slug: 'linkedin',
    name: 'LinkedIn',
    supportsOAuthFlow: true,
    requiresPkce: false,
    supportsMultipleDestinations: true,
    multiDestinationNote:
      'Returns the authenticated Member Profile plus any administered LinkedIn Company/Organization Pages when organization scopes are granted.',
    envKeys: {
      clientId: 'LINKEDIN_CLIENT_ID',
      clientSecret: 'LINKEDIN_CLIENT_SECRET',
      redirectUri: 'LINKEDIN_REDIRECT_URI',
    },
    defaultCallbackPath: '/api/oauth/linkedin/callback',
    requiredReadScopes: ['openid', 'profile', 'email'],
    requiredPublishScopes: ['w_member_social'],
    requiredInsightsScopes: [],
    officialDocsUrl:
      'https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api',
    accountRequirementNote:
      'Member posting uses w_member_social (Share on LinkedIn). Company Page posting additionally requires approved Community Management API scope w_organization_social.',
  },
  INSTAGRAM: {
    platformId: 'INSTAGRAM',
    slug: 'instagram',
    name: 'Instagram',
    supportsOAuthFlow: true,
    requiresPkce: false,
    supportsMultipleDestinations: true,
    multiDestinationNote:
      'Meta Graph API via Facebook Login can return multiple Instagram Professional (Business/Creator) accounts linked across the user’s Facebook Pages.',
    envKeys: {
      clientId: 'META_APP_ID',
      clientSecret: 'META_APP_SECRET',
      redirectUri: 'META_INSTAGRAM_REDIRECT_URI',
    },
    defaultCallbackPath: '/api/oauth/instagram/callback',
    requiredReadScopes: ['instagram_basic', 'pages_show_list'],
    requiredPublishScopes: ['instagram_content_publish'],
    requiredInsightsScopes: ['instagram_manage_insights'],
    officialDocsUrl:
      'https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/content-publishing',
    accountRequirementNote:
      'Requires an Instagram Professional (Business or Creator) account linked to a Facebook Page and Meta App Review for instagram_content_publish.',
  },
  FACEBOOK: {
    platformId: 'FACEBOOK',
    slug: 'facebook',
    name: 'Facebook',
    supportsOAuthFlow: true,
    requiresPkce: false,
    supportsMultipleDestinations: true,
    multiDestinationNote:
      'Meta Pages API (/me/accounts) returns all Facebook Pages managed by the authorizing user; explicit Page selection is required.',
    envKeys: {
      clientId: 'META_APP_ID',
      clientSecret: 'META_APP_SECRET',
      redirectUri: 'META_REDIRECT_URI',
    },
    defaultCallbackPath: '/api/oauth/facebook/callback',
    requiredReadScopes: ['pages_show_list', 'pages_read_engagement'],
    requiredPublishScopes: ['pages_manage_posts'],
    requiredInsightsScopes: ['read_insights', 'pages_read_engagement', 'pages_read_user_content'],
    officialDocsUrl: 'https://developers.facebook.com/docs/pages-api/posts',
    accountRequirementNote:
      'Requires a Facebook Page where the authorizing user holds publishing permissions, pages_manage_posts for publishing, and pages_read_engagement, pages_read_user_content, and read_insights for post analytics.',
  },
  TIKTOK: {
    platformId: 'TIKTOK',
    slug: 'tiktok',
    name: 'TikTok',
    supportsOAuthFlow: true,
    requiresPkce: true,
    supportsMultipleDestinations: false,
    multiDestinationNote:
      'Single creator identity (open_id) per OAuth grant; displays verified name and @handle for explicit confirmation before saving.',
    envKeys: {
      clientId: 'TIKTOK_CLIENT_KEY',
      clientSecret: 'TIKTOK_CLIENT_SECRET',
      redirectUri: 'TIKTOK_REDIRECT_URI',
    },
    defaultCallbackPath: '/api/oauth/tiktok/callback',
    requiredReadScopes: ['user.info.basic'],
    requiredPublishScopes: ['video.publish'],
    requiredInsightsScopes: [],
    officialDocsUrl: 'https://developers.tiktok.com/doc/content-posting-api-get-started',
    accountRequirementNote:
      'Uses OAuth v2 with PKCE (S256). Unaudited apps are restricted to SELF_ONLY visibility until TikTok Content Posting API audit approval.',
  },
  YOUTUBE: {
    platformId: 'YOUTUBE',
    slug: 'youtube',
    name: 'YouTube',
    supportsOAuthFlow: false,
    requiresPkce: true,
    supportsMultipleDestinations: true,
    multiDestinationNote:
      'A Google identity can manage multiple YouTube Brand Account channels; future OAuth integration requires a channel picker.',
    envKeys: {
      clientId: 'YOUTUBE_CLIENT_ID',
      clientSecret: 'YOUTUBE_CLIENT_SECRET',
      redirectUri: 'YOUTUBE_REDIRECT_URI',
    },
    defaultCallbackPath: '/api/oauth/youtube/callback',
    requiredReadScopes: ['youtube.readonly'],
    requiredPublishScopes: ['youtube.upload'],
    requiredInsightsScopes: [],
    officialDocsUrl: 'https://developers.google.com/youtube/v3/docs/videos/insert',
    accountRequirementNote:
      'Manual handoff supported now. Live YouTube Data API v3 OAuth requires Google OAuth verification for youtube.upload.',
  },
  X: {
    platformId: 'X',
    slug: 'x',
    name: 'X',
    supportsOAuthFlow: false,
    requiresPkce: true,
    supportsMultipleDestinations: false,
    multiDestinationNote:
      'Single X account per OAuth 2.0 grant; future OAuth integration requires single-identity confirmation.',
    envKeys: {
      clientId: 'X_CLIENT_ID',
      clientSecret: 'X_CLIENT_SECRET',
      redirectUri: 'X_REDIRECT_URI',
    },
    defaultCallbackPath: '/api/oauth/x/callback',
    requiredReadScopes: ['tweet.read', 'users.read'],
    requiredPublishScopes: ['tweet.write'],
    requiredInsightsScopes: [],
    officialDocsUrl: 'https://developer.x.com/en/docs/x-api/tweets/manage-tweets/introduction',
    accountRequirementNote:
      'Manual handoff supported. Live auto-publishing requires paid X API tier & OAuth 2.0 PKCE setup.',
  },
  THREADS: {
    platformId: 'THREADS',
    slug: 'threads',
    name: 'Threads',
    supportsOAuthFlow: false,
    requiresPkce: false,
    supportsMultipleDestinations: false,
    multiDestinationNote:
      'Single Threads profile per OAuth grant; future OAuth integration requires single-identity confirmation.',
    envKeys: {
      clientId: 'THREADS_APP_ID',
      clientSecret: 'THREADS_APP_SECRET',
      redirectUri: 'THREADS_REDIRECT_URI',
    },
    defaultCallbackPath: '/api/oauth/threads/callback',
    requiredReadScopes: ['threads_basic'],
    requiredPublishScopes: ['threads_content_publish'],
    requiredInsightsScopes: [],
    officialDocsUrl: 'https://developers.facebook.com/docs/threads',
    accountRequirementNote:
      'Manual handoff supported. Live publishing requires Meta Threads API App Review.',
  },
  PINTEREST: {
    platformId: 'PINTEREST',
    slug: 'pinterest',
    name: 'Pinterest',
    supportsOAuthFlow: false,
    requiresPkce: false,
    supportsMultipleDestinations: true,
    multiDestinationNote:
      'Single Pinterest account per OAuth grant, with multiple destination Boards (pins:write requires explicit target board selection).',
    envKeys: {
      clientId: 'PINTEREST_APP_ID',
      clientSecret: 'PINTEREST_APP_SECRET',
      redirectUri: 'PINTEREST_REDIRECT_URI',
    },
    defaultCallbackPath: '/api/oauth/pinterest/callback',
    requiredReadScopes: ['boards:read'],
    requiredPublishScopes: ['pins:write'],
    requiredInsightsScopes: [],
    officialDocsUrl: 'https://developers.pinterest.com/docs/api/v5/pins-create',
    accountRequirementNote:
      'Manual handoff supported. Live Pin creation requires Pinterest API v5 Standard Access.',
  },
  BLUESKY: {
    platformId: 'BLUESKY',
    slug: 'bluesky',
    name: 'Bluesky',
    supportsOAuthFlow: false,
    requiresPkce: false,
    supportsMultipleDestinations: false,
    multiDestinationNote:
      'Single AT Protocol DID/handle per authorization; requires single-identity confirmation before saving.',
    envKeys: {
      clientId: 'BLUESKY_SERVICE_URL',
      clientSecret: 'BLUESKY_APP_PASSWORD_POLICY',
      redirectUri: 'BLUESKY_REDIRECT_URI',
    },
    defaultCallbackPath: '/api/oauth/bluesky/callback',
    requiredReadScopes: ['atproto'],
    requiredPublishScopes: ['app.bsky.feed.post'],
    requiredInsightsScopes: [],
    officialDocsUrl: 'https://docs.bsky.app/docs/tutorials/creating-a-post',
    accountRequirementNote:
      'Manual handoff supported. Live AT Protocol OAuth/DPoP integration planned.',
  },
  SNAPCHAT: {
    platformId: 'SNAPCHAT',
    slug: 'snapchat',
    name: 'Snapchat',
    supportsOAuthFlow: false,
    requiresPkce: false,
    supportsMultipleDestinations: true,
    multiDestinationNote:
      'A Snap business user can manage multiple Public Profiles across Organizations; future API integration requires a profile picker.',
    envKeys: {
      clientId: 'SNAPCHAT_CLIENT_ID',
      clientSecret: 'SNAPCHAT_CLIENT_SECRET',
      redirectUri: 'SNAPCHAT_REDIRECT_URI',
    },
    defaultCallbackPath: '/api/oauth/snapchat/callback',
    requiredReadScopes: ['snapchat-profile-api'],
    requiredPublishScopes: ['snapchat-profile-api'],
    requiredInsightsScopes: [],
    officialDocsUrl:
      'https://developers.snap.com/api/marketing-api/Public-Profile-API/Introduction',
    accountRequirementNote:
      'Manual handoff only — Snapchat Public Profile posting requires manual workflow unless enterprise API access is approved.',
  },
  GOOGLE_BUSINESS: {
    platformId: 'GOOGLE_BUSINESS',
    slug: 'google_business',
    name: 'Google Business Profile',
    supportsOAuthFlow: false,
    requiresPkce: false,
    supportsMultipleDestinations: true,
    multiDestinationNote:
      'One Google user can manage multiple GBP Accounts and multiple physical Business Locations; future OAuth integration requires an account + location picker.',
    envKeys: {
      clientId: 'GOOGLE_BUSINESS_CLIENT_ID',
      clientSecret: 'GOOGLE_BUSINESS_CLIENT_SECRET',
      redirectUri: 'GOOGLE_BUSINESS_REDIRECT_URI',
    },
    defaultCallbackPath: '/api/oauth/google_business/callback',
    requiredReadScopes: ['https://www.googleapis.com/auth/business.manage'],
    requiredPublishScopes: ['https://www.googleapis.com/auth/business.manage'],
    requiredInsightsScopes: [],
    officialDocsUrl:
      'https://developers.google.com/my-business/reference/rest/v4/accounts.locations.localPosts',
    accountRequirementNote:
      'Optional business channel. Manual handoff supported; live GBP API requires Google Business Profile API access approval.',
  },
};

export function getAppBaseUrl(): string {
  return (process.env.APP_URL || `http://127.0.0.1:${process.env.PORT || 8080}`).replace(/\/+$/, '');
}

export function getProviderCallbackUrl(platformId: PlatformId): string {
  const cfg = PROVIDER_CATALOG[platformId];
  const explicit = process.env[cfg.envKeys.redirectUri]?.trim();
  if (explicit) return explicit;
  return `${getAppBaseUrl()}${cfg.defaultCallbackPath}`;
}

export function getProviderCredentialStatus(platformId: PlatformId): {
  configured: boolean;
  missingEnvVars: string[];
  callbackUrl: string;
  blockerReason: string | null;
} {
  const cfg = PROVIDER_CATALOG[platformId];
  const callbackUrl = getProviderCallbackUrl(platformId);

  if (!cfg.supportsOAuthFlow) {
    return {
      configured: false,
      missingEnvVars: [],
      callbackUrl,
      blockerReason: cfg.accountRequirementNote,
    };
  }

  const missing: string[] = [];
  if (!process.env[cfg.envKeys.clientId]?.trim()) missing.push(cfg.envKeys.clientId);
  if (!process.env[cfg.envKeys.clientSecret]?.trim()) missing.push(cfg.envKeys.clientSecret);

  if (missing.length > 0) {
    return {
      configured: false,
      missingEnvVars: missing,
      callbackUrl,
      blockerReason: `Missing server environment variable(s): ${missing.join(', ')}. Configure credentials in Coolify before connecting live accounts.`,
    };
  }

  return {
    configured: true,
    missingEnvVars: [],
    callbackUrl,
    blockerReason: null,
  };
}

export function buildProviderAuthorizeUrl(
  platformId: PlatformId,
  state: string,
  codeChallenge?: string
): string {
  const cfg = PROVIDER_CATALOG[platformId];
  const clientId = process.env[cfg.envKeys.clientId]?.trim() || '';
  const redirectUri = getProviderCallbackUrl(platformId);

  switch (platformId) {
    case 'LINKEDIN': {
      const scopes = [...cfg.requiredReadScopes, ...cfg.requiredPublishScopes];
      if (process.env.LINKEDIN_INCLUDE_ORG_SCOPE === 'true') {
        scopes.push('w_organization_social', 'r_organization_social');
      }
      const params = new URLSearchParams({
        response_type: 'code',
        client_id: clientId,
        redirect_uri: redirectUri,
        state,
        scope: scopes.join(' '),
      });
      return `https://www.linkedin.com/oauth/v2/authorization?${params.toString()}`;
    }

    case 'FACEBOOK':
    case 'INSTAGRAM': {
      const scopes = Array.from(
        new Set([
          ...cfg.requiredReadScopes,
          ...cfg.requiredPublishScopes,
          ...cfg.requiredInsightsScopes,
        ])
      );
      const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        state,
        response_type: 'code',
        scope: scopes.join(','),
        // Ensure reconnects always re-prompt for newly added or previously declined permissions
        auth_type: 'rerequest',
      });
      return `https://www.facebook.com/v21.0/dialog/oauth?${params.toString()}`;
    }

    case 'TIKTOK': {
      const scopes = [...cfg.requiredReadScopes, ...cfg.requiredPublishScopes];
      const params = new URLSearchParams({
        client_key: clientId,
        response_type: 'code',
        scope: scopes.join(','),
        redirect_uri: redirectUri,
        state,
        code_challenge: codeChallenge || '',
        code_challenge_method: 'S256',
      });
      return `https://www.tiktok.com/v2/auth/authorize/?${params.toString()}`;
    }

    default:
      throw new Error(`Live OAuth flow is not implemented for ${platformId}.`);
  }
}

export interface VerifiedProviderDestination {
  externalAccountId: string;
  displayName: string;
  handle: string;
  accountType: string;
  linkedContext?: string; // e.g., Linked Facebook Page name for Instagram accounts
  accessToken: string;
  refreshToken?: string;
  expiresAtIso?: string;
  grantedScopes: string[];
  blockerReason: string | null;
  providerMetadata: Record<string, unknown>;
}

// Injectable fetch hook ONLY for NODE_ENV === 'test' deterministic OAuth callback tests
let testFetchOverride: typeof fetch | null = null;
export function setOAuthFetchForTests(fn: typeof fetch | null) {
  if (process.env.NODE_ENV !== 'test') {
    throw new Error('setOAuthFetchForTests may only be used when NODE_ENV === "test".');
  }
  testFetchOverride = fn;
}

function getProviderFetch(): typeof fetch {
  if (process.env.NODE_ENV === 'test' && testFetchOverride) {
    return testFetchOverride;
  }
  return fetch;
}

export interface MetaPageTokenVerification {
  checked: boolean;
  isValid: boolean | null;
  tokenType: string | null;
  profileId: string | null;
  verifiedScopesForPage: string[];
  excludedByGranularTarget: string[];
}

/**
 * Verifies a Meta Page Access Token via `/v21.0/debug_token` and checks `scopes` plus
 * `granular_scopes[].target_ids` specifically for `targetPageId`.
 * Ensures a scope (such as `pages_read_user_content`) is counted ONLY if granted for the selected Page.
 */
export async function inspectMetaTokenForPage(params: {
  token: string;
  targetPageId: string;
  fallbackScopes: string[];
  clientId?: string;
  clientSecret?: string;
  httpFetch?: typeof fetch;
}): Promise<MetaPageTokenVerification> {
  const clientId = params.clientId ?? process.env.META_APP_ID?.trim() ?? '';
  const clientSecret = params.clientSecret ?? process.env.META_APP_SECRET?.trim() ?? '';
  const httpFetch = params.httpFetch ?? getProviderFetch();

  if (!clientId || !clientSecret || !params.token) {
    return {
      checked: false,
      isValid: null,
      tokenType: null,
      profileId: null,
      verifiedScopesForPage: params.fallbackScopes,
      excludedByGranularTarget: [],
    };
  }

  try {
    const debugUrl = new URL('https://graph.facebook.com/v21.0/debug_token');
    debugUrl.searchParams.set('input_token', params.token);
    debugUrl.searchParams.set('access_token', `${clientId}|${clientSecret}`);

    const res = await httpFetch(debugUrl.toString());
    if (!res.ok) {
      return {
        checked: false,
        isValid: null,
        tokenType: null,
        profileId: null,
        verifiedScopesForPage: params.fallbackScopes,
        excludedByGranularTarget: [],
      };
    }

    const json = (await res.json()) as {
      data?: {
        is_valid?: boolean;
        type?: string;
        profile_id?: string;
        scopes?: string[];
        granular_scopes?: Array<{ scope?: string; target_ids?: string[] }>;
      };
    };
    const d = json.data;
    if (!d) {
      return {
        checked: false,
        isValid: null,
        tokenType: null,
        profileId: null,
        verifiedScopesForPage: params.fallbackScopes,
        excludedByGranularTarget: [],
      };
    }

    const rawScopes = Array.isArray(d.scopes) ? d.scopes.filter((s) => typeof s === 'string') : [];
    const granular = Array.isArray(d.granular_scopes) ? d.granular_scopes : [];

    // Start from token's verified scopes; enforce granular_scopes target_ids restriction per Page ID
    const scopeSet = new Set<string>(rawScopes);
    const excludedByGranularTarget: string[] = [];

    for (const g of granular) {
      if (!g?.scope) continue;
      const targets = Array.isArray(g.target_ids) ? g.target_ids.map(String) : [];
      if (targets.length === 0) {
        // Omitted/empty target_ids means granted across all user-selected Pages
        scopeSet.add(g.scope);
      } else if (targets.includes(String(params.targetPageId))) {
        scopeSet.add(g.scope);
      } else {
        scopeSet.delete(g.scope);
        excludedByGranularTarget.push(g.scope);
      }
    }

    return {
      checked: true,
      isValid: typeof d.is_valid === 'boolean' ? d.is_valid : null,
      tokenType: typeof d.type === 'string' ? d.type : null,
      profileId: d.profile_id ? String(d.profile_id) : null,
      verifiedScopesForPage: Array.from(scopeSet),
      excludedByGranularTarget,
    };
  } catch {
    return {
      checked: false,
      isValid: null,
      tokenType: null,
      profileId: null,
      verifiedScopesForPage: params.fallbackScopes,
      excludedByGranularTarget: [],
    };
  }
}

/**
 * Performs the real server-side OAuth code exchange and discovers ALL eligible destinations
 * for the authorizing user. NEVER auto-selects or saves a destination.
 */
export async function discoverProviderDestinations(
  platformId: PlatformId,
  code: string,
  codeVerifier?: string | null
): Promise<VerifiedProviderDestination[]> {
  const cfg = PROVIDER_CATALOG[platformId];
  const clientId = process.env[cfg.envKeys.clientId]?.trim() || '';
  const clientSecret = process.env[cfg.envKeys.clientSecret]?.trim() || '';
  const redirectUri = getProviderCallbackUrl(platformId);
  const httpFetch = getProviderFetch();

  if (!clientId || !clientSecret) {
    throw new Error(`Provider credentials missing for ${cfg.name}.`);
  }

  if (platformId === 'LINKEDIN') {
    const tokenRes = await httpFetch('https://www.linkedin.com/oauth/v2/accessToken', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
        client_id: clientId,
        client_secret: clientSecret,
      }),
    });
    const tokenJson = (await tokenRes.json()) as Record<string, unknown>;
    if (!tokenRes.ok || typeof tokenJson.access_token !== 'string') {
      throw new Error(
        `LinkedIn token exchange failed (${tokenRes.status}): ${String(
          tokenJson.error_description || tokenJson.error || 'unknown error'
        )}`
      );
    }

    const accessToken = tokenJson.access_token;
    const refreshToken =
      typeof tokenJson.refresh_token === 'string' ? tokenJson.refresh_token : undefined;
    const expiresIn = Number(tokenJson.expires_in || 5184000);
    const expiresAtIso = new Date(Date.now() + expiresIn * 1000).toISOString();
    const scopeStr = typeof tokenJson.scope === 'string' ? tokenJson.scope : '';
    const grantedScopes = scopeStr.split(/[\s,]+/).filter(Boolean);

    const profileRes = await httpFetch('https://api.linkedin.com/v2/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const profileJson = (await profileRes.json()) as Record<string, unknown>;
    if (!profileRes.ok || typeof profileJson.sub !== 'string') {
      throw new Error(`LinkedIn identity check failed (${profileRes.status}).`);
    }

    const memberMissing = ['w_member_social'].filter((s) => !grantedScopes.includes(s));
    const destinations: VerifiedProviderDestination[] = [
      {
        externalAccountId: `urn:li:person:${profileJson.sub}`,
        displayName: String(profileJson.name || 'LinkedIn Member'),
        handle: String(profileJson.email || `urn:li:person:${profileJson.sub}`),
        accountType: 'LinkedIn Member Profile',
        linkedContext: 'Personal profile',
        accessToken,
        refreshToken,
        expiresAtIso,
        grantedScopes,
        blockerReason: memberMissing.length
          ? `Missing publish scope(s): ${memberMissing.join(', ')}`
          : null,
        providerMetadata: {
          sub: profileJson.sub,
          destinationKind: 'member',
          linkedinVersion: '202601',
        },
      },
    ];

    // If organization scopes were granted, also discover all administered LinkedIn Company Pages
    if (
      grantedScopes.includes('w_organization_social') ||
      grantedScopes.includes('r_organization_social')
    ) {
      const aclRes = await httpFetch(
        'https://api.linkedin.com/rest/organizationAcls?q=roleAssignee&role=ADMINISTRATOR&state=APPROVED',
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Linkedin-Version': '202601',
            'X-Restli-Protocol-Version': '2.0.0',
          },
        }
      );
      if (aclRes.ok) {
        const aclJson = (await aclRes.json()) as {
          elements?: Array<{
            organization?: string;
            organizationName?: string;
            vanityName?: string;
          }>;
        };
        const orgMissing = ['w_organization_social'].filter((s) => !grantedScopes.includes(s));
        for (const el of aclJson.elements || []) {
          if (!el.organization) continue;
          const orgId = el.organization.replace('urn:li:organization:', '');
          let orgName = el.organizationName || `LinkedIn Organization ${orgId}`;
          let vanity = el.vanityName || `company/${orgId}`;

          if (!el.organizationName) {
            const orgRes = await httpFetch(
              `https://api.linkedin.com/rest/organizations/${encodeURIComponent(orgId)}`,
              {
                headers: {
                  Authorization: `Bearer ${accessToken}`,
                  'Linkedin-Version': '202601',
                  'X-Restli-Protocol-Version': '2.0.0',
                },
              }
            );
            if (orgRes.ok) {
              const orgData = (await orgRes.json()) as {
                localizedName?: string;
                vanityName?: string;
              };
              if (orgData.localizedName) orgName = orgData.localizedName;
              if (orgData.vanityName) vanity = `company/${orgData.vanityName}`;
            }
          }

          destinations.push({
            externalAccountId: el.organization,
            displayName: orgName,
            handle: vanity,
            accountType: 'LinkedIn Company Page',
            linkedContext: `Administered by ${String(profileJson.name || 'authorized member')}`,
            accessToken,
            refreshToken,
            expiresAtIso,
            grantedScopes,
            blockerReason: orgMissing.length
              ? `Missing publish scope(s): ${orgMissing.join(', ')}`
              : null,
            providerMetadata: {
              organizationUrn: el.organization,
              destinationKind: 'organization',
              linkedinVersion: '202601',
            },
          });
        }
      }
    }

    return destinations;
  }

  if (platformId === 'FACEBOOK' || platformId === 'INSTAGRAM') {
    const tokenUrl = new URL('https://graph.facebook.com/v21.0/oauth/access_token');
    tokenUrl.searchParams.set('client_id', clientId);
    tokenUrl.searchParams.set('client_secret', clientSecret);
    tokenUrl.searchParams.set('redirect_uri', redirectUri);
    tokenUrl.searchParams.set('code', code);

    const shortRes = await httpFetch(tokenUrl);
    const shortJson = (await shortRes.json()) as Record<string, unknown>;
    if (!shortRes.ok || typeof shortJson.access_token !== 'string') {
      throw new Error(
        `Meta token exchange failed (${shortRes.status}): ${JSON.stringify(shortJson.error || shortJson)}`
      );
    }

    // Exchange for long-lived user token (60 days)
    const longUrl = new URL('https://graph.facebook.com/v21.0/oauth/access_token');
    longUrl.searchParams.set('grant_type', 'fb_exchange_token');
    longUrl.searchParams.set('client_id', clientId);
    longUrl.searchParams.set('client_secret', clientSecret);
    longUrl.searchParams.set('fb_exchange_token', shortJson.access_token);
    const longRes = await httpFetch(longUrl);
    const longJson = (await longRes.json()) as Record<string, unknown>;
    const userAccessToken =
      longRes.ok && typeof longJson.access_token === 'string'
        ? longJson.access_token
        : shortJson.access_token;
    const expiresIn = Number(longJson.expires_in || shortJson.expires_in || 5184000);
    const expiresAtIso = new Date(Date.now() + expiresIn * 1000).toISOString();

    const permsRes = await httpFetch(
      `https://graph.facebook.com/v21.0/me/permissions?access_token=${encodeURIComponent(
        userAccessToken
      )}`
    );
    const permsJson = (await permsRes.json()) as {
      data?: Array<{ permission: string; status: string }>;
    };
    const grantedScopes = (permsJson.data || [])
      .filter((p) => p.status === 'granted')
      .map((p) => p.permission);

    // Discover ALL managed Facebook Pages & ALL linked Instagram Professional Accounts
    const pagesRes = await httpFetch(
      `https://graph.facebook.com/v21.0/me/accounts?fields=id,name,username,access_token,instagram_business_account{id,username,name}&access_token=${encodeURIComponent(
        userAccessToken
      )}`
    );
    const pagesJson = (await pagesRes.json()) as {
      data?: Array<{
        id: string;
        name: string;
        username?: string;
        access_token?: string;
        instagram_business_account?: { id: string; username?: string; name?: string };
      }>;
    };
    const pages = pagesJson.data || [];

    if (platformId === 'FACEBOOK') {
      if (pages.length === 0) {
        throw new Error(
          'Connected Meta user has no accessible Facebook Pages. Grant pages_show_list and select at least one Page.'
        );
      }
      // Return EVERY eligible Facebook Page — NEVER auto-pick pages[0]!
      // Verify each Page Access Token's actual scopes & granular_scopes target_ids for that Page via /debug_token.
      const verifiedPages: VerifiedProviderDestination[] = [];
      for (const page of pages) {
        const pageToken = page.access_token || userAccessToken;
        const tokenCheck = await inspectMetaTokenForPage({
          token: pageToken,
          targetPageId: page.id,
          fallbackScopes: grantedScopes,
          clientId,
          clientSecret,
          httpFetch,
        });
        const effectiveScopes = tokenCheck.checked
          ? tokenCheck.verifiedScopesForPage
          : grantedScopes;
        const missingPublish = cfg.requiredPublishScopes.filter(
          (s) => !effectiveScopes.includes(s)
        );
        const missingInsights = cfg.requiredInsightsScopes.filter(
          (s) => !effectiveScopes.includes(s)
        );
        verifiedPages.push({
          externalAccountId: page.id,
          displayName: page.name,
          handle: page.username ? `@${page.username}` : `fb.com/${page.id}`,
          accountType: 'Facebook Page',
          linkedContext: `Page ID ${page.id}`,
          accessToken: pageToken,
          expiresAtIso,
          grantedScopes: effectiveScopes,
          blockerReason: missingPublish.length
            ? `Missing Meta permission(s): ${missingPublish.join(', ')}`
            : null,
          providerMetadata: {
            pageId: page.id,
            totalDiscoveredPages: pages.length,
            pageTokenVerified: tokenCheck.checked,
            pageTokenIsValid: tokenCheck.isValid,
            pageTokenType: tokenCheck.tokenType,
            pageTokenProfileId: tokenCheck.profileId,
            excludedByGranularTarget: tokenCheck.excludedByGranularTarget,
            missingInsightsScopes: missingInsights,
          },
        });
      }
      return verifiedPages;
    }

    // Instagram Professional accounts: return EVERY linked IG Professional account — NEVER auto-pick the first!
    const igDestinations: VerifiedProviderDestination[] = [];
    const seenIgIds = new Set<string>();
    const missingPublish = cfg.requiredPublishScopes.filter((s) => !grantedScopes.includes(s));

    for (const page of pages) {
      const ig = page.instagram_business_account;
      if (!ig?.id || seenIgIds.has(ig.id)) continue;
      seenIgIds.add(ig.id);
      igDestinations.push({
        externalAccountId: ig.id,
        displayName: ig.name || (ig.username ? `@${ig.username}` : `Instagram ${ig.id}`),
        handle: ig.username ? `@${ig.username}` : ig.id,
        accountType: 'Instagram Professional',
        linkedContext: `Linked Facebook Page: ${page.name}`,
        accessToken: page.access_token || userAccessToken,
        expiresAtIso,
        grantedScopes,
        blockerReason: missingPublish.length
          ? `Missing Meta permission(s): ${missingPublish.join(', ')}`
          : null,
        providerMetadata: {
          igUserId: ig.id,
          linkedFacebookPageId: page.id,
          linkedFacebookPageName: page.name,
        },
      });
    }

    if (igDestinations.length === 0) {
      throw new Error(
        'No Instagram Professional (Business/Creator) account linked to an authorized Facebook Page was found.'
      );
    }
    return igDestinations;
  }

  if (platformId === 'TIKTOK') {
    const tokenRes = await httpFetch('https://open.tiktokapis.com/v2/oauth/token/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_key: clientId,
        client_secret: clientSecret,
        code,
        grant_type: 'authorization_code',
        redirect_uri: redirectUri,
        code_verifier: codeVerifier || '',
      }),
    });
    const tokenJson = (await tokenRes.json()) as Record<string, unknown>;
    if (!tokenRes.ok || typeof tokenJson.access_token !== 'string') {
      throw new Error(
        `TikTok token exchange failed (${tokenRes.status}): ${String(
          tokenJson.error_description || tokenJson.error || 'unknown error'
        )}`
      );
    }
    const accessToken = tokenJson.access_token;
    const refreshToken =
      typeof tokenJson.refresh_token === 'string' ? tokenJson.refresh_token : undefined;
    const expiresIn = Number(tokenJson.expires_in || 86400);
    const expiresAtIso = new Date(Date.now() + expiresIn * 1000).toISOString();
    const grantedScopes =
      typeof tokenJson.scope === 'string'
        ? tokenJson.scope.split(/[\s,]+/).filter(Boolean)
        : [];

    const userRes = await httpFetch(
      'https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,username',
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );
    const userJson = (await userRes.json()) as {
      data?: { user?: { open_id?: string; display_name?: string; username?: string } };
    };
    const ttUser = userJson.data?.user;
    if (!userRes.ok || !ttUser?.open_id) {
      throw new Error(`TikTok user identity verification failed (${userRes.status}).`);
    }

    const missingPublish = cfg.requiredPublishScopes.filter((s) => !grantedScopes.includes(s));
    return [
      {
        externalAccountId: ttUser.open_id,
        displayName: ttUser.display_name || ttUser.username || 'TikTok Creator',
        handle: ttUser.username ? `@${ttUser.username}` : ttUser.open_id,
        accountType: 'TikTok Creator Account',
        linkedContext: 'Single authorized TikTok identity',
        accessToken,
        refreshToken,
        expiresAtIso,
        grantedScopes,
        blockerReason: missingPublish.length
          ? `Missing TikTok scope(s): ${missingPublish.join(', ')}`
          : 'Note: unaudited TikTok apps publish as SELF_ONLY until TikTok Content Posting API audit approval.',
        providerMetadata: { openId: ttUser.open_id },
      },
    ];
  }

  throw new Error(`OAuth exchange is not implemented for ${platformId}.`);
}

export function evaluatePublishEligibility(account: {
  platformId: PlatformId;
  connectionState: string;
  autoPublishEnabled: boolean;
  grantedScopes: string[];
  tokenExpiresAt: Date | null;
  blockerReason: string | null;
}): {
  eligibleForAutoPublish: boolean;
  statusLabel: string;
  reasons: string[];
} {
  const cfg = PROVIDER_CATALOG[account.platformId];
  const reasons: string[] = [];

  if (account.connectionState === 'DEMO') {
    return {
      eligibleForAutoPublish: false,
      statusLabel: 'Demo Only (Not Live)',
      reasons: ['Sample account in demo environment; cannot dispatch live posts.'],
    };
  }
  if (account.connectionState === 'MANUAL_ONLY') {
    return {
      eligibleForAutoPublish: false,
      statusLabel: 'Manual Handoff Only',
      reasons: ['Configured as a manual destination. Use Manual Handoff kit & live URL logging.'],
    };
  }
  if (account.connectionState !== 'CONNECTED') {
    return {
      eligibleForAutoPublish: false,
      statusLabel: 'Not Connected',
      reasons: [account.blockerReason || 'No verified provider OAuth connection.'],
    };
  }

  if (account.tokenExpiresAt && account.tokenExpiresAt.getTime() <= Date.now()) {
    reasons.push('Provider OAuth token has expired — reconnect account.');
  }

  const missingPublishScopes = cfg.requiredPublishScopes.filter(
    (s) => !account.grantedScopes.includes(s)
  );
  if (missingPublishScopes.length > 0) {
    reasons.push(`Missing publish scope(s): ${missingPublishScopes.join(', ')}`);
  }

  if (!account.autoPublishEnabled) {
    reasons.push(
      'Auto-publishing is disabled by default until an ENCIF admin explicitly enables it for this verified account.'
    );
  }

  if (reasons.length > 0) {
    return {
      eligibleForAutoPublish: false,
      statusLabel:
        missingPublishScopes.length > 0 ? 'Missing Publish Scope' : 'Auto-Publish Disabled',
      reasons,
    };
  }

  return {
    eligibleForAutoPublish: true,
    statusLabel: 'Eligible for Auto-Publish',
    reasons: [],
  };
}

export function evaluateInsightsEligibility(account: {
  platformId: PlatformId;
  connectionState: string;
  grantedScopes: string[];
  tokenExpiresAt: Date | null;
}): {
  supported: boolean;
  eligibleForInsights: boolean;
  missingPermissions: string[];
  needsReconnect: boolean;
  reason: string | null;
} {
  const cfg = PROVIDER_CATALOG[account.platformId];
  const required = cfg.requiredInsightsScopes || [];
  if (required.length === 0) {
    return {
      supported: false,
      eligibleForInsights: false,
      missingPermissions: [],
      needsReconnect: false,
      reason: `Live insights API sync is not enabled for ${cfg.name}.`,
    };
  }
  if (account.connectionState !== 'CONNECTED') {
    return {
      supported: true,
      eligibleForInsights: false,
      missingPermissions: required,
      needsReconnect: true,
      reason: `${cfg.name} account is not connected via live OAuth. Connect in Channels to sync live metrics.`,
    };
  }
  if (account.tokenExpiresAt && account.tokenExpiresAt.getTime() <= Date.now()) {
    return {
      supported: true,
      eligibleForInsights: false,
      missingPermissions: [],
      needsReconnect: true,
      reason: `${cfg.name} OAuth token has expired. Reconnect this account in Channels to resume analytics sync.`,
    };
  }
  const missing = required.filter((s) => !account.grantedScopes.includes(s));
  if (missing.length > 0) {
    return {
      supported: true,
      eligibleForInsights: false,
      missingPermissions: missing,
      needsReconnect: true,
      reason: `Missing ${cfg.name} permission(s): ${missing.join(', ')}. Reconnect this account in Channels and grant Insights access.`,
    };
  }
  return {
    supported: true,
    eligibleForInsights: true,
    missingPermissions: [],
    needsReconnect: false,
    reason: null,
  };
}
