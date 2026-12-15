import { Router } from 'express';
import { PlatformId } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../prisma.js';
import { requireAuth, requireCsrf, requireWorkspaceCapability } from '../auth.js';
import { createPkcePair, encryptSecret, randomToken, sha256Hex } from '../crypto.js';
import {
  buildProviderAuthorizeUrl,
  evaluatePublishEligibility,
  exchangeAndVerifyProviderCode,
  getProviderCredentialStatus,
  PROVIDER_CATALOG,
} from '../oauthProviders.js';

export const channelsAndOAuthRouter = Router();

const PLATFORM_ID_VALUES = Object.keys(PROVIDER_CATALOG) as [PlatformId, ...PlatformId[]];

function slugToPlatformId(slug: string): PlatformId | null {
  const upper = slug.trim().toUpperCase().replace(/-/g, '_');
  if (upper in PROVIDER_CATALOG) return upper as PlatformId;
  return null;
}

// Honest 11-channel provider availability & connection status for a workspace
channelsAndOAuthRouter.get(
  '/workspaces/:workspaceId/channels/status',
  requireAuth,
  requireWorkspaceCapability('workspace:read'),
  async (req, res, next) => {
    try {
      const { workspaceId } = req.params;
      const accounts = await prisma.connectedAccount.findMany({
        where: { workspaceId },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          platformId: true,
          displayName: true,
          handle: true,
          accountType: true,
          connectionState: true,
          externalAccountId: true,
          autoPublishEnabled: true,
          isTestAccount: true,
          grantedScopes: true,
          blockerReason: true,
          tokenExpiresAt: true,
          lastVerifiedAt: true,
        },
      });

      const catalog = PLATFORM_ID_VALUES.map((pid) => {
        const cfg = PROVIDER_CATALOG[pid];
        const credStatus = getProviderCredentialStatus(pid);
        const channelAccounts = accounts
          .filter((a) => a.platformId === pid)
          .map((a) => ({
            ...a,
            eligibility: evaluatePublishEligibility(a),
          }));

        return {
          platformId: pid,
          slug: cfg.slug,
          name: cfg.name,
          supportsOAuthFlow: cfg.supportsOAuthFlow,
          requiresPkce: cfg.requiresPkce,
          configured: credStatus.configured,
          missingEnvVars: credStatus.missingEnvVars,
          callbackUrl: credStatus.callbackUrl,
          blockerReason: credStatus.blockerReason,
          requiredReadScopes: cfg.requiredReadScopes,
          requiredPublishScopes: cfg.requiredPublishScopes,
          officialDocsUrl: cfg.officialDocsUrl,
          accountRequirementNote: cfg.accountRequirementNote,
          accounts: channelAccounts,
        };
      });

      return res.json({ channels: catalog });
    } catch (err) {
      return next(err);
    }
  }
);

// Distinct Action 1: Add Manual Destination (explicitly MANUAL_ONLY — never fake Connected)
const addManualSchema = z.object({
  platformId: z.enum(PLATFORM_ID_VALUES),
  displayName: z.string().min(2).max(120),
  handle: z.string().max(120).optional().default(''),
  accountType: z.string().max(80).optional().default('Manual Destination'),
});

channelsAndOAuthRouter.post(
  '/workspaces/:workspaceId/accounts/manual',
  requireAuth,
  requireCsrf,
  requireWorkspaceCapability('integrations:manage_manual_destinations'),
  async (req, res, next) => {
    try {
      const parsed = addManualSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid manual destination fields.' });
      }
      const { workspaceId } = req.params;
      const slug = parsed.data.displayName.toLowerCase().replace(/[^a-z0-9]+/g, '');
      const account = await prisma.connectedAccount.create({
        data: {
          workspaceId,
          platformId: parsed.data.platformId,
          displayName: parsed.data.displayName.trim(),
          handle: parsed.data.handle?.trim() || `@${slug}`,
          accountType: parsed.data.accountType.trim(),
          connected: false,
          verifiedLiveApi: false,
          publishingMode: 'MANUAL_PUBLISHING',
          connectionState: 'MANUAL_ONLY',
          autoPublishEnabled: false,
          grantedScopes: [],
          blockerReason: 'Configured for manual publishing handoff only.',
        },
        select: {
          id: true,
          workspaceId: true,
          platformId: true,
          displayName: true,
          handle: true,
          accountType: true,
          connectionState: true,
          autoPublishEnabled: true,
          grantedScopes: true,
          blockerReason: true,
          tokenExpiresAt: true,
        },
      });

      return res.status(201).json({
        account: {
          ...account,
          eligibility: evaluatePublishEligibility(account),
        },
      });
    } catch (err) {
      return next(err);
    }
  }
);

// Distinct Action 2: Start Real Provider OAuth Flow (LinkedIn, Instagram, Facebook, TikTok)
channelsAndOAuthRouter.post(
  '/workspaces/:workspaceId/oauth/:provider/start',
  requireAuth,
  requireCsrf,
  requireWorkspaceCapability('integrations:manage_live_oauth'),
  async (req, res, next) => {
    try {
      const platformId = slugToPlatformId(req.params.provider);
      if (!platformId) {
        return res.status(404).json({ error: 'Unknown platform provider.' });
      }
      const cfg = PROVIDER_CATALOG[platformId];
      if (!cfg.supportsOAuthFlow) {
        return res.status(400).json({
          error: `${cfg.name} does not have a live OAuth flow enabled yet. Use Add Manual Destination instead.`,
          blockerReason: cfg.accountRequirementNote,
        });
      }

      const credStatus = getProviderCredentialStatus(platformId);
      if (!credStatus.configured) {
        return res.status(412).json({
          error: credStatus.blockerReason,
          missingEnvVars: credStatus.missingEnvVars,
          callbackUrl: credStatus.callbackUrl,
        });
      }

      const rawState = randomToken(32);
      const stateHash = sha256Hex(rawState);
      let encryptedVerifier: string | null = null;
      let codeChallenge: string | undefined;

      if (cfg.requiresPkce) {
        const pkce = createPkcePair();
        encryptedVerifier = encryptSecret(pkce.codeVerifier);
        codeChallenge = pkce.codeChallenge;
      }

      await prisma.oAuthState.create({
        data: {
          stateHash,
          provider: platformId,
          workspaceId: req.params.workspaceId,
          userId: req.authUser!.id,
          codeVerifier: encryptedVerifier,
          redirectPath: '/?tab=channels',
          expiresAt: new Date(Date.now() + 10 * 60 * 1000), // 10 min expiry
        },
      });

      const authorizeUrl = buildProviderAuthorizeUrl(platformId, rawState, codeChallenge);
      return res.json({
        provider: platformId,
        authorizeUrl,
        callbackUrl: credStatus.callbackUrl,
      });
    } catch (err) {
      return next(err);
    }
  }
);

// Provider OAuth Callback — binds strictly to the initiating authenticated user & workspace
channelsAndOAuthRouter.get('/oauth/:provider/callback', requireAuth, async (req, res, next) => {
  try {
    const platformId = slugToPlatformId(req.params.provider);
    if (!platformId) {
      return res.status(404).json({ error: 'Unknown provider callback.' });
    }

    const providerError = typeof req.query.error === 'string' ? req.query.error : null;
    if (providerError) {
      const desc = typeof req.query.error_description === 'string' ? req.query.error_description : providerError;
      return res.redirect(`/?tab=channels&oauthError=${encodeURIComponent(desc)}`);
    }

    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    if (!code || !state) {
      return res.status(400).json({ error: 'Missing OAuth code or state parameter.' });
    }

    const stateHash = sha256Hex(state);
    const oauthState = await prisma.oAuthState.findUnique({ where: { stateHash } });
    if (
      !oauthState ||
      oauthState.consumedAt ||
      oauthState.expiresAt.getTime() < Date.now() ||
      oauthState.provider !== platformId
    ) {
      return res.status(400).json({ error: 'Invalid, expired, or already-used OAuth state.' });
    }

    // Strict user-binding check prevents OAuth CSRF / login-swap attacks
    if (oauthState.userId !== req.authUser!.id) {
      return res.status(403).json({
        error: 'OAuth callback user does not match the user who initiated this connection.',
      });
    }

    // Consume state immediately (one-time use)
    await prisma.oAuthState.update({
      where: { id: oauthState.id },
      data: { consumedAt: new Date() },
    });

    const { decryptSecret } = await import('../crypto.js');
    const codeVerifier = oauthState.codeVerifier ? decryptSecret(oauthState.codeVerifier) : null;

    const verified = await exchangeAndVerifyProviderCode(platformId, code, codeVerifier);

    const encryptedAccessToken = encryptSecret(verified.accessToken);
    const encryptedRefreshToken = verified.refreshToken
      ? encryptSecret(verified.refreshToken)
      : null;

    const existing = await prisma.connectedAccount.findFirst({
      where: {
        workspaceId: oauthState.workspaceId,
        platformId,
        externalAccountId: verified.externalAccountId,
      },
    });

    if (existing) {
      await prisma.connectedAccount.update({
        where: { id: existing.id },
        data: {
          displayName: verified.displayName,
          handle: verified.handle,
          accountType: verified.accountType,
          connected: true,
          verifiedLiveApi: true,
          connectionState: 'CONNECTED',
          publishingMode: 'AUTO_PUBLISH',
          grantedScopes: verified.grantedScopes,
          encryptedAccessToken,
          encryptedRefreshToken,
          tokenExpiresAt: verified.expiresAt ?? null,
          blockerReason: verified.blockerReason,
          providerMetadata: verified.providerMetadata as object,
          lastCheckedAt: new Date(),
          lastVerifiedAt: new Date(),
        },
      });
    } else {
      await prisma.connectedAccount.create({
        data: {
          workspaceId: oauthState.workspaceId,
          platformId,
          externalAccountId: verified.externalAccountId,
          externalUsername: verified.handle,
          displayName: verified.displayName,
          handle: verified.handle,
          accountType: verified.accountType,
          connected: true,
          verifiedLiveApi: true,
          connectionState: 'CONNECTED',
          publishingMode: 'AUTO_PUBLISH',
          // Auto-publishing stays OFF by default until an ENCIF admin explicitly enables it
          autoPublishEnabled: false,
          grantedScopes: verified.grantedScopes,
          encryptedAccessToken,
          encryptedRefreshToken,
          tokenExpiresAt: verified.expiresAt ?? null,
          blockerReason: verified.blockerReason,
          providerMetadata: verified.providerMetadata as object,
          lastCheckedAt: new Date(),
          lastVerifiedAt: new Date(),
        },
      });
    }

    return res.redirect(
      `/?tab=channels&oauthConnected=${encodeURIComponent(platformId)}&workspaceId=${encodeURIComponent(
        oauthState.workspaceId
      )}`
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'OAuth verification failed.';
    return res.redirect(`/?tab=channels&oauthError=${encodeURIComponent(msg)}`);
  }
});

// ENCIF Admin Only: explicitly enable/disable auto-publish on a verified CONNECTED account
channelsAndOAuthRouter.patch(
  '/workspaces/:workspaceId/accounts/:accountId/auto-publish',
  requireAuth,
  requireCsrf,
  requireWorkspaceCapability('integrations:toggle_auto_publish'),
  async (req, res, next) => {
    try {
      const { workspaceId, accountId } = req.params;
      const enabled = Boolean(req.body?.autoPublishEnabled);
      const isTestAccount =
        typeof req.body?.isTestAccount === 'boolean' ? req.body.isTestAccount : undefined;

      const account = await prisma.connectedAccount.findFirst({
        where: { id: accountId, workspaceId },
      });
      if (!account) {
        return res.status(404).json({ error: 'Account not found in this workspace.' });
      }
      if (enabled) {
        if (account.connectionState !== 'CONNECTED') {
          return res.status(409).json({
            error: `Cannot enable auto-publish on an account in state "${account.connectionState}". Only verified CONNECTED accounts can auto-publish.`,
          });
        }
        const cfg = PROVIDER_CATALOG[account.platformId];
        const missingScopes = cfg.requiredPublishScopes.filter(
          (s) => !account.grantedScopes.includes(s)
        );
        if (missingScopes.length > 0) {
          return res.status(409).json({
            error: `Cannot enable auto-publish: missing required publish scope(s): ${missingScopes.join(', ')}.`,
          });
        }
        if (account.tokenExpiresAt && account.tokenExpiresAt.getTime() <= Date.now()) {
          return res.status(409).json({
            error: 'Cannot enable auto-publish: OAuth token is expired. Reconnect the account first.',
          });
        }
      }

      const updated = await prisma.connectedAccount.update({
        where: { id: account.id },
        data: {
          autoPublishEnabled: enabled,
          ...(isTestAccount !== undefined ? { isTestAccount } : {}),
        },
        select: {
          id: true,
          platformId: true,
          displayName: true,
          connectionState: true,
          autoPublishEnabled: true,
          isTestAccount: true,
          grantedScopes: true,
          tokenExpiresAt: true,
          blockerReason: true,
        },
      });

      return res.json({
        account: {
          ...updated,
          eligibility: evaluatePublishEligibility(updated),
        },
      });
    } catch (err) {
      return next(err);
    }
  }
);

channelsAndOAuthRouter.delete(
  '/workspaces/:workspaceId/accounts/:accountId',
  requireAuth,
  requireCsrf,
  requireWorkspaceCapability('integrations:manage_live_oauth'),
  async (req, res, next) => {
    try {
      const { workspaceId, accountId } = req.params;
      const account = await prisma.connectedAccount.findFirst({
        where: { id: accountId, workspaceId },
      });
      if (!account) {
        return res.status(404).json({ error: 'Account not found in this workspace.' });
      }
      await prisma.connectedAccount.delete({ where: { id: account.id } });
      return res.json({ ok: true });
    } catch (err) {
      return next(err);
    }
  }
);
