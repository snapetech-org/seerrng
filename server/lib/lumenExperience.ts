import { MediaType } from '@server/constants/media';
import {
  MOVIE_MATURITY_LIMITS,
  TV_MATURITY_LIMITS,
} from '@server/constants/videoMaturity';
import type {
  MovieMaturityLimit,
  TvMaturityLimit,
} from '@server/interfaces/api/userSettingsInterfaces';
import { Permission } from '@server/lib/permissions';

// Profiles are presentation + optional server-enforced content/request limits,
// never permission grants: a profile can never make permissions looser, and admins
// (Permission.ADMIN) are never restricted by a profile.

export const MAX_LUMEN_EXPERIENCE_PROFILES = 50;
export const MAX_LUMEN_EXPERIENCE_NAME_LENGTH = 60;
export const MAX_LUMEN_EXPERIENCE_ID_LENGTH = 40;
export const MAX_LUMEN_EXPERIENCE_BODY_BYTES = 256 * 1024;
export const LUMEN_EXPERIENCE_ID_RE = /^[a-z0-9-]{1,40}$/;
export const LUMEN_EXPERIENCE_USER_KEY_RE = /^[1-9]\d{0,9}$/;

export const EXPERIENCE_TEMPLATE_IDS = [
  'simple',
  'standard',
  'full',
  'kids',
] as const;
export type ExperienceTemplateId = (typeof EXPERIENCE_TEMPLATE_IDS)[number];
const EXPERIENCE_TEMPLATE_ID_SET = new Set<string>(EXPERIENCE_TEMPLATE_IDS);

export const EXPERIENCE_TEMPLATE_LABELS: Record<ExperienceTemplateId, string> =
  {
    simple: 'Simple',
    standard: 'Standard',
    full: 'Full',
    kids: 'Kids',
  };

export const EXPERIENCE_REQUEST_TYPE_KEYS = [
  'movie',
  'tv',
  'music',
  'book',
  'comic',
  'magazine',
  'sports',
  'adult',
  'software',
] as const;
export type ExperienceRequestTypeKey =
  (typeof EXPERIENCE_REQUEST_TYPE_KEYS)[number];

export const EXPERIENCE_ASSIGNMENT_SOURCES = ['admin', 'invite'] as const;
export type ExperienceAssignmentSource =
  (typeof EXPERIENCE_ASSIGNMENT_SOURCES)[number];
const EXPERIENCE_ASSIGNMENT_SOURCE_SET = new Set<string>(
  EXPERIENCE_ASSIGNMENT_SOURCES
);

const MOVIE_RATING_LIMIT_SET = new Set<string>(MOVIE_MATURITY_LIMITS);
const TV_RATING_LIMIT_SET = new Set<string>(TV_MATURITY_LIMITS);

export const DISCOVER_ROW_KEYS = [
  'hero',
  'newOnPlex',
  'trendingMovies',
  'popularSeries',
  'audiobooks',
  'books',
  'comingSoon',
  'genres',
] as const;
export type DiscoverRowKey = (typeof DISCOVER_ROW_KEYS)[number];

export const EXPERIENCE_MENU_KEYS = [
  'discover',
  'search',
  'movies',
  'series',
  'books',
  'audiobooks',
  'music',
  'podcasts',
  'comics',
  'magazines',
  'games',
  'software',
  'patches',
  'sports',
  'adult',
  'bookRecommendations',
  'collectorPicks',
  'share',
  'requests',
  'following',
  'downloads',
  'indexerSearch',
  'issues',
  'blocklist',
  'watchlist',
  'myMedia',
  'swipe',
  'watchSessions',
  'recordings',
  'calendar',
  'comingSoon',
  'providers',
  'you',
] as const;
export type ExperienceMenuKey = (typeof EXPERIENCE_MENU_KEYS)[number];

export const YOU_SECTION_KEYS = [
  'appearance',
  'play',
  'requesting',
  'discoverRows',
  'importLists',
  'requestLimits',
  'libraryTools',
  'more',
] as const;
export type YouSectionKey = (typeof YOU_SECTION_KEYS)[number];

export const ALLOWED_EXPERIENCE_SETTING_IDS = [
  'you-my-profile',
  'you-account-settings',
  'you-display-name',
  'you-email',
  'you-theme',
  'you-card-title-view',
  'you-display-language',
  'you-metadata-language',
  'you-regional-format',
  'you-discover-region',
  'you-streaming-region',
  'you-discover-language',
  'you-preferred-language-all',
  'you-preferred-language-overrides',
  'you-card-titles-detail',
  'you-book-home-sections',
  'you-discover-rows',
  'you-reset-preferences',
  'you-quick-request',
  'you-whole-series',
  'you-narrator-choice',
  'you-request-options',
  'you-show-books',
  'you-request-limits',
  'you-streaming-subscriptions',
  'you-request-root-folders',
  'you-import-lists',
  'you-watchlist-sync',
  'you-tv-watch-gate',
  'you-tv-episode-queue',
  'you-notifications',
  'you-notification-email',
  'you-notification-openpgp',
  'you-notification-discord',
  'you-notification-telegram',
  'you-notification-pushbullet',
  'you-notification-pushover',
  'you-notification-webpush',
  'you-linked-accounts',
  'you-link-media-server',
  'you-link-identity-provider',
  'you-tracking-accounts',
  'you-music-player',
  'you-music-previews',
  'you-library-tools',
  'you-password',
  'you-client-tokens',
  'you-saved-client-tokens',
  'you-permissions-view',
  'you-media-server-info',
] as const;

const ALLOWED_SETTING_ID_SET = new Set<string>(ALLOWED_EXPERIENCE_SETTING_IDS);
const ALLOWED_DISCOVER_FEATURE_KEYS = new Set([
  'rows',
  'configuredShelves',
  'bookShelves',
  'ratingsPopover',
]);
const ALLOWED_REQUESTING_KEYS = new Set([
  'serverQualityPicker',
  'seasonPicker',
  'narratorChoice',
  'quickRequest',
  'quickRequestOptions',
]);
const ALLOWED_DEFAULT_BOOL_KEYS = [
  'narratorChoice',
  'hoverRequest',
  'wholeSeriesDefault',
  'showBooks',
  'requestOptions',
  'musicPreviews',
] as const;
const ALLOWED_DEFAULT_KEYS = new Set([
  ...ALLOWED_DEFAULT_BOOL_KEYS,
  'rows',
  'theme',
  'musicPlayer',
]);
const ALLOWED_MUSIC_PLAYERS = new Set(['aurral', 'plex', 'hearth', 'shelf']);

const SIMPLE_DISABLED_MENU = new Set<ExperienceMenuKey>([
  'swipe',
  'calendar',
  'comingSoon',
  'providers',
  'watchSessions',
  'collectorPicks',
  'following',
  'games',
  'patches',
  'software',
  'share',
  'bookRecommendations',
  'music',
  'podcasts',
  'comics',
  'magazines',
  'sports',
  'adult',
  'downloads',
  'indexerSearch',
  'blocklist',
  'watchlist',
  'myMedia',
  'recordings',
  'issues',
]);

export interface LumenExperienceContentRating {
  maxMovie?: MovieMaturityLimit;
  maxTv?: TvMaturityLimit;
}

export interface LumenExperienceContentRatingOverride {
  maxMovie?: MovieMaturityLimit | null;
  maxTv?: TvMaturityLimit | null;
}

export interface LumenExperienceFeatures {
  menu: Record<ExperienceMenuKey, boolean>;
  discover: {
    rows: Record<DiscoverRowKey, boolean>;
    configuredShelves: boolean;
    bookShelves: boolean;
    ratingsPopover: boolean;
  };
  requesting: {
    serverQualityPicker: boolean;
    seasonPicker: boolean;
    narratorChoice: boolean;
    quickRequest: boolean;
    quickRequestOptions: boolean;
  };
  youPage: {
    hidePage: boolean;
    sections: Record<YouSectionKey, boolean>;
  };
  contentRating: LumenExperienceContentRating;
  requestTypes: Record<ExperienceRequestTypeKey, boolean>;
}

export interface LumenExperienceFeatureOverrides {
  menu?: Partial<Record<ExperienceMenuKey, boolean>>;
  discover?: {
    rows?: Partial<Record<DiscoverRowKey, boolean>>;
    configuredShelves?: boolean;
    bookShelves?: boolean;
    ratingsPopover?: boolean;
  };
  requesting?: {
    serverQualityPicker?: boolean;
    seasonPicker?: boolean;
    narratorChoice?: boolean;
    quickRequest?: boolean;
    quickRequestOptions?: boolean;
  };
  youPage?: {
    hidePage?: boolean;
    sections?: Partial<Record<YouSectionKey, boolean>>;
  };
  contentRating?: LumenExperienceContentRatingOverride;
  requestTypes?: Partial<Record<ExperienceRequestTypeKey, boolean>>;
}

export interface LumenExperiencePrefsDefaults {
  rows?: Partial<Record<DiscoverRowKey, boolean>>;
  narratorChoice?: boolean;
  hoverRequest?: boolean;
  wholeSeriesDefault?: boolean;
  showBooks?: boolean;
  requestOptions?: boolean;
  theme?: 'dark' | 'light' | 'system';
  musicPlayer?: string;
  musicPreviews?: boolean;
}

export interface LumenExperienceProfile {
  id: string;
  name: string;
  basedOn: ExperienceTemplateId | null;
  features: LumenExperienceFeatures;
  settings: {
    hidden: string[];
    defaults: LumenExperiencePrefsDefaults;
  };
}

export interface LumenExperienceOverrides {
  features?: LumenExperienceFeatureOverrides;
  hidden?: string[];
  shown?: string[];
  defaults?: LumenExperiencePrefsDefaults;
}

export interface LumenExperienceAssignment {
  profileId: string;
  overrides?: LumenExperienceOverrides;
  source?: ExperienceAssignmentSource;
}

export interface LumenExperienceConfig {
  profiles: LumenExperienceProfile[];
  defaultProfileId: string;
  assignments: Record<string, LumenExperienceAssignment>;
}

export interface ResolvedLumenExperienceView {
  configured: boolean;
  source: 'template' | 'profile';
  templateId: ExperienceTemplateId | null;
  profileId: string | null;
  profileName: string;
  features: LumenExperienceFeatures;
  hiddenSettings: string[];
  defaults: LumenExperiencePrefsDefaults;
}

export const DEFAULT_LUMEN_EXPERIENCE_CONFIG: LumenExperienceConfig = {
  profiles: [],
  defaultProfileId: '',
  assignments: {},
};

export class LumenExperienceValidationError extends Error {
  public readonly status = 400;

  constructor(message: string) {
    super(message);
    this.name = 'LumenExperienceValidationError';
  }
}

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

const makeRecord = <K extends string>(
  keys: readonly K[],
  value: boolean
): Record<K, boolean> =>
  Object.fromEntries(keys.map((k) => [k, value])) as Record<K, boolean>;

export const makeStandardFeatures = (): LumenExperienceFeatures => ({
  menu: makeRecord(EXPERIENCE_MENU_KEYS, true),
  discover: {
    rows: makeRecord(DISCOVER_ROW_KEYS, true),
    configuredShelves: true,
    bookShelves: true,
    ratingsPopover: true,
  },
  requesting: {
    serverQualityPicker: true,
    seasonPicker: true,
    narratorChoice: true,
    quickRequest: true,
    quickRequestOptions: true,
  },
  youPage: {
    hidePage: false,
    sections: makeRecord(YOU_SECTION_KEYS, true),
  },
  contentRating: {},
  requestTypes: makeRecord(EXPERIENCE_REQUEST_TYPE_KEYS, true),
});

const templateBaseFeatures = (
  basedOn: ExperienceTemplateId | null
): LumenExperienceFeatures => {
  const base = makeStandardFeatures();
  if (basedOn !== 'simple' && basedOn !== 'kids') return base;
  for (const key of EXPERIENCE_MENU_KEYS) {
    if (SIMPLE_DISABLED_MENU.has(key)) base.menu[key] = false;
  }
  base.discover.rows.comingSoon = false;
  base.discover.configuredShelves = false;
  base.discover.bookShelves = false;
  base.discover.ratingsPopover = false;
  base.requesting.serverQualityPicker = false;
  base.requesting.seasonPicker = false;
  base.requesting.narratorChoice = false;
  base.requesting.quickRequestOptions = false;
  base.youPage.sections.play = false;
  base.youPage.sections.requesting = false;
  base.youPage.sections.discoverRows = false;
  base.youPage.sections.importLists = false;
  base.youPage.sections.libraryTools = false;
  base.youPage.sections.more = false;
  if (basedOn === 'kids') {
    base.contentRating = {
      maxMovie: 'PG',
      maxTv: 'TV-PG',
    };
    base.requestTypes.adult = false;
    base.requestTypes.sports = false;
    base.requestTypes.software = false;
  }
  return base;
};

/** A fresh copy of a template's features (used by tests and tooling). */
export const makeTemplateFeatures = (
  templateId: ExperienceTemplateId
): LumenExperienceFeatures => templateBaseFeatures(templateId);

const cloneFeatures = (
  features: LumenExperienceFeatures
): LumenExperienceFeatures => ({
  menu: { ...features.menu },
  discover: {
    rows: { ...features.discover.rows },
    configuredShelves: features.discover.configuredShelves,
    bookShelves: features.discover.bookShelves,
    ratingsPopover: features.discover.ratingsPopover,
  },
  requesting: { ...features.requesting },
  youPage: {
    hidePage: features.youPage.hidePage,
    sections: { ...features.youPage.sections },
  },
  contentRating: { ...(features.contentRating ?? {}) },
  requestTypes: {
    ...makeRecord(EXPERIENCE_REQUEST_TYPE_KEYS, true),
    ...(features.requestTypes ?? {}),
  },
});

const validateBooleanMap = <K extends string>(
  raw: unknown,
  allowedKeys: readonly K[],
  label: string
): Partial<Record<K, boolean>> => {
  if (!isPlainObject(raw)) {
    throw new LumenExperienceValidationError(`${label} must be an object.`);
  }
  const allowed = new Set<string>(allowedKeys);
  const out: Partial<Record<K, boolean>> = {};
  for (const [key, val] of Object.entries(raw)) {
    if (!allowed.has(key)) {
      throw new LumenExperienceValidationError(
        `Unknown key "${key}" in ${label}.`
      );
    }
    if (typeof val !== 'boolean') {
      throw new LumenExperienceValidationError(
        `Value for "${key}" in ${label} must be a boolean.`
      );
    }
    out[key as K] = val;
  }
  return out;
};

const validateDefaults = (raw: unknown): LumenExperiencePrefsDefaults => {
  if (!isPlainObject(raw)) {
    throw new LumenExperienceValidationError('defaults must be an object.');
  }
  const out: LumenExperiencePrefsDefaults = {};
  for (const key of Object.keys(raw)) {
    if (!ALLOWED_DEFAULT_KEYS.has(key)) {
      throw new LumenExperienceValidationError(`Unknown default key "${key}".`);
    }
  }
  for (const key of ALLOWED_DEFAULT_BOOL_KEYS) {
    if (key in raw) {
      if (typeof raw[key] !== 'boolean') {
        throw new LumenExperienceValidationError(
          `Default "${key}" must be a boolean.`
        );
      }
      out[key] = raw[key];
    }
  }
  if ('theme' in raw) {
    if (
      raw.theme !== 'dark' &&
      raw.theme !== 'light' &&
      raw.theme !== 'system'
    ) {
      throw new LumenExperienceValidationError(
        'Default theme must be dark, light, or system.'
      );
    }
    out.theme = raw.theme;
  }
  if ('musicPlayer' in raw) {
    if (
      typeof raw.musicPlayer !== 'string' ||
      !ALLOWED_MUSIC_PLAYERS.has(raw.musicPlayer)
    ) {
      throw new LumenExperienceValidationError(
        'Default musicPlayer must be a supported music player.'
      );
    }
    out.musicPlayer = raw.musicPlayer;
  }
  if ('rows' in raw) {
    const rows = validateBooleanMap(
      raw.rows,
      DISCOVER_ROW_KEYS,
      'defaults.rows'
    );
    if (Object.keys(rows).length) out.rows = rows;
  }
  return out;
};

const validateSettingIdList = (raw: unknown, label: string): string[] => {
  if (!Array.isArray(raw)) {
    throw new LumenExperienceValidationError(`${label} must be an array.`);
  }
  if (raw.length > 100) {
    throw new LumenExperienceValidationError(
      `${label} cannot contain more than 100 items.`
    );
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'string' || !ALLOWED_SETTING_ID_SET.has(entry)) {
      throw new LumenExperienceValidationError(
        `Unknown setting identifier in ${label}.`
      );
    }
    if (!seen.has(entry)) {
      seen.add(entry);
      out.push(entry);
    }
  }
  return out;
};

const ALLOWED_CONTENT_RATING_KEYS = new Set(['maxMovie', 'maxTv']);

const validateContentRating = (
  raw: unknown,
  label: string
): LumenExperienceContentRating => {
  if (!isPlainObject(raw)) {
    throw new LumenExperienceValidationError(`${label} must be an object.`);
  }
  for (const key of Object.keys(raw)) {
    if (!ALLOWED_CONTENT_RATING_KEYS.has(key)) {
      throw new LumenExperienceValidationError(
        `Unknown key "${key}" in ${label}.`
      );
    }
  }
  const out: LumenExperienceContentRating = {};
  if (
    'maxMovie' in raw &&
    raw.maxMovie !== undefined &&
    raw.maxMovie !== null
  ) {
    if (
      typeof raw.maxMovie !== 'string' ||
      !MOVIE_RATING_LIMIT_SET.has(raw.maxMovie)
    ) {
      throw new LumenExperienceValidationError(
        `Invalid ${label}.maxMovie value.`
      );
    }
    out.maxMovie = raw.maxMovie as MovieMaturityLimit;
  }
  if ('maxTv' in raw && raw.maxTv !== undefined && raw.maxTv !== null) {
    if (typeof raw.maxTv !== 'string' || !TV_RATING_LIMIT_SET.has(raw.maxTv)) {
      throw new LumenExperienceValidationError(`Invalid ${label}.maxTv value.`);
    }
    out.maxTv = raw.maxTv as TvMaturityLimit;
  }
  return out;
};

const validateContentRatingOverride = (
  raw: unknown,
  label: string
): LumenExperienceContentRatingOverride => {
  if (!isPlainObject(raw)) {
    throw new LumenExperienceValidationError(`${label} must be an object.`);
  }
  for (const key of Object.keys(raw)) {
    if (!ALLOWED_CONTENT_RATING_KEYS.has(key)) {
      throw new LumenExperienceValidationError(
        `Unknown key "${key}" in ${label}.`
      );
    }
  }
  const out: LumenExperienceContentRatingOverride = {};
  if ('maxMovie' in raw && raw.maxMovie !== undefined) {
    if (
      raw.maxMovie !== null &&
      (typeof raw.maxMovie !== 'string' ||
        !MOVIE_RATING_LIMIT_SET.has(raw.maxMovie))
    ) {
      throw new LumenExperienceValidationError(
        `Invalid ${label}.maxMovie value.`
      );
    }
    out.maxMovie = raw.maxMovie as MovieMaturityLimit | null;
  }
  if ('maxTv' in raw && raw.maxTv !== undefined) {
    if (
      raw.maxTv !== null &&
      (typeof raw.maxTv !== 'string' || !TV_RATING_LIMIT_SET.has(raw.maxTv))
    ) {
      throw new LumenExperienceValidationError(`Invalid ${label}.maxTv value.`);
    }
    out.maxTv = raw.maxTv as TvMaturityLimit | null;
  }
  return out;
};

const validateFeatures = (
  raw: unknown,
  base: LumenExperienceFeatures
): LumenExperienceFeatures => {
  if (!isPlainObject(raw)) {
    throw new LumenExperienceValidationError('features must be an object.');
  }
  const allowedTop = new Set([
    'menu',
    'discover',
    'requesting',
    'youPage',
    'contentRating',
    'requestTypes',
  ]);
  for (const key of Object.keys(raw)) {
    if (!allowedTop.has(key)) {
      throw new LumenExperienceValidationError(
        `Unknown features key "${key}".`
      );
    }
  }

  const next = cloneFeatures(base);

  if (!('menu' in raw)) {
    throw new LumenExperienceValidationError('features.menu is required.');
  }
  Object.assign(
    next.menu,
    validateBooleanMap(raw.menu, EXPERIENCE_MENU_KEYS, 'features.menu')
  );

  if (!isPlainObject(raw.discover)) {
    throw new LumenExperienceValidationError(
      'features.discover must be an object.'
    );
  }
  for (const key of Object.keys(raw.discover)) {
    if (!ALLOWED_DISCOVER_FEATURE_KEYS.has(key)) {
      throw new LumenExperienceValidationError(
        `Unknown features.discover key "${key}".`
      );
    }
  }
  if ('rows' in raw.discover) {
    Object.assign(
      next.discover.rows,
      validateBooleanMap(
        raw.discover.rows,
        DISCOVER_ROW_KEYS,
        'features.discover.rows'
      )
    );
  }
  for (const key of [
    'configuredShelves',
    'bookShelves',
    'ratingsPopover',
  ] as const) {
    if (key in raw.discover) {
      if (typeof raw.discover[key] !== 'boolean') {
        throw new LumenExperienceValidationError(
          `features.discover.${key} must be a boolean.`
        );
      }
      next.discover[key] = raw.discover[key];
    }
  }

  if (!isPlainObject(raw.requesting)) {
    throw new LumenExperienceValidationError(
      'features.requesting must be an object.'
    );
  }
  for (const key of Object.keys(raw.requesting)) {
    if (!ALLOWED_REQUESTING_KEYS.has(key)) {
      throw new LumenExperienceValidationError(
        `Unknown features.requesting key "${key}".`
      );
    }
  }
  for (const key of [
    'serverQualityPicker',
    'seasonPicker',
    'narratorChoice',
    'quickRequest',
    'quickRequestOptions',
  ] as const) {
    if (key in raw.requesting) {
      if (typeof raw.requesting[key] !== 'boolean') {
        throw new LumenExperienceValidationError(
          `features.requesting.${key} must be a boolean.`
        );
      }
      next.requesting[key] = raw.requesting[key];
    }
  }

  if (!isPlainObject(raw.youPage)) {
    throw new LumenExperienceValidationError(
      'features.youPage must be an object.'
    );
  }
  for (const key of Object.keys(raw.youPage)) {
    if (key !== 'hidePage' && key !== 'sections') {
      throw new LumenExperienceValidationError(
        `Unknown features.youPage key "${key}".`
      );
    }
  }
  if ('hidePage' in raw.youPage) {
    if (typeof raw.youPage.hidePage !== 'boolean') {
      throw new LumenExperienceValidationError(
        'features.youPage.hidePage must be a boolean.'
      );
    }
    next.youPage.hidePage = raw.youPage.hidePage;
  }
  if ('sections' in raw.youPage) {
    Object.assign(
      next.youPage.sections,
      validateBooleanMap(
        raw.youPage.sections,
        YOU_SECTION_KEYS,
        'features.youPage.sections'
      )
    );
  }

  if ('contentRating' in raw) {
    next.contentRating = validateContentRating(
      raw.contentRating,
      'features.contentRating'
    );
  }

  if ('requestTypes' in raw) {
    Object.assign(
      next.requestTypes,
      validateBooleanMap(
        raw.requestTypes,
        EXPERIENCE_REQUEST_TYPE_KEYS,
        'features.requestTypes'
      )
    );
  }

  return next;
};

const validateFeatureOverrides = (
  raw: unknown
): LumenExperienceFeatureOverrides | undefined => {
  if (!isPlainObject(raw)) {
    throw new LumenExperienceValidationError(
      'overrides.features must be an object.'
    );
  }
  const allowedTop = new Set([
    'menu',
    'discover',
    'requesting',
    'youPage',
    'contentRating',
    'requestTypes',
  ]);
  for (const key of Object.keys(raw)) {
    if (!allowedTop.has(key)) {
      throw new LumenExperienceValidationError(
        `Unknown overrides.features key "${key}".`
      );
    }
  }
  const out: LumenExperienceFeatureOverrides = {};

  if ('menu' in raw) {
    const menu = validateBooleanMap(
      raw.menu,
      EXPERIENCE_MENU_KEYS,
      'overrides.features.menu'
    );
    if (Object.keys(menu).length) out.menu = menu;
  }

  if ('discover' in raw) {
    if (!isPlainObject(raw.discover)) {
      throw new LumenExperienceValidationError(
        'overrides.features.discover must be an object.'
      );
    }
    for (const key of Object.keys(raw.discover)) {
      if (!ALLOWED_DISCOVER_FEATURE_KEYS.has(key)) {
        throw new LumenExperienceValidationError(
          `Unknown overrides.features.discover key "${key}".`
        );
      }
    }
    const discover: NonNullable<LumenExperienceFeatureOverrides['discover']> =
      {};
    if ('rows' in raw.discover) {
      const rows = validateBooleanMap(
        raw.discover.rows,
        DISCOVER_ROW_KEYS,
        'overrides.features.discover.rows'
      );
      if (Object.keys(rows).length) discover.rows = rows;
    }
    for (const key of [
      'configuredShelves',
      'bookShelves',
      'ratingsPopover',
    ] as const) {
      if (key in raw.discover) {
        if (typeof raw.discover[key] !== 'boolean') {
          throw new LumenExperienceValidationError(
            `overrides.features.discover.${key} must be a boolean.`
          );
        }
        discover[key] = raw.discover[key];
      }
    }
    if (Object.keys(discover).length) out.discover = discover;
  }

  if ('requesting' in raw) {
    if (!isPlainObject(raw.requesting)) {
      throw new LumenExperienceValidationError(
        'overrides.features.requesting must be an object.'
      );
    }
    for (const key of Object.keys(raw.requesting)) {
      if (!ALLOWED_REQUESTING_KEYS.has(key)) {
        throw new LumenExperienceValidationError(
          `Unknown overrides.features.requesting key "${key}".`
        );
      }
    }
    const requesting: NonNullable<
      LumenExperienceFeatureOverrides['requesting']
    > = {};
    for (const key of [
      'serverQualityPicker',
      'seasonPicker',
      'narratorChoice',
      'quickRequest',
      'quickRequestOptions',
    ] as const) {
      if (key in raw.requesting) {
        if (typeof raw.requesting[key] !== 'boolean') {
          throw new LumenExperienceValidationError(
            `overrides.features.requesting.${key} must be a boolean.`
          );
        }
        requesting[key] = raw.requesting[key];
      }
    }
    if (Object.keys(requesting).length) out.requesting = requesting;
  }

  if ('youPage' in raw) {
    if (!isPlainObject(raw.youPage)) {
      throw new LumenExperienceValidationError(
        'overrides.features.youPage must be an object.'
      );
    }
    for (const key of Object.keys(raw.youPage)) {
      if (key !== 'hidePage' && key !== 'sections') {
        throw new LumenExperienceValidationError(
          `Unknown overrides.features.youPage key "${key}".`
        );
      }
    }
    const youPage: NonNullable<LumenExperienceFeatureOverrides['youPage']> = {};
    if ('hidePage' in raw.youPage) {
      if (typeof raw.youPage.hidePage !== 'boolean') {
        throw new LumenExperienceValidationError(
          'overrides.features.youPage.hidePage must be a boolean.'
        );
      }
      youPage.hidePage = raw.youPage.hidePage;
    }
    if ('sections' in raw.youPage) {
      const sections = validateBooleanMap(
        raw.youPage.sections,
        YOU_SECTION_KEYS,
        'overrides.features.youPage.sections'
      );
      if (Object.keys(sections).length) youPage.sections = sections;
    }
    if (Object.keys(youPage).length) out.youPage = youPage;
  }

  if ('contentRating' in raw) {
    const contentRating = validateContentRatingOverride(
      raw.contentRating,
      'overrides.features.contentRating'
    );
    if (Object.keys(contentRating).length) out.contentRating = contentRating;
  }

  if ('requestTypes' in raw) {
    const requestTypes = validateBooleanMap(
      raw.requestTypes,
      EXPERIENCE_REQUEST_TYPE_KEYS,
      'overrides.features.requestTypes'
    );
    if (Object.keys(requestTypes).length) out.requestTypes = requestTypes;
  }

  return Object.keys(out).length ? out : undefined;
};

const validateOverrides = (
  raw: unknown
): LumenExperienceOverrides | undefined => {
  if (!isPlainObject(raw)) {
    throw new LumenExperienceValidationError('overrides must be an object.');
  }
  for (const key of Object.keys(raw)) {
    if (
      key !== 'features' &&
      key !== 'hidden' &&
      key !== 'shown' &&
      key !== 'defaults'
    ) {
      throw new LumenExperienceValidationError(
        `Unknown overrides key "${key}".`
      );
    }
  }
  const out: LumenExperienceOverrides = {};
  if ('features' in raw) {
    const features = validateFeatureOverrides(raw.features);
    if (features) out.features = features;
  }
  if ('hidden' in raw) {
    const hidden = validateSettingIdList(raw.hidden, 'overrides.hidden');
    if (hidden.length) out.hidden = hidden;
  }
  if ('shown' in raw) {
    const shown = validateSettingIdList(raw.shown, 'overrides.shown');
    if (shown.length) out.shown = shown;
  }
  if ('defaults' in raw) {
    const defaults = validateDefaults(raw.defaults);
    if (Object.keys(defaults).length) out.defaults = defaults;
  }
  return Object.keys(out).length ? out : undefined;
};

export const validateAndNormalizeLumenExperience = (
  raw: unknown,
  existingUserIds: ReadonlySet<number>
): LumenExperienceConfig => {
  if (!isPlainObject(raw)) {
    throw new LumenExperienceValidationError(
      'Experience configuration must be an object.'
    );
  }
  for (const key of Object.keys(raw)) {
    if (
      key !== 'profiles' &&
      key !== 'defaultProfileId' &&
      key !== 'assignments'
    ) {
      throw new LumenExperienceValidationError(
        `Unknown top-level key "${key}".`
      );
    }
  }
  if (!Array.isArray(raw.profiles)) {
    throw new LumenExperienceValidationError('profiles must be an array.');
  }
  if (raw.profiles.length > MAX_LUMEN_EXPERIENCE_PROFILES) {
    throw new LumenExperienceValidationError(
      `profiles cannot contain more than ${MAX_LUMEN_EXPERIENCE_PROFILES} entries.`
    );
  }

  const profiles: LumenExperienceProfile[] = [];
  const profileIds = new Set<string>();

  for (const item of raw.profiles) {
    if (!isPlainObject(item)) {
      throw new LumenExperienceValidationError(
        'Each profile must be an object.'
      );
    }
    for (const key of Object.keys(item)) {
      if (
        key !== 'id' &&
        key !== 'name' &&
        key !== 'basedOn' &&
        key !== 'features' &&
        key !== 'settings'
      ) {
        throw new LumenExperienceValidationError(
          `Unknown profile key "${key}".`
        );
      }
    }
    if (typeof item.id !== 'string' || !LUMEN_EXPERIENCE_ID_RE.test(item.id)) {
      throw new LumenExperienceValidationError(
        'Profile id must match ^[a-z0-9-]{1,40}$.'
      );
    }
    if (profileIds.has(item.id)) {
      throw new LumenExperienceValidationError(
        `Duplicate profile id "${item.id}".`
      );
    }
    if (typeof item.name !== 'string') {
      throw new LumenExperienceValidationError(
        'Profile name must be a string.'
      );
    }
    const name = item.name.trim();
    if (!name || name.length > MAX_LUMEN_EXPERIENCE_NAME_LENGTH) {
      throw new LumenExperienceValidationError(
        `Profile name must be 1 to ${MAX_LUMEN_EXPERIENCE_NAME_LENGTH} characters after trimming.`
      );
    }
    const basedOn = item.basedOn;
    if (
      basedOn !== null &&
      basedOn !== 'simple' &&
      basedOn !== 'standard' &&
      basedOn !== 'full' &&
      basedOn !== 'kids'
    ) {
      throw new LumenExperienceValidationError(
        'Profile basedOn must be simple, standard, full, kids, or null.'
      );
    }

    const features = validateFeatures(
      item.features,
      templateBaseFeatures(basedOn)
    );

    if (!isPlainObject(item.settings)) {
      throw new LumenExperienceValidationError(
        'Profile settings must be an object.'
      );
    }
    for (const key of Object.keys(item.settings)) {
      if (key !== 'hidden' && key !== 'defaults') {
        throw new LumenExperienceValidationError(
          `Unknown profile.settings key "${key}".`
        );
      }
    }
    const hidden =
      'hidden' in item.settings
        ? validateSettingIdList(item.settings.hidden, 'profile.settings.hidden')
        : [];
    const defaults =
      'defaults' in item.settings
        ? validateDefaults(item.settings.defaults)
        : {};

    profileIds.add(item.id);
    profiles.push({
      id: item.id,
      name,
      basedOn,
      features,
      settings: { hidden, defaults },
    });
  }

  if (typeof raw.defaultProfileId !== 'string') {
    throw new LumenExperienceValidationError(
      'defaultProfileId must be a string.'
    );
  }
  const requestedDefault = raw.defaultProfileId.trim();
  let defaultProfileId = '';
  if (profiles.length === 0) {
    if (requestedDefault !== '') {
      throw new LumenExperienceValidationError(
        'defaultProfileId must be empty when there are no profiles.'
      );
    }
  } else {
    defaultProfileId = requestedDefault || profiles[0].id;
    if (!profileIds.has(defaultProfileId)) {
      throw new LumenExperienceValidationError(
        `defaultProfileId "${defaultProfileId}" does not match any profile.`
      );
    }
  }

  if (!isPlainObject(raw.assignments)) {
    throw new LumenExperienceValidationError('assignments must be an object.');
  }
  const assignments: Record<string, LumenExperienceAssignment> = {};
  for (const [userKey, entry] of Object.entries(raw.assignments)) {
    if (!LUMEN_EXPERIENCE_USER_KEY_RE.test(userKey)) {
      throw new LumenExperienceValidationError(
        `Invalid user id key "${userKey}" in assignments.`
      );
    }
    const numericId = Number(userKey);
    if (!Number.isSafeInteger(numericId) || !existingUserIds.has(numericId)) {
      throw new LumenExperienceValidationError(
        `User ${userKey} in assignments does not exist.`
      );
    }
    if (!isPlainObject(entry)) {
      throw new LumenExperienceValidationError(
        `Assignment for user ${userKey} must be an object.`
      );
    }
    for (const key of Object.keys(entry)) {
      if (key !== 'profileId' && key !== 'overrides' && key !== 'source') {
        throw new LumenExperienceValidationError(
          `Unknown assignment key "${key}".`
        );
      }
    }
    if (
      typeof entry.profileId !== 'string' ||
      (!profileIds.has(entry.profileId) &&
        !EXPERIENCE_TEMPLATE_ID_SET.has(entry.profileId))
    ) {
      throw new LumenExperienceValidationError(
        `Assignment profileId for user ${userKey} does not match any profile or template.`
      );
    }
    let source: ExperienceAssignmentSource | undefined;
    if ('source' in entry && entry.source !== undefined) {
      if (
        typeof entry.source !== 'string' ||
        !EXPERIENCE_ASSIGNMENT_SOURCE_SET.has(entry.source)
      ) {
        throw new LumenExperienceValidationError(
          `Assignment source for user ${userKey} must be admin or invite.`
        );
      }
      source = entry.source as ExperienceAssignmentSource;
    }
    const overrides =
      'overrides' in entry ? validateOverrides(entry.overrides) : undefined;
    assignments[userKey] = {
      profileId: entry.profileId,
      ...(overrides ? { overrides } : {}),
      ...(source ? { source } : {}),
    };
  }

  return {
    profiles,
    defaultProfileId,
    assignments,
  };
};

const mergeFeatureOverrides = (
  base: LumenExperienceFeatures,
  overrides: LumenExperienceFeatureOverrides
): LumenExperienceFeatures => {
  const next = cloneFeatures(base);
  if (overrides.menu) Object.assign(next.menu, overrides.menu);
  if (overrides.discover) {
    if (overrides.discover.rows) {
      Object.assign(next.discover.rows, overrides.discover.rows);
    }
    if (typeof overrides.discover.configuredShelves === 'boolean') {
      next.discover.configuredShelves = overrides.discover.configuredShelves;
    }
    if (typeof overrides.discover.bookShelves === 'boolean') {
      next.discover.bookShelves = overrides.discover.bookShelves;
    }
    if (typeof overrides.discover.ratingsPopover === 'boolean') {
      next.discover.ratingsPopover = overrides.discover.ratingsPopover;
    }
  }
  if (overrides.requesting) {
    Object.assign(next.requesting, overrides.requesting);
  }
  if (overrides.youPage) {
    if (typeof overrides.youPage.hidePage === 'boolean') {
      next.youPage.hidePage = overrides.youPage.hidePage;
    }
    if (overrides.youPage.sections) {
      Object.assign(next.youPage.sections, overrides.youPage.sections);
    }
  }
  if (overrides.contentRating) {
    if ('maxMovie' in overrides.contentRating) {
      if (overrides.contentRating.maxMovie === null) {
        delete next.contentRating.maxMovie;
      } else if (overrides.contentRating.maxMovie) {
        next.contentRating.maxMovie = overrides.contentRating.maxMovie;
      }
    }
    if ('maxTv' in overrides.contentRating) {
      if (overrides.contentRating.maxTv === null) {
        delete next.contentRating.maxTv;
      } else if (overrides.contentRating.maxTv) {
        next.contentRating.maxTv = overrides.contentRating.maxTv;
      }
    }
  }
  if (overrides.requestTypes) {
    Object.assign(next.requestTypes, overrides.requestTypes);
  }
  return next;
};

const mergeDefaults = (
  base: LumenExperiencePrefsDefaults,
  over: LumenExperiencePrefsDefaults
): LumenExperiencePrefsDefaults => ({
  ...base,
  ...over,
  ...(base.rows || over.rows
    ? { rows: { ...(base.rows ?? {}), ...(over.rows ?? {}) } }
    : {}),
});

export const isExperienceTemplateId = (
  value: string
): value is ExperienceTemplateId => EXPERIENCE_TEMPLATE_ID_SET.has(value);

export const resolveValidExperienceProfileTarget = (
  config: LumenExperienceConfig,
  profileId: string
): boolean =>
  LUMEN_EXPERIENCE_ID_RE.test(profileId) &&
  (config.profiles.some((entry) => entry.id === profileId) ||
    EXPERIENCE_TEMPLATE_ID_SET.has(profileId));

export const resolveLumenExperienceForUser = (
  config: LumenExperienceConfig,
  user: { id: number; permissions: number }
): ResolvedLumenExperienceView => {
  // Profiles never grant permissions; admins (Permission.ADMIN) are never
  // restricted or limited by an experience profile.
  const isAdmin =
    typeof user.permissions === 'number' &&
    Number.isSafeInteger(user.permissions) &&
    (user.permissions & Permission.ADMIN) !== 0;

  if (isAdmin) {
    return {
      configured: config.profiles.length > 0,
      source: 'template',
      templateId: 'full',
      profileId: null,
      profileName: 'Full',
      features: makeStandardFeatures(),
      hiddenSettings: [],
      defaults: {},
    };
  }

  const userKey = String(user.id);
  const assignment = Object.hasOwn(config.assignments, userKey)
    ? config.assignments[userKey]
    : undefined;
  const assignedProfile = assignment
    ? config.profiles.find((entry) => entry.id === assignment.profileId)
    : undefined;
  const assignedTemplateId =
    !assignedProfile &&
    assignment &&
    isExperienceTemplateId(assignment.profileId)
      ? assignment.profileId
      : undefined;

  if (!assignedProfile && !assignedTemplateId && !config.profiles.length) {
    return {
      configured: false,
      source: 'template',
      templateId: 'standard',
      profileId: null,
      profileName: 'Standard',
      features: makeStandardFeatures(),
      hiddenSettings: [],
      defaults: {},
    };
  }

  const fallbackProfile =
    config.profiles.find((entry) => entry.id === config.defaultProfileId) ||
    config.profiles[0];

  const source: 'template' | 'profile' = assignedTemplateId
    ? 'template'
    : 'profile';
  const targetProfile =
    assignedProfile ?? (assignedTemplateId ? undefined : fallbackProfile);

  let features = assignedTemplateId
    ? templateBaseFeatures(assignedTemplateId)
    : cloneFeatures(targetProfile!.features);
  const hiddenSet = new Set(targetProfile?.settings.hidden ?? []);
  let defaults: LumenExperiencePrefsDefaults = targetProfile
    ? {
        ...targetProfile.settings.defaults,
        ...(targetProfile.settings.defaults.rows
          ? { rows: { ...targetProfile.settings.defaults.rows } }
          : {}),
      }
    : {};

  if ((assignedProfile || assignedTemplateId) && assignment?.overrides) {
    if (assignment.overrides.features) {
      features = mergeFeatureOverrides(features, assignment.overrides.features);
    }
    if (assignment.overrides.hidden) {
      for (const id of assignment.overrides.hidden) hiddenSet.add(id);
    }
    if (assignment.overrides.shown) {
      for (const id of assignment.overrides.shown) hiddenSet.delete(id);
    }
    if (assignment.overrides.defaults) {
      defaults = mergeDefaults(defaults, assignment.overrides.defaults);
    }
  }

  return {
    configured: config.profiles.length > 0 || Boolean(assignedTemplateId),
    source,
    templateId: assignedTemplateId ?? targetProfile!.basedOn,
    profileId: assignedTemplateId ?? targetProfile!.id,
    profileName: assignedTemplateId
      ? EXPERIENCE_TEMPLATE_LABELS[assignedTemplateId]
      : targetProfile!.name,
    features,
    hiddenSettings: [...hiddenSet],
    defaults,
  };
};

const resolveStrictestFromScale = <T extends string>(
  scale: readonly T[],
  limits: (string | null | undefined)[]
): T | null => {
  let strictestIndex = -1;
  for (const limit of limits) {
    if (typeof limit !== 'string' || !limit) continue;
    const index = scale.indexOf(limit.trim().toUpperCase() as T);
    if (index === -1) continue;
    if (strictestIndex === -1 || index < strictestIndex) {
      strictestIndex = index;
    }
  }
  return strictestIndex === -1 ? null : scale[strictestIndex];
};

export const strictestMovieRatingLimit = (
  ...limits: (string | null | undefined)[]
): MovieMaturityLimit | null =>
  resolveStrictestFromScale(MOVIE_MATURITY_LIMITS, limits);

export const strictestTvRatingLimit = (
  ...limits: (string | null | undefined)[]
): TvMaturityLimit | null =>
  resolveStrictestFromScale(TV_MATURITY_LIMITS, limits);

export const isExperienceUserAdmin = (
  user?: { permissions?: number; hasPermission?: (p: number) => boolean } | null
): boolean => {
  if (!user) return false;
  if (typeof user.hasPermission === 'function') {
    return user.hasPermission(Permission.ADMIN);
  }
  return (
    typeof user.permissions === 'number' &&
    Number.isSafeInteger(user.permissions) &&
    (user.permissions & Permission.ADMIN) !== 0
  );
};

export const getEffectiveProfileContentRating = (
  config: LumenExperienceConfig,
  user?: { id: number; permissions: number } | null
): LumenExperienceContentRating => {
  if (!user || isExperienceUserAdmin(user)) {
    return {};
  }
  const resolved = resolveLumenExperienceForUser(config, user);
  return resolved.features.contentRating ?? {};
};

export const isRequestTypeAllowedByExperience = (
  config: LumenExperienceConfig,
  user: { id: number; permissions: number } | null | undefined,
  requestType: ExperienceRequestTypeKey
): boolean => {
  if (!user || isExperienceUserAdmin(user)) {
    return true;
  }
  const resolved = resolveLumenExperienceForUser(config, user);
  return resolved.features.requestTypes?.[requestType] !== false;
};

export const mediaTypeToExperienceRequestType = (
  mediaType: MediaType
): ExperienceRequestTypeKey | undefined => {
  switch (mediaType) {
    case MediaType.MOVIE:
      return 'movie';
    case MediaType.TV:
      return 'tv';
    case MediaType.MUSIC:
      return 'music';
    case MediaType.BOOK:
      return 'book';
    case MediaType.COMIC:
      return 'comic';
    case MediaType.MAGAZINE:
      return 'magazine';
    case MediaType.SPORTS:
      return 'sports';
    case MediaType.ADULT:
      return 'adult';
    default:
      return undefined;
  }
};
