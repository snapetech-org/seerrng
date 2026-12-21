import { normalizeExperienceConfig } from './experience';
import { resolveBrandNameStyle } from './mediaServer';
import { DEFAULT_PREFS, type AdminConfig } from './settings';
import { YOU_SECTIONS } from './youPage';

const object = (value: unknown, field: string): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${field} must be an object.`);
  }
  return value as Record<string, unknown>;
};

const webAddress = (value: unknown): boolean => {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
};

const preferenceKeys = new Set(Object.keys(DEFAULT_PREFS));
const rowKeys = new Set(Object.keys(DEFAULT_PREFS.rows));
const lockKeys = new Set([
  ...[...preferenceKeys].filter((key) => key !== 'rows'),
  ...[...rowKeys].map((key) => `rows.${key}`),
]);

export const isCompanionBrandingPath = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^\/branding\/[a-z0-9][a-z0-9._-]*\.(?:png|jpe?g|webp|svg|ico)$/i.test(value);

export function parseCompanionConfig(text: string): AdminConfig {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('Choose a valid lumen-config.json file.');
  }
  const config = object(parsed, 'Lumen configuration');
  for (const [field, value] of Object.entries(config)) {
    switch (field) {
      case 'animeShortcut':
        if (typeof value !== 'boolean')
          throw new Error('animeShortcut must be a boolean.');
        break;
      case 'defaults':
        for (const [key, setting] of Object.entries(object(value, field))) {
          const valid =
            key === 'rows'
              ? Object.entries(object(setting, 'Discover rows')).every(
                  ([row, enabled]) =>
                    rowKeys.has(row) && typeof enabled === 'boolean'
                )
              : key === 'theme'
                ? typeof setting === 'string' &&
                  ['dark', 'light', 'system'].includes(setting)
                : preferenceKeys.has(key) && typeof setting === 'boolean';
          if (!valid) throw new Error(`Invalid default setting: ${key}.`);
        }
        break;
      case 'locked':
        if (
          !Array.isArray(value) ||
          !value.every((key) => typeof key === 'string' && lockKeys.has(key))
        ) {
          throw new Error('The file contains an invalid settings lock.');
        }
        break;
      case 'seerrPublicUrl':
      case 'audiobookshelfUrl':
      case 'kavitaUrl':
        if (!webAddress(value))
          throw new Error(`Invalid web address: ${field}.`);
        break;
      case 'branding':
        for (const [key, setting] of Object.entries(object(value, field))) {
          if (key === 'logo' || key === 'icon') {
            if (!webAddress(setting) && !isCompanionBrandingPath(setting)) {
              throw new Error(`Invalid branding address: ${key}.`);
            }
          } else if (key === 'nameStyle') {
            const input = object(setting, 'Brand name style');
            const normalized = resolveBrandNameStyle(input);
            if (
              !normalized ||
              Object.keys(input).some(
                (field) =>
                  !Object.hasOwn(normalized, field) ||
                  normalized[field as keyof typeof normalized] === undefined
              )
            ) {
              throw new Error('Invalid brand name style.');
            }
          } else if (
            !(key === 'name' && typeof setting === 'string') &&
            !(
              key === 'logoShape' &&
              typeof setting === 'string' &&
              ['rounded', 'circle', 'raw'].includes(setting)
            )
          ) {
            throw new Error(`Invalid branding setting: ${key}.`);
          }
        }
        break;
      case 'nativeBranding': {
        const branding = object(value, field);
        if (
          (branding.mode !== 'shared' && branding.mode !== 'custom') ||
          Object.entries(branding).some(
            ([key, setting]) =>
              key !== 'mode' &&
              ((key !== 'logo' && key !== 'icon') ||
                typeof setting !== 'string' ||
                !/^\/api\/v1\/lumen\/branding\/(logo|icon)-[a-f0-9-]{36}\.png$/.test(
                  setting
                ) ||
                !setting.startsWith(`/api/v1/lumen/branding/${key}-`))
          )
        ) {
          throw new Error('Invalid native branding settings.');
        }
        break;
      }
      case 'mediaServer':
        if (!['auto', 'plex', 'jellyfin', 'emby'].includes(value as string)) {
          throw new Error('Invalid media server.');
        }
        break;
      case 'mediaServerName':
        if (typeof value !== 'string')
          throw new Error('Invalid media server name.');
        break;
      case 'loginStyle':
        if (value !== 'buttons' && value !== 'form')
          throw new Error('Invalid sign-in page style.');
        break;
      case 'loginFullSeerr':
        if (typeof value !== 'boolean')
          throw new Error('Invalid Open Full SeerrNG setting.');
        break;
      case 'musicPlayers':
        if (
          !Array.isArray(value) ||
          !value.every((entry) => typeof entry === 'string')
        ) {
          throw new Error('Invalid music player list.');
        }
        break;
      case 'youPage': {
        const youObj = object(value, field);
        for (const [k, v] of Object.entries(youObj)) {
          if (k === 'hidePage') {
            if (typeof v !== 'boolean')
              throw new Error('Invalid You page setting.');
          } else if (k === 'hideSections') {
            if (
              !Array.isArray(v) ||
              !v.every(
                (section) =>
                  typeof section === 'string' &&
                  (YOU_SECTIONS as readonly string[]).includes(section)
              )
            ) {
              throw new Error('Invalid You page section.');
            }
          } else {
            throw new Error(`Invalid You page key: ${k}.`);
          }
        }
        break;
      }
      case 'experience': {
        const expObj = object(value, field);
        if (!Array.isArray(expObj.profiles)) {
          throw new Error('Invalid experience profiles.');
        }
        const normalized = normalizeExperienceConfig(expObj);
        if (!normalized) {
          throw new Error('Invalid experience configuration.');
        }
        config.experience = normalized;
        break;
      }
      default:
        throw new Error(`Unsupported Lumen setting: ${field}.`);
    }
  }
  return config as AdminConfig;
}
