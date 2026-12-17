import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { isAdministrator, useAuth } from '../auth';
import { ConfirmSheet } from '../components/ConfirmSheet';
import { ServiceNote } from '../components/extra';
import { useApi } from '../hooks';
import { useLumenLocale } from '../i18n';
import { webHref } from '../webHref';

const providers = {
  romm: 'RomM',
  gameyfin: 'Gameyfin',
  gaseous: 'Gaseous',
  retrom: 'Retrom',
  komga: 'Komga',
  kavita: 'Kavita',
  folder: 'Folder',
};
const categories = ['comic', 'magazine', 'retro', 'modern', 'game'] as const;
type Category = (typeof categories)[number];

interface Source {
  id: string;
  label: string;
  provider: keyof typeof providers;
  category: Category;
}
interface SourceSettings extends Source {
  address: string;
  username?: string;
  hasCredential?: boolean;
}
interface Shelf {
  items: { id: string; title: string; url?: string }[];
  hasMore: boolean;
}

function SourceShelf({ source }: { source: Source }) {
  const { t } = useLumenLocale();
  const [page, setPage] = useState(0);
  const [query, setQuery] = useState('');
  const [submitted, setSubmitted] = useState('');
  const parameters = new URLSearchParams({ page: String(page) });
  if (submitted) parameters.set('query', submitted);
  const shelf = useApi<Shelf>(
    `/library-sources/${source.id}/items?${parameters}`,
    { currentPathOnly: true }
  );
  return (
    <>
      <form
        className="toolbar"
        onSubmit={(event) => {
          event.preventDefault();
          setSubmitted(query.trim());
          setPage(0);
        }}
      >
        <input
          className="cfg-input"
          type="search"
          aria-label={t(
            'lumen.librarySources.search',
            'Search Connected Library'
          )}
          placeholder={t('i18n.search', 'Search')}
          maxLength={160}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <button type="submit" className="btn btn-tonal">
          {t('i18n.search', 'Search')}
        </button>
      </form>
      {shelf.error ? (
        <ServiceNote
          error={shelf.error}
          what={source.label}
          retry={shelf.reload}
        />
      ) : !shelf.data ? (
        <div className="detail-loading" aria-busy="true" />
      ) : (
        <>
          {shelf.data.items.length ? (
            <ul className="setlist">
              {shelf.data.items.map((item) => (
                <li className="set" key={item.id}>
                  {webHref(item.url) ? (
                    <a
                      className="go"
                      href={webHref(item.url)}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {item.title}
                    </a>
                  ) : (
                    <b>{item.title}</b>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="note">
              {t('lumen.librarySources.empty', 'No titles match this search.')}
            </p>
          )}
          <div className="dacts pc">
            {!!page && (
              <button
                className="btn btn-tonal"
                onClick={() => setPage(page - 1)}
              >
                {t('i18n.previous', 'Previous')}
              </button>
            )}
            {shelf.data.hasMore && (
              <button
                className="btn btn-tonal"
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

function useCategoryLabels() {
  const { t } = useLumenLocale();
  return {
    comic: t('components.Layout.Sidebar.browsecomics', 'Comics'),
    magazine: t('components.Layout.Sidebar.browsemagazines', 'Magazines'),
    retro: t('lumen.librarySources.retro', 'Retro Emulation'),
    modern: t('lumen.librarySources.modern', 'Modern Emulation'),
    game: t('components.Layout.Sidebar.browsegames', 'Games'),
  };
}

export default function LibrarySources() {
  const { user } = useAuth();
  const { t } = useLumenLocale();
  const labels = useCategoryLabels();
  const sources = useApi<Source[]>('/library-sources');
  const [selected, setSelected] = useState('');
  const [parameters] = useSearchParams();
  const category = parameters.get('category');
  const visible = sources.data?.filter(
    (source) => !category || source.category === category
  );
  const current = visible?.find(({ id }) => id === selected) ?? visible?.[0];

  return (
    <section className="ph">
      <header className="ph-row">
        <h1>{t('lumen.librarySources.title', 'Connected Libraries')}</h1>
        {isAdministrator(user?.permissions) && (
          <Link className="btn btn-tonal" to="/admin/library-sources">
            {t('lumen.librarySources.manage', 'Manage Sources')}
          </Link>
        )}
      </header>
      {sources.error ? (
        <ServiceNote
          error={sources.error}
          what="Connected Libraries"
          retry={sources.reload}
        />
      ) : current ? (
        <>
          <label className="set cfg-row">
            {t('lumen.librarySources.source', 'Library Source')}
            <select
              className="cfg-input"
              value={current.id}
              onChange={(event) => setSelected(event.target.value)}
            >
              {categories.map((category) => {
                const group =
                  visible?.filter((source) => source.category === category) ??
                  [];
                return group.length ? (
                  <optgroup label={labels[category]} key={category}>
                    {group.map((source) => (
                      <option value={source.id} key={source.id}>
                        {source.label}
                      </option>
                    ))}
                  </optgroup>
                ) : null;
              })}
            </select>
          </label>
          <SourceShelf key={current.id} source={current} />
        </>
      ) : sources.data ? (
        <p className="note">
          {t(
            'lumen.librarySources.noSources',
            'No connected libraries are available.'
          )}
        </p>
      ) : (
        <div className="detail-loading" aria-busy="true" />
      )}
    </section>
  );
}

const empty: SourceSettings = {
  id: '',
  label: '',
  provider: 'romm',
  category: 'game',
  address: '',
};

export function ManageLibrarySources() {
  const { t } = useLumenLocale();
  const labels = useCategoryLabels();
  const sources = useApi<SourceSettings[]>('/library-sources/settings');
  const [draft, setDraft] = useState<SourceSettings>(empty);
  const [credential, setCredential] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [remove, setRemove] = useState<SourceSettings>();
  const edit = (source: SourceSettings) => {
    setDraft(source);
    setCredential('');
  };
  const change = async (event?: FormEvent<HTMLFormElement>) => {
    event?.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      if (event) {
        await api('/library-sources/settings', {
          method: 'PUT',
          body: JSON.stringify({
            ...draft,
            id: draft.id || undefined,
            apiKey: credential || undefined,
          }),
        });
      } else if (remove) {
        await api(
          `/library-sources/settings/${remove.id}`,
          { method: 'DELETE' },
          'empty'
        );
        setRemove(undefined);
      }
      edit(empty);
      sources.reload();
    } catch {
      setError(
        t(
          'lumen.librarySources.saveError',
          'Could not save the library source. Check its settings.'
        )
      );
    } finally {
      setBusy(false);
    }
  };
  const reader = draft.provider === 'komga' || draft.provider === 'kavita';
  const supported =
    draft.provider === 'folder'
      ? categories
      : reader
        ? categories.slice(0, 2)
        : categories.slice(2);
  return (
    <section className="ph">
      <header className="ph-row">
        <h1>{t('lumen.librarySources.manage', 'Manage Sources')}</h1>
        <Link className="btn btn-tonal" to="/library-sources">
          {t('lumen.librarySources.title', 'Connected Libraries')}
        </Link>
      </header>
      {sources.error && (
        <ServiceNote
          error={sources.error}
          what="Connected Libraries"
          retry={sources.reload}
        />
      )}
      {error && (
        <p className="note" role="alert">
          {error}
        </p>
      )}
      <ul className="setlist">
        {sources.data?.map((source) => (
          <li className="set" key={source.id}>
            <div>
              <b>{source.label}</b>
              <small>
                {providers[source.provider]} · {labels[source.category]}
              </small>
            </div>
            <button className="btn btn-tonal" onClick={() => edit(source)}>
              {t('i18n.edit', 'Edit')}
            </button>
            <button className="btn btn-tonal" onClick={() => setRemove(source)}>
              {t('i18n.remove', 'Remove')}
            </button>
          </li>
        ))}
      </ul>
      <form className="setlist" onSubmit={(event) => void change(event)}>
        <label className="set cfg-row">
          {t('lumen.librarySources.name', 'Library Name')}
          <input
            className="cfg-input"
            required
            maxLength={100}
            value={draft.label}
            onChange={(event) =>
              setDraft({ ...draft, label: event.target.value })
            }
          />
        </label>
        <label className="set cfg-row">
          {t('lumen.librarySources.provider', 'Provider')}
          <select
            className="cfg-input"
            value={draft.provider}
            onChange={(event) => {
              const provider = event.target.value as Source['provider'];
              setDraft({
                ...draft,
                provider,
                username: '',
                category:
                  provider === 'komga' || provider === 'kavita'
                    ? 'comic'
                    : 'game',
              });
              setCredential('');
            }}
          >
            {Object.entries(providers).map(([value, name]) => (
              <option key={value} value={value}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label className="set cfg-row">
          {t('lumen.librarySources.category', 'Category')}
          <select
            className="cfg-input"
            value={draft.category}
            onChange={(event) =>
              setDraft({ ...draft, category: event.target.value as Category })
            }
          >
            {supported.map((category) => (
              <option key={category} value={category}>
                {labels[category]}
              </option>
            ))}
          </select>
        </label>
        <label className="set cfg-row">
          {draft.provider === 'folder'
            ? t('lumen.librarySources.path', 'Folder Path')
            : t('lumen.librarySources.address', 'Server URL')}
          <input
            className="cfg-input"
            required
            maxLength={2048}
            value={draft.address}
            onChange={(event) =>
              setDraft({ ...draft, address: event.target.value })
            }
          />
        </label>
        {(draft.provider === 'gaseous' || draft.provider === 'komga') && (
          <label className="set cfg-row">
            {draft.provider === 'gaseous'
              ? t('i18n.username', 'Username')
              : t('lumen.librarySources.libraryId', 'Library ID')}
            <input
              className="cfg-input"
              value={draft.username ?? ''}
              onChange={(event) =>
                setDraft({ ...draft, username: event.target.value })
              }
            />
          </label>
        )}
        {draft.provider !== 'folder' && (
          <label className="set cfg-row">
            {draft.provider === 'gaseous'
              ? t('i18n.password', 'Password')
              : t('lumen.librarySources.apiKey', 'API Credential')}
            <input
              className="cfg-input"
              type="password"
              autoComplete="off"
              value={credential}
              placeholder={
                draft.hasCredential
                  ? t(
                      'lumen.librarySources.savedCredential',
                      'Stored Credential'
                    )
                  : undefined
              }
              onChange={(event) => setCredential(event.target.value)}
            />
          </label>
        )}
        <div className="dacts pc">
          <button className="btn btn-primary" type="submit" disabled={busy}>
            {t('i18n.save', 'Save')}
          </button>
          {draft.id && (
            <button
              className="btn btn-tonal"
              type="button"
              onClick={() => edit(empty)}
            >
              {t('i18n.cancel', 'Cancel')}
            </button>
          )}
        </div>
      </form>
      {remove && (
        <ConfirmSheet
          title={t('lumen.librarySources.remove', 'Remove Library Source')}
          body={remove.label}
          confirm={t('i18n.remove', 'Remove')}
          cancel={t('i18n.cancel', 'Cancel')}
          busy={busy}
          onClose={() => setRemove(undefined)}
          onConfirm={() => void change()}
        />
      )}
    </section>
  );
}
