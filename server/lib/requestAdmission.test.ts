import { FakeAdvisoryDatabase } from '@server/test/fakeAdvisoryDatabase';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { RequestAdmissionCoordinator } from './requestAdmission';

const deferred = () => {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

const nextTurn = () => new Promise<void>((resolve) => setImmediate(resolve));

describe('RequestAdmissionCoordinator', () => {
  it('serializes matching resources across coordinator instances', async () => {
    const database = new FakeAdvisoryDatabase();
    const first = new RequestAdmissionCoordinator(
      database.createDataSource(),
      true,
      2
    );
    const second = new RequestAdmissionCoordinator(
      database.createDataSource(),
      true,
      2
    );
    const firstEntered = deferred();
    const releaseFirst = deferred();
    let secondEntered = false;

    const firstRun = first.run(['user:1', 'media:1'], async () => {
      firstEntered.resolve();
      await releaseFirst.promise;
    });
    await firstEntered.promise;
    const secondRun = second.run(['media:1', 'user:2'], async () => {
      secondEntered = true;
    });

    await nextTurn();
    assert.equal(secondEntered, false);
    releaseFirst.resolve();
    await Promise.all([firstRun, secondRun]);
    assert.equal(secondEntered, true);
  });

  it('allows unrelated resources to proceed concurrently', async () => {
    const database = new FakeAdvisoryDatabase();
    const first = new RequestAdmissionCoordinator(
      database.createDataSource(),
      true,
      2
    );
    const second = new RequestAdmissionCoordinator(
      database.createDataSource(),
      true,
      2
    );
    const release = deferred();
    let entered = 0;
    const callback = async () => {
      entered += 1;
      if (entered === 2) {
        release.resolve();
      }
      await release.promise;
    };

    await Promise.all([
      first.run(['user:1', 'media:1'], callback),
      second.run(['user:2', 'media:2'], callback),
    ]);
    assert.equal(entered, 2);
  });

  it('releases resources after a protected callback fails', async () => {
    const database = new FakeAdvisoryDatabase();
    const first = new RequestAdmissionCoordinator(
      database.createDataSource(),
      true
    );
    const second = new RequestAdmissionCoordinator(
      database.createDataSource(),
      true
    );

    await assert.rejects(
      first.run(['user:1'], async () => {
        throw new Error('request failed');
      }),
      /request failed/
    );
    assert.equal(
      await second.run(['user:1'], async () => 'retried'),
      'retried'
    );
  });

  it('acquires nested canonical resources on the same connection', async () => {
    const database = new FakeAdvisoryDatabase();
    const first = new RequestAdmissionCoordinator(
      database.createDataSource(),
      true,
      2
    );
    const second = new RequestAdmissionCoordinator(
      database.createDataSource(),
      true,
      2
    );
    const firstEntered = deferred();
    const releaseFirst = deferred();
    let secondEntered = false;

    const firstRun = first.run(['user:1', 'raw:release:1'], () =>
      first.run(['canonical:release-group:1'], async () => {
        firstEntered.resolve();
        await releaseFirst.promise;
      })
    );
    await firstEntered.promise;
    const secondRun = second.run(['user:2', 'raw:release:2'], () =>
      second.run(['canonical:release-group:1'], async () => {
        secondEntered = true;
      })
    );

    await nextTurn();
    assert.equal(secondEntered, false);
    assert.equal(database.connections, 2);
    releaseFirst.resolve();
    await Promise.all([firstRun, secondRun]);
    assert.equal(secondEntered, true);
    assert.equal(database.connections, 2);
  });

  it('gives detached work its own admission without changing the caller context', async () => {
    const database = new FakeAdvisoryDatabase();
    const coordinator = new RequestAdmissionCoordinator(
      database.createDataSource(),
      true,
      1
    );
    let child: Promise<string> | undefined;
    let childEntered = false;

    await coordinator.run(['parent'], async () => {
      child = coordinator.runOutsideContext(() =>
        coordinator.run(['child'], async () => {
          childEntered = true;
          return 'completed';
        })
      );
      await nextTurn();
      assert.equal(childEntered, false);
      await coordinator.run(['parent-nested'], async () => undefined);
      assert.equal(database.connections, 1);
    });

    assert.equal(await child, 'completed');
    assert.equal(database.connections, 2);
  });

  it('does not retain a released runner in detached asynchronous continuations', async () => {
    const database = new FakeAdvisoryDatabase();
    const coordinator = new RequestAdmissionCoordinator(
      database.createDataSource(),
      true,
      1
    );
    const continueChild = deferred();
    let child: Promise<string> | undefined;

    await coordinator.run(['parent'], async () => {
      child = coordinator.runOutsideContext(async () => {
        await continueChild.promise;
        return coordinator.run(['child'], async () => 'completed');
      });
    });

    continueChild.resolve();
    assert.equal(await child, 'completed');
    assert.equal(database.connections, 2);
  });

  it('restores the caller context when starting detached work throws', async () => {
    const database = new FakeAdvisoryDatabase();
    const coordinator = new RequestAdmissionCoordinator(
      database.createDataSource(),
      true,
      1
    );

    await coordinator.run(['parent'], async () => {
      assert.throws(
        () =>
          coordinator.runOutsideContext(() => {
            throw new Error('could not start');
          }),
        /could not start/
      );
      await coordinator.run(['nested'], async () => undefined);
    });
    assert.equal(database.connections, 1);
  });
});
