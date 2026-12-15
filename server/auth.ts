import type { NextFunction, Request, Response } from 'express';
import type { SystemRole } from '@prisma/client';
import { prisma } from './prisma.js';
import { randomToken, sha256Hex } from './crypto.js';
import {
  EffectivePermissions,
  resolveWorkspaceAccess,
  WorkspaceCapability,
} from './rbac.js';

export const SESSION_COOKIE_NAME = 'rupa_session';
export const CSRF_COOKIE_NAME = 'rupa_csrf';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  systemRole: SystemRole;
  sessionId: string;
  csrfToken: string;
}

declare global {
  namespace Express {
    interface Request {
      authUser?: AuthenticatedUser;
      workspacePerms?: EffectivePermissions;
    }
  }
}

export function isSecureCookieEnv(): boolean {
  if (process.env.COOKIE_SECURE === 'false') return false;
  if (process.env.COOKIE_SECURE === 'true') return true;
  return (
    process.env.NODE_ENV === 'production' &&
    Boolean(process.env.APP_URL?.startsWith('https://'))
  );
}

export async function createUserSession(res: Response, userId: string) {
  const rawToken = randomToken(32);
  const csrfToken = randomToken(24);
  const tokenHash = sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  const session = await prisma.session.create({
    data: {
      tokenHash,
      csrfToken,
      userId,
      expiresAt,
    },
  });

  const secure = isSecureCookieEnv();
  res.cookie(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure,
    expires: expiresAt,
    path: '/',
  });
  res.cookie(CSRF_COOKIE_NAME, csrfToken, {
    httpOnly: false,
    sameSite: 'lax',
    secure,
    expires: expiresAt,
    path: '/',
  });

  return { session, csrfToken };
}

export function clearSessionCookies(res: Response) {
  const secure = isSecureCookieEnv();
  res.clearCookie(SESSION_COOKIE_NAME, { path: '/', httpOnly: true, sameSite: 'lax', secure });
  res.clearCookie(CSRF_COOKIE_NAME, { path: '/', httpOnly: false, sameSite: 'lax', secure });
}

export async function attachSession(req: Request, _res: Response, next: NextFunction) {
  try {
    const rawToken = req.cookies?.[SESSION_COOKIE_NAME];
    if (!rawToken || typeof rawToken !== 'string') {
      return next();
    }
    const tokenHash = sha256Hex(rawToken);
    const session = await prisma.session.findUnique({
      where: { tokenHash },
      include: { user: true },
    });
    if (
      !session ||
      session.revokedAt ||
      session.expiresAt.getTime() < Date.now() ||
      !session.user.isActive
    ) {
      return next();
    }
    req.authUser = {
      id: session.user.id,
      email: session.user.email,
      name: session.user.name,
      systemRole: session.user.systemRole,
      sessionId: session.id,
      csrfToken: session.csrfToken,
    };
    return next();
  } catch (err) {
    return next(err);
  }
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!req.authUser) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  return next();
}

export function requireCsrf(req: Request, res: Response, next: NextFunction) {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return next();
  }
  if (!req.authUser) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  const headerToken = req.header('x-csrf-token') ?? '';
  if (!headerToken || headerToken !== req.authUser.csrfToken) {
    return res.status(403).json({ error: 'Invalid or missing CSRF token.' });
  }
  return next();
}

export function requireSystemAdmin(req: Request, res: Response, next: NextFunction) {
  if (!req.authUser) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  if (req.authUser.systemRole !== 'ENCIF_ADMIN') {
    return res.status(403).json({ error: 'ENCIF admin permission required.' });
  }
  return next();
}

export function requireWorkspaceCapability(
  capability: WorkspaceCapability,
  workspaceIdParam = 'workspaceId'
) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!req.authUser) {
        return res.status(401).json({ error: 'Authentication required.' });
      }
      const workspaceId =
        req.params[workspaceIdParam] ||
        (typeof req.body?.workspaceId === 'string' ? req.body.workspaceId : '') ||
        (typeof req.query?.workspaceId === 'string' ? req.query.workspaceId : '');

      if (!workspaceId) {
        return res.status(400).json({ error: 'workspaceId is required.' });
      }

      const access = await resolveWorkspaceAccess(
        req.authUser.id,
        req.authUser.systemRole,
        workspaceId
      );
      if (!access) {
        return res.status(403).json({ error: 'You do not have access to this workspace.' });
      }
      if (!access.capabilities[capability]) {
        return res.status(403).json({
          error: `Permission denied: role "${access.role}" lacks "${capability}".`,
        });
      }
      req.workspacePerms = access;
      return next();
    } catch (err) {
      return next(err);
    }
  };
}
