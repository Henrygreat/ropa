import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { prisma } from './prisma.js';
import { attachSession } from './auth.js';
import { authAndTeamRouter } from './routes/authAndTeam.js';
import { workspacesAndContentRouter } from './routes/workspacesAndContent.js';
import { channelsAndOAuthRouter } from './routes/channelsAndOAuth.js';
import { studioRouter } from './routes/studio.js';
import { videoStudioRouter } from './routes/videoStudio.js';
import { getStorageRuntimeStatus } from './mediaStorage.js';
import { startEmbeddedWorkerLoop } from '../worker/index.js';
import { startEmbeddedVideoWorkerLoop } from '../worker/videoWorker.js';

function getDeployedCommitSha(): string | null {
  return (
    process.env.GIT_COMMIT_SHA?.trim() ||
    process.env.COOLIFY_COMMIT_SHA?.trim() ||
    process.env.SOURCE_COMMIT?.trim() ||
    null
  );
}

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);
  app.use(
    helmet({
      contentSecurityPolicy: false,
    })
  );
  app.use(express.json({ limit: '5mb' }));
  app.use(cookieParser());

  // 1. Health & Readiness endpoints ALWAYS registered BEFORE any SPA fallback
  app.get(['/healthz', '/api/healthz'], (_req, res) => {
    res.status(200).json({
      status: 'ok',
      service: 'rupa-web-api',
      appEnv: process.env.APP_ENV || 'production',
      commitSha: getDeployedCommitSha(),
      embeddedWorkerEnabled: process.env.ENABLE_EMBEDDED_WORKER === 'true',
      timestamp: new Date().toISOString(),
    });
  });

  app.get(['/readyz', '/api/readyz'], async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      const recentWorkers = await prisma.workerHeartbeat.findMany({
        orderBy: { lastPollAt: 'desc' },
        take: 3,
      });
      const latestWorker = recentWorkers[0] || null;
      const pollIntervalMs = Number(process.env.WORKER_POLL_INTERVAL_MS || 15000);
      const workerHealthy = latestWorker
        ? Date.now() - latestWorker.lastPollAt.getTime() < Math.max(60000, pollIntervalMs * 4) &&
          latestWorker.status === 'healthy'
        : false;

      return res.status(200).json({
        status: 'ready',
        database: 'connected',
        commitSha: getDeployedCommitSha(),
        embeddedWorkerEnabled: process.env.ENABLE_EMBEDDED_WORKER === 'true',
        storage: getStorageRuntimeStatus(),
        worker: latestWorker
          ? {
              workerId: latestWorker.workerId,
              healthy: workerHealthy,
              status: latestWorker.status,
              lastPollAt: latestWorker.lastPollAt,
              jobsProcessed: latestWorker.jobsProcessed,
              lastError: latestWorker.lastError,
            }
          : {
              healthy: false,
              status: 'no_heartbeat_recorded',
            },
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      return res.status(503).json({
        status: 'not_ready',
        database: 'unreachable',
        error: err instanceof Error ? err.message : 'Database readiness check failed',
      });
    }
  });

  // 2. Attach authenticated user session from HttpOnly cookie
  app.use('/api', attachSession);

  // 3. API Routers
  app.use('/api', authAndTeamRouter);
  app.use('/api', workspacesAndContentRouter);
  app.use('/api', channelsAndOAuthRouter);
  app.use('/api', studioRouter);
  app.use('/api', videoStudioRouter);

  // 4. Unknown /api/* MUST return JSON 404 — NEVER fall through to index.html
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  // 5. Serve compiled Vite frontend SPA when dist/ exists
  const distDir = path.resolve(process.cwd(), 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir, { index: false }));
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api') || req.path === '/healthz' || req.path === '/readyz') {
        return res.status(404).json({ error: 'Not found.' });
      }
      return res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  // 6. Central JSON error handler (never leaks stack traces or tokens)
  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      const msg = err instanceof Error ? err.message : 'Internal server error';
      console.error('[rupa-api-error]', msg);
      res.status(500).json({ error: 'Internal server error.' });
    }
  );

  return app;
}

const isDirectRun =
  process.argv[1] &&
  (process.argv[1].endsWith('server/index.ts') ||
    process.argv[1].endsWith('server\\index.ts') ||
    process.argv[1].endsWith('server/index.js') ||
    process.argv[1].endsWith('server\\index.js'));

if (isDirectRun) {
  const port = Number(process.env.PORT || 8080);
  const app = createApp();
  const stopEmbeddedWorker =
    process.env.ENABLE_EMBEDDED_WORKER === 'true'
      ? startEmbeddedWorkerLoop(prisma, 'web-embedded')
      : null;
  const stopEmbeddedVideoWorker =
    process.env.ENABLE_EMBEDDED_VIDEO_WORKER === 'true' ||
    process.env.ENABLE_EMBEDDED_WORKER === 'true'
      ? startEmbeddedVideoWorkerLoop(prisma)
      : null;

  const server = app.listen(port, '0.0.0.0', () => {
    console.log(
      JSON.stringify({
        ts: new Date().toISOString(),
        service: 'rupa-web-api',
        level: 'info',
        message: `Rupa web + API listening on port ${port}`,
        appEnv: process.env.APP_ENV || 'production',
        embeddedWorkerEnabled: process.env.ENABLE_EMBEDDED_WORKER === 'true',
      })
    );
  });

  const shutdown = (signal: string) => {
    console.log(JSON.stringify({ ts: new Date().toISOString(), service: 'rupa-web-api', message: `Shutdown on ${signal}` }));
    if (stopEmbeddedWorker) stopEmbeddedWorker();
    if (stopEmbeddedVideoWorker) stopEmbeddedVideoWorker();
    server.close(async () => {
      await prisma.$disconnect();
      process.exit(0);
    });
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}
