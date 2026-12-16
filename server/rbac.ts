import { SystemRole, WorkspaceRole } from '@prisma/client';
import { prisma } from './prisma.js';

export type WorkspaceCapability =
  | 'workspace:read'
  | 'content:upload_media'
  | 'content:approve_media'
  | 'content:delete_media'
  | 'content:comment_or_request_changes'
  | 'content:manage_drafts'
  | 'content:manual_handoff'
  | 'content:final_approve'
  | 'content:publish_or_queue'
  | 'integrations:manage_manual_destinations'
  | 'integrations:manage_live_oauth'
  | 'integrations:toggle_auto_publish'
  | 'team:manage'
  | 'workspace:manage_settings';

export interface EffectivePermissions {
  role: WorkspaceRole;
  isSystemAdmin: boolean;
  canFinalApprove: boolean;
  canPublish: boolean;
  capabilities: Record<WorkspaceCapability, boolean>;
}

export function computeCapabilities(
  isSystemAdmin: boolean,
  role: WorkspaceRole,
  canFinalApproveFlag: boolean,
  canPublishFlag: boolean
): EffectivePermissions {
  const isAdmin = isSystemAdmin || role === 'ENCIF_ADMIN';
  const isAccountManager = role === 'ACCOUNT_MANAGER';
  const canFinalApprove = isAdmin || (isAccountManager && canFinalApproveFlag);
  const canPublish = isAdmin || (isAccountManager && canPublishFlag);

  const capabilities: Record<WorkspaceCapability, boolean> = {
    'workspace:read': true,
    'content:upload_media': true, // All roles including Client Reviewer may upload material
    'content:approve_media': isAdmin || isAccountManager,
    'content:delete_media': isAdmin || isAccountManager,
    'content:comment_or_request_changes': true,
    'content:manage_drafts': isAdmin || isAccountManager,
    'content:manual_handoff': isAdmin || isAccountManager,
    'content:final_approve': canFinalApprove,
    'content:publish_or_queue': canPublish,
    'integrations:manage_manual_destinations': isAdmin || isAccountManager,
    'integrations:manage_live_oauth': isAdmin,
    'integrations:toggle_auto_publish': isAdmin,
    'team:manage': isAdmin,
    'workspace:manage_settings': isAdmin,
  };

  return {
    role: isAdmin ? 'ENCIF_ADMIN' : role,
    isSystemAdmin,
    canFinalApprove,
    canPublish,
    capabilities,
  };
}

export async function resolveWorkspaceAccess(
  userId: string,
  systemRole: SystemRole,
  workspaceId: string
): Promise<EffectivePermissions | null> {
  if (systemRole === 'ENCIF_ADMIN') {
    const ws = await prisma.clientWorkspace.findUnique({
      where: { id: workspaceId },
      select: { id: true },
    });
    if (!ws) return null;
    return computeCapabilities(true, 'ENCIF_ADMIN', true, true);
  }

  const membership = await prisma.workspaceMembership.findUnique({
    where: { workspaceId_userId: { workspaceId, userId } },
  });
  if (!membership) return null;

  return computeCapabilities(
    false,
    membership.role,
    membership.canFinalApprove,
    membership.canPublish
  );
}
