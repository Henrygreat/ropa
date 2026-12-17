import { Router } from 'express';
import { PlatformId } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../prisma.js';
import { requireAuth, requireCsrf, requireWorkspaceCapability } from '../auth.js';
import {
  createPkcePair,
  decryptSecret,
  encryptSecret,
  randomToken,
  sha256Hex,
} from '../crypto.js';
import { resolveWorkspaceAccess } from '../rbac.js';
import {
  buildProviderAuthorizeUrl,
  discoverProviderDestinations,
  evaluateInsightsEligibility,
  evaluatePublishEligibility,
  getProviderCredentialStatus,
  PROVIDER_CATALOG,
  VerifiedProviderDestination,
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
            insightsEligibility: evaluateInsightsEligibility(a),
          }));

        return {
          platformId: pid,
          slug: cfg.slug,
          name: cfg.name,
          supportsOAuthFlow: cfg.supportsOAuthFlow,
          requiresPkce: cfg.requiresPkce,
          supportsMultipleDestinations: cfg.supportsMultipleDestinations,
          multiDestinationNote: cfg.multiDestinationNote,
          configured: credStatus.configured,
          missingEnvVars: credStatus.missingEnvVars,
          callbackUrl: credStatus.callbackUrl,
          blockerReason: credStatus.blockerReason,
          requiredReadScopes: cfg.requiredReadScopes,
          requiredPublishScopes: cfg.requiredPublishScopes,
          requiredInsightsScopes: cfg.requiredInsightsScopes,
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
          expiresAt: new Date(Date.now() + 10 * 60 * 1000),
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

/**
 * Provider OAuth Callback:
 * - Verifies one-time CSRF state bound strictly to initiating user & workspace.
 * - Discovers ALL eligible destinations without auto-selecting or saving ANY account.
 * - Encrypts candidates into OAuthPendingSelection (10-minute TTL) and redirects to
 *   the explicit destination picker / identity confirmation modal in the UI.
 */
channelsAndOAuthRouter.get('/oauth/:provider/callback', requireAuth, async (req, res) => {
  try {
    const platformId = slugToPlatformId(req.params.provider);
    if (!platformId) {
      return res.status(404).json({ error: 'Unknown provider callback.' });
    }

    const providerError = typeof req.query.error === 'string' ? req.query.error : null;
    if (providerError) {
      const desc =
        typeof req.query.error_description === 'string'
          ? req.query.error_description
          : providerError;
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

    if (oauthState.userId !== req.authUser!.id) {
      return res.status(403).json({
        error: 'OAuth callback user does not match the user who initiated this connection.',
      });
    }

    // Consume state atomically (one-time use)
    await prisma.oAuthState.update({
      where: { id: oauthState.id },
      data: { consumedAt: new Date() },
    });

    const codeVerifier = oauthState.codeVerifier ? decryptSecret(oauthState.codeVerifier) : null;
    const candidates = await discoverProviderDestinations(platformId, code, codeVerifier);
    if (candidates.length === 0) {
      return res.redirect(
        `/?tab=channels&oauthError=${encodeURIComponent(
          `No eligible ${PROVIDER_CATALOG[platformId].name} destinations were returned.`
        )}`
      );
    }

    // Store encrypted candidates in OAuthPendingSelection — NEVER save ConnectedAccount before explicit user confirmation!
    const rawSelectionToken = randomToken(32);
    const tokenHash = sha256Hex(rawSelectionToken);
    const encryptedPayload = encryptSecret(JSON.stringify({ candidates }));

    await prisma.oAuthPendingSelection.create({
      data: {
        tokenHash,
        provider: platformId,
        workspaceId: oauthState.workspaceId,
        userId: oauthState.userId,
        encryptedPayload,
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      },
    });

    return res.redirect(
      `/?tab=channels&oauthSelection=${encodeURIComponent(
        rawSelectionToken
      )}&workspaceId=${encodeURIComponent(oauthState.workspaceId)}`
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'OAuth verification failed.';
    return res.redirect(`/?tab=channels&oauthError=${encodeURIComponent(msg)}`);
  }
});

// Read sanitized pending destinations for explicit user picker / identity confirmation (ZERO tokens exposed!)
channelsAndOAuthRouter.get('/oauth/pending/:selectionToken', requireAuth, async (req, res, next) => {
  try {
    const tokenHash = sha256Hex(req.params.selectionToken);
    const pending = await prisma.oAuthPendingSelection.findUnique({
      where: { tokenHash },
      include: { workspace: { select: { id: true, name: true } } },
    });
    if (!pending) {
      return res.status(404).json({ error: 'Pending OAuth selection not found.' });
    }
    if (pending.userId !== req.authUser!.id) {
      return res.status(403).json({
        error: 'This OAuth connection belongs to a different signed-in user.',
      });
    }
    if (pending.consumedAt || pending.expiresAt.getTime() < Date.now()) {
      return res.status(410).json({ error: 'Pending OAuth selection has expired or already been used.' });
    }

    const access = await resolveWorkspaceAccess(
      req.authUser!.id,
      req.authUser!.systemRole,
      pending.workspaceId
    );
    if (!access?.capabilities['integrations:manage_live_oauth']) {
      return res.status(403).json({ error: 'Permission denied for this workspace.' });
    }

    const decoded = JSON.parse(decryptSecret(pending.encryptedPayload)) as {
      candidates: VerifiedProviderDestination[];
    };

    // Strip all tokens — only expose display identity metadata for picker/confirmation
    const sanitizedCandidates = decoded.candidates.map((c) => ({
      externalAccountId: c.externalAccountId,
      displayName: c.displayName,
      handle: c.handle,
      accountType: c.accountType,
      linkedContext: c.linkedContext || null,
      grantedScopes: c.grantedScopes,
      blockerReason: c.blockerReason,
    }));

    return res.json({
      provider: pending.provider,
      providerName: PROVIDER_CATALOG[pending.provider].name,
      workspaceId: pending.workspaceId,
      workspaceName: pending.workspace.name,
      mode: sanitizedCandidates.length > 1 ? 'select_multiple' : 'confirm_single',
      expiresAt: pending.expiresAt,
      candidates: sanitizedCandidates,
    });
  } catch (err) {
    return next(err);
  }
});

const confirmSelectionSchema = z.object({
  externalAccountId: z.string().min(1),
});

// Explicitly confirm and save ONLY the single destination chosen by the user for the bound workspace
channelsAndOAuthRouter.post(
  '/oauth/pending/:selectionToken/confirm',
  requireAuth,
  requireCsrf,
  async (req, res, next) => {
    try {
      const parsed = confirmSelectionSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'externalAccountId is required to confirm a destination.' });
      }

      const tokenHash = sha256Hex(req.params.selectionToken);
      const pending = await prisma.oAuthPendingSelection.findUnique({ where: { tokenHash } });
      if (!pending) {
        return res.status(404).json({ error: 'Pending OAuth selection not found.' });
      }
      if (pending.userId !== req.authUser!.id) {
        return res.status(403).json({
          error: 'This OAuth selection belongs to a different user.',
        });
      }
      if (pending.consumedAt || pending.expiresAt.getTime() < Date.now()) {
        return res.status(410).json({ error: 'Pending OAuth selection has expired or already been consumed.' });
      }

      const access = await resolveWorkspaceAccess(
        req.authUser!.id,
        req.authUser!.systemRole,
        pending.workspaceId
      );
      if (!access?.capabilities['integrations:manage_live_oauth']) {
        return res.status(403).json({ error: 'Permission denied for this workspace.' });
      }

      const decoded = JSON.parse(decryptSecret(pending.encryptedPayload)) as {
        candidates: VerifiedProviderDestination[];
      };

      const chosen = decoded.candidates.find(
        (c) => c.externalAccountId === parsed.data.externalAccountId
      );
      if (!chosen) {
        return res.status(400).json({
          error: 'Selected destination is not in the verified OAuth candidate list.',
        });
      }

      const encryptedAccessToken = encryptSecret(chosen.accessToken);
      const encryptedRefreshToken = chosen.refreshToken
        ? encryptSecret(chosen.refreshToken)
        : null;
      const tokenExpiresAt = chosen.expiresAtIso ? new Date(chosen.expiresAtIso) : null;

      const saved = await prisma.$transaction(async (tx) => {
        // Atomically consume pending selection so it cannot be replayed
        const consumed = await tx.oAuthPendingSelection.updateMany({
          where: { id: pending.id, consumedAt: null },
          data: { consumedAt: new Date() },
        });
        if (consumed.count !== 1) {
          throw new Error('PENDING_ALREADY_CONSUMED');
        }

        const existing = await tx.connectedAccount.findFirst({
          where: {
            workspaceId: pending.workspaceId,
            platformId: pending.provider,
            externalAccountId: chosen.externalAccountId,
          },
        });

        const commonData = {
          displayName: chosen.displayName,
          handle: chosen.handle,
          accountType: chosen.accountType,
          connected: true,
          verifiedLiveApi: true,
          connectionState: 'CONNECTED' as const,
          publishingMode: 'AUTO_PUBLISH' as const,
          grantedScopes: chosen.grantedScopes,
          encryptedAccessToken,
          encryptedRefreshToken,
          tokenExpiresAt,
          blockerReason: chosen.blockerReason,
          providerMetadata: chosen.providerMetadata as object,
          lastCheckedAt: new Date(),
          lastVerifiedAt: new Date(),
        };

        if (existing) {
          return tx.connectedAccount.update({
            where: { id: existing.id },
            data: commonData,
            select: {
              id: true,
              workspaceId: true,
              platformId: true,
              displayName: true,
              handle: true,
              accountType: true,
              connectionState: true,
              externalAccountId: true,
              autoPublishEnabled: true,
              grantedScopes: true,
              blockerReason: true,
              tokenExpiresAt: true,
              lastVerifiedAt: true,
            },
          });
        }

        return tx.connectedAccount.create({
          data: {
            workspaceId: pending.workspaceId,
            platformId: pending.provider,
            externalAccountId: chosen.externalAccountId,
            externalUsername: chosen.handle,
            autoPublishEnabled: false, // Explicitly OFF by default
            ...commonData,
          },
          select: {
            id: true,
            workspaceId: true,
            platformId: true,
            displayName: true,
            handle: true,
            accountType: true,
            connectionState: true,
            externalAccountId: true,
            autoPublishEnabled: true,
            grantedScopes: true,
            blockerReason: true,
            tokenExpiresAt: true,
            lastVerifiedAt: true,
          },
        });
      });

      return res.status(201).json({
        account: {
          ...saved,
          eligibility: evaluatePublishEligibility(saved),
          insightsEligibility: evaluateInsightsEligibility(saved),
        },
      });
    } catch (err) {
      if (err instanceof Error && err.message === 'PENDING_ALREADY_CONSUMED') {
        return res.status(410).json({ error: 'Pending OAuth selection was already used.' });
      }
      return next(err);
    }
  }
);

channelsAndOAuthRouter.post(
  '/oauth/pending/:selectionToken/cancel',
  requireAuth,
  requireCsrf,
  async (req, res, next) => {
    try {
      const tokenHash = sha256Hex(req.params.selectionToken);
      const pending = await prisma.oAuthPendingSelection.findUnique({ where: { tokenHash } });
      if (!pending) {
        return res.status(404).json({ error: 'Pending OAuth selection not found.' });
      }
      if (pending.userId !== req.authUser!.id) {
        return res.status(403).json({ error: 'Permission denied.' });
      }
      await prisma.oAuthPendingSelection.update({
        where: { id: pending.id },
        data: { consumedAt: new Date() },
      });
      return res.json({ ok: true });
    } catch (err) {
      return next(err);
    }
  }
);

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
