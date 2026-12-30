import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { useLumenLocale } from '../i18n';
import { Section } from './cards';
import { SettingRow } from './SettingRow';

type Key =
  | 'movie'
  | 'movie4k'
  | 'tv'
  | 'tv4k'
  | 'music'
  | 'ebook'
  | 'audiobook'
  | 'comic'
  | 'magazine'
  | 'sports'
  | 'adult';
type ServiceType =
  | 'radarr'
  | 'sonarr'
  | 'lidarr'
  | 'aurral'
  | 'droppedneedle'
  | 'readarr'
  | 'mylar'
  | 'kapowarr'
  | 'backissue'
  | 'lazylibrarian'
  | 'sportarr'
  | 'whisparr';
type Preference = { serviceType: ServiceType; serverId: number };
type Defaults = Partial<Record<Key, Preference>>;
type Option = {
  key: Key;
  serviceType: ServiceType;
  serverId: number;
  name: string;
  isDefault: boolean;
};
type GeneralSettings = { requestDestinationDefaults?: Defaults };

const keys: Key[] = [
  'movie',
  'movie4k',
  'tv',
  'tv4k',
  'music',
  'ebook',
  'audiobook',
  'comic',
  'magazine',
  'sports',
  'adult',
];
const optionId = (option: Preference) =>
  `${option.serviceType}:${option.serverId}`;
const serialize = (value: Defaults) =>
  JSON.stringify(
    Object.fromEntries(
      Object.entries(value).sort(([left], [right]) => left.localeCompare(right))
    )
  );

export function RequestDestinationDefaults({
  userId,
  permissions,
}: {
  userId: number;
  permissions: number;
}) {
  const { t } = useLumenLocale();
  const [options, setOptions] = useState<Option[]>([]);
  const [saved, setSaved] = useState<Defaults>({});
  const [draft, setDraft] = useState<Defaults>({});
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const base = `/user/${userId}/settings`;
  const canEdit = (permissions & (16 | 8192 | 2)) !== 0;
  const load = useCallback(async () => {
    setLoading(true);
    setLoaded(false);
    setError('');
    try {
      const [configured, settings] = await Promise.all([
        api<Option[]>('/service/request-destinations'),
        api<GeneralSettings>(`${base}/main`),
      ]);
      if (!Array.isArray(configured))
        throw new TypeError('Invalid request destination response.');
      const preferences = settings.requestDestinationDefaults ?? {};
      setOptions(configured);
      setSaved(preferences);
      setDraft(preferences);
      setLoaded(true);
    } catch {
      setError(
        t(
          'lumen.account.requestDestinationLoadFailure',
          'Could not load request destinations.'
        )
      );
    } finally {
      setLoading(false);
    }
  }, [base, t]);
  useEffect(() => {
    if (canEdit) void load();
  }, [canEdit, load]);
  if (!canEdit) return null;
  const grouped = keys.flatMap((key) => {
    const configured = options.filter((option) => option.key === key);
    const preference = draft[key];
    const savedUnavailable =
      !!preference &&
      !configured.some((option) => optionId(option) === optionId(preference));
    return configured.length || savedUnavailable
      ? [{ key, configured, savedUnavailable }]
      : [];
  });
  const changed = loaded && serialize(saved) !== serialize(draft);
  const labels: Record<Key, string> = {
    movie: t('lumen.account.requestDestination.movie', 'Movies · Standard'),
    movie4k: t('lumen.account.requestDestination.movie4k', 'Movies · 4K'),
    tv: t('lumen.account.requestDestination.tv', 'Series · Standard'),
    tv4k: t('lumen.account.requestDestination.tv4k', 'Series · 4K'),
    music: t('lumen.account.requestDestination.music', 'Music'),
    ebook: t('lumen.account.requestDestination.ebook', 'Books'),
    audiobook: t('lumen.account.requestDestination.audiobook', 'Audiobooks'),
    comic: t('lumen.account.requestDestination.comic', 'Comics'),
    magazine: t('lumen.account.requestDestination.magazine', 'Magazines'),
    sports: t('lumen.account.requestDestination.sports', 'Sports'),
    adult: t('lumen.account.requestDestination.adult', 'Adult'),
  };
  async function save() {
    setBusy(true);
    setError('');
    try {
      await api(`${base}/main`, {
        method: 'POST',
        body: JSON.stringify({ requestDestinationDefaults: draft }),
      });
      const confirmed = await api<GeneralSettings>(`${base}/main`);
      const preferences = confirmed.requestDestinationDefaults ?? {};
      setSaved(preferences);
      setDraft(preferences);
      if (serialize(preferences) !== serialize(draft))
        setError(
          t(
            'lumen.account.requestDestinationMismatch',
            'Saved destinations did not match. Review the current values.'
          )
        );
    } catch {
      setError(
        t(
          'lumen.account.requestDestinationSaveFailure',
          'Could not save request destinations.'
        )
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Section
      id="request-destination-defaults"
      title={t(
        'lumen.account.requestDestinationDefaultsTitle',
        'Default Request Destinations'
      )}
    >
      <p className="note">
        {t(
          'lumen.account.requestDestinationDefaultsDescription',
          'Choose which connected service receives requests in each category. Other configured services remain available in request options.'
        )}
      </p>
      {loading ? (
        <p className="note" role="status">
          {t('lumen.account.loading', 'Loading…')}
        </p>
      ) : (
        <div className="setlist">
          {grouped.map(({ key, configured, savedUnavailable }) => {
            const preference = draft[key];
            const selected = preference ? optionId(preference) : '';
            return (
              <SettingRow key={key} field label={labels[key]}>
                {(inputId) => (
                  <select
                    id={inputId}
                    className="cfg-json"
                    value={selected}
                    disabled={busy || !loaded}
                    onChange={(event) =>
                      setDraft((current) => {
                        const next = { ...current };
                        const option = configured.find(
                          (item) => optionId(item) === event.target.value
                        );
                        if (option)
                          next[key] = {
                            serviceType: option.serviceType,
                            serverId: option.serverId,
                          };
                        else delete next[key];
                        return next;
                      })
                    }
                  >
                    <option value="">
                      {t(
                        'lumen.account.requestDestinationAutomatic',
                        'Use automatic service default'
                      )}
                    </option>
                    {savedUnavailable && (
                      <option value={selected}>
                        {t(
                          'lumen.account.requestDestinationUnavailable',
                          'Saved destination (not currently configured)'
                        )}
                      </option>
                    )}
                    {configured.map((option) => (
                      <option key={optionId(option)} value={optionId(option)}>
                        {option.name}
                      </option>
                    ))}
                  </select>
                )}
              </SettingRow>
            );
          })}
          {!grouped.length && (
            <p className="note">
              {t(
                'lumen.account.requestDestinationNoServices',
                'No request services are configured.'
              )}
            </p>
          )}
        </div>
      )}
      {error && (
        <p className="note" role="alert">
          {error}{' '}
          {!changed && (
            <button
              className="btn btn-quiet btn-sm"
              type="button"
              onClick={() => void load()}
            >
              {t('lumen.account.retry', 'Retry')}
            </button>
          )}
        </p>
      )}
      <div className="toolbar">
        <button
          className="btn btn-primary btn-sm"
          type="button"
          disabled={busy || loading || !loaded || !changed}
          onClick={() => void save()}
        >
          {busy
            ? t('lumen.account.saving', 'Saving…')
            : t(
                'lumen.account.saveRequestDestinations',
                'Save Request Destinations'
              )}
        </button>
      </div>
    </Section>
  );
}
