import { useRef, useState, type FormEvent } from 'react';
import { api } from '../api';
import { forget } from '../apiCache';
import { friendlyError } from '../errors';
import { useApi } from '../hooks';
import { useLumenLocale } from '../i18n';
import { Section } from './cards';
import { ServiceNote } from './extra';
import { SettingRow } from './SettingRow';
import { KeywordResults } from './SubjectTagFilter';

const endpoint = '/settings/main';
const defaults = {
  blocklistedTags: '',
  blocklistedGenresMovie: '',
  blocklistedGenresTv: '',
  blocklistedTagsLimit: 50,
};
type Settings = typeof defaults;
const keys = Object.keys(defaults) as (keyof Settings)[];

function GenreField({
  kind,
  value,
  disabled,
  onChange,
}: {
  kind: 'movie' | 'tv';
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const { t } = useLumenLocale();
  const genres = useApi<{ id: number; name: string }[]>(`/genres/${kind}`);
  const selected = value ? value.split(',') : [];
  const catalog = Array.isArray(genres.data) ? genres.data : [];
  const title =
    kind === 'movie'
      ? t('lumen.automaticBlocklist.movieGenres', 'Blocklisted Movie Genres')
      : t('lumen.automaticBlocklist.tvGenres', 'Blocklisted TV Genres');
  return (
    <>
      <ServiceNote
        error={genres.error}
        what={t('lumen.automaticBlocklist.genreWhat', 'genres')}
        retry={genres.reload}
      />
      <div className="set cfg-stack">
        <b>{title}</b>
        <div className="setlist picklist" role="group" aria-label={title}>
          {[
            ...selected
              .filter((id) => !catalog.some((genre) => String(genre.id) === id))
              .map((id) => ({
                id,
                name: t('lumen.automaticBlocklist.genreId', 'Genre #{id}', {
                  id,
                }),
              })),
            ...catalog.map(({ id, name }) => ({ id: String(id), name })),
          ].map(({ id, name }) => (
            <label className="set pick" key={id}>
              <b>{name}</b>
              <input
                type="checkbox"
                checked={selected.includes(id)}
                disabled={disabled || !Array.isArray(genres.data)}
                onChange={(event) =>
                  onChange(
                    (event.target.checked
                      ? [...selected, id]
                      : selected.filter((item) => item !== id)
                    ).join(',')
                  )
                }
              />
            </label>
          ))}
        </div>
      </div>
    </>
  );
}

function SettingsForm({ initial }: { initial: Settings }) {
  const { t } = useLumenLocale();
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [pages, setPages] = useState(String(initial.blocklistedTagsLimit));
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [failure, setFailure] = useState('');
  const pending = useRef(false);
  const [keywordInput, setKeywordInput] = useState('');
  const [keywordQuery, setKeywordQuery] = useState('');
  const [keywordPage, setKeywordPage] = useState(1);
  function findKeywords() {
    setKeywordQuery(keywordInput.trim());
    setKeywordPage(1);
  }
  const tags = draft.blocklistedTags.trim()
    ? draft.blocklistedTags.split(',').map((tag) => tag.trim())
    : [];
  const validTags =
    tags.length <= 100 &&
    tags.every(
      (tag) =>
        /^\d{1,10}$/.test(tag) &&
        Number(tag) >= 1 &&
        Number(tag) <= 1_000_000_000
    );
  const selectedTags = [...new Set(tags)];
  const validPages = /^\d+$/.test(pages) && Number(pages) <= 250;
  const values: Settings = {
    ...draft,
    blocklistedTags: selectedTags.join(','),
    blocklistedTagsLimit: Number(pages),
  };
  const changes = keys.filter((key) => values[key] !== saved[key]);

  function change(
    key: 'blocklistedTags' | 'blocklistedGenresMovie' | 'blocklistedGenresTv',
    value: string
  ) {
    setDraft((current) => ({ ...current, [key]: value }));
    setNotice('');
    setFailure('');
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (pending.current || !validTags || !validPages || !changes.length) return;
    pending.current = true;
    setBusy(true);
    setNotice('');
    setFailure('');
    try {
      const result = await api<Partial<Settings>>(endpoint, {
        method: 'POST',
        body: JSON.stringify(
          Object.fromEntries(changes.map((key) => [key, values[key]]))
        ),
      });
      const readback = await api<Partial<Settings>>(endpoint);
      if (
        changes.some(
          (key) => result[key] !== values[key] || readback[key] !== values[key]
        )
      )
        throw new Error(
          t(
            'lumen.automaticBlocklist.confirmFailure',
            'Could not confirm the saved blocklist settings.'
          )
        );
      setSaved(values);
      setDraft(values);
      setPages(String(values.blocklistedTagsLimit));
      forget(endpoint);
      setNotice(
        t(
          'lumen.automaticBlocklist.saved',
          'Automatic blocklist settings saved.'
        )
      );
    } catch (error) {
      setFailure(
        friendlyError(
          error,
          t(
            'lumen.automaticBlocklist.saveFailure',
            'Could not save automatic blocklist settings.'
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
          field
          helpId="discovery-blocklist-keywords"
          label={t(
            'lumen.automaticBlocklist.keywordIds',
            'Blocklisted TMDB Keyword IDs'
          )}
          help={t(
            'lumen.automaticBlocklist.keywordHelp',
            'Enter up to 100 IDs, separated by commas.'
          )}
        >
          {(controlId) => (
            <input
              id={controlId}
              className="cfg-input"
              aria-label={t(
                'lumen.automaticBlocklist.keywordIds',
                'Blocklisted TMDB Keyword IDs'
              )}
              value={draft.blocklistedTags}
              disabled={busy}
              aria-invalid={!validTags}
              onChange={(event) =>
                change('blocklistedTags', event.target.value)
              }
            />
          )}
        </SettingRow>
        <div className="toolbar">
          <label className="sel">
            <span className="lbl">
              {t(
                'lumen.automaticBlocklist.findKeywords',
                'Find Blocklist Keywords'
              )}
            </span>
            <input
              className="cfg-input"
              type="search"
              maxLength={200}
              value={keywordInput}
              disabled={busy}
              onChange={(event) => setKeywordInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  findKeywords();
                }
              }}
            />
          </label>
          <button
            className="btn btn-tonal btn-sm"
            type="button"
            disabled={busy || !keywordInput.trim()}
            onClick={findKeywords}
          >
            {t('lumen.automaticBlocklist.find', 'Find Keywords')}
          </button>
        </div>
        {keywordQuery && (
          <KeywordResults
            key={JSON.stringify([keywordQuery, keywordPage])}
            query={keywordQuery}
            page={keywordPage}
            selected={selectedTags}
            limit={100}
            disabled={busy || !validTags}
            toggle={({ id }) => {
              const key = String(id);
              const next = selectedTags.includes(key)
                ? selectedTags.filter((tag) => tag !== key)
                : [...selectedTags, key];
              change('blocklistedTags', next.join(','));
            }}
            setPage={setKeywordPage}
          />
        )}
        <GenreField
          kind="movie"
          value={draft.blocklistedGenresMovie}
          disabled={busy}
          onChange={(value) => change('blocklistedGenresMovie', value)}
        />
        <GenreField
          kind="tv"
          value={draft.blocklistedGenresTv}
          disabled={busy}
          onChange={(value) => change('blocklistedGenresTv', value)}
        />
        <SettingRow
          field
          helpId="discovery-blocklist-pages"
          label={t(
            'lumen.automaticBlocklist.limit',
            'Limit Pages per Blocklist Tag or Genre'
          )}
          help={t(
            'lumen.automaticBlocklist.limitHelp',
            'Enter a whole number from 0 to 250.'
          )}
        >
          {(controlId) => (
            <input
              id={controlId}
              className="cfg-input"
              aria-label={t(
                'lumen.automaticBlocklist.limit',
                'Limit Pages per Blocklist Tag or Genre'
              )}
              type="number"
              min={0}
              max={250}
              step={1}
              value={pages}
              disabled={busy}
              aria-invalid={!validPages}
              onChange={(event) => {
                setPages(event.target.value);
                setNotice('');
                setFailure('');
              }}
            />
          )}
        </SettingRow>
      </div>
      <div className="toolbar">
        <button
          className="btn btn-tonal btn-sm"
          disabled={busy || !validTags || !validPages || !changes.length}
        >
          {t(
            'lumen.automaticBlocklist.save',
            'Save Automatic Blocklist Settings'
          )}
        </button>
      </div>
      {notice && (
        <p className="note" role="status">
          {notice}
        </p>
      )}
      {failure && (
        <p className="note" role="alert">
          {failure}
        </p>
      )}
    </form>
  );
}

export default function AutomaticBlocklistSettings() {
  const { t } = useLumenLocale();
  const settings = useApi<Partial<Settings>>(endpoint);
  return (
    <Section
      id="automatic-blocklist"
      title={t('lumen.automaticBlocklist.title', 'Automatic Blocklist')}
    >
      <ServiceNote
        error={settings.error}
        what={t(
          'lumen.automaticBlocklist.what',
          'automatic blocklist settings'
        )}
        retry={settings.reload}
      />
      {settings.data ? (
        <SettingsForm initial={{ ...defaults, ...settings.data }} />
      ) : (
        !settings.error && (
          <p className="note" role="status">
            {t(
              'lumen.automaticBlocklist.loading',
              'Loading automatic blocklist settings…'
            )}
          </p>
        )
      )}
    </Section>
  );
}
