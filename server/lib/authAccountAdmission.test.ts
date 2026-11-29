import assert from 'node:assert/strict';
import { describe, it, mock } from 'node:test';

import requestAdmissionCoordinator, {
  RequestAdmissionCoordinator,
} from '@server/lib/requestAdmission';
import { FakeAdvisoryDatabase } from '@server/test/fakeAdvisoryDatabase';

import {
  getAuthAccountAdmissionResource,
  runAuthAccountAdmission,
} from './authAccountAdmission';

describe('auth account admission', () => {
  it(
    'does not hold an account lock while waiting for an occupied admission slot',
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
      const resource = getAuthAccountAdmissionResource('plex', '729');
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
        const admitted = coordinator.run(['account-operation'], async () => {
          entered();
          await paused;
          await runAuthAccountAdmission([resource], async () => {
            order.push('admitted');
          });
        });
        await enteredPromise;
        const queued = runAuthAccountAdmission([resource], async () => {
          order.push('queued');
        });
        await new Promise<void>((resolve) => setImmediate(resolve));
        resume();

        await Promise.all([admitted, queued]);
        assert.deepEqual(order, ['admitted', 'queued']);
        assert.equal(database.connections, 2);
      } finally {
        resume();
        admission.mock.restore();
      }
    }
  );

  it('hashes canonical identities without retaining account data', () => {
    const resource = getAuthAccountAdmissionResource(
      'email',
      'private@example.com'
    );

    assert.match(resource, /^auth-account:email:[a-f0-9]{16}$/);
    assert.doesNotMatch(resource, /private|example/);
  });

  it('serializes matching identities locally', async () => {
    const resource = getAuthAccountAdmissionResource('plex', '1234');
    let releaseFirst!: () => void;
    const firstHeld = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let firstStarted!: () => void;
    const firstStartedPromise = new Promise<void>((resolve) => {
      firstStarted = resolve;
    });
    let secondEntered = false;

    const first = runAuthAccountAdmission([resource], async () => {
      firstStarted();
      await firstHeld;
    });
    await firstStartedPromise;
    const second = runAuthAccountAdmission([resource], async () => {
      secondEntered = true;
    });
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.strictEqual(secondEntered, false);

    releaseFirst();
    await Promise.all([first, second]);
    assert.strictEqual(secondEntered, true);
  });

  it('rejects empty and unrelated resources', async () => {
    assert.throws(
      () => getAuthAccountAdmissionResource('email', ''),
      /non-empty auth account identity/
    );
    assert.throws(
      () => runAuthAccountAdmission([], async () => undefined),
      /valid auth account resource/
    );
    assert.throws(
      () =>
        runAuthAccountAdmission(
          ['user-security:user:1'],
          async () => undefined
        ),
      /valid auth account resource/
    );
  });
});
