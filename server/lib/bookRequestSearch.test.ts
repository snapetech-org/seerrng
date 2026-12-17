import BinderyAPI from '@server/api/bindery';
import BookOrbitAPI from '@server/api/bookorbit';
import LazyLibrarianAPI from '@server/api/lazylibrarian';
import ReadarrAPI from '@server/api/servarr/readarr';
import {
  MediaRequestStatus,
  MediaStatus,
  MediaType,
} from '@server/constants/media';
import dataSource, { getRepository } from '@server/datasource';
import { BookRequestSearch } from '@server/entity/BookRequestSearch';
import Media from '@server/entity/Media';
import {
  MediaRequest,
  getRequestMutationAdmissionKey,
  runWithRequestAdmission,
} from '@server/entity/MediaRequest';
import MediaRequestStatusEvent from '@server/entity/MediaRequestStatusEvent';
import { MediaSearchMetadata } from '@server/entity/MediaSearchMetadata';
import { User } from '@server/entity/User';
import notificationManager, { Notification } from '@server/lib/notifications';
import { getSettings } from '@server/lib/settings';
import logger from '@server/logger';
import { resetTestDb, seedTestDb } from '@server/utils/seedTestDb';
import assert from 'node:assert/strict';
import { afterEach, before, beforeEach, describe, it, mock } from 'node:test';
import { BookRequestSearchManager } from './bookRequestSearch';
import requestDispatchManager from './requestDispatch';
import { RequestStatusStage } from './requestStatus';

let bookRequestSearchManager: BookRequestSearchManager;

const configureBookshelf = () => {
  getSettings().readarr = [
    {
      id: 20,
      name: 'Bookshelf',
      hostname: 'bookshelf.local',
      port: 8787,
      apiKey: 'test-key',
      useSsl: false,
      activeProfileId: 11,
      activeProfileName: 'Books',
      activeMetadataProfileId: 12,
      activeMetadataProfileName: 'Standard',
      activeDirectory: '/books',
      tags: [],
      is4k: false,
      isDefault: true,
      syncEnabled: true,
      preventSearch: false,
      tagRequests: false,
      overrideRule: [],
      serviceType: 'ebook',
    },
  ];
};

const configureBindery = () => {
  getSettings().readarr = [
    {
      id: 20,
      name: 'Bindery',
      hostname: 'bindery.local',
      port: 8787,
      apiKey: 'test-key',
      useSsl: false,
      activeProfileId: 0,
      activeProfileName: 'Bindery managed',
      activeMetadataProfileId: 0,
      activeMetadataProfileName: 'Bindery managed',
      activeDirectory: '/',
      tags: [],
      is4k: false,
      isDefault: true,
      syncEnabled: true,
      preventSearch: true,
      tagRequests: false,
      overrideRule: [],
      backend: 'bindery',
      serviceType: 'both',
    },
  ];
};

const configureBookOrbit = () => {
  configureBindery();
  getSettings().readarr[0] = {
    ...getSettings().readarr[0],
    name: 'BookOrbit',
    backend: 'bookorbit',
    bookorbitUsername: 'requester',
  };
};

const createTrackedRequest = async (options: {
  createdBook: boolean;
  createdAuthor: boolean;
  pendingId?: number;
  binderyRequestId?: number;
  bookorbitRequestId?: number;
  providerBookId?: string;
  monitoring?: boolean;
  providerManagedSearch?: boolean;
  requestStatus?: MediaRequestStatus;
}) => {
  const pending =
    options.pendingId !== undefined ||
    options.binderyRequestId !== undefined ||
    options.bookorbitRequestId !== undefined;
  const requestedBy = await getRepository(User).findOneByOrFail({
    email: 'friend@seerr.dev',
  });
  const media = await getRepository(Media).save(
    new Media({
      mediaType: MediaType.BOOK,
      tmdbId: 0,
      status: MediaStatus.PROCESSING,
      status4k: MediaStatus.UNKNOWN,
      serviceId: 20,
      externalServiceId: pending ? null : 55,
      externalServiceSlug: options.providerBookId ?? 'tracked-book',
    })
  );
  const request = await getRepository(MediaRequest).save(
    new MediaRequest({
      type: MediaType.BOOK,
      status: options.requestStatus ?? MediaRequestStatus.COMPLETED,
      is4k: false,
      bookFormat: 'ebook',
      media,
      requestedBy,
    })
  );
  await getRepository(BookRequestSearch).save(
    new BookRequestSearch({
      requestId: request.id,
      serviceId: 20,
      format: 'ebook',
      bookId: pending ? null : 55,
      providerBookId: options.providerBookId ?? 'hc:book-55',
      pendingId: options.pendingId ?? null,
      binderyRequestId: options.binderyRequestId ?? null,
      bookorbitRequestId: options.bookorbitRequestId ?? null,
      authorId: 77,
      commandId: pending || options.monitoring ? null : 901,
      createdBook: options.createdBook,
      createdAuthor: options.createdAuthor,
      providerManagedSearch: options.providerManagedSearch ?? false,
      state: pending
        ? 'pending'
        : options.monitoring
          ? 'monitoring'
          : 'searching',
    })
  );
  return { media, request };
};

const mockCurrentBooks = (fileCounts: Record<number, number> = {}) =>
  mock.method(
    ReadarrAPI.prototype,
    'getBookIfExists',
    async (bookId: number) => ({
      id: bookId,
      title: 'Tracked Book',
      foreignBookId: bookId === 66 ? 'hc:book-66' : 'hc:book-55',
      statistics: { bookFileCount: fileCounts[bookId] ?? 0 },
    })
  );

describe('BookRequestSearchManager', () => {
  before(async () => {
    await seedTestDb();
  });

  beforeEach(async () => {
    bookRequestSearchManager = new BookRequestSearchManager();
    await resetTestDb();
    configureBookshelf();
  });

  afterEach(() => {
    assert.equal(
      dataSource.createQueryRunner().isTransactionActive,
      false,
      'reconciliation must finish its transaction'
    );
    mock.restoreAll();
    getSettings().readarr = [];
  });

  it('waits for the exact LazyLibrarian ID and requested format before completion', async () => {
    configureBindery();
    getSettings().readarr[0].backend = 'lazylibrarian';
    const { request } = await createTrackedRequest({
      createdBook: false,
      createdAuthor: false,
      providerBookId: 'opaque_1',
      monitoring: true,
      requestStatus: MediaRequestStatus.APPROVED,
    });
    const book = {
      id: 'opaque_1',
      title: 'Tracked Book',
      ebook: 'wanted',
      audiobook: 'open',
    };
    mock.method(LazyLibrarianAPI.prototype, 'getBooks', async () => [
      book,
      { ...book, id: 'other', ebook: 'open' },
    ]);
    await bookRequestSearchManager.run();
    const status = async () =>
      (await getRepository(MediaRequest).findOneByOrFail({ id: request.id }))
        .status;
    assert.equal(await status(), MediaRequestStatus.APPROVED);
    book.ebook = 'open';
    await bookRequestSearchManager.run();
    assert.equal(await status(), MediaRequestStatus.COMPLETED);
  });

  it('tracks BookOrbit approval and publishes availability only after a content file exists', async () => {
    configureBookOrbit();
    const { media, request } = await createTrackedRequest({
      createdBook: false,
      createdAuthor: false,
      bookorbitRequestId: 91,
    });
    let status = 'pending';
    let hasFile = false;
    mock.method(BookOrbitAPI.prototype, 'getRequest', async () => ({
      id: 91,
      userId: 4,
      mediaKind: 'ebook' as const,
      status: status as
        'pending' | 'needs_review' | 'downloading' | 'available',
      matchedBookId: status === 'pending' ? null : 55,
    }));
    mock.method(BookOrbitAPI.prototype, 'getBook', async () => ({
      id: 55,
      title: 'Tracked Book',
      authors: ['Writer'],
      files: hasFile ? [{ id: 3, format: 'epub', role: 'content' }] : [],
    }));
    await bookRequestSearchManager.run();
    assert.equal(
      (
        await getRepository(BookRequestSearch).findOneByOrFail({
          requestId: request.id,
        })
      ).state,
      'pending'
    );
    status = 'needs_review';
    await bookRequestSearchManager.run();
    assert.equal(
      (
        await getRepository(BookRequestSearch).findOneByOrFail({
          requestId: request.id,
        })
      ).state,
      'needs_review'
    );
    status = 'downloading';
    await bookRequestSearchManager.run();
    assert.equal(
      (
        await getRepository(BookRequestSearch).findOneByOrFail({
          requestId: request.id,
        })
      ).state,
      'grabbed'
    );
    hasFile = true;
    status = 'available';
    await bookRequestSearchManager.run();
    assert.equal(
      await getRepository(BookRequestSearch).countBy({ requestId: request.id }),
      0
    );
    assert.equal(
      (await getRepository(Media).findOneByOrFail({ id: media.id }))
        .externalServiceId,
      55
    );
    assert.equal(
      (await getRepository(MediaRequest).findOneByOrFail({ id: request.id }))
        .status,
      MediaRequestStatus.COMPLETED
    );
  });

  it('fails a rejected BookOrbit request without reporting it as a library file', async () => {
    configureBookOrbit();
    const { request } = await createTrackedRequest({
      createdBook: false,
      createdAuthor: false,
      bookorbitRequestId: 92,
    });
    mock.method(BookOrbitAPI.prototype, 'getRequest', async () => ({
      id: 92,
      userId: 4,
      mediaKind: 'ebook' as const,
      status: 'rejected' as const,
      matchedBookId: null,
    }));
    await bookRequestSearchManager.run();
    assert.equal(
      await getRepository(BookRequestSearch).countBy({ requestId: request.id }),
      0
    );
    const event = await getRepository(MediaRequestStatusEvent).findOneOrFail({
      where: { requestId: request.id },
      order: { id: 'DESC' },
    });
    assert.match(
      event.message ?? '',
      /BookOrbit marked this ebook request rejected/
    );
  });

  it('completes an exact recording through notification and status history subscribers once', async () => {
    const { request } = await createTrackedRequest({
      createdBook: false,
      createdAuthor: false,
    });
    await getRepository(MediaRequest).update(request.id, {
      status: MediaRequestStatus.APPROVED,
      preferredEditionId: 'hc:voice-2',
      serviceTargets: [
        {
          serviceType: 'readarr',
          serverId: 20,
          format: 'ebook',
          status: MediaStatus.PROCESSING,
        },
      ],
    });
    await getRepository(BookRequestSearch).update(
      { requestId: request.id },
      { state: 'available', providerEditionId: 'hc:voice-2' }
    );
    const notification = mock.method(
      notificationManager,
      'sendNotificationIntent'
    );
    notification.mock.mockImplementation(async () => undefined);

    await bookRequestSearchManager.run();

    const saved = await getRepository(MediaRequest).findOneByOrFail({
      id: request.id,
    });
    assert.equal(saved.status, MediaRequestStatus.COMPLETED);
    assert.equal(saved.serviceTargets?.[0].status, MediaStatus.AVAILABLE);
    assert.equal(notification.mock.callCount(), 1);
    assert.equal(
      notification.mock.calls[0].arguments[0],
      Notification.MEDIA_AVAILABLE
    );
    assert.deepEqual(notification.mock.calls[0].arguments[1], {
      kind: 'media-request',
      requestId: request.id,
    });
    const history = await getRepository(MediaRequestStatusEvent).findBy({
      requestId: request.id,
    });
    assert.ok(
      history.some((event) => event.stage === RequestStatusStage.AVAILABLE)
    );

    await bookRequestSearchManager.run();
    assert.equal(notification.mock.callCount(), 1);
  });

  it('does not complete a recording after cancellation wins the request admission lock', async () => {
    const { request } = await createTrackedRequest({
      createdBook: false,
      createdAuthor: false,
    });
    await getRepository(MediaRequest).update(request.id, {
      status: MediaRequestStatus.APPROVED,
      preferredEditionId: 'hc:voice-2',
    });
    await getRepository(BookRequestSearch).update(
      { requestId: request.id },
      { state: 'available', providerEditionId: 'hc:voice-2' }
    );
    let entered!: () => void;
    let release!: () => void;
    const locked = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const cancellation = runWithRequestAdmission(
      [getRequestMutationAdmissionKey(request.id)],
      async () => {
        entered();
        await gate;
        await getRepository(MediaRequest).update(request.id, {
          status: MediaRequestStatus.DECLINED,
        });
      }
    );
    await locked;
    const completion = bookRequestSearchManager.run();
    release();
    await Promise.all([cancellation, completion]);

    const saved = await getRepository(MediaRequest).findOneByOrFail({
      id: request.id,
    });
    assert.equal(saved.status, MediaRequestStatus.DECLINED);
    assert.equal(
      await getRepository(BookRequestSearch).countBy({ requestId: request.id }),
      0
    );
  });

  it('keeps an active Bookshelf command in the searching state', async () => {
    const { request } = await createTrackedRequest({
      createdBook: true,
      createdAuthor: true,
    });
    mock.method(ReadarrAPI.prototype, 'getCommand', async () => ({
      id: 901,
      name: 'BookSearch',
      status: 'started',
    }));

    await bookRequestSearchManager.run();

    const operation = await getRepository(BookRequestSearch).findOneByOrFail({
      requestId: request.id,
    });
    assert.equal(operation.state, 'searching');
  });

  it('settles Bindery request tracking only after the format appears in its imported library', async () => {
    configureBindery();
    getSettings().readarr[0].serviceType = 'ebook';
    mock.method(requestDispatchManager, 'enqueue', async () => undefined);
    const { media, request } = await createTrackedRequest({
      createdBook: true,
      createdAuthor: false,
      monitoring: true,
      providerBookId: 'hc:book-55',
      requestStatus: MediaRequestStatus.APPROVED,
    });
    const notification = mock.method(
      notificationManager,
      'sendNotificationIntent',
      async () => undefined
    );
    mock.method(BinderyAPI.prototype, 'getImportedBooks', async () => [
      {
        id: 55,
        foreignBookId: 'hc:book-55',
        title: 'Tracked Book',
      },
    ]);

    await bookRequestSearchManager.run();

    assert.equal(
      await getRepository(BookRequestSearch).countBy({ requestId: request.id }),
      0
    );
    const updatedMedia = await getRepository(Media).findOneByOrFail({
      id: media.id,
    });
    assert.equal(updatedMedia.status, MediaStatus.AVAILABLE);
    assert.equal(
      (await getRepository(MediaRequest).findOneByOrFail({ id: request.id }))
        .status,
      MediaRequestStatus.COMPLETED
    );
    assert.equal(
      notification.mock.calls.filter(
        (call) => call.arguments[0] === Notification.MEDIA_AVAILABLE
      ).length,
      1
    );
    await bookRequestSearchManager.run();
    assert.equal(
      notification.mock.calls.filter(
        (call) => call.arguments[0] === Notification.MEDIA_AVAILABLE
      ).length,
      1
    );
  });

  it('waits for Bindery approval without losing the linked request ID', async () => {
    configureBindery();
    const { request } = await createTrackedRequest({
      createdBook: false,
      createdAuthor: false,
      binderyRequestId: 91,
      providerBookId: 'OL27448W',
    });
    mock.method(BinderyAPI.prototype, 'getImportedBooks', async () => []);
    const requestScan = mock.method(
      BinderyAPI.prototype,
      'getRequestsById',
      async (ids: ReadonlySet<number>) => {
        assert.deepEqual([...ids], [91]);
        return {
          requests: new Map([
            [
              91,
              {
                id: 91,
                kind: 'book' as const,
                foreignId: 'OL27448W',
                mediaType: 'ebook' as const,
                status: 'pending' as const,
              },
            ],
          ]),
          complete: true,
        };
      }
    );
    const downloadScan = mock.method(
      BinderyAPI.prototype,
      'getQueue',
      async () => {
        throw new Error('An unapproved request has no acquisition queue.');
      }
    );

    await bookRequestSearchManager.run();

    const operation = await getRepository(BookRequestSearch).findOneByOrFail({
      requestId: request.id,
    });
    assert.equal(operation.state, 'pending');
    assert.equal(operation.binderyRequestId, 91);
    assert.equal(
      (await getRepository(MediaRequest).findOneByOrFail({ id: request.id }))
        .status,
      MediaRequestStatus.APPROVED
    );
    assert.equal(requestScan.mock.callCount(), 1);
    assert.equal(downloadScan.mock.callCount(), 0);
  });

  it('tracks Bindery approval, download progress, and the new library link', async () => {
    configureBindery();
    const { media, request } = await createTrackedRequest({
      createdBook: false,
      createdAuthor: false,
      binderyRequestId: 91,
      providerBookId: 'OL27448W',
    });
    mock.method(BinderyAPI.prototype, 'getImportedBooks', async () => []);
    mock.method(BinderyAPI.prototype, 'getRequestsById', async () => ({
      requests: new Map([
        [
          91,
          {
            id: 91,
            kind: 'book' as const,
            foreignId: 'OL27448W',
            mediaType: 'ebook' as const,
            status: 'approved' as const,
            resultBookId: 55,
          },
        ],
      ]),
      complete: true,
    }));
    mock.method(BinderyAPI.prototype, 'getQueue', async () => [
      { id: 601, bookId: 55, status: 'downloading' },
    ]);

    await bookRequestSearchManager.run();

    const operation = await getRepository(BookRequestSearch).findOneByOrFail({
      requestId: request.id,
    });
    assert.equal(operation.state, 'grabbed');
    assert.equal(operation.binderyRequestId, null);
    assert.equal(operation.bookId, 55);
    const updatedMedia = await getRepository(Media).findOneByOrFail({
      id: media.id,
    });
    assert.equal(updatedMedia.serviceId, 20);
    assert.equal(updatedMedia.externalServiceId, 55);
    assert.equal(updatedMedia.externalServiceSlug, 'OL27448W');
  });

  it('reports Bindery import progress and a bounded failure message', async () => {
    configureBindery();
    const { request } = await createTrackedRequest({
      createdBook: false,
      createdAuthor: false,
      binderyRequestId: 91,
      providerBookId: 'OL27448W',
    });
    mock.method(BinderyAPI.prototype, 'getImportedBooks', async () => []);
    mock.method(BinderyAPI.prototype, 'getRequestsById', async () => ({
      requests: new Map([
        [
          91,
          {
            id: 91,
            kind: 'book' as const,
            foreignId: 'OL27448W',
            mediaType: 'ebook' as const,
            status: 'approved' as const,
            resultBookId: 55,
          },
        ],
      ]),
      complete: true,
    }));
    mock.method(BinderyAPI.prototype, 'getQueue', async () => [
      { id: 601, bookId: 55, trackedDownloadState: 'importing' },
    ]);

    await bookRequestSearchManager.run();

    const operation = await getRepository(BookRequestSearch).findOneByOrFail({
      requestId: request.id,
    });
    assert.equal(operation.state, 'importing');

    await resetTestDb();
    configureBindery();
    const failed = await createTrackedRequest({
      createdBook: false,
      createdAuthor: false,
      binderyRequestId: 92,
      providerBookId: 'OL27449W',
    });
    mock.restoreAll();
    mock.method(BinderyAPI.prototype, 'getImportedBooks', async () => []);
    mock.method(BinderyAPI.prototype, 'getRequestsById', async () => ({
      requests: new Map([
        [
          92,
          {
            id: 92,
            kind: 'book' as const,
            foreignId: 'OL27449W',
            mediaType: 'ebook' as const,
            status: 'approved' as const,
            resultBookId: 56,
          },
        ],
      ]),
      complete: true,
    }));
    mock.method(BinderyAPI.prototype, 'getQueue', async () => [
      { id: 602, bookId: 56, status: 'failed' },
    ]);

    await bookRequestSearchManager.run();

    assert.equal(
      await getRepository(MediaRequest)
        .findOneByOrFail({ id: failed.request.id })
        .then((value) => value.status),
      MediaRequestStatus.FAILED
    );
    const statusEvent = await getRepository(
      MediaRequestStatusEvent
    ).findOneOrFail({
      where: { requestId: failed.request.id },
      order: { id: 'DESC' },
    });
    assert.equal(statusEvent.stage, RequestStatusStage.FAILED);
    assert.match(statusEvent.message ?? '', /connected book service/);
    assert.doesNotMatch(statusEvent.message ?? '', /Bindery internal reason/);
    assert.equal(
      await getRepository(BookRequestSearch).countBy({
        requestId: failed.request.id,
      }),
      0
    );
  });

  it('syncs Bindery declines and only fails missing requests after a complete queue scan', async () => {
    configureBindery();
    const declined = await createTrackedRequest({
      createdBook: false,
      createdAuthor: false,
      binderyRequestId: 91,
      providerBookId: 'OL27448W',
    });
    mock.method(BinderyAPI.prototype, 'getImportedBooks', async () => []);
    mock.method(BinderyAPI.prototype, 'getRequestsById', async () => ({
      requests: new Map([
        [
          91,
          {
            id: 91,
            kind: 'book' as const,
            foreignId: 'OL27448W',
            mediaType: 'ebook' as const,
            status: 'declined' as const,
            declineReason: 'private service-side reason',
          },
        ],
      ]),
      complete: true,
    }));

    await bookRequestSearchManager.run();

    const statusEvent = await getRepository(
      MediaRequestStatusEvent
    ).findOneOrFail({
      where: { requestId: declined.request.id },
      order: { id: 'DESC' },
    });
    assert.equal(statusEvent.stage, RequestStatusStage.FAILED);
    assert.match(statusEvent.message ?? '', /Bindery declined this request/);
    assert.doesNotMatch(
      statusEvent.message ?? '',
      /private service-side reason/
    );

    await resetTestDb();
    configureBindery();
    const missing = await createTrackedRequest({
      createdBook: false,
      createdAuthor: false,
      binderyRequestId: 92,
      providerBookId: 'OL27449W',
    });
    mock.restoreAll();
    mock.method(BinderyAPI.prototype, 'getImportedBooks', async () => []);
    mock.method(BinderyAPI.prototype, 'getRequestsById', async () => ({
      requests: new Map(),
      complete: true,
    }));

    await bookRequestSearchManager.run();

    assert.equal(
      await getRepository(MediaRequest)
        .findOneByOrFail({ id: missing.request.id })
        .then((value) => value.status),
      MediaRequestStatus.FAILED
    );

    await resetTestDb();
    configureBindery();
    const notProvenMissing = await createTrackedRequest({
      createdBook: false,
      createdAuthor: false,
      binderyRequestId: 93,
      providerBookId: 'OL27450W',
    });
    mock.restoreAll();
    mock.method(BinderyAPI.prototype, 'getImportedBooks', async () => []);
    mock.method(BinderyAPI.prototype, 'getRequestsById', async () => ({
      requests: new Map(),
      complete: false,
    }));

    await bookRequestSearchManager.run();

    const retained = await getRepository(BookRequestSearch).findOneByOrFail({
      requestId: notProvenMissing.request.id,
    });
    assert.equal(retained.state, 'pending');
    assert.equal(retained.binderyRequestId, 93);
  });

  for (const selectedEdition of [null, 'hc:333']) {
    it(`recovers a legacy pending work using current edition policy ${selectedEdition}`, async () => {
      const { media, request } = await createTrackedRequest({
        createdBook: false,
        createdAuthor: false,
        pendingId: 901,
        providerBookId: '18979356',
      });
      await getRepository(MediaRequest).update(request.id, {
        preferredEditionId: selectedEdition,
      });
      await getRepository(BookRequestSearch).update(
        { requestId: request.id },
        { pendingId: null, providerEditionId: '192016103' }
      );
      await getRepository(MediaSearchMetadata).save(
        getRepository(MediaSearchMetadata).create({
          mediaId: media.id,
          title: 'Wool',
          author: 'Hugh Howey',
        })
      );
      const local = mock.method(
        ReadarrAPI.prototype,
        'findLocalBookByTitle',
        async () =>
          ({
            id: 46503,
            title: 'Wool Omnibus Edition',
            foreignBookId: 'hc:260468',
            monitored: true,
            mediaType: 'ebook',
            authorId: 102,
          }) as Awaited<ReturnType<ReadarrAPI['getBook']>>
      );
      const remote = mock.method(
        ReadarrAPI.prototype,
        'lookupBookByProviderIdentity',
        async () => {
          throw new Error('must not use remote metadata');
        }
      );
      const add = mock.method(ReadarrAPI.prototype, 'addBook', async () => {
        throw new Error('must not add duplicate books');
      });
      await bookRequestSearchManager.run();
      const operation = await getRepository(BookRequestSearch).findOneByOrFail({
        requestId: request.id,
      });
      assert.equal(operation.bookId, 46503);
      assert.equal(operation.providerBookId, 'hc:260468');
      assert.equal(operation.providerEditionId, selectedEdition);
      assert.equal(operation.state, 'monitoring');
      assert.equal(operation.providerManagedSearch, false);
      assert.equal(
        (await getRepository(Media).findOneByOrFail({ id: media.id }))
          .externalServiceId,
        46503
      );
      assert.deepEqual(local.mock.calls[0].arguments[0], {
        title: 'Wool',
        authorName: 'Hugh Howey',
        providerBookId: '18979356',
        allowedLanguages: [],
        openLibraryWorkId: undefined,
        isbn: undefined,
        editionId: selectedEdition ?? undefined,
      });
      assert.equal(remote.mock.calls.length, 0);
      assert.equal(add.mock.calls.length, 0);
      if (selectedEdition == null) {
        mock.method(
          ReadarrAPI.prototype,
          'getBookIfExists',
          async (id: number) => ({
            id,
            title: 'Wool Omnibus Edition',
            foreignBookId: 'hc:260468',
            statistics: { bookFileCount: 0 },
          })
        );
        const search = mock.method(
          ReadarrAPI.prototype,
          'startBookSearch',
          async () => ({
            id: 9001,
            name: 'BookSearch',
            status: 'started',
          })
        );
        mock.method(ReadarrAPI.prototype, 'getCommand', async () => ({
          id: 9001,
          name: 'BookSearch',
          status: 'started',
        }));
        await bookRequestSearchManager.run();
        await bookRequestSearchManager.run();
        const searching = await getRepository(
          BookRequestSearch
        ).findOneByOrFail({ requestId: request.id });
        assert.equal(search.mock.calls.length, 1);
        assert.equal(search.mock.calls[0].arguments[0], 46503);
        assert.equal(searching.commandId, 9001);
        assert.equal(searching.state, 'searching');
        assert.equal(searching.providerManagedSearch, false);
        assert.equal(remote.mock.calls.length, 0);
        assert.equal(add.mock.calls.length, 0);
      }
    });
  }

  for (const change of [
    'cancel',
    'edition',
    'service',
    'target',
    'owner',
  ] as const) {
    it(`does not restore a pending request after ${change} changes during local recovery`, async () => {
      const { media, request } = await createTrackedRequest({
        createdBook: false,
        createdAuthor: false,
        pendingId: 901,
        providerBookId: '18979356',
      });
      await getRepository(BookRequestSearch).update(
        { requestId: request.id },
        { pendingId: null }
      );
      await getRepository(MediaSearchMetadata).save(
        getRepository(MediaSearchMetadata).create({
          mediaId: media.id,
          title: 'Wool',
          author: 'Hugh Howey',
        })
      );
      mock.method(ReadarrAPI.prototype, 'findLocalBookByTitle', async () => {
        if (change === 'service')
          getSettings().readarr[0].hostname = 'replacement.local';
        else if (change === 'owner')
          await getRepository(BookRequestSearch).update(
            { requestId: request.id },
            { providerManagedSearch: true }
          );
        else
          await getRepository(MediaRequest).update(
            request.id,
            change === 'cancel'
              ? { status: MediaRequestStatus.DECLINED }
              : change === 'target'
                ? {
                    serviceTargets: [
                      {
                        serviceType: 'readarr',
                        format: 'ebook',
                        serverId: 21,
                        externalServiceId: 42,
                      },
                    ],
                  }
                : { preferredEditionId: 'hc:444' }
          );
        return {
          id: 46503,
          title: 'Wool',
          foreignBookId: 'hc:260468',
          monitored: true,
          mediaType: 'ebook',
        } as Awaited<ReturnType<ReadarrAPI['getBook']>>;
      });
      await bookRequestSearchManager.run();
      const operation = await getRepository(BookRequestSearch).findOneByOrFail({
        requestId: request.id,
      });
      assert.equal(operation.bookId, null);
      assert.equal(operation.state, 'pending');
      assert.equal(
        (await getRepository(Media).findOneByOrFail({ id: media.id }))
          .externalServiceId,
        null
      );
    });
  }

  for (const blocked of ['openlibrary-edition', 'active-command'] as const) {
    it(`retains original pending ownership for ${blocked}`, async () => {
      const { media, request } = await createTrackedRequest({
        createdBook: false,
        createdAuthor: false,
        pendingId: 901,
        providerBookId: '18979356',
      });
      await getRepository(BookRequestSearch).update(
        { requestId: request.id },
        {
          pendingId: null,
          providerEditionId: '192016103',
          commandId: blocked === 'active-command' ? 777 : null,
        }
      );
      if (blocked === 'openlibrary-edition')
        await getRepository(MediaRequest).update(request.id, {
          preferredEditionId: 'OL28821775M',
        });
      await getRepository(MediaSearchMetadata).save(
        getRepository(MediaSearchMetadata).create({
          mediaId: media.id,
          title: 'Wool',
          author: 'Hugh Howey',
        })
      );
      const local = mock.method(
        ReadarrAPI.prototype,
        'findLocalBookByTitle',
        async () => undefined
      );
      mock.method(
        ReadarrAPI.prototype,
        'lookupBookByProviderIdentity',
        async () => undefined
      );
      await bookRequestSearchManager.run();
      const operation = await getRepository(BookRequestSearch).findOneByOrFail({
        requestId: request.id,
      });
      assert.equal(local.mock.calls.length, 0);
      assert.equal(operation.bookId, null);
      assert.equal(operation.providerEditionId, '192016103');
      assert.equal(
        operation.commandId,
        blocked === 'active-command' ? 777 : null
      );
    });
  }

  it('does not append an old audiobook target when a BOTH request changes only that destination', async () => {
    const { media, request } = await createTrackedRequest({
      createdBook: false,
      createdAuthor: false,
      pendingId: 901,
      providerBookId: '18979356',
    });
    getSettings().readarr[0].serviceType = 'audiobook';
    const ebookTarget = {
      serviceType: 'readarr' as const,
      format: 'ebook' as const,
      serverId: 99,
      externalServiceId: 100,
    };
    await getRepository(MediaRequest).update(request.id, {
      bookFormat: 'both',
      serverId: 99,
      serviceTargets: [
        ebookTarget,
        {
          serviceType: 'readarr',
          format: 'audiobook',
          serverId: 20,
          externalServiceId: null,
        },
      ],
    });
    await getRepository(BookRequestSearch).update(
      { requestId: request.id },
      { pendingId: null, format: 'audiobook' }
    );
    await getRepository(MediaSearchMetadata).save(
      getRepository(MediaSearchMetadata).create({
        mediaId: media.id,
        title: 'Wool',
        author: 'Hugh Howey',
      })
    );
    mock.method(ReadarrAPI.prototype, 'findLocalBookByTitle', async () => {
      await getRepository(MediaRequest).update(request.id, {
        serviceTargets: [
          ebookTarget,
          {
            serviceType: 'readarr',
            format: 'audiobook',
            serverId: 21,
            externalServiceId: 77,
          },
        ],
      });
      return {
        id: 46503,
        title: 'Wool',
        foreignBookId: 'hc:260468',
        mediaType: 'audiobook',
        monitored: true,
      } as Awaited<ReturnType<ReadarrAPI['getBook']>>;
    });
    await bookRequestSearchManager.run();
    const operation = await getRepository(BookRequestSearch).findOneByOrFail({
      requestId: request.id,
    });
    const current = await getRepository(MediaRequest).findOneByOrFail({
      id: request.id,
    });
    assert.equal(operation.bookId, null);
    assert.equal(current.serverId, 99);
    assert.equal(current.serviceTargets?.length, 2);
    assert.equal(
      current.serviceTargets?.find((x) => x.format === 'audiobook')?.serverId,
      21
    );
    assert.equal(
      (await getRepository(Media).findOneByOrFail({ id: media.id }))
        .audiobookExternalServiceId,
      null
    );
  });

  it('leaves an unpinned pending request unchanged when book language policy restricts selection', async () => {
    const previous = getSettings().metadataSettings.allowedBookLanguages;
    try {
      getSettings().metadataSettings.allowedBookLanguages = ['eng'];
      const { media, request } = await createTrackedRequest({
        createdBook: false,
        createdAuthor: false,
        pendingId: 901,
        providerBookId: '18979356',
      });
      await getRepository(BookRequestSearch).update(
        { requestId: request.id },
        { pendingId: null }
      );
      await getRepository(MediaSearchMetadata).save(
        getRepository(MediaSearchMetadata).create({
          mediaId: media.id,
          title: 'Wool',
          author: 'Hugh Howey',
        })
      );
      const local = mock.method(
        ReadarrAPI.prototype,
        'findLocalBookByTitle',
        async () => undefined
      );
      mock.method(
        ReadarrAPI.prototype,
        'lookupBookByProviderIdentity',
        async () => undefined
      );
      await bookRequestSearchManager.run();
      assert.equal(local.mock.calls.length, 0);
      assert.equal(
        (
          await getRepository(BookRequestSearch).findOneByOrFail({
            requestId: request.id,
          })
        ).bookId,
        null
      );
    } finally {
      getSettings().metadataSettings.allowedBookLanguages = previous;
    }
  });

  it('keeps a queued Chaptarr author import pending while its format retries', async () => {
    const { request } = await createTrackedRequest({
      createdBook: false,
      createdAuthor: false,
      pendingId: 901,
      providerBookId: 'hc:book-17',
    });
    mock.method(ReadarrAPI.prototype, 'getPendingAuthorImport', async () => ({
      id: 901,
      overallStatus: 'Retrying',
      ebookStatus: 'Retrying',
      audiobookStatus: 'NotRequested',
    }));
    const lookupMock = mock.method(
      ReadarrAPI.prototype,
      'lookupBookByProviderIdentity',
      async () => undefined
    );

    await bookRequestSearchManager.run();

    const operation = await getRepository(BookRequestSearch).findOneByOrFail({
      requestId: request.id,
    });
    assert.equal(operation.state, 'pending');
    assert.equal(operation.pendingId, 901);
    assert.equal(operation.bookId, null);
    assert.equal(operation.commandId, null);
    assert.equal(lookupMock.mock.calls.length, 0);
  });

  it('tracks provider-owned acquisition after a prepared Chaptarr book is added', async () => {
    const { media, request } = await createTrackedRequest({
      createdBook: false,
      createdAuthor: false,
      pendingId: 902,
      providerBookId: 'hc:book-18',
    });
    mock.method(ReadarrAPI.prototype, 'getPendingAuthorImport', async () => ({
      id: 902,
      overallStatus: 'Succeeded',
      ebookStatus: 'Succeeded',
      audiobookStatus: 'NotRequested',
    }));
    mock.method(
      ReadarrAPI.prototype,
      'lookupBookByProviderIdentity',
      async () => ({
        id: 56,
        title: 'Prepared Book',
        titleSlug: 'prepared-book',
        foreignBookId: 'hc:book-18',
      })
    );
    mock.method(ReadarrAPI.prototype, 'addBook', async () => ({
      id: 56,
      title: 'Prepared Book',
      titleSlug: 'prepared-book',
      foreignBookId: 'hc:book-18',
      authorId: 78,
      createdBook: true,
      createdAuthor: false,
    }));
    mock.method(ReadarrAPI.prototype, 'getBookIfExists', async () => ({
      id: 56,
      title: 'Prepared Book',
      foreignBookId: 'hc:book-18',
      statistics: { bookFileCount: 0 },
    }));
    const startBookSearch = mock.method(
      ReadarrAPI.prototype,
      'startBookSearch',
      async () => ({ id: 903, name: 'BookSearch', status: 'started' })
    );
    const getCommand = mock.method(
      ReadarrAPI.prototype,
      'getCommand',
      async () => {
        throw new Error('provider-managed requests do not poll commands');
      }
    );

    await bookRequestSearchManager.run();

    const operation = await getRepository(BookRequestSearch).findOneByOrFail({
      requestId: request.id,
    });
    assert.equal(operation.state, 'monitoring');
    assert.equal(operation.pendingId, null);
    assert.equal(operation.bookId, 56);
    assert.equal(operation.commandId, null);
    assert.equal(operation.providerManagedSearch, true);
    assert.equal(startBookSearch.mock.callCount(), 0);
    assert.equal(getCommand.mock.callCount(), 0);
    const updatedMedia = await getRepository(Media).findOneByOrFail({
      id: media.id,
    });
    assert.equal(updatedMedia.externalServiceId, 56);
    assert.equal(updatedMedia.externalServiceSlug, 'prepared-book');

    await bookRequestSearchManager.run();

    const monitoring = await getRepository(BookRequestSearch).findOneByOrFail({
      requestId: request.id,
    });
    assert.equal(monitoring.state, 'monitoring');
    assert.equal(monitoring.commandId, null);
    assert.equal(startBookSearch.mock.callCount(), 0);
    assert.equal(getCommand.mock.callCount(), 0);
  });

  for (const initiallyAvailable of [false, true]) {
    it(`keeps the tracked HC facade record and finalizes actual files (initially available=${initiallyAvailable})`, async () => {
      const { media, request } = await createTrackedRequest({
        createdBook: false,
        createdAuthor: false,
        monitoring: true,
        providerBookId: 'hc:260468',
      });
      await getRepository(BookRequestSearch).update(
        { requestId: request.id },
        { bookId: 46503 }
      );
      await getRepository(Media).update(media.id, { externalServiceId: 46503 });
      let fileCount = initiallyAvailable ? 1 : 0;
      mock.method(
        ReadarrAPI.prototype,
        'getBookIfExists',
        async function (this: ReadarrAPI, id: number) {
          Object.assign(this, {
            detectedSystemStatus: { appName: 'Chaptarr' },
            chaptarrDialect: 'hc',
            chaptarrCapabilities: { features: { formatScopedFacade: true } },
            requestBaseUrl:
              'http://bookshelf.local:8787/readarr/hc/ebook/api/v1',
          });
          return {
            id,
            title: 'Wool',
            foreignBookId: '260468',
            statistics: { bookFileCount: fileCount },
          };
        }
      );
      const remote = mock.method(
        ReadarrAPI.prototype,
        'lookupBookByProviderIdentity',
        async () => {
          throw new Error('must not rewire a matching tracked record');
        }
      );
      const search = mock.method(
        ReadarrAPI.prototype,
        'startBookSearch',
        async () => ({ id: 9001, name: 'BookSearch', status: 'started' })
      );
      let commandStatus = 'started';
      mock.method(ReadarrAPI.prototype, 'getCommand', async () => ({
        id: 9001,
        name: 'BookSearch',
        status: commandStatus,
      }));
      mock.method(ReadarrAPI.prototype, 'getQueue', async () => []);
      mock.method(ReadarrAPI.prototype, 'getBookHistory', async () => []);
      await bookRequestSearchManager.run();
      if (!initiallyAvailable) {
        assert.equal(search.mock.calls.length, 1);
        assert.equal(search.mock.calls[0].arguments[0], 46503);
        await bookRequestSearchManager.run();
        commandStatus = 'completed';
        fileCount = 1;
        await bookRequestSearchManager.run();
      }
      assert.equal(remote.mock.calls.length, 0);
      assert.equal(search.mock.calls.length, initiallyAvailable ? 0 : 1);
      assert.equal(
        await getRepository(BookRequestSearch).countBy({
          requestId: request.id,
        }),
        0
      );
      const current = await getRepository(Media).findOneByOrFail({
        id: media.id,
      });
      assert.equal(current.externalServiceId, 46503);
      assert.deepEqual(current.availableEbookServiceIds, [20]);
      assert.equal(current.status, MediaStatus.AVAILABLE);
    });
  }

  it('starts and tracks BookSearch until the library scan finds a file', async () => {
    const { media, request } = await createTrackedRequest({
      createdBook: true,
      createdAuthor: true,
      monitoring: true,
    });
    let fileCount = 0;
    const currentBook = mock.method(
      ReadarrAPI.prototype,
      'getBookIfExists',
      async (bookId: number) => ({
        id: bookId,
        title: 'Tracked Book',
        foreignBookId: 'hc:book-55',
        statistics: { bookFileCount: fileCount },
      })
    );
    let commandStatus = 'started';
    const getCommand = mock.method(
      ReadarrAPI.prototype,
      'getCommand',
      async () => ({
        id: 902,
        name: 'BookSearch',
        status: commandStatus,
      })
    );
    mock.method(ReadarrAPI.prototype, 'getQueue', async () => []);
    mock.method(ReadarrAPI.prototype, 'getBookHistory', async () => []);
    const startBookSearch = mock.method(
      ReadarrAPI.prototype,
      'startBookSearch',
      async () => ({ id: 902, name: 'BookSearch', status: 'started' })
    );
    const removeBook = mock.method(
      ReadarrAPI.prototype,
      'removeBook',
      async () => undefined
    );

    await bookRequestSearchManager.run();

    const operation = await getRepository(BookRequestSearch).findOneByOrFail({
      requestId: request.id,
    });
    assert.equal(operation.state, 'searching');
    assert.equal(operation.commandId, 902);
    assert.equal(currentBook.mock.callCount(), 1);
    assert.equal(getCommand.mock.callCount(), 0);
    assert.equal(startBookSearch.mock.callCount(), 1);
    assert.equal(removeBook.mock.callCount(), 0);

    commandStatus = 'completed';
    await bookRequestSearchManager.run();

    const settling = await getRepository(BookRequestSearch).findOneByOrFail({
      requestId: request.id,
    });
    assert.equal(getCommand.mock.callCount(), 1);
    assert.equal(settling.state, 'settling');
    assert.equal(removeBook.mock.callCount(), 0);

    fileCount = 1;
    await bookRequestSearchManager.run();

    assert.equal(
      await getRepository(BookRequestSearch).countBy({ requestId: request.id }),
      0
    );
    const updatedMedia = await getRepository(Media).findOneByOrFail({
      id: media.id,
    });
    assert.equal(updatedMedia.status, MediaStatus.AVAILABLE);
    assert.equal(getCommand.mock.callCount(), 2);
    assert.equal(startBookSearch.mock.callCount(), 1);
    assert.equal(removeBook.mock.callCount(), 0);
  });

  it('lets Bookshelf manage search and tracks only library availability', async () => {
    const { media, request } = await createTrackedRequest({
      createdBook: true,
      createdAuthor: true,
      monitoring: true,
      providerManagedSearch: true,
    });
    let fileCount = 0;
    mock.method(
      ReadarrAPI.prototype,
      'getBookIfExists',
      async (bookId: number) => ({
        id: bookId,
        title: 'Provider managed book',
        foreignBookId: 'hc:book-55',
        statistics: { bookFileCount: fileCount },
      })
    );
    const startBookSearch = mock.method(
      ReadarrAPI.prototype,
      'startBookSearch',
      async () => ({ id: 905, name: 'BookSearch', status: 'started' })
    );
    const getCommand = mock.method(
      ReadarrAPI.prototype,
      'getCommand',
      async () => {
        throw new Error('provider-managed requests do not poll commands');
      }
    );
    const getQueue = mock.method(ReadarrAPI.prototype, 'getQueue', async () => {
      throw new Error('provider-managed requests do not poll queues');
    });
    const getBookHistory = mock.method(
      ReadarrAPI.prototype,
      'getBookHistory',
      async () => {
        throw new Error(
          'provider-managed requests do not poll download history'
        );
      }
    );

    await bookRequestSearchManager.run();

    const monitoring = await getRepository(BookRequestSearch).findOneByOrFail({
      requestId: request.id,
    });
    assert.equal(monitoring.state, 'monitoring');
    assert.equal(monitoring.providerManagedSearch, true);
    assert.equal(startBookSearch.mock.callCount(), 0);
    assert.equal(getCommand.mock.callCount(), 0);
    assert.equal(getQueue.mock.callCount(), 0);
    assert.equal(getBookHistory.mock.callCount(), 0);

    fileCount = 1;
    await bookRequestSearchManager.run();

    assert.equal(
      await getRepository(BookRequestSearch).countBy({ requestId: request.id }),
      0
    );
    assert.equal(
      (await getRepository(Media).findOneByOrFail({ id: media.id })).status,
      MediaStatus.AVAILABLE
    );
    assert.equal(startBookSearch.mock.callCount(), 0);
    assert.equal(getCommand.mock.callCount(), 0);
  });

  it('retries starting a BookSearch command after a temporary failure', async () => {
    const { request } = await createTrackedRequest({
      createdBook: true,
      createdAuthor: true,
      monitoring: true,
    });
    mockCurrentBooks();
    let attempts = 0;
    const startBookSearch = mock.method(
      ReadarrAPI.prototype,
      'startBookSearch',
      async () => {
        attempts += 1;
        if (attempts === 1) throw new Error('Temporary command API failure.');
        return { id: 904, name: 'BookSearch', status: 'queued' };
      }
    );

    await bookRequestSearchManager.run();

    const retryable = await getRepository(BookRequestSearch).findOneByOrFail({
      requestId: request.id,
    });
    assert.equal(retryable.state, 'monitoring');
    assert.equal(retryable.commandId, null);

    await bookRequestSearchManager.run();

    const searching = await getRepository(BookRequestSearch).findOneByOrFail({
      requestId: request.id,
    });
    assert.equal(searching.state, 'searching');
    assert.equal(searching.commandId, 904);
    assert.equal(startBookSearch.mock.callCount(), 2);
  });

  it('reports no release and removes only records it created', async () => {
    const { media, request } = await createTrackedRequest({
      createdBook: true,
      createdAuthor: true,
    });
    mock.method(ReadarrAPI.prototype, 'getCommand', async () => ({
      id: 901,
      name: 'BookSearch',
      status: 'completed',
    }));
    mockCurrentBooks();
    mock.method(ReadarrAPI.prototype, 'getQueue', async () => []);
    mock.method(ReadarrAPI.prototype, 'getBookHistory', async () => []);
    const removedBooks: number[] = [];
    const removedAuthors: number[] = [];
    mock.method(ReadarrAPI.prototype, 'removeBook', async (bookId: number) => {
      removedBooks.push(bookId);
    });
    mock.method(ReadarrAPI.prototype, 'getBooksByAuthor', async () => []);
    mock.method(
      ReadarrAPI.prototype,
      'removeAuthor',
      async (authorId: number) => {
        removedAuthors.push(authorId);
      }
    );

    await bookRequestSearchManager.run();
    assert.deepEqual(removedBooks, []);
    assert.deepEqual(removedAuthors, []);
    const settling = await getRepository(BookRequestSearch).findOneByOrFail({
      requestId: request.id,
    });
    assert.equal(settling.state, 'settling');
    await getRepository(BookRequestSearch).update(settling.id, {
      updatedAt: new Date(Date.now() - 60_000),
    });
    await bookRequestSearchManager.run();

    assert.deepEqual(removedBooks, [55]);
    assert.deepEqual(removedAuthors, [77]);
    assert.equal(
      await getRepository(BookRequestSearch).countBy({ requestId: request.id }),
      0
    );
    const updatedMedia = await getRepository(Media).findOneByOrFail({
      id: media.id,
    });
    assert.equal(updatedMedia.serviceId, null);
    assert.equal(updatedMedia.externalServiceId, null);
    assert.equal(updatedMedia.status, MediaStatus.UNKNOWN);
    const updatedRequest = await getRepository(MediaRequest).findOneByOrFail({
      id: request.id,
    });
    assert.equal(updatedRequest.status, MediaRequestStatus.APPROVED);
    const event = await getRepository(MediaRequestStatusEvent).findOneByOrFail({
      requestId: request.id,
      stage: RequestStatusStage.UNAVAILABLE,
    });
    assert.equal(event.message, 'No release found.');
  });

  it('preserves pre-existing Bookshelf records after no result', async () => {
    const { request } = await createTrackedRequest({
      createdBook: false,
      createdAuthor: false,
    });
    mock.method(ReadarrAPI.prototype, 'getCommand', async () => ({
      id: 901,
      name: 'BookSearch',
      status: 'completed',
    }));
    mockCurrentBooks();
    mock.method(ReadarrAPI.prototype, 'getQueue', async () => []);
    mock.method(ReadarrAPI.prototype, 'getBookHistory', async () => []);
    let removalAttempted = false;
    mock.method(ReadarrAPI.prototype, 'removeBook', async () => {
      removalAttempted = true;
    });
    mock.method(ReadarrAPI.prototype, 'removeAuthor', async () => {
      removalAttempted = true;
    });

    await bookRequestSearchManager.run();
    const settling = await getRepository(BookRequestSearch).findOneByOrFail({
      requestId: request.id,
    });
    await getRepository(BookRequestSearch).update(settling.id, {
      updatedAt: new Date(Date.now() - 60_000),
    });
    await bookRequestSearchManager.run();

    assert.equal(removalAttempted, false);
    assert.equal(
      await getRepository(BookRequestSearch).countBy({ requestId: request.id }),
      0
    );
  });

  it('reports a confirmed Bookshelf download failure', async () => {
    const { request } = await createTrackedRequest({
      createdBook: true,
      createdAuthor: false,
    });
    mock.method(ReadarrAPI.prototype, 'getCommand', async () => ({
      id: 901,
      name: 'BookSearch',
      status: 'completed',
    }));
    mockCurrentBooks();
    mock.method(ReadarrAPI.prototype, 'getQueue', async () => []);
    mock.method(ReadarrAPI.prototype, 'getBookHistory', async () => [
      {
        id: 1,
        bookId: 55,
        eventType: 'downloadFailed',
        date: new Date(Date.now() + 1_000).toISOString(),
      },
    ]);
    mock.method(ReadarrAPI.prototype, 'removeBook', async () => undefined);

    await bookRequestSearchManager.run();

    const updatedRequest = await getRepository(MediaRequest).findOneByOrFail({
      id: request.id,
    });
    assert.equal(updatedRequest.status, MediaRequestStatus.FAILED);
    const event = await getRepository(MediaRequestStatusEvent).findOneByOrFail({
      requestId: request.id,
      stage: RequestStatusStage.FAILED,
    });
    assert.equal(event.message, 'Bookshelf download or import failed.');
  });

  it('reports importing when a grabbed book has left the live queue', async () => {
    const { request } = await createTrackedRequest({
      createdBook: true,
      createdAuthor: false,
    });
    mock.method(ReadarrAPI.prototype, 'getCommand', async () => ({
      id: 901,
      name: 'BookSearch',
      status: 'completed',
    }));
    mockCurrentBooks();
    mock.method(ReadarrAPI.prototype, 'getQueue', async () => []);
    mock.method(ReadarrAPI.prototype, 'getBookHistory', async () => [
      {
        id: 1,
        bookId: 55,
        eventType: 'grabbed',
        date: new Date(Date.now() + 1_000).toISOString(),
      },
    ]);

    await bookRequestSearchManager.run();

    const operation = await getRepository(BookRequestSearch).findOneByOrFail({
      requestId: request.id,
    });
    assert.equal(operation.state, 'importing');
  });

  it('finishes tracking after Bookshelf confirms an imported file', async () => {
    const { media, request } = await createTrackedRequest({
      createdBook: true,
      createdAuthor: true,
    });
    mock.method(ReadarrAPI.prototype, 'getCommand', async () => ({
      id: 901,
      name: 'BookSearch',
      status: 'completed',
    }));
    mockCurrentBooks({ 55: 1 });
    mock.method(ReadarrAPI.prototype, 'getQueue', async () => []);
    mock.method(ReadarrAPI.prototype, 'getBookHistory', async () => []);

    await bookRequestSearchManager.run();

    assert.equal(
      await getRepository(BookRequestSearch).countBy({ requestId: request.id }),
      0
    );
    const updatedMedia = await getRepository(Media).findOneByOrFail({
      id: media.id,
    });
    assert.equal(updatedMedia.serviceId, 20);
    assert.equal(updatedMedia.externalServiceId, 55);
    assert.equal(updatedMedia.status, MediaStatus.AVAILABLE);
  });

  it('finishes a both-format request after both searches settle', async () => {
    getSettings().readarr.push({
      ...getSettings().readarr[0],
      id: 21,
      name: 'Audiobook Bookshelf',
      hostname: 'audiobooks.local',
      serviceType: 'audiobook',
    });
    const { media, request } = await createTrackedRequest({
      createdBook: true,
      createdAuthor: true,
    });
    await getRepository(MediaRequest).update(request.id, {
      bookFormat: 'both',
    });
    await getRepository(Media).update(media.id, {
      audiobookServiceId: 21,
      audiobookExternalServiceId: 66,
      audiobookExternalServiceSlug: 'tracked-audiobook',
    });
    await getRepository(BookRequestSearch).save(
      new BookRequestSearch({
        requestId: request.id,
        serviceId: 21,
        format: 'audiobook',
        bookId: 66,
        providerBookId: 'hc:book-66',
        authorId: 88,
        commandId: 902,
        createdBook: true,
        createdAuthor: true,
        state: 'searching',
      })
    );

    mock.method(
      ReadarrAPI.prototype,
      'getCommand',
      async (commandId: number) => ({
        id: commandId,
        name: 'BookSearch',
        status: 'completed',
      })
    );
    mockCurrentBooks({ 66: 1 });
    mock.method(ReadarrAPI.prototype, 'getQueue', async () => []);
    mock.method(ReadarrAPI.prototype, 'getBookHistory', async () => []);
    const removedBooks: number[] = [];
    mock.method(ReadarrAPI.prototype, 'removeBook', async (bookId: number) => {
      removedBooks.push(bookId);
    });
    mock.method(ReadarrAPI.prototype, 'getBooksByAuthor', async () => []);
    mock.method(ReadarrAPI.prototype, 'removeAuthor', async () => undefined);

    await bookRequestSearchManager.run();
    const ebookSearch = await getRepository(BookRequestSearch).findOneByOrFail({
      requestId: request.id,
      format: 'ebook',
    });
    assert.equal(ebookSearch.state, 'settling');
    const audiobookSearch = await getRepository(
      BookRequestSearch
    ).findOneByOrFail({ requestId: request.id, format: 'audiobook' });
    assert.equal(audiobookSearch.state, 'available');

    await getRepository(BookRequestSearch).update(ebookSearch.id, {
      updatedAt: new Date(Date.now() - 60_000),
    });
    await bookRequestSearchManager.run();

    assert.deepEqual(removedBooks, [55]);
    assert.equal(
      await getRepository(BookRequestSearch).countBy({ requestId: request.id }),
      0
    );
    const updatedMedia = await getRepository(Media).findOneByOrFail({
      id: media.id,
    });
    assert.equal(updatedMedia.externalServiceId, null);
    assert.equal(updatedMedia.audiobookExternalServiceId, 66);
    assert.equal(updatedMedia.status, MediaStatus.AVAILABLE);
    assert.deepEqual(updatedMedia.availableAudiobookServiceIds, [21]);
    assert.deepEqual(updatedMedia.availableEbookServiceIds ?? [], []);
    const updatedRequest = await getRepository(MediaRequest).findOneByOrFail({
      id: request.id,
    });
    assert.equal(updatedRequest.status, MediaRequestStatus.APPROVED);
  });

  describe('when the tracked service book was deleted', () => {
    beforeEach(() => {
      // Keep the approved request's background dispatch from outliving the
      // test and racing the next database reset.
      mock.method(requestDispatchManager, 'enqueue', async () => undefined);
    });

    const missingRowError = () =>
      Object.assign(new Error('Request failed with status code 500'), {
        response: {
          status: 500,
          data: { message: 'Expected query to return 1 rows but returned 0' },
        },
      });
    const mockServiceBooks = (books: Record<number, number>) =>
      mock.method(
        ReadarrAPI.prototype as unknown as {
          request: (method: string, path: string) => Promise<{ data: unknown }>;
        },
        'request',
        async (method: string, path: string) => {
          const bookId = Number(path.match(/^\/book\/(\d+)$/)?.[1]);
          if (method !== 'GET' || !Number.isSafeInteger(bookId)) {
            throw new Error(`unexpected request ${method} ${path}`);
          }
          if (!(bookId in books)) throw missingRowError();
          return {
            data: {
              id: bookId,
              title: 'Tracked Book',
              foreignBookId: 'hc:book-55',
              statistics: { bookFileCount: books[bookId] },
            },
          };
        }
      );

    it('follows the book the media now links instead of warning each cycle', async () => {
      const { media, request } = await createTrackedRequest({
        createdBook: true,
        createdAuthor: false,
        monitoring: true,
        providerManagedSearch: true,
        providerBookId: 'hc:book-55',
        requestStatus: MediaRequestStatus.APPROVED,
      });
      await getRepository(Media).update(media.id, { externalServiceId: 66 });
      const requests = mockServiceBooks({ 66: 1 });
      const lookup = mock.method(
        ReadarrAPI.prototype,
        'lookupBookByProviderIdentity',
        async () => undefined
      );
      const warn = mock.method(logger, 'warn');

      await bookRequestSearchManager.run();

      assert.deepEqual(
        requests.mock.calls.map((call) => call.arguments[1]),
        ['/book/55', '/book/66']
      );
      assert.equal(
        await getRepository(BookRequestSearch).countBy({
          requestId: request.id,
        }),
        0
      );
      assert.equal(lookup.mock.callCount(), 0);
      assert.equal(
        warn.mock.calls.filter(
          (call) =>
            String(call.arguments[0]) ===
            'Unable to reconcile book service request.'
        ).length,
        0
      );
    });

    it('drops the stale book and backs off recovery when nothing replaces it', async () => {
      const { request } = await createTrackedRequest({
        createdBook: true,
        createdAuthor: false,
        monitoring: true,
        providerManagedSearch: true,
        providerBookId: 'hc:book-55',
        requestStatus: MediaRequestStatus.APPROVED,
      });
      const requests = mockServiceBooks({});
      const lookup = mock.method(
        ReadarrAPI.prototype,
        'lookupBookByProviderIdentity',
        async () => undefined
      );
      const warn = mock.method(logger, 'warn');

      await bookRequestSearchManager.run();
      const operation = await getRepository(BookRequestSearch).findOneByOrFail({
        requestId: request.id,
      });
      assert.equal(operation.bookId, null);
      assert.equal(operation.state, 'monitoring');
      assert.equal(requests.mock.callCount(), 1);
      assert.equal(lookup.mock.callCount(), 1);

      // Within the backoff window nothing is retried.
      await bookRequestSearchManager.run();
      assert.equal(requests.mock.callCount(), 1);
      assert.equal(lookup.mock.callCount(), 1);

      const now = Date.now();
      let offset = 2 * 60_000;
      mock.method(Date, 'now', () => now + offset);
      await bookRequestSearchManager.run();
      assert.equal(lookup.mock.callCount(), 2);
      // The empty recovery doubles the wait.
      offset = 3 * 60_000;
      await bookRequestSearchManager.run();
      assert.equal(lookup.mock.callCount(), 2);
      assert.equal(requests.mock.callCount(), 1);
      assert.equal(
        warn.mock.calls.filter(
          (call) =>
            String(call.arguments[0]) ===
            'Unable to reconcile book service request.'
        ).length,
        0
      );
    });
  });

  describe('while provider metadata lookups fail', () => {
    beforeEach(() => {
      // These reconciliation fixtures already represent dispatched requests.
      mock.method(requestDispatchManager, 'enqueue', async () => undefined);
    });
    const mockLookupOutage = () =>
      mock.method(
        ReadarrAPI.prototype,
        'lookupBookByProviderIdentity',
        async () => {
          throw new Error(
            '[Readarr] Failed to lookup book: Request failed with status code 503'
          );
        }
      );

    it('finalizes a monitored request from the known Bookshelf book files', async () => {
      const { media, request } = await createTrackedRequest({
        createdBook: true,
        createdAuthor: false,
        monitoring: true,
        providerManagedSearch: true,
        providerBookId: '54810660',
        requestStatus: MediaRequestStatus.APPROVED,
      });
      mock.method(ReadarrAPI.prototype, 'getBookIfExists', async () => ({
        id: 55,
        title: 'Tracked Book',
        foreignBookId: '54810660',
        statistics: { bookFileCount: 1 },
      }));
      const lookup = mockLookupOutage();

      await bookRequestSearchManager.run();

      assert.equal(
        await getRepository(BookRequestSearch).countBy({
          requestId: request.id,
        }),
        0
      );
      const updatedMedia = await getRepository(Media).findOneByOrFail({
        id: media.id,
      });
      assert.equal(updatedMedia.status, MediaStatus.AVAILABLE);
      assert.deepEqual(updatedMedia.availableEbookServiceIds, [20]);
      assert.equal(lookup.mock.callCount(), 0);
    });

    it('stops tracking a completed request whose files are already available', async () => {
      const { media, request } = await createTrackedRequest({
        createdBook: false,
        createdAuthor: false,
        monitoring: true,
        providerManagedSearch: true,
        providerBookId: '25126752',
        requestStatus: MediaRequestStatus.COMPLETED,
      });
      await getRepository(Media).update(media.id, {
        status: MediaStatus.AVAILABLE,
        availableEbookServiceIds: [20],
      });
      mockCurrentBooks();
      const lookup = mockLookupOutage();

      await bookRequestSearchManager.run();

      assert.equal(
        await getRepository(BookRequestSearch).countBy({
          requestId: request.id,
        }),
        0
      );
      assert.equal(
        (await getRepository(MediaRequest).findOneByOrFail({ id: request.id }))
          .status,
        MediaRequestStatus.COMPLETED
      );
      assert.equal(lookup.mock.callCount(), 0);
    });

    it('backs off metadata lookups instead of retrying every cycle', async () => {
      const { request } = await createTrackedRequest({
        createdBook: true,
        createdAuthor: false,
        monitoring: true,
        providerManagedSearch: true,
        providerBookId: '86385440',
        requestStatus: MediaRequestStatus.APPROVED,
      });
      mockCurrentBooks();
      const lookup = mockLookupOutage();

      await bookRequestSearchManager.run();
      await bookRequestSearchManager.run();
      assert.equal(lookup.mock.callCount(), 1);

      const now = Date.now();
      mock.method(Date, 'now', () => now + 5 * 60_000);
      await bookRequestSearchManager.run();
      assert.equal(lookup.mock.callCount(), 2);

      // A successful lookup clears the backoff for later cycles.
      mock.method(Date, 'now', () => now + 60 * 60_000);
      const recovered = mock.method(
        ReadarrAPI.prototype,
        'lookupBookByProviderIdentity',
        async () => undefined
      );
      // Count only the calls after recovery (a re-mocked method can keep the
      // earlier spy's history).
      const before = recovered.mock.callCount();
      await bookRequestSearchManager.run();
      await bookRequestSearchManager.run();
      assert.equal(recovered.mock.callCount() - before, 2);
      assert.equal(
        (
          await getRepository(BookRequestSearch).findOneByOrFail({
            requestId: request.id,
          })
        ).state,
        'monitoring'
      );
    });
    it('does not finalize a reused manager ID for another work during an outage', async () => {
      const { media, request } = await createTrackedRequest({
        createdBook: true,
        createdAuthor: false,
        monitoring: true,
        providerManagedSearch: true,
        providerBookId: 'hc:unrelated-work',
        requestStatus: MediaRequestStatus.APPROVED,
      });
      mockCurrentBooks({ 55: 1 });
      mockLookupOutage();
      await bookRequestSearchManager.run();
      assert.equal(
        (await getRepository(Media).findOneByOrFail({ id: media.id })).status,
        MediaStatus.PROCESSING
      );
      assert.equal(
        await getRepository(BookRequestSearch).countBy({
          requestId: request.id,
        }),
        1
      );
    });
  });

  it('adds a local:N request with that Chaptarr edition monitored, without sending local:N as a provider edition', async () => {
    const { request } = await createTrackedRequest({
      createdBook: false,
      createdAuthor: false,
      pendingId: 912,
      providerBookId: 'hc:book-55',
    });
    await getRepository(MediaRequest).update(request.id, {
      preferredEditionId: 'local:17337',
    });
    mock.method(ReadarrAPI.prototype, 'getPendingAuthorImport', async () => ({
      id: 912,
      overallStatus: 'Succeeded',
      ebookStatus: 'Succeeded',
      audiobookStatus: 'NotRequested',
    }));
    const providerEditionIds: (string | undefined)[] = [];
    mock.method(
      ReadarrAPI.prototype,
      'lookupBookByProviderIdentity',
      async (_providerBookId: string, providerEditionId?: string) => {
        providerEditionIds.push(providerEditionId);
        return {
          id: 55,
          title: 'Tracked Book',
          titleSlug: 'tracked-book',
          foreignBookId: 'hc:book-55',
          editions: [],
        };
      }
    );
    mock.method(ReadarrAPI.prototype, 'getEditions', async () => [
      {
        id: 17336,
        foreignEditionId: '',
        title: 'First Local Edition',
        monitored: true,
      },
      {
        id: 17337,
        foreignEditionId: '',
        title: 'Second Local Edition',
        monitored: false,
      },
    ]);
    let added: Parameters<ReadarrAPI['addBook']>[0] | undefined;
    mock.method(
      ReadarrAPI.prototype,
      'addBook',
      async (options: Parameters<ReadarrAPI['addBook']>[0]) => {
        added = options;
        return {
          id: 55,
          title: 'Tracked Book',
          titleSlug: 'tracked-book',
          foreignBookId: 'hc:book-55',
          authorId: 78,
          createdBook: false,
          createdAuthor: false,
        };
      }
    );
    mock.method(ReadarrAPI.prototype, 'getBookIfExists', async () => ({
      id: 55,
      title: 'Tracked Book',
      foreignBookId: 'hc:book-55',
      statistics: { bookFileCount: 0 },
    }));
    mock.method(ReadarrAPI.prototype, 'startBookSearch', async () => ({
      id: 913,
      name: 'BookSearch',
      status: 'started',
    }));
    mock.method(ReadarrAPI.prototype, 'getCommand', async () => ({
      id: 913,
      name: 'BookSearch',
      status: 'started',
    }));

    await bookRequestSearchManager.run();

    assert.ok(providerEditionIds.length > 0);
    assert.ok(providerEditionIds.every((id) => id === undefined));
    assert.ok(added, 'the book is added');
    assert.equal(added?.useRequestedEdition, true);
    assert.deepEqual(
      added?.editions?.map((edition) => [
        (edition as { id?: number }).id,
        edition.monitored,
      ]),
      [
        [17336, false],
        [17337, true],
      ]
    );
  });
});
