import { Permission } from '@server/lib/permissions';
import { getSettings, type Movies3dSettings } from '@server/lib/settings';
import { authorizedMutation } from '@server/middleware/authorizedMutation';
import { REDACTED_SECRET } from '@server/utils/security';
import {
  normalizeServiceHostname,
  normalizeUrlBase,
} from '@server/utils/serviceUrl';
import { Router } from 'express';

type ParseResult<T> = { value: T } | { error: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const AVAILABILITY = new Set(['announced', 'inCinemas', 'released']);

const intIn = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' &&
  Number.isInteger(value) &&
  value >= min &&
  value <= max;

export const parseMovies3dSettings = (
  value: unknown,
  current: Movies3dSettings
): ParseResult<Movies3dSettings> => {
  if (!isRecord(value)) return { error: '3D settings must be an object.' };

  const enabled = value.enabled ?? current.enabled;
  const useSsl = value.useSsl ?? current.useSsl;
  if (typeof enabled !== 'boolean' || typeof useSsl !== 'boolean') {
    return { error: 'Enabled and HTTPS must be true or false.' };
  }

  const hostnameValue = value.hostname ?? current.hostname;
  const hostname =
    typeof hostnameValue === 'string' && hostnameValue.length <= 255
      ? normalizeServiceHostname(hostnameValue)
      : '';
  if (hostnameValue !== '' && !hostname) {
    return { error: 'The 3D Radarr hostname is invalid.' };
  }

  const port = value.port ?? current.port;
  if (!intIn(port, 1, 65_535)) {
    return { error: 'Port must be between 1 and 65535.' };
  }

  const baseUrlValue = value.baseUrl ?? current.baseUrl;
  if (typeof baseUrlValue !== 'string' || baseUrlValue.length > 512) {
    return { error: 'URL base is invalid.' };
  }
  const baseUrl = normalizeUrlBase(baseUrlValue);
  if (baseUrlValue.trim() !== '' && !baseUrl) {
    return { error: 'URL base is invalid.' };
  }

  const qualityProfileId = value.qualityProfileId ?? current.qualityProfileId;
  if (!intIn(qualityProfileId, 0, 1_000_000)) {
    return { error: 'Quality profile is invalid.' };
  }

  const rootFolder = value.rootFolder ?? current.rootFolder;
  if (
    typeof rootFolder !== 'string' ||
    rootFolder.length > 1024 ||
    /[\r\n\0]/.test(rootFolder) ||
    (rootFolder !== '' && !rootFolder.startsWith('/'))
  ) {
    return { error: 'Root folder must be an absolute path.' };
  }

  const minimumAvailability =
    value.minimumAvailability ?? current.minimumAvailability;
  if (
    typeof minimumAvailability !== 'string' ||
    !AVAILABILITY.has(minimumAvailability)
  ) {
    return { error: 'Minimum availability is invalid.' };
  }

  const maxOpenPerUser = value.maxOpenPerUser ?? current.maxOpenPerUser;
  if (!intIn(maxOpenPerUser, 1, 100)) {
    return { error: 'Open requests per member must be between 1 and 100.' };
  }

  let apiKey = current.apiKey;
  if (value.clearApiKey === true) {
    apiKey = '';
  } else if (
    typeof value.apiKey === 'string' &&
    value.apiKey !== REDACTED_SECRET &&
    value.apiKey !== ''
  ) {
    apiKey = value.apiKey;
  } else if (value.apiKey !== undefined && typeof value.apiKey !== 'string') {
    return { error: 'API key is invalid.' };
  }
  if (apiKey.length > 2048 || /[\r\n\0]/.test(apiKey)) {
    return { error: 'API key is invalid.' };
  }

  if (
    enabled &&
    (!hostname || !apiKey || qualityProfileId === 0 || !rootFolder)
  ) {
    return {
      error:
        'Enter the 3D Radarr hostname, API key, quality profile and root folder before turning 3D requests on.',
    };
  }

  return {
    value: {
      enabled,
      hostname,
      port,
      useSsl,
      baseUrl,
      apiKey,
      qualityProfileId,
      rootFolder: rootFolder.trim(),
      minimumAvailability,
      maxOpenPerUser,
    },
  };
};

export const movies3dSettingsView = (settings: Movies3dSettings) => ({
  ...settings,
  apiKey: settings.apiKey ? REDACTED_SECRET : '',
  apiKeyConfigured: Boolean(settings.apiKey),
});

const movies3dRoutes = Router();

movies3dRoutes.get('/', (_req, res) => {
  res.status(200).json(movies3dSettingsView(getSettings().movies3d));
});

movies3dRoutes.put(
  '/',
  authorizedMutation(Permission.ADMIN, async (req, res) => {
    const settings = getSettings();
    const parsed = parseMovies3dSettings(req.body, settings.movies3d);
    if ('error' in parsed) return res.status(400).json({ error: parsed.error });
    try {
      const saved = await settings.persistSection('movies3d', (current) => {
        const locked = parseMovies3dSettings(req.body, current);
        if ('error' in locked) throw new Error(locked.error);
        return locked.value;
      });
      return res.status(200).json(movies3dSettingsView(saved));
    } catch {
      return res.status(500).json({ error: '3D settings could not be saved.' });
    }
  })
);

export default movies3dRoutes;
