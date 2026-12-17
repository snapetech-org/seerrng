import { Fragment, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  api,
  bookMediaForFormat,
  englishAudioEdition,
  failedBookRequest,
  hardcoverWorkId,
  MediaStatus,
  narratorAudioEdition,
  retryRequest,
  type BookResult,
} from '../api';
import { isAdministrator, useAuth } from '../auth';
import { friendlyError } from '../errors';
import { dropBookStates, useApi, usePublicSettings } from '../hooks';
import { useLumenLocale } from '../i18n';
import { foldName } from '../searchLead';
import { useExperience, usePrefs } from '../settings';
import { canRequestAs } from './detail';
import { ServiceNote } from './extra';
import { useDialog } from './useDialog';

const limit = 100;
type Format = 'ebook' | 'audiobook';
type Source = { id: string; books: BookResult[]; nextOffset?: number };
interface Outcome {
  mediaId: string;
  title?: string;
  reason: string;
}
type OutcomeCode =
  | 'created'
  | 'in_library'
  | 'already_requested'
  | 'failed_request'
  | 'blocklisted'
  | 'edition_unavailable'
  | 'quota'
  | 'not_allowed'
  | 'unavailable';
interface ItemResult {
  mediaId: string;
  title?: string;
  outcome: 'created' | 'skipped' | 'failed';
  code: OutcomeCode;
  reason?: string;
  requestId?: number;
}
interface Result {
  created: unknown[];
  skipped: Outcome[];
  failed: Outcome[];
  results?: ItemResult[];
}
interface NarratorPlans {
  supported: boolean;
  plans: { narrator: string; covered: number[]; totalBooks: number }[];
  // the series as the audiobook library knows it (it can hold translations this sheet leaves out)
  matrix?: { books?: { bookId: number; title: string }[] };
}
// where a book stands for this format before anything is sent
type BookState = 'open' | 'library' | 'requested' | 'failed' | 'blocked';

interface Destination {
  serverId?: number;
  profileId?: number;
  metadataProfileId?: number;
  rootFolder?: string;
  tags?: number[];
  userId?: number;
}
interface BookService {
  id: number;
  name: string;
  backend?: 'readarr' | 'bindery' | 'bookorbit' | 'lazylibrarian';
  serviceType?: Format | 'both';
  activeTags?: number[];
}
interface BookServiceDetails {
  server: BookService;
  profiles: { id: number; name: string }[];
  metadataProfiles?: { id: number; name: string }[];
  rootFolders: { path?: string }[];
  tags: { id: number; label: string }[];
}

function mayChooseDestination(permissions: unknown) {
  return (
    isAdministrator(permissions) ||
    (typeof permissions === 'number' &&
      Number.isSafeInteger(permissions) &&
      permissions >= 0 &&
      (BigInt(permissions) & (16n | 8192n)) !== 0n)
  );
}

function RequestSheet({
  source,
  formats,
  seriesTitle,
  close,
  onComplete,
}: {
  source: Source;
  formats: Format[];
  seriesTitle?: string;
  close: () => void;
  onComplete: () => void;
}) {
  const { t } = useLumenLocale();
  const { user } = useAuth();
  const { prefs } = usePrefs();
  const dialog = useRef<HTMLDivElement>(null);
  const pending = useRef(false);
  const [books, setBooks] = useState(source.books);
  const [offset, setOffset] = useState(source.nextOffset);
  const [format, setFormat] = useState(formats[0]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [result, setResult] = useState<Result>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [destination, setDestination] = useState<Destination>({});
  // audiobooks: any English narrator per book, or one narrator for the whole series
  const [narration, setNarration] = useState<'any' | 'same'>('any');
  const [narrator, setNarrator] = useState('');
  const [retried, setRetried] = useState<Map<number, 'busy' | 'done' | string>>(
    new Map()
  );
  const allowed = mayChooseDestination(user?.permissions);
  const asAllowed = canRequestAs(user?.permissions);
  const servers = useApi<BookService[]>(
    advanced && allowed ? '/service/readarr' : null
  );
  const details = useApi<BookServiceDetails>(
    allowed && destination.serverId !== undefined
      ? `/service/readarr/${destination.serverId}`
      : null,
    { currentPathOnly: true }
  );
  const users = useApi<{ results: { id: number; displayName: string }[] }>(
    advanced && asAllowed ? '/user?take=100&skip=0&sort=displayname' : null
  );
  const available = (servers.data ?? []).filter(
    (server) =>
      (server.serviceType === 'both' && server.backend !== 'readarr') ||
      (server.serviceType === 'audiobook' ? 'audiobook' : 'ebook') === format
  );
  const chosen =
    details.data?.server.id === destination.serverId ? details.data : null;
  const destinationReady =
    !allowed || destination.serverId === undefined || !!chosen;
  const tags = destination.tags ?? chosen?.server.activeTags ?? [];
  useDialog(dialog, finish);

  const narratorChoice = format === 'audiobook' && prefs.narratorChoice;
  const plans = useApi<NarratorPlans>(
    narratorChoice && seriesTitle
      ? `/editions/series-narrators?${new URLSearchParams({ title: seriesTitle })}`
      : null
  );
  const narrators = plans.data?.supported ? plans.data.plans : [];
  // "of 6 books" while the sheet lists 4: count only the library's books this sheet shows
  const sheetTitles = new Set(books.map((book) => foldName(book.title)));
  const shownBookIds = new Set(
    (plans.data?.matrix?.books ?? [])
      .filter((book) => sheetTitles.has(foldName(book.title)))
      .map((book) => book.bookId)
  );
  const coverage = (plan: (typeof narrators)[number]) =>
    shownBookIds.size
      ? {
          covered: plan.covered.filter((id) => shownBookIds.has(id)).length,
          total: shownBookIds.size,
        }
      : { covered: plan.covered.length, total: plan.totalBooks };
  const chosenNarrator =
    narration === 'same' ? narrator || narrators[0]?.narrator : '';

  const stateOf = (book: BookResult): BookState => {
    const media = bookMediaForFormat(book.mediaInfo, format);
    const status = media?.status;
    if (status === MediaStatus.BLOCKLISTED) return 'blocked';
    if (status === MediaStatus.AVAILABLE || status === MediaStatus.PARTIAL)
      return 'library';
    if (status === MediaStatus.PENDING || status === MediaStatus.PROCESSING)
      return 'requested';
    if (failedBookRequest(book.mediaInfo, format)) return 'failed';
    return 'open';
  };
  const eligible = (book: BookResult) => stateOf(book) === 'open';
  const stateLabel = (state: BookState) =>
    state === 'library'
      ? t('lumen.bulkBooks.inLibrary', 'In library')
      : state === 'requested'
        ? t('lumen.bulkBooks.requested', 'Requested')
        : state === 'failed'
          ? t('lumen.bulkBooks.failedEarlier', 'Didn’t go through')
          : state === 'blocked'
            ? t('lumen.bulkBooks.blocked', 'Not available to request')
            : '';
  const outcomeLabel = (item: ItemResult) => {
    switch (item.code) {
      case 'created':
        return t('lumen.bulkBooks.outcome.created', 'Requested');
      case 'in_library':
        return t('lumen.bulkBooks.outcome.inLibrary', 'Already in the library');
      case 'already_requested':
        return t(
          'lumen.bulkBooks.outcome.alreadyRequested',
          'Already requested'
        );
      case 'failed_request':
        return t(
          'lumen.bulkBooks.outcome.failedRequest',
          'Your earlier request didn’t go through'
        );
      case 'blocklisted':
        return t(
          'lumen.bulkBooks.outcome.blocklisted',
          'Not available to request'
        );
      case 'edition_unavailable':
        return format === 'audiobook'
          ? t(
              'lumen.bulkBooks.outcome.editionUnavailable',
              'That narration isn’t available. Try “Any English narrator”.'
            )
          : t(
              'lumen.bulkBooks.outcome.editionUnavailableEbook',
              'That edition isn’t available to request.'
            );
      case 'quota':
        return t('lumen.bulkBooks.outcome.quota', 'Over your request limit');
      case 'not_allowed':
        return t(
          'lumen.bulkBooks.outcome.notAllowed',
          'Your account can’t request this one'
        );
      default:
        return t(
          'lumen.bulkBooks.outcome.unavailable',
          'Couldn’t request this one. Try again later.'
        );
    }
  };

  async function retry(requestId: number) {
    if (retried.get(requestId) === 'busy') return;
    setRetried((previous) => new Map(previous).set(requestId, 'busy'));
    try {
      await retryRequest(requestId);
      setRetried((previous) => new Map(previous).set(requestId, 'done'));
      dropBookStates();
    } catch (failure) {
      setRetried((previous) =>
        new Map(previous).set(
          requestId,
          friendlyError(
            failure,
            t('lumen.bulkBooks.retryFailed', 'Couldn’t try this one again'),
            t
          )
        )
      );
    }
  }

  const retryButton = (requestId: number, title?: string) => {
    const state = retried.get(requestId);
    if (state === 'done')
      return (
        <small role="status">
          {t('lumen.bulkBooks.retrying', 'Trying again')}
        </small>
      );
    return (
      <>
        <button
          className="btn btn-tonal btn-sm"
          type="button"
          disabled={state === 'busy'}
          aria-label={
            title
              ? t('lumen.bulkBooks.retryTitle', 'Retry {title}', { title })
              : undefined
          }
          onClick={() => void retry(requestId)}
        >
          {t('lumen.bulkBooks.retry', 'Retry')}
        </button>
        {state && state !== 'busy' && <small role="alert">{state}</small>}
      </>
    );
  };

  // the edition each audiobook asks for: chosen narrator, else an English recording (the way a
  // card's one-tap request does), so ChaptarrNG never picks a foreign edition; ebooks name none
  async function editionFor(book: BookResult) {
    if (format !== 'audiobook') return undefined;
    const work = hardcoverWorkId(book.id);
    if (!work) return undefined;
    if (chosenNarrator) {
      const voiced = await narratorAudioEdition(work, chosenNarrator);
      if (voiced) return { editionId: voiced, editionPolicy: 'only' as const };
    }
    const english = await englishAudioEdition(work);
    return english
      ? { editionId: english, editionPolicy: 'either' as const }
      : undefined;
  }

  async function loadMore() {
    if (offset === undefined || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError(undefined);
    try {
      const page = await api<{
        works: BookResult[];
        pagination: { nextOffset: number; totalItems: number };
      }>(
        `/author/${encodeURIComponent(source.id)}/works?limit=50&offset=${offset}`
      );
      setBooks((previous) => {
        const ids = new Set(previous.map((book) => book.id));
        return [...previous, ...page.works.filter((book) => !ids.has(book.id))];
      });
      const next = page.pagination.nextOffset;
      setOffset(
        next > offset && next < page.pagination.totalItems ? next : undefined
      );
    } catch (failure) {
      setError(
        friendlyError(
          failure,
          t('lumen.bulkBooks.loadMoreFailure', 'Could not load more books.')
        )
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  async function submit() {
    if (!selected.size || pending.current || result || !destinationReady)
      return;
    const chosen = books.filter(
      (book) => selected.has(book.id) && eligible(book)
    );
    if (!chosen.length) return;
    pending.current = true;
    setBusy(true);
    setError(undefined);
    try {
      // a search result's edition id names the work, not a choice: it is never sent, so the
      // request can't fail on "the selected edition could not be verified"
      const items: {
        mediaId: string;
        title: string;
        authorId?: string;
        isbn13?: string;
        editionId?: string;
        editionPolicy?: 'only' | 'either';
      }[] = [];
      for (let index = 0; index < chosen.length; index += 4) {
        const batch = chosen.slice(index, index + 4);
        const editions = await Promise.all(batch.map(editionFor));
        batch.forEach((book, offset) =>
          items.push({
            mediaId: book.id,
            title: book.title,
            authorId: book.authorId,
            isbn13: book.isbn13,
            ...editions[offset],
          })
        );
      }
      setResult(
        await api<Result>('/request/bulk', {
          method: 'POST',
          body: JSON.stringify({
            mediaType: 'book',
            format,
            items,
            ...(allowed ? destination : {}),
            userId: asAllowed ? destination.userId : undefined,
          }),
        })
      );
      dropBookStates();
    } catch (failure) {
      setError(
        friendlyError(
          failure,
          t(
            'lumen.bulkBooks.submitFailure',
            'Could not submit the bulk request.'
          )
        )
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  function finish() {
    if (pending.current) return;
    if (result) onComplete();
    close();
  }

  function toggle(book: BookResult, checked: boolean) {
    setSelected((previous) => {
      const next = new Set(previous);
      if (!checked) next.delete(book.id);
      else if (next.size < limit) next.add(book.id);
      return next;
    });
  }

  return createPortal(
    <div className="sheet-wrap open">
      <div className="sheet-scrim" aria-hidden="true" onClick={finish} />
      <div
        className="sheet"
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-label={t('lumen.bulkBooks.title', 'Request Books')}
      >
        <div className="grab" />
        <div className="pk">
          <header>
            <h3>{t('lumen.bulkBooks.title', 'Request Books')}</h3>
          </header>
          {result ? (
            <>
              <p role="status">
                {t(
                  'lumen.bulkBooks.resultSummary',
                  '{created} requested, {skipped} skipped, {failed} failed.',
                  {
                    created: result.created.length,
                    skipped: result.skipped.length,
                    failed: result.failed.length,
                  }
                )}
              </p>
              {result.results ? (
                <ul className="slist" data-testid="bulk-book-results">
                  {result.results.map((item) => (
                    <li key={item.mediaId} data-outcome={item.code}>
                      <span>
                        {item.title || item.mediaId} · {outcomeLabel(item)}
                      </span>
                      {item.code === 'failed_request' &&
                        !!item.requestId &&
                        retryButton(item.requestId, item.title)}
                    </li>
                  ))}
                </ul>
              ) : (
                !!(result.skipped.length + result.failed.length) && (
                  <ul className="slist">
                    {[...result.skipped, ...result.failed].map((item) => (
                      <li key={item.mediaId}>
                        {item.title || item.mediaId} · {item.reason}
                      </li>
                    ))}
                  </ul>
                )
              )}
            </>
          ) : (
            <>
              <label className="sel">
                <span className="lbl">
                  {t('lumen.bulkBooks.format', 'Format')}
                </span>
                <select
                  disabled={busy}
                  value={format}
                  onChange={(event) => {
                    setFormat(event.target.value as Format);
                    setDestination((current) => ({ userId: current.userId }));
                    setSelected(new Set());
                    setError(undefined);
                  }}
                >
                  {formats.includes('ebook') && (
                    <option value="ebook">
                      {t('lumen.bulkBooks.ebook', 'Ebook')}
                    </option>
                  )}
                  {formats.includes('audiobook') && (
                    <option value="audiobook">
                      {t('lumen.bulkBooks.audiobook', 'Audiobook')}
                    </option>
                  )}
                </select>
              </label>
              {/* one option ("Any English narrator") is no choice: the group shows with two */}
              {narratorChoice && !!narrators.length && (
                <>
                  <div
                    className="setlist"
                    role="radiogroup"
                    aria-label={t('lumen.bulkBooks.narrator', 'Narrator')}
                  >
                    <label className="set cfg-row">
                      <span>
                        {t(
                          'lumen.bulkBooks.anyNarrator',
                          'Any English narrator'
                        )}
                      </span>
                      <input
                        type="radio"
                        name="bulk-narration"
                        checked={narration === 'any'}
                        disabled={busy}
                        onChange={() => setNarration('any')}
                      />
                    </label>
                    <label className="set cfg-row">
                      <span>
                        {t(
                          'lumen.bulkBooks.sameNarrator',
                          'Same narrator for the whole series'
                        )}
                      </span>
                      <input
                        type="radio"
                        name="bulk-narration"
                        checked={narration === 'same'}
                        disabled={busy}
                        onChange={() => setNarration('same')}
                      />
                    </label>
                  </div>
                  {narration === 'same' && (
                    <label className="sel">
                      <span className="lbl">
                        {t('lumen.bulkBooks.narrator', 'Narrator')}
                      </span>
                      <select
                        value={chosenNarrator}
                        disabled={busy}
                        onChange={(event) => setNarrator(event.target.value)}
                      >
                        {narrators.map((plan) => (
                          <option key={plan.narrator} value={plan.narrator}>
                            {t(
                              'lumen.bulkBooks.narratorCoverage',
                              '{narrator} · {covered} of {total} books',
                              {
                                narrator: plan.narrator,
                                ...coverage(plan),
                              }
                            )}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {narration === 'same' && (
                    <p className="note">
                      {t(
                        'lumen.bulkBooks.sameNarratorHelp',
                        'Books this narrator didn’t record get another English narrator.'
                      )}
                    </p>
                  )}
                </>
              )}
              {allowed && (
                <details
                  className="adv"
                  onToggle={(event) => {
                    if (event.currentTarget.open) setAdvanced(true);
                  }}
                >
                  <summary>
                    {t(
                      'lumen.bulkBooks.advancedOptions',
                      'Advanced Request Options'
                    )}
                  </summary>
                  <div className="adv-grid">
                    {asAllowed && !!users.data?.results?.length && (
                      <label className="sel">
                        <span className="lbl">
                          {t('lumen.bulkBooks.requestAs', 'Request As')}
                        </span>
                        <select
                          value={destination.userId ?? ''}
                          disabled={busy}
                          onChange={(event) => {
                            const value = event.target.value;
                            setDestination((current) => ({
                              ...current,
                              userId: value ? Number(value) : undefined,
                            }));
                          }}
                        >
                          <option value="">
                            {t('lumen.bulkBooks.me', 'Me')}
                          </option>
                          {users.data.results
                            .filter((person) => person.id !== user?.id)
                            .map((person) => (
                              <option key={person.id} value={person.id}>
                                {person.displayName}
                              </option>
                            ))}
                        </select>
                      </label>
                    )}
                    <label className="sel">
                      <span className="lbl">
                        {t('lumen.bulkBooks.bookService', 'Book Service')}
                      </span>
                      <select
                        value={destination.serverId ?? ''}
                        disabled={busy}
                        onChange={(event) => {
                          const value = event.target.value;
                          setDestination((current) => ({
                            userId: current.userId,
                            serverId: value ? Number(value) : undefined,
                          }));
                        }}
                      >
                        <option value="">
                          {t('lumen.bulkBooks.useDefault', 'Use Default')}
                        </option>
                        {available.map((server) => (
                          <option key={server.id} value={server.id}>
                            {server.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    {(
                      [
                        [
                          'profileId',
                          t(
                            'lumen.bulkBooks.qualityProfile',
                            'Quality Profile'
                          ),
                          chosen?.profiles,
                        ],
                        [
                          'metadataProfileId',
                          t(
                            'lumen.bulkBooks.metadataProfile',
                            'Metadata Profile'
                          ),
                          chosen?.metadataProfiles,
                        ],
                      ] as const
                    ).map(
                      ([key, label, options]) =>
                        !!options?.length && (
                          <label className="sel" key={key}>
                            <span className="lbl">{label}</span>
                            <select
                              value={destination[key] ?? ''}
                              disabled={busy}
                              onChange={(event) => {
                                const value = event.target.value;
                                setDestination((current) => ({
                                  ...current,
                                  [key]: value ? Number(value) : undefined,
                                }));
                              }}
                            >
                              <option value="">
                                {t('lumen.bulkBooks.useDefault', 'Use Default')}
                              </option>
                              {options.map((option) => (
                                <option key={option.id} value={option.id}>
                                  {option.name}
                                </option>
                              ))}
                            </select>
                          </label>
                        )
                    )}
                    {!!chosen?.rootFolders.length && (
                      <label className="sel">
                        <span className="lbl">
                          {t('lumen.bulkBooks.rootFolder', 'Root Folder')}
                        </span>
                        <select
                          value={destination.rootFolder ?? ''}
                          disabled={busy}
                          onChange={(event) => {
                            const value = event.target.value;
                            setDestination((current) => ({
                              ...current,
                              rootFolder: value || undefined,
                            }));
                          }}
                        >
                          <option value="">
                            {t('lumen.bulkBooks.useDefault', 'Use Default')}
                          </option>
                          {chosen.rootFolders.map(
                            ({ path }) =>
                              path && (
                                <option key={path} value={path}>
                                  {path}
                                </option>
                              )
                          )}
                        </select>
                      </label>
                    )}
                  </div>
                  {!!chosen?.tags.length && (
                    <div
                      className="setlist"
                      role="group"
                      aria-label={t(
                        'lumen.bulkBooks.requestTags',
                        'Request Tags'
                      )}
                    >
                      {chosen.tags.map((tag) => (
                        <label className="set cfg-row" key={tag.id}>
                          <span>{tag.label}</span>
                          <input
                            type="checkbox"
                            checked={tags.includes(tag.id)}
                            disabled={busy}
                            onChange={(event) => {
                              const next = event.target.checked
                                ? [...tags, tag.id]
                                : tags.filter((id) => id !== tag.id);
                              setDestination((current) => ({
                                ...current,
                                tags: next,
                              }));
                            }}
                          />
                        </label>
                      ))}
                    </div>
                  )}
                  <ServiceNote
                    what={t('lumen.bulkBooks.bookServices', 'book services')}
                    error={servers.error}
                    retry={servers.reload}
                  />
                  <ServiceNote
                    what={t(
                      'lumen.bulkBooks.serviceOptions',
                      'book service options'
                    )}
                    error={details.error}
                    retry={details.reload}
                  />
                  {!destinationReady && !details.error && (
                    <p className="note" role="status">
                      {t(
                        'lumen.bulkBooks.loadingServiceOptions',
                        'Loading book service options…'
                      )}
                    </p>
                  )}
                </details>
              )}
              <div className="setlist">
                {books.map((book) => {
                  const state = stateOf(book);
                  const requestable = state === 'open';
                  const checked = selected.has(book.id);
                  const failed =
                    state === 'failed'
                      ? failedBookRequest(book.mediaInfo, format)
                      : undefined;
                  return (
                    <Fragment key={book.id}>
                      <label className="set cfg-row" data-state={state}>
                        <span>
                          {book.title}
                          {!requestable && <small>{stateLabel(state)}</small>}
                        </span>
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={
                            busy ||
                            !requestable ||
                            (!checked && selected.size >= limit)
                          }
                          onChange={(event) =>
                            toggle(book, event.target.checked)
                          }
                        />
                      </label>
                      {failed && (
                        // outside the label: the button must not become the checkbox's label target
                        <div className="set cfg-row" data-retry-for={book.id}>
                          {retryButton(failed.id, book.title)}
                        </div>
                      )}
                    </Fragment>
                  );
                })}
              </div>
              {offset !== undefined && (
                <div className="toolbar">
                  <button
                    className="btn btn-tonal btn-sm"
                    type="button"
                    disabled={busy}
                    onClick={() => void loadMore()}
                  >
                    {t('lumen.bulkBooks.loadMore', 'Load More Books')}
                  </button>
                </div>
              )}
              <p className="note" role="status">
                {t(
                  'lumen.bulkBooks.selectedOfTotal',
                  '{selected} of {total} selected',
                  {
                    selected: selected.size,
                    total: books.filter((book) => stateOf(book) === 'open')
                      .length,
                  }
                )}
              </p>
              {selected.size >= limit && (
                <p className="note" role="status">
                  {t(
                    'lumen.bulkBooks.limitReached',
                    'Maximum of {limit} selected at a time.',
                    { limit }
                  )}
                </p>
              )}
              {error && (
                <p className="note" role="alert">
                  {error}
                </p>
              )}
            </>
          )}
          <div className="pk-foot">
            {!result && (
              <button
                className="btn btn-primary"
                type="button"
                disabled={busy || !selected.size || !destinationReady}
                onClick={() => void submit()}
              >
                {t('lumen.bulkBooks.submit', 'Request Selected Books')}
              </button>
            )}
            <button
              className="btn btn-quiet"
              type="button"
              disabled={busy}
              onClick={finish}
            >
              {t('lumen.bulkBooks.close', 'Close')}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}

export default function BulkBookRequest({
  source,
  onComplete,
  fixedFormat,
  buttonLabel,
  seriesTitle,
}: {
  source: Source;
  onComplete: () => void;
  fixedFormat?: Format;
  buttonLabel?: string;
  // a series page: audiobooks can then be collected with one narrator
  seriesTitle?: string;
}) {
  const { t } = useLumenLocale();
  const { user } = useAuth();
  const experience = useExperience();
  const settings = usePublicSettings();
  const [open, setOpen] = useState(false);
  const permissions = user?.permissions;
  const canRequest =
    experience.features.requestTypes.book !== false &&
    (isAdministrator(permissions) ||
      (typeof permissions === 'number' &&
        Number.isSafeInteger(permissions) &&
        permissions >= 0 &&
        (BigInt(permissions) & (32n | (1n << 35n))) !== 0n));
  const formats: Format[] = [];
  if (
    fixedFormat !== 'audiobook' &&
    settings?.ebookServiceEnabled &&
    settings.enabledMediaCategories?.ebook !== false &&
    settings.enabledMediaCategories?.book !== false
  )
    formats.push('ebook');
  if (
    fixedFormat !== 'ebook' &&
    settings?.audiobookServiceEnabled &&
    settings.enabledMediaCategories?.audiobook !== false
  )
    formats.push('audiobook');
  if (
    !canRequest ||
    !formats.length ||
    (!source.books.length && source.nextOffset === undefined)
  )
    return null;
  return (
    <>
      <button
        className="btn btn-tonal btn-sm"
        type="button"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        {buttonLabel || t('lumen.bulkBooks.title', 'Request Books')}
      </button>
      {open && (
        <RequestSheet
          source={source}
          formats={formats}
          seriesTitle={seriesTitle}
          close={() => setOpen(false)}
          onComplete={onComplete}
        />
      )}
    </>
  );
}
