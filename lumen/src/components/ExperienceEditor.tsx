import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  DISCOVER_ROW_KEYS,
  EXPERIENCE_MENU_ITEMS,
  EXPERIENCE_MOVIE_RATING_LIMITS,
  EXPERIENCE_REQUEST_TYPE_ITEMS,
  EXPERIENCE_SETTING_ITEMS,
  EXPERIENCE_TEMPLATES,
  EXPERIENCE_TV_RATING_LIMITS,
  cloneDefaults,
  cloneFeatures,
  type DiscoverRowKey,
  type ExperienceFeatureOverrides,
  type ExperienceFeatures,
  type ExperienceMenuKey,
  type ExperienceMovieRatingLimit,
  type ExperienceOverrides,
  type ExperiencePrefsDefaults,
  type ExperienceProfile,
  type ExperienceRequestTypeKey,
  type ExperienceTvRatingLimit,
} from '../experience';
import { useApi } from '../hooks';
import { useLumenLocale } from '../i18n';
import { Icon } from '../icons';
import { mediaServer } from '../mediaServer';
import type { DISCOVER_ROWS } from '../settings';
import { discoverRowLabel } from '../settings';
import {
  permissionRequirement,
  type PermissionRequirement,
} from '../settings/permissionGates';
import { YOU_SECTIONS, type YouSection } from '../youPage';
import { HelpTip, SettingRow } from './SettingRow';

export type ExperienceAreaId =
  'menu' | 'discover' | 'requesting' | 'content' | 'youPage' | 'settings';

const AREAS: {
  id: ExperienceAreaId;
  key: string;
  fallback: string;
}[] = [
  { id: 'menu', key: 'lumen.experience.area.menu', fallback: 'Menu' },
  {
    id: 'discover',
    key: 'lumen.experience.area.discover',
    fallback: 'Discover',
  },
  {
    id: 'requesting',
    key: 'lumen.experience.area.requesting',
    fallback: 'Requesting',
  },
  {
    id: 'content',
    key: 'lumen.experience.area.content',
    fallback: 'Content and requests',
  },
  { id: 'youPage', key: 'lumen.experience.area.youPage', fallback: 'You page' },
  {
    id: 'settings',
    key: 'lumen.experience.area.settings',
    fallback: 'Settings',
  },
];

const youSectionTitle = (
  section: YouSection,
  t: (key: string, fallback: string) => string
): string =>
  ({
    appearance: t('lumen.me.appearance', 'Appearance'),
    play: t('lumen.music.whenYouPressPlay', 'When you press Play'),
    requesting: t('lumen.me.requesting', 'Requesting'),
    discoverRows: t('lumen.me.discoverRows', 'Discover rows'),
    importLists: t('lumen.me.importLists', 'Import lists'),
    requestLimits: t('lumen.requestLimits.title', 'Request limits'),
    libraryTools: t('lumen.me.libraryTools', 'Library & Tools'),
    more: t('lumen.me.more', 'More'),
  })[section];

interface VisibilityRowProps {
  title: string;
  help?: string;
  permissionNote?: PermissionRequirement | null;
  visible: boolean;
  changed?: boolean;
  onChange: (visible: boolean) => void;
  onRevert?: () => void;
  seeLabel: string;
  hiddenLabel: string;
  changedLabel: string;
  revertLabel: string;
}

function VisibilityRow({
  title,
  help,
  permissionNote,
  visible,
  changed,
  onChange,
  onRevert,
  seeLabel,
  hiddenLabel,
  changedLabel,
  revertLabel,
}: VisibilityRowProps) {
  const { t } = useLumenLocale();
  const labelId = useId();
  const fallbackHelp = t(
    'lumen.experience.visibilityDefaultHelp',
    'Controls whether members using this profile see this item.'
  );
  const effectiveHelp = help || fallbackHelp;
  const detailText = help
    ? `${help} ${t('lumen.experience.visibilityAdminNote', 'Administrators always keep full access unless previewing a profile.')}`
    : t(
        'lumen.experience.visibilityDefaultDetails',
        'See shows this area for members using this profile; Hidden hides it from Lumen navigation and pages without changing server permissions.'
      );
  const permissionLabel = permissionNote
    ? t(
        permissionNote.gate.permissionKey,
        permissionNote.gate.permissionFallback
      )
    : '';
  const permissionRequirementText = !permissionNote
    ? ''
    : permissionNote.defaultMembersHave === false
      ? t(
          'lumen.experience.permissionRequiredMissing',
          "Also needs the {permission} permission. New members don't have it.",
          { permission: permissionLabel }
        )
      : permissionNote.defaultMembersHave === true
        ? t(
            'lumen.experience.permissionRequiredPresent',
            'Also needs the {permission} permission. New members have it.',
            { permission: permissionLabel }
          )
        : t(
            'lumen.experience.permissionRequiredUnknown',
            'Also needs the {permission} permission.',
            { permission: permissionLabel }
          );
  return (
    <div className="set cfg-row setting-row exp-toggle-row">
      <div className="setting-row-meta exp-row-label">
        <div className="setting-row-head">
          <span id={labelId} className="setting-row-label">
            {title}
            {changed && (
              <span className="pill exp-changed-pill">{changedLabel}</span>
            )}
          </span>
          <HelpTip label={title} text={detailText} describedBy={labelId} />
        </div>
        <small className="setting-row-help">{effectiveHelp}</small>
        {permissionNote && (
          <small className="setting-row-help exp-permission-note">
            {permissionRequirementText}{' '}
            <Link
              className="exp-permission-link"
              to="/admin/requests#default-user-permissions"
            >
              {t(
                'lumen.experience.defaultPermissionsLink',
                'Default permissions ›'
              )}
            </Link>
          </small>
        )}
      </div>
      <span className="exp-row-actions">
        <div className="seg" role="group" aria-label={title}>
          <button
            type="button"
            aria-pressed={visible}
            onClick={() => onChange(true)}
          >
            {seeLabel}
          </button>
          <button
            type="button"
            aria-pressed={!visible}
            onClick={() => onChange(false)}
          >
            {hiddenLabel}
          </button>
        </div>
        {changed && onRevert && (
          <button
            type="button"
            className="btn btn-quiet btn-sm"
            aria-label={revertLabel}
            title={revertLabel}
            onClick={onRevert}
          >
            <Icon name="x" size="sm" />
          </button>
        )}
      </span>
    </div>
  );
}

const cleanEmptyOverrides = (
  draft: ExperienceOverrides
): ExperienceOverrides | undefined => {
  const next: ExperienceOverrides = {};
  const f = draft.features;
  if (f) {
    const cleanF: ExperienceFeatureOverrides = {};
    if (f.menu && Object.keys(f.menu).length) cleanF.menu = f.menu;
    if (f.discover) {
      const d: NonNullable<ExperienceFeatureOverrides['discover']> = {};
      if (f.discover.rows && Object.keys(f.discover.rows).length)
        d.rows = f.discover.rows;
      for (const k of [
        'configuredShelves',
        'bookShelves',
        'ratingsPopover',
      ] as const) {
        if (typeof f.discover[k] === 'boolean') d[k] = f.discover[k];
      }
      if (Object.keys(d).length) cleanF.discover = d;
    }
    if (f.requesting && Object.keys(f.requesting).length)
      cleanF.requesting = f.requesting;
    if (f.youPage) {
      const y: NonNullable<ExperienceFeatureOverrides['youPage']> = {};
      if (typeof f.youPage.hidePage === 'boolean')
        y.hidePage = f.youPage.hidePage;
      if (f.youPage.sections && Object.keys(f.youPage.sections).length)
        y.sections = f.youPage.sections;
      if (Object.keys(y).length) cleanF.youPage = y;
    }
    if (f.contentRating && Object.keys(f.contentRating).length)
      cleanF.contentRating = f.contentRating;
    if (f.requestTypes && Object.keys(f.requestTypes).length)
      cleanF.requestTypes = f.requestTypes;
    if (Object.keys(cleanF).length) next.features = cleanF;
  }
  if (draft.hidden?.length) next.hidden = draft.hidden;
  if (draft.shown?.length) next.shown = draft.shown;
  if (draft.defaults && Object.keys(draft.defaults).length)
    next.defaults = draft.defaults;
  return Object.keys(next).length ? next : undefined;
};

type ProfileEditorProps = {
  mode: 'profile';
  profile: ExperienceProfile;
  onChangeProfile: (next: ExperienceProfile) => void;
  onResetToTemplate?: () => void;
  onPreview?: () => void;
};

type OverridesEditorProps = {
  mode: 'overrides';
  baseProfile: ExperienceProfile;
  overrides: ExperienceOverrides | undefined;
  onChangeOverrides: (next: ExperienceOverrides | undefined) => void;
  onClearAll?: () => void;
};

export function ExperienceEditor(
  props: ProfileEditorProps | OverridesEditorProps
) {
  const { t } = useLumenLocale();
  const [area, setArea] = useState<ExperienceAreaId>('menu');
  const [settingsFilter, setSettingsFilter] = useState('');
  const mainSettings = useApi<{ defaultPermissions?: unknown }>(
    '/settings/main'
  );
  const defaultPermissions =
    typeof mainSettings.data?.defaultPermissions === 'number' &&
    Number.isSafeInteger(mainSettings.data.defaultPermissions) &&
    mainSettings.data.defaultPermissions >= 0
      ? mainSettings.data.defaultPermissions
      : null;

  const seeLabel = t('lumen.experience.membersSee', 'Members see');
  const hiddenLabel = t('lumen.experience.hidden', 'Hidden');
  const changedLabel = t('lumen.experience.changed', 'Changed');
  const revertLabel = t('lumen.experience.revertChoice', 'Revert change');

  const baseProfile =
    props.mode === 'profile' ? props.profile : props.baseProfile;
  const overrides = props.mode === 'overrides' ? props.overrides : undefined;

  const effectiveMenu = (key: ExperienceMenuKey): boolean => {
    const over = overrides?.features?.menu?.[key];
    return typeof over === 'boolean' ? over : baseProfile.features.menu[key];
  };

  const effectiveRow = (row: DiscoverRowKey): boolean => {
    const over = overrides?.features?.discover?.rows?.[row];
    return typeof over === 'boolean'
      ? over
      : baseProfile.features.discover.rows[row];
  };

  const effectiveDiscoverFlag = (
    key: 'configuredShelves' | 'bookShelves' | 'ratingsPopover'
  ): boolean => {
    const over = overrides?.features?.discover?.[key];
    return typeof over === 'boolean'
      ? over
      : baseProfile.features.discover[key];
  };

  const effectiveRequestingFlag = (
    key: keyof ExperienceFeatures['requesting']
  ): boolean => {
    const over = overrides?.features?.requesting?.[key];
    return typeof over === 'boolean'
      ? over
      : baseProfile.features.requesting[key];
  };

  const effectiveYouPageShown = (): boolean => {
    const over = overrides?.features?.youPage?.hidePage;
    return typeof over === 'boolean'
      ? !over
      : !baseProfile.features.youPage.hidePage;
  };

  const effectiveYouSection = (section: YouSection): boolean => {
    const over = overrides?.features?.youPage?.sections?.[section];
    return typeof over === 'boolean'
      ? over
      : baseProfile.features.youPage.sections[section];
  };

  const baseHiddenSet = new Set(baseProfile.settings.hidden);
  const effectiveSettingVisible = (id: string): boolean => {
    if (overrides?.hidden?.includes(id)) return false;
    if (overrides?.shown?.includes(id)) return true;
    return !baseHiddenSet.has(id);
  };

  const effectiveTheme =
    overrides?.defaults?.theme ?? baseProfile.settings.defaults.theme ?? 'dark';

  const setMenuValue = (key: ExperienceMenuKey, value: boolean) => {
    if (props.mode === 'profile') {
      const features = cloneFeatures(baseProfile.features);
      features.menu[key] = value;
      props.onChangeProfile({ ...baseProfile, features });
      return;
    }
    const next: ExperienceOverrides = {
      ...overrides,
      features: {
        ...overrides?.features,
        menu: { ...(overrides?.features?.menu ?? {}) },
      },
    };
    if (value === baseProfile.features.menu[key]) {
      delete next.features!.menu![key];
    } else {
      next.features!.menu![key] = value;
    }
    props.onChangeOverrides(cleanEmptyOverrides(next));
  };

  const setRowValue = (row: DiscoverRowKey, value: boolean) => {
    if (props.mode === 'profile') {
      const features = cloneFeatures(baseProfile.features);
      features.discover.rows[row] = value;
      props.onChangeProfile({ ...baseProfile, features });
      return;
    }
    const next: ExperienceOverrides = {
      ...overrides,
      features: {
        ...overrides?.features,
        discover: {
          ...(overrides?.features?.discover ?? {}),
          rows: { ...(overrides?.features?.discover?.rows ?? {}) },
        },
      },
    };
    if (value === baseProfile.features.discover.rows[row]) {
      delete next.features!.discover!.rows![row];
    } else {
      next.features!.discover!.rows![row] = value;
    }
    props.onChangeOverrides(cleanEmptyOverrides(next));
  };

  const setDiscoverFlag = (
    key: 'configuredShelves' | 'bookShelves' | 'ratingsPopover',
    value: boolean
  ) => {
    if (props.mode === 'profile') {
      const features = cloneFeatures(baseProfile.features);
      features.discover[key] = value;
      props.onChangeProfile({ ...baseProfile, features });
      return;
    }
    const next: ExperienceOverrides = {
      ...overrides,
      features: {
        ...overrides?.features,
        discover: { ...(overrides?.features?.discover ?? {}) },
      },
    };
    if (value === baseProfile.features.discover[key]) {
      delete next.features!.discover![key];
    } else {
      next.features!.discover![key] = value;
    }
    props.onChangeOverrides(cleanEmptyOverrides(next));
  };

  const setRequestingFlag = (
    key: keyof ExperienceFeatures['requesting'],
    value: boolean
  ) => {
    if (props.mode === 'profile') {
      const features = cloneFeatures(baseProfile.features);
      features.requesting[key] = value;
      props.onChangeProfile({ ...baseProfile, features });
      return;
    }
    const next: ExperienceOverrides = {
      ...overrides,
      features: {
        ...overrides?.features,
        requesting: { ...(overrides?.features?.requesting ?? {}) },
      },
    };
    if (value === baseProfile.features.requesting[key]) {
      delete next.features!.requesting![key];
    } else {
      next.features!.requesting![key] = value;
    }
    props.onChangeOverrides(cleanEmptyOverrides(next));
  };

  const setYouPageShown = (shown: boolean) => {
    const hidePage = !shown;
    if (props.mode === 'profile') {
      const features = cloneFeatures(baseProfile.features);
      features.youPage.hidePage = hidePage;
      props.onChangeProfile({ ...baseProfile, features });
      return;
    }
    const next: ExperienceOverrides = {
      ...overrides,
      features: {
        ...overrides?.features,
        youPage: { ...(overrides?.features?.youPage ?? {}) },
      },
    };
    if (hidePage === baseProfile.features.youPage.hidePage) {
      delete next.features!.youPage!.hidePage;
    } else {
      next.features!.youPage!.hidePage = hidePage;
    }
    props.onChangeOverrides(cleanEmptyOverrides(next));
  };

  const setYouSectionValue = (section: YouSection, value: boolean) => {
    if (props.mode === 'profile') {
      const features = cloneFeatures(baseProfile.features);
      features.youPage.sections[section] = value;
      props.onChangeProfile({ ...baseProfile, features });
      return;
    }
    const next: ExperienceOverrides = {
      ...overrides,
      features: {
        ...overrides?.features,
        youPage: {
          ...(overrides?.features?.youPage ?? {}),
          sections: { ...(overrides?.features?.youPage?.sections ?? {}) },
        },
      },
    };
    if (value === baseProfile.features.youPage.sections[section]) {
      delete next.features!.youPage!.sections![section];
    } else {
      next.features!.youPage!.sections![section] = value;
    }
    props.onChangeOverrides(cleanEmptyOverrides(next));
  };

  const effectiveMaxMovie = (): ExperienceMovieRatingLimit | '' => {
    if (
      overrides?.features?.contentRating &&
      'maxMovie' in overrides.features.contentRating
    ) {
      return overrides.features.contentRating.maxMovie ?? '';
    }
    return baseProfile.features.contentRating?.maxMovie ?? '';
  };

  const effectiveMaxTv = (): ExperienceTvRatingLimit | '' => {
    if (
      overrides?.features?.contentRating &&
      'maxTv' in overrides.features.contentRating
    ) {
      return overrides.features.contentRating.maxTv ?? '';
    }
    return baseProfile.features.contentRating?.maxTv ?? '';
  };

  const setContentRatingLimit = (kind: 'maxMovie' | 'maxTv', value: string) => {
    if (props.mode === 'profile') {
      const features = cloneFeatures(baseProfile.features);
      if (!value) {
        delete features.contentRating[kind];
      } else if (kind === 'maxMovie') {
        features.contentRating.maxMovie = value as ExperienceMovieRatingLimit;
      } else {
        features.contentRating.maxTv = value as ExperienceTvRatingLimit;
      }
      props.onChangeProfile({ ...baseProfile, features });
      return;
    }
    const next: ExperienceOverrides = {
      ...overrides,
      features: {
        ...overrides?.features,
        contentRating: { ...(overrides?.features?.contentRating ?? {}) },
      },
    };
    const baseValue = baseProfile.features.contentRating?.[kind] ?? '';
    if (value === baseValue) {
      delete next.features!.contentRating![kind];
    } else if (kind === 'maxMovie') {
      next.features!.contentRating!.maxMovie = value
        ? (value as ExperienceMovieRatingLimit)
        : null;
    } else {
      next.features!.contentRating!.maxTv = value
        ? (value as ExperienceTvRatingLimit)
        : null;
    }
    props.onChangeOverrides(cleanEmptyOverrides(next));
  };

  const effectiveRequestType = (key: ExperienceRequestTypeKey): boolean => {
    const over = overrides?.features?.requestTypes?.[key];
    return typeof over === 'boolean'
      ? over
      : baseProfile.features.requestTypes[key] !== false;
  };

  const setRequestType = (key: ExperienceRequestTypeKey, value: boolean) => {
    if (props.mode === 'profile') {
      const features = cloneFeatures(baseProfile.features);
      features.requestTypes[key] = value;
      props.onChangeProfile({ ...baseProfile, features });
      return;
    }
    const next: ExperienceOverrides = {
      ...overrides,
      features: {
        ...overrides?.features,
        requestTypes: { ...(overrides?.features?.requestTypes ?? {}) },
      },
    };
    if (value === (baseProfile.features.requestTypes[key] !== false)) {
      delete next.features!.requestTypes![key];
    } else {
      next.features!.requestTypes![key] = value;
    }
    props.onChangeOverrides(cleanEmptyOverrides(next));
  };

  const setSettingVisibility = (id: string, visible: boolean) => {
    if (props.mode === 'profile') {
      const nextHidden = visible
        ? baseProfile.settings.hidden.filter((item) => item !== id)
        : baseProfile.settings.hidden.includes(id)
          ? baseProfile.settings.hidden
          : [...baseProfile.settings.hidden, id];
      props.onChangeProfile({
        ...baseProfile,
        settings: {
          ...baseProfile.settings,
          hidden: nextHidden,
        },
      });
      return;
    }
    const baseVisible = !baseHiddenSet.has(id);
    const hidden = (overrides?.hidden ?? []).filter((item) => item !== id);
    const shown = (overrides?.shown ?? []).filter((item) => item !== id);
    if (visible !== baseVisible) {
      if (visible) shown.push(id);
      else hidden.push(id);
    }
    props.onChangeOverrides(
      cleanEmptyOverrides({
        ...overrides,
        hidden,
        shown,
      })
    );
  };

  const setDefaultValue = <K extends keyof ExperiencePrefsDefaults>(
    key: K,
    value: ExperiencePrefsDefaults[K]
  ) => {
    if (props.mode === 'profile') {
      const defaults = cloneDefaults(baseProfile.settings.defaults);
      if (value === undefined) delete defaults[key];
      else defaults[key] = value;
      props.onChangeProfile({
        ...baseProfile,
        settings: {
          ...baseProfile.settings,
          defaults,
        },
      });
      return;
    }
    const defaults = cloneDefaults(overrides?.defaults);
    if (value === baseProfile.settings.defaults[key]) delete defaults[key];
    else defaults[key] = value;
    props.onChangeOverrides(
      cleanEmptyOverrides({
        ...overrides,
        defaults,
      })
    );
  };

  const templateMeta =
    baseProfile.basedOn && EXPERIENCE_TEMPLATES[baseProfile.basedOn];

  const normalizedFilter = settingsFilter.trim().toLowerCase();
  const visibleSettingsList = normalizedFilter
    ? EXPERIENCE_SETTING_ITEMS.filter(
        (item) =>
          t(item.labelKey, item.fallback)
            .toLowerCase()
            .includes(normalizedFilter) ||
          item.fallback.toLowerCase().includes(normalizedFilter) ||
          item.id.toLowerCase().includes(normalizedFilter)
      )
    : EXPERIENCE_SETTING_ITEMS;

  return (
    <div className="exp-editor">
      {props.mode === 'profile' && (
        <div className="exp-editor-head">
          <div className="exp-editor-meta">
            <label className="sel">
              <span className="lbl">
                {t('lumen.experience.profileName', 'Profile name')}
              </span>
              <input
                type="text"
                className="cfg-input"
                maxLength={60}
                value={baseProfile.name}
                onChange={(e) =>
                  props.onChangeProfile({
                    ...baseProfile,
                    name: e.target.value,
                  })
                }
              />
            </label>
            {templateMeta && (
              <span className="note">
                {t('lumen.experience.basedOn', 'Based on {template}', {
                  template: t(templateMeta.nameKey, templateMeta.fallbackName),
                })}
              </span>
            )}
          </div>
          <div className="exp-editor-actions">
            {props.onPreview && (
              <button
                type="button"
                className="btn btn-tonal btn-sm"
                onClick={props.onPreview}
              >
                {t('lumen.experience.previewAs', 'Preview as {name}', {
                  name: baseProfile.name,
                })}
              </button>
            )}
            {templateMeta && props.onResetToTemplate && (
              <button
                type="button"
                className="btn btn-quiet btn-sm"
                onClick={props.onResetToTemplate}
              >
                {t('lumen.experience.resetToTemplate', 'Reset to {template}', {
                  template: t(templateMeta.nameKey, templateMeta.fallbackName),
                })}
              </button>
            )}
          </div>
        </div>
      )}

      {props.mode === 'overrides' && props.onClearAll && (
        <div className="exp-editor-head">
          <span className="note">
            {t(
              'lumen.experience.overridesIntro',
              'Changes only apply to this person on top of {profile}.',
              { profile: baseProfile.name }
            )}
          </span>
          <button
            type="button"
            className="btn btn-quiet btn-sm"
            onClick={props.onClearAll}
          >
            {t('lumen.experience.clearChanges', 'Clear changes')}
          </button>
        </div>
      )}

      <div
        className="chips exp-area-tabs"
        role="tablist"
        aria-label={t('lumen.experience.areasLabel', 'Experience areas')}
      >
        {AREAS.map(({ id, key, fallback }) => (
          <button
            key={id}
            type="button"
            role="tab"
            className={`chip ${area === id ? 'on' : ''}`}
            aria-selected={area === id}
            onClick={() => setArea(id)}
          >
            {t(key, fallback)}
          </button>
        ))}
      </div>

      <div
        role="tabpanel"
        className="exp-area-panel"
        id={area === 'menu' ? 'experience-menu' : undefined}
      >
        {area === 'menu' && (
          <div className="setlist">
            {EXPERIENCE_MENU_ITEMS.map((item) => {
              const value = effectiveMenu(item.key);
              const changed =
                props.mode === 'overrides' &&
                value !== baseProfile.features.menu[item.key];
              return (
                <VisibilityRow
                  key={item.key}
                  title={t(item.labelKey, item.fallback)}
                  help={t(item.helpKey, item.helpFallback)}
                  permissionNote={permissionRequirement(
                    'menu',
                    item.key,
                    defaultPermissions
                  )}
                  visible={value}
                  changed={changed}
                  seeLabel={seeLabel}
                  hiddenLabel={hiddenLabel}
                  changedLabel={changedLabel}
                  revertLabel={revertLabel}
                  onChange={(next) => setMenuValue(item.key, next)}
                  onRevert={
                    changed
                      ? () =>
                          setMenuValue(
                            item.key,
                            baseProfile.features.menu[item.key]
                          )
                      : undefined
                  }
                />
              );
            })}
          </div>
        )}

        {area === 'discover' && (
          <div className="setlist">
            {DISCOVER_ROW_KEYS.map((row) => {
              const value = effectiveRow(row);
              const changed =
                props.mode === 'overrides' &&
                value !== baseProfile.features.discover.rows[row];
              const rowTitle = t(
                row === 'newOnPlex'
                  ? 'lumen.me.row.newOnServer'
                  : `lumen.me.row.${row}`,
                discoverRowLabel(row as keyof typeof DISCOVER_ROWS),
                row === 'newOnPlex' ? { server: mediaServer().name } : undefined
              );
              return (
                <VisibilityRow
                  key={row}
                  title={rowTitle}
                  visible={value}
                  changed={changed}
                  seeLabel={seeLabel}
                  hiddenLabel={hiddenLabel}
                  changedLabel={changedLabel}
                  revertLabel={revertLabel}
                  onChange={(next) => setRowValue(row, next)}
                  onRevert={
                    changed
                      ? () =>
                          setRowValue(
                            row,
                            baseProfile.features.discover.rows[row]
                          )
                      : undefined
                  }
                />
              );
            })}
            {(
              [
                [
                  'configuredShelves',
                  'lumen.experience.discover.configuredShelves',
                  'Configured discover shelves',
                  'lumen.experience.discover.configuredShelvesHelp',
                  'Admin-configured custom rows on Discover.',
                ],
                [
                  'bookShelves',
                  'lumen.experience.discover.bookShelves',
                  'Book and audiobook shelves',
                  'lumen.experience.discover.bookShelvesHelp',
                  'Personal reading shelves shown on Discover.',
                ],
                [
                  'ratingsPopover',
                  'lumen.experience.discover.ratingsPopover',
                  'Ratings popovers on cards',
                  'lumen.experience.discover.ratingsPopoverHelp',
                  'Score badge hover/tap details on movie and series cards.',
                ],
              ] as const
            ).map(([key, labelKey, fallback, helpKey, helpFallback]) => {
              const value = effectiveDiscoverFlag(key);
              const changed =
                props.mode === 'overrides' &&
                value !== baseProfile.features.discover[key];
              return (
                <VisibilityRow
                  key={key}
                  title={t(labelKey, fallback)}
                  help={t(helpKey, helpFallback)}
                  visible={value}
                  changed={changed}
                  seeLabel={seeLabel}
                  hiddenLabel={hiddenLabel}
                  changedLabel={changedLabel}
                  revertLabel={revertLabel}
                  onChange={(next) => setDiscoverFlag(key, next)}
                  onRevert={
                    changed
                      ? () =>
                          setDiscoverFlag(
                            key,
                            baseProfile.features.discover[key]
                          )
                      : undefined
                  }
                />
              );
            })}
          </div>
        )}

        {area === 'requesting' && (
          <div className="setlist">
            {(
              [
                [
                  'serverQualityPicker',
                  'lumen.experience.requesting.serverQualityPicker',
                  'Server, quality and 4K pickers',
                  'lumen.experience.requesting.serverQualityPickerHelp',
                  'Let permitted members pick Radarr/Sonarr/Readarr servers, 4K vs HD, quality profiles and root folders.',
                ],
                [
                  'seasonPicker',
                  'lumen.experience.requesting.seasonPicker',
                  'Season and episode picker',
                  'lumen.experience.requesting.seasonPickerHelp',
                  'Show per-season checkboxes and Choose seasons buttons on TV series (hidden = whole series).',
                ],
                [
                  'narratorChoice',
                  'lumen.experience.requesting.narratorChoice',
                  'Audiobook narrator picker',
                  'lumen.experience.requesting.narratorChoiceHelp',
                  'Prompt members to choose a narrator edition before requesting an audiobook.',
                ],
                [
                  'quickRequest',
                  'lumen.experience.requesting.quickRequest',
                  'Quick request on posters',
                  'lumen.experience.requesting.quickRequestHelp',
                  'Show quick-request buttons on poster hover and touch cards.',
                ],
                [
                  'quickRequestOptions',
                  'lumen.experience.requesting.quickRequestOptions',
                  'Options sheet on quick requests',
                  'lumen.experience.requesting.quickRequestOptionsHelp',
                  'Ask for server/folder on poster quick requests instead of one-tap defaults.',
                ],
              ] as const
            ).map(([key, labelKey, fallback, helpKey, helpFallback]) => {
              const value = effectiveRequestingFlag(key);
              const changed =
                props.mode === 'overrides' &&
                value !== baseProfile.features.requesting[key];
              return (
                <VisibilityRow
                  key={key}
                  title={t(labelKey, fallback)}
                  help={t(helpKey, helpFallback)}
                  permissionNote={permissionRequirement(
                    'requesting',
                    key,
                    defaultPermissions
                  )}
                  visible={value}
                  changed={changed}
                  seeLabel={seeLabel}
                  hiddenLabel={hiddenLabel}
                  changedLabel={changedLabel}
                  revertLabel={revertLabel}
                  onChange={(next) => setRequestingFlag(key, next)}
                  onRevert={
                    changed
                      ? () =>
                          setRequestingFlag(
                            key,
                            baseProfile.features.requesting[key]
                          )
                      : undefined
                  }
                />
              );
            })}
          </div>
        )}

        {area === 'content' && (
          <div className="exp-content-area">
            <p className="note" style={{ marginBottom: 12 }}>
              {t(
                'lumen.experience.content.help',
                "Enforced by the server. Members on this profile can't see or request content above this rating."
              )}
            </p>
            <div className="setlist" style={{ marginBottom: 14 }}>
              <SettingRow
                field
                label={t(
                  'lumen.experience.content.maxMovie',
                  'Maximum movie rating'
                )}
                help={t(
                  'lumen.experience.content.maxMovieHelp',
                  'Combined with the server age gate and the person’s own maturity limit; the strictest limit wins.'
                )}
              >
                {(controlId) => (
                  <select
                    id={controlId}
                    className="cfg-select"
                    aria-label={t(
                      'lumen.experience.content.maxMovie',
                      'Maximum movie rating'
                    )}
                    value={effectiveMaxMovie()}
                    onChange={(e) =>
                      setContentRatingLimit('maxMovie', e.target.value)
                    }
                  >
                    <option value="">
                      {t(
                        'lumen.experience.content.noLimit',
                        'No profile limit'
                      )}
                    </option>
                    {EXPERIENCE_MOVIE_RATING_LIMITS.map((rating) => (
                      <option key={rating} value={rating}>
                        {rating}
                      </option>
                    ))}
                  </select>
                )}
              </SettingRow>
              <SettingRow
                field
                label={t('lumen.experience.content.maxTv', 'Maximum TV rating')}
                help={t(
                  'lumen.experience.content.maxTvHelp',
                  'Combined with the server age gate and the person’s own maturity limit; the strictest limit wins.'
                )}
              >
                {(controlId) => (
                  <select
                    id={controlId}
                    className="cfg-select"
                    aria-label={t(
                      'lumen.experience.content.maxTv',
                      'Maximum TV rating'
                    )}
                    value={effectiveMaxTv()}
                    onChange={(e) =>
                      setContentRatingLimit('maxTv', e.target.value)
                    }
                  >
                    <option value="">
                      {t(
                        'lumen.experience.content.noLimit',
                        'No profile limit'
                      )}
                    </option>
                    {EXPERIENCE_TV_RATING_LIMITS.map((rating) => (
                      <option key={rating} value={rating}>
                        {rating}
                      </option>
                    ))}
                  </select>
                )}
              </SettingRow>
            </div>
            <div className="setlist">
              {EXPERIENCE_REQUEST_TYPE_ITEMS.map((item) => {
                const value = effectiveRequestType(item.key);
                const changed =
                  props.mode === 'overrides' &&
                  value !==
                    (baseProfile.features.requestTypes[item.key] !== false);
                return (
                  <VisibilityRow
                    key={item.key}
                    title={t(item.labelKey, item.fallback)}
                    help={t(
                      'lumen.experience.content.requestTypeHelp',
                      'Enforced by the server. When blocked, members on this profile cannot submit requests of this type.'
                    )}
                    visible={value}
                    changed={changed}
                    seeLabel={t('lumen.experience.content.allowed', 'Allowed')}
                    hiddenLabel={t(
                      'lumen.experience.content.blocked',
                      'Blocked'
                    )}
                    changedLabel={changedLabel}
                    revertLabel={revertLabel}
                    onChange={(next) => setRequestType(item.key, next)}
                    onRevert={
                      changed
                        ? () =>
                            setRequestType(
                              item.key,
                              baseProfile.features.requestTypes[item.key] !==
                                false
                            )
                        : undefined
                    }
                  />
                );
              })}
            </div>
          </div>
        )}

        {area === 'youPage' && (
          <div className="setlist">
            <VisibilityRow
              title={t('lumen.experience.youPage.showPage', 'You page & tab')}
              help={t(
                'lumen.experience.youPage.showPageHelp',
                'When hidden, the You tab is omitted and the avatar opens My Profile.'
              )}
              visible={effectiveYouPageShown()}
              changed={
                props.mode === 'overrides' &&
                effectiveYouPageShown() !==
                  !baseProfile.features.youPage.hidePage
              }
              seeLabel={seeLabel}
              hiddenLabel={hiddenLabel}
              changedLabel={changedLabel}
              revertLabel={revertLabel}
              onChange={(next) => setYouPageShown(next)}
              onRevert={
                props.mode === 'overrides' &&
                effectiveYouPageShown() !==
                  !baseProfile.features.youPage.hidePage
                  ? () =>
                      setYouPageShown(!baseProfile.features.youPage.hidePage)
                  : undefined
              }
            />
            {YOU_SECTIONS.map((section) => {
              const value = effectiveYouSection(section);
              const changed =
                props.mode === 'overrides' &&
                value !== baseProfile.features.youPage.sections[section];
              return (
                <VisibilityRow
                  key={section}
                  title={youSectionTitle(section, t)}
                  visible={value}
                  changed={changed}
                  seeLabel={seeLabel}
                  hiddenLabel={hiddenLabel}
                  changedLabel={changedLabel}
                  revertLabel={revertLabel}
                  onChange={(next) => setYouSectionValue(section, next)}
                  onRevert={
                    changed
                      ? () =>
                          setYouSectionValue(
                            section,
                            baseProfile.features.youPage.sections[section]
                          )
                      : undefined
                  }
                />
              );
            })}
          </div>
        )}

        {area === 'settings' && (
          <div className="exp-settings-area">
            <div className="setlist" style={{ marginBottom: 14 }}>
              <SettingRow
                field
                registryId="you-theme"
                label={t('lumen.experience.defaultTheme', 'Starting theme')}
                help={t(
                  'lumen.experience.defaultThemeHelp',
                  'Applied until a member chooses their own theme.'
                )}
              >
                {(controlId) => (
                  <select
                    id={controlId}
                    className="cfg-select"
                    aria-label={t(
                      'lumen.experience.defaultTheme',
                      'Starting theme'
                    )}
                    value={effectiveTheme}
                    onChange={(e) =>
                      setDefaultValue(
                        'theme',
                        e.target.value as 'dark' | 'light' | 'system'
                      )
                    }
                  >
                    <option value="dark">
                      {t('lumen.adminSettings.dark', 'Dark')}
                    </option>
                    <option value="light">
                      {t('lumen.adminSettings.light', 'Light')}
                    </option>
                    <option value="system">
                      {t('lumen.adminSettings.device', 'Device')}
                    </option>
                  </select>
                )}
              </SettingRow>
            </div>

            <div className="exp-settings-filter">
              <label className="search settings-search-box">
                <Icon name="search" size="sm" />
                <input
                  type="search"
                  maxLength={100}
                  value={settingsFilter}
                  aria-label={t(
                    'lumen.experience.filterSettings',
                    'Filter personal settings'
                  )}
                  placeholder={t(
                    'lumen.experience.filterSettings',
                    'Filter personal settings'
                  )}
                  onChange={(e) => setSettingsFilter(e.target.value)}
                />
              </label>
            </div>

            <div className="setlist">
              {visibleSettingsList.map((item) => {
                const value = effectiveSettingVisible(item.id);
                const changed =
                  props.mode === 'overrides' &&
                  value !== !baseHiddenSet.has(item.id);
                return (
                  <VisibilityRow
                    key={item.id}
                    title={t(item.labelKey, item.fallback)}
                    visible={value}
                    changed={changed}
                    seeLabel={seeLabel}
                    hiddenLabel={hiddenLabel}
                    changedLabel={changedLabel}
                    revertLabel={revertLabel}
                    onChange={(next) => setSettingVisibility(item.id, next)}
                    onRevert={
                      changed
                        ? () =>
                            setSettingVisibility(
                              item.id,
                              !baseHiddenSet.has(item.id)
                            )
                        : undefined
                    }
                  />
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
