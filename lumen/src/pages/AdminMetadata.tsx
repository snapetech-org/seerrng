import { useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiError } from '../api';
import { forget } from '../apiCache';
import { FoldSections, Section } from '../components/cards';
import { ServiceNote } from '../components/extra';
import MetadataCredentials from '../components/MetadataCredentials';
import {
  HelpTip,
  RelatedSettingFooter,
  SettingRow,
} from '../components/SettingRow';
import { friendlyError } from '../errors';
import { useApi } from '../hooks';
import { useLumenLocale } from '../i18n';
import { sessionGeneration } from '../sessionState';

const path = '/settings/metadatas';
const providerNames = {
  tmdb: 'The Movie Database',
  tvdb: 'TheTVDB',
  musicbrainz: 'MusicBrainz',
  coverartarchive: 'Cover Art Archive',
};
type Provider = keyof typeof providerNames;
type Status = 'ok' | 'not tested' | 'failed';
type Statuses = Partial<Record<Provider, Status>>;
type Values = Record<string, string>;
type Field = { key: string; label: string; max?: number };
type Configuration = {
  id: string;
  title: string;
  sectionKey: string;
  endpoint: string;
  help: string;
  helpKey: string;
  fields: Field[];
  providers?: Provider[];
  read: (settings: Record<string, unknown>) => Values;
  payload: (draft: Values) => object | null;
};
const videoFields = [
  { key: 'tv', label: 'TV Metadata Provider' },
  { key: 'anime', label: 'Anime Metadata Provider' },
];
const musicFields = [
  {
    key: 'maxConcurrentRequests',
    label: 'Maximum Concurrent Requests',
    max: 5,
  },
  {
    key: 'maxRequestsPerSecond',
    label: 'Maximum Requests per Second',
    max: 50,
  },
];
const configurations: Configuration[] = [
  {
    id: 'metadata-video',
    title: 'TV and Anime',
    sectionKey: 'lumen.metadata.section.video',
    endpoint: path,
    help: 'Choose the metadata provider for TV and anime.',
    helpKey: 'lumen.metadata.help.video',
    fields: videoFields,
    providers: ['tmdb', 'tvdb'],
    read: (settings) => ({
      tv: String(settings.tv),
      anime: String(settings.anime),
    }),
    payload: (draft) => draft,
  },
  {
    id: 'metadata-music',
    title: 'Music Metadata',
    sectionKey: 'lumen.metadata.section.music',
    endpoint: `${path}/music`,
    help: 'Set Cover Art Archive request limits and test both music providers.',
    helpKey: 'lumen.metadata.help.music',
    fields: musicFields,
    providers: ['musicbrainz', 'coverartarchive'],
    read: (settings) =>
      Object.fromEntries(
        musicFields.map(({ key }) => [key, String(settings[key])])
      ),
    payload: (draft) => {
      const values = Object.fromEntries(
        musicFields.map(({ key }) => [key, Number(draft[key])])
      );
      return musicFields.every(
        ({ key, max }) =>
          Number.isSafeInteger(values[key]) &&
          values[key] >= 1 &&
          values[key] <= max!
      )
        ? values
        : null;
    },
  },
  {
    id: 'metadata-books',
    title: 'Book Language Restrictions',
    sectionKey: 'lumen.metadata.section.books',
    endpoint: `${path}/books`,
    help: 'Enter up to 50 comma-separated three-letter language codes, such as eng, fre, or ger. Leave blank to allow all languages. Restricted requests require a verified edition in an allowed language.',
    helpKey: 'lumen.metadata.help.books',
    fields: [
      { key: 'bookCatalogProvider', label: 'Primary Book Catalog' },
      { key: 'languages', label: 'Allowed Book Languages' },
    ],
    read: (settings) => ({
      bookCatalogProvider:
        settings.bookCatalogProvider === 'hardcover'
          ? 'hardcover'
          : 'openlibrary',
      languages: (settings.allowedLanguages as string[]).join(', '),
    }),
    payload: ({ languages, bookCatalogProvider }) => {
      const codes = languages.trim()
        ? languages.split(',').map((code) => code.trim().toLowerCase())
        : [];
      return codes.length <= 50 &&
        codes.every((code) => /^[a-z]{3}$/.test(code))
        ? { allowedLanguages: codes, bookCatalogProvider }
        : null;
    },
  },
];

function statusValues(result: unknown, providers: Provider[]): Statuses {
  if (!result || typeof result !== 'object') return {};
  const tests = result as Record<string, unknown>;
  const statuses: Statuses = {};
  for (const key of providers) {
    const value = tests[key];
    if (value === 'ok' || value === 'failed' || value === 'not tested')
      statuses[key] = value;
  }
  return statuses;
}

function MetadataForm({
  config,
  initial,
}: {
  config: Configuration;
  initial: Values;
}) {
  const { t } = useLumenLocale();
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const [notice, setNotice] = useState('');
  const [statuses, setStatuses] = useState<Statuses>({});
  const pending = useRef(false);
  const changed = config.fields.some(({ key }) => draft[key] !== saved[key]);
  const payload = config.payload(draft);
  const providers = config.providers ?? [];
  const video = config.endpoint === path;

  async function submit(test: boolean) {
    if (pending.current || (!test && (!changed || !payload))) return;
    const generation = sessionGeneration();
    pending.current = true;
    setBusy(true);
    setFailure('');
    setNotice('');
    if (test || video) setStatuses({});
    let writeAcknowledged = false;
    try {
      const body = test
        ? Object.fromEntries(
            providers.map((key) => [
              key,
              !video || draft.tv === key || draft.anime === key,
            ])
          )
        : payload;
      const response = await api<Record<string, unknown>>(
        test ? `${path}/test` : config.endpoint,
        {
          method: test ? 'POST' : 'PUT',
          body: JSON.stringify(body),
        }
      );
      writeAcknowledged = !test;
      if (generation !== sessionGeneration()) return;
      if (test || video) setStatuses(statusValues(response.tests, providers));
      if (!test) {
        const expected = config.read(body as Record<string, unknown>);
        const values = config.read(response);
        const readback = await api<Record<string, unknown>>(config.endpoint);
        if (generation !== sessionGeneration()) return;
        const persisted = config.read(readback);
        if (
          config.fields.some(
            ({ key }) =>
              expected[key] === 'undefined' ||
              values[key] !== expected[key] ||
              persisted[key] !== expected[key]
          )
        ) {
          setFailure(
            t(
              'lumen.metadata.confirmFailed',
              'Could not confirm the saved metadata settings.'
            )
          );
          return;
        }
        setSaved(persisted);
        setDraft(persisted);
        setNotice(t('lumen.metadata.saved', 'Settings saved.'));
      }
    } catch (error) {
      if (generation !== sessionGeneration()) return;
      if (error instanceof ApiError && (test || video))
        setStatuses(statusValues(error.testResults, providers));
      setFailure(
        writeAcknowledged
          ? t(
              'lumen.metadata.confirmFailed',
              'Could not confirm the saved metadata settings.'
            )
          : friendlyError(
              error,
              test
                ? t(
                    'lumen.metadata.testFailed',
                    'Could not test metadata providers.'
                  )
                : t(
                    'lumen.metadata.saveFailed',
                    'Could not save metadata settings.'
                  )
            )
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void submit(false);
      }}
    >
      <div className="setlist">
        {config.fields.map(({ key, label, max }) => {
          const id = `metadata-${key}`;
          const value = draft[key];
          const fieldHelpProps =
            key === 'languages' || key === 'bookCatalogProvider'
              ? { registryId: 'admin-metadata-books' }
              : {
                  helpId:
                    key === 'tv'
                      ? 'metadata-tv-provider'
                      : key === 'anime'
                        ? 'metadata-anime-provider'
                        : key === 'maxConcurrentRequests'
                          ? 'metadata-caa-concurrent'
                          : 'metadata-caa-rps',
                };
          function change(newValue: string) {
            setDraft((previous) => ({ ...previous, [key]: newValue }));
            setFailure('');
            setNotice('');
            if (video) setStatuses({});
          }
          return (
            <SettingRow
              field
              key={key}
              htmlFor={id}
              label={t(`lumen.metadata.field.${key}`, label)}
              {...fieldHelpProps}
            >
              {video || key === 'bookCatalogProvider' ? (
                <select
                  id={id}
                  className="cfg-select"
                  value={value}
                  disabled={busy}
                  onChange={(event) => change(event.target.value)}
                >
                  {video ? (
                    <>
                      <option value="tmdb">{providerNames.tmdb}</option>
                      <option value="tvdb">{providerNames.tvdb}</option>
                    </>
                  ) : (
                    <>
                      <option value="openlibrary">Open Library</option>
                      <option value="hardcover">Hardcover</option>
                    </>
                  )}
                </select>
              ) : (
                <input
                  id={id}
                  className="cfg-input"
                  type={max ? 'number' : 'text'}
                  min={max ? 1 : undefined}
                  max={max}
                  value={value}
                  disabled={busy}
                  onChange={(event) => change(event.target.value)}
                />
              )}
            </SettingRow>
          );
        })}
        {providers.map((provider) => (
          <div className="set" key={provider}>
            <b>{providerNames[provider]}</b>
            <span aria-live="polite">
              {statuses[provider] === 'ok'
                ? t('lumen.metadata.connected', 'Connected')
                : statuses[provider] === 'failed'
                  ? t('lumen.metadata.failed', 'Failed')
                  : t('lumen.metadata.notTested', 'Not Tested')}
            </span>
          </div>
        ))}
      </div>
      {changed && !payload && (
        <p className="note" role="alert">
          {t(
            'lumen.metadata.invalidValues',
            'Enter values within the supported ranges or language format.'
          )}
        </p>
      )}
      {failure && (
        <p className="note" role="alert">
          {failure}
        </p>
      )}
      {notice && (
        <p className="note" role="status">
          {notice}
        </p>
      )}
      <div className="toolbar">
        <button
          className="btn btn-primary btn-sm"
          disabled={busy || !changed || !payload}
        >
          {t('lumen.metadata.save', 'Save')}{' '}
          {t(
            `lumen.metadata.section.${config.endpoint === path ? 'video' : config.endpoint.endsWith('/music') ? 'music' : 'books'}`,
            config.title
          )}
        </button>
        {providers.length > 0 && (
          <button
            type="button"
            className="btn btn-quiet btn-sm"
            data-label-wrap
            disabled={busy}
            onClick={() => void submit(true)}
          >
            {t('lumen.metadata.test', 'Test')}{' '}
            {t(
              `lumen.metadata.section.${config.endpoint === path ? 'video' : 'music'}`,
              config.title
            )}{' '}
            {t('lumen.metadata.providers', 'Providers')}
          </button>
        )}
      </div>
    </form>
  );
}

function MetadataSection({ config }: { config: Configuration }) {
  const { t } = useLumenLocale();
  const { data, error, reload } = useApi<Record<string, unknown>>(
    config.endpoint
  );
  return (
    <Section id={config.id} title={t(config.sectionKey, config.title)}>
      <p className="note">{t(config.helpKey, config.help)}</p>
      <ServiceNote
        error={error}
        what={t(config.sectionKey, config.title)}
        title={t(
          'lumen.metadata.loadFailedTitle',
          'Could not load metadata settings.'
        )}
        retryLabel={t('lumen.account.retry', 'Retry')}
        retry={reload}
      />
      {data ? (
        <MetadataForm config={config} initial={config.read(data)} />
      ) : (
        !error && (
          <p className="note" role="status">
            {t('lumen.metadata.loadingSettings', 'Loading settings…')}
          </p>
        )
      )}
    </Section>
  );
}

function HardcoverTokenForm({ initialSaved }: { initialSaved: boolean }) {
  const { t } = useLumenLocale();
  const [saved, setSaved] = useState(initialSaved);
  const [value, setValue] = useState('');
  const [remove, setRemove] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const pending = useRef(false);
  const hasChange = remove || value.trim().length > 0;
  const label = t('lumen.metadata.field.hardcoverToken', 'Hardcover API Token');

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || !hasChange) return;
    pending.current = true;
    setBusy(true);
    setNotice('');
    setError('');
    const nextToken = remove ? '' : value.trim();
    try {
      const generation = sessionGeneration();
      const result = await api<{ hardcoverToken?: string }>(`${path}/books`, {
        method: 'PUT',
        body: JSON.stringify({ hardcoverToken: nextToken }),
      });
      const readback = await api<{ hardcoverToken?: string }>(`${path}/books`);
      if (generation !== sessionGeneration()) return;
      if (
        Boolean(result.hardcoverToken) !== Boolean(nextToken) ||
        Boolean(readback.hardcoverToken) !== Boolean(nextToken)
      ) {
        throw new Error(
          t(
            'lumen.metadata.confirmFailed',
            'Could not confirm the saved metadata settings.'
          )
        );
      }
      setSaved(Boolean(readback.hardcoverToken));
      setValue('');
      setRemove(false);
      forget(`${path}/books`);
      forget(path);
      setNotice(
        t('lumen.metadata.hardcoverTokenSaved', 'Hardcover API token saved.')
      );
    } catch (err) {
      setError(
        friendlyError(
          err,
          t(
            'lumen.metadata.hardcoverTokenSaveFailed',
            'Could not save Hardcover API token.'
          )
        )
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(event) => void save(event)}>
      <div className="setlist">
        <SettingRow
          id="metadata-hardcover-token"
          registryId="admin-metadata-hardcover-token"
          label={label}
          help={t(
            'lumen.metadata.help.hardcoverToken',
            'Optional server-wide Hardcover API token for the Books and Audiobooks Trending rows. Leave blank to use filtered Open Library results.'
          )}
          field
        >
          {(controlId) => (
            <input
              id={controlId}
              className="cfg-input"
              type="password"
              autoComplete="new-password"
              placeholder={
                saved
                  ? t('lumen.metadata.savedCredential', 'Saved credential')
                  : undefined
              }
              value={value}
              disabled={busy || remove}
              maxLength={512}
              onChange={(event) => {
                setValue(event.target.value);
                setNotice('');
                setError('');
              }}
            />
          )}
        </SettingRow>
        {saved && (
          <label className="set cfg-row">
            <b>
              {t(
                'lumen.metadata.removeSavedHardcoverToken',
                'Remove saved Hardcover API Token'
              )}
            </b>
            <input
              type="checkbox"
              checked={remove}
              disabled={busy}
              onChange={(event) => {
                setRemove(event.target.checked);
                setNotice('');
                setError('');
              }}
            />
          </label>
        )}
      </div>
      <div className="toolbar">
        <button className="btn btn-tonal btn-sm" disabled={busy || !hasChange}>
          {t('lumen.metadata.saveHardcoverToken', 'Save Hardcover Token')}
        </button>
      </div>
      {notice && (
        <p className="note" role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className="note" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

function HardcoverTrendingSection() {
  const { t } = useLumenLocale();
  const { data, error, reload } = useApi<{
    allowedLanguages?: string[];
    hardcoverToken?: string;
  }>(`${path}/books`);
  return (
    <Section
      title={t('lumen.metadata.hardcoverTrending', 'Hardcover Trending')}
    >
      <ServiceNote
        error={error}
        what={t('lumen.metadata.hardcoverTrending', 'Hardcover Trending')}
        title={t(
          'lumen.metadata.loadFailedTitle',
          'Could not load metadata settings.'
        )}
        retryLabel={t('lumen.account.retry', 'Retry')}
        retry={reload}
      />
      {data ? (
        <HardcoverTokenForm initialSaved={Boolean(data.hardcoverToken)} />
      ) : (
        !error && (
          <p className="note" role="status">
            {t('lumen.metadata.loadingSettings', 'Loading settings…')}
          </p>
        )
      )}
    </Section>
  );
}

export default function AdminMetadata() {
  const { t } = useLumenLocale();
  return (
    <>
      <header className="ph">
        <h1>{t('lumen.metadata.title', 'Metadata Providers')}</h1>
        <div className="toolbar">
          <Link className="btn btn-quiet btn-sm" to="/admin">
            {t('lumen.admin.back', 'Administration')}
          </Link>
        </div>
      </header>
      <FoldSections>
        {configurations.map((config) => (
          <MetadataSection config={config} key={config.endpoint} />
        ))}
        <HardcoverTrendingSection />
        <MetadataCredentials />
        <Section
          id="bookshelf-catalog"
          title={t('lumen.metadata.bookshelfCatalog', 'Bookshelf Catalog')}
          action={
            <HelpTip
              label={t(
                'components.Settings.hardcoverTokenReminderTitle',
                'Use your own Hardcover API token'
              )}
              text={t(
                'components.Settings.hardcoverTokenReminder',
                'SeerrNG does not bundle a Hardcover token. Self-hosted Bookshelf services use their configured token; shared hosted services manage their own access. Configure a personal token in the connected service or its supported environment setting.'
              )}
            />
          }
        >
          <p className="note">
            {t(
              'lumen.metadata.bookshelfCatalogHelp',
              'Hardcover access is configured on the connected BookshelfNG or rreading-glasses server. Shared hosted endpoints manage their own upstream credentials.'
            )}
          </p>
          <div className="toolbar">
            <a
              className="btn btn-quiet btn-sm"
              href="https://hardcover.app/account/api"
              target="_blank"
              rel="noopener noreferrer"
            >
              {t(
                'components.Settings.hardcoverTokenLink',
                'Create a Hardcover API token'
              )}
            </a>
          </div>
          <RelatedSettingFooter
            links={[
              {
                label: t(
                  'components.Settings.bookshelfServicesLink',
                  'Manage connected Bookshelf services'
                ),
                to: '/admin/readarr#services-readarr',
              },
            ]}
          />
        </Section>
      </FoldSections>
    </>
  );
}
