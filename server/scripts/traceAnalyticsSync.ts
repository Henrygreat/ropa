import 'dotenv/config';
import { prisma } from '../prisma.js';
import { decryptSecret } from '../crypto.js';
import { inspectMetaTokenForPage } from '../oauthProviders.js';
import { PROVIDER_POST_METRIC_DOCS, syncWorkspaceAnalytics } from '../analyticsSync.js';

async function main() {
  const arg = process.argv[2]?.trim();

  // Locate a specific variantId or the most recent published Facebook/Instagram post
  const variant = arg
    ? await prisma.channelVariant.findUnique({
        where: { id: arg },
        include: { workspace: true, account: true },
      })
    : await prisma.channelVariant.findFirst({
        where: {
          status: { in: ['PUBLISHED_AUTO', 'PUBLISHED_MANUAL'] },
          platformId: { in: ['FACEBOOK', 'INSTAGRAM'] },
          externalPostId: { not: null },
        },
        include: { workspace: true, account: true },
        orderBy: { publishedAt: 'desc' },
      });

  if (!variant) {
    console.error(
      JSON.stringify(
        {
          ok: false,
          error: arg
            ? `ChannelVariant ${arg} not found.`
            : 'No published Facebook or Instagram post with a provider externalPostId found.',
        },
        null,
        2
      )
    );
    process.exit(1);
  }

  let pageTokenVerification: Record<string, unknown> | null = null;
  if (
    variant.platformId === 'FACEBOOK' &&
    variant.account.encryptedAccessToken &&
    variant.account.externalAccountId
  ) {
    try {
      const pageToken = decryptSecret(variant.account.encryptedAccessToken);
      const check = await inspectMetaTokenForPage({
        token: pageToken,
        targetPageId: variant.account.externalAccountId,
        fallbackScopes: variant.account.grantedScopes,
      });
      pageTokenVerification = {
        checked: check.checked,
        isValid: check.isValid,
        tokenType: check.tokenType,
        profileId: check.profileId,
        selectedPageId: variant.account.externalAccountId,
        hasPagesReadEngagementForPage: check.verifiedScopesForPage.includes('pages_read_engagement'),
        hasPagesReadUserContentForPage: check.verifiedScopesForPage.includes('pages_read_user_content'),
        hasReadInsightsForPage: check.verifiedScopesForPage.includes('read_insights'),
        verifiedScopesForPage: check.verifiedScopesForPage,
        excludedByGranularTarget: check.excludedByGranularTarget,
      };
    } catch {
      pageTokenVerification = { checked: false, error: 'Failed to decrypt stored token.' };
    }
  }

  const syncResult = await syncWorkspaceAnalytics(prisma, variant.workspaceId, {
    variantId: variant.id,
  });
  const stored = await prisma.postMetricSnapshot.findUnique({
    where: { variantId: variant.id },
  });

  console.log(
    JSON.stringify(
      {
        ok: syncResult.failedCount === 0 && syncResult.syncedCount > 0,
        workspace: { id: variant.workspaceId, name: variant.workspace.name },
        post: {
          variantId: variant.id,
          platformId: variant.platformId,
          formatId: variant.formatId,
          status: variant.status,
          publishedAt: variant.publishedAt,
          externalPostId: variant.externalPostId,
          accountDisplayName: variant.account.displayName,
          externalAccountId: variant.account.externalAccountId,
          storedGrantedScopes: variant.account.grantedScopes,
        },
        pageTokenVerification,
        syncTrace: syncResult.traces[0] || null,
        storedSnapshot: stored,
        providerDocs: PROVIDER_POST_METRIC_DOCS[variant.platformId as 'INSTAGRAM' | 'FACEBOOK'] || null,
      },
      null,
      2
    )
  );
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
