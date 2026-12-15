-- Forward migration: Production auth, invite-only RBAC, honest channel OAuth states,
-- content versioning with approval invalidation, and durable PostgreSQL publishing jobs.

-- CreateEnum
CREATE TYPE "SystemRole" AS ENUM ('ENCIF_ADMIN', 'STANDARD');
CREATE TYPE "WorkspaceRole" AS ENUM ('ENCIF_ADMIN', 'ACCOUNT_MANAGER', 'CLIENT_REVIEWER');
CREATE TYPE "ConnectionState" AS ENUM ('DEMO', 'DISCONNECTED', 'CONNECTED', 'MANUAL_ONLY');
CREATE TYPE "PublishJobStatus" AS ENUM (
  'QUEUED',
  'CLAIMED',
  'RETRY_SCHEDULED',
  'SUCCEEDED',
  'NEEDS_RECONCILIATION',
  'CANCELLED',
  'FAILED'
);
CREATE TYPE "VariantCommentKind" AS ENUM ('COMMENT', 'CHANGE_REQUEST', 'APPROVAL_AUDIT');

-- AlterTable ClientWorkspace
ALTER TABLE "ClientWorkspace"
  ADD COLUMN "isDemo" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable ConnectedAccount
ALTER TABLE "ConnectedAccount"
  ADD COLUMN "connectionState" "ConnectionState" NOT NULL DEFAULT 'DISCONNECTED',
  ADD COLUMN "externalAccountId" TEXT,
  ADD COLUMN "externalUsername" TEXT,
  ADD COLUMN "autoPublishEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "isTestAccount" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "encryptedAccessToken" TEXT,
  ADD COLUMN "encryptedRefreshToken" TEXT,
  ADD COLUMN "providerMetadata" JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN "blockerReason" TEXT,
  ADD COLUMN "lastVerifiedAt" TIMESTAMP(3);

-- AlterTable ContentAsset
ALTER TABLE "ContentAsset"
  ADD COLUMN "mimeType" TEXT,
  ADD COLUMN "sizeBytes" INTEGER,
  ADD COLUMN "uploadedByUserId" TEXT;

-- AlterTable ChannelVariant
ALTER TABLE "ChannelVariant"
  ADD COLUMN "contentVersion" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "approvedVersion" INTEGER,
  ADD COLUMN "approvedByUserId" TEXT,
  ADD COLUMN "changeRequestedNote" TEXT,
  ADD COLUMN "changeRequestedByUserId" TEXT,
  ADD COLUMN "changeRequestedAt" TIMESTAMP(3);

-- CreateTable User
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "systemRole" "SystemRole" NOT NULL DEFAULT 'STANDARD',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable Session
CREATE TABLE "Session" (
    "id" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "csrfToken" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateTable WorkspaceMembership
CREATE TABLE "WorkspaceMembership" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "WorkspaceRole" NOT NULL,
    "canFinalApprove" BOOLEAN NOT NULL DEFAULT false,
    "canPublish" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkspaceMembership_pkey" PRIMARY KEY ("id")
);

-- CreateTable WorkspaceInvitation
CREATE TABLE "WorkspaceInvitation" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "role" "WorkspaceRole" NOT NULL,
    "canFinalApprove" BOOLEAN NOT NULL DEFAULT false,
    "canPublish" BOOLEAN NOT NULL DEFAULT false,
    "tokenHash" TEXT NOT NULL,
    "invitedByUserId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "acceptedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkspaceInvitation_pkey" PRIMARY KEY ("id")
);

-- CreateTable OAuthState
CREATE TABLE "OAuthState" (
    "id" TEXT NOT NULL,
    "stateHash" TEXT NOT NULL,
    "provider" "PlatformId" NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "codeVerifier" TEXT,
    "redirectPath" TEXT NOT NULL DEFAULT '/channels',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OAuthState_pkey" PRIMARY KEY ("id")
);

-- CreateTable VariantComment
CREATE TABLE "VariantComment" (
    "id" TEXT NOT NULL,
    "variantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "authorUserId" TEXT NOT NULL,
    "kind" "VariantCommentKind" NOT NULL DEFAULT 'COMMENT',
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VariantComment_pkey" PRIMARY KEY ("id")
);

-- CreateTable PublishJob
CREATE TABLE "PublishJob" (
    "id" TEXT NOT NULL,
    "variantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "platformId" "PlatformId" NOT NULL,
    "expectedContentVersion" INTEGER NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "status" "PublishJobStatus" NOT NULL DEFAULT 'QUEUED',
    "scheduledFor" TIMESTAMP(3) NOT NULL,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 4,
    "lockedAt" TIMESTAMP(3),
    "lockedBy" TEXT,
    "lastErrorCode" TEXT,
    "lastErrorMessage" TEXT,
    "uncertainOutcome" BOOLEAN NOT NULL DEFAULT false,
    "externalPostId" TEXT,
    "externalPostUrl" TEXT,
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PublishJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable WorkerHeartbeat
CREATE TABLE "WorkerHeartbeat" (
    "workerId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'starting',
    "lastPollAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSuccessAt" TIMESTAMP(3),
    "lastError" TEXT,
    "jobsProcessed" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkerHeartbeat_pkey" PRIMARY KEY ("workerId")
);

-- CreateIndexes
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");
CREATE UNIQUE INDEX "Session_tokenHash_key" ON "Session"("tokenHash");
CREATE INDEX "Session_userId_expiresAt_idx" ON "Session"("userId", "expiresAt");
CREATE UNIQUE INDEX "WorkspaceMembership_workspaceId_userId_key" ON "WorkspaceMembership"("workspaceId", "userId");
CREATE INDEX "WorkspaceMembership_userId_idx" ON "WorkspaceMembership"("userId");
CREATE UNIQUE INDEX "WorkspaceInvitation_tokenHash_key" ON "WorkspaceInvitation"("tokenHash");
CREATE INDEX "WorkspaceInvitation_workspaceId_email_idx" ON "WorkspaceInvitation"("workspaceId", "email");
CREATE UNIQUE INDEX "OAuthState_stateHash_key" ON "OAuthState"("stateHash");
CREATE INDEX "OAuthState_workspaceId_userId_provider_idx" ON "OAuthState"("workspaceId", "userId", "provider");
CREATE INDEX "VariantComment_variantId_createdAt_idx" ON "VariantComment"("variantId", "createdAt");
CREATE UNIQUE INDEX "PublishJob_idempotencyKey_key" ON "PublishJob"("idempotencyKey");
CREATE INDEX "PublishJob_status_nextAttemptAt_idx" ON "PublishJob"("status", "nextAttemptAt");
CREATE INDEX "PublishJob_variantId_status_idx" ON "PublishJob"("variantId", "status");
CREATE INDEX "PublishJob_workspaceId_status_idx" ON "PublishJob"("workspaceId", "status");

-- AddForeignKeys
ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkspaceMembership" ADD CONSTRAINT "WorkspaceMembership_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "ClientWorkspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkspaceMembership" ADD CONSTRAINT "WorkspaceMembership_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkspaceInvitation" ADD CONSTRAINT "WorkspaceInvitation_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "ClientWorkspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkspaceInvitation" ADD CONSTRAINT "WorkspaceInvitation_invitedByUserId_fkey" FOREIGN KEY ("invitedByUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OAuthState" ADD CONSTRAINT "OAuthState_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "ClientWorkspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OAuthState" ADD CONSTRAINT "OAuthState_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "VariantComment" ADD CONSTRAINT "VariantComment_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "ChannelVariant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "VariantComment" ADD CONSTRAINT "VariantComment_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "ClientWorkspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "VariantComment" ADD CONSTRAINT "VariantComment_authorUserId_fkey" FOREIGN KEY ("authorUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PublishJob" ADD CONSTRAINT "PublishJob_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "ChannelVariant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PublishJob" ADD CONSTRAINT "PublishJob_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "ClientWorkspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PublishJob" ADD CONSTRAINT "PublishJob_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "ConnectedAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
