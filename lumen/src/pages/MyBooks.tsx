import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiError, bookDetailPath } from '../api';
import { Cover } from '../components/cards';
import { ServiceNote } from '../components/extra';
import { useApi } from '../hooks';
import { useLumenLocale } from '../i18n';
import { Icon } from '../icons';
import { webHref } from '../webHref';

interface Library {
  id: string;
  name: string;
}
interface PersonalBook {
  id: string;
  sourceId?: string;
  title: string;
  author: string;
  audio: boolean;
  ebook: boolean;
  cover?: string;
  catalogId?: string;
  url?: string;
}
interface LibraryPage {
  items: PersonalBook[];
  hasMore: boolean;
  resolvedSources?: {
    format: 'ebook' | 'audiobook';
    sourceId: string;
    name: string;
  }[];
}
interface BookSource {
  id: string;
  name: string;
  formats: ('ebook' | 'audiobook')[];
  isDefault: boolean;
  connected: boolean;
}
interface BookSourcesResponse {
  sources: BookSource[];
  preferredSourceId: string;
  defaultSourceId?: string;
}

function BookShelf({
  source,
  preferredSource,
  library,
}: {
  source: string;
  preferredSource?: string;
  library?: string;
}) {
  const { t } = useLumenLocale();
  const [page, setPage] = useState(0);
  const [format, setFormat] = useState('all');
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  // The server refuses empty and unknown parameters.
  const params = new URLSearchParams({ page: String(page), format });
  if (search) params.set('query', search);
  if (library && source !== 'audiobookshelf') params.set('library', library);
  const shelf = useApi<LibraryPage>(
    source === 'audiobookshelf'
      ? `/my-books/libraries/${encodeURIComponent(library ?? '')}/items?${params}`
      : `/my-books/sources/${encodeURIComponent(source)}/items?${params}`,
    { currentPathOnly: true }
  );

  return (
    <>
      <form
        className="toolbar"
        onSubmit={(event) => {
          event.preventDefault();
          setPage(0);
          setSearch(query.trim());
        }}
      >
        <label className="search">
          <input
            type="search"
            aria-label={t('lumen.myBooks.search', 'Search My Books')}
            placeholder={t('lumen.myBooks.search', 'Search My Books')}
            value={query}
            maxLength={160}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <button className="btn btn-tonal btn-sm" type="submit">
          {t('i18n.search', 'Search')}
        </button>
        <label className="sel">
          <span className="lbl">{t('lumen.myBooks.format', 'Format')}</span>
          <select
            aria-label={t('lumen.myBooks.format', 'Format')}
            value={format}
            onChange={(event) => {
              setPage(0);
              setFormat(event.target.value);
            }}
          >
            <option value="all">
              {t('lumen.myBooks.allFormats', 'All Formats')}
            </option>
            <option value="audiobook">
              {t('lumen.search.audiobooks', 'Audiobooks')}
            </option>
            <option value="ebook">{t('lumen.search.books', 'Books')}</option>
          </select>
        </label>
      </form>
      {shelf.error ? (
        <ServiceNote error={shelf.error} what="My Books" retry={shelf.reload} />
      ) : !shelf.data ? (
        <div className="detail-loading" aria-busy="true" />
      ) : (
        <>
          {shelf.data.resolvedSources?.some(
            (resolved) => resolved.sourceId !== (preferredSource ?? source)
          ) && (
            <p className="note">
              {t(
                'lumen.myBooks.sourceFallback',
                'A different configured library is supplying a format your preferred source does not support.'
              )}
            </p>
          )}
          {!shelf.data.items.length && (
            <p className="note">
              {t(
                'lumen.myBooks.empty',
                'No books on this page match your filters.'
              )}
            </p>
          )}
          <div className="grid">
            {shelf.data.items.map((item) => (
              <article
                className={`poster ${item.audio ? 'sq' : 'book'}`}
                key={`${item.sourceId ?? source}:${item.id}`}
              >
                <div className="art">
                  <Cover
                    src={item.cover}
                    title={item.title}
                    sub={item.author}
                    icon={item.audio ? 'headphones' : 'book'}
                  />
                  {item.url && (
                    <a
                      className="hit"
                      href={webHref(item.url)}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={t(
                        'lumen.myBooks.openTitle',
                        'Open {title} in {source}',
                        {
                          title: item.title,
                          source:
                            item.sourceId === 'audiobookshelf'
                              ? 'Audiobookshelf'
                              : 'the library',
                        }
                      )}
                    />
                  )}
                </div>
                {item.url ? (
                  <a
                    className="t"
                    href={webHref(item.url)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {item.title || t('lumen.myBooks.untitled', 'Untitled Book')}
                  </a>
                ) : (
                  <div className="t">
                    {item.title || t('lumen.myBooks.untitled', 'Untitled Book')}
                  </div>
                )}
                {item.author && <div className="m">{item.author}</div>}
                {item.catalogId && (
                  <Link
                    className="go"
                    to={bookDetailPath(
                      item.catalogId,
                      item.audio ? 'audiobook' : 'ebook'
                    )}
                  >
                    {t('lumen.myBooks.catalogDetails', 'SeerrNG Details')}
                  </Link>
                )}
              </article>
            ))}
          </div>
          <div className="toolbar">
            {page > 0 && (
              <button
                className="btn btn-tonal"
                type="button"
                onClick={() => setPage(page - 1)}
              >
                {t('i18n.previous', 'Previous')}
              </button>
            )}
            {shelf.data.hasMore && (
              <button
                className="btn btn-tonal"
                type="button"
                onClick={() => setPage(page + 1)}
              >
                {t('i18n.next', 'Next')}
              </button>
            )}
          </div>
        </>
      )}
    </>
  );
}

export default function MyBooks() {
  const { t } = useLumenLocale();
  const sources = useApi<BookSourcesResponse>('/my-books/sources');
  const connection = useApi<{ configured: boolean; connected: boolean }>(
    '/my-books/connection'
  );
  const libraries = useApi<Library[]>(
    connection.data?.connected ? '/my-books/libraries' : null
  );
  const [selectedSource, setSelectedSource] = useState<string | null>(null);
  const [library, setLibrary] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (selectedSource === null && sources.data)
      setSelectedSource(sources.data.preferredSourceId);
  }, [selectedSource, sources.data]);
  const sourceId = selectedSource ?? sources.data?.preferredSourceId ?? 'auto';
  const activeSourceId =
    sourceId === 'auto' ? sources.data?.defaultSourceId : sourceId;
  const current =
    libraries.data?.find((item) => item.id === library) ?? libraries.data?.[0];
  const reconnect = libraries.apiError?.status === 401;
  const chooseSource = (sources.data?.sources.length ?? 0) > 1;
  const chooseLibrary =
    !!connection.data?.connected &&
    activeSourceId === 'audiobookshelf' &&
    !!current;

  const changeSource = async (next: string) => {
    const previous = sourceId;
    setSelectedSource(next);
    setError('');
    try {
      await api(
        '/my-books/source',
        { method: 'PUT', body: JSON.stringify({ sourceId: next }) },
        'empty'
      );
    } catch {
      setSelectedSource(previous);
      setError(
        t(
          'lumen.myBooks.sourceSaveError',
          'Could not save the preferred book library.'
        )
      );
    }
  };

  const changeConnection = async (event?: FormEvent<HTMLFormElement>) => {
    event?.preventDefault();
    if (busy) return;
    const form = event ? new FormData(event.currentTarget) : undefined;
    setBusy(true);
    setError('');
    try {
      await api(
        '/my-books/connection',
        form
          ? {
              method: 'POST',
              body: JSON.stringify({
                username: form.get('username'),
                password: form.get('password'),
              }),
            }
          : { method: 'DELETE' },
        'empty'
      );
      if (form) libraries.reload();
      setLibrary('');
      connection.refresh();
    } catch (error) {
      setError(
        error instanceof ApiError && error.status === 401
          ? t('lumen.myBooks.declined', 'Audiobookshelf declined this sign-in.')
          : t(
              'lumen.myBooks.connectionError',
              'Could not update the Audiobookshelf connection.'
            )
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <header className="ph">
        <div className="ph-row">
          <h1>{t('lumen.myBooks.title', 'My Books')}</h1>
          {connection.data?.connected && (
            <button
              type="button"
              className="chip"
              disabled={busy}
              onClick={() => void changeConnection()}
            >
              {t('lumen.myBooks.disconnect', 'Disconnect Audiobookshelf')}
            </button>
          )}
        </div>
      </header>
      {(chooseSource || chooseLibrary) && (
        <div className="toolbar">
          {chooseSource && (
            <label className="sel">
              <span className="lbl">
                {t('lumen.myBooks.source', 'Preferred Book Library')}
              </span>
              <select
                value={sourceId}
                onChange={(event) => void changeSource(event.target.value)}
              >
                <option value="auto">
                  {t('lumen.myBooks.sourceAutomatic', 'Automatic')}
                </option>
                {sources.data?.sources.map((source) => (
                  <option key={source.id} value={source.id}>
                    {source.name}
                    {source.isDefault
                      ? ` (${t('lumen.myBooks.serverDefault', 'server default')})`
                      : ''}
                  </option>
                ))}
              </select>
            </label>
          )}
          {chooseLibrary && (
            <label className="sel">
              <span className="lbl">
                {t('lumen.myBooks.library', 'Book Library')}
              </span>
              <select
                value={current.id}
                onChange={(event) => setLibrary(event.target.value)}
              >
                {libraries.data?.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}
      {error && (
        <p className="note" role="alert">
          {error}
        </p>
      )}
      {sources.error ? (
        <ServiceNote
          error={sources.error}
          what="My Books"
          retry={sources.reload}
        />
      ) : !sources.data ? (
        <div className="detail-loading" aria-busy="true" />
      ) : !sources.data.sources.length ? (
        <p className="note">
          {t(
            'lumen.myBooks.unconfiguredSources',
            'Ask an administrator to configure a book or audiobook library in Settings.'
          )}
        </p>
      ) : activeSourceId === 'audiobookshelf' &&
        (!connection.data?.connected || reconnect) ? (
        <form
          className="setlist signin-card"
          onSubmit={(event) => void changeConnection(event)}
        >
          <p className="note">
            {t(
              'lumen.myBooks.signInHelp',
              'Connect your own Audiobookshelf account to browse the books you can access.'
            )}
          </p>
          <label className="set cfg-row">
            <b>{t('i18n.username', 'Username')}</b>
            <input
              className="cfg-input"
              name="username"
              autoComplete="username"
              required
              maxLength={256}
            />
          </label>
          <label className="set cfg-row">
            <b>{t('i18n.password', 'Password')}</b>
            <input
              className="cfg-input"
              name="password"
              autoComplete="current-password"
              type="password"
              required
              maxLength={1024}
            />
          </label>
          <button className="btn btn-primary" type="submit" disabled={busy}>
            <Icon name="lock" />
            {t('lumen.myBooks.connect', 'Connect Audiobookshelf')}
          </button>
        </form>
      ) : activeSourceId === 'audiobookshelf' && libraries.error ? (
        <ServiceNote
          error={libraries.error}
          what="Audiobookshelf"
          retry={libraries.reload}
        />
      ) : activeSourceId === 'audiobookshelf' && libraries.data && !current ? (
        <p className="note">
          {t(
            'lumen.myBooks.noLibraries',
            'Your Audiobookshelf account has no accessible book libraries.'
          )}
        </p>
      ) : activeSourceId === 'audiobookshelf' && !libraries.data ? (
        <div className="detail-loading" aria-busy="true" />
      ) : (
        <BookShelf
          key={`${sourceId}:${current?.id ?? ''}`}
          source={sourceId}
          preferredSource={activeSourceId}
          library={current?.id}
        />
      )}
    </>
  );
}
