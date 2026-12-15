import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { prisma } from '../prisma.js';
import {
  clearSessionCookies,
  createUserSession,
  requireAuth,
  requireCsrf,
  requireWorkspaceCapability,
} from '../auth.js';
import { randomToken, sha256Hex } from '../crypto.js';
import { computeCapabilities } from '../rbac.js';
import { getAppBaseUrl } from '../oauthProviders.js';

export const authAndTeamRouter = Router();

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

authAndTeamRouter.post('/auth/login', async (req, res, next) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Valid email and password are required.' });
    }
    const email = parsed.data.email.trim().toLowerCase();
    const user = await prisma.user.findUnique({ where: { email } });
    if (!user || !user.isActive) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }
    const ok = await bcrypt.compare(parsed.data.password, user.passwordHash);
    if (!ok) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const { csrfToken } = await createUserSession(res, user.id);
    return res.json({
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        systemRole: user.systemRole,
      },
      csrfToken,
    });
  } catch (err) {
    return next(err);
  }
});

authAndTeamRouter.post('/auth/logout', requireAuth, requireCsrf, async (req, res, next) => {
  try {
    await prisma.session.update({
      where: { id: req.authUser!.sessionId },
      data: { revokedAt: new Date() },
    });
    clearSessionCookies(res);
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

authAndTeamRouter.get('/auth/me', async (req, res, next) => {
  try {
    if (!req.authUser) {
      return res.status(200).json({
        authenticated: false,
        appEnv: process.env.APP_ENV || 'production',
        demoMode: process.env.APP_ENV === 'demo',
      });
    }

    const user = req.authUser;
    const workspaces =
      user.systemRole === 'ENCIF_ADMIN'
        ? await prisma.clientWorkspace.findMany({
            orderBy: { createdAt: 'asc' },
          })
        : (
            await prisma.workspaceMembership.findMany({
              where: { userId: user.id },
              include: { workspace: true },
              orderBy: { createdAt: 'asc' },
            })
          ).map((m) => m.workspace);

    const memberships = await prisma.workspaceMembership.findMany({
      where: { userId: user.id },
    });
    const memMap = new Map(memberships.map((m) => [m.workspaceId, m]));

    const accessibleWorkspaces = workspaces.map((ws) => {
      const m = memMap.get(ws.id);
      const perms =
        user.systemRole === 'ENCIF_ADMIN'
          ? computeCapabilities(true, 'ENCIF_ADMIN', true, true)
          : computeCapabilities(
              false,
              m!.role,
              m!.canFinalApprove,
              m!.canPublish
            );
      return {
        id: ws.id,
        name: ws.name,
        industry: ws.industry,
        website: ws.website,
        timezone: ws.timezone,
        spellingLocale: ws.spellingLocale,
        logoAssetId: ws.logoAssetId,
        brandPrimaryColor: ws.brandPrimaryColor,
        brandSecondaryColor: ws.brandSecondaryColor,
        brandTone: ws.brandTone,
        brandAudience: ws.brandAudience,
        brandLocation: ws.brandLocation,
        approvedFacts: ws.approvedFacts,
        confirmedEvents: ws.confirmedEvents,
        examplePosts: ws.examplePosts,
        tier: ws.tier,
        monthlyPostAllowance: ws.monthlyPostAllowance,
        encifApprovalMandatory: ws.encifApprovalMandatory,
        encifApprovalLead: ws.encifApprovalLead,
        isDemo: ws.isDemo,
        permissions: perms,
      };
    });

    return res.json({
      authenticated: true,
      appEnv: process.env.APP_ENV || 'production',
      demoMode: process.env.APP_ENV === 'demo',
      csrfToken: user.csrfToken,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        systemRole: user.systemRole,
      },
      workspaces: accessibleWorkspaces,
    });
  } catch (err) {
    return next(err);
  }
});

// Public read of an invitation token (does not consume it)
authAndTeamRouter.get('/invitations/:token', async (req, res, next) => {
  try {
    const tokenHash = sha256Hex(req.params.token);
    const inv = await prisma.workspaceInvitation.findUnique({
      where: { tokenHash },
      include: {
        workspace: { select: { id: true, name: true, industry: true } },
        invitedBy: { select: { name: true, email: true } },
      },
    });
    if (!inv) {
      return res.status(404).json({ error: 'Invitation not found.' });
    }
    if (inv.revokedAt) {
      return res.status(410).json({ error: 'This invitation has been revoked.' });
    }
    if (inv.acceptedAt) {
      return res.status(410).json({ error: 'This invitation has already been used.' });
    }
    if (inv.expiresAt.getTime() < Date.now()) {
      return res.status(410).json({ error: 'This invitation has expired.' });
    }

    const existingUser = await prisma.user.findUnique({
      where: { email: inv.email },
      select: { id: true, name: true },
    });

    return res.json({
      email: inv.email,
      role: inv.role,
      canFinalApprove: inv.canFinalApprove,
      canPublish: inv.canPublish,
      workspace: inv.workspace,
      invitedBy: inv.invitedBy.name,
      expiresAt: inv.expiresAt,
      requiresPasswordSetup: !existingUser,
    });
  } catch (err) {
    return next(err);
  }
});

const acceptInviteSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  password: z.string().min(10).max(128).optional(),
});

// One-time invitation acceptance (creates user if new, binds role + workspace, starts session)
authAndTeamRouter.post('/invitations/:token/accept', async (req, res, next) => {
  try {
    const parsed = acceptInviteSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Provide a valid name and password (minimum 10 characters for new accounts).',
      });
    }

    const tokenHash = sha256Hex(req.params.token);
    const inv = await prisma.workspaceInvitation.findUnique({
      where: { tokenHash },
    });
    if (!inv || inv.revokedAt || inv.acceptedAt || inv.expiresAt.getTime() < Date.now()) {
      return res.status(410).json({ error: 'Invitation is invalid, revoked, used, or expired.' });
    }

    let user = await prisma.user.findUnique({ where: { email: inv.email } });
    if (!user) {
      if (!parsed.data.password || !parsed.data.name) {
        return res.status(400).json({
          error: 'Name and a password of at least 10 characters are required to accept this invite.',
        });
      }
      const passwordHash = await bcrypt.hash(parsed.data.password, 12);
      user = await prisma.user.create({
        data: {
          email: inv.email,
          name: parsed.data.name.trim(),
          passwordHash,
          systemRole: inv.role === 'ENCIF_ADMIN' ? 'ENCIF_ADMIN' : 'STANDARD',
        },
      });
    } else if (parsed.data.password) {
      const ok = await bcrypt.compare(parsed.data.password, user.passwordHash);
      if (!ok) {
        return res.status(401).json({
          error: 'Existing account password did not match.',
        });
      }
    }

    // Enforce Client Reviewer cannot hold final approval or publishing flags even if mutated
    const canFinalApprove = inv.role === 'ENCIF_ADMIN' || (inv.role === 'ACCOUNT_MANAGER' && inv.canFinalApprove);
    const canPublish = inv.role === 'ENCIF_ADMIN' || (inv.role === 'ACCOUNT_MANAGER' && inv.canPublish);

    await prisma.$transaction([
      prisma.workspaceMembership.upsert({
        where: { workspaceId_userId: { workspaceId: inv.workspaceId, userId: user.id } },
        create: {
          workspaceId: inv.workspaceId,
          userId: user.id,
          role: inv.role,
          canFinalApprove,
          canPublish,
        },
        update: {
          role: inv.role,
          canFinalApprove,
          canPublish,
        },
      }),
      prisma.workspaceInvitation.update({
        where: { id: inv.id },
        data: { acceptedAt: new Date() },
      }),
    ]);

    const { csrfToken } = await createUserSession(res, user.id);
    return res.status(201).json({
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        systemRole: user.systemRole,
      },
      workspaceId: inv.workspaceId,
      role: inv.role,
      csrfToken,
    });
  } catch (err) {
    return next(err);
  }
});

// --- Settings -> Team & Access (ENCIF Admin only) ---

authAndTeamRouter.get(
  '/workspaces/:workspaceId/team',
  requireAuth,
  requireWorkspaceCapability('team:manage'),
  async (req, res, next) => {
    try {
      const { workspaceId } = req.params;
      const [memberships, invitations] = await Promise.all([
        prisma.workspaceMembership.findMany({
          where: { workspaceId },
          include: {
            user: {
              select: { id: true, email: true, name: true, systemRole: true, isActive: true },
            },
          },
          orderBy: { createdAt: 'asc' },
        }),
        prisma.workspaceInvitation.findMany({
          where: { workspaceId },
          include: {
            invitedBy: { select: { name: true, email: true } },
          },
          orderBy: { createdAt: 'desc' },
        }),
      ]);

      return res.json({
        members: memberships.map((m) => ({
          id: m.id,
          userId: m.userId,
          email: m.user.email,
          name: m.user.name,
          systemRole: m.user.systemRole,
          role: m.role,
          canFinalApprove: m.canFinalApprove,
          canPublish: m.canPublish,
          createdAt: m.createdAt,
        })),
        invitations: invitations.map((i) => ({
          id: i.id,
          email: i.email,
          role: i.role,
          canFinalApprove: i.canFinalApprove,
          canPublish: i.canPublish,
          invitedBy: i.invitedBy.name,
          expiresAt: i.expiresAt,
          acceptedAt: i.acceptedAt,
          revokedAt: i.revokedAt,
          createdAt: i.createdAt,
          status: i.revokedAt
            ? 'revoked'
            : i.acceptedAt
            ? 'accepted'
            : i.expiresAt.getTime() < Date.now()
            ? 'expired'
            : 'pending',
        })),
      });
    } catch (err) {
      return next(err);
    }
  }
);

const createInviteSchema = z.object({
  email: z.string().email(),
  role: z.enum(['ENCIF_ADMIN', 'ACCOUNT_MANAGER', 'CLIENT_REVIEWER']),
  canFinalApprove: z.boolean().optional().default(false),
  canPublish: z.boolean().optional().default(false),
  expiresInHours: z.number().int().min(1).max(168).optional().default(72),
});

authAndTeamRouter.post(
  '/workspaces/:workspaceId/invitations',
  requireAuth,
  requireCsrf,
  requireWorkspaceCapability('team:manage'),
  async (req, res, next) => {
    try {
      const parsed = createInviteSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid invitation parameters.', details: parsed.error.flatten() });
      }
      const { workspaceId } = req.params;
      const email = parsed.data.email.trim().toLowerCase();
      const role = parsed.data.role;
      const canFinalApprove =
        role === 'ENCIF_ADMIN' || (role === 'ACCOUNT_MANAGER' && parsed.data.canFinalApprove);
      const canPublish =
        role === 'ENCIF_ADMIN' || (role === 'ACCOUNT_MANAGER' && parsed.data.canPublish);

      const rawToken = randomToken(32);
      const tokenHash = sha256Hex(rawToken);
      const expiresAt = new Date(Date.now() + parsed.data.expiresInHours * 3600 * 1000);

      const invitation = await prisma.workspaceInvitation.create({
        data: {
          workspaceId,
          email,
          role,
          canFinalApprove,
          canPublish,
          tokenHash,
          invitedByUserId: req.authUser!.id,
          expiresAt,
        },
      });

      const inviteUrl = `${getAppBaseUrl()}/?invite=${rawToken}`;
      return res.status(201).json({
        invitation: {
          id: invitation.id,
          email: invitation.email,
          role: invitation.role,
          canFinalApprove: invitation.canFinalApprove,
          canPublish: invitation.canPublish,
          expiresAt: invitation.expiresAt,
          status: 'pending',
        },
        // One-time plaintext token returned ONLY upon creation; DB stores SHA-256 hash only.
        inviteToken: rawToken,
        inviteUrl,
      });
    } catch (err) {
      return next(err);
    }
  }
);

authAndTeamRouter.post(
  '/workspaces/:workspaceId/invitations/:invitationId/revoke',
  requireAuth,
  requireCsrf,
  requireWorkspaceCapability('team:manage'),
  async (req, res, next) => {
    try {
      const { workspaceId, invitationId } = req.params;
      const inv = await prisma.workspaceInvitation.findFirst({
        where: { id: invitationId, workspaceId },
      });
      if (!inv) {
        return res.status(404).json({ error: 'Invitation not found in this workspace.' });
      }
      if (inv.acceptedAt) {
        return res.status(409).json({ error: 'Invitation was already accepted.' });
      }
      await prisma.workspaceInvitation.update({
        where: { id: inv.id },
        data: { revokedAt: new Date() },
      });
      return res.json({ ok: true });
    } catch (err) {
      return next(err);
    }
  }
);

const updateMemberSchema = z.object({
  role: z.enum(['ENCIF_ADMIN', 'ACCOUNT_MANAGER', 'CLIENT_REVIEWER']),
  canFinalApprove: z.boolean().optional().default(false),
  canPublish: z.boolean().optional().default(false),
});

authAndTeamRouter.patch(
  '/workspaces/:workspaceId/members/:membershipId',
  requireAuth,
  requireCsrf,
  requireWorkspaceCapability('team:manage'),
  async (req, res, next) => {
    try {
      const parsed = updateMemberSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid role or permission flags.' });
      }
      const { workspaceId, membershipId } = req.params;
      const existing = await prisma.workspaceMembership.findFirst({
        where: { id: membershipId, workspaceId },
      });
      if (!existing) {
        return res.status(404).json({ error: 'Membership not found in this workspace.' });
      }
      const role = parsed.data.role;
      const updated = await prisma.workspaceMembership.update({
        where: { id: existing.id },
        data: {
          role,
          canFinalApprove:
            role === 'ENCIF_ADMIN' || (role === 'ACCOUNT_MANAGER' && parsed.data.canFinalApprove),
          canPublish:
            role === 'ENCIF_ADMIN' || (role === 'ACCOUNT_MANAGER' && parsed.data.canPublish),
        },
      });
      return res.json({ member: updated });
    } catch (err) {
      return next(err);
    }
  }
);

authAndTeamRouter.delete(
  '/workspaces/:workspaceId/members/:membershipId',
  requireAuth,
  requireCsrf,
  requireWorkspaceCapability('team:manage'),
  async (req, res, next) => {
    try {
      const { workspaceId, membershipId } = req.params;
      const existing = await prisma.workspaceMembership.findFirst({
        where: { id: membershipId, workspaceId },
      });
      if (!existing) {
        return res.status(404).json({ error: 'Membership not found in this workspace.' });
      }
      if (existing.userId === req.authUser!.id) {
        return res.status(400).json({ error: 'You cannot remove your own membership.' });
      }
      await prisma.workspaceMembership.delete({ where: { id: existing.id } });
      return res.json({ ok: true });
    } catch (err) {
      return next(err);
    }
  }
);
