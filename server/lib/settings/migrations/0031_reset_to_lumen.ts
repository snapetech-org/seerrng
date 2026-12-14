import type { AllSettings } from '@server/lib/settings';
import {
  readPrivateSettingsFile,
  writePrivateSettingsFile,
} from '@server/lib/settings/fileSecurity';
import path from 'node:path';

const migration = '0031_reset_to_lumen';

export default async function resetToLumen(
  settings: AllSettings,
  settingsPath: string
): Promise<AllSettings> {
  if (settings.migrations?.includes(migration)) return settings;

  // The bundled frontend also reads older household defaults from this file.
  const configPath = path.join(
    path.dirname(settingsPath),
    'lumen',
    'config.json'
  );
  const storedConfig = await readPrivateSettingsFile(configPath).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return undefined;
      throw error;
    }
  );
  if (storedConfig) {
    const config = JSON.parse(storedConfig);
    if (config?.defaults?.theme && config.defaults.theme !== 'dark') {
      delete config.defaults.theme;
      await writePrivateSettingsFile(configPath, JSON.stringify(config));
    }
  }

  settings.main ??= {} as AllSettings['main'];
  settings.main.defaultFrontend = 'lumen';
  for (const profile of settings.lumenExperience?.profiles ?? []) {
    if (profile.settings?.defaults) delete profile.settings.defaults.theme;
  }
  for (const assignment of Object.values(
    settings.lumenExperience?.assignments ?? {}
  )) {
    if (assignment.overrides?.defaults)
      delete assignment.overrides.defaults.theme;
  }
  settings.migrations ??= [];
  settings.migrations.push(migration);
  return settings;
}
