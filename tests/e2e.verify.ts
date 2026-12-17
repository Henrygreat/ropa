import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import EmbeddedPostgres from 'embedded-postgres';

const PG_PORT = 55439;
const TEST_DB_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'rupa-pg-test-'));
const TEST_UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'rupa-uploads-test-'));

process.env.NODE_ENV = 'test';
process.env.APP_ENV = 'production';
process.env.COOKIE_SECURE = 'false';
process.env.TOKEN_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
process.env.SESSION_SECRET = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';
process.env.UPLOAD_DIR = TEST_UPLOAD_DIR;
process.env.DATABASE_URL = `postgresql://postgres:postgres@127.0.0.1:${PG_PORT}/rupa_test?schema=public&connection_limit=4&pool_timeout=30`;

class CookieJar {
  cookies = new Map<string, string>();
  csrfToken = '';

  capture(res: Response) {
    const rawSetCookies =
      typeof res.headers.getSetCookie === 'function'
        ? res.headers.getSetCookie()
        : res.headers.get('set-cookie')
        ? [res.headers.get('set-cookie')!]
        : [];

    for (const raw of rawSetCookies) {
      const [pair] = raw.split(';');
      const eq = pair.indexOf('=');
      if (eq > 0) {
        const k = pair.slice(0, eq).trim();
        const v = pair.slice(eq + 1).trim();
        if (v === '') this.cookies.delete(k);
        else this.cookies.set(k, v);
        if (k === 'rupa_csrf') this.csrfToken = decodeURIComponent(v);
      }
    }
  }

  header(): string {
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }
}

async function reqJson(
  baseUrl: string,
  jar: CookieJar | null,
  method: string,
  urlPath: string,
  body?: unknown,
  opts?: { omitCsrf?: boolean; formData?: FormData }
) {
  const headers: Record<string, string> = {};
  if (jar) {
    const c = jar.header();
    if (c) headers.Cookie = c;
    if (method !== 'GET' && !opts?.omitCsrf && jar.csrfToken) {
      headers['X-CSRF-Token'] = jar.csrfToken;
    }
  }
  let payload: BodyInit | undefined;
  if (opts?.formData) {
    payload = opts.formData;
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }

  const res = await fetch(`${baseUrl}${urlPath}`, { method, headers, body: payload });
  if (jar) jar.capture(res);
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, contentType: res.headers.get('content-type') || '', json, text };
}

async function main() {
  console.log('1. Starting disposable PostgreSQL 16 instance...');
  const pg = new EmbeddedPostgres({
    databaseDir: TEST_DB_DIR,
    user: 'postgres',
    password: 'postgres',
    port: PG_PORT,
    persistent: true,
    initdbFlags: ['-E', 'UTF8', '--no-locale'],
  });

  await pg.initialise();
  await pg.start();
  await pg.createDatabase('rupa_test');

  let server: ReturnType<import('express').Express['listen']> | null = null;
  const results: Array<{ check: string; status: 'PASS' | 'FAIL'; evidence: string }> = [];
  const pass = (check: string, evidence: string) => {
    results.push({ check, status: 'PASS', evidence });
    console.log(`  [PASS] ${check} — ${evidence}`);
  };

  try {
    console.log('2. Running Prisma migrations (prisma migrate deploy)...');
    execSync('npx prisma migrate deploy', {
      stdio: 'inherit',
      env: process.env,
    });
    pass('Prisma migrations deploy on disposable PostgreSQL', 'Both init + production_auth_rbac_oauth_jobs migrations applied cleanly');

    const { createApp } = await import('../server/index.js');
    const { prisma } = await import('../server/prisma.js');
    const { encryptSecret } = await import('../server/crypto.js');
    const { setOAuthFetchForTests } = await import('../server/oauthProviders.js');
    const { runSinglePollCycle } = await import('../worker/index.js');

    const app = createApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server!.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const baseUrl = `http://127.0.0.1:${port}`;
    process.env.APP_URL = baseUrl;

    // T1: Health & Readiness JSON checks (never HTML!)
    const h = await reqJson(baseUrl, null, 'GET', '/healthz');
    assert.equal(h.status, 200);
    assert.match(h.contentType, /application\/json/);
    assert.equal(h.json.status, 'ok');

    const r = await reqJson(baseUrl, null, 'GET', '/api/readyz');
    assert.equal(r.status, 200);
    assert.equal(r.json.database, 'connected');

    const missingApi = await reqJson(baseUrl, null, 'GET', '/api/does-not-exist');
    assert.equal(missingApi.status, 404);
    assert.match(missingApi.contentType, /application\/json/);

    // Public legal routes /terms and /privacy must return 200 HTML without authentication
    const termsRes = await fetch(`${baseUrl}/terms`, { redirect: 'manual' });
    assert.equal(termsRes.status, 200);
    assert.match(termsRes.headers.get('content-type') || '', /text\/html/);

    const privacyRes = await fetch(`${baseUrl}/privacy`, { redirect: 'manual' });
    assert.equal(privacyRes.status, 200);
    assert.match(privacyRes.headers.get('content-type') || '', /text\/html/);

    pass(
      '/healthz, /api/readyz, unknown /api/* JSON & signed-out /terms + /privacy HTML',
      `healthz=${h.status}, readyz.db=${r.json.database}, unknownApi=${missingApi.status}, terms=${termsRes.status}, privacy=${privacyRes.status}`
    );

    // T2: Bootstrap ENCIF Admin & Auth + CSRF protection
    const adminHash = await bcrypt.hash('EncifAdminTest#2026', 10);
    const adminUser = await prisma.user.create({
      data: {
        email: 'admin@encif.test',
        name: 'Claire Mercer (ENCIF)',
        passwordHash: adminHash,
        systemRole: 'ENCIF_ADMIN',
      },
    });

    const unauth = await reqJson(baseUrl, null, 'GET', '/api/workspaces');
    assert.equal(unauth.status, 401);

    const adminJar = new CookieJar();
    const loginRes = await reqJson(baseUrl, adminJar, 'POST', '/api/auth/login', {
      email: 'admin@encif.test',
      password: 'EncifAdminTest#2026',
    });
    assert.equal(loginRes.status, 200);
    assert.ok(adminJar.cookies.has('rupa_session'));
    assert.ok(adminJar.csrfToken.length > 10);

    // CSRF rejection check
    const noCsrf = await reqJson(
      baseUrl,
      adminJar,
      'POST',
      '/api/workspaces',
      { name: 'Should Fail', industry: 'Test', tier: 'TIER_400' },
      { omitCsrf: true }
    );
    assert.equal(noCsrf.status, 403);
    pass('Invite-only login, HttpOnly session cookie & CSRF enforcement', `unauth=401, login=200, missingCsrf=403`);

    // T3: Create two workspaces, invite Reviewer to WS1 only, verify strict cross-workspace RBAC & revoke
    const ws1Res = await reqJson(baseUrl, adminJar, 'POST', '/api/workspaces', {
      name: 'Aurelia Test Studio',
      industry: 'Skincare',
      tier: 'TIER_550',
    });
    assert.equal(ws1Res.status, 201);
    const ws1Id = ws1Res.json.workspace.id;

    const ws2Res = await reqJson(baseUrl, adminJar, 'POST', '/api/workspaces', {
      name: 'Kestrel Private Client',
      industry: 'Architecture',
      tier: 'TIER_400',
    });
    assert.equal(ws2Res.status, 201);
    const ws2Id = ws2Res.json.workspace.id;

    // Test invite revocation
    const revInviteRes = await reqJson(baseUrl, adminJar, 'POST', `/api/workspaces/${ws1Id}/invitations`, {
      email: 'revoked@client.test',
      role: 'CLIENT_REVIEWER',
    });
    assert.equal(revInviteRes.status, 201);
    const revokeAction = await reqJson(
      baseUrl,
      adminJar,
      'POST',
      `/api/workspaces/${ws1Id}/invitations/${revInviteRes.json.invitation.id}/revoke`
    );
    assert.equal(revokeAction.status, 200);
    const revCheck = await reqJson(baseUrl, null, 'GET', `/api/invitations/${revInviteRes.json.inviteToken}`);
    assert.equal(revCheck.status, 410);

    // Real reviewer invitation to WS1 ONLY
    const invRes = await reqJson(baseUrl, adminJar, 'POST', `/api/workspaces/${ws1Id}/invitations`, {
      email: 'reviewer@aurelia.test',
      role: 'CLIENT_REVIEWER',
    });
    assert.equal(invRes.status, 201);

    const reviewerJar = new CookieJar();
    const acceptRes = await reqJson(
      baseUrl,
      reviewerJar,
      'POST',
      `/api/invitations/${invRes.json.inviteToken}/accept`,
      { name: 'Maya Reviewer', password: 'ClientReviewer#2026' }
    );
    assert.equal(acceptRes.status, 201);

    // One-time token cannot be reused
    const reuseRes = await reqJson(
      baseUrl,
      null,
      'POST',
      `/api/invitations/${invRes.json.inviteToken}/accept`,
      { name: 'Second Use', password: 'ClientReviewer#2026' }
    );
    assert.equal(reuseRes.status, 410);

    // Reviewer /me sees ONLY WS1
    const revMe = await reqJson(baseUrl, reviewerJar, 'GET', '/api/auth/me');
    assert.equal(revMe.status, 200);
    assert.equal(revMe.json.workspaces.length, 1);
    assert.equal(revMe.json.workspaces[0].id, ws1Id);

    // Reviewer CAN read WS1, DENIED on WS2 (403)
    const revWs1 = await reqJson(baseUrl, reviewerJar, 'GET', `/api/workspaces/${ws1Id}/snapshot`);
    assert.equal(revWs1.status, 200);
    const revWs2 = await reqJson(baseUrl, reviewerJar, 'GET', `/api/workspaces/${ws2Id}/snapshot`);
    assert.equal(revWs2.status, 403);

    // Reviewer CAN upload material to WS1, DENIED on WS2
    const fd1 = new FormData();
    fd1.append('file', new Blob(['fake png bytes'], { type: 'image/png' }), 'brand-sample.png');
    fd1.append('title', 'Client Brand Photo');
    const revUpload = await reqJson(baseUrl, reviewerJar, 'POST', `/api/workspaces/${ws1Id}/assets`, undefined, {
      formData: fd1,
    });
    assert.equal(revUpload.status, 201);

    // Admin uploads confidential file to WS2 -> Reviewer MUST be 403 on file download!
    const fd2 = new FormData();
    fd2.append('file', new Blob(['confidential ws2 bytes'], { type: 'image/png' }), 'secret-ws2.png');
    const ws2Upload = await reqJson(baseUrl, adminJar, 'POST', `/api/workspaces/${ws2Id}/assets`, undefined, {
      formData: fd2,
    });
    assert.equal(ws2Upload.status, 201);
    const crossMediaRes = await fetch(`${baseUrl}/api/media/${ws2Upload.json.asset.id}/file`, {
      headers: { Cookie: reviewerJar.header() },
    });
    assert.equal(crossMediaRes.status, 403);

    // Add manual destination in WS1 (Admin allowed; Reviewer denied 403)
    const revManualDeny = await reqJson(baseUrl, reviewerJar, 'POST', `/api/workspaces/${ws1Id}/accounts/manual`, {
      platformId: 'PINTEREST',
      displayName: 'Should Fail',
    });
    assert.equal(revManualDeny.status, 403);

    const pinManualRes = await reqJson(baseUrl, adminJar, 'POST', `/api/workspaces/${ws1Id}/accounts/manual`, {
      platformId: 'PINTEREST',
      displayName: 'Aurelia Pinterest Board',
      handle: '@aureliapins',
    });
    assert.equal(pinManualRes.status, 201);
    assert.equal(pinManualRes.json.account.connectionState, 'MANUAL_ONLY');

    // Admin creates a campaign + persisted draft in WS1
    const campRes = await reqJson(baseUrl, adminJar, 'POST', `/api/workspaces/${ws1Id}/campaigns`, {
      title: 'Winter Botanicals Launch',
      coreIdea: 'Cold-pressed Devon sea buckthorn serum',
      variants: [
        {
          accountId: pinManualRes.json.account.id,
          platformId: 'PINTEREST',
          formatId: 'pin_standard',
          headline: 'Winter Skin Ritual Pin',
          caption: 'Initial v1 caption for Pinterest manual handoff.',
          hashtags: ['#Skincare'],
          assetIds: [revUpload.json.asset.id],
          scheduledFor: new Date(Date.now() + 3600 * 1000).toISOString(),
          submitForApproval: true,
        },
      ],
    });
    assert.equal(campRes.status, 201);
    const pinVariantId = campRes.json.variants[0].id;

    // Reviewer CAN comment & request changes on WS1 draft
    const revComment = await reqJson(
      baseUrl,
      reviewerJar,
      'POST',
      `/api/workspaces/${ws1Id}/variants/${pinVariantId}/comments`,
      { body: 'Please mention refillable glass bottle.', requestChanges: true }
    );
    assert.equal(revComment.status, 201);

    // Reviewer CANNOT approve, queue, or access Team settings (all 403!)
    const revApprove = await reqJson(
      baseUrl,
      reviewerJar,
      'POST',
      `/api/workspaces/${ws1Id}/variants/${pinVariantId}/approve`
    );
    assert.equal(revApprove.status, 403);

    const revQueue = await reqJson(
      baseUrl,
      reviewerJar,
      'POST',
      `/api/workspaces/${ws1Id}/variants/${pinVariantId}/queue`
    );
    assert.equal(revQueue.status, 403);

    const revTeam = await reqJson(baseUrl, reviewerJar, 'GET', `/api/workspaces/${ws1Id}/team`);
    assert.equal(revTeam.status, 403);
    pass(
      'Cross-workspace isolation & Client Reviewer RBAC',
      'ws1=200, ws2=403, ws2Media=403, comment/requestChanges=201, approve/queue/manual/team=403, inviteOneTime+revoke=410'
    );

    // Verify Account Manager explicit permission gating
    const amInv = await reqJson(baseUrl, adminJar, 'POST', `/api/workspaces/${ws1Id}/invitations`, {
      email: 'am@encif.test',
      role: 'ACCOUNT_MANAGER',
      canFinalApprove: false,
      canPublish: false,
    });
    const amJar = new CookieJar();
    await reqJson(baseUrl, amJar, 'POST', `/api/invitations/${amInv.json.inviteToken}/accept`, {
      name: 'Account Manager',
      password: 'AccountMgr#2026',
    });
    const amApproveDenied = await reqJson(
      baseUrl,
      amJar,
      'POST',
      `/api/workspaces/${ws1Id}/variants/${pinVariantId}/approve`
    );
    assert.equal(amApproveDenied.status, 403);

    // Admin explicitly grants canFinalApprove to Account Manager
    const teamList = await reqJson(baseUrl, adminJar, 'GET', `/api/workspaces/${ws1Id}/team`);
    const amMember = teamList.json.members.find((m: any) => m.email === 'am@encif.test');
    const grantRes = await reqJson(
      baseUrl,
      adminJar,
      'PATCH',
      `/api/workspaces/${ws1Id}/members/${amMember.id}`,
      { role: 'ACCOUNT_MANAGER', canFinalApprove: true, canPublish: false }
    );
    assert.equal(grantRes.status, 200);
    const amApproveAllowed = await reqJson(
      baseUrl,
      amJar,
      'POST',
      `/api/workspaces/${ws1Id}/variants/${pinVariantId}/approve`
    );
    assert.equal(amApproveAllowed.status, 200);
    pass('Account Manager explicit final-approval delegation', 'Before grant=403; after ENCIF admin grant=200');

    // Manual handoff live URL logging
    const handoffRes = await reqJson(
      baseUrl,
      adminJar,
      'POST',
      `/api/workspaces/${ws1Id}/variants/${pinVariantId}/manual-handoff`,
      { livePostUrl: 'https://www.pinterest.com/pin/1234567890/' }
    );
    assert.equal(handoffRes.status, 200);
    assert.equal(handoffRes.json.variant.status, 'PUBLISHED_MANUAL');
    pass('Manual handoff live URL persistence', 'Approved Pinterest draft marked PUBLISHED_MANUAL with live URL');

    // T4: Content Versioning, Approval Revocation, Job Cancellation & Durable Worker Recheck
    // Insert a verified test ConnectedAccount in DB (with encrypted token, autoPublishEnabled=false by default)
    const connectedTestAcc = await prisma.connectedAccount.create({
      data: {
        workspaceId: ws1Id,
        platformId: 'LINKEDIN',
        displayName: 'LinkedIn Test Sandbox',
        handle: 'urn:li:person:test123',
        accountType: 'LinkedIn Member Profile',
        connected: true,
        verifiedLiveApi: true,
        connectionState: 'CONNECTED',
        publishingMode: 'AUTO_PUBLISH',
        externalAccountId: 'urn:li:person:test123',
        autoPublishEnabled: false,
        isTestAccount: true,
        grantedScopes: ['openid', 'profile', 'w_member_social'],
        encryptedAccessToken: encryptSecret('test-access-token-never-logged'),
        tokenExpiresAt: new Date(Date.now() + 86400 * 1000),
      },
    });

    const liCampRes = await reqJson(baseUrl, adminJar, 'POST', `/api/workspaces/${ws1Id}/campaigns`, {
      title: 'LinkedIn Approval Version Test',
      coreIdea: 'Testing approval revocation and worker recheck',
      variants: [
        {
          accountId: connectedTestAcc.id,
          platformId: 'LINKEDIN',
          formatId: 'li_article_post',
          headline: 'Original v1 Headline',
          caption: 'Original v1 approved copy.',
          hashtags: ['#ENCIF'],
          scheduledFor: new Date(Date.now() - 60_000).toISOString(),
        },
      ],
    });
    const liVariantId = liCampRes.json.variants[0].id;

    // Approve v1
    const approveV1 = await reqJson(
      baseUrl,
      adminJar,
      'POST',
      `/api/workspaces/${ws1Id}/variants/${liVariantId}/approve`
    );
    assert.equal(approveV1.status, 200);
    assert.equal(approveV1.json.variant.approvedVersion, 1);

    // Queue MUST be blocked while autoPublishEnabled is OFF by default!
    const queueBlocked = await reqJson(
      baseUrl,
      adminJar,
      'POST',
      `/api/workspaces/${ws1Id}/variants/${liVariantId}/queue`
    );
    assert.equal(queueBlocked.status, 409);

    // ENCIF Admin enables auto-publish on this verified test account
    const enableAuto = await reqJson(
      baseUrl,
      adminJar,
      'PATCH',
      `/api/workspaces/${ws1Id}/accounts/${connectedTestAcc.id}/auto-publish`,
      { autoPublishEnabled: true, isTestAccount: true }
    );
    assert.equal(enableAuto.status, 200);

    // Queue succeeds now
    const queueV1 = await reqJson(
      baseUrl,
      adminJar,
      'POST',
      `/api/workspaces/${ws1Id}/variants/${liVariantId}/queue`,
      { scheduledFor: new Date(Date.now() - 10_000).toISOString() }
    );
    assert.equal(queueV1.status, 201);
    const v1JobId = queueV1.json.job.id;

    // Edit copy -> MUST bump to v2, revoke approval, and cancel queued job!
    const editRes = await reqJson(
      baseUrl,
      adminJar,
      'PATCH',
      `/api/workspaces/${ws1Id}/variants/${liVariantId}`,
      { caption: 'Edited v2 copy after approval!' }
    );
    assert.equal(editRes.status, 200);
    assert.equal(editRes.json.approvalRevoked, true);
    assert.equal(editRes.json.cancelledJobsCount, 1);
    assert.equal(editRes.json.variant.contentVersion, 2);
    assert.equal(editRes.json.variant.encifApproved, false);
    assert.equal(editRes.json.variant.approvedVersion, null);

    const cancelledJob = await prisma.publishJob.findUnique({ where: { id: v1JobId } });
    assert.equal(cancelledJob?.status, 'CANCELLED');
    pass(
      'Edit revokes approval & cancels queued PublishJob',
      'v1->v2 revoked encifApproved, cleared approvedVersion, auto-cancelled PublishJob'
    );

    // Verify worker pre-dispatch safety net against stale/unapproved job
    const staleJob = await prisma.publishJob.create({
      data: {
        variantId: liVariantId,
        workspaceId: ws1Id,
        accountId: connectedTestAcc.id,
        platformId: 'LINKEDIN',
        expectedContentVersion: 1,
        idempotencyKey: `stale-test-${Date.now()}`,
        status: 'QUEUED',
        scheduledFor: new Date(Date.now() - 5000),
        nextAttemptAt: new Date(Date.now() - 5000),
      },
    });
    let dispatchCalls = 0;
    await runSinglePollCycle(prisma, 'test-worker-1', async () => {
      dispatchCalls += 1;
      return { kind: 'succeeded', externalPostId: 'should-not-run' };
    });
    assert.equal(dispatchCalls, 0);
    const staleAfter = await prisma.publishJob.findUnique({ where: { id: staleJob.id } });
    assert.equal(staleAfter?.status, 'CANCELLED');
    assert.equal(staleAfter?.lastErrorCode, 'APPROVAL_VERSION_MISMATCH');

    // Approve v2, queue, test transient failure -> RETRY_SCHEDULED, then uncertain -> NEEDS_RECONCILIATION
    await reqJson(baseUrl, adminJar, 'POST', `/api/workspaces/${ws1Id}/variants/${liVariantId}/approve`);
    const qV2 = await reqJson(baseUrl, adminJar, 'POST', `/api/workspaces/${ws1Id}/variants/${liVariantId}/queue`, {
      scheduledFor: new Date(Date.now() - 5000).toISOString(),
    });
    assert.equal(qV2.status, 201);

    await runSinglePollCycle(prisma, 'test-worker-1', async () => ({
      kind: 'transient_failure',
      errorCode: 'HTTP_429',
      errorMessage: 'Rate limited',
    }));
    const afterTransient = await prisma.publishJob.findUnique({ where: { id: qV2.json.job.id } });
    assert.equal(afterTransient?.status, 'RETRY_SCHEDULED');
    assert.ok(afterTransient!.nextAttemptAt.getTime() > Date.now());

    // Force nextAttemptAt to now and simulate uncertain network outcome -> NEEDS_RECONCILIATION
    await prisma.publishJob.update({
      where: { id: qV2.json.job.id },
      data: { nextAttemptAt: new Date(Date.now() - 1000) },
    });
    await runSinglePollCycle(prisma, 'test-worker-1', async () => ({
      kind: 'uncertain_outcome',
      errorCode: 'UNCERTAIN_NETWORK_OUTCOME',
      errorMessage: 'Socket closed mid-response',
    }));
    const afterUncertain = await prisma.publishJob.findUnique({ where: { id: qV2.json.job.id } });
    assert.equal(afterUncertain?.status, 'NEEDS_RECONCILIATION');
    assert.equal(afterUncertain?.uncertainOutcome, true);

    // Readiness reflects healthy worker heartbeat
    const readyAfterWorker = await reqJson(baseUrl, null, 'GET', '/api/readyz');
    assert.equal(readyAfterWorker.json.worker.healthy, true);
    pass(
      'Durable worker claim, version recheck, backoff retry & uncertain reconciliation',
      'staleJob=CANCELLED (0 dispatches), transient=RETRY_SCHEDULED, uncertain=NEEDS_RECONCILIATION, readyz.worker.healthy=true'
    );

    // T5: 11-channel honest states & OAuth credential/PKCE verification
    const chStatus = await reqJson(baseUrl, adminJar, 'GET', `/api/workspaces/${ws1Id}/channels/status`);
    assert.equal(chStatus.status, 200);
    assert.equal(chStatus.json.channels.length, 11);

    const liOauthMissing = await reqJson(
      baseUrl,
      adminJar,
      'POST',
      `/api/workspaces/${ws1Id}/oauth/linkedin/start`
    );
    assert.equal(liOauthMissing.status, 412);
    assert.deepEqual(liOauthMissing.json.missingEnvVars, ['LINKEDIN_CLIENT_ID', 'LINKEDIN_CLIENT_SECRET']);

    // Verify TikTok OAuth PKCE S256 URL + DB OAuthState binding when env vars are supplied
    process.env.TIKTOK_CLIENT_KEY = 'test-client-key-only';
    process.env.TIKTOK_CLIENT_SECRET = 'test-client-secret-only';
    const ttStart = await reqJson(baseUrl, adminJar, 'POST', `/api/workspaces/${ws1Id}/oauth/tiktok/start`);
    assert.equal(ttStart.status, 200);
    assert.match(ttStart.json.authorizeUrl, /^https:\/\/www\.tiktok\.com\/v2\/auth\/authorize\//);
    assert.match(ttStart.json.authorizeUrl, /code_challenge_method=S256/);
    const oauthStateRows = await prisma.oAuthState.findMany({ where: { userId: adminUser.id } });
    assert.equal(oauthStateRows.length, 1);
    assert.ok(oauthStateRows[0].codeVerifier?.startsWith('v1:')); // AES-256-GCM encrypted
    delete process.env.TIKTOK_CLIENT_KEY;
    delete process.env.TIKTOK_CLIENT_SECRET;

    // Verify snapshot NEVER exposes encrypted tokens
    const finalSnap = await reqJson(baseUrl, adminJar, 'GET', `/api/workspaces/${ws1Id}/snapshot`);
    const snapText = JSON.stringify(finalSnap.json);
    assert.ok(!snapText.includes('encryptedAccessToken'));
    assert.ok(!snapText.includes('test-access-token'));
    assert.equal(finalSnap.json.reportingStatus.liveMetricsSyncedCount, 0);
    assert.equal(finalSnap.json.interactions.length, 0);

    pass(
      '11-channel honest states, OAuth PKCE/state binding & zero secret/fake-data leakage',
      '11 channels verified, missing creds=412, TikTok PKCE S256+encrypted verifier persisted, zero tokens or fake metrics in snapshot'
    );

    // T6: OAuth Multi-Destination Picker & Single-Identity Confirmation (Facebook 2 Pages, Instagram 2 Accounts, TikTok 1 Identity, LinkedIn Member+Org)
    const mockJson = (payload: unknown, status = 200) =>
      new Response(JSON.stringify(payload), {
        status,
        headers: { 'Content-Type': 'application/json' },
      });

    // Helper to follow callback without auto-following redirect
    const callCallback = async (jar: CookieJar, urlPath: string) => {
      const res = await fetch(`${baseUrl}${urlPath}`, {
        method: 'GET',
        headers: { Cookie: jar.header() },
        redirect: 'manual',
      });
      return { status: res.status, location: res.headers.get('location') || '' };
    };

    // 6A. Facebook with TWO eligible Pages -> MUST NOT auto-select; saves ONLY chosen Page #2
    process.env.META_APP_ID = 'test-meta-app-id';
    process.env.META_APP_SECRET = 'test-meta-app-secret';
    setOAuthFetchForTests(async (input) => {
      const u = String(input);
      if (u.includes('/oauth/access_token')) {
        return mockJson({ access_token: 'meta-user-token-secret', expires_in: 5184000 });
      }
      if (u.includes('/me/permissions')) {
        return mockJson({
          data: [
            { permission: 'pages_show_list', status: 'granted' },
            { permission: 'pages_read_engagement', status: 'granted' },
            { permission: 'pages_manage_posts', status: 'granted' },
            { permission: 'instagram_basic', status: 'granted' },
            { permission: 'instagram_content_publish', status: 'granted' },
          ],
        });
      }
      if (u.includes('/me/accounts')) {
        return mockJson({
          data: [
            {
              id: 'fb_page_aurelia',
              name: 'Aurelia Botanicals UK',
              username: 'aureliabotanicalsuk',
              access_token: 'page-token-secret-1',
              instagram_business_account: {
                id: 'ig_prof_1',
                name: 'Aurelia Botanicals',
                username: 'aurelia.botanicals',
              },
            },
            {
              id: 'fb_page_kestrel',
              name: 'Aurelia Shoreditch Atelier',
              username: 'aureliashoreditch',
              access_token: 'page-token-secret-2',
              instagram_business_account: {
                id: 'ig_prof_2',
                name: 'Aurelia Apothecary Studio',
                username: 'aurelia.apothecary',
              },
            },
          ],
        });
      }
      throw new Error(`Unexpected Meta URL in test: ${u}`);
    });

    const fbStart = await reqJson(baseUrl, adminJar, 'POST', `/api/workspaces/${ws1Id}/oauth/facebook/start`);
    assert.equal(fbStart.status, 200);
    const fbState = new URL(fbStart.json.authorizeUrl).searchParams.get('state')!;
    const fbCb = await callCallback(adminJar, `/api/oauth/facebook/callback?code=fb-code-1&state=${encodeURIComponent(fbState)}`);
    assert.equal(fbCb.status, 302);
    const fbSelToken = new URL(fbCb.location, baseUrl).searchParams.get('oauthSelection')!;
    assert.ok(fbSelToken.length > 10);

    // ZERO Facebook accounts saved before explicit confirmation!
    const fbCountBefore = await prisma.connectedAccount.count({ where: { workspaceId: ws1Id, platformId: 'FACEBOOK' } });
    assert.equal(fbCountBefore, 0);

    // Pending selection returns both Pages & zero tokens; another user is 403
    const fbPending = await reqJson(baseUrl, adminJar, 'GET', `/api/oauth/pending/${fbSelToken}`);
    assert.equal(fbPending.status, 200);
    assert.equal(fbPending.json.mode, 'select_multiple');
    assert.equal(fbPending.json.candidates.length, 2);
    assert.ok(!JSON.stringify(fbPending.json).includes('page-token-secret'));

    const fbOtherUser = await reqJson(baseUrl, reviewerJar, 'GET', `/api/oauth/pending/${fbSelToken}`);
    assert.equal(fbOtherUser.status, 403);

    const fbTampered = await reqJson(baseUrl, adminJar, 'POST', `/api/oauth/pending/${fbSelToken}/confirm`, {
      externalAccountId: 'fb_page_not_in_list',
    });
    assert.equal(fbTampered.status, 400);

    // Explicitly confirm ONLY Page #2
    const fbConfirm = await reqJson(baseUrl, adminJar, 'POST', `/api/oauth/pending/${fbSelToken}/confirm`, {
      externalAccountId: 'fb_page_kestrel',
    });
    assert.equal(fbConfirm.status, 201);
    assert.equal(fbConfirm.json.account.externalAccountId, 'fb_page_kestrel');
    assert.equal(fbConfirm.json.account.autoPublishEnabled, false);

    const fbSavedRows = await prisma.connectedAccount.findMany({ where: { workspaceId: ws1Id, platformId: 'FACEBOOK' } });
    assert.equal(fbSavedRows.length, 1);
    assert.equal(fbSavedRows[0].externalAccountId, 'fb_page_kestrel');

    // Replay of consumed selection token returns 410
    const fbReplay = await reqJson(baseUrl, adminJar, 'POST', `/api/oauth/pending/${fbSelToken}/confirm`, {
      externalAccountId: 'fb_page_aurelia',
    });
    assert.equal(fbReplay.status, 410);
    pass(
      'Facebook 2-Page OAuth picker & explicit confirmation',
      '0 saved before confirm, 2 Pages returned (no tokens exposed), otherUser=403, tamperedId=400, ONLY Page #2 saved, replay=410'
    );

    // 6B. Instagram with TWO eligible Professional accounts -> MUST NOT auto-select; saves ONLY chosen IG #2
    const igStart = await reqJson(baseUrl, adminJar, 'POST', `/api/workspaces/${ws1Id}/oauth/instagram/start`);
    assert.equal(igStart.status, 200);
    const igState = new URL(igStart.json.authorizeUrl).searchParams.get('state')!;
    const igCb = await callCallback(adminJar, `/api/oauth/instagram/callback?code=ig-code-1&state=${encodeURIComponent(igState)}`);
    assert.equal(igCb.status, 302);
    const igSelToken = new URL(igCb.location, baseUrl).searchParams.get('oauthSelection')!;

    assert.equal(
      await prisma.connectedAccount.count({ where: { workspaceId: ws1Id, platformId: 'INSTAGRAM' } }),
      0
    );

    const igPending = await reqJson(baseUrl, adminJar, 'GET', `/api/oauth/pending/${igSelToken}`);
    assert.equal(igPending.status, 200);
    assert.equal(igPending.json.mode, 'select_multiple');
    assert.equal(igPending.json.candidates.length, 2);
    assert.equal(igPending.json.candidates[0].handle, '@aurelia.botanicals');
    assert.equal(igPending.json.candidates[1].handle, '@aurelia.apothecary');
    assert.match(igPending.json.candidates[1].linkedContext, /Aurelia Shoreditch Atelier/);

    const igConfirm = await reqJson(baseUrl, adminJar, 'POST', `/api/oauth/pending/${igSelToken}/confirm`, {
      externalAccountId: 'ig_prof_2',
    });
    assert.equal(igConfirm.status, 201);
    const igSavedRows = await prisma.connectedAccount.findMany({ where: { workspaceId: ws1Id, platformId: 'INSTAGRAM' } });
    assert.equal(igSavedRows.length, 1);
    assert.equal(igSavedRows[0].externalAccountId, 'ig_prof_2');
    assert.equal(igSavedRows[0].handle, '@aurelia.apothecary');
    pass(
      'Instagram 2-Professional-Account OAuth picker & explicit confirmation',
      '0 saved before confirm, 2 IG accounts with linked Page context returned, ONLY @aurelia.apothecary saved'
    );
    delete process.env.META_APP_ID;
    delete process.env.META_APP_SECRET;

    // 6C. TikTok single-identity confirmation (displays name + @handle before saving)
    process.env.TIKTOK_CLIENT_KEY = 'test-tt-key';
    process.env.TIKTOK_CLIENT_SECRET = 'test-tt-secret';
    setOAuthFetchForTests(async (input) => {
      const u = String(input);
      if (u.includes('/v2/oauth/token/')) {
        return mockJson({
          access_token: 'tt-access-secret',
          refresh_token: 'tt-refresh-secret',
          expires_in: 86400,
          scope: 'user.info.basic,video.publish',
        });
      }
      if (u.includes('/v2/user/info/')) {
        return mockJson({
          data: {
            user: {
              open_id: 'tt_open_123',
              display_name: 'Aurelia Studio',
              username: 'aurelia.studio',
            },
          },
        });
      }
      throw new Error(`Unexpected TikTok URL: ${u}`);
    });

    const ttStart2 = await reqJson(baseUrl, adminJar, 'POST', `/api/workspaces/${ws1Id}/oauth/tiktok/start`);
    const ttState2 = new URL(ttStart2.json.authorizeUrl).searchParams.get('state')!;
    const ttCb = await callCallback(adminJar, `/api/oauth/tiktok/callback?code=tt-code-1&state=${encodeURIComponent(ttState2)}`);
    assert.equal(ttCb.status, 302);
    const ttSelToken = new URL(ttCb.location, baseUrl).searchParams.get('oauthSelection')!;
    assert.equal(await prisma.connectedAccount.count({ where: { workspaceId: ws1Id, platformId: 'TIKTOK' } }), 0);

    const ttPending = await reqJson(baseUrl, adminJar, 'GET', `/api/oauth/pending/${ttSelToken}`);
    assert.equal(ttPending.status, 200);
    assert.equal(ttPending.json.mode, 'confirm_single');
    assert.equal(ttPending.json.candidates[0].displayName, 'Aurelia Studio');
    assert.equal(ttPending.json.candidates[0].handle, '@aurelia.studio');

    const ttConfirm = await reqJson(baseUrl, adminJar, 'POST', `/api/oauth/pending/${ttSelToken}/confirm`, {
      externalAccountId: 'tt_open_123',
    });
    assert.equal(ttConfirm.status, 201);
    assert.equal(ttConfirm.json.account.handle, '@aurelia.studio');
    delete process.env.TIKTOK_CLIENT_KEY;
    delete process.env.TIKTOK_CLIENT_SECRET;

    // 6D. LinkedIn multi-destination (Member Profile + Administered Company Page)
    process.env.LINKEDIN_CLIENT_ID = 'test-li-id';
    process.env.LINKEDIN_CLIENT_SECRET = 'test-li-secret';
    process.env.LINKEDIN_INCLUDE_ORG_SCOPE = 'true';
    setOAuthFetchForTests(async (input) => {
      const u = String(input);
      if (u.includes('/oauth/v2/accessToken')) {
        return mockJson({
          access_token: 'li-access-secret',
          expires_in: 5184000,
          scope: 'openid profile email w_member_social w_organization_social r_organization_social',
        });
      }
      if (u.includes('/v2/userinfo')) {
        return mockJson({ sub: 'member_99', name: 'Claire Mercer', email: 'claire@encif.co.uk' });
      }
      if (u.includes('/rest/organizationAcls')) {
        return mockJson({
          elements: [{ organization: 'urn:li:organization:998877' }],
        });
      }
      if (u.includes('/rest/organizations/998877')) {
        return mockJson({ localizedName: 'ENCIF Studio Ltd', vanityName: 'encif-studio' });
      }
      throw new Error(`Unexpected LinkedIn URL: ${u}`);
    });

    const liCountBefore = await prisma.connectedAccount.count({ where: { workspaceId: ws1Id, platformId: 'LINKEDIN' } });
    const liStart = await reqJson(baseUrl, adminJar, 'POST', `/api/workspaces/${ws1Id}/oauth/linkedin/start`);
    const liState = new URL(liStart.json.authorizeUrl).searchParams.get('state')!;
    const liCb = await callCallback(adminJar, `/api/oauth/linkedin/callback?code=li-code-1&state=${encodeURIComponent(liState)}`);
    assert.equal(liCb.status, 302);
    const liSelToken = new URL(liCb.location, baseUrl).searchParams.get('oauthSelection')!;
    assert.equal(
      await prisma.connectedAccount.count({ where: { workspaceId: ws1Id, platformId: 'LINKEDIN' } }),
      liCountBefore
    );

    const liPending = await reqJson(baseUrl, adminJar, 'GET', `/api/oauth/pending/${liSelToken}`);
    assert.equal(liPending.status, 200);
    assert.equal(liPending.json.mode, 'select_multiple');
    assert.equal(liPending.json.candidates.length, 2);

    const liConfirm = await reqJson(baseUrl, adminJar, 'POST', `/api/oauth/pending/${liSelToken}/confirm`, {
      externalAccountId: 'urn:li:organization:998877',
    });
    assert.equal(liConfirm.status, 201);
    assert.equal(liConfirm.json.account.displayName, 'ENCIF Studio Ltd');
    assert.equal(liConfirm.json.account.externalAccountId, 'urn:li:organization:998877');

    setOAuthFetchForTests(null);
    delete process.env.LINKEDIN_CLIENT_ID;
    delete process.env.LINKEDIN_CLIENT_SECRET;
    delete process.env.LINKEDIN_INCLUDE_ORG_SCOPE;
    pass(
      'TikTok single-identity confirm & LinkedIn Member+Company Page picker',
      'TikTok confirm_single showed name+@handle before save; LinkedIn select_multiple returned Member + Org and saved ONLY ENCIF Studio Ltd'
    );

    // T7: Instagram draft with ZERO assets -> Needs Production blocker visible -> attach flyer clears blocker -> approve -> edit revokes approval -> archive
    const igAccount = igSavedRows[0];
    const countBeforeIgDraft = await prisma.channelVariant.count({ where: { workspaceId: ws1Id } });

    const igZeroCamp = await reqJson(baseUrl, adminJar, 'POST', `/api/workspaces/${ws1Id}/campaigns`, {
      title: 'Instagram Flyer Campaign',
      coreIdea: 'Testing zero-asset Instagram validation blocker and in-place fix',
      variants: [
        {
          accountId: igAccount.id,
          platformId: 'INSTAGRAM',
          formatId: 'ig_carousel',
          headline: 'Spring Open Day',
          caption: 'Join us this Saturday for our atelier open day!',
          hashtags: ['#AtelierOpenDay'],
          assetIds: [], // ZERO ASSETS intentionally!
          scheduledFor: new Date(Date.now() + 7200 * 1000).toISOString(),
          submitForApproval: true,
        },
      ],
    });
    assert.equal(igZeroCamp.status, 201);
    const igDraft = igZeroCamp.json.variants[0];
    assert.equal(igDraft.status, 'NEEDS_PRODUCTION');
    assert.ok(Array.isArray(igDraft.productionFlags));
    const igMediaBlocker = igDraft.productionFlags.find((f: any) => f.code === 'needs_media');
    assert.ok(igMediaBlocker, 'Expected needs_media blocker on zero-asset Instagram draft');
    assert.equal(igMediaBlocker.fixLabel, 'Attach an image');
    assert.equal(igMediaBlocker.fixTarget, 'media');

    // Approval MUST be rejected (409) while blocker is present
    const blockedApprove = await reqJson(
      baseUrl,
      adminJar,
      'POST',
      `/api/workspaces/${ws1Id}/variants/${igDraft.id}/approve`
    );
    assert.equal(blockedApprove.status, 409);
    assert.match(blockedApprove.json.error, /Attach an image/);

    // Upload a flyer image & attach it IN PLACE to the SAME draft (editing caption, format, media & schedule — zero duplicates!)
    const flyerFd = new FormData();
    flyerFd.append('file', new Blob(['flyer image bytes'], { type: 'image/png' }), 'spring-open-day-flyer.png');
    flyerFd.append('title', 'Spring Open Day Flyer');
    const flyerUpload = await reqJson(baseUrl, adminJar, 'POST', `/api/workspaces/${ws1Id}/assets`, undefined, {
      formData: flyerFd,
    });
    assert.equal(flyerUpload.status, 201);

    const newSchedule = new Date(Date.now() + 10800 * 1000).toISOString();
    const attachEdit = await reqJson(
      baseUrl,
      adminJar,
      'PATCH',
      `/api/workspaces/${ws1Id}/variants/${igDraft.id}`,
      {
        caption: 'Join us this Saturday — swipe the flyer for full details!',
        formatId: 'ig_carousel',
        assetIds: [flyerUpload.json.asset.id],
        scheduledFor: newSchedule,
      }
    );
    assert.equal(attachEdit.status, 200);
    assert.equal(attachEdit.json.variant.id, igDraft.id); // SAME draft, no duplicate!
    assert.equal(attachEdit.json.validation.isValid, true);
    assert.equal(attachEdit.json.validation.blockers.length, 0);
    assert.equal(attachEdit.json.variant.status, 'DRAFT');
    assert.equal(
      await prisma.channelVariant.count({ where: { workspaceId: ws1Id } }),
      countBeforeIgDraft + 1
    );

    // Same draft can now be approved!
    const igApprove = await reqJson(
      baseUrl,
      adminJar,
      'POST',
      `/api/workspaces/${ws1Id}/variants/${igDraft.id}/approve`
    );
    assert.equal(igApprove.status, 200);
    assert.equal(igApprove.json.variant.encifApproved, true);
    assert.equal(igApprove.json.variant.approvedVersion, attachEdit.json.variant.contentVersion);

    // Editing approved content revokes approval and requires fresh approval
    const igEditAfterApprove = await reqJson(
      baseUrl,
      adminJar,
      'PATCH',
      `/api/workspaces/${ws1Id}/variants/${igDraft.id}`,
      { caption: 'Updated approved caption — requires fresh ENCIF approval.' }
    );
    assert.equal(igEditAfterApprove.status, 200);
    assert.equal(igEditAfterApprove.json.approvalRevoked, true);
    assert.equal(igEditAfterApprove.json.variant.encifApproved, false);
    assert.equal(igEditAfterApprove.json.variant.approvedVersion, null);

    // Client Reviewer CANNOT archive (403); ENCIF Admin CAN archive same unpublished draft
    const revArchiveDenied = await reqJson(
      baseUrl,
      reviewerJar,
      'POST',
      `/api/workspaces/${ws1Id}/variants/${igDraft.id}/archive`
    );
    assert.equal(revArchiveDenied.status, 403);

    const igArchived = await reqJson(
      baseUrl,
      adminJar,
      'POST',
      `/api/workspaces/${ws1Id}/variants/${igDraft.id}/archive`
    );
    assert.equal(igArchived.status, 200);
    assert.equal(igArchived.json.variant.status, 'ARCHIVED');

    // Published posts CANNOT be archived (409)
    const pubArchiveDenied = await reqJson(
      baseUrl,
      adminJar,
      'POST',
      `/api/workspaces/${ws1Id}/variants/${pinVariantId}/archive`
    );
    assert.equal(pubArchiveDenied.status, 409);

    pass(
      'Instagram zero-asset blocker, in-place flyer fix, revalidation, approval & archive',
      '0-asset IG=NEEDS_PRODUCTION (Attach an image, approve=409) -> attach flyer on same ID cleared blocker (no duplicate) -> approved -> edit revoked approval -> archived (reviewer=403, published=409)'
    );

    // T8: LoveWorld Telford Sunday Service E2E (Brand Profile generation, zero-asset IG flyer fix,
    // Scheduled FB, Published FB, Awaiting Manual Posting IG, Mark as Published, Workspace Isolation)
    const { generateBrandAdaptedDraft, generateBrandHashtags } = await import(
      '../src/adapters/brandGenerator.js'
    );

    const lwWsRes = await reqJson(baseUrl, adminJar, 'POST', '/api/workspaces', {
      name: 'LoveWorld Telford',
      industry: 'Church & Community Ministry',
      timezone: 'Europe/London',
      brandLocation: 'Telford, Shropshire, UK',
      brandTone: 'Warm, welcoming, faith-filled and community-focused',
      brandAudience: 'Families, young adults and local residents in Telford',
      approvedFacts: [
        'Sunday Service at 10:00 AM',
        'Telford, Shropshire',
        "Children's church and warm welcome refreshments",
      ],
      tier: 'TIER_550',
    });
    assert.equal(lwWsRes.status, 201);
    const lwWs = lwWsRes.json.workspace;
    assert.equal(lwWs.timezone, 'Europe/London');

    // Verify brand-profile generation produces church-specific hashtags & zero unrelated template tags
    const fbGen = generateBrandAdaptedDraft({
      brand: lwWs,
      brief: {
        title: 'Sunday Service Invitation',
        coreIdea: 'Join us this Sunday for uplifting worship, the Word, and warm fellowship.',
        callToAction: 'Bring a friend this Sunday at 10:00 AM',
      },
      platformId: 'facebook',
      formatId: 'fb_page_update',
      maxCaptionChars: 63206,
      maxHashtags: 4,
      accountDisplayName: 'LoveWorld Telford Facebook (Test)',
    });
    const igGen = generateBrandAdaptedDraft({
      brand: lwWs,
      brief: {
        title: 'Sunday Service Invitation',
        coreIdea: 'Join us this Sunday for uplifting worship, the Word, and warm fellowship.',
        callToAction: 'Bring a friend this Sunday at 10:00 AM',
      },
      platformId: 'instagram',
      formatId: 'ig_carousel',
      maxCaptionChars: 2200,
      maxHashtags: 15,
      accountDisplayName: 'LoveWorld Telford Instagram (Test)',
    });

    assert.ok(fbGen.hashtags.includes('#LoveWorldTelford'), `Expected #LoveWorldTelford in ${fbGen.hashtags}`);
    assert.ok(igGen.hashtags.includes('#SundayService'), `Expected #SundayService in ${igGen.hashtags}`);
    assert.ok(igGen.hashtags.includes('#TelfordChurch'), `Expected #TelfordChurch in ${igGen.hashtags}`);
    for (const bad of ['#SmallBatchCraft', '#DesignLed', '#ENCIF', 'example.com']) {
      assert.ok(!fbGen.caption.includes(bad) && !fbGen.hashtags.includes(bad));
      assert.ok(!igGen.caption.includes(bad) && !igGen.hashtags.includes(bad));
    }

    // Verify low-context brief with minimal brand profile leaves hashtags blank
    const sparseTags = generateBrandHashtags(
      { name: 'Client', industry: 'General' },
      { title: 'Update', coreIdea: 'Hello' },
      'instagram',
      15
    );
    assert.equal(sparseTags.length, 0);

    // Create test-only accounts inside LoveWorld Telford (NEVER live church accounts)
    const lwFbTestAcc = await prisma.connectedAccount.create({
      data: {
        workspaceId: lwWs.id,
        platformId: 'FACEBOOK',
        displayName: 'LoveWorld Telford Facebook (Test)',
        handle: '@loveworldtelford.test',
        accountType: 'Facebook Page',
        connected: true,
        verifiedLiveApi: true,
        connectionState: 'CONNECTED',
        publishingMode: 'AUTO_PUBLISH',
        externalAccountId: 'fb_test_loveworld_telford',
        autoPublishEnabled: true,
        isTestAccount: true,
        grantedScopes: ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts'],
        encryptedAccessToken: encryptSecret('test-fb-token-only'),
        tokenExpiresAt: new Date(Date.now() + 86400 * 1000),
      },
    });

    const lwIgManualRes = await reqJson(baseUrl, adminJar, 'POST', `/api/workspaces/${lwWs.id}/accounts/manual`, {
      platformId: 'INSTAGRAM',
      displayName: 'LoveWorld Telford Instagram (Test)',
      handle: '@loveworldtelford.test',
      accountType: 'Manual Destination',
    });
    assert.equal(lwIgManualRes.status, 201);
    const lwIgAccId = lwIgManualRes.json.account.id;

    // 1) Create Instagram Sunday Service draft with ZERO assets + Scheduled Facebook post + Published Facebook post
    const lwCamp = await reqJson(baseUrl, adminJar, 'POST', `/api/workspaces/${lwWs.id}/campaigns`, {
      title: 'LoveWorld Telford Sunday Service',
      coreIdea: 'Join us this Sunday for uplifting worship, the Word, and warm fellowship.',
      variants: [
        {
          accountId: lwIgAccId,
          platformId: 'INSTAGRAM',
          formatId: 'ig_carousel',
          headline: igGen.headline,
          caption: igGen.caption,
          hashtags: igGen.hashtags,
          assetIds: [], // ZERO assets!
          scheduledFor: '2026-12-19T18:00:00.000Z',
          submitForApproval: true,
        },
        {
          accountId: lwFbTestAcc.id,
          platformId: 'FACEBOOK',
          formatId: 'fb_page_update',
          headline: 'Sunday Service Reminder (Scheduled)',
          caption: fbGen.caption,
          hashtags: fbGen.hashtags,
          assetIds: [],
          scheduledFor: '2026-12-20T09:00:00.000Z',
          submitForApproval: true,
        },
        {
          accountId: lwFbTestAcc.id,
          platformId: 'FACEBOOK',
          formatId: 'fb_page_update',
          headline: 'Last Sunday Service Recap (Published)',
          caption: fbGen.caption,
          hashtags: fbGen.hashtags,
          assetIds: [],
          scheduledFor: '2026-12-13T09:00:00.000Z',
          submitForApproval: true,
        },
      ],
    });
    assert.equal(lwCamp.status, 201);
    const [lwIgDraft, lwFbScheduled, lwFbToPublish] = lwCamp.json.variants;

    // Confirm Instagram zero-asset blocker is visible
    assert.equal(lwIgDraft.status, 'NEEDS_PRODUCTION');
    assert.equal(lwIgDraft.productionFlags[0].fixLabel, 'Attach an image');

    // Upload Sunday service flyer, attach it to that SAME draft, refresh snapshot, and approve it
    const sundayFlyerFd = new FormData();
    sundayFlyerFd.append('file', new Blob(['sunday service flyer'], { type: 'image/png' }), 'sunday-service-flyer.png');
    sundayFlyerFd.append('title', 'Sunday Service Flyer');
    const sundayFlyerUpload = await reqJson(baseUrl, adminJar, 'POST', `/api/workspaces/${lwWs.id}/assets`, undefined, {
      formData: sundayFlyerFd,
    });
    assert.equal(sundayFlyerUpload.status, 201);

    const lwIgFixed = await reqJson(
      baseUrl,
      adminJar,
      'PATCH',
      `/api/workspaces/${lwWs.id}/variants/${lwIgDraft.id}`,
      { assetIds: [sundayFlyerUpload.json.asset.id] }
    );
    assert.equal(lwIgFixed.status, 200);
    assert.equal(lwIgFixed.json.validation.isValid, true);
    assert.equal(lwIgFixed.json.variant.id, lwIgDraft.id);

    // Simulate refresh: fetch snapshot and confirm flyer persisted & blocker cleared
    const lwSnapAfterFix = await reqJson(baseUrl, adminJar, 'GET', `/api/workspaces/${lwWs.id}/snapshot`);
    const refreshedIg = lwSnapAfterFix.json.variants.find((v: any) => v.id === lwIgDraft.id);
    assert.deepEqual(refreshedIg.assetIds, [sundayFlyerUpload.json.asset.id]);
    assert.equal(refreshedIg.status, 'DRAFT');

    // Approve Instagram draft -> Awaiting Manual Posting (MANUAL_HANDOFF_READY)
    const lwIgApproved = await reqJson(
      baseUrl,
      adminJar,
      'POST',
      `/api/workspaces/${lwWs.id}/variants/${lwIgDraft.id}/approve`
    );
    assert.equal(lwIgApproved.status, 200);
    assert.equal(lwIgApproved.json.variant.status, 'MANUAL_HANDOFF_READY');

    // Downloading the flyer MUST NOT mark the post as Published
    const flyerDl = await fetch(`${baseUrl}/api/media/${sundayFlyerUpload.json.asset.id}/file`, {
      headers: { Cookie: adminJar.header() },
    });
    assert.equal(flyerDl.status, 200);
    const igAfterDownload = await prisma.channelVariant.findUnique({ where: { id: lwIgDraft.id } });
    assert.equal(igAfterDownload?.status, 'MANUAL_HANDOFF_READY');
    assert.equal(igAfterDownload?.publishedAt, null);

    // Approve & queue Scheduled Facebook post (future date -> stays SCHEDULED, publishedAt=null)
    await reqJson(baseUrl, adminJar, 'POST', `/api/workspaces/${lwWs.id}/variants/${lwFbScheduled.id}/approve`);
    const lwFbSchedQueue = await reqJson(
      baseUrl,
      adminJar,
      'POST',
      `/api/workspaces/${lwWs.id}/variants/${lwFbScheduled.id}/queue`,
      { scheduledFor: '2026-12-20T09:00:00.000Z' }
    );
    assert.equal(lwFbSchedQueue.status, 201);

    // Approve & queue past-due Facebook post -> remains SCHEDULED until platform confirms via worker!
    await reqJson(baseUrl, adminJar, 'POST', `/api/workspaces/${lwWs.id}/variants/${lwFbToPublish.id}/approve`);
    await reqJson(
      baseUrl,
      adminJar,
      'POST',
      `/api/workspaces/${lwWs.id}/variants/${lwFbToPublish.id}/queue`,
      { scheduledFor: '2026-12-13T09:00:00.000Z' }
    );
    const beforeWorkerConfirm = await prisma.channelVariant.findUnique({ where: { id: lwFbToPublish.id } });
    assert.equal(beforeWorkerConfirm?.status, 'SCHEDULED');
    assert.equal(beforeWorkerConfirm?.publishedAt, null);

    // Run worker with stubbed platform success confirmation -> records Published + actual publishedAt + externalPostUrl
    await runSinglePollCycle(prisma, 'test-worker-lw', async () => ({
      kind: 'succeeded',
      externalPostId: 'fb_post_test_991',
      externalPostUrl: 'https://www.facebook.com/loveworldtelford.test/posts/991',
    }));

    const lwFinalSnap = await reqJson(baseUrl, adminJar, 'GET', `/api/workspaces/${lwWs.id}/snapshot`);
    const snapFbSched = lwFinalSnap.json.variants.find((v: any) => v.id === lwFbScheduled.id);
    const snapFbPub = lwFinalSnap.json.variants.find((v: any) => v.id === lwFbToPublish.id);
    const snapIgAwait = lwFinalSnap.json.variants.find((v: any) => v.id === lwIgDraft.id);

    assert.equal(snapFbSched.status, 'SCHEDULED');
    assert.equal(snapFbSched.publishedAt, null);
    assert.equal(snapFbSched.scheduledFor.slice(0, 10), '2026-12-20');

    assert.equal(snapFbPub.status, 'PUBLISHED_AUTO');
    assert.ok(snapFbPub.publishedAt, 'Published auto post must record actual publishedAt');
    assert.equal(snapFbPub.externalPostUrl, 'https://www.facebook.com/loveworldtelford.test/posts/991');

    assert.equal(snapIgAwait.status, 'MANUAL_HANDOFF_READY');
    assert.equal(snapIgAwait.publishedAt, null);
    assert.equal(snapIgAwait.scheduledFor.slice(0, 10), '2026-12-19');

    // Mark manual Instagram post as Published with explicit actual publication time & live URL
    const manualPubTime = '2026-12-19T18:12:00.000Z';
    const igManualPub = await reqJson(
      baseUrl,
      adminJar,
      'POST',
      `/api/workspaces/${lwWs.id}/variants/${lwIgDraft.id}/manual-handoff`,
      {
        livePostUrl: 'https://www.instagram.com/p/test_sunday_service/',
        publishedAt: manualPubTime,
        markAsPublished: true,
      }
    );
    assert.equal(igManualPub.status, 200);
    assert.equal(igManualPub.json.variant.status, 'PUBLISHED_MANUAL');
    assert.equal(igManualPub.json.variant.publishedAt, manualPubTime);

    // Switch to second workspace (Kestrel Private Client) and verify strict per-workspace calendar isolation
    const ws2Snap = await reqJson(baseUrl, adminJar, 'GET', `/api/workspaces/${ws2Id}/snapshot`);
    assert.equal(ws2Snap.status, 200);
    assert.equal(ws2Snap.json.variants.length, 0);
    assert.ok(
      lwFinalSnap.json.variants.every((v: any) => v.workspaceId === lwWs.id),
      'LoveWorld Telford snapshot must contain only its own posts'
    );

    pass(
      'LoveWorld Telford Sunday Service E2E (Brand Profile, Flyer Fix, Calendar States & Workspace Isolation)',
      'Church hashtags generated (sparse=0), 0-asset IG fixed+persisted+approved, download did not publish, FB Scheduled (2026-12-20) + FB Published (actual publishedAt) + IG Awaiting Manual -> Mark as Published, WS2 isolated (0 LW posts)'
    );

    // T9: Rupa Content Studio End-to-End (LoveWorld Telford 60/90 Cadence, Week 1 Production, Guardrails, Artwork Preservation, Cross-Workspace Isolation, Calendar & Dry-Run Publish)
    const churchPhotoFd = new FormData();
    churchPhotoFd.append('file', new Blob(['original-church-congregation-photo-bytes'], { type: 'image/png' }), 'church-congregation.png');
    churchPhotoFd.append('title', 'LoveWorld Telford Sunday Worship Photo');
    const churchPhotoUp = await reqJson(baseUrl, adminJar, 'POST', `/api/workspaces/${lwWs.id}/assets`, undefined, {
      formData: churchPhotoFd,
    });
    assert.equal(churchPhotoUp.status, 201);
    const churchPhotoId = churchPhotoUp.json.asset.id;

    const churchLogoFd = new FormData();
    churchLogoFd.append('file', new Blob(['loveworld-telford-logo-bytes'], { type: 'image/png' }), 'loveworld-logo.png');
    churchLogoFd.append('title', 'LoveWorld Telford Official Logo');
    const churchLogoUp = await reqJson(baseUrl, adminJar, 'POST', `/api/workspaces/${lwWs.id}/assets`, undefined, {
      formData: churchLogoFd,
    });
    assert.equal(churchLogoUp.status, 201);
    const churchLogoId = churchLogoUp.json.asset.id;

    // Approve both brand assets in Content Bank
    await reqJson(baseUrl, adminJar, 'PATCH', `/api/workspaces/${lwWs.id}/assets/${churchPhotoId}/approval`, {
      approvedByEncif: true,
    });
    await reqJson(baseUrl, adminJar, 'PATCH', `/api/workspaces/${lwWs.id}/assets/${churchLogoId}/approval`, {
      approvedByEncif: true,
    });

    // Save Brand Profile with UK spelling, logoAssetId, brand colours, and confirmed Easter event
    const lwStudioBrand = await reqJson(baseUrl, adminJar, 'PATCH', `/api/workspaces/${lwWs.id}/brand-profile`, {
      spellingLocale: 'en-GB',
      logoAssetId: churchLogoId,
      brandPrimaryColor: '#EE4216',
      brandSecondaryColor: '#F5C518',
      confirmedEvents: [
        {
          id: 'ev_easter_2027',
          title: 'Easter Sunday Celebration Service',
          dateIso: '2027-04-04',
          timeLabel: '10:00 AM',
          location: 'Telford Centre',
        },
      ],
    });
    assert.equal(lwStudioBrand.status, 200);
    assert.equal(lwStudioBrand.json.workspace.logoAssetId, churchLogoId);
    assert.equal(lwStudioBrand.json.workspace.spellingLocale, 'en-GB');

    // 9A. Preview 30-day month (2027-04) at 2/day = 60, and at 3/day = 90
    const preview60 = await reqJson(baseUrl, adminJar, 'POST', `/api/workspaces/${lwWs.id}/studio/plans/preview`, {
      monthKey: '2027-04',
      postsPerDay: 2,
      destinationAccountIds: [lwFbTestAcc.id, lwIgAccId],
    });
    assert.equal(preview60.status, 200);
    assert.equal(preview60.json.daysInMonth, 30);
    assert.equal(preview60.json.plannedPostCount, 60);

    const preview90 = await reqJson(baseUrl, adminJar, 'POST', `/api/workspaces/${lwWs.id}/studio/plans/preview`, {
      monthKey: '2027-04',
      postsPerDay: 3,
      destinationAccountIds: [lwFbTestAcc.id, lwIgAccId],
    });
    assert.equal(preview90.status, 200);
    assert.equal(preview90.json.daysInMonth, 30);
    assert.equal(preview90.json.plannedPostCount, 90);

    // 9B. Create the 30-day 2/day plan -> exactly 60 entries
    const createPlan = await reqJson(baseUrl, adminJar, 'POST', `/api/workspaces/${lwWs.id}/studio/plans`, {
      monthKey: '2027-04',
      postsPerDay: 2,
      destinationAccountIds: [lwFbTestAcc.id, lwIgAccId],
      campaignGoals: ['Sunday service attendance', 'Community outreach'],
      briefSummary: 'Invite Telford families to Sunday worship, Easter celebration, and midweek fellowship.',
    });
    assert.equal(createPlan.status, 201);
    const studioPlan = createPlan.json.plan;
    assert.equal(studioPlan.daysInMonth, 30);
    assert.equal(studioPlan.plannedPostCount, 60);
    assert.equal(studioPlan.entries.length, 60);
    assert.ok(
      studioPlan.entries.some((e: any) => e.dayNumber === 4 && e.topic.includes('Easter Sunday Celebration Service')),
      'Confirmed Easter Sunday event should be injected on Day 4 (2027-04-04)'
    );

    // 9C. Batch-approve Week 1 only (14 entries) & estimate usage before producing Week 1
    const approveW1 = await reqJson(
      baseUrl,
      adminJar,
      'POST',
      `/api/workspaces/${lwWs.id}/studio/plans/${studioPlan.id}/approve-week`,
      { weekNumber: 1 }
    );
    assert.equal(approveW1.status, 200);
    assert.equal(approveW1.json.approvedCount, 14);

    const estW1 = await reqJson(
      baseUrl,
      adminJar,
      'POST',
      `/api/workspaces/${lwWs.id}/studio/plans/${studioPlan.id}/estimate`,
      { weekNumber: 1, itemType: 'BOTH' }
    );
    assert.equal(estW1.status, 200);
    assert.equal(estW1.json.estimate.entryCount, 14);
    assert.equal(estW1.json.estimate.estimatedCostUsd, 0);

    // Produce ONLY Week 1 (no full-month rendering cost)
    const prodW1 = await reqJson(
      baseUrl,
      adminJar,
      'POST',
      `/api/workspaces/${lwWs.id}/studio/plans/${studioPlan.id}/produce`,
      { weekNumber: 1, itemType: 'BOTH' }
    );
    assert.equal(prodW1.status, 201);
    assert.equal(prodW1.json.job.totalItems, 14);
    assert.equal(prodW1.json.job.completedItems, 14);
    assert.equal(prodW1.json.job.failedItems, 0);

    const plansAfterW1 = await reqJson(baseUrl, adminJar, 'GET', `/api/workspaces/${lwWs.id}/studio/plans`);
    assert.equal(plansAfterW1.status, 200);
    const refreshedPlan = plansAfterW1.json.plans.find((p: any) => p.id === studioPlan.id);
    const week1Entries = refreshedPlan.entries.filter((e: any) => e.weekNumber === 1);
    const week2Entries = refreshedPlan.entries.filter((e: any) => e.weekNumber === 2);
    assert.equal(week1Entries.length, 14);
    assert.ok(week1Entries.every((e: any) => e.copyStatus === 'ready' && e.graphicStatus === 'ready'));
    assert.ok(week2Entries.every((e: any) => e.copyStatus === 'pending' && e.graphicStatus === 'pending'));

    // 9D. Verify church captions/hashtags relevance, NO carousel/"swipe through" copy on single-image invitations, and photo/logo preservation
    const singleVisualW1 = week1Entries.filter((e: any) =>
      ['single_image', 'event_flyer', 'quote_card'].includes(e.requiredMediaKind)
    );
    assert.ok(singleVisualW1.length > 0, 'Expected single-image/flyer entries in Week 1');
    for (const entry of singleVisualW1) {
      const fullCopy = `${entry.generatedHook || ''} ${entry.generatedCaption || ''}`.toLowerCase();
      assert.ok(!fullCopy.includes('swipe through'), `Single-image entry must not say swipe through: ${fullCopy}`);
      assert.ok(!fullCopy.includes('swipe left'), `Single-image entry must not say swipe left: ${fullCopy}`);
      assert.ok(!fullCopy.includes('carousel'), `Single-image entry must not mention carousel: ${fullCopy}`);
      assert.ok(
        entry.generatedHashtags.includes('#LoveWorldTelford'),
        `Expected #LoveWorldTelford hashtag on church entry, got ${entry.generatedHashtags}`
      );
      assert.equal(entry.graphicSpec.logoLayer.assetId, churchLogoId);
      assert.equal(entry.graphicSpec.photoLayer.preserveOriginalIdentity, true);
    }

    // 9E. Human copy edit preservation across single-field regenerate & retry; artwork edit preserves original photo & logo
    const targetEntry = singleVisualW1[0];
    const customHumanCaption = 'Custom pastor-approved Sunday invitation for LoveWorld Telford at 10:00 AM.';
    const editedCopy = await reqJson(
      baseUrl,
      adminJar,
      'PATCH',
      `/api/workspaces/${lwWs.id}/studio/entries/${targetEntry.id}`,
      { generatedCaption: customHumanCaption }
    );
    assert.equal(editedCopy.status, 200);
    assert.equal(editedCopy.json.entry.copyUserEdited, true);

    const regenHook = await reqJson(
      baseUrl,
      adminJar,
      'POST',
      `/api/workspaces/${lwWs.id}/studio/entries/${targetEntry.id}/regenerate`,
      { field: 'hook', variantSeed: 2 }
    );
    assert.equal(regenHook.status, 200);
    assert.equal(regenHook.json.entry.generatedCaption, customHumanCaption);

    const retryCopy = await reqJson(
      baseUrl,
      adminJar,
      'POST',
      `/api/workspaces/${lwWs.id}/studio/entries/${targetEntry.id}/retry`,
      { itemType: 'COPY' }
    );
    assert.equal(retryCopy.status, 200);
    assert.equal(retryCopy.json.entry.generatedCaption, customHumanCaption);

    // Edit graphic headline & focal crop while preserving original photo & workspace logo
    const editedSpec = {
      ...targetEntry.graphicSpec,
      textLayers: {
        ...targetEntry.graphicSpec.textLayers,
        headline: 'Join Us This Sunday · 10:00 AM',
      },
      photoLayer: {
        ...targetEntry.graphicSpec.photoLayer,
        assetId: churchPhotoId,
        cropX: 48,
        cropY: 42,
        zoom: 1.08,
      },
      logoLayer: {
        ...targetEntry.graphicSpec.logoLayer,
        assetId: churchLogoId,
      },
    };
    const editedGraphic = await reqJson(
      baseUrl,
      adminJar,
      'PATCH',
      `/api/workspaces/${lwWs.id}/studio/entries/${targetEntry.id}`,
      { graphicSpec: editedSpec }
    );
    assert.equal(editedGraphic.status, 200);
    assert.equal(editedGraphic.json.entry.graphicSpec.textLayers.headline, 'Join Us This Sunday · 10:00 AM');
    assert.equal(editedGraphic.json.entry.graphicSpec.photoLayer.assetId, churchPhotoId);
    assert.equal(editedGraphic.json.entry.graphicSpec.logoLayer.assetId, churchLogoId);
    assert.equal(editedGraphic.json.entry.graphicSpec.photoLayer.preserveOriginalIdentity, true);

    // 9F. Second workspace (Kestrel Private Client) strict cross-client isolation for logos, photos, plans & facts
    const crossLogoAttempt = await reqJson(baseUrl, adminJar, 'PATCH', `/api/workspaces/${ws2Id}/brand-profile`, {
      logoAssetId: churchLogoId,
    });
    assert.equal(crossLogoAttempt.status, 403);

    const ws2PlansBefore = await reqJson(baseUrl, adminJar, 'GET', `/api/workspaces/${ws2Id}/studio/plans`);
    assert.equal(ws2PlansBefore.status, 200);
    assert.equal(ws2PlansBefore.json.plans.length, 0);

    // Create a manual retail account in ws2, plan a month, verify cross-workspace asset injection is 403 & copy has zero church facts
    await reqJson(baseUrl, adminJar, 'PATCH', `/api/workspaces/${ws2Id}/brand-profile`, {
      industry: 'Boutique Retail & Lifestyle',
      brandLocation: 'Manchester, UK',
      approvedFacts: ['New spring linen collection in store Monday–Saturday 9am–6pm'],
    });
    const ws2AccRes = await reqJson(baseUrl, adminJar, 'POST', `/api/workspaces/${ws2Id}/accounts/manual`, {
      platformId: 'INSTAGRAM',
      displayName: 'Kestrel Retail Instagram (Test)',
      handle: '@kestrel.retail.test',
      accountType: 'Manual Destination',
    });
    assert.equal(ws2AccRes.status, 201);
    const ws2PlanRes = await reqJson(baseUrl, adminJar, 'POST', `/api/workspaces/${ws2Id}/studio/plans`, {
      monthKey: '2027-04',
      postsPerDay: 2,
      destinationAccountIds: [ws2AccRes.json.account.id],
      campaignGoals: ['Spring collection launch'],
    });
    assert.equal(ws2PlanRes.status, 201);
    const ws2Entry0 = ws2PlanRes.json.plan.entries[0];

    const crossGraphicAttempt = await reqJson(
      baseUrl,
      adminJar,
      'PATCH',
      `/api/workspaces/${ws2Id}/studio/entries/${ws2Entry0.id}`,
      {
        graphicSpec: {
          ...editedSpec,
          photoLayer: { ...editedSpec.photoLayer, assetId: churchPhotoId },
        },
      }
    );
    assert.equal(crossGraphicAttempt.status, 403);

    await reqJson(
      baseUrl,
      adminJar,
      'POST',
      `/api/workspaces/${ws2Id}/studio/plans/${ws2PlanRes.json.plan.id}/approve-week`,
      { weekNumber: 1 }
    );
    const ws2Prod = await reqJson(
      baseUrl,
      adminJar,
      'POST',
      `/api/workspaces/${ws2Id}/studio/plans/${ws2PlanRes.json.plan.id}/produce`,
      { weekNumber: 1, itemType: 'COPY' }
    );
    assert.equal(ws2Prod.status, 201);
    const ws2PlansAfter = await reqJson(baseUrl, adminJar, 'GET', `/api/workspaces/${ws2Id}/studio/plans`);
    const ws2TextBlob = JSON.stringify(ws2PlansAfter.json.plans).toLowerCase();
    assert.ok(!ws2TextBlob.includes('loveworld'), 'WS2 studio plan must never contain WS1 church name');
    assert.ok(!ws2TextBlob.includes('telford'), 'WS2 studio plan must never contain WS1 location');
    assert.ok(!ws2TextBlob.includes('sundayservice'), 'WS2 studio plan must never contain WS1 church hashtags');

    // 9G. Send approved Week 1 Facebook post to Calendar & Queue (exact slot & account, deduplicated on retry) + dry-run publish via worker
    const lwFbStudioEntry = week1Entries.find((e: any) => e.accountId === lwFbTestAcc.id);
    assert.ok(lwFbStudioEntry, 'Expected Week 1 Facebook entry for LoveWorld Telford');

    const sentCal1 = await reqJson(
      baseUrl,
      adminJar,
      'POST',
      `/api/workspaces/${lwWs.id}/studio/entries/${lwFbStudioEntry.id}/send-to-calendar`
    );
    assert.equal(sentCal1.status, 201);
    assert.equal(sentCal1.json.deduplicated, false);
    assert.equal(sentCal1.json.variant.accountId, lwFbTestAcc.id);
    assert.equal(sentCal1.json.variant.scheduledFor, lwFbStudioEntry.scheduledFor);

    // Second send-to-calendar updates in place without creating a duplicate
    const sentCal2 = await reqJson(
      baseUrl,
      adminJar,
      'POST',
      `/api/workspaces/${lwWs.id}/studio/entries/${lwFbStudioEntry.id}/send-to-calendar`
    );
    assert.equal(sentCal2.status, 201);
    assert.equal(sentCal2.json.deduplicated, true);
    assert.equal(sentCal2.json.variant.id, sentCal1.json.variant.id);

    // Approve & queue on test Facebook destination with dry-run worker confirmation
    const studioCalApprove = await reqJson(
      baseUrl,
      adminJar,
      'POST',
      `/api/workspaces/${lwWs.id}/variants/${sentCal1.json.variant.id}/approve`
    );
    assert.equal(studioCalApprove.status, 200);
    const studioCalQueue = await reqJson(
      baseUrl,
      adminJar,
      'POST',
      `/api/workspaces/${lwWs.id}/variants/${sentCal1.json.variant.id}/queue`,
      { scheduledFor: new Date(Date.now() - 60_000).toISOString() }
    );
    assert.equal(studioCalQueue.status, 201);

    await runSinglePollCycle(prisma, 'test-worker-studio-dryrun', async () => ({
      kind: 'succeeded',
      externalPostId: 'fb_studio_dryrun_2027',
      externalPostUrl: 'https://www.facebook.com/loveworldtelford.test/posts/studio_dryrun_2027',
    }));

    const studioPublishedVariant = await prisma.channelVariant.findUnique({
      where: { id: sentCal1.json.variant.id },
    });
    assert.equal(studioPublishedVariant?.status, 'PUBLISHED_AUTO');
    assert.ok(studioPublishedVariant?.publishedAt, 'Dry-run published studio post must record publishedAt');
    assert.equal(
      studioPublishedVariant?.externalPostUrl,
      'https://www.facebook.com/loveworldtelford.test/posts/studio_dryrun_2027'
    );

    pass(
      'Rupa Content Studio E2E (60/90 Cadence, Week 1 Production, Copy Guardrails, Artwork Preservation, Cross-Client Isolation & Dry-Run Publish)',
      '2027-04 2/day=60 & 3/day=90 verified, Week 1 (14/14) produced while Week 2 stayed pending, zero swipe/carousel copy on single-image invites, human copy & original photo+logo preserved, WS2 cross-asset=403 & zero fact leakage, Calendar slot deduplicated & dry-run published'
    );

    // T10: Auto-Publish Fix E2E — Real Instagram Single-Image Meta Flow (Signed PNG->JPEG, Container -> Status Poll -> Media Publish -> Permalink),
    // Real Facebook Photo Flow, Unsupported Format Rejection Before SCHEDULED, Schedule Sync & Orphan/Failure Visibility
    const sharpModule = (await import('sharp')).default;
    const { setWorkerFetchForTests, dispatchToLiveProvider } = await import('../worker/index.js');
    const prevAppUrl = process.env.APP_URL;
    process.env.APP_URL = baseUrl;

    try {
      // Create a genuine valid 64x64 PNG image (just like a Canva or Graphics Studio PNG flyer)
      const realPngBuffer = await sharpModule({
        create: { width: 64, height: 64, channels: 4, background: { r: 238, g: 66, b: 22, alpha: 1 } },
      })
        .png()
        .toBuffer();

      const igFlyerFd = new FormData();
      igFlyerFd.append('file', new Blob([realPngBuffer], { type: 'image/png' }), 'ce-telford-invite.png');
      igFlyerFd.append('title', 'CE Telford Sunday Invitation Flyer');
      const igFlyerUp = await reqJson(baseUrl, adminJar, 'POST', `/api/workspaces/${lwWs.id}/assets`, undefined, {
        formData: igFlyerFd,
      });
      assert.equal(igFlyerUp.status, 201);
      const igFlyerId = igFlyerUp.json.asset.id;

      // Second image for testing unsupported multi-image Instagram auto-publish rejection
      const igFlyer2Fd = new FormData();
      igFlyer2Fd.append('file', new Blob([realPngBuffer], { type: 'image/png' }), 'ce-telford-slide-2.png');
      igFlyer2Fd.append('title', 'CE Telford Slide 2');
      const igFlyer2Up = await reqJson(baseUrl, adminJar, 'POST', `/api/workspaces/${lwWs.id}/assets`, undefined, {
        formData: igFlyer2Fd,
      });
      assert.equal(igFlyer2Up.status, 201);
      const igFlyer2Id = igFlyer2Up.json.asset.id;

      // Create a test-only Connected Instagram Professional account (NEVER live account)
      const lwIgConnectedTest = await prisma.connectedAccount.create({
        data: {
          workspaceId: lwWs.id,
          platformId: 'INSTAGRAM',
          displayName: 'CE Telford Instagram (Test)',
          handle: '@cetelford.test',
          accountType: 'Instagram Professional',
          connected: true,
          verifiedLiveApi: true,
          connectionState: 'CONNECTED',
          publishingMode: 'AUTO_PUBLISH',
          externalAccountId: '17841400000999999',
          autoPublishEnabled: true,
          isTestAccount: true,
          grantedScopes: ['instagram_basic', 'pages_show_list', 'instagram_content_publish'],
          encryptedAccessToken: encryptSecret('test-ig-graph-token-only'),
          tokenExpiresAt: new Date(Date.now() + 86400 * 1000),
        },
      });

      // 10A. Multi-image Instagram carousel MUST be rejected at /queue BEFORE ever becoming SCHEDULED
      const igMultiCamp = await reqJson(baseUrl, adminJar, 'POST', `/api/workspaces/${lwWs.id}/campaigns`, {
        title: 'CE Telford Multi-Slide Carousel Test',
        coreIdea: 'Testing unsupported multi-image auto-publish guard.',
        variants: [
          {
            accountId: lwIgConnectedTest.id,
            platformId: 'INSTAGRAM',
            formatId: 'ig_carousel',
            headline: 'Multi-Slide Test',
            caption: 'Two slides attached for carousel guard test.',
            hashtags: ['#LoveWorldTelford'],
            assetIds: [igFlyerId, igFlyer2Id],
            scheduledFor: new Date(Date.now() - 30_000).toISOString(),
            submitForApproval: true,
          },
        ],
      });
      assert.equal(igMultiCamp.status, 201);
      const igMultiVarId = igMultiCamp.json.variants[0].id;
      await reqJson(baseUrl, adminJar, 'POST', `/api/workspaces/${lwWs.id}/variants/${igMultiVarId}/approve`);
      const igMultiQueue = await reqJson(
        baseUrl,
        adminJar,
        'POST',
        `/api/workspaces/${lwWs.id}/variants/${igMultiVarId}/queue`
      );
      assert.equal(igMultiQueue.status, 409);
      assert.equal(igMultiQueue.json.code, 'UNSUPPORTED_AUTO_PUBLISH_FORMAT');
      const igMultiRow = await prisma.channelVariant.findUnique({ where: { id: igMultiVarId } });
      assert.notEqual(igMultiRow?.status, 'SCHEDULED', 'Unsupported format must never be marked SCHEDULED');

      // 10B. Single-Image Instagram Invitation + Facebook Photo Post queued & dispatched through REAL dispatchToLiveProvider!
      const autoCamp = await reqJson(baseUrl, adminJar, 'POST', `/api/workspaces/${lwWs.id}/campaigns`, {
        title: 'CE Telford Auto-Publish Verification',
        coreIdea: 'Join us this Sunday at 10:00 AM for CE Telford Worship Service.',
        variants: [
          {
            accountId: lwIgConnectedTest.id,
            platformId: 'INSTAGRAM',
            formatId: 'ig_carousel',
            headline: 'CE Telford Sunday Invitation',
            caption: 'Join us this Sunday at 10:00 AM at CE Telford for worship and the Word.',
            hashtags: ['#LoveWorldTelford', '#SundayService'],
            assetIds: [igFlyerId],
            scheduledFor: new Date(Date.now() + 3600_000).toISOString(),
            submitForApproval: true,
          },
          {
            accountId: lwFbTestAcc.id,
            platformId: 'FACEBOOK',
            formatId: 'fb_page_update',
            headline: 'CE Telford Facebook Photo Invitation',
            caption: 'Join us this Sunday at 10:00 AM at CE Telford!',
            hashtags: ['#LoveWorldTelford'],
            assetIds: [igFlyerId],
            scheduledFor: new Date(Date.now() - 30_000).toISOString(),
            submitForApproval: true,
          },
        ],
      });
      assert.equal(autoCamp.status, 201);
      const [igSingleVar, fbPhotoVar] = autoCamp.json.variants;

      await reqJson(baseUrl, adminJar, 'POST', `/api/workspaces/${lwWs.id}/variants/${igSingleVar.id}/approve`);
      await reqJson(baseUrl, adminJar, 'POST', `/api/workspaces/${lwWs.id}/variants/${fbPhotoVar.id}/approve`);

      const igQueueRes = await reqJson(
        baseUrl,
        adminJar,
        'POST',
        `/api/workspaces/${lwWs.id}/variants/${igSingleVar.id}/queue`
      );
      assert.equal(igQueueRes.status, 201);

      // Reschedule ONLY scheduledFor on the SCHEDULED Instagram post -> must sync PublishJob.nextAttemptAt!
      const dueTimeIso = new Date(Date.now() - 30_000).toISOString();
      const igResched = await reqJson(
        baseUrl,
        adminJar,
        'PATCH',
        `/api/workspaces/${lwWs.id}/variants/${igSingleVar.id}`,
        { scheduledFor: dueTimeIso }
      );
      assert.equal(igResched.status, 200);
      assert.equal(igResched.json.variant.status, 'SCHEDULED');
      const syncedJob = await prisma.publishJob.findFirst({ where: { variantId: igSingleVar.id } });
      assert.equal(syncedJob?.scheduledFor.toISOString(), dueTimeIso);
      assert.equal(syncedJob?.nextAttemptAt.toISOString(), dueTimeIso);

      const fbQueueRes = await reqJson(
        baseUrl,
        adminJar,
        'POST',
        `/api/workspaces/${lwWs.id}/variants/${fbPhotoVar.id}/queue`
      );
      assert.equal(fbQueueRes.status, 201);

      // Snapshot before worker pickup must show active jobs & NOT orphaned
      const snapBeforeDispatch = await reqJson(baseUrl, adminJar, 'GET', `/api/workspaces/${lwWs.id}/snapshot`);
      const snapIgBefore = snapBeforeDispatch.json.variants.find((v: any) => v.id === igSingleVar.id);
      assert.equal(snapIgBefore.queueHealth.hasActiveJob, true);
      assert.equal(snapIgBefore.queueHealth.isOrphanedScheduled, false);

      // Intercept ONLY Meta Graph API calls while genuinely fetching the signed media URL from our live Express server!
      const metaTrace: string[] = [];
      let igStatusPollCount = 0;
      let signedJpegBytesVerified = false;
      let fbPhotoSignedVerified = false;

      setWorkerFetchForTests(async (input, init) => {
        const u = String(input);
        const bodyText = init?.body ? init.body.toString() : '';
        const params = new URLSearchParams(bodyText);

        // Instagram Step 1: Create Container
        if (u.includes('/17841400000999999/media') && !u.includes('media_publish')) {
          metaTrace.push('IG_CREATE_CONTAINER');
          const imageUrl = params.get('image_url') || '';
          assert.ok(imageUrl.startsWith(`${baseUrl}/api/media/signed/${igFlyerId}`), `Unexpected image_url: ${imageUrl}`);
          assert.ok(imageUrl.includes('fmt=jpeg'), 'Instagram signed media URL must request JPEG format');

          // Simulate Meta's crawler downloading the signed URL WITHOUT any cookies!
          const mediaRes = await fetch(imageUrl);
          assert.equal(mediaRes.status, 200);
          assert.equal(mediaRes.headers.get('content-type'), 'image/jpeg');
          assert.equal(mediaRes.headers.get('cross-origin-resource-policy'), 'cross-origin');
          const jpegBuf = Buffer.from(await mediaRes.arrayBuffer());
          assert.equal(jpegBuf[0], 0xff, 'Transcoded image must start with JPEG SOI marker 0xFF');
          assert.equal(jpegBuf[1], 0xd8, 'Transcoded image must start with JPEG SOI marker 0xD8');
          signedJpegBytesVerified = true;

          // Verify tampered signature is strictly rejected with 403
          const badRes = await fetch(`${imageUrl}tampered`);
          assert.equal(badRes.status, 403);

          return mockJson({ id: 'ig_container_9001' });
        }

        // Instagram Step 2: Check Container Status (IN_PROGRESS -> FINISHED)
        if (u.includes('/ig_container_9001?fields=status_code')) {
          igStatusPollCount += 1;
          metaTrace.push(`IG_STATUS_POLL_${igStatusPollCount}`);
          return mockJson({ status_code: igStatusPollCount === 1 ? 'IN_PROGRESS' : 'FINISHED' });
        }

        // Instagram Step 3: Publish Container
        if (u.includes('/17841400000999999/media_publish')) {
          metaTrace.push('IG_MEDIA_PUBLISH');
          assert.equal(params.get('creation_id'), 'ig_container_9001');
          return mockJson({ id: 'ig_media_777001' });
        }

        // Instagram Step 4: Permalink Lookup
        if (u.includes('/ig_media_777001?fields=id,permalink')) {
          metaTrace.push('IG_PERMALINK');
          return mockJson({
            id: 'ig_media_777001',
            permalink: 'https://www.instagram.com/p/C_telford_test_777/',
          });
        }

        // Facebook Photo Publish
        if (u.includes('/fb_test_loveworld_telford/photos')) {
          metaTrace.push('FB_PHOTOS_PUBLISH');
          const photoUrl = params.get('url') || '';
          assert.ok(photoUrl.startsWith(`${baseUrl}/api/media/signed/${igFlyerId}`));
          const dl = await fetch(photoUrl);
          assert.equal(dl.status, 200);
          fbPhotoSignedVerified = true;
          return mockJson({ id: 'fb_photo_101', post_id: 'fb_test_loveworld_telford_99002' });
        }

        if (u.includes('/fb_test_loveworld_telford_99002?fields=permalink_url')) {
          metaTrace.push('FB_PERMALINK');
          return mockJson({
            permalink_url: 'https://www.facebook.com/loveworldtelford.test/posts/99002',
          });
        }

        throw new Error(`Unexpected worker fetch URL: ${u}`);
      });

      // Run REAL worker poll cycle with REAL dispatchToLiveProvider (no stubbed dispatcher!)
      const pollResult = await runSinglePollCycle(prisma, 'test-worker-meta-real', dispatchToLiveProvider);
      assert.equal(pollResult.claimedCount, 2);
      assert.equal(signedJpegBytesVerified, true);
      assert.equal(fbPhotoSignedVerified, true);
      assert.deepEqual(
        metaTrace.filter((s) => s.startsWith('IG_')),
        ['IG_CREATE_CONTAINER', 'IG_STATUS_POLL_1', 'IG_STATUS_POLL_2', 'IG_MEDIA_PUBLISH', 'IG_PERMALINK']
      );
      assert.deepEqual(
        metaTrace.filter((s) => s.startsWith('FB_')),
        ['FB_PHOTOS_PUBLISH', 'FB_PERMALINK']
      );

      const igPublished = await prisma.channelVariant.findUnique({ where: { id: igSingleVar.id } });
      assert.equal(igPublished?.status, 'PUBLISHED_AUTO');
      assert.ok(igPublished?.publishedAt);
      assert.equal(igPublished?.externalPostId, 'ig_media_777001');
      assert.equal(igPublished?.externalPostUrl, 'https://www.instagram.com/p/C_telford_test_777/');

      const fbPublished = await prisma.channelVariant.findUnique({ where: { id: fbPhotoVar.id } });
      assert.equal(fbPublished?.status, 'PUBLISHED_AUTO');
      assert.ok(fbPublished?.publishedAt);
      assert.equal(fbPublished?.externalPostId, 'fb_test_loveworld_telford_99002');
      assert.equal(fbPublished?.externalPostUrl, 'https://www.facebook.com/loveworldtelford.test/posts/99002');

      // 10C. Account disabled after scheduling -> worker cancels job AND transitions variant to FAILED (NEVER stranded as SCHEDULED!)
      const igDisabledCamp = await reqJson(baseUrl, adminJar, 'POST', `/api/workspaces/${lwWs.id}/campaigns`, {
        title: 'CE Telford Account Disabled Failure Sync Test',
        coreIdea: 'Ensure cancelled job transitions variant to FAILED with actionable detail.',
        variants: [
          {
            accountId: lwIgConnectedTest.id,
            platformId: 'INSTAGRAM',
            formatId: 'ig_carousel',
            headline: 'Disabled Account Check',
            caption: 'Should become FAILED when autoPublishEnabled is disabled before pickup.',
            hashtags: ['#LoveWorldTelford'],
            assetIds: [igFlyerId],
            scheduledFor: new Date(Date.now() - 30_000).toISOString(),
            submitForApproval: true,
          },
        ],
      });
      const igDisVarId = igDisabledCamp.json.variants[0].id;
      await reqJson(baseUrl, adminJar, 'POST', `/api/workspaces/${lwWs.id}/variants/${igDisVarId}/approve`);
      await reqJson(baseUrl, adminJar, 'POST', `/api/workspaces/${lwWs.id}/variants/${igDisVarId}/queue`);

      // Disable autoPublishEnabled on the account before worker runs
      await prisma.connectedAccount.update({
        where: { id: lwIgConnectedTest.id },
        data: { autoPublishEnabled: false },
      });
      await runSinglePollCycle(prisma, 'test-worker-meta-real', dispatchToLiveProvider);

      const snapAfterFail = await reqJson(baseUrl, adminJar, 'GET', `/api/workspaces/${lwWs.id}/snapshot`);
      const failedVar = snapAfterFail.json.variants.find((v: any) => v.id === igDisVarId);
      assert.equal(failedVar.status, 'FAILED');
      assert.equal(failedVar.lastErrorCode, 'ACCOUNT_NOT_ELIGIBLE');
      assert.ok(failedVar.queueHealth.actionableIssue.includes('Auto-publishing is disabled'));

      pass(
        'Auto-Publish E2E (IG Single-Image Signed PNG->JPEG + Container->Status->Publish->Permalink, FB Photo Flow & No Orphaned Scheduled)',
        'PNG transcoded to real JPEG (0xFF 0xD8, CORP cross-origin, tampered sig=403), IG container IN_PROGRESS->FINISHED->media_publish->permalink saved, FB /photos+permalink saved, multi-image IG blocked at /queue (409), disabled account synced variant to FAILED (never stuck Scheduled)'
      );

      // T11: Rupa Video Studio Complete Edit E2E (30s Vertical LoveWorld Telford Sunday Invitation MP4,
      // Change Opening Clip, Correct Caption, Replace Closing Card, Render MP4, Attach, Preview in Calendar & Dry-Run Publish)
      const { execFile } = await import('node:child_process');
      const { promisify } = await import('node:util');
      const cryptoMod = await import('node:crypto');
      const execFileAsync = promisify(execFile);
      const { resolveFfmpegBinaries, probeMediaFile } = await import('../server/videoStudioEngine.js');
      const { runSingleVideoRenderCycle } = await import('../worker/videoWorker.js');
      const { ffmpegPath } = resolveFfmpegBinaries();

      const sampleMediaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rupa-video-samples-'));
      try {
        const makeSampleMp4 = async (filePath: string, durationSec: number, color: string, freq: number) => {
          await execFileAsync(ffmpegPath, [
            '-y',
            '-f', 'lavfi', '-i', `color=c=${color}:s=540x960:d=${durationSec}:r=24`,
            '-f', 'lavfi', '-i', `sine=frequency=${freq}:duration=${durationSec}:sample_rate=44100`,
            '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
            '-c:a', 'aac', '-b:a', '96k', '-shortest',
            filePath,
          ]);
        };

        const spokenMp4Path = path.join(sampleMediaDir, 'pastor-sunday-invitation.mp4');
        const openClipAPath = path.join(sampleMediaDir, 'worship-opening-clip-a.mp4');
        const openClipBPath = path.join(sampleMediaDir, 'worship-opening-clip-b.mp4');
        const musicWavPath = path.join(sampleMediaDir, 'approved-worship-bed.wav');

        await makeSampleMp4(spokenMp4Path, 24, '0x1B2845', 330);
        await makeSampleMp4(openClipAPath, 5, '0x274060', 440);
        await makeSampleMp4(openClipBPath, 5, '0xEE4216', 520);
        await execFileAsync(ffmpegPath, [
          '-y',
          '-f', 'lavfi', '-i', 'sine=frequency=220:duration=8:sample_rate=44100',
          musicWavPath,
        ]);

        const closingCardPngBuf = await sharpModule({
          create: { width: 540, height: 960, channels: 4, background: { r: 20, g: 24, b: 36, alpha: 1 } },
        })
          .png()
          .toBuffer();

        const uploadLocalAsset = async (
          fileBuf: Buffer,
          fileName: string,
          mimeType: string,
          title: string,
          aspectRatio = '9:16'
        ) => {
          const fd = new FormData();
          fd.append('file', new Blob([fileBuf], { type: mimeType }), fileName);
          fd.append('title', title);
          fd.append('aspectRatio', aspectRatio);
          fd.append('hasLicensedAudio', 'true');
          const res = await reqJson(baseUrl, adminJar, 'POST', `/api/workspaces/${lwWs.id}/assets`, undefined, {
            formData: fd,
          });
          assert.equal(res.status, 201);
          return res.json.asset;
        };

        const spokenAsset = await uploadLocalAsset(
          fs.readFileSync(spokenMp4Path),
          'pastor-sunday-invitation.mp4',
          'video/mp4',
          'LoveWorld Telford Pastor Sunday Invitation'
        );
        const openAssetA = await uploadLocalAsset(
          fs.readFileSync(openClipAPath),
          'worship-opening-clip-a.mp4',
          'video/mp4',
          'Worship Opening Clip A'
        );
        const openAssetB = await uploadLocalAsset(
          fs.readFileSync(openClipBPath),
          'worship-opening-clip-b.mp4',
          'video/mp4',
          'Worship Opening Clip B (Replacement)'
        );
        const musicAsset = await uploadLocalAsset(
          fs.readFileSync(musicWavPath),
          'approved-worship-bed.wav',
          'audio/wav',
          'Approved Worship Instrumental Bed'
        );
        const closingGraphicAsset = await uploadLocalAsset(
          closingCardPngBuf,
          'sunday-closing-card-flyer.png',
          'image/png',
          'LoveWorld Telford Sunday Closing Card'
        );

        // Hash original uploaded video on disk before any Video Studio edits to prove non-destructive preservation
        const spokenDbRow = await prisma.contentAsset.findUnique({ where: { id: spokenAsset.id } });
        const origSpokenDiskPath = path.join(TEST_UPLOAD_DIR, path.basename(spokenDbRow!.storageKey));
        const origSpokenHashBefore = cryptoMod
          .createHash('sha256')
          .update(fs.readFileSync(origSpokenDiskPath))
          .digest('hex');

        // Pick an existing LoveWorld Telford monthly plan entry to link our Video Studio project
        const videoPlanEntry = week1Entries.find((e: any) => e.platformId === 'INSTAGRAM') || week1Entries[0];

        // 11A. Open Video Studio project linked to that monthly plan entry (on connected test IG account)
        const openVideoProj = await reqJson(
          baseUrl,
          adminJar,
          'POST',
          `/api/workspaces/${lwWs.id}/video-studio/projects`,
          {
            planEntryId: videoPlanEntry.id,
            accountId: lwIgConnectedTest.id,
            formatId: 'ig_reel',
            title: 'LoveWorld Telford 30s Sunday Invitation',
            targetDurationSec: 30,
          }
        );
        assert.equal(openVideoProj.status, 201);
        const videoProj = openVideoProj.json.project;
        assert.equal(videoProj.planEntryId, videoPlanEntry.id);

        // Ensure project targets connected test Instagram account for Reel auto-publish verification
        await prisma.videoStudioProject.update({
          where: { id: videoProj.id },
          data: { accountId: lwIgConnectedTest.id, platformId: 'INSTAGRAM', formatId: 'ig_reel' },
        });

        // 11B. Transcribe spoken footage with timestamps & contextual excerpt suggestions
        const transcribeRes = await reqJson(
          baseUrl,
          adminJar,
          'POST',
          `/api/workspaces/${lwWs.id}/video-studio/projects/${videoProj.id}/transcribe`,
          {
            assetId: spokenAsset.id,
            speakerName: 'Pastor LoveWorld Telford',
            spokenNotes:
              'Good morning Telford, you are warmly invited to Sunday Service!\nJoin us at 10:00 AM for uplifting worship and the Word.\nBring your family — children church is ready for every age.\nWe cannot wait to welcome you this Sunday at LoveWorld Telford.',
          }
        );
        assert.equal(transcribeRes.status, 200);
        assert.equal(transcribeRes.json.segments.length, 4);
        assert.ok(transcribeRes.json.segments.some((s: any) => s.suggestedExcerpt === true));

        // 11C. Assemble 30-second vertical rough cut using opening clip A, spoken clip & approved music
        const roughCutRes = await reqJson(
          baseUrl,
          adminJar,
          'POST',
          `/api/workspaces/${lwWs.id}/video-studio/projects/${videoProj.id}/rough-cut`,
          {
            targetDurationSec: 30,
            videoAssetIds: [spokenAsset.id, openAssetA.id],
            musicAssetId: musicAsset.id,
          }
        );
        assert.equal(roughCutRes.status, 200);
        const initialEdl = roughCutRes.json.project.editDecisionList;
        assert.ok(initialEdl.clips.length >= 2, 'Expected multi-clip rough cut');
        assert.equal(initialEdl.clips[0].assetId, openAssetA.id);
        assert.equal(initialEdl.audio.musicAssetId, musicAsset.id);

        // 11D. User edits: (1) change opening clip A -> B, (2) correct caption, (3) replace closing card with uploaded graphic, exact 30.0s!
        const editedEdl = {
          ...initialEdl,
          clips: [
            {
              ...initialEdl.clips[0],
              assetId: openAssetB.id,
              label: openAssetB.title,
              trimStartSec: 0,
              trimEndSec: 4,
            },
            {
              ...initialEdl.clips[1],
              assetId: spokenAsset.id,
              trimStartSec: 0,
              trimEndSec: 22,
            },
          ],
          captions: [
            {
              id: 'cap_1',
              startSec: 0.5,
              endSec: 8,
              text: 'Join LoveWorld Telford this Sunday at 10:00 AM!',
              yPositionPct: 72,
            },
            {
              id: 'cap_2',
              startSec: 8.5,
              endSec: 22,
              text: 'Worship, the Word, and warm fellowship for the whole family.',
              yPositionPct: 72,
            },
          ],
          closingCard: {
            ...initialEdl.closingCard,
            enabled: true,
            durationSec: 4, // 4s opening + 22s spoken + 4s closing = exact 30.0s!
            mode: 'custom_graphic',
            customCardAssetId: closingGraphicAsset.id,
          },
        };

        const saveEditRes = await reqJson(
          baseUrl,
          adminJar,
          'PATCH',
          `/api/workspaces/${lwWs.id}/video-studio/projects/${videoProj.id}`,
          {
            editDecisionList: editedEdl,
            reviewChecks: {
              transcriptReviewed: true,
              namesVerified: true,
              quotesInContext: true,
              eventDetailsConfirmed: true,
              notes: 'Verified Sunday 10:00 AM time and speaker quote.',
            },
          }
        );
        assert.equal(saveEditRes.status, 200);
        assert.equal(saveEditRes.json.project.editDecisionList.clips[0].assetId, openAssetB.id);
        assert.equal(
          saveEditRes.json.project.editDecisionList.captions[0].text,
          'Join LoveWorld Telford this Sunday at 10:00 AM!'
        );
        assert.equal(
          saveEditRes.json.project.editDecisionList.closingCard.customCardAssetId,
          closingGraphicAsset.id
        );

        // 11E. Queue background MP4 render job (separate queue from PublishJob!) and run video render worker
        const queueRenderRes = await reqJson(
          baseUrl,
          adminJar,
          'POST',
          `/api/workspaces/${lwWs.id}/video-studio/projects/${videoProj.id}/render`
        );
        assert.equal(queueRenderRes.status, 201);
        assert.equal(queueRenderRes.json.job.status, 'QUEUED');

        const renderCycle = await runSingleVideoRenderCycle(prisma, 'test-video-worker');
        assert.equal(renderCycle.claimed, true);
        assert.equal(renderCycle.finalStatus, 'SUCCEEDED');
        assert.ok(renderCycle.outputAssetId, 'Expected rendered MP4 ContentAsset ID');

        // Probe the rendered MP4 on disk & confirm exact 30s vertical 9:16 H.264/AAC output!
        const renderedDbRow = await prisma.contentAsset.findUnique({ where: { id: renderCycle.outputAssetId! } });
        assert.equal(renderedDbRow?.mediaType, 'VIDEO');
        assert.equal(renderedDbRow?.mimeType, 'video/mp4');
        const renderedDiskPath = path.join(TEST_UPLOAD_DIR, path.basename(renderedDbRow!.storageKey));
        const probedRender = await probeMediaFile(renderedDiskPath);
        assert.equal(probedRender.hasVideo, true);
        assert.equal(probedRender.hasAudio, true);
        assert.equal(probedRender.videoCodec, 'h264');
        assert.equal(probedRender.audioCodec, 'aac');
        assert.equal(probedRender.width, 540);
        assert.equal(probedRender.height, 960);
        assert.ok(
          probedRender.durationSec >= 29 && probedRender.durationSec <= 31,
          `Expected ~30s vertical MP4, got ${probedRender.durationSec}s`
        );

        // Confirm original uploaded footage was preserved byte-for-byte
        const origSpokenHashAfter = cryptoMod
          .createHash('sha256')
          .update(fs.readFileSync(origSpokenDiskPath))
          .digest('hex');
        assert.equal(origSpokenHashAfter, origSpokenHashBefore);

        // 11F. Attach finished 30s MP4 render to original planned post & preview playable MP4 from Calendar & Queue!
        const attachRes = await reqJson(
          baseUrl,
          adminJar,
          'POST',
          `/api/workspaces/${lwWs.id}/video-studio/projects/${videoProj.id}/attach`
        );
        assert.equal(attachRes.status, 201);
        const videoVariant = attachRes.json.variant;
        assert.equal(videoVariant.formatId, 'ig_reel');
        assert.deepEqual(videoVariant.assetIds, [renderCycle.outputAssetId]);

        // Verify Calendar & Queue snapshot exposes the attached MP4 and preview stream returns valid video/mp4 bytes
        const calSnapWithVideo = await reqJson(baseUrl, adminJar, 'GET', `/api/workspaces/${lwWs.id}/snapshot`);
        const calVideoVar = calSnapWithVideo.json.variants.find((v: any) => v.id === videoVariant.id);
        const calVideoAsset = calSnapWithVideo.json.assets.find((a: any) => a.id === renderCycle.outputAssetId);
        assert.ok(calVideoVar && calVideoAsset);
        const previewStreamRes = await fetch(`${baseUrl}${calVideoAsset.downloadUrl}`, {
          headers: { Cookie: adminJar.header() },
        });
        assert.equal(previewStreamRes.status, 200);
        assert.equal(previewStreamRes.headers.get('content-type'), 'video/mp4');
        const mp4Bytes = Buffer.from(await previewStreamRes.arrayBuffer());
        assert.ok(mp4Bytes.subarray(4, 8).toString('ascii') === 'ftyp', 'Streamed preview must be valid MP4');

        // 11G. Approve video post, then verify changing/re-attaching a new render revokes approval!
        await prisma.connectedAccount.update({
          where: { id: lwIgConnectedTest.id },
          data: { autoPublishEnabled: true },
        });
        const approveVid1 = await reqJson(
          baseUrl,
          adminJar,
          'POST',
          `/api/workspaces/${lwWs.id}/variants/${videoVariant.id}/approve`
        );
        assert.equal(approveVid1.status, 200);
        assert.equal(approveVid1.json.variant.encifApproved, true);

        // Re-render v2 and re-attach -> MUST revoke prior approval automatically!
        await reqJson(baseUrl, adminJar, 'POST', `/api/workspaces/${lwWs.id}/video-studio/projects/${videoProj.id}/render`);
        const renderCycle2 = await runSingleVideoRenderCycle(prisma, 'test-video-worker');
        assert.equal(renderCycle2.finalStatus, 'SUCCEEDED');
        const attachV2 = await reqJson(
          baseUrl,
          adminJar,
          'POST',
          `/api/workspaces/${lwWs.id}/video-studio/projects/${videoProj.id}/attach`
        );
        assert.equal(attachV2.status, 201);
        assert.equal(attachV2.json.approvalRevoked, true);
        assert.equal(attachV2.json.variant.encifApproved, false);
        assert.equal(attachV2.json.variant.contentVersion, 2);

        // Fresh ENCIF approval for v2 -> Queue on test Instagram account -> Dispatch Reel through REAL Meta worker flow!
        const approveVid2 = await reqJson(
          baseUrl,
          adminJar,
          'POST',
          `/api/workspaces/${lwWs.id}/variants/${videoVariant.id}/approve`
        );
        assert.equal(approveVid2.status, 200);

        const queueVidRes = await reqJson(
          baseUrl,
          adminJar,
          'POST',
          `/api/workspaces/${lwWs.id}/variants/${videoVariant.id}/queue`,
          { scheduledFor: new Date(Date.now() - 30_000).toISOString() }
        );
        assert.equal(queueVidRes.status, 201);

        let reelVideoDownloadVerified = false;
        setWorkerFetchForTests(async (input, init) => {
          const u = String(input);
          const bodyParams = new URLSearchParams(init?.body ? init.body.toString() : '');
          if (u.includes('/17841400000999999/media') && !u.includes('media_publish')) {
            assert.equal(bodyParams.get('media_type'), 'REELS');
            const vidUrl = bodyParams.get('video_url') || '';
            assert.ok(vidUrl.startsWith(`${baseUrl}/api/media/signed/${renderCycle2.outputAssetId}`));
            const dl = await fetch(vidUrl);
            assert.equal(dl.status, 200);
            assert.equal(dl.headers.get('content-type'), 'video/mp4');
            reelVideoDownloadVerified = true;
            return mockJson({ id: 'ig_reel_container_505' });
          }
          if (u.includes('/ig_reel_container_505?fields=status_code')) {
            return mockJson({ status_code: 'FINISHED' });
          }
          if (u.includes('/17841400000999999/media_publish')) {
            assert.equal(bodyParams.get('creation_id'), 'ig_reel_container_505');
            return mockJson({ id: 'ig_reel_media_808' });
          }
          if (u.includes('/ig_reel_media_808?fields=id,permalink')) {
            return mockJson({ id: 'ig_reel_media_808', permalink: 'https://www.instagram.com/reel/C_telford_30s/' });
          }
          throw new Error(`Unexpected Reel fetch URL: ${u}`);
        });

        await runSinglePollCycle(prisma, 'test-worker-reel-real', dispatchToLiveProvider);
        assert.equal(reelVideoDownloadVerified, true);

        const publishedReel = await prisma.channelVariant.findUnique({ where: { id: videoVariant.id } });
        assert.equal(publishedReel?.status, 'PUBLISHED_AUTO');
        assert.ok(publishedReel?.publishedAt);
        assert.equal(publishedReel?.externalPostId, 'ig_reel_media_808');
        assert.equal(publishedReel?.externalPostUrl, 'https://www.instagram.com/reel/C_telford_30s/');

        pass(
          'Video Studio Complete Edit E2E (30s Vertical LoveWorld Telford MP4, Opening Swap, Caption Fix, Closing Card Swap, Background Render, Calendar Preview & Reel Dry-Run Publish)',
          `Rendered real ${probedRender.width}x${probedRender.height} ${probedRender.durationSec}s H.264/AAC MP4 (${Math.round(
            mp4Bytes.length / 1024
          )}KB), original footage SHA-256 untouched, Calendar video/mp4 preview verified, v2 re-render revoked approval, test IG Reel auto-published with permalink`
        );
      } finally {
        try {
          fs.rmSync(sampleMediaDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 });
        } catch {
          // ignore
        }
      }

      // T12: Cloudflare R2 Persistent Storage E2E (Private Bucket, JPEG Upload, Content Bank Open,
      // Simulated Redeploy with Wiped Local Disk, Publishing Worker Short-Lived Presigned Read & Local-to-R2 Migration)
      const httpMod = await import('node:http');
      const { migrateLocalAssetsToR2 } = await import('../server/scripts/migrateMediaToR2.js');

      const r2Store = new Map<string, { body: Buffer; contentType: string }>();
      let failR2Deletes = false;
      const r2Server = httpMod.createServer((req, res) => {
        const parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
        const keyPath = decodeURIComponent(parsedUrl.pathname.replace(/^\/+/, ''));
        const hasSigV4Header = Boolean(req.headers.authorization?.includes('AWS4-HMAC-SHA256'));
        const hasPresignedQuery =
          Boolean(parsedUrl.searchParams.get('X-Amz-Signature')) &&
          Boolean(parsedUrl.searchParams.get('X-Amz-Expires'));

        // Enforce private bucket strictly: reject anonymous unsigned reads/writes with 403!
        if (!hasSigV4Header && !hasPresignedQuery) {
          res.writeHead(403, { 'Content-Type': 'application/xml' });
          res.end('<Error><Code>AccessDenied</Code></Error>');
          return;
        }

        if (req.method === 'PUT') {
          const chunks: Buffer[] = [];
          req.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
          req.on('end', () => {
            const body = Buffer.concat(chunks);
            r2Store.set(keyPath, {
              body,
              contentType: String(req.headers['content-type'] || 'application/octet-stream'),
            });
            res.writeHead(200, { ETag: '"test-etag"' });
            res.end();
          });
          return;
        }

        if (req.method === 'HEAD') {
          const item = r2Store.get(keyPath);
          if (!item) {
            res.writeHead(404);
            res.end();
            return;
          }
          res.writeHead(200, {
            'Content-Type': item.contentType,
            'Content-Length': String(item.body.length),
          });
          res.end();
          return;
        }

        if (req.method === 'GET') {
          const item = r2Store.get(keyPath);
          if (!item) {
            res.writeHead(404, { 'Content-Type': 'application/xml' });
            res.end('<Error><Code>NoSuchKey</Code></Error>');
            return;
          }
          const respCt = parsedUrl.searchParams.get('response-content-type') || item.contentType;
          res.writeHead(200, {
            'Content-Type': respCt,
            'Content-Length': String(item.body.length),
          });
          res.end(item.body);
          return;
        }

        if (req.method === 'DELETE') {
          if (failR2Deletes) {
            res.writeHead(403, { 'Content-Type': 'application/xml' });
            res.end('<Error><Code>AccessDenied</Code><Message>Simulated R2 delete permission error</Message></Error>');
            return;
          }
          r2Store.delete(keyPath);
          res.writeHead(204);
          res.end();
          return;
        }

        res.writeHead(405);
        res.end();
      });

      await new Promise<void>((resolve) => r2Server.listen(0, '127.0.0.1', () => resolve()));
      const r2Addr = r2Server.address() as { port: number };
      const r2Endpoint = `http://127.0.0.1:${r2Addr.port}`;

      const prevR2Env = {
        STORAGE_BACKEND: process.env.STORAGE_BACKEND,
        R2_ENDPOINT: process.env.R2_ENDPOINT,
        R2_BUCKET: process.env.R2_BUCKET,
        R2_ACCESS_KEY_ID: process.env.R2_ACCESS_KEY_ID,
        R2_SECRET_ACCESS_KEY: process.env.R2_SECRET_ACCESS_KEY,
        R2_REGION: process.env.R2_REGION,
      };

      process.env.STORAGE_BACKEND = 'r2';
      process.env.R2_ENDPOINT = r2Endpoint;
      process.env.R2_BUCKET = 'rupa-media-private';
      process.env.R2_ACCESS_KEY_ID = 'test-r2-access-key';
      process.env.R2_SECRET_ACCESS_KEY = 'test-r2-secret-key';
      process.env.R2_REGION = 'auto';

      let redeployedServer: ReturnType<import('express').Express['listen']> | null = null;
      try {
        // 12A. Upload a real JPEG to LoveWorld Telford Content Bank -> stored in private R2
        const jpegBytes = await sharpModule({
          create: { width: 120, height: 150, channels: 3, background: { r: 238, g: 66, b: 22 } },
        })
          .jpeg({ quality: 92 })
          .toBuffer();
        const jpegSha256 = cryptoMod.createHash('sha256').update(jpegBytes).digest('hex');

        const r2Fd = new FormData();
        r2Fd.append('file', new Blob([jpegBytes], { type: 'image/jpeg' }), 'sunday-flyer-r2.jpg');
        r2Fd.append('title', 'R2 Persistent Sunday JPEG');
        const r2Upload = await reqJson(baseUrl, adminJar, 'POST', `/api/workspaces/${lwWs.id}/assets`, undefined, {
          formData: r2Fd,
        });
        assert.equal(r2Upload.status, 201);
        const r2Asset = r2Upload.json.asset;
        assert.equal(r2Asset.storageBackend, 'R2');
        assert.equal(r2Asset.storageStatus, 'AVAILABLE');
        assert.ok(r2Asset.storageKey.startsWith(`workspaces/${lwWs.id}/content-bank/`));

        // Verify bucket is genuinely private (anonymous GET returns 403)
        const anonR2 = await fetch(`${r2Endpoint}/rupa-media-private/${r2Asset.storageKey}`);
        assert.equal(anonR2.status, 403);

        // 12B. Open JPEG in Content Bank (authorized member=200 exact bytes; non-member=403)
        const cbOpen1 = await fetch(`${baseUrl}/api/media/${r2Asset.id}/file`, {
          headers: { Cookie: adminJar.header() },
        });
        assert.equal(cbOpen1.status, 200);
        assert.equal(cbOpen1.headers.get('content-type'), 'image/jpeg');
        const open1Sha = cryptoMod.createHash('sha256').update(Buffer.from(await cbOpen1.arrayBuffer())).digest('hex');
        assert.equal(open1Sha, jpegSha256);

        const cbCrossTenant = await fetch(`${baseUrl}/api/media/${r2Asset.id}/file`, {
          headers: { Cookie: reviewerJar.header() },
        });
        assert.equal(cbCrossTenant.status, 403);

        // 12C. Simulate container REDEPLOY: wipe ephemeral local UPLOAD_DIR & start brand-new Express server!
        fs.rmSync(TEST_UPLOAD_DIR, { recursive: true, force: true });
        fs.mkdirSync(TEST_UPLOAD_DIR, { recursive: true });

        const freshApp = createApp();
        redeployedServer = await new Promise<ReturnType<typeof freshApp.listen>>((resolve) => {
          const s = freshApp.listen(0, '127.0.0.1', () => resolve(s));
        });
        const redeployedPort = (redeployedServer.address() as { port: number }).port;
        const redeployedUrl = `http://127.0.0.1:${redeployedPort}`;

        // Verify /api/readyz reports active R2 storage cleanly without leaking keys
        const readyAfterRedeploy = await reqJson(redeployedUrl, null, 'GET', '/api/readyz');
        assert.equal(readyAfterRedeploy.status, 200);
        assert.equal(readyAfterRedeploy.json.storage.activeBackend, 'R2');
        assert.equal(readyAfterRedeploy.json.storage.bucket, 'rupa-media-private');
        assert.ok(!JSON.stringify(readyAfterRedeploy.json).includes('test-r2-secret-key'));

        // Open the exact same JPEG again after redeploy!
        const cbOpenAfterRedeploy = await fetch(`${redeployedUrl}/api/media/${r2Asset.id}/file`, {
          headers: { Cookie: adminJar.header() },
        });
        assert.equal(cbOpenAfterRedeploy.status, 200);
        assert.equal(cbOpenAfterRedeploy.headers.get('content-type'), 'image/jpeg');
        const open2Sha = cryptoMod
          .createHash('sha256')
          .update(Buffer.from(await cbOpenAfterRedeploy.arrayBuffer()))
          .digest('hex');
        assert.equal(open2Sha, jpegSha256);

        // 12D. Verify fresh R2 presigned URL directly (unauthenticated GET -> 200 image/jpeg + JPEG SOI),
        // AND confirm Publishing Worker routes Instagram Single Image native R2 JPEGs through Rupa's signed
        // HTTPS media endpoint (/api/media/signed/:assetId/image.jpg) while keeping R2 strictly private!
        const { createPresignedR2GetUrl } = await import('../server/mediaStorage.js');
        const directR2Signed = await createPresignedR2GetUrl({
          storageKey: r2Asset.storageKey,
          expiresInSeconds: 900,
        });
        assert.equal(directR2Signed.ok, true);
        if (!directR2Signed.ok) throw new Error(directR2Signed.errorMessage);
        const directR2SignedUrl = directR2Signed.url;
        assert.ok(directR2SignedUrl.includes('X-Amz-Signature='), 'Fresh R2 URL must be SigV4 signed');
        assert.ok(directR2SignedUrl.includes('X-Amz-Expires=900'), 'Fresh R2 URL must be short-lived (900s)');
        const directR2Get = await fetch(directR2SignedUrl);
        assert.equal(directR2Get.status, 200);
        assert.equal(directR2Get.headers.get('content-type'), 'image/jpeg');
        const directR2Buf = Buffer.from(await directR2Get.arrayBuffer());
        assert.equal(directR2Buf[0], 0xff, 'Direct R2 GET must return valid JPEG SOI (0xFF)');
        assert.equal(directR2Buf[1], 0xd8, 'Direct R2 GET must return valid JPEG SOI (0xD8)');
        assert.equal(
          cryptoMod.createHash('sha256').update(directR2Buf).digest('hex'),
          jpegSha256
        );

        const prevAppUrlForR2 = process.env.APP_URL;
        process.env.APP_URL = redeployedUrl;
        try {
          const r2Camp = await reqJson(redeployedUrl, adminJar, 'POST', `/api/workspaces/${lwWs.id}/campaigns`, {
            title: 'R2 Redeploy Persistence Single-Image Publish Check',
            coreIdea: 'Verify worker delivers persistent private R2 JPEG to Instagram via Rupa signed endpoint.',
            variants: [
              {
                accountId: lwIgConnectedTest.id,
                platformId: 'INSTAGRAM',
                formatId: 'ig_single_image',
                headline: 'R2 Persistent Single Image Flyer',
                caption: 'Uploaded before redeploy, delivered via Rupa signed HTTPS endpoint from private R2!',
                hashtags: ['#LoveWorldTelford'],
                assetIds: [r2Asset.id],
                scheduledFor: new Date(Date.now() - 30_000).toISOString(),
                submitForApproval: true,
              },
            ],
          });
          assert.equal(r2Camp.status, 201);
          const r2VarId = r2Camp.json.variants[0].id;
          await reqJson(redeployedUrl, adminJar, 'POST', `/api/workspaces/${lwWs.id}/variants/${r2VarId}/approve`);
          const r2Queue = await reqJson(redeployedUrl, adminJar, 'POST', `/api/workspaces/${lwWs.id}/variants/${r2VarId}/queue`);
          assert.equal(r2Queue.status, 201);

          let rupaSignedProxyVerified = false;
          setWorkerFetchForTests(async (input, init) => {
            const u = String(input);
            const bodyParams = new URLSearchParams(init?.body ? init.body.toString() : '');
            if (u.includes('/17841400000999999/media') && !u.includes('media_publish')) {
              const imgUrl = bodyParams.get('image_url') || '';
              assert.ok(
                imgUrl.startsWith(`${redeployedUrl}/api/media/signed/${r2Asset.id}/image.jpg?`),
                `Expected Rupa signed HTTPS media proxy URL with .jpg path, got ${imgUrl}`
              );
              assert.ok(imgUrl.includes('fmt=jpeg') && imgUrl.includes('sig='));

              // Meta crawlers issue unauthenticated HEAD & GET without cookies — verify both return 200 image/jpeg!
              const headCheck = await fetch(imgUrl, { method: 'HEAD' });
              assert.equal(headCheck.status, 200);
              assert.equal(headCheck.headers.get('content-type'), 'image/jpeg');
              assert.equal(headCheck.headers.get('cross-origin-resource-policy'), 'cross-origin');

              const dl = await fetch(imgUrl);
              assert.equal(dl.status, 200);
              assert.equal(dl.headers.get('content-type'), 'image/jpeg');
              const dlBuf = Buffer.from(await dl.arrayBuffer());
              assert.equal(dlBuf[0], 0xff);
              assert.equal(dlBuf[1], 0xd8);
              assert.equal(dlBuf[dlBuf.length - 2], 0xff);
              assert.equal(dlBuf[dlBuf.length - 1], 0xd9);
              assert.ok(dlBuf.length > 100, 'Normalized baseline JPEG bytes must be non-empty');
              rupaSignedProxyVerified = true;
              return mockJson({ id: 'ig_r2_container_1' });
            }
            if (u.includes('/ig_r2_container_1?fields=status_code')) {
              return mockJson({ status_code: 'FINISHED' });
            }
            if (u.includes('/17841400000999999/media_publish')) {
              return mockJson({ id: 'ig_r2_media_1' });
            }
            if (u.includes('/ig_r2_media_1?fields=id,permalink')) {
              return mockJson({ id: 'ig_r2_media_1', permalink: 'https://www.instagram.com/p/C_r2_verified/' });
            }
            throw new Error(`Unexpected R2 worker fetch URL: ${u}`);
          });

          await runSinglePollCycle(prisma, 'test-worker-r2', dispatchToLiveProvider);
          assert.equal(rupaSignedProxyVerified, true);
          const r2Published = await prisma.channelVariant.findUnique({ where: { id: r2VarId } });
          assert.equal(r2Published?.status, 'PUBLISHED_AUTO');
          assert.equal(r2Published?.externalPostId, 'ig_r2_media_1');
          assert.equal(r2Published?.externalPostUrl, 'https://www.instagram.com/p/C_r2_verified/');

          // T14: Verify Meta 9004 friendly message ("Instagram couldn’t download the image") & signed URL redaction
          // for BOTH newly saved errors and previously stored legacy DB errors when displayed!
          const fail9004Camp = await reqJson(redeployedUrl, adminJar, 'POST', `/api/workspaces/${lwWs.id}/campaigns`, {
            title: 'Instagram 9004 Error Sanitization Check',
            coreIdea: 'Verify Meta 9004 returns friendly message and redacts signed URLs.',
            variants: [
              {
                accountId: lwIgConnectedTest.id,
                platformId: 'INSTAGRAM',
                formatId: 'ig_single_image',
                headline: 'IG 9004 Sanitization Test',
                caption: 'Testing friendly 9004 wording and signed URL redaction.',
                hashtags: [],
                assetIds: [r2Asset.id],
                scheduledFor: new Date(Date.now() - 30_000).toISOString(),
                submitForApproval: true,
              },
            ],
          });
          assert.equal(fail9004Camp.status, 201);
          const fail9004VarId = fail9004Camp.json.variants[0].id;
          await reqJson(redeployedUrl, adminJar, 'POST', `/api/workspaces/${lwWs.id}/variants/${fail9004VarId}/approve`);
          await reqJson(redeployedUrl, adminJar, 'POST', `/api/workspaces/${lwWs.id}/variants/${fail9004VarId}/queue`);

          setWorkerFetchForTests(async (input) => {
            const u = String(input);
            if (u.includes('/17841400000999999/media')) {
              return new Response(
                JSON.stringify({
                  error: {
                    code: 9004,
                    message:
                      'Only photo or video can be accepted as media type https://dd5b2.r2.cloudflarestorage.com/rupa/workspaces/test.jpg?X-Amz-Signature=supersecretsig123&X-Amz-Credential=key',
                  },
                }),
                { status: 400, headers: { 'Content-Type': 'application/json' } }
              );
            }
            throw new Error(`Unexpected 9004 mock URL: ${u}`);
          });

          await runSinglePollCycle(prisma, 'test-worker-9004', dispatchToLiveProvider);
          const failed9004Var = await prisma.channelVariant.findUnique({ where: { id: fail9004VarId } });
          assert.equal(failed9004Var?.status, 'FAILED');
          assert.equal(failed9004Var?.lastErrorCode, 'META_9004');
          assert.equal(failed9004Var?.lastErrorDetail, 'Instagram couldn’t download the image');
          const failed9004Job = await prisma.publishJob.findFirst({
            where: { variantId: fail9004VarId },
            orderBy: { createdAt: 'desc' },
          });
          assert.equal(failed9004Job?.lastErrorMessage, 'Instagram couldn’t download the image');

          // Simulate previously stored legacy DB errors containing raw Meta 9004 + R2/Rupa signed URLs
          await prisma.channelVariant.update({
            where: { id: fail9004VarId },
            data: {
              lastErrorCode: 'META_9004',
              lastErrorDetail:
                'Only photo or video can be accepted as media type: https://dd5b2.r2.cloudflarestorage.com/rupa/legacy.jpg?X-Amz-Signature=legacy_secret_r2_sig (Meta code 9004)',
            },
          });
          await prisma.publishJob.update({
            where: { id: failed9004Job!.id },
            data: {
              lastErrorCode: 'META_9004',
              lastErrorMessage:
                'Only photo or video can be accepted as media type: https://dd5b2.r2.cloudflarestorage.com/rupa/legacy.jpg?X-Amz-Signature=legacy_secret_r2_sig (Meta code 9004)',
            },
          });
          // Also inject a non-9004 previously stored Facebook error with a Rupa signed URL to confirm URL redaction
          const legacyFbJob = await prisma.publishJob.create({
            data: {
              workspaceId: lwWs.id,
              variantId: lwFbScheduled.id,
              accountId: lwFbTestAcc.id,
              platformId: 'FACEBOOK',
              expectedContentVersion: 1,
              idempotencyKey: `legacy-redact-test-${Date.now()}`,
              scheduledFor: new Date(),
              nextAttemptAt: new Date(),
              status: 'FAILED',
              lastErrorCode: 'META_100',
              lastErrorMessage:
                'Graph rejected image at https://rupa.encif.com/api/media/signed/asset123/image.jpg?exp=1799999999&fmt=jpeg&sig=legacy_secret_rupa_sig',
            },
          });

          const sanitizedSnap = await reqJson(redeployedUrl, adminJar, 'GET', `/api/workspaces/${lwWs.id}/snapshot`);
          assert.equal(sanitizedSnap.status, 200);
          const snapBodyText = JSON.stringify(sanitizedSnap.json);
          assert.ok(!snapBodyText.includes('legacy_secret_r2_sig'), 'Snapshot must redact stored R2 signed URLs');
          assert.ok(!snapBodyText.includes('legacy_secret_rupa_sig'), 'Snapshot must redact stored Rupa signed URLs');
          assert.ok(!snapBodyText.includes('supersecretsig123'), 'Snapshot must never contain new signed URLs');
          assert.ok(!snapBodyText.includes('X-Amz-Signature'), 'Snapshot must never expose X-Amz-Signature');

          const snap9004Var = sanitizedSnap.json.variants.find((v: any) => v.id === fail9004VarId);
          assert.equal(snap9004Var.lastErrorDetail, 'Instagram couldn’t download the image');
          assert.equal(snap9004Var.queueHealth.actionableIssue, 'Instagram couldn’t download the image');
          assert.equal(snap9004Var.queueHealth.latestJobErrorMessage, 'Instagram couldn’t download the image');

          const snapFbJob = sanitizedSnap.json.publishJobs.find((j: any) => j.id === legacyFbJob.id);
          assert.ok(snapFbJob.lastErrorMessage.includes('[redacted media URL]'));
          assert.ok(!snapFbJob.lastErrorMessage.includes('legacy_secret_rupa_sig'));

          pass(
            'Instagram Single-Image Signed Proxy Delivery, Meta 9004 Friendly Error & Stored Signed-URL Redaction',
            'Fresh R2 presigned GET=200 image/jpeg (0xFFD8) while bucket stayed 403 private; IG Single Image routed via /api/media/signed/:id/image.jpg (HEAD+GET=200 image/jpeg) and recorded externalPostId=ig_r2_media_1; Meta 9004 saved & displayed "Instagram couldn’t download the image"; previously stored R2 & Rupa signed URLs redacted from snapshot'
          );
        } finally {
          if (prevAppUrlForR2 === undefined) delete process.env.APP_URL;
          else process.env.APP_URL = prevAppUrlForR2;
        }

        // 12E. Verify Local-to-R2 Migration: migrates readable local files & flags missing files for replacement!
        fs.writeFileSync(path.join(TEST_UPLOAD_DIR, 'legacy-readable.jpg'), jpegBytes);
        const legacyReadable = await prisma.contentAsset.create({
          data: {
            workspaceId: lwWs.id,
            title: 'Legacy Readable Local Flyer',
            mediaType: 'IMAGE',
            aspectRatio: '4:5',
            resolution: '120x150',
            storageBackend: 'LOCAL',
            storageKey: 'legacy-readable.jpg',
            storageStatus: 'AVAILABLE',
            fileName: 'legacy-readable.jpg',
            mimeType: 'image/jpeg',
            sizeBytes: jpegBytes.length,
            tags: ['IMAGE'],
          },
        });
        const legacyMissing = await prisma.contentAsset.create({
          data: {
            workspaceId: lwWs.id,
            title: 'Legacy Missing Local Flyer',
            mediaType: 'IMAGE',
            aspectRatio: '4:5',
            resolution: '120x150',
            storageBackend: 'LOCAL',
            storageKey: 'gone-after-redeploy.jpg',
            storageStatus: 'AVAILABLE',
            fileName: 'gone-after-redeploy.jpg',
            mimeType: 'image/jpeg',
            sizeBytes: 1234,
            tags: ['IMAGE'],
          },
        });

        const migReport = await migrateLocalAssetsToR2(prisma);
        assert.ok(migReport.migratedToR2 >= 1);
        assert.ok(migReport.flaggedMissing >= 1);

        const afterMigReadable = await prisma.contentAsset.findUnique({ where: { id: legacyReadable.id } });
        assert.equal(afterMigReadable?.storageBackend, 'R2');
        assert.equal(afterMigReadable?.storageStatus, 'AVAILABLE');

        const afterMigMissing = await prisma.contentAsset.findUnique({ where: { id: legacyMissing.id } });
        assert.equal(afterMigMissing?.storageStatus, 'MISSING_REPLACEMENT_REQUIRED');

        // Replace missing file in place -> restores AVAILABLE in R2!
        const replaceFd = new FormData();
        replaceFd.append('file', new Blob([jpegBytes], { type: 'image/jpeg' }), 'replaced-flyer.jpg');
        const replaceRes = await reqJson(
          redeployedUrl,
          adminJar,
          'POST',
          `/api/workspaces/${lwWs.id}/assets/${legacyMissing.id}/replace`,
          undefined,
          { formData: replaceFd }
        );
        assert.equal(replaceRes.status, 200);
        assert.equal(replaceRes.json.asset.storageBackend, 'R2');
        assert.equal(replaceRes.json.asset.storageStatus, 'AVAILABLE');

        pass(
          'Cloudflare R2 Persistent Storage E2E (Private Bucket, JPEG Upload, Redeploy Survival, Presigned Worker Read & Local Migration)',
          'JPEG stored in private R2 (anon=403, cross-workspace=403), survived wiped local disk + fresh server redeploy with identical SHA-256, worker minted short-lived presigned R2 URL (X-Amz-Expires=900) & published IG post, migration moved readable local file to R2 & flagged missing file MISSING_REPLACEMENT_REQUIRED -> restored via /replace'
        );

        // T13: Content Bank Delete File E2E
        // 1) Duplicate LoveWorld Telford Invite entries: deleting #1 leaves #2 & its R2 file intact
        const inv1Fd = new FormData();
        inv1Fd.append('file', new Blob([jpegBytes], { type: 'image/jpeg' }), 'loveworld-telford-invite-1.jpg');
        inv1Fd.append('title', 'LoveWorld Telford Invite');
        const inv1Up = await reqJson(redeployedUrl, adminJar, 'POST', `/api/workspaces/${lwWs.id}/assets`, undefined, {
          formData: inv1Fd,
        });
        assert.equal(inv1Up.status, 201);
        const inv1 = inv1Up.json.asset;

        const inv2Fd = new FormData();
        inv2Fd.append('file', new Blob([jpegBytes], { type: 'image/jpeg' }), 'loveworld-telford-invite-2.jpg');
        inv2Fd.append('title', 'LoveWorld Telford Invite');
        const inv2Up = await reqJson(redeployedUrl, adminJar, 'POST', `/api/workspaces/${lwWs.id}/assets`, undefined, {
          formData: inv2Fd,
        });
        assert.equal(inv2Up.status, 201);
        const inv2 = inv2Up.json.asset;

        // Approve inv1 to confirm approved files can also be deleted when unused
        await reqJson(redeployedUrl, adminJar, 'PATCH', `/api/workspaces/${lwWs.id}/assets/${inv1.id}/approval`, {
          approvedByEncif: true,
        });

        // Cross-workspace user CANNOT delete LoveWorld Telford asset (403)
        const crossWsDel = await reqJson(
          redeployedUrl,
          reviewerJar,
          'DELETE',
          `/api/workspaces/${lwWs.id}/assets/${inv1.id}`
        );
        assert.equal(crossWsDel.status, 403);

        // Delete ONLY duplicate #1
        const delInv1 = await reqJson(
          redeployedUrl,
          adminJar,
          'DELETE',
          `/api/workspaces/${lwWs.id}/assets/${inv1.id}`
        );
        assert.equal(delInv1.status, 200);
        assert.equal(delInv1.json.deleted, true);
        assert.equal(delInv1.json.storageDeleted, true);
        assert.equal(r2Store.has(`rupa-media-private/${inv1.storageKey}`), false);

        // Entry #2 and its R2 file remain 100% intact after refresh!
        const snapAfterDel1 = await reqJson(redeployedUrl, adminJar, 'GET', `/api/workspaces/${lwWs.id}/snapshot`);
        assert.ok(!snapAfterDel1.json.assets.some((a: any) => a.id === inv1.id));
        assert.ok(snapAfterDel1.json.assets.some((a: any) => a.id === inv2.id));
        assert.equal(r2Store.has(`rupa-media-private/${inv2.storageKey}`), true);
        const inv2Open = await fetch(`${redeployedUrl}/api/media/${inv2.id}/file`, {
          headers: { Cookie: adminJar.header() },
        });
        assert.equal(inv2Open.status, 200);

        // 2) Shared-object preservation: clone DB row sharing inv2's exact R2 key -> deleting clone preserves R2 object!
        const sharedClone = await prisma.contentAsset.create({
          data: {
            workspaceId: lwWs.id,
            title: 'LoveWorld Telford Invite (Shared Key Copy)',
            mediaType: 'IMAGE',
            aspectRatio: '4:5',
            resolution: '120x150',
            storageBackend: 'R2',
            storageKey: inv2.storageKey,
            storageStatus: 'AVAILABLE',
            fileName: 'shared-copy.jpg',
            mimeType: 'image/jpeg',
            sizeBytes: jpegBytes.length,
            tags: ['IMAGE'],
          },
        });
        const delShared = await reqJson(
          redeployedUrl,
          adminJar,
          'DELETE',
          `/api/workspaces/${lwWs.id}/assets/${sharedClone.id}`
        );
        assert.equal(delShared.status, 200);
        assert.equal(delShared.json.sharedObjectPreserved, true);
        assert.equal(delShared.json.storageDeleted, false);
        assert.equal(r2Store.has(`rupa-media-private/${inv2.storageKey}`), true);

        // 3) Delete unused R2 object (inv2) -> storage failure keeps entry retriable, retry removes R2 object & card!
        failR2Deletes = true;
        const delInv2Fail = await reqJson(
          redeployedUrl,
          adminJar,
          'DELETE',
          `/api/workspaces/${lwWs.id}/assets/${inv2.id}`
        );
        failR2Deletes = false;
        assert.equal(delInv2Fail.status, 502);
        assert.equal(delInv2Fail.json.code, 'STORAGE_DELETE_FAILED');
        assert.equal(delInv2Fail.json.retriable, true);
        assert.ok(await prisma.contentAsset.findUnique({ where: { id: inv2.id } }));

        const delInv2Retry = await reqJson(
          redeployedUrl,
          adminJar,
          'DELETE',
          `/api/workspaces/${lwWs.id}/assets/${inv2.id}`
        );
        assert.equal(delInv2Retry.status, 200);
        assert.equal(delInv2Retry.json.storageDeleted, true);
        assert.equal(r2Store.has(`rupa-media-private/${inv2.storageKey}`), false);
        const snapAfterDel2 = await reqJson(redeployedUrl, adminJar, 'GET', `/api/workspaces/${lwWs.id}/snapshot`);
        assert.ok(!snapAfterDel2.json.assets.some((a: any) => a.id === inv2.id));

        // 4) Scheduled post attachment is protected (409 ASSET_IN_USE with link to affected scheduled post)
        const schedFd = new FormData();
        schedFd.append('file', new Blob([jpegBytes], { type: 'image/jpeg' }), 'scheduled-protected.jpg');
        schedFd.append('title', 'Scheduled Post Protected Flyer');
        const schedAssetUp = await reqJson(redeployedUrl, adminJar, 'POST', `/api/workspaces/${lwWs.id}/assets`, undefined, {
          formData: schedFd,
        });
        const schedAsset = schedAssetUp.json.asset;

        const schedCamp = await reqJson(redeployedUrl, adminJar, 'POST', `/api/workspaces/${lwWs.id}/campaigns`, {
          title: 'Protected Scheduled Campaign',
          coreIdea: 'Ensure scheduled attachment cannot be deleted.',
          variants: [
            {
              accountId: lwIgConnectedTest.id,
              platformId: 'INSTAGRAM',
              formatId: 'ig_carousel',
              headline: 'Sunday Scheduled Invite',
              caption: 'Protected by active scheduled job.',
              hashtags: ['#LoveWorldTelford'],
              assetIds: [schedAsset.id],
              scheduledFor: new Date(Date.now() + 7200_000).toISOString(),
              submitForApproval: true,
            },
          ],
        });
        const schedVarId = schedCamp.json.variants[0].id;
        await reqJson(redeployedUrl, adminJar, 'POST', `/api/workspaces/${lwWs.id}/variants/${schedVarId}/approve`);
        await reqJson(redeployedUrl, adminJar, 'POST', `/api/workspaces/${lwWs.id}/variants/${schedVarId}/queue`);

        const blockedDel = await reqJson(
          redeployedUrl,
          adminJar,
          'DELETE',
          `/api/workspaces/${lwWs.id}/assets/${schedAsset.id}`
        );
        assert.equal(blockedDel.status, 409);
        assert.equal(blockedDel.json.code, 'ASSET_IN_USE');
        assert.ok(
          blockedDel.json.references.some((r: any) => r.kind === 'variant' && r.id === schedVarId && r.status === 'SCHEDULED'),
          'Expected reference to scheduled variant in 409 response'
        );
        assert.equal(r2Store.has(`rupa-media-private/${schedAsset.storageKey}`), true);

        // 5) Stale entry with missing file can be removed cleanly (alreadyMissing=true)
        const staleEntry = await prisma.contentAsset.create({
          data: {
            workspaceId: lwWs.id,
            title: 'Stale Broken Preview Entry',
            mediaType: 'IMAGE',
            aspectRatio: '4:5',
            resolution: '1080x1350',
            storageBackend: 'R2',
            storageKey: `workspaces/${lwWs.id}/content-bank/2026/12/missing-object.jpg`,
            storageStatus: 'MISSING_REPLACEMENT_REQUIRED',
            fileName: 'missing-object.jpg',
            mimeType: 'image/jpeg',
            sizeBytes: 999,
            tags: ['IMAGE'],
          },
        });
        const staleDel = await reqJson(
          redeployedUrl,
          adminJar,
          'DELETE',
          `/api/workspaces/${lwWs.id}/assets/${staleEntry.id}`
        );
        assert.equal(staleDel.status, 200);
        assert.equal(staleDel.json.deleted, true);
        assert.equal(staleDel.json.alreadyMissing, true);
        assert.equal(await prisma.contentAsset.findUnique({ where: { id: staleEntry.id } }), null);

        // Also verify Client Reviewer inside ws1 cannot delete ws1 media (403)
        const ws1Assets = await prisma.contentAsset.findMany({ where: { workspaceId: ws1Id }, take: 1 });
        if (ws1Assets.length > 0) {
          const revSameWsDel = await reqJson(
            redeployedUrl,
            reviewerJar,
            'DELETE',
            `/api/workspaces/${ws1Id}/assets/${ws1Assets[0].id}`
          );
          assert.equal(revSameWsDel.status, 403);
        }

        pass(
          'Content Bank Delete File E2E (Duplicate Safety, Shared Key Preservation, Retriable R2 Delete, Scheduled Protection, Stale Cleanup & Cross-Workspace RBAC)',
          'Duplicate Invite #1 deleted while #2+R2 file intact, shared-key copy preserved R2 object, transient R2 503->502 kept entry retriable then retry deleted R2+DB, scheduled attachment blocked (409+variant link), stale missing entry removed (alreadyMissing=true), other-workspace & reviewer=403'
        );

        // T15: Live Analytics Sync E2E (Overview + Reports & Inbox, LoveWorld Telford Published IG & FB Posts,
        // Permission Denial + Reconnect Guidance, Confirmed Zero vs Dash, 30D vs All Filter, Double-Sync Idempotency & Separate Tracked Enquiries)
        const { setAnalyticsFetchForTests } = await import('../server/analyticsSync.js');
        const {
          computeRangeAnalytics,
          formatMetricValue,
          getSyncStatusDisplay,
        } = await import('../src/utils/analyticsMetrics.js');

        const lwAnalyticsWsRes = await reqJson(redeployedUrl, adminJar, 'POST', '/api/workspaces', {
          name: 'LoveWorld Telford Analytics QA',
          industry: 'Church & Community Ministry',
          timezone: 'Europe/London',
          tier: 'TIER_550',
        });
        assert.equal(lwAnalyticsWsRes.status, 201);
        const analyticsWsId = lwAnalyticsWsRes.json.workspace.id;

        const analyticsIgAcc = await prisma.connectedAccount.create({
          data: {
            workspaceId: analyticsWsId,
            platformId: 'INSTAGRAM',
            displayName: 'CE Telford Instagram',
            handle: '@cetelford',
            accountType: 'Instagram Professional',
            connected: true,
            verifiedLiveApi: true,
            connectionState: 'CONNECTED',
            publishingMode: 'AUTO_PUBLISH',
            externalAccountId: '17841400000777777',
            autoPublishEnabled: true,
            isTestAccount: true,
            // Initially missing `instagram_manage_insights`!
            grantedScopes: ['instagram_basic', 'pages_show_list', 'instagram_content_publish'],
            encryptedAccessToken: encryptSecret('test-ig-analytics-token'),
            tokenExpiresAt: new Date(Date.now() + 86400 * 1000),
          },
        });
        const analyticsFbAcc = await prisma.connectedAccount.create({
          data: {
            workspaceId: analyticsWsId,
            platformId: 'FACEBOOK',
            displayName: 'LoveWorld Telford Facebook',
            handle: '@loveworldtelford',
            accountType: 'Facebook Page',
            connected: true,
            verifiedLiveApi: true,
            connectionState: 'CONNECTED',
            publishingMode: 'AUTO_PUBLISH',
            externalAccountId: '1009988776655',
            autoPublishEnabled: true,
            isTestAccount: true,
            // Initially missing `read_insights`!
            grantedScopes: ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts'],
            encryptedAccessToken: encryptSecret('test-fb-analytics-token'),
            tokenExpiresAt: new Date(Date.now() + 86400 * 1000),
          },
        });

        const analyticsCamp = await prisma.campaignBrief.create({
          data: {
            workspaceId: analyticsWsId,
            title: 'LoveWorld Telford Sunday Services',
            objective: 'Community attendance',
            coreIdea: 'Sunday service invitations',
            targetAudience: 'Telford families',
            keyTakeaways: ['10:00 AM Sunday Service'],
            callToAction: 'Join us this Sunday',
            utmCampaign: 'lw_telford_sunday',
            createdBy: 'ENCIF Admin',
          },
        });

        const recentPublishedAt = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000); // 2 days ago (in 30D)
        const olderPublishedAt = new Date(Date.now() - 45 * 24 * 60 * 60 * 1000); // 45 days ago (only in ALL)

        const recentIgPost = await prisma.channelVariant.create({
          data: {
            campaignId: analyticsCamp.id,
            workspaceId: analyticsWsId,
            accountId: analyticsIgAcc.id,
            platformId: 'INSTAGRAM',
            formatId: 'ig_single_image',
            headline: 'Sunday Service Invitation — This Week',
            caption: 'Join LoveWorld Telford this Sunday at 10:00 AM!',
            hashtags: ['#LoveWorldTelford'],
            scheduledFor: recentPublishedAt,
            publishedAt: recentPublishedAt,
            status: 'PUBLISHED_AUTO',
            encifApproved: true,
            approvedVersion: 1,
            externalPostId: '18012345678900001',
            externalPostUrl: 'https://www.instagram.com/p/C_lw_telford_live/',
            idempotencyKey: `analytics-ig-${Date.now()}`,
          },
        });

        const olderFbPost = await prisma.channelVariant.create({
          data: {
            campaignId: analyticsCamp.id,
            workspaceId: analyticsWsId,
            accountId: analyticsFbAcc.id,
            platformId: 'FACEBOOK',
            formatId: 'fb_page_update',
            headline: 'Earlier Month Worship Recap',
            caption: 'Thank you for joining us last month!',
            hashtags: ['#LoveWorldTelford'],
            scheduledFor: olderPublishedAt,
            publishedAt: olderPublishedAt,
            status: 'PUBLISHED_AUTO',
            encifApproved: true,
            approvedVersion: 1,
            externalPostId: '1009988776655_998877665544',
            externalPostUrl: 'https://www.facebook.com/1009988776655/posts/998877665544',
            idempotencyKey: `analytics-fb-${Date.now()}`,
          },
        });

        // 15A. Before first sync -> Awaiting first sync, every unavailable metric shows dash ("—"), NOT zero
        const preSyncSnap = await reqJson(redeployedUrl, adminJar, 'GET', `/api/workspaces/${analyticsWsId}/snapshot`);
        assert.equal(preSyncSnap.status, 200);
        assert.equal(preSyncSnap.json.reportingStatus.syncStatus, 'AWAITING_FIRST_SYNC');
        assert.equal(getSyncStatusDisplay(preSyncSnap.json).label, 'Awaiting first sync');
        const pre30d = computeRangeAnalytics(preSyncSnap.json, '30D');
        assert.equal(formatMetricValue(pre30d.totalReach), '—');
        assert.equal(formatMetricValue(pre30d.totalViews), '—');
        assert.equal(formatMetricValue(pre30d.totalEngagement), '—');
        assert.equal(formatMetricValue(pre30d.totalClicks), '—');
        assert.equal(formatMetricValue(pre30d.totalEnquiries), '—');

        // Client Reviewer CANNOT trigger Sync Now (403)
        const revSyncDenied = await reqJson(
          redeployedUrl,
          reviewerJar,
          'POST',
          `/api/workspaces/${analyticsWsId}/analytics/sync`,
          {}
        );
        assert.equal(revSyncDenied.status, 403);

        try {
          // 15B. Provider denies insights access -> Sync failed + exact missing permissions + needsReconnect=true
          setAnalyticsFetchForTests(async (input) => {
            const u = String(input);
            if (u.includes('/18012345678900001?fields=')) {
              return mockJson({
                id: '18012345678900001',
                media_type: 'IMAGE',
                media_product_type: 'FEED',
                like_count: 17,
                comments_count: 0,
              });
            }
            if (u.includes('/18012345678900001/insights')) {
              return new Response(
                JSON.stringify({
                  error: {
                    code: 10,
                    message: '(#10) Application does not have permission for this action: requires instagram_manage_insights',
                  },
                }),
                { status: 400, headers: { 'Content-Type': 'application/json' } }
              );
            }
            if (u.includes('/1009988776655_998877665544?fields=')) {
              // Exact Meta Graph API error when querying comments.summary(true) without pages_read_user_content
              return new Response(
                JSON.stringify({
                  error: {
                    code: 10,
                    message:
                      "(#10) This endpoint requires the 'pages_read_user_content' permission or the 'Page Public Content Access' feature.",
                  },
                }),
                { status: 403, headers: { 'Content-Type': 'application/json' } }
              );
            }
            if (u.includes('/1009988776655_998877665544/insights')) {
              return new Response(
                JSON.stringify({
                  error: {
                    code: 200,
                    message: '(#200) Requires read_insights permission to read Page Post insights',
                  },
                }),
                { status: 403, headers: { 'Content-Type': 'application/json' } }
              );
            }
            throw new Error(`Unexpected analytics denial URL: ${u}`);
          });

          const deniedSync = await reqJson(
            redeployedUrl,
            adminJar,
            'POST',
            `/api/workspaces/${analyticsWsId}/analytics/sync`,
            {}
          );
          assert.equal(deniedSync.status, 200);
          assert.equal(deniedSync.json.status, 'FAILED');
          assert.equal(deniedSync.json.failedCount, 2);

          const deniedSnap = await reqJson(redeployedUrl, adminJar, 'GET', `/api/workspaces/${analyticsWsId}/snapshot`);
          assert.equal(deniedSnap.json.reportingStatus.syncStatus, 'FAILED');
          assert.equal(getSyncStatusDisplay(deniedSnap.json).label, 'Sync failed');
          const igPermIssue = deniedSnap.json.reportingStatus.permissionIssues.find(
            (p: any) => p.platformId === 'INSTAGRAM'
          );
          const fbPermIssue = deniedSnap.json.reportingStatus.permissionIssues.find(
            (p: any) => p.platformId === 'FACEBOOK'
          );
          assert.ok(igPermIssue?.missingPermissions.includes('instagram_manage_insights'));
          assert.equal(igPermIssue?.needsReconnect, true);
          assert.ok(fbPermIssue?.missingPermissions.includes('read_insights'));
          assert.ok(fbPermIssue?.missingPermissions.includes('pages_read_user_content'));
          assert.equal(fbPermIssue?.needsReconnect, true);

          // Failed sync must keep unavailable metrics as dash ("—"), never 0!
          const deniedComputed = computeRangeAnalytics(deniedSnap.json, 'ALL');
          assert.equal(formatMetricValue(deniedComputed.totalReach), '—');
          assert.equal(formatMetricValue(deniedComputed.totalEngagement), '—');

          // 15C. Verify Facebook Connect/Reconnect requests `pages_read_user_content` + `auth_type=rerequest`,
          // and verifies via `/debug_token` that the new Page token grants `pages_read_user_content` for the selected Page!
          const prevMetaId = process.env.META_APP_ID;
          const prevMetaSecret = process.env.META_APP_SECRET;
          process.env.META_APP_ID = 'test-meta-app-id';
          process.env.META_APP_SECRET = 'test-meta-app-secret';
          try {
            const fbReconnectStart = await reqJson(
              redeployedUrl,
              adminJar,
              'POST',
              `/api/workspaces/${analyticsWsId}/oauth/facebook/start`
            );
            assert.equal(fbReconnectStart.status, 200);
            const fbAuthParsed = new URL(fbReconnectStart.json.authorizeUrl);
            const requestedFbScopes = (fbAuthParsed.searchParams.get('scope') || '').split(',');
            assert.ok(
              requestedFbScopes.includes('pages_read_user_content'),
              `Facebook OAuth start must request pages_read_user_content, got ${requestedFbScopes}`
            );
            assert.ok(requestedFbScopes.includes('pages_read_engagement'));
            assert.ok(requestedFbScopes.includes('read_insights'));
            assert.equal(fbAuthParsed.searchParams.get('auth_type'), 'rerequest');

            const fbReconnectState = fbAuthParsed.searchParams.get('state')!;
            setOAuthFetchForTests(async (input) => {
              const u = String(input);
              if (u.includes('/oauth/access_token')) {
                return mockJson({ access_token: 'fb-reconnected-user-token', expires_in: 5184000 });
              }
              if (u.includes('/me/permissions')) {
                return mockJson({
                  data: [
                    { permission: 'pages_show_list', status: 'granted' },
                    { permission: 'pages_read_engagement', status: 'granted' },
                    { permission: 'pages_read_user_content', status: 'granted' },
                    { permission: 'pages_manage_posts', status: 'granted' },
                    { permission: 'read_insights', status: 'granted' },
                  ],
                });
              }
              if (u.includes('/me/accounts')) {
                return mockJson({
                  data: [
                    {
                      id: '1009988776655',
                      name: 'LoveWorld Telford Facebook',
                      username: 'loveworldtelford',
                      access_token: 'fb-reconnected-page-token-lw',
                    },
                    {
                      id: '999000111222',
                      name: 'Unselected Other Page',
                      username: 'otherpage',
                      access_token: 'fb-reconnected-page-token-other',
                    },
                  ],
                });
              }
              if (u.includes('/debug_token')) {
                const dbgUrl = new URL(u);
                const tok = dbgUrl.searchParams.get('input_token');
                const isLw = tok === 'fb-reconnected-page-token-lw';
                return mockJson({
                  data: {
                    is_valid: true,
                    type: 'PAGE',
                    profile_id: isLw ? '1009988776655' : '999000111222',
                    scopes: [
                      'pages_show_list',
                      'pages_read_engagement',
                      'pages_read_user_content',
                      'pages_manage_posts',
                      'read_insights',
                    ],
                    granular_scopes: [
                      // Only LoveWorld Telford Page (1009988776655) was granted pages_read_user_content!
                      { scope: 'pages_read_user_content', target_ids: ['1009988776655'] },
                      { scope: 'read_insights', target_ids: ['1009988776655'] },
                      { scope: 'pages_read_engagement', target_ids: ['1009988776655', '999000111222'] },
                    ],
                  },
                });
              }
              throw new Error(`Unexpected Facebook reconnect URL: ${u}`);
            });

            const fbCbRes = await fetch(
              `${redeployedUrl}/api/oauth/facebook/callback?code=fb-reconn-1&state=${encodeURIComponent(
                fbReconnectState
              )}`,
              { redirect: 'manual', headers: { Cookie: adminJar.header() } }
            );
            assert.equal(fbCbRes.status, 302);
            const fbSelToken = new URL(fbCbRes.headers.get('location') || '', redeployedUrl).searchParams.get(
              'oauthSelection'
            )!;

            const fbPending = await reqJson(redeployedUrl, adminJar, 'GET', `/api/oauth/pending/${fbSelToken}`);
            assert.equal(fbPending.status, 200);
            const lwCand = fbPending.json.candidates.find((c: any) => c.externalAccountId === '1009988776655');
            const otherCand = fbPending.json.candidates.find((c: any) => c.externalAccountId === '999000111222');
            assert.ok(
              lwCand.grantedScopes.includes('pages_read_user_content'),
              'Selected LoveWorld Telford Page must have verified pages_read_user_content scope'
            );
            assert.ok(
              !otherCand.grantedScopes.includes('pages_read_user_content'),
              'Other Page excluded by granular_scopes target_ids must NOT claim pages_read_user_content'
            );

            // Confirm LoveWorld Telford Page -> updates existing ConnectedAccount in place with verified scopes!
            const fbConfirm = await reqJson(
              redeployedUrl,
              adminJar,
              'POST',
              `/api/oauth/pending/${fbSelToken}/confirm`,
              { externalAccountId: '1009988776655' }
            );
            assert.equal(fbConfirm.status, 201);
            assert.equal(fbConfirm.json.account.id, analyticsFbAcc.id);
            assert.ok(fbConfirm.json.account.grantedScopes.includes('pages_read_user_content'));
            assert.equal(fbConfirm.json.account.insightsEligibility.eligibleForInsights, true);
            assert.deepEqual(fbConfirm.json.account.insightsEligibility.missingPermissions, []);
          } finally {
            setOAuthFetchForTests(null);
            if (prevMetaId === undefined) delete process.env.META_APP_ID;
            else process.env.META_APP_ID = prevMetaId;
            if (prevMetaSecret === undefined) delete process.env.META_APP_SECRET;
            else process.env.META_APP_SECRET = prevMetaSecret;
          }

          await prisma.connectedAccount.update({
            where: { id: analyticsIgAcc.id },
            data: {
              grantedScopes: [
                'instagram_basic',
                'pages_show_list',
                'instagram_content_publish',
                'instagram_manage_insights',
              ],
            },
          });

          let igInsightsCalls = 0;
          let fbInsightsCalls = 0;
          setAnalyticsFetchForTests(async (input) => {
            const u = String(input);
            // Assert deprecated Meta metrics are NEVER requested
            assert.ok(!u.includes('impressions'), `Deprecated impressions metric requested: ${u}`);
            assert.ok(!u.includes('post_clicks'), `Deprecated post_clicks metric requested: ${u}`);
            assert.ok(!u.includes('post_reactions_by_type_total'), `Deprecated reactions insights metric requested: ${u}`);

            if (u.includes('/18012345678900001?fields=')) {
              return mockJson({
                id: '18012345678900001',
                media_type: 'IMAGE',
                media_product_type: 'FEED',
                like_count: 17,
                comments_count: 0,
              });
            }
            if (u.includes('/18012345678900001/insights')) {
              igInsightsCalls += 1;
              return mockJson({
                data: [
                  { name: 'views', values: [{ value: 184 }] },
                  { name: 'reach', values: [{ value: 129 }] },
                  { name: 'likes', values: [{ value: 17 }] },
                  { name: 'comments', values: [{ value: 0 }] },
                  { name: 'shares', values: [{ value: 2 }] },
                  { name: 'saved', values: [{ value: 5 }] },
                  { name: 'total_interactions', values: [{ value: 24 }] },
                ],
              });
            }
            if (u.includes('/1009988776655_998877665544?fields=')) {
              return mockJson({
                id: '1009988776655_998877665544',
                reactions: { summary: { total_count: 0 } },
                comments: { summary: { total_count: 0 } },
              });
            }
            if (u.includes('/1009988776655_998877665544/insights')) {
              fbInsightsCalls += 1;
              return mockJson({
                data: [
                  { name: 'post_media_view', values: [{ value: 75 }] },
                  { name: 'post_total_media_view_unique', values: [{ value: 52 }] },
                ],
              });
            }
            throw new Error(`Unexpected live analytics URL: ${u}`);
          });

          const firstSync = await reqJson(
            redeployedUrl,
            adminJar,
            'POST',
            `/api/workspaces/${analyticsWsId}/analytics/sync`,
            {}
          );
          assert.equal(firstSync.status, 200);
          assert.equal(firstSync.json.status, 'SYNCED');
          assert.equal(firstSync.json.syncedCount, 2);
          assert.equal(firstSync.json.failedCount, 0);
          assert.equal(igInsightsCalls, 1);
          assert.equal(fbInsightsCalls, 1);

          // Simulate page refresh (fresh snapshot read) & verify BOTH 30D and ALL totals + confirmed 0 vs dash
          const syncedSnap1 = await reqJson(redeployedUrl, adminJar, 'GET', `/api/workspaces/${analyticsWsId}/snapshot`);
          assert.equal(syncedSnap1.status, 200);
          assert.equal(syncedSnap1.json.reportingStatus.syncStatus, 'SYNCED');
          assert.ok(getSyncStatusDisplay(syncedSnap1.json).label.startsWith('Last synced '));

          const range30d1 = computeRangeAnalytics(syncedSnap1.json, '30D');
          const rangeAll1 = computeRangeAnalytics(syncedSnap1.json, 'ALL');

          // 30D includes ONLY the recent IG post (2 days ago): reach=129, views=184, engagement=24, clicks=null ("—"), enquiries=null ("—")
          assert.equal(range30d1.syncedPostsInRange.length, 1);
          assert.equal(range30d1.totalReach, 129);
          assert.equal(range30d1.totalViews, 184);
          assert.equal(range30d1.totalEngagement, 24);
          assert.equal(range30d1.totalClicks, null);
          assert.equal(formatMetricValue(range30d1.totalClicks), '—');
          assert.equal(range30d1.totalEnquiries, null);
          assert.equal(formatMetricValue(range30d1.totalEnquiries), '—');

          // ALL includes BOTH recent IG post + 45-day-old FB post: reach=181, views=259, engagement=24 (24 + confirmed 0)
          assert.equal(rangeAll1.syncedPostsInRange.length, 2);
          assert.equal(rangeAll1.totalReach, 181);
          assert.equal(rangeAll1.totalViews, 259);
          assert.equal(rangeAll1.totalEngagement, 24);
          assert.equal(rangeAll1.totalClicks, null);

          // Verify confirmed zero renders "0" while unavailable clicks renders "—" on the FB post!
          const snapFbPost = syncedSnap1.json.variants.find((v: any) => v.id === olderFbPost.id);
          assert.equal(snapFbPost.metrics[0].engagement, 0);
          assert.equal(formatMetricValue(snapFbPost.metrics[0].engagement), '0');
          assert.equal(snapFbPost.metrics[0].clicks, null);
          assert.equal(formatMetricValue(snapFbPost.metrics[0].clicks), '—');

          // 15D. Sync TWICE -> confirm ZERO double-counting in DB and in both 30D and ALL views!
          const secondSync = await reqJson(
            redeployedUrl,
            adminJar,
            'POST',
            `/api/workspaces/${analyticsWsId}/analytics/sync`,
            {}
          );
          assert.equal(secondSync.status, 200);
          assert.equal(secondSync.json.syncedCount, 2);
          assert.equal(
            await prisma.postMetricSnapshot.count({ where: { variantId: recentIgPost.id } }),
            1
          );
          assert.equal(
            await prisma.postMetricSnapshot.count({ where: { variantId: olderFbPost.id } }),
            1
          );

          const syncedSnap2 = await reqJson(redeployedUrl, adminJar, 'GET', `/api/workspaces/${analyticsWsId}/snapshot`);
          assert.equal(computeRangeAnalytics(syncedSnap2.json, '30D').totalReach, 129);
          assert.equal(computeRangeAnalytics(syncedSnap2.json, 'ALL').totalReach, 181);
          assert.equal(computeRangeAnalytics(syncedSnap2.json, 'ALL').totalViews, 259);
          assert.equal(computeRangeAnalytics(syncedSnap2.json, 'ALL').totalEngagement, 24);

          // 15E. Separate Tracked Enquiries: only counted when actual TrackedEnquiry records exist, filtered by 30D / ALL
          const oldEnq = await reqJson(
            redeployedUrl,
            adminJar,
            'POST',
            `/api/workspaces/${analyticsWsId}/enquiries`,
            {
              variantId: olderFbPost.id,
              source: 'utm_conversion',
              summary: 'Visitor registered for Sunday service 45 days ago',
              occurredAt: olderPublishedAt.toISOString(),
            }
          );
          assert.equal(oldEnq.status, 201);

          const snapWithOldEnq = await reqJson(redeployedUrl, adminJar, 'GET', `/api/workspaces/${analyticsWsId}/snapshot`);
          assert.equal(computeRangeAnalytics(snapWithOldEnq.json, '30D').totalEnquiries, 0);
          assert.equal(computeRangeAnalytics(snapWithOldEnq.json, 'ALL').totalEnquiries, 1);

          const recentEnq = await reqJson(
            redeployedUrl,
            adminJar,
            'POST',
            `/api/workspaces/${analyticsWsId}/enquiries`,
            {
              variantId: recentIgPost.id,
              source: 'manual_enquiry',
              contactName: 'Telford Family',
              summary: 'Asked for Sunday children church details',
              occurredAt: recentPublishedAt.toISOString(),
            }
          );
          assert.equal(recentEnq.status, 201);

          const snapWithBothEnq = await reqJson(redeployedUrl, adminJar, 'GET', `/api/workspaces/${analyticsWsId}/snapshot`);
          assert.equal(computeRangeAnalytics(snapWithBothEnq.json, '30D').totalEnquiries, 1);
          assert.equal(computeRangeAnalytics(snapWithBothEnq.json, 'ALL').totalEnquiries, 2);
          // Social metrics stay strictly separate & unchanged
          assert.equal(computeRangeAnalytics(snapWithBothEnq.json, '30D').totalReach, 129);
          assert.equal(computeRangeAnalytics(snapWithBothEnq.json, 'ALL').totalReach, 181);

          pass(
            'Live Analytics Sync E2E (LoveWorld Telford IG & FB Insights, Permission Denial + Reconnect, Confirmed 0 vs Dash, 30D/All Filter, Double-Sync Idempotency & Separate Enquiries)',
            'Pre-sync=Awaiting first sync (all "—"); reviewer=403; denied IG/FB reported instagram_manage_insights & read_insights + needsReconnect=true; live sync stored 129 IG reach (30D) + 52 FB reach (45d old -> 181 ALL), confirmed FB 0 engagement="0" vs clicks="—"; second sync kept 1 row/variant with zero double-counting; separate TrackedEnquiry filtered 1 (30D) / 2 (ALL)'
          );
        } finally {
          setAnalyticsFetchForTests(null);
        }
      } finally {
        if (redeployedServer) {
          if (typeof (redeployedServer as any).closeAllConnections === 'function') {
            (redeployedServer as any).closeAllConnections();
          }
          await new Promise<void>((resolve) => redeployedServer!.close(() => resolve()));
        }
        await new Promise<void>((resolve) => r2Server.close(() => resolve()));
        for (const [k, v] of Object.entries(prevR2Env)) {
          if (v === undefined) delete process.env[k];
          else process.env[k] = v;
        }
      }
    } finally {
      setWorkerFetchForTests(null);
      if (prevAppUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = prevAppUrl;
    }

    console.log('\nALL E2E PRODUCTION VERIFICATION CHECKS PASSED:', results.length);
  } finally {
    if (server) {
      if (typeof (server as any).closeAllConnections === 'function') {
        (server as any).closeAllConnections();
      }
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    const { prisma } = await import('../server/prisma.js');
    await prisma.$disconnect();
    try {
      await pg.stop();
    } catch {
      // ignore Windows embedded-postgres stop cleanup delay
    }
    try {
      fs.rmSync(TEST_DB_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      // ignore Windows temp dir handle release delay
    }
    try {
      fs.rmSync(TEST_UPLOAD_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      // ignore
    }
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('E2E VERIFICATION FAILED:', err);
    process.exit(1);
  });
