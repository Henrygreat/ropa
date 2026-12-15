-- Forward migration: OAuthPendingSelection for explicit destination picker & confirmation
-- Prevents any OAuth provider from auto-selecting and silently saving a destination.

CREATE TABLE "OAuthPendingSelection" (
    "id" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "provider" "PlatformId" NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "encryptedPayload" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OAuthPendingSelection_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "OAuthPendingSelection_tokenHash_key" ON "OAuthPendingSelection"("tokenHash");
CREATE INDEX "OAuthPendingSelection_workspaceId_userId_provider_idx" ON "OAuthPendingSelection"("workspaceId", "userId", "provider");

ALTER TABLE "OAuthPendingSelection" ADD CONSTRAINT "OAuthPendingSelection_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "ClientWorkspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OAuthPendingSelection" ADD CONSTRAINT "OAuthPendingSelection_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
