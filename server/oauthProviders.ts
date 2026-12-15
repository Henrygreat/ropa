import { PlatformId } from '@prisma/client';

export interface ProviderOAuthConfig {
  platformId: PlatformId;
  slug: string;
  name: string;
  supportsOAuthFlow: boolean;
  requiresPkce: boolean;
  envKeys: {
    clientId: string;
    clientSecret: string;
    redirectUri: string;
  };
  defaultCallbackPath: string;
  requiredReadScopes: string[];
  requiredPublishScopes: string[];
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
    envKeys: {
      clientId: 'LINKEDIN_CLIENT_ID',
      clientSecret: 'LINKEDIN_CLIENT_SECRET',
      redirectUri: 'LINKEDIN_REDIRECT_URI',
    },
    defaultCallbackPath: '/api/oauth/linkedin/callback',
    requiredReadScopes: ['openid', 'profile', 'email'],
    requiredPublishScopes: ['w_member_social'],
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
    envKeys: {
      clientId: 'META_APP_ID',
      clientSecret: 'META_APP_SECRET',
      redirectUri: 'META_INSTAGRAM_REDIRECT_URI',
    },
    defaultCallbackPath: '/api/oauth/instagram/callback',
    requiredReadScopes: ['instagram_basic', 'pages_show_list'],
    requiredPublishScopes: ['instagram_content_publish'],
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
    envKeys: {
      clientId: 'META_APP_ID',
      clientSecret: 'META_APP_SECRET',
      redirectUri: 'META_REDIRECT_URI',
    },
    defaultCallbackPath: '/api/oauth/facebook/callback',
    requiredReadScopes: ['pages_show_list', 'pages_read_engagement'],
    requiredPublishScopes: ['pages_manage_posts'],
    officialDocsUrl: 'https://developers.facebook.com/docs/pages-api/posts',
    accountRequirementNote:
      'Requires a Facebook Page where the authorizing user holds publishing permissions and Meta App Review for pages_manage_posts.',
  },
  TIKTOK: {
    platformId: 'TIKTOK',
    slug: 'tiktok',
    name: 'TikTok',
    supportsOAuthFlow: true,
    requiresPkce: true,
    envKeys: {
      clientId: 'TIKTOK_CLIENT_KEY',
      clientSecret: 'TIKTOK_CLIENT_SECRET',
      redirectUri: 'TIKTOK_REDIRECT_URI',
    },
    defaultCallbackPath: '/api/oauth/tiktok/callback',
    requiredReadScopes: ['user.info.basic'],
    requiredPublishScopes: ['video.publish'],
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
    envKeys: {
      clientId: 'YOUTUBE_CLIENT_ID',
      clientSecret: 'YOUTUBE_CLIENT_SECRET',
      redirectUri: 'YOUTUBE_REDIRECT_URI',
    },
    defaultCallbackPath: '/api/oauth/youtube/callback',
    requiredReadScopes: ['youtube.readonly'],
    requiredPublishScopes: ['youtube.upload'],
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
    envKeys: {
      clientId: 'X_CLIENT_ID',
      clientSecret: 'X_CLIENT_SECRET',
      redirectUri: 'X_REDIRECT_URI',
    },
    defaultCallbackPath: '/api/oauth/x/callback',
    requiredReadScopes: ['tweet.read', 'users.read'],
    requiredPublishScopes: ['tweet.write'],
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
    envKeys: {
      clientId: 'THREADS_APP_ID',
      clientSecret: 'THREADS_APP_SECRET',
      redirectUri: 'THREADS_REDIRECT_URI',
    },
    defaultCallbackPath: '/api/oauth/threads/callback',
    requiredReadScopes: ['threads_basic'],
    requiredPublishScopes: ['threads_content_publish'],
    officialDocsUrl: 'https://developers.facebook.com/docs/threads',
    accountRequirementNote: 'Manual handoff supported. Live publishing requires Meta Threads API App Review.',
  },
  PINTEREST: {
    platformId: 'PINTEREST',
    slug: 'pinterest',
    name: 'Pinterest',
    supportsOAuthFlow: false,
    requiresPkce: false,
    envKeys: {
      clientId: 'PINTEREST_APP_ID',
      clientSecret: 'PINTEREST_APP_SECRET',
      redirectUri: 'PINTEREST_REDIRECT_URI',
    },
    defaultCallbackPath: '/api/oauth/pinterest/callback',
    requiredReadScopes: ['boards:read'],
    requiredPublishScopes: ['pins:write'],
    officialDocsUrl: 'https://developers.pinterest.com/docs/api/v5/pins-create',
    accountRequirementNote: 'Manual handoff supported. Live Pin creation requires Pinterest API v5 Standard Access.',
  },
  BLUESKY: {
    platformId: 'BLUESKY',
    slug: 'bluesky',
    name: 'Bluesky',
    supportsOAuthFlow: false,
    requiresPkce: false,
    envKeys: {
      clientId: 'BLUESKY_SERVICE_URL',
      clientSecret: 'BLUESKY_APP_PASSWORD_POLICY',
      redirectUri: 'BLUESKY_REDIRECT_URI',
    },
    defaultCallbackPath: '/api/oauth/bluesky/callback',
    requiredReadScopes: ['atproto'],
    requiredPublishScopes: ['app.bsky.feed.post'],
    officialDocsUrl: 'https://docs.bsky.app/docs/tutorials/creating-a-post',
    accountRequirementNote: 'Manual handoff supported. Live AT Protocol OAuth/DPoP integration planned.',
  },
  SNAPCHAT: {
    platformId: 'SNAPCHAT',
    slug: 'snapchat',
    name: 'Snapchat',
    supportsOAuthFlow: false,
    requiresPkce: false,
    envKeys: {
      clientId: 'SNAPCHAT_CLIENT_ID',
      clientSecret: 'SNAPCHAT_CLIENT_SECRET',
      redirectUri: 'SNAPCHAT_REDIRECT_URI',
    },
    defaultCallbackPath: '/api/oauth/snapchat/callback',
    requiredReadScopes: ['snapchat-profile-api'],
    requiredPublishScopes: ['snapchat-profile-api'],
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
    envKeys: {
      clientId: 'GOOGLE_BUSINESS_CLIENT_ID',
      clientSecret: 'GOOGLE_BUSINESS_CLIENT_SECRET',
      redirectUri: 'GOOGLE_BUSINESS_REDIRECT_URI',
    },
    defaultCallbackPath: '/api/oauth/google_business/callback',
    requiredReadScopes: ['https://www.googleapis.com/auth/business.manage'],
    requiredPublishScopes: ['https://www.googleapis.com/auth/business.manage'],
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

    case 'FACEBOOK': {
      const scopes = [...cfg.requiredReadScopes, ...cfg.requiredPublishScopes];
      const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        state,
        response_type: 'code',
        scope: scopes.join(','),
      });
      return `https://www.facebook.com/v21.0/dialog/oauth?${params.toString()}`;
    }

    case 'INSTAGRAM': {
      const scopes = [...cfg.requiredReadScopes, ...cfg.requiredPublishScopes];
      const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        state,
        response_type: 'code',
        scope: scopes.join(','),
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

export interface VerifiedProviderConnection {
  externalAccountId: string;
  displayName: string;
  handle: string;
  accountType: string;
  accessToken: string;
  refreshToken?: string;
  expiresAt?: Date;
  grantedScopes: string[];
  blockerReason: string | null;
  providerMetadata: Record<string, unknown>;
}

/**
 * Performs the real server-side OAuth code exchange and verifies provider identity & granted scopes.
 */
export async function exchangeAndVerifyProviderCode(
  platformId: PlatformId,
  code: string,
  codeVerifier?: string | null
): Promise<VerifiedProviderConnection> {
  const cfg = PROVIDER_CATALOG[platformId];
  const clientId = process.env[cfg.envKeys.clientId]?.trim() || '';
  const clientSecret = process.env[cfg.envKeys.clientSecret]?.trim() || '';
  const redirectUri = getProviderCallbackUrl(platformId);

  if (!clientId || !clientSecret) {
    throw new Error(`Provider credentials missing for ${cfg.name}.`);
  }

  if (platformId === 'LINKEDIN') {
    const tokenRes = await fetch('https://www.linkedin.com/oauth/v2/accessToken', {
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
    const expiresIn = Number(tokenJson.expires_in || 5184000);
    const scopeStr = typeof tokenJson.scope === 'string' ? tokenJson.scope : '';
    const grantedScopes = scopeStr.split(/[\s,]+/).filter(Boolean);

    const profileRes = await fetch('https://api.linkedin.com/v2/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const profileJson = (await profileRes.json()) as Record<string, unknown>;
    if (!profileRes.ok || typeof profileJson.sub !== 'string') {
      throw new Error(`LinkedIn identity check failed (${profileRes.status}).`);
    }

    const missingPublish = cfg.requiredPublishScopes.filter((s) => !grantedScopes.includes(s));
    return {
      externalAccountId: `urn:li:person:${profileJson.sub}`,
      displayName: String(profileJson.name || 'LinkedIn Member'),
      handle: String(profileJson.email || `linkedin:${profileJson.sub}`),
      accountType: grantedScopes.includes('w_organization_social')
        ? 'Member + Organization Admin'
        : 'LinkedIn Member Profile',
      accessToken,
      refreshToken:
        typeof tokenJson.refresh_token === 'string' ? tokenJson.refresh_token : undefined,
      expiresAt: new Date(Date.now() + expiresIn * 1000),
      grantedScopes,
      blockerReason: missingPublish.length
        ? `Missing publish scope(s): ${missingPublish.join(', ')}`
        : null,
      providerMetadata: {
        sub: profileJson.sub,
        emailVerified: Boolean(profileJson.email_verified),
        linkedinVersion: '202601',
      },
    };
  }

  if (platformId === 'FACEBOOK' || platformId === 'INSTAGRAM') {
    const tokenUrl = new URL('https://graph.facebook.com/v21.0/oauth/access_token');
    tokenUrl.searchParams.set('client_id', clientId);
    tokenUrl.searchParams.set('client_secret', clientSecret);
    tokenUrl.searchParams.set('redirect_uri', redirectUri);
    tokenUrl.searchParams.set('code', code);

    const shortRes = await fetch(tokenUrl);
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
    const longRes = await fetch(longUrl);
    const longJson = (await longRes.json()) as Record<string, unknown>;
    const userAccessToken =
      longRes.ok && typeof longJson.access_token === 'string'
        ? longJson.access_token
        : shortJson.access_token;
    const expiresIn = Number(longJson.expires_in || shortJson.expires_in || 5184000);

    // Check granted permissions live
    const permsRes = await fetch(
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

    // Discover managed Facebook Pages & linked Instagram Professional Account
    const pagesRes = await fetch(
      `https://graph.facebook.com/v21.0/me/accounts?fields=id,name,access_token,instagram_business_account{id,username,name}&access_token=${encodeURIComponent(
        userAccessToken
      )}`
    );
    const pagesJson = (await pagesRes.json()) as {
      data?: Array<{
        id: string;
        name: string;
        access_token?: string;
        instagram_business_account?: { id: string; username?: string; name?: string };
      }>;
    };
    const pages = pagesJson.data || [];

    if (platformId === 'FACEBOOK') {
      const page = pages[0];
      if (!page) {
        throw new Error(
          'Connected Meta user has no accessible Facebook Pages. Grant pages_show_list and select at least one Page.'
        );
      }
      const missingPublish = cfg.requiredPublishScopes.filter((s) => !grantedScopes.includes(s));
      return {
        externalAccountId: page.id,
        displayName: page.name,
        handle: `fb.com/${page.id}`,
        accountType: 'Facebook Page',
        accessToken: page.access_token || userAccessToken,
        expiresAt: new Date(Date.now() + expiresIn * 1000),
        grantedScopes,
        blockerReason: missingPublish.length
          ? `Missing Meta permission(s): ${missingPublish.join(', ')}`
          : null,
        providerMetadata: { pageCount: pages.length, pageId: page.id },
      };
    }

    // Instagram Professional account
    const pageWithIg = pages.find((p) => p.instagram_business_account?.id);
    if (!pageWithIg?.instagram_business_account) {
      throw new Error(
        'No Instagram Professional (Business/Creator) account linked to an authorized Facebook Page was found.'
      );
    }
    const ig = pageWithIg.instagram_business_account;
    const missingPublish = cfg.requiredPublishScopes.filter((s) => !grantedScopes.includes(s));
    return {
      externalAccountId: ig.id,
      displayName: ig.name || (ig.username ? `@${ig.username}` : 'Instagram Professional'),
      handle: ig.username ? `@${ig.username}` : ig.id,
      accountType: 'Instagram Professional',
      accessToken: pageWithIg.access_token || userAccessToken,
      expiresAt: new Date(Date.now() + expiresIn * 1000),
      grantedScopes,
      blockerReason: missingPublish.length
        ? `Missing Meta permission(s): ${missingPublish.join(', ')}`
        : null,
      providerMetadata: {
        linkedFacebookPageId: pageWithIg.id,
        igUserId: ig.id,
      },
    };
  }

  if (platformId === 'TIKTOK') {
    const tokenRes = await fetch('https://open.tiktokapis.com/v2/oauth/token/', {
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
    const grantedScopes =
      typeof tokenJson.scope === 'string'
        ? tokenJson.scope.split(/[\s,]+/).filter(Boolean)
        : [];

    const userRes = await fetch(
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
    return {
      externalAccountId: ttUser.open_id,
      displayName: ttUser.display_name || ttUser.username || 'TikTok Creator',
      handle: ttUser.username ? `@${ttUser.username}` : ttUser.open_id,
      accountType: 'TikTok Account',
      accessToken,
      refreshToken,
      expiresAt: new Date(Date.now() + expiresIn * 1000),
      grantedScopes,
      blockerReason: missingPublish.length
        ? `Missing TikTok scope(s): ${missingPublish.join(', ')}`
        : 'Note: unaudited TikTok apps publish as SELF_ONLY until TikTok Content Posting API audit approval.',
      providerMetadata: { openId: ttUser.open_id },
    };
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
      statusLabel: missingPublishScopes.length > 0 ? 'Missing Publish Scope' : 'Auto-Publish Disabled',
      reasons,
    };
  }

  return {
    eligibleForAutoPublish: true,
    statusLabel: 'Eligible for Auto-Publish',
    reasons: [],
  };
}
