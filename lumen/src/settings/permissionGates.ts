// Profile options that a permission also controls. Each gate reuses the exact check the
// menu uses (components/Shell.tsx), so the editor's "Also needs …" note can never drift
// from what members really see.
import { canViewBlocklist } from '../blocklist';
import {
  canChooseRequestOptions,
  canRequestAnything,
  canRequestMovies,
  canUseRequestAccess,
} from '../components/detail';
import { canManageDownloads } from '../downloadPermissions';
import type { ExperienceFeatures, ExperienceMenuKey } from '../experience';
import { canViewFollowing } from '../followPermissions';
import { canSearchIndexers } from '../indexerPermissions';
import { canReadIssues } from '../issuePermissions';

export interface PermissionGate {
  readonly allowed: (permissions: number) => boolean;
  readonly permissionKey: string;
  readonly permissionFallback: string;
}

export const MENU_PERMISSION_GATES: Partial<
  Record<ExperienceMenuKey, PermissionGate>
> = {
  downloads: {
    allowed: canManageDownloads,
    permissionKey: 'components.PermissionEdit.managedownloads',
    permissionFallback: 'Manage Downloads',
  },
  indexerSearch: {
    allowed: canSearchIndexers,
    permissionKey: 'components.PermissionEdit.managerequests',
    permissionFallback: 'Manage Requests',
  },
  issues: {
    allowed: canReadIssues,
    permissionKey: 'components.PermissionEdit.viewissues',
    permissionFallback: 'View Issues',
  },
  following: {
    allowed: canViewFollowing,
    permissionKey: 'components.PermissionEdit.request',
    permissionFallback: 'Request',
  },
  blocklist: {
    allowed: canViewBlocklist,
    permissionKey: 'components.PermissionEdit.viewblocklistedItems',
    permissionFallback: 'View Blocklisted Items',
  },
  watchSessions: {
    allowed: canRequestMovies,
    permissionKey: 'components.PermissionEdit.requestMovies',
    permissionFallback: 'Request Movies',
  },
  share: {
    allowed: canUseRequestAccess,
    permissionKey: 'components.PermissionEdit.request',
    permissionFallback: 'Request',
  },
  games: {
    allowed: canUseRequestAccess,
    permissionKey: 'components.PermissionEdit.request',
    permissionFallback: 'Request',
  },
  swipe: {
    allowed: canRequestAnything,
    permissionKey: 'components.PermissionEdit.request',
    permissionFallback: 'Request',
  },
};

export const REQUESTING_PERMISSION_GATES: Partial<
  Record<keyof ExperienceFeatures['requesting'], PermissionGate>
> = {
  serverQualityPicker: {
    allowed: canChooseRequestOptions,
    permissionKey: 'components.PermissionEdit.advancedrequest',
    permissionFallback: 'Request Advanced',
  },
};

export interface PermissionRequirement {
  readonly gate: PermissionGate;
  /** whether new members (the server's default permissions) pass the check; null when unknown */
  readonly defaultMembersHave: boolean | null;
}

export function permissionRequirement(
  area: 'menu' | 'requesting',
  key: string,
  defaultPermissions?: number | null
): PermissionRequirement | null {
  const gate =
    area === 'menu'
      ? MENU_PERMISSION_GATES[key as ExperienceMenuKey]
      : REQUESTING_PERMISSION_GATES[
          key as keyof ExperienceFeatures['requesting']
        ];
  if (!gate) return null;
  const known =
    typeof defaultPermissions === 'number' &&
    Number.isSafeInteger(defaultPermissions) &&
    defaultPermissions >= 0;
  return {
    gate,
    defaultMembersHave: known ? gate.allowed(defaultPermissions) : null,
  };
}
