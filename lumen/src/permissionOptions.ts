// Explicit permission bits accepted by SeerrNG's user settings API.
export const permissionDescriptions: Record<
  string,
  [key: string, fallback: string]
> = {
  '4': [
    'lumen.permission.manageSettingsHelp',
    'Does not give access to server settings, which require Admin.',
  ],
};

export const permissionOptions = [
  [2n, 'Admin', 'components.PermissionEdit.admin'],
  [4n, 'Manage Settings', 'lumen.permission.manageSettings'],
  [8n, 'Manage Users', 'components.PermissionEdit.users'],
  [16n, 'Manage Requests', 'components.PermissionEdit.managerequests'],
  [32n, 'Request', 'components.PermissionEdit.request'],
  [64n, 'Vote', 'lumen.permission.vote'],
  [128n, 'Auto Approve', 'components.PermissionEdit.autoapprove'],
  [256n, 'Auto Approve Movie', 'components.PermissionEdit.autoapproveMovies'],
  [512n, 'Auto Approve Series', 'components.PermissionEdit.autoapproveSeries'],
  [1024n, 'Request 4K', 'components.PermissionEdit.request4k'],
  [2048n, 'Request 4K Movie', 'components.PermissionEdit.request4kMovies'],
  [4096n, 'Request 4K Series', 'components.PermissionEdit.request4kTv'],
  [8192n, 'Request Advanced', 'components.PermissionEdit.advancedrequest'],
  [16384n, 'Request View', 'components.PermissionEdit.viewrequests'],
  [32768n, 'Auto Approve 4K', 'components.PermissionEdit.autoapprove4k'],
  [
    65536n,
    'Auto Approve 4K Movie',
    'components.PermissionEdit.autoapprove4kMovies',
  ],
  [
    131072n,
    'Auto Approve 4K Series',
    'components.PermissionEdit.autoapprove4kSeries',
  ],
  [262144n, 'Request Movie', 'components.PermissionEdit.requestMovies'],
  [524288n, 'Request Series', 'components.PermissionEdit.requestTv'],
  [1048576n, 'Manage Issues', 'components.PermissionEdit.manageissues'],
  [2097152n, 'View Issues', 'components.PermissionEdit.viewissues'],
  [4194304n, 'Create Issues', 'components.PermissionEdit.createissues'],
  [8388608n, 'Auto Request', 'components.PermissionEdit.autorequest'],
  [
    16777216n,
    'Auto Request Movie',
    'components.PermissionEdit.autorequestMovies',
  ],
  [
    33554432n,
    'Auto Request Series',
    'components.PermissionEdit.autorequestSeries',
  ],
  [67108864n, 'Recent View', 'components.PermissionEdit.viewrecent'],
  [134217728n, 'Watchlist View', 'components.PermissionEdit.viewwatchlists'],
  [268435456n, 'Manage Blocklist', 'components.PermissionEdit.manageblocklist'],
  [
    1073741824n,
    'View Blocklist',
    'components.PermissionEdit.viewblocklistedItems',
  ],
  [
    2147483648n,
    'Auto Approve Music',
    'components.PermissionEdit.autoapproveMusic',
  ],
  [4294967296n, 'Request Music', 'components.PermissionEdit.requestMusic'],
  [
    8589934592n,
    'Auto Request Music',
    'components.PermissionEdit.autorequestMusic',
  ],
  [
    17179869184n,
    'Auto Approve Book',
    'components.PermissionEdit.autoapproveBooks',
  ],
  [34359738368n, 'Request Book', 'components.PermissionEdit.requestBooks'],
  [
    68719476736n,
    'Auto Request Book',
    'components.PermissionEdit.autorequestBooks',
  ],
  [
    137438953472n,
    'Auto Approve Comic',
    'components.PermissionEdit.autoapproveComics',
  ],
  [274877906944n, 'Request Comic', 'components.PermissionEdit.requestComics'],
  [
    549755813888n,
    'Auto Request Comic',
    'components.PermissionEdit.autorequestComics',
  ],
  [
    1099511627776n,
    'Auto Approve Magazine',
    'components.PermissionEdit.autoapproveMagazines',
  ],
  [
    2199023255552n,
    'Request Magazine',
    'components.PermissionEdit.requestMagazines',
  ],
  [
    4398046511104n,
    'Auto Request Magazine',
    'components.PermissionEdit.autorequestMagazines',
  ],
  [
    8796093022208n,
    'Manage Downloads',
    'components.PermissionEdit.managedownloads',
  ],
  [
    17592186044416n,
    'Auto Approve Sports',
    'components.PermissionEdit.autoapproveSports',
  ],
  [
    35184372088832n,
    'Request Sports',
    'components.PermissionEdit.requestSports',
  ],
  [
    70368744177664n,
    'Auto Approve Adult',
    'components.PermissionEdit.autoapproveAdult',
  ],
  [140737488355328n, 'Request Adult', 'components.PermissionEdit.requestAdult'],
] as const;

// The same permissions grouped by what they control, for settings screens.
const permissionGroupLabels = [
  [
    'Administration',
    [
      'Admin',
      'Manage Settings',
      'Manage Users',
      'Manage Requests',
      'Manage Issues',
      'Manage Blocklist',
      'Manage Downloads',
    ],
  ],
  [
    'Requests',
    [
      'Request',
      'Request Movie',
      'Request Series',
      'Request Music',
      'Request Book',
      'Request Comic',
      'Request Magazine',
      'Request Sports',
      'Request Adult',
      'Request Advanced',
      'Request View',
      'Vote',
    ],
  ],
  [
    '4K',
    [
      'Request 4K',
      'Request 4K Movie',
      'Request 4K Series',
      'Auto Approve 4K',
      'Auto Approve 4K Movie',
      'Auto Approve 4K Series',
    ],
  ],
  [
    'Auto-Approve',
    [
      'Auto Approve',
      'Auto Approve Movie',
      'Auto Approve Series',
      'Auto Approve Music',
      'Auto Approve Book',
      'Auto Approve Comic',
      'Auto Approve Magazine',
      'Auto Approve Sports',
      'Auto Approve Adult',
    ],
  ],
  [
    'Auto-Request from Watchlists',
    [
      'Auto Request',
      'Auto Request Movie',
      'Auto Request Series',
      'Auto Request Music',
      'Auto Request Book',
      'Auto Request Comic',
      'Auto Request Magazine',
    ],
  ],
  [
    'Issues and Visibility',
    [
      'View Issues',
      'Create Issues',
      'Recent View',
      'Watchlist View',
      'View Blocklist',
    ],
  ],
] as const;

type PermissionOption = (typeof permissionOptions)[number];

export const permissionGroups: [string, PermissionOption[]][] = (() => {
  const used = new Set<string>();
  const groups: [string, PermissionOption[]][] = permissionGroupLabels.map(
    ([group, labels]) => [
      group,
      labels.flatMap((name) => {
        const option = permissionOptions.find(([, label]) => label === name);
        if (!option) return [];
        used.add(name);
        return [option];
      }),
    ]
  );
  const other = permissionOptions.filter(([, label]) => !used.has(label));
  if (other.length) groups.push(['Other', [...other]]);
  return groups;
})();

/** stable message key part for a permission group title */
export const groupKey = (group: string) =>
  group
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
