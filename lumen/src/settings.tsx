import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { api, type User } from './api';
import { shared } from './apiCache';
import { AuthContext, isAdministrator, useAuth, type AuthState } from './auth';
import { forgetLumenConfig, readLumenConfig } from './deployment';
import {
  buildResolvedFromServerView,
  normalizeExperienceConfig,
  parsePreviewTargetJson,
  resolveExperience,
  sanitizePreviewReturnTo,
  type ExperienceConfig,
  type ExperienceMenuKey,
  type ExperiencePreviewTarget,
  type ExperienceProfile,
  type ExperienceTemplateId,
  type ResolvedExperience,
  type ServerExperienceView,
} from './experience';
import type { BrandNameStyle } from './mediaServer';
import { serverName, services, type MediaServerSetting } from './mediaServer';
import { asMusicPlayer, type MusicPlayer } from './musicPlayback';
import { onSessionReset, setExperiencePreviewActive } from './sessionState';
import { isThemeColor, themeColors } from './themeOverrides';
import { seesWholeYouPage, type YouPageSetting } from './youPage';

// Every switchable part of Lumen. Admins set defaults (and can lock them) in
// lumen-config.json next to the app; each person can change whatever isn't locked.
export const DISCOVER_ROWS = {
  hero: 'Popular right now',
  newOnPlex: 'New on Plex',
  trendingMovies: 'Trending movies',
  popularSeries: 'Popular series',
  audiobooks: 'Popular audiobooks',
  books: 'Popular books',
  comingSoon: 'Coming soon',
  genres: 'Browse by genre',
} as const;
export type DiscoverRow = keyof typeof DISCOVER_ROWS;
// the "newOnPlex" key predates Jellyfin support; it stays so saved prefs and locks still apply
export const discoverRowLabel = (r: DiscoverRow): string =>
  r === 'newOnPlex' ? `New on ${serverName()}` : DISCOVER_ROWS[r];

export interface Prefs {
  rows: Record<DiscoverRow, boolean>;
  narratorChoice: boolean; // off = audiobooks get one straight "Request audiobook" button
  hoverRequest: boolean; // quick request buttons on poster hover
  wholeSeriesDefault: boolean; // series requests start with every missing season ticked
  showAnime: boolean;
  showBooks: boolean; // Books + Audiobooks in navigation and Discover
  requestOptions: boolean; // poster quick requests ask for server/quality/folder when the account permits advanced requests
  theme: 'dark' | 'light' | 'system';
  musicPlayer: MusicPlayer; // where Play on music goes
  musicPreviews: boolean; // 30-second previews of songs not downloaded yet
  bookLibrarySource?: string;
}

export const DEFAULT_PREFS: Prefs = {
  rows: {
    hero: true,
    newOnPlex: true,
    trendingMovies: true,
    popularSeries: true,
    audiobooks: true,
    books: true,
    comingSoon: true,
    genres: true,
  },
  narratorChoice: true,
  hoverRequest: true,
  wholeSeriesDefault: true,
  showAnime: true,
  showBooks: true,
  requestOptions: true,
  theme: 'dark',
  musicPlayer: 'aurral',
  musicPreviews: true,
};

export interface ResettablePref {
  path: string;
  labelKey: string;
  fallback: string;
}

// Ordered list of every preference key reset by `reset()`.
export const RESETTABLE_PREFS: readonly ResettablePref[] = [
  { path: 'theme', labelKey: 'lumen.me.theme', fallback: 'Theme' },
  {
    path: 'musicPlayer',
    labelKey: 'lumen.music.whenYouPressPlay',
    fallback: 'When you press Play',
  },
  {
    path: 'musicPreviews',
    labelKey: 'lumen.music.previews',
    fallback: '30-second previews',
  },
  {
    path: 'bookLibrarySource',
    labelKey: 'lumen.me.bookLibrarySource',
    fallback: 'Preferred book library',
  },
  {
    path: 'hoverRequest',
    labelKey: 'lumen.me.quickRequestTitle',
    fallback: 'Quick request on posters',
  },
  {
    path: 'wholeSeriesDefault',
    labelKey: 'lumen.me.wholeSeriesTitle',
    fallback: 'Request whole series by default',
  },
  {
    path: 'narratorChoice',
    labelKey: 'lumen.me.narratorTitle',
    fallback: 'Choose audiobook narrators',
  },
  {
    path: 'requestOptions',
    labelKey: 'lumen.me.requestOptionsTitle',
    fallback: 'Choose server and folder on quick requests',
  },
  {
    path: 'showAnime',
    labelKey: 'lumen.me.showAnime',
    fallback: 'Show Anime under Series',
  },
  {
    path: 'showBooks',
    labelKey: 'lumen.me.showBooksTitle',
    fallback: 'Show books and audiobooks',
  },
  ...(Object.keys(DEFAULT_PREFS.rows) as DiscoverRow[]).map((r) => ({
    path: `rows.${r}`,
    labelKey:
      r === 'newOnPlex' ? 'lumen.me.row.newOnServer' : `lumen.me.row.${r}`,
    fallback: DISCOVER_ROWS[r],
  })),
];

export interface AdminConfig {
  animeShortcut?: boolean;
  defaults?: Partial<Omit<Prefs, 'rows'>> & {
    rows?: Partial<Record<DiscoverRow, boolean>>;
  };
  locked?: string[]; // e.g. ["narratorChoice", "rows.genres"]
  seerrPublicUrl?: string;
  audiobookshelfUrl?: string; // where "Listen/Read in Audiobookshelf" go
  kavitaUrl?: string; // where "Read in Kavita" goes, instead of SeerrNG's Kavita address
  mediaServer?: MediaServerSetting; // read by mediaServer.ts before sign-in
  loginStyle?: 'buttons' | 'form'; // read by mediaServer.ts before sign-in
  loginFullSeerr?: boolean; // false hides "Open Full SeerrNG" on the sign-in page
  branding?: {
    name?: string;
    nameStyle?: BrandNameStyle;
    logo?: string;
    icon?: string;
    logoShape?: 'rounded' | 'circle' | 'raw';
  };
  nativeBranding?: {
    mode: 'shared' | 'custom';
    logo?: string;
    icon?: string;
  };
  mediaServerName?: string; // replaces Plex / Jellyfin / Emby in every label
  musicPlayers?: string[]; // the music apps people may pick for Play (every app when absent)
  youPage?: YouPageSetting; // parts of the You page hidden from people who aren't admins (youPage.ts)
  experience?: ExperienceConfig;
  [other: string]: unknown;
}

// 'failed': lumen-config.json couldn't be read, which is not the same as having none
export type AdminConfigState = 'loading' | 'ready' | 'failed';
interface Ctx {
  prefs: Prefs;
  adminConfig: AdminConfig; // lumen-config.json as loaded (the admin settings page starts from it)
  adminConfigState: AdminConfigState;
  retryAdminConfig: () => void;
  experienceConfig: ExperienceConfig | null;
  experienceRevision: string;
  experienceState: AdminConfigState;
  retryExperienceConfig: () => void;
  experienceSaved: (c: ExperienceConfig, revision: string) => void;
  locked: Set<string>;
  seerrPublicUrl?: string;
  audiobookshelfUrl?: string;
  kavitaUrl?: string;
  set: (path: string, value: boolean | string) => Promise<void>;
  reset: () => Promise<void>;
  adminSaved: (c: AdminConfig) => void;
  preferenceSaveError: string | null;
  retryPreferenceSave: () => void;
  experience: ResolvedExperience;
  preview: ExperiencePreviewTarget | null;
  previewPermissionError: boolean;
  startPreviewProfile: (profileId: string, draft?: ExperienceProfile) => void;
  startPreviewTemplate: (templateId: ExperienceTemplateId) => void;
  startPreviewUser: (userId: number, displayName: string) => void;
  stopPreview: () => void;
  exitPreview: () => void;
}
export async function saveExperienceConfig(
  config: ExperienceConfig,
  revision: string
) {
  let savedRevision = '';
  const saved = await api<ExperienceConfig>('/lumen/experience', {
    method: 'PUT',
    headers: { 'If-Match': revision },
    body: JSON.stringify(config),
    onResponse: (response) => {
      savedRevision = response.headers.get('ETag') ?? '';
    },
  });
  return { saved, revision: savedRevision };
}

const DEFAULT_RESOLVED_EXPERIENCE = resolveExperience({
  adminConfig: {},
  permissions: 0,
  userId: null,
  preview: null,
});
const PREVIEW_STORAGE_KEY = 'lumen-experience-preview';
const readPreviewStorage = (
  userId?: number
): ExperiencePreviewTarget | null => {
  if (!userId) return null;
  try {
    return parsePreviewTargetJson(
      sessionStorage.getItem(`${PREVIEW_STORAGE_KEY}:${userId}`)
    );
  } catch {
    return null;
  }
};
const writePreviewStorage = (
  userId: number | undefined,
  next: ExperiencePreviewTarget | null
) => {
  if (!userId) return;
  const key = `${PREVIEW_STORAGE_KEY}:${userId}`;
  try {
    if (next) sessionStorage.setItem(key, JSON.stringify(next));
    else sessionStorage.removeItem(key);
  } catch {
    // Ignore storage errors in restricted browsing modes.
  }
};

const previewPermissionKey = (
  target: ExperiencePreviewTarget | null
): string => {
  if (!target) return '';
  return target.kind === 'user' ? `user:${target.userId}` : 'default';
};

type PreviewPermissionsState =
  | { status: 'idle'; targetKey: '' }
  | { status: 'loading'; targetKey: string }
  | { status: 'ready'; targetKey: string; permissions: number }
  | { status: 'error'; targetKey: string; permissions: 0 };

const C = createContext<Ctx>({
  prefs: DEFAULT_PREFS,
  adminConfig: {},
  adminConfigState: 'loading',
  retryAdminConfig: () => {},
  experienceConfig: null,
  experienceRevision: '',
  experienceState: 'loading',
  retryExperienceConfig: () => {},
  experienceSaved: () => {},
  locked: new Set(),
  set: async () => {},
  reset: async () => {},
  adminSaved: () => {},
  preferenceSaveError: null,
  retryPreferenceSave: () => {},
  experience: DEFAULT_RESOLVED_EXPERIENCE,
  preview: null,
  previewPermissionError: false,
  startPreviewProfile: () => {},
  startPreviewTemplate: () => {},
  startPreviewUser: () => {},
  stopPreview: () => {},
  exitPreview: () => {},
});
export const usePrefs = () => useContext(C);
export interface UseExperienceResult extends ResolvedExperience {
  preview: ExperiencePreviewTarget | null;
  previewPermissionError: boolean;
  startPreviewProfile: (profileId: string, draft?: ExperienceProfile) => void;
  startPreviewTemplate: (templateId: ExperienceTemplateId) => void;
  startPreviewUser: (userId: number, displayName: string) => void;
  stopPreview: () => void;
  exitPreview: () => void;
  isSettingVisible: (settingId: string) => boolean;
  isMenuVisible: (menuKey: ExperienceMenuKey) => boolean;
  isDiscoverRowVisible: (row: DiscoverRow) => boolean;
}
export const useExperience = (): UseExperienceResult => {
  const {
    experience,
    preview,
    previewPermissionError,
    startPreviewProfile,
    startPreviewTemplate,
    startPreviewUser,
    stopPreview,
    exitPreview,
  } = useContext(C);
  return useMemo(
    () => ({
      ...experience,
      preview,
      previewPermissionError,
      startPreviewProfile,
      startPreviewTemplate,
      startPreviewUser,
      stopPreview,
      exitPreview,
      isSettingVisible: (settingId: string) =>
        experience.isAdmin ? true : !experience.hiddenSettings.has(settingId),
      isMenuVisible: (menuKey: ExperienceMenuKey) =>
        experience.isAdmin ? true : experience.features.menu[menuKey] !== false,
      isDiscoverRowVisible: (row: DiscoverRow) =>
        experience.isAdmin
          ? true
          : experience.features.discover.rows[row] !== false,
    }),
    [
      experience,
      preview,
      previewPermissionError,
      startPreviewProfile,
      startPreviewTemplate,
      startPreviewUser,
      stopPreview,
      exitPreview,
    ]
  );
};
// Admins keep preview target in sessionStorage, cleared on sign-out or account switch.
onSessionReset((previousUserId) => {
  writePreviewStorage(previousUserId ?? undefined, null);
});

// what this person sees of the You page: admins always see the whole page unless previewing
export const useYouPage = () => {
  const { experience } = useContext(C);
  return experience.youView;
};

const preferenceKey = (userId: number) => `lumen-prefs-v2:${userId}`;
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const cleanPrefs = (value: unknown): Partial<Prefs> => {
  const source = record(value);
  const clean: Partial<Prefs> = {};
  for (const key of [
    'narratorChoice',
    'hoverRequest',
    'wholeSeriesDefault',
    'showAnime',
    'showBooks',
    'requestOptions',
    'musicPreviews',
  ] as const)
    if (typeof source[key] === 'boolean') clean[key] = source[key];
  if (['dark', 'light', 'system'].includes(source.theme as string))
    clean.theme = source.theme as Prefs['theme'];
  const savedPlayer = asMusicPlayer(source.musicPlayer);
  if (savedPlayer) clean.musicPlayer = savedPlayer;
  if (
    typeof source.bookLibrarySource === 'string' &&
    /^(?:auto|audiobookshelf|service:(?:0|[1-9]\d{0,9}))$/.test(
      source.bookLibrarySource
    )
  )
    clean.bookLibrarySource = source.bookLibrarySource;
  if (source.rows && typeof source.rows === 'object') {
    const rows = record(source.rows);
    clean.rows = Object.fromEntries(
      (Object.keys(DEFAULT_PREFS.rows) as DiscoverRow[])
        .filter((key) => typeof rows[key] === 'boolean')
        .map((key) => [key, rows[key]])
    ) as Partial<Prefs>['rows'];
  }
  return clean;
};
const merge = (
  base: Prefs,
  over?: AdminConfig['defaults'] | Partial<Prefs>
): Prefs => {
  const next = { ...base, rows: { ...base.rows } };
  const values = record(over);
  for (const key of Object.keys(base) as (keyof Prefs)[]) {
    if (key === 'rows') {
      const rows = record(values.rows);
      for (const row of Object.keys(base.rows) as DiscoverRow[])
        if (typeof rows[row] === 'boolean') next.rows[row] = rows[row];
    } else if (key === 'theme') {
      if (['dark', 'light', 'system'].includes(values.theme as string))
        next.theme = values.theme as Prefs['theme'];
    } else if (key === 'musicPlayer') {
      const player = asMusicPlayer(values.musicPlayer);
      if (player) next.musicPlayer = player;
    } else if (key === 'bookLibrarySource') {
      if (
        typeof values.bookLibrarySource === 'string' &&
        /^(?:auto|audiobookshelf|service:(?:0|[1-9]\d{0,9}))$/.test(
          values.bookLibrarySource
        )
      )
        next.bookLibrarySource = values.bookLibrarySource;
    } else if (typeof values[key] === 'boolean') next[key] = values[key];
  }
  return next;
};

export function PrefsProvider({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const user = auth.realUser ?? auth.user;
  const userId = user?.id;
  const location = useLocation();
  const navigate = useNavigate();
  const key = userId ? preferenceKey(userId) : null;
  const [admin, setAdmin] = useState<AdminConfig>({});
  const [mine, setMine] = useState<Partial<Prefs>>(() => {
    try {
      return cleanPrefs(
        JSON.parse((key ? localStorage.getItem(key) : null) || '{}')
      );
    } catch {
      return {};
    }
  });
  const mineRef = useRef(mine);
  const latestSaveRef = useRef<Partial<Prefs> | 'load' | 'reset' | null>(null);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const preferenceRevisionRef = useRef(0);
  const [preferenceSaveError, setPreferenceSaveError] = useState<string | null>(
    null
  );
  const [preferenceLoadAttempt, setPreferenceLoadAttempt] = useState(0);
  const [adminState, setAdminState] = useState<AdminConfigState>('loading');
  const [adminAttempt, setAdminAttempt] = useState(0);
  const isAdmin = seesWholeYouPage(user?.permissions);
  const [serverExperienceConfig, setServerExperienceConfig] =
    useState<ExperienceConfig | null>(null);
  const [experienceRevision, setExperienceRevision] = useState('');
  const [memberServerView, setMemberServerView] =
    useState<ServerExperienceView | null>(null);
  const [experienceState, setExperienceState] = useState<AdminConfigState>(
    () => (user?.id ? 'loading' : 'ready')
  );
  const [experienceAttempt, setExperienceAttempt] = useState(0);
  const [preview, setPreview] = useState<ExperiencePreviewTarget | null>(() =>
    isAdmin ? readPreviewStorage(userId) : null
  );
  const [previewPerms, setPreviewPerms] = useState<PreviewPermissionsState>({
    status: 'idle',
    targetKey: '',
  });
  const canPreview = isAdmin;
  const activePreview = canPreview ? preview : null;
  useLayoutEffect(() => {
    setExperiencePreviewActive(Boolean(activePreview));
    return () => setExperiencePreviewActive(false);
  }, [activePreview]);
  const targetPermKey = previewPermissionKey(activePreview);
  useEffect(() => {
    if ((user === null || (user && !canPreview)) && preview) {
      setPreview(null);
      writePreviewStorage(userId, null);
    }
  }, [user, userId, canPreview, preview]);
  useEffect(() => {
    if (!activePreview || !user?.id) {
      setPreviewPerms({ status: 'idle', targetKey: '' });
      return;
    }
    let live = true;
    const keyForEffect = previewPermissionKey(activePreview);
    setPreviewPerms({ status: 'loading', targetKey: keyForEffect });
    if (activePreview.kind === 'user') {
      api<{ permissions?: unknown }>(`/user/${activePreview.userId}`, {
        cache: 'no-store',
      })
        .then((target) => {
          if (!live) return;
          if (!target || typeof target !== 'object') {
            setPreviewPerms({
              status: 'error',
              targetKey: keyForEffect,
              permissions: 0,
            });
            return;
          }
          const rawPerms = target.permissions;
          const valid =
            typeof rawPerms === 'number' &&
            Number.isSafeInteger(rawPerms) &&
            rawPerms >= 0 &&
            !isAdministrator(rawPerms);
          setPreviewPerms(
            valid
              ? {
                  status: 'ready',
                  targetKey: keyForEffect,
                  permissions: rawPerms,
                }
              : {
                  status: 'error',
                  targetKey: keyForEffect,
                  permissions: 0,
                }
          );
        })
        .catch(() => {
          if (!live) return;
          setPreviewPerms({
            status: 'error',
            targetKey: keyForEffect,
            permissions: 0,
          });
        });
    } else {
      api<{ defaultPermissions?: unknown }>('/settings/main', {
        cache: 'no-store',
      })
        .then((main) => {
          if (!live) return;
          const rawDefault = main?.defaultPermissions;
          const valid =
            typeof rawDefault === 'number' &&
            Number.isSafeInteger(rawDefault) &&
            rawDefault >= 0 &&
            !isAdministrator(rawDefault);
          setPreviewPerms(
            valid
              ? {
                  status: 'ready',
                  targetKey: keyForEffect,
                  permissions: rawDefault,
                }
              : { status: 'error', targetKey: keyForEffect, permissions: 0 }
          );
        })
        .catch(() => {
          if (!live) return;
          setPreviewPerms({
            status: 'error',
            targetKey: keyForEffect,
            permissions: 0,
          });
        });
    }
    return () => {
      live = false;
    };
  }, [activePreview, user?.id]);
  const updatePreview = useCallback(
    (next: ExperiencePreviewTarget | null) => {
      if (next && !canPreview) return;
      setExperiencePreviewActive(Boolean(next));
      setPreviewPerms({ status: 'idle', targetKey: '' });
      setPreview(next);
      writePreviewStorage(userId, next);
    },
    [canPreview, userId]
  );
  const captureReturnTo = useCallback(
    () =>
      sanitizePreviewReturnTo(
        `${location.pathname}${location.search}${location.hash}`
      ),
    [location.hash, location.pathname, location.search]
  );
  const startPreviewProfile = useCallback(
    (profileId: string, draft?: ExperienceProfile) => {
      const returnTo = captureReturnTo();
      updatePreview({
        kind: 'profile',
        profileId,
        ...(draft ? { draft } : {}),
        ...(returnTo ? { returnTo } : {}),
      });
      navigate('/');
    },
    [captureReturnTo, navigate, updatePreview]
  );
  const startPreviewTemplate = useCallback(
    (templateId: ExperienceTemplateId) => {
      const returnTo = captureReturnTo();
      updatePreview({
        kind: 'template',
        templateId,
        ...(returnTo ? { returnTo } : {}),
      });
      navigate('/');
    },
    [captureReturnTo, navigate, updatePreview]
  );
  const startPreviewUser = useCallback(
    (targetUserId: number, displayName: string) => {
      const returnTo = captureReturnTo();
      updatePreview({
        kind: 'user',
        userId: targetUserId,
        displayName,
        ...(returnTo ? { returnTo } : {}),
      });
      navigate('/');
    },
    [captureReturnTo, navigate, updatePreview]
  );
  const stopPreview = useCallback(() => {
    updatePreview(null);
  }, [updatePreview]);
  const exitPreview = useCallback(() => {
    const returnTo =
      sanitizePreviewReturnTo(activePreview?.returnTo) ?? '/admin/lumen';
    updatePreview(null);
    navigate(returnTo);
  }, [activePreview?.returnTo, navigate, updatePreview]);
  useEffect(() => {
    let live = true;
    setAdminState('loading');
    readLumenConfig()
      .then((value) => {
        if (!live) return;
        setAdmin(record(value ?? {}) as AdminConfig);
        setAdminState('ready');
      })
      // everyone carries on with the built-in defaults; only the admin page cares
      .catch(() => live && setAdminState('failed'));
    return () => {
      live = false;
    };
  }, [adminAttempt]);
  const retryAdminConfig = useCallback(() => {
    forgetLumenConfig();
    setAdminAttempt((n) => n + 1);
  }, []);
  useEffect(() => {
    if (!user?.id) {
      setServerExperienceConfig(null);
      setMemberServerView(null);
      setExperienceState('ready');
      return;
    }
    let live = true;
    setExperienceState('loading');
    if (isAdmin) {
      let revision = '';
      api<ExperienceConfig>('/lumen/experience', {
        cache: 'no-store',
        onResponse: (response) => {
          revision = response.headers.get('ETag') ?? '';
        },
      })
        .then((value) => {
          if (!live) return;
          setServerExperienceConfig(
            normalizeExperienceConfig(value) ?? {
              profiles: [],
              defaultProfileId: '',
              assignments: {},
            }
          );
          setExperienceRevision(revision);
          setMemberServerView(null);
          setExperienceState('ready');
        })
        .catch(() => {
          if (!live) return;
          setServerExperienceConfig(null);
          setExperienceState('failed');
        });
    } else {
      api<ServerExperienceView>('/lumen/experience/me', { cache: 'no-store' })
        .then((value) => {
          if (!live) return;
          setMemberServerView(value && typeof value === 'object' ? value : {});
          setServerExperienceConfig(null);
          setExperienceState('ready');
        })
        .catch(() => {
          if (!live) return;
          setMemberServerView(null);
          setExperienceState('failed');
        });
    }
    return () => {
      live = false;
    };
  }, [user?.id, isAdmin, experienceAttempt]);
  const retryExperienceConfig = useCallback(() => {
    setExperienceAttempt((n) => n + 1);
  }, []);
  const experienceSaved = useCallback(
    (next: ExperienceConfig, revision: string) => {
      setServerExperienceConfig(next);
      setExperienceRevision(revision);
      setExperienceState('ready');
    },
    []
  );

  const persistMine = useCallback(
    (next: Partial<Prefs> | null): Promise<void> => {
      if (!userId || !key) return Promise.resolve();
      const marker = next ?? 'reset';
      latestSaveRef.current = marker;
      setPreferenceSaveError(null);
      const write = saveQueueRef.current
        .catch(() => {})
        .then(async () => {
          await api(`/user/${userId}/settings/main`, {
            method: 'POST',
            body: JSON.stringify({ lumenPreferences: next }),
          });
        })
        .catch((error: unknown) => {
          if (latestSaveRef.current === marker)
            setPreferenceSaveError(
              error instanceof Error
                ? error.message
                : 'Could not save Lumen preferences.'
            );
          throw error;
        });
      saveQueueRef.current = write;
      return write;
    },
    [key, userId]
  );

  const retryPreferenceSave = useCallback(() => {
    if (latestSaveRef.current === 'load') {
      setPreferenceLoadAttempt((attempt) => attempt + 1);
      return;
    }
    if (latestSaveRef.current === 'reset') {
      void persistMine(null).catch(() => {});
      return;
    }
    if (latestSaveRef.current)
      void persistMine(latestSaveRef.current).catch(() => {});
  }, [persistMine]);

  useEffect(() => {
    if (!key || !userId) {
      mineRef.current = {};
      setMine({});
      latestSaveRef.current = null;
      setPreferenceSaveError(null);
      return;
    }

    let live = true;
    const revision = preferenceRevisionRef.current;
    let local: Partial<Prefs> = {};
    try {
      const stored = localStorage.getItem(key);
      if (stored) {
        local = cleanPrefs(JSON.parse(stored));
      } else {
        const previous = localStorage.getItem(`lumen-prefs:${userId}`);
        if (previous) {
          local = cleanPrefs(JSON.parse(previous));
          delete local.theme;
        }
      }
    } catch {
      local = {};
    }
    mineRef.current = local;
    setMine(local);
    latestSaveRef.current = null;
    setPreferenceSaveError(null);

    // shared with the language and menu readers of the same settings: one call, not three
    const path = `/user/${userId}/settings/main`;
    void shared(path, () => api<{ lumenPreferences?: unknown }>(path))
      .then(async (settings) => {
        if (!live || revision !== preferenceRevisionRef.current) return;
        if (settings.lumenPreferences != null) {
          const saved = cleanPrefs(settings.lumenPreferences);
          mineRef.current = saved;
          latestSaveRef.current = saved;
          setMine(saved);
          try {
            localStorage.setItem(key, JSON.stringify(saved));
            localStorage.removeItem(`lumen-prefs:${userId}`);
          } catch {
            // The authenticated server copy remains authoritative.
          }
          return;
        }

        // Upgrade preferences saved by earlier Lumen versions in this browser.
        if (Object.keys(local).length) await persistMine(local);
        else latestSaveRef.current = {};
        // Retire the legacy copy so an account reset cannot import it again.
        try {
          localStorage.removeItem(`lumen-prefs:${userId}`);
        } catch {
          // Browser storage may be blocked.
        }
      })
      .catch((error: unknown) => {
        if (live && revision === preferenceRevisionRef.current) {
          latestSaveRef.current = 'load';
          setPreferenceSaveError(
            error instanceof Error
              ? error.message
              : 'Could not load Lumen preferences.'
          );
        }
      });

    return () => {
      live = false;
    };
  }, [key, persistMine, preferenceLoadAttempt, userId]);

  const locked = useMemo(
    () =>
      new Set(
        Array.isArray(admin.locked)
          ? admin.locked.filter(
              (key) =>
                typeof key === 'string' &&
                (Object.hasOwn(DEFAULT_PREFS, key) ||
                  (key.startsWith('rows.') &&
                    Object.hasOwn(DEFAULT_PREFS.rows, key.slice(5))))
            )
          : []
      ),
    [admin]
  );
  const experience = useMemo(() => {
    const legacyFallback = {
      defaults: admin.defaults,
      locked: admin.locked,
      youPage: admin.youPage,
    };
    if (isAdmin) {
      return resolveExperience({
        adminConfig: {
          ...legacyFallback,
          experience: serverExperienceConfig ?? undefined,
        },
        permissions: user?.permissions,
        userId: user?.id,
        preview: activePreview,
      });
    }
    return buildResolvedFromServerView(memberServerView, {
      permissions: user?.permissions,
      legacyAdminConfig: legacyFallback,
    });
  }, [
    isAdmin,
    serverExperienceConfig,
    memberServerView,
    admin.defaults,
    admin.locked,
    admin.youPage,
    user?.permissions,
    user?.id,
    activePreview,
  ]);
  const prefs = useMemo(() => {
    const legacyDefaults =
      experience.source === 'template' ? admin.defaults : undefined;
    const withAdmin = merge(
      merge(DEFAULT_PREFS, legacyDefaults),
      experience.defaults as AdminConfig['defaults']
    );
    const withMine = experience.isPreview
      ? merge(withAdmin, undefined)
      : merge(withAdmin, mine);
    // locked settings always follow the admin default when legacy config applies
    if (!experience.isAdmin) {
      if (experience.source === 'template') {
        for (const k of locked) {
          if (k.startsWith('rows.')) {
            const r = k.slice(5) as DiscoverRow;
            withMine.rows[r] = withAdmin.rows[r];
          } else if (k in withAdmin)
            (withMine as unknown as Record<string, unknown>)[k] = (
              withAdmin as unknown as Record<string, unknown>
            )[k];
        }
      }
      // Enforce profile feature gates on resolved preferences
      for (const row of Object.keys(withMine.rows) as DiscoverRow[]) {
        if (experience.features.discover.rows[row] === false) {
          withMine.rows[row] = false;
        }
      }
      if (!experience.features.requesting.seasonPicker) {
        withMine.wholeSeriesDefault =
          experience.defaults.wholeSeriesDefault ?? true;
      }
      if (!experience.features.requesting.narratorChoice) {
        withMine.narratorChoice = false;
      }
      if (!experience.features.requesting.quickRequestOptions) {
        withMine.requestOptions = false;
      }
      if (!experience.features.requesting.quickRequest) {
        withMine.hoverRequest = false;
      }
      if (
        !experience.features.menu.books &&
        !experience.features.menu.audiobooks
      ) {
        withMine.showBooks = false;
      }
    }
    // no ebook or audiobook service in SeerrNG: nothing to show, whatever the setting says
    if (!services().books) withMine.showBooks = false;
    // A viewer can hide the shortcut, but only the server can offer it.
    withMine.showAnime = admin.animeShortcut === true && withMine.showAnime;
    return withMine;
  }, [admin, mine, locked, experience]);

  const set = useCallback(
    (path: string, value: boolean | string): Promise<void> => {
      const next: Partial<Prefs> = { ...mineRef.current };
      if (path.startsWith('rows.'))
        next.rows = {
          ...(mineRef.current.rows || {}),
          [path.slice(5)]: value,
        } as Prefs['rows'];
      else (next as Record<string, unknown>)[path] = value;
      mineRef.current = next;
      preferenceRevisionRef.current += 1;
      setMine(next);
      try {
        if (key) localStorage.setItem(key, JSON.stringify(next));
      } catch {
        /* Keep in-memory preferences when browser storage is blocked. */
      }
      return persistMine(next);
    },
    [key, persistMine]
  );
  const reset = useCallback((): Promise<void> => {
    const next: Partial<Prefs> & Record<string, unknown> = {
      ...mineRef.current,
    };
    const rows = { ...(next.rows ?? {}) } as Record<string, unknown>;
    for (const { path } of RESETTABLE_PREFS) {
      if (path.startsWith('rows.')) delete rows[path.slice(5)];
      else delete next[path];
    }
    if (Object.keys(rows).length) next.rows = rows as Prefs['rows'];
    else delete next.rows;
    const cleared = Object.keys(next).length ? (next as Partial<Prefs>) : {};
    mineRef.current = cleared;
    preferenceRevisionRef.current += 1;
    setMine(cleared);
    try {
      if (key) {
        if (Object.keys(cleared).length)
          localStorage.setItem(key, JSON.stringify(cleared));
        else localStorage.removeItem(key);
      }
    } catch {
      /* Storage may be blocked. */
    }
    return persistMine(Object.keys(cleared).length ? cleared : null);
  }, [key, persistMine]);

  const overrides = user?.settings?.advancedThemeOverrides;

  // theme lives on <html>, the same switch the mockup used
  // and the browser's own bar (address bar, phone status bar) follows the page, including
  // when "Device" is picked and the phone flips between light and dark
  useEffect(() => {
    const root = document.documentElement;
    for (const [key, property] of themeColors) {
      const value = overrides?.[key];
      if (isThemeColor(value)) root.style.setProperty(property, value);
    }
    root.toggleAttribute(
      'data-sidebar-gradient',
      isThemeColor(overrides?.['--theme-sidebar-start']) ||
        isThemeColor(overrides?.['--theme-sidebar-end'])
    );
    if (prefs.theme === 'system') delete root.dataset.theme;
    else root.dataset.theme = prefs.theme;
    const paintBar = () =>
      document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute(
          'content',
          getComputedStyle(root).getPropertyValue('--bg').trim() || '#0b0d11'
        );
    paintBar();
    const media = window.matchMedia?.('(prefers-color-scheme: dark)');
    media?.addEventListener('change', paintBar);
    return () => {
      media?.removeEventListener('change', paintBar);
      root.removeAttribute('data-sidebar-gradient');
      for (const [, property] of themeColors)
        root.style.removeProperty(property);
    };
  }, [prefs.theme, overrides]);

  const previewPermissionsSettled =
    Boolean(activePreview) &&
    previewPerms.targetKey === targetPermKey &&
    (previewPerms.status === 'ready' || previewPerms.status === 'error');
  const previewPermissionError =
    Boolean(activePreview) &&
    previewPerms.targetKey === targetPermKey &&
    previewPerms.status === 'error';
  const effectiveAuth = useMemo<AuthState>(() => {
    const simulatedUser: User | null | undefined =
      user && activePreview
        ? {
            ...user,
            permissions: previewPermissionsSettled
              ? previewPerms.permissions
              : 0,
          }
        : user;
    return {
      user: simulatedUser,
      realUser: user,
      previewing: Boolean(activePreview),
      previewSubjectId:
        activePreview?.kind === 'user' &&
        previewPermissionsSettled &&
        previewPerms.status === 'ready'
          ? activePreview.userId
          : undefined,
      unreachable: auth.unreachable,
      refresh: auth.refresh,
      signOut: auth.signOut,
    };
  }, [
    user,
    activePreview,
    previewPermissionsSettled,
    previewPerms,
    auth.unreachable,
    auth.refresh,
    auth.signOut,
  ]);

  return (
    <AuthContext.Provider value={effectiveAuth}>
      <C.Provider
        value={{
          prefs,
          adminConfig: admin,
          adminConfigState: adminState,
          retryAdminConfig,
          experienceConfig: serverExperienceConfig,
          experienceRevision,
          experienceState,
          retryExperienceConfig,
          experienceSaved,
          locked,
          seerrPublicUrl: admin.seerrPublicUrl,
          audiobookshelfUrl: admin.audiobookshelfUrl,
          kavitaUrl: admin.kavitaUrl,
          set,
          reset,
          preferenceSaveError,
          retryPreferenceSave,
          experience,
          preview: activePreview,
          previewPermissionError,
          startPreviewProfile,
          startPreviewTemplate,
          startPreviewUser,
          stopPreview,
          exitPreview,
          adminSaved: (c: AdminConfig) => {
            forgetLumenConfig();
            setAdmin(c);
            setAdminState('ready');
          },
        }}
      >
        {children}
      </C.Provider>
    </AuthContext.Provider>
  );
}
