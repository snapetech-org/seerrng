import type { UserRequestDestinationDefaults } from '@server/interfaces/api/userSettingsInterfaces';
import { describe, expect, it } from 'vitest';
import {
  applyUserRequestDestinationDefaults,
  getDefaultReadarrServiceId,
} from './requestDestinationPreferences';

describe('request destination preferences', () => {
  it('keeps movie defaults separate by standard and 4K quality', () => {
    const services = [
      { id: 1, is4k: false, isDefault: true },
      { id: 2, is4k: false, isDefault: false },
      { id: 3, is4k: true, isDefault: true },
      { id: 4, is4k: true, isDefault: false },
    ];
    const defaults: UserRequestDestinationDefaults = {
      movie: { serviceType: 'radarr', serverId: 2 },
      movie4k: { serviceType: 'radarr', serverId: 4 },
    };

    const result = applyUserRequestDestinationDefaults(
      services,
      defaults,
      (service) => (service.is4k ? 'movie4k' : 'movie'),
      () => 'radarr'
    );

    expect(result.map(({ id, isDefault }) => [id, isDefault])).toEqual([
      [1, false],
      [2, true],
      [3, false],
      [4, true],
    ]);
  });

  it('does not confuse same numeric IDs across music backends', () => {
    const services = [
      { id: 1, backendType: 'lidarr' as const, isDefault: true },
      { id: 1, backendType: 'aurral' as const, isDefault: false },
      { id: 2, backendType: 'droppedneedle' as const, isDefault: false },
    ];

    const result = applyUserRequestDestinationDefaults(
      services,
      { music: { serviceType: 'aurral', serverId: 1 } },
      () => 'music',
      (service) => service.backendType
    );

    expect(
      result.map(({ backendType, isDefault }) => [backendType, isDefault])
    ).toEqual([
      ['lidarr', false],
      ['aurral', true],
      ['droppedneedle', false],
    ]);
  });

  it('falls back to the configured default or first installed service', () => {
    const configured = [
      { id: 1, isDefault: false },
      { id: 2, isDefault: true },
    ];
    const stalePreference: UserRequestDestinationDefaults = {
      music: { serviceType: 'lidarr', serverId: 99 },
    };
    const result = applyUserRequestDestinationDefaults(
      configured,
      stalePreference,
      () => 'music',
      () => 'lidarr'
    );
    expect(result.map((service) => service.isDefault)).toEqual([false, true]);

    const noConfiguredDefault = configured.map((service) => ({
      ...service,
      isDefault: false,
    }));
    const firstFallback = applyUserRequestDestinationDefaults(
      noConfiguredDefault,
      undefined,
      () => 'comic',
      () => 'mylar'
    );
    expect(firstFallback.map((service) => service.isDefault)).toEqual([
      true,
      false,
    ]);
  });

  it('uses independent ebook and audiobook preferences with capability fallback', () => {
    const services = [
      {
        id: 11,
        backend: 'bookorbit',
        serviceType: 'ebook' as const,
        isDefault: true,
      },
      {
        id: 12,
        backend: 'bindery',
        serviceType: 'both' as const,
        isDefault: false,
      },
      {
        id: 13,
        backend: 'readarr',
        serviceType: 'audiobook' as const,
        isDefault: false,
      },
    ];
    const defaults: UserRequestDestinationDefaults = {
      ebook: { serviceType: 'readarr', serverId: 12 },
      audiobook: { serviceType: 'readarr', serverId: 13 },
    };

    expect(getDefaultReadarrServiceId(services, defaults, 'ebook')).toBe(12);
    expect(getDefaultReadarrServiceId(services, defaults, 'audiobook')).toBe(
      13
    );
    expect(getDefaultReadarrServiceId(services, undefined, 'ebook')).toBe(11);
  });
});
