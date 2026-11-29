import assert from 'node:assert/strict';
import { describe, it, mock } from 'node:test';

import requestAdmissionCoordinator, {
  RequestAdmissionCoordinator,
} from '@server/lib/requestAdmission';
import { FakeAdvisoryDatabase } from '@server/test/fakeAdvisoryDatabase';

import {
  ServarrServiceAuthorityChangedError,
  getServarrServiceAdmissionResource,
  runWithCurrentServarrService,
  runWithServarrServiceAdmission,
  runWithServarrServiceCollectionAdmission,
  runWithServarrServiceCollectionMutationAdmission,
  runWithServarrServiceMutationAdmission,
  runWithServarrServiceSnapshot,
  runWithServarrServiceSnapshots,
} from './serviceAdmission';
import { getSettings } from './settings';

describe('Servarr service admission', () => {
  it(
    'does not hold a service lock while waiting for an occupied admission slot',
    { timeout: 2000 },
    async () => {
      const database = new FakeAdvisoryDatabase();
      const coordinator = new RequestAdmissionCoordinator(
        database.createDataSource(),
        true,
        1
      );
      const admission = mock.method(
        requestAdmissionCoordinator,
        'run',
        coordinator.run.bind(coordinator)
      );
      const services = [{ serviceType: 'sonarr' as const, serviceId: 729 }];
      let entered!: () => void;
      const enteredPromise = new Promise<void>((resolve) => {
        entered = resolve;
      });
      let resume!: () => void;
      const paused = new Promise<void>((resolve) => {
        resume = resolve;
      });
      const order: string[] = [];

      try {
        const scan = coordinator.run(['request-media:tv:729'], async () => {
          entered();
          await paused;
          await runWithServarrServiceAdmission(services, async () => {
            order.push('scan');
          });
        });
        await enteredPromise;
        const sync = runWithServarrServiceAdmission(services, async () => {
          order.push('sync');
        });
        await new Promise<void>((resolve) => setImmediate(resolve));
        resume();

        await Promise.all([scan, sync]);
        assert.deepEqual(order, ['scan', 'sync']);
        assert.equal(database.connections, 2);
      } finally {
        resume();
        admission.mock.restore();
      }
    }
  );

  it('serializes matching service lifecycles and allows unrelated services', async () => {
    let releaseFirst!: () => void;
    const releaseFirstPromise = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let firstEntered!: () => void;
    const firstEnteredPromise = new Promise<void>((resolve) => {
      firstEntered = resolve;
    });
    let matchingEntered = false;
    let unrelatedEntered = false;
    let unrelatedSameTypeEntered = false;

    const first = runWithServarrServiceAdmission(
      [{ serviceType: 'radarr', serviceId: 0 }],
      async () => {
        firstEntered();
        await releaseFirstPromise;
      }
    );
    await firstEnteredPromise;
    const matching = runWithServarrServiceAdmission(
      [{ serviceType: 'radarr', serviceId: 0 }],
      async () => {
        matchingEntered = true;
      }
    );
    const unrelated = runWithServarrServiceAdmission(
      [{ serviceType: 'sonarr', serviceId: 0 }],
      async () => {
        unrelatedEntered = true;
      }
    );
    const unrelatedSameType = runWithServarrServiceAdmission(
      [{ serviceType: 'radarr', serviceId: 1 }],
      async () => {
        unrelatedSameTypeEntered = true;
      }
    );
    await new Promise<void>((resolve) => setImmediate(resolve));

    assert.strictEqual(matchingEntered, false);
    assert.strictEqual(unrelatedEntered, true);
    assert.strictEqual(unrelatedSameTypeEntered, true);
    releaseFirst();
    await Promise.all([first, matching, unrelated, unrelatedSameType]);
    assert.strictEqual(matchingEntered, true);
  });

  it('serializes collection mutations with exact family admission', async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let entered!: () => void;
    const enteredPromise = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let mutationEntered = false;
    const collection = runWithServarrServiceCollectionAdmission(
      'radarr',
      async () => {
        entered();
        await held;
      }
    );
    await enteredPromise;
    const mutation = runWithServarrServiceMutationAdmission(
      [{ serviceType: 'radarr', serviceId: 1 }],
      async () => {
        mutationEntered = true;
      }
    );
    await new Promise<void>((resolve) => setImmediate(resolve));

    assert.strictEqual(mutationEntered, false);
    release();
    await Promise.all([collection, mutation]);
    assert.strictEqual(mutationEntered, true);
  });

  it('protects every current instance during collection-wide mutations', async () => {
    const settings = getSettings();
    const previous = settings.radarr;
    settings.radarr = [
      {
        id: 20,
        name: 'First',
        hostname: 'first.local',
        port: 7878,
        apiKey: 'first-key',
        useSsl: false,
        activeProfileId: 1,
        activeProfileName: 'HD',
        activeDirectory: '/movies',
        tags: [],
        is4k: false,
        isDefault: true,
        syncEnabled: true,
        preventSearch: false,
        tagRequests: false,
        overrideRule: [],
        minimumAvailability: 'released',
      },
      {
        id: 21,
        name: 'Second',
        hostname: 'second.local',
        port: 7878,
        apiKey: 'second-key',
        useSsl: false,
        activeProfileId: 1,
        activeProfileName: 'HD',
        activeDirectory: '/movies-2',
        tags: [],
        is4k: false,
        isDefault: false,
        syncEnabled: true,
        preventSearch: false,
        tagRequests: false,
        overrideRule: [],
        minimumAvailability: 'released',
      },
    ];
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let holderEntered!: () => void;
    const holderEnteredPromise = new Promise<void>((resolve) => {
      holderEntered = resolve;
    });
    let mutationEntered = false;

    try {
      const holder = runWithServarrServiceAdmission(
        [{ serviceType: 'radarr', serviceId: 21 }],
        async () => {
          holderEntered();
          await held;
        }
      );
      await holderEnteredPromise;
      const mutation = runWithServarrServiceCollectionMutationAdmission(
        'radarr',
        async () => {
          mutationEntered = true;
        }
      );
      await new Promise<void>((resolve) => setImmediate(resolve));
      assert.strictEqual(mutationEntered, false);

      release();
      await Promise.all([holder, mutation]);
      assert.strictEqual(mutationEntered, true);
    } finally {
      settings.radarr = previous;
    }
  });

  it('rejects invalid service IDs before invoking callbacks', () => {
    let invoked = false;
    assert.throws(
      () =>
        runWithServarrServiceAdmission(
          [{ serviceType: 'radarr', serviceId: Number.NaN }],
          async () => {
            invoked = true;
          }
        ),
      /valid service ID/i
    );
    assert.strictEqual(invoked, false);
    assert.strictEqual(
      getServarrServiceAdmissionResource('lidarr', 0),
      'service-config:lidarr:0'
    );
  });

  it('resolves service configuration only after admission', async () => {
    const settings = getSettings();
    const previous = settings.radarr;
    settings.radarr = [
      {
        id: 9,
        name: 'Initial',
        hostname: 'initial.local',
        port: 7878,
        apiKey: 'initial-key',
        useSsl: false,
        activeProfileId: 1,
        activeProfileName: 'HD',
        activeDirectory: '/movies',
        tags: [],
        is4k: false,
        isDefault: true,
        syncEnabled: true,
        preventSearch: false,
        tagRequests: false,
        overrideRule: [],
        minimumAvailability: 'released',
      },
    ];
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let entered!: () => void;
    const enteredPromise = new Promise<void>((resolve) => {
      entered = resolve;
    });

    try {
      const holder = runWithServarrServiceAdmission(
        [{ serviceType: 'radarr', serviceId: 9 }],
        async () => {
          entered();
          await held;
        }
      );
      await enteredPromise;
      const result = runWithCurrentServarrService(
        'radarr',
        9,
        async (service) => service.apiKey
      );
      settings.radarr = [{ ...settings.radarr[0], apiKey: 'rotated-key' }];
      release();

      assert.strictEqual(await result, 'rotated-key');
      await holder;
    } finally {
      settings.radarr = previous;
    }
  });

  it('rejects immutable service snapshots after authority changes', async () => {
    const settings = getSettings();
    const previous = settings.radarr;
    const snapshot = {
      id: 11,
      name: 'Snapshot',
      hostname: 'snapshot.local',
      port: 7878,
      apiKey: 'first-key',
      useSsl: false,
      activeProfileId: 1,
      activeProfileName: 'HD',
      activeDirectory: '/movies',
      tags: [],
      is4k: false,
      isDefault: true,
      syncEnabled: true,
      preventSearch: false,
      tagRequests: false,
      overrideRule: [],
      minimumAvailability: 'released',
    };
    settings.radarr = [{ ...snapshot, apiKey: 'rotated-key' }];

    try {
      await assert.rejects(
        runWithServarrServiceSnapshot('radarr', snapshot, async () => true),
        ServarrServiceAuthorityChangedError
      );
    } finally {
      settings.radarr = previous;
    }
  });

  it('treats a missing legacy quality flag as the standard tier', async () => {
    const settings = getSettings();
    const previous = settings.radarr;
    const snapshot = {
      id: 14,
      name: 'Legacy standard',
      hostname: 'legacy.local',
      port: 7878,
      apiKey: 'legacy-key',
      useSsl: false,
      activeProfileId: 1,
      activeProfileName: 'HD',
      activeDirectory: '/movies',
      tags: [],
      is4k: false,
      isDefault: true,
      syncEnabled: true,
      preventSearch: false,
      tagRequests: false,
      overrideRule: [],
      minimumAvailability: 'released',
    };
    const legacySettings = { ...snapshot };
    Reflect.deleteProperty(legacySettings, 'is4k');
    settings.radarr = [legacySettings];

    try {
      assert.strictEqual(
        await runWithServarrServiceSnapshot(
          'radarr',
          snapshot,
          async (service) => service.apiKey
        ),
        'legacy-key'
      );
    } finally {
      settings.radarr = previous;
    }
  });

  it('rejects exact authority sets when a new active service is added', async () => {
    const settings = getSettings();
    const previous = settings.radarr;
    const snapshot = {
      id: 12,
      name: 'Snapshot',
      hostname: 'snapshot.local',
      port: 7878,
      apiKey: 'first-key',
      useSsl: false,
      activeProfileId: 1,
      activeProfileName: 'HD',
      activeDirectory: '/movies',
      tags: [],
      is4k: false,
      isDefault: true,
      syncEnabled: true,
      preventSearch: false,
      tagRequests: false,
      overrideRule: [],
      minimumAvailability: 'released',
    };
    settings.radarr = [
      snapshot,
      { ...snapshot, id: 13, name: 'Added', isDefault: false },
    ];

    try {
      await assert.rejects(
        runWithServarrServiceSnapshots('radarr', [snapshot], async () => true, {
          requireExactAuthoritySet: true,
          includeCurrent: (service) => service.syncEnabled,
        }),
        ServarrServiceAuthorityChangedError
      );
    } finally {
      settings.radarr = previous;
    }
  });
});
