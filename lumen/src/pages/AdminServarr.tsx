import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiError } from '../api';
import { Section } from '../components/cards';
import { ServiceNote } from '../components/extra';
import { SavedConnectionHost } from '../components/SavedConnectionHost';
import { SettingRow } from '../components/SettingRow';
import { friendlyError } from '../errors';
import { useApi } from '../hooks';
import { useLumenLocale } from '../i18n';
import { sessionGeneration } from '../sessionState';

type Provider =
  | 'radarr'
  | 'sonarr'
  | 'lidarr'
  | 'aurral'
  | 'whisparr'
  | 'readarr'
  | 'lazylibrarian'
  | 'mylar'
  | 'kapowarr'
  | 'backissue'
  | 'sportarr';
const names = {
  radarr: 'Radarr',
  sonarr: 'Sonarr',
  lidarr: 'Lidarr',
  aurral: 'Aurral',
  whisparr: 'Whisparr',
  readarr: 'Book and Audiobook',
  lazylibrarian: 'LazyLibrarian',
  mylar: 'Mylar',
  kapowarr: 'Kapowarr',
  backissue: 'BackIssue',
  sportarr: 'Sportarr',
};
const ports = {
  radarr: 7878,
  sonarr: 8989,
  lidarr: 8686,
  aurral: 3001,
  whisparr: 6969,
  readarr: 8787,
  lazylibrarian: 5299,
  mylar: 8090,
  kapowarr: 5656,
  backissue: 8787,
  sportarr: 1867,
};
interface Service {
  id?: number;
  name: string;
  hostname: string;
  port: number;
  apiKey: string;
  baseUrl?: string;
  externalUrl?: string;
  useSsl: boolean;
  activeProfileId: number;
  activeProfileName?: string;
  activeDirectory: string;
  rootFolder?: string;
  isDefault?: boolean;
  is4k?: boolean;
  syncEnabled?: boolean;
  preventSearch?: boolean;
  tagRequests?: boolean;
  requestButtonAnimeOnly?: boolean;
  requestButtonLabel?: string;
  downloadQueueSize?: number;
  minimumAvailability?: string;
  activeMetadataProfileId?: number;
  activeMetadataProfileName?: string;
  backend?: 'readarr' | 'bindery' | 'bookorbit' | 'lazylibrarian';
  serviceType?: 'ebook' | 'audiobook' | 'both';
  bookorbitUsername?: string;
  binderyUserMappings?: Record<string, number>;
  seriesType?: string;
  animeSeriesType?: string;
  activeAnimeProfileId?: number;
  activeAnimeProfileName?: string;
  activeAnimeDirectory?: string;
  activeLanguageProfileId?: number;
  activeAnimeLanguageProfileId?: number;
  defaultMetadataLanguageId?: number | null;
  defaultSeasonType?: string;
  enableSeasonFolders?: boolean;
  monitorNewItems?: string;
  animeTags?: number[];
  tags?: number[];
  syncExcludedTags?: number[];
  overrideRule?: number[];
}
interface Options {
  profiles: { id: number; name: string }[];
  rootFolders: { id: number; path: string }[];
  tags: { id: number; label: string }[];
  languageProfiles?: { id: number; name: string }[] | null;
  metadataProfiles?: { id: number; name: string }[];
  metadataLanguages?: { id: number; name: string }[] | null;
}

interface BookDiagnostic {
  ok: boolean;
  message: string;
  detailMessage?: string;
  provider?: string;
  metadataSource?: string;
  providerNotice?: string;
  legacyWarning?: string;
}

function comparableService(service: Service) {
  const { apiKey, ...safe } = service;
  const normalize = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(normalize);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, entry]) => [key, normalize(entry)])
    );
  };
  return {
    configuredApiKey: Boolean(apiKey),
    values: normalize(safe),
  };
}

function sameService(left: Service, right: Service) {
  return (
    left.id === right.id &&
    JSON.stringify(comparableService(left)) ===
      JSON.stringify(comparableService(right))
  );
}

const empty: Service = {
  name: '',
  hostname: '',
  port: 7878,
  apiKey: '',
  useSsl: false,
  activeProfileId: 0,
  activeDirectory: '',
};
const connectionFields = [
  ['name', 'Service Name', 'text'],
  ['hostname', 'Hostname', 'text'],
  ['port', 'Port', 'number'],
  ['baseUrl', 'Base Path', 'text'],
  ['externalUrl', 'External URL', 'url'],
  ['apiKey', 'API Key', 'password'],
] as const;
const flags = [
  ['useSsl', 'Use HTTPS'],
  ['isDefault', 'Default Server'],
  ['is4k', '4K Server'],
  ['syncEnabled', 'Sync Library'],
  ['preventSearch', 'Skip Automatic Search'],
  ['tagRequests', 'Tag Requests'],
  ['requestButtonAnimeOnly', 'Show Request Button for Anime Only'],
] as const;

function ServiceForm({
  provider,
  initial,
  done,
}: {
  provider: Provider;
  initial: Service;
  done: () => void;
}) {
  const { t } = useLumenLocale();
  const name = t(`lumen.servarr.provider.${provider}`, names[provider]);
  const isSportarr = provider === 'sportarr';
  const isSonarr = provider === 'sonarr';
  const isAurral = provider === 'aurral';
  const video = isSonarr || provider === 'radarr';
  const isBook = provider === 'readarr';
  const isLazyLibrarian = provider === 'lazylibrarian';
  const comicCollector = provider === 'mylar' || provider === 'kapowarr';
  const collector =
    isLazyLibrarian || comicCollector || provider === 'backissue';
  const hasMetadata = provider === 'lidarr' || isBook;
  const endpoint = `/settings/${provider}`;
  const [draft, setDraft] = useState({ ...initial, apiKey: '' });
  const [createdId, setCreatedId] = useState<number>();
  const [deleteAccepted, setDeleteAccepted] = useState(false);
  const [options, setOptions] = useState<Options>();
  const [mappingText, setMappingText] = useState(() =>
    JSON.stringify(initial.binderyUserMappings ?? {}, null, 2)
  );
  const backend = draft.backend ?? 'readarr';
  const managed = isBook && backend !== 'readarr';
  const usesProfiles = !managed && !collector && !isAurral;
  const bookorbit = backend === 'bookorbit';
  const managedName = bookorbit
    ? 'BookOrbit managed'
    : backend === 'lazylibrarian'
      ? 'LazyLibrarian managed'
      : 'Bindery managed';
  let mappings: Record<string, number> | undefined;
  if (backend === 'bindery') {
    try {
      const parsed = JSON.parse(mappingText);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const entries = Object.entries(parsed);
        if (
          entries.length <= 1000 &&
          entries.every(
            ([source, destination]) =>
              /^[1-9][0-9]{0,9}$/.test(source) &&
              Number(source) <= 2_147_483_647 &&
              typeof destination === 'number' &&
              Number.isSafeInteger(destination) &&
              destination >= 1 &&
              destination <= 2_147_483_647
          )
        )
          mappings = Object.fromEntries(entries) as Record<string, number>;
      }
    } catch {
      // Keep an invalid draft editable until the administrator corrects it.
    }
  }
  const [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState(false);
  const [failure, setFailure] = useState('');
  const [diagnostic, setDiagnostic] = useState<BookDiagnostic>();
  const pending = useRef(false);
  const editingId = initial.id ?? createdId;
  const path = editingId === undefined ? endpoint : `${endpoint}/${editingId}`;
  const key = draft.apiKey || (initial.apiKey ? '[REDACTED]' : '');
  const connection = {
    id: editingId,
    hostname: draft.hostname,
    port: draft.port,
    apiKey: key,
    baseUrl: draft.baseUrl,
    useSsl: draft.useSsl,
    ...(isBook
      ? {
          backend,
          serviceType: draft.serviceType ?? 'ebook',
          ...(bookorbit
            ? { bookorbitUsername: draft.bookorbitUsername?.trim() ?? '' }
            : {}),
        }
      : {}),
  };
  const connected =
    (!bookorbit ||
      !!draft.bookorbitUsername?.trim() ||
      /^bok_[0-9A-Za-z]{49}$/.test(key.trim()) ||
      (key === '[REDACTED]' && !initial.bookorbitUsername?.trim())) &&
    !!draft.hostname.trim() &&
    !!key &&
    Number.isInteger(draft.port) &&
    draft.port >= 1 &&
    draft.port <= 65535;
  const fieldsChanged =
    JSON.stringify(draft) !== JSON.stringify({ ...initial, apiKey: '' }) ||
    (backend === 'bindery' &&
      JSON.stringify(mappings) !==
        JSON.stringify(initial.binderyUserMappings ?? {}));
  const configurationValid =
    !!draft.name.trim() &&
    (!usesProfiles
      ? (backend !== 'bindery' || mappings !== undefined) &&
        (provider !== 'kapowarr' || !!draft.rootFolder?.trim())
      : draft.activeProfileId > 0 &&
        (isSportarr || !!draft.activeDirectory) &&
        (!hasMetadata ||
          !options?.metadataProfiles?.length ||
          options.metadataProfiles.some(
            ({ id }) => id === draft.activeMetadataProfileId
          )) &&
        (!options ||
          (options.profiles.some(({ id }) => id === draft.activeProfileId) &&
            (isSportarr ||
              options.rootFolders.some(
                ({ path }) => path === draft.activeDirectory
              )))));
  const optionsRequired =
    initial.id === undefined ||
    draft.hostname !== initial.hostname ||
    draft.port !== initial.port ||
    draft.baseUrl !== initial.baseUrl ||
    draft.useSsl !== initial.useSsl ||
    draft.backend !== initial.backend ||
    draft.serviceType !== initial.serviceType ||
    draft.bookorbitUsername !== initial.bookorbitUsername ||
    !!draft.apiKey;

  function change(patch: Partial<Service>) {
    setDraft((previous) => ({ ...previous, ...patch }));
    setFailure('');
    setDiagnostic(undefined);
    if (
      [
        'hostname',
        'port',
        'baseUrl',
        'useSsl',
        'apiKey',
        'backend',
        'serviceType',
        'bookorbitUsername',
      ].some((field) => field in patch)
    )
      setOptions(undefined);
  }

  async function run(action: () => Promise<void | string>, error: string) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setFailure('');
    const generation = sessionGeneration();
    try {
      const actionFailure = await action();
      if (generation === sessionGeneration() && actionFailure)
        setFailure(actionFailure);
    } catch (cause) {
      if (generation === sessionGeneration())
        setFailure(friendlyError(cause, error, t));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  function testConnection() {
    if (!connected) return;
    const generation = sessionGeneration();
    void run(
      async () => {
        const result = await api<Options>(`${endpoint}/test`, {
          method: 'POST',
          body: JSON.stringify(connection),
        });
        if (generation === sessionGeneration()) setOptions(result);
      },
      t(
        'lumen.servarr.testFallback',
        'Could not test {service}. Check the address and API key.',
        { service: name }
      )
    );
  }

  function diagnose() {
    if (!connected || !isBook || managed) return;
    const generation = sessionGeneration();
    setDiagnostic(undefined);
    void run(
      async () => {
        let result: BookDiagnostic;
        try {
          result = await api<BookDiagnostic>(`${endpoint}/diagnose`, {
            method: 'POST',
            body: JSON.stringify({
              ...connection,
              term: 'isbn:9780547928227',
              activeDirectory: draft.activeDirectory || undefined,
              activeProfileId: draft.activeProfileId || undefined,
              activeMetadataProfileId: draft.activeMetadataProfileId,
            }),
          });
        } catch (error) {
          if (!(error instanceof ApiError)) throw error;
          result = { ok: false, message: error.message };
        }
        if (generation === sessionGeneration()) setDiagnostic(result);
      },
      t(
        'lumen.servarr.metadataDiagnosticFallback',
        'Could not run the book metadata diagnostic. Try again.'
      )
    );
  }

  function save() {
    if (!connected || !configurationValid || (optionsRequired && !options))
      return;
    const generation = sessionGeneration();
    void run(
      async () => {
        const updated = await api<Service>(path, {
          method: editingId === undefined ? 'POST' : 'PUT',
          body: JSON.stringify(
            isAurral
              ? {
                  ...connection,
                  name: draft.name,
                  externalUrl: draft.externalUrl,
                  isDefault: draft.isDefault ?? false,
                  syncEnabled: draft.syncEnabled ?? false,
                }
              : collector
                ? {
                    ...connection,
                    name: draft.name,
                    externalUrl: draft.externalUrl,
                    tags: draft.tags ?? [],
                    rootFolder: comicCollector
                      ? draft.rootFolder?.trim() || undefined
                      : undefined,
                    isDefault: draft.isDefault ?? false,
                    syncEnabled: draft.syncEnabled ?? false,
                    preventSearch: draft.preventSearch ?? false,
                  }
                : {
                    ...draft,
                    isDefault: draft.isDefault ?? false,
                    is4k: draft.is4k ?? false,
                    syncEnabled: draft.syncEnabled ?? false,
                    preventSearch: managed || (draft.preventSearch ?? false),
                    tagRequests: !managed && (draft.tagRequests ?? false),
                    tags: draft.tags ?? [],
                    overrideRule: draft.overrideRule ?? [],
                    ...(isSonarr
                      ? {
                          enableSeasonFolders:
                            draft.enableSeasonFolders ?? false,
                          seriesType: draft.seriesType ?? 'standard',
                          animeSeriesType: draft.animeSeriesType ?? 'anime',
                          monitorNewItems: draft.monitorNewItems ?? 'all',
                          activeAnimeProfileName:
                            draft.activeAnimeProfileId === undefined
                              ? undefined
                              : (options?.profiles.find(
                                  ({ id }) => id === draft.activeAnimeProfileId
                                )?.name ?? draft.activeAnimeProfileName),
                        }
                      : provider === 'radarr'
                        ? {
                            minimumAvailability:
                              draft.minimumAvailability ?? 'released',
                          }
                        : {
                            is4k: false,
                            ...(hasMetadata
                              ? {
                                  activeMetadataProfileId:
                                    draft.activeMetadataProfileId,
                                  activeMetadataProfileName:
                                    options?.metadataProfiles?.find(
                                      ({ id }) =>
                                        id === draft.activeMetadataProfileId
                                    )?.name ?? draft.activeMetadataProfileName,
                                }
                              : {}),
                          }),
                    apiKey: key,
                    activeProfileName: managed
                      ? managedName
                      : (options?.profiles.find(
                          ({ id }) => id === draft.activeProfileId
                        )?.name ?? draft.activeProfileName),
                    ...(isBook
                      ? { backend, serviceType: draft.serviceType ?? 'ebook' }
                      : {}),
                    ...(managed
                      ? {
                          activeProfileId: 0,
                          activeMetadataProfileId: 0,
                          activeMetadataProfileName: managedName,
                          activeDirectory: '/',
                          ...(bookorbit
                            ? {
                                bookorbitUsername:
                                  draft.bookorbitUsername?.trim() ?? '',
                              }
                            : backend === 'bindery'
                              ? { binderyUserMappings: mappings }
                              : {}),
                        }
                      : {}),
                  }
          ),
        });
        if (generation !== sessionGeneration()) return;
        if (
          updated.id === undefined ||
          !Number.isSafeInteger(updated.id) ||
          updated.id < 0
        )
          return t(
            'lumen.servarr.saveConfirmFailure',
            'Could not confirm the saved {service} settings. Keep this form open and try again.',
            { service: name }
          );
        if (initial.id === undefined) setCreatedId(updated.id);
        let readback: Service[];
        try {
          readback = await api<Service[]>(endpoint, { cache: 'no-store' });
        } catch {
          if (generation !== sessionGeneration()) return;
          return t(
            'lumen.servarr.saveConfirmFailure',
            'Could not confirm the saved {service} settings. Keep this form open and try again.',
            { service: name }
          );
        }
        if (generation !== sessionGeneration()) return;
        const persisted = readback.find(({ id }) => id === updated.id);
        if (!persisted || !sameService(updated, persisted))
          return t(
            'lumen.servarr.saveConfirmFailure',
            'Could not confirm the saved {service} settings. Keep this form open and try again.',
            { service: name }
          );
        done();
      },
      t('lumen.servarr.saveFallback', 'Could not save the {service} service.', {
        service: name,
      })
    );
  }

  function remove() {
    if (!confirmation || editingId === undefined) return;
    const generation = sessionGeneration();
    void run(
      async () => {
        if (!deleteAccepted) {
          try {
            await api(path, { method: 'DELETE' }, 'empty');
            if (generation === sessionGeneration()) setDeleteAccepted(true);
          } catch (error) {
            if (!(error instanceof ApiError) || error.status !== 404)
              throw error;
            if (generation === sessionGeneration()) setDeleteAccepted(true);
          }
        }
        const readback = await api<Service[]>(endpoint, { cache: 'no-store' });
        if (generation !== sessionGeneration()) return;
        if (readback.some(({ id }) => id === editingId)) {
          setDeleteAccepted(false);
          return t(
            'lumen.servarr.removeConfirmFailure',
            'The server did not confirm removal of this {service}. Keep this form open and try again.',
            { service: name }
          );
        }
        done();
      },
      t(
        'lumen.servarr.removeFallback',
        'Could not remove the {service} service.',
        { service: name }
      )
    );
  }

  return (
    <Section
      title={
        editingId === undefined
          ? t('lumen.servarr.addTitle', 'Add {service} Service', {
              service: name,
            })
          : t('lumen.servarr.editTitle', 'Edit {service}', {
              service: initial.name || draft.name,
            })
      }
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <div className="setlist">
          {isBook && (
            <>
              <SettingRow
                field
                helpId="servarr-backend"
                label={t('lumen.servarr.backend', 'Backend')}
              >
                {(controlId) => (
                  <select
                    id={controlId}
                    className="cfg-select"
                    disabled={busy || editingId !== undefined}
                    value={backend}
                    onChange={(event) => {
                      const selected = event.target.value as Service['backend'];
                      change({
                        backend: selected,
                        port:
                          selected === 'lazylibrarian'
                            ? 5299
                            : selected === 'bookorbit'
                              ? 3000
                              : 8787,
                        serviceType: 'ebook',
                        activeProfileId: 0,
                        activeDirectory: '',
                        activeMetadataProfileId: undefined,
                      });
                    }}
                  >
                    <option value="readarr">
                      {t(
                        'lumen.servarr.readarrBackend',
                        'ChaptarrNG or Readarr-Compatible'
                      )}
                    </option>
                    <option value="bindery">
                      {t('lumen.servarr.bindery', 'Bindery')}
                    </option>
                    <option value="lazylibrarian">LazyLibrarian</option>
                    <option value="bookorbit">BookOrbit</option>
                  </select>
                )}
              </SettingRow>
              <SettingRow
                field
                helpId="servarr-book-format"
                label={t('lumen.servarr.bookFormat', 'Book Format')}
              >
                {(controlId) => (
                  <select
                    id={controlId}
                    className="cfg-select"
                    disabled={busy}
                    value={draft.serviceType ?? 'ebook'}
                    onChange={(event) =>
                      change({
                        serviceType: event.target
                          .value as Service['serviceType'],
                        ...(managed
                          ? {}
                          : {
                              activeProfileId: 0,
                              activeDirectory: '',
                              activeMetadataProfileId: undefined,
                            }),
                      })
                    }
                  >
                    <option value="ebook">
                      {t('lumen.servarr.ebook', 'Ebook')}
                    </option>
                    <option value="audiobook">
                      {t('lumen.servarr.audiobook', 'Audiobook')}
                    </option>
                    {managed && (
                      <option value="both">
                        {t('lumen.servarr.bothFormats', 'Both Formats')}
                      </option>
                    )}
                  </select>
                )}
              </SettingRow>
              {bookorbit && (
                <SettingRow
                  field
                  helpId="servarr-bookorbit-user"
                  label={t(
                    'lumen.servarr.bookorbitUsernameOptional',
                    'BookOrbit Username (leave blank for an API key)'
                  )}
                >
                  {(controlId) => (
                    <input
                      id={controlId}
                      className="cfg-input"
                      value={draft.bookorbitUsername ?? ''}
                      disabled={busy}
                      onChange={(event) =>
                        change({ bookorbitUsername: event.target.value })
                      }
                    />
                  )}
                </SettingRow>
              )}
            </>
          )}
          <SavedConnectionHost
            disabled={busy}
            onSelect={(hostname) => change({ hostname })}
          />
          {connectionFields.map(([field, label, type]) => {
            const connHelpId =
              field === 'name'
                ? 'servarr-conn-name'
                : field === 'hostname'
                  ? 'servarr-conn-hostname'
                  : field === 'port'
                    ? 'servarr-conn-port'
                    : field === 'baseUrl'
                      ? 'servarr-conn-base-url'
                      : field === 'externalUrl'
                        ? 'servarr-conn-external-url'
                        : 'servarr-conn-api-key';
            return (
              <SettingRow
                field
                key={field}
                helpId={connHelpId}
                label={
                  field === 'apiKey' && bookorbit
                    ? t(
                        'lumen.servarr.bookorbitPasswordOrKey',
                        'BookOrbit Password or API Key'
                      )
                    : t(`lumen.servarr.connection.${field}`, label)
                }
              >
                {(controlId) => (
                  <input
                    id={controlId}
                    className="cfg-input"
                    type={type}
                    disabled={busy}
                    value={draft[field] ?? ''}
                    placeholder={
                      field === 'apiKey' && initial.apiKey
                        ? t('lumen.servarr.savedKey', 'Saved key')
                        : undefined
                    }
                    autoComplete={
                      field === 'apiKey' ? 'new-password' : undefined
                    }
                    onChange={(event) =>
                      change({
                        [field]:
                          type === 'number'
                            ? Number(event.target.value)
                            : event.target.value,
                      })
                    }
                  />
                )}
              </SettingRow>
            );
          })}
          {comicCollector && (
            <SettingRow
              field
              helpId="servarr-root-folder"
              label={t('lumen.servarr.rootFolder', 'Root Folder')}
            >
              {(controlId) => (
                <input
                  id={controlId}
                  className="cfg-input"
                  value={draft.rootFolder ?? ''}
                  required={provider === 'kapowarr'}
                  disabled={busy}
                  onChange={(event) =>
                    change({ rootFolder: event.target.value })
                  }
                />
              )}
            </SettingRow>
          )}
          {flags
            .filter(([field]) =>
              isSportarr
                ? field === 'useSsl' || field === 'isDefault'
                : isAurral
                  ? field === 'useSsl' ||
                    field === 'isDefault' ||
                    field === 'syncEnabled'
                  : video ||
                    (field !== 'is4k' &&
                      field !== 'requestButtonAnimeOnly' &&
                      (!(isBook || collector) || field !== 'tagRequests') &&
                      (!(managed || provider === 'backissue') ||
                        field !== 'preventSearch'))
            )
            .map(([field, label]) => {
              const flagHelpId =
                field === 'useSsl'
                  ? 'servarr-use-ssl'
                  : field === 'isDefault'
                    ? 'servarr-default'
                    : field === 'is4k'
                      ? 'servarr-4k'
                      : field === 'syncEnabled'
                        ? 'servarr-sync'
                        : field === 'preventSearch'
                          ? 'servarr-search'
                          : field === 'tagRequests'
                            ? 'servarr-tag-requests'
                            : 'servarr-anime-only';
              return (
                <SettingRow
                  key={field}
                  helpId={flagHelpId}
                  label={
                    isAurral && field === 'syncEnabled'
                      ? t(
                          'lumen.servarr.keepAvailabilityInSync',
                          'Keep Availability in Sync'
                        )
                      : collector && field === 'syncEnabled'
                        ? t(
                            'lumen.servarr.enableLibraryScan',
                            'Enable Library Scan'
                          )
                        : collector && field === 'preventSearch'
                          ? t(
                              'lumen.servarr.searchOnApproval',
                              'Search on Approval'
                            )
                          : t(`lumen.servarr.flag.${field}`, label)
                  }
                >
                  {(controlId) => (
                    <input
                      id={controlId}
                      type="checkbox"
                      disabled={busy}
                      checked={
                        collector && field === 'preventSearch'
                          ? !draft.preventSearch
                          : draft[field] === true
                      }
                      onChange={(event) =>
                        change({
                          [field]:
                            collector && field === 'preventSearch'
                              ? !event.target.checked
                              : event.target.checked,
                        })
                      }
                    />
                  )}
                </SettingRow>
              );
            })}
          {isSonarr ? (
            <>
              {(
                [
                  [
                    'seriesType',
                    t('lumen.servarr.seriesType', 'Series Type'),
                    'standard',
                    [
                      ['standard', t('lumen.servarr.standard', 'Standard')],
                      ['daily', t('lumen.servarr.daily', 'Daily')],
                      ['anime', t('lumen.servarr.anime', 'Anime')],
                    ],
                  ],
                  [
                    'animeSeriesType',
                    t('lumen.servarr.animeSeriesType', 'Anime Series Type'),
                    'anime',
                    [
                      ['standard', t('lumen.servarr.standard', 'Standard')],
                      ['daily', t('lumen.servarr.daily', 'Daily')],
                      ['anime', t('lumen.servarr.anime', 'Anime')],
                    ],
                  ],
                  [
                    'defaultSeasonType',
                    t('lumen.servarr.seasonOrder', 'Season Order'),
                    'official',
                    [
                      ['official', t('lumen.servarr.official', 'Official')],
                      ['automatic', t('lumen.servarr.automatic', 'Automatic')],
                    ],
                  ],
                  [
                    'monitorNewItems',
                    t('lumen.servarr.monitorNewItems', 'Monitor New Items'),
                    'all',
                    [
                      ['all', t('lumen.servarr.all', 'All')],
                      ['none', t('lumen.servarr.none', 'None')],
                      [
                        'latest',
                        t('lumen.servarr.latestSeason', 'Latest Season'),
                      ],
                    ],
                  ],
                ] as const
              ).map(([field, label, fallback, choices]) => (
                <SettingRow
                  field
                  key={field}
                  helpId="servarr-sonarr-option"
                  label={label}
                >
                  {(controlId) => (
                    <select
                      id={controlId}
                      className="cfg-select"
                      value={draft[field] ?? fallback}
                      disabled={busy}
                      onChange={(event) =>
                        change({ [field]: event.target.value })
                      }
                    >
                      {choices.map(([value, title]) => (
                        <option key={value} value={value}>
                          {title}
                        </option>
                      ))}
                    </select>
                  )}
                </SettingRow>
              ))}
              <SettingRow
                helpId="servarr-season-folders"
                label={t(
                  'lumen.servarr.enableSeasonFolders',
                  'Enable Season Folders'
                )}
              >
                {(controlId) => (
                  <input
                    id={controlId}
                    type="checkbox"
                    checked={draft.enableSeasonFolders === true}
                    disabled={busy}
                    onChange={(event) =>
                      change({ enableSeasonFolders: event.target.checked })
                    }
                  />
                )}
              </SettingRow>
            </>
          ) : provider === 'radarr' ? (
            <SettingRow
              field
              helpId="servarr-min-availability"
              label={t(
                'lumen.servarr.minimumAvailability',
                'Minimum Availability'
              )}
            >
              {(controlId) => (
                <select
                  id={controlId}
                  className="cfg-select"
                  value={draft.minimumAvailability ?? 'released'}
                  disabled={busy}
                  onChange={(event) =>
                    change({ minimumAvailability: event.target.value })
                  }
                >
                  <option value="announced">
                    {t('lumen.servarr.announced', 'Announced')}
                  </option>
                  <option value="inCinemas">
                    {t('lumen.servarr.inCinemas', 'In Cinemas')}
                  </option>
                  <option value="released">
                    {t('lumen.servarr.released', 'Released')}
                  </option>
                </select>
              )}
            </SettingRow>
          ) : null}
          {!collector && !isSportarr && !isAurral && (
            <SettingRow
              field
              helpId="servarr-queue-size"
              label={t(
                'lumen.servarr.downloadQueueSize',
                'Download Queue Size'
              )}
            >
              {(controlId) => (
                <input
                  id={controlId}
                  className="cfg-input"
                  type="number"
                  value={draft.downloadQueueSize ?? 1000}
                  disabled={busy}
                  onChange={(event) =>
                    change({ downloadQueueSize: Number(event.target.value) })
                  }
                />
              )}
            </SettingRow>
          )}
          {video && (
            <SettingRow
              field
              helpId="servarr-button-label"
              label={t(
                'lumen.servarr.requestButtonLabel',
                'Request Button Label'
              )}
            >
              {(controlId) => (
                <input
                  id={controlId}
                  className="cfg-input"
                  value={draft.requestButtonLabel ?? ''}
                  disabled={busy}
                  onChange={(event) =>
                    change({ requestButtonLabel: event.target.value })
                  }
                />
              )}
            </SettingRow>
          )}
        </div>
        {isLazyLibrarian && (
          <p className="note">
            {t(
              'lumen.servarr.lazyLibrarianApiKeyHelp',
              'Use a write-enabled API key from LazyLibrarian under Config → Interface.'
            )}
          </p>
        )}
        {isAurral && (
          <p className="note">
            Use a per-user Aurral API key (Settings → Profile → API access) so
            requests are attributed properly; an admin key returns 403 on
            user-data actions.
          </p>
        )}
        <div className="toolbar">
          <button
            type="button"
            className="btn btn-quiet btn-sm"
            disabled={busy || !connected}
            onClick={testConnection}
          >
            {t('lumen.servarr.testService', 'Test {service}', {
              service: name,
            })}
          </button>
          {isBook && !managed && (
            <button
              type="button"
              className="btn btn-quiet btn-sm"
              disabled={busy || !connected}
              onClick={diagnose}
            >
              {t(
                'lumen.servarr.runMetadataDiagnostic',
                'Run Metadata Diagnostic'
              )}
            </button>
          )}
        </div>
        {diagnostic && (
          <div className="note" role={diagnostic.ok ? 'status' : 'alert'}>
            <p>{diagnostic.message}</p>
            {diagnostic.detailMessage && <p>{diagnostic.detailMessage}</p>}
            {diagnostic.provider && (
              <p>
                {t('lumen.servarr.providerLabel', 'Provider: {provider}', {
                  provider: diagnostic.provider,
                })}
              </p>
            )}
            {diagnostic.metadataSource && (
              <p>
                {t(
                  'lumen.servarr.metadataSource',
                  'Metadata source: {source}',
                  { source: diagnostic.metadataSource }
                )}
              </p>
            )}
            {(diagnostic.providerNotice ?? diagnostic.legacyWarning) && (
              <p>{diagnostic.providerNotice ?? diagnostic.legacyWarning}</p>
            )}
          </div>
        )}
        {backend === 'bindery' && (
          <div className="setlist">
            <SettingRow
              field
              helpId="servarr-bindery-mappings"
              label={t(
                'lumen.servarr.binderyMappings',
                'Bindery User Mappings (JSON)'
              )}
            >
              {(controlId) => (
                <textarea
                  id={controlId}
                  className="cfg-json"
                  rows={5}
                  disabled={busy}
                  value={mappingText}
                  onChange={(event) => setMappingText(event.target.value)}
                />
              )}
            </SettingRow>
          </div>
        )}
        {backend === 'bindery' && (
          <p className="note">
            {mappings === undefined
              ? t(
                  'lumen.servarr.mappingInstructions',
                  'Enter a JSON object with positive integer SeerrNG user IDs as keys and Bindery user IDs as values.'
                )
              : t(
                  'lumen.servarr.mappingHelp',
                  'Map SeerrNG user IDs to Bindery user IDs.'
                )}
          </p>
        )}
        {options && !usesProfiles && (
          <p className="note" role="status">
            {t(
              'lumen.servarr.connectionVerified',
              '{service} connection verified.',
              { service: name }
            )}
          </p>
        )}
        {options && usesProfiles && (
          <>
            <p className="note" role="status">
              {t(
                'lumen.servarr.connectionVerified',
                '{service} connection verified.',
                { service: name }
              )}
            </p>
            <div className="setlist">
              <SettingRow
                field
                helpId="servarr-tested-option"
                label={t('lumen.servarr.qualityProfile', 'Quality Profile')}
              >
                {(controlId) => (
                  <select
                    id={controlId}
                    className="cfg-select"
                    value={draft.activeProfileId}
                    disabled={busy}
                    onChange={(event) =>
                      change({ activeProfileId: Number(event.target.value) })
                    }
                  >
                    <option value={0}>
                      {t('lumen.servarr.chooseProfile', 'Choose a Profile')}
                    </option>
                    {options.profiles.map(({ id, name }) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                  </select>
                )}
              </SettingRow>
              {!isSportarr && (
                <SettingRow
                  field
                  helpId="servarr-tested-option"
                  label={t('lumen.servarr.rootFolder', 'Root Folder')}
                >
                  {(controlId) => (
                    <select
                      id={controlId}
                      className="cfg-select"
                      value={draft.activeDirectory}
                      disabled={busy}
                      onChange={(event) =>
                        change({ activeDirectory: event.target.value })
                      }
                    >
                      <option value="">
                        {t('lumen.servarr.chooseFolder', 'Choose a Folder')}
                      </option>
                      {options.rootFolders.map(({ id, path }) => (
                        <option key={id} value={path}>
                          {path}
                        </option>
                      ))}
                    </select>
                  )}
                </SettingRow>
              )}
            </div>
            {hasMetadata && options.metadataProfiles && (
              <div className="setlist">
                <SettingRow
                  field
                  helpId="servarr-tested-option"
                  label={t('lumen.servarr.metadataProfile', 'Metadata Profile')}
                >
                  {(controlId) => (
                    <select
                      id={controlId}
                      className="cfg-select"
                      value={draft.activeMetadataProfileId ?? ''}
                      disabled={busy}
                      onChange={(event) =>
                        change({
                          activeMetadataProfileId: event.target.value
                            ? Number(event.target.value)
                            : undefined,
                          activeMetadataProfileName: undefined,
                        })
                      }
                    >
                      <option value="">
                        {t(
                          'lumen.servarr.chooseMetadataProfile',
                          'Choose a Metadata Profile'
                        )}
                      </option>
                      {(options.metadataProfiles ?? []).map(
                        ({ id, name: title }) => (
                          <option key={id} value={id}>
                            {title}
                          </option>
                        )
                      )}
                    </select>
                  )}
                </SettingRow>
              </div>
            )}
            {isSonarr && (
              <div className="setlist">
                <SettingRow
                  field
                  helpId="servarr-tested-option"
                  label={t(
                    'lumen.servarr.animeRootFolder',
                    'Anime Root Folder'
                  )}
                >
                  {(controlId) => (
                    <select
                      id={controlId}
                      className="cfg-select"
                      value={draft.activeAnimeDirectory ?? ''}
                      disabled={busy}
                      onChange={(event) =>
                        change({ activeAnimeDirectory: event.target.value })
                      }
                    >
                      <option value="">
                        {t(
                          'lumen.servarr.standardRootFolder',
                          'Use Standard Root Folder'
                        )}
                      </option>
                      {options.rootFolders.map(({ id, path }) => (
                        <option key={id} value={path}>
                          {path}
                        </option>
                      ))}
                    </select>
                  )}
                </SettingRow>
                {(
                  [
                    [
                      'activeAnimeProfileId',
                      t(
                        'lumen.servarr.animeQualityProfile',
                        'Anime Quality Profile'
                      ),
                      options.profiles,
                    ],
                    [
                      'activeLanguageProfileId',
                      t(
                        'lumen.servarr.seriesLanguageProfile',
                        'Series Language Profile'
                      ),
                      options.languageProfiles,
                    ],
                    [
                      'activeAnimeLanguageProfileId',
                      t(
                        'lumen.servarr.animeLanguageProfile',
                        'Anime Language Profile'
                      ),
                      options.languageProfiles,
                    ],
                    [
                      'defaultMetadataLanguageId',
                      t('lumen.servarr.metadataLanguage', 'Metadata Language'),
                      options.metadataLanguages,
                    ],
                  ] as const
                ).map(([field, label, choices]) =>
                  choices ? (
                    <SettingRow
                      field
                      key={field}
                      helpId="servarr-tested-option"
                      label={label}
                    >
                      {(controlId) => (
                        <select
                          id={controlId}
                          className="cfg-select"
                          value={draft[field] ?? ''}
                          disabled={busy}
                          onChange={(event) =>
                            change({
                              [field]:
                                event.target.value === ''
                                  ? field === 'defaultMetadataLanguageId'
                                    ? null
                                    : undefined
                                  : Number(event.target.value),
                            })
                          }
                        >
                          <option value="">
                            {field === 'defaultMetadataLanguageId'
                              ? t('lumen.servarr.automatic', 'Automatic')
                              : t('lumen.servarr.useDefault', 'Use Default')}
                          </option>
                          {choices.map(({ id, name: title }) => (
                            <option key={id} value={id}>
                              {title}
                            </option>
                          ))}
                        </select>
                      )}
                    </SettingRow>
                  ) : null
                )}
              </div>
            )}
            {(
              [
                ...(isBook || isSportarr ? [] : (['tags'] as const)),
                ...(video ? (['syncExcludedTags'] as const) : []),
                ...(isSonarr ? (['animeTags'] as const) : []),
              ] as const
            ).map((field) => (
              <details key={field} className="adv">
                <summary>
                  {field === 'tags'
                    ? t('lumen.servarr.requestTags', 'Request Tags')
                    : field === 'animeTags'
                      ? t(
                          'lumen.servarr.animeRequestTags',
                          'Anime Request Tags'
                        )
                      : t(
                          'lumen.servarr.excludeTagsFromSync',
                          'Exclude Tags From Sync'
                        )}
                </summary>
                <div className="setlist">
                  {options.tags.map(({ id, label }) => (
                    <SettingRow
                      key={id}
                      helpId="servarr-tested-option"
                      label={label}
                    >
                      {(controlId) => (
                        <input
                          id={controlId}
                          type="checkbox"
                          disabled={busy}
                          checked={draft[field]?.includes(id) ?? false}
                          onChange={(event) =>
                            change({
                              [field]: event.target.checked
                                ? [...(draft[field] ?? []), id]
                                : (draft[field]?.filter((tag) => tag !== id) ??
                                  []),
                            })
                          }
                        />
                      )}
                    </SettingRow>
                  ))}
                </div>
              </details>
            ))}
          </>
        )}
        {failure && (
          <p className="note" role="alert">
            {failure}
          </p>
        )}
        <div className="toolbar">
          <button
            className="btn btn-primary btn-sm"
            disabled={
              busy ||
              !connected ||
              !fieldsChanged ||
              !configurationValid ||
              (optionsRequired && !options)
            }
          >
            {t('lumen.servarr.saveService', 'Save {service}', {
              service: name,
            })}
          </button>
          <button
            type="button"
            className="btn btn-quiet btn-sm"
            disabled={busy}
            onClick={done}
          >
            {t('lumen.servarr.cancel', 'Cancel')}
          </button>
          {editingId !== undefined && (
            <button
              type="button"
              className="btn btn-quiet btn-sm"
              disabled={busy}
              onClick={() => setConfirmation(true)}
            >
              {t('lumen.servarr.removeService', 'Remove Service')}
            </button>
          )}
        </div>
        {confirmation && (
          <>
            <p className="note" role="alert">
              {t(
                'lumen.servarr.removeConfirmation',
                'Remove {service} as a request destination?',
                { service: initial.name ?? draft.name }
              )}
            </p>
            <div className="toolbar">
              <button
                type="button"
                className="btn btn-quiet btn-sm"
                disabled={busy}
                onClick={remove}
              >
                {t('lumen.servarr.confirmRemoval', 'Confirm Removal')}
              </button>
              <button
                type="button"
                className="btn btn-quiet btn-sm"
                disabled={busy}
                onClick={() => setConfirmation(false)}
              >
                {t('lumen.servarr.keepService', 'Keep Service')}
              </button>
            </div>
          </>
        )}
      </form>
    </Section>
  );
}

export default function AdminServarr({
  provider,
  inSetup = false,
}: {
  provider: Provider;
  inSetup?: boolean;
}) {
  const { t } = useLumenLocale();
  const name = t(`lumen.servarr.provider.${provider}`, names[provider]);
  const services = useApi<Service[]>(`/settings/${provider}`);
  const [editing, setEditing] = useState<Service>();
  function done() {
    setEditing(undefined);
    services.reload();
  }
  return (
    <>
      {!inSetup && (
        <header className="ph">
          <h1>
            {t('lumen.servarr.servicesTitle', '{service} Services', {
              service: name,
            })}
          </h1>
          <div className="toolbar">
            <Link className="btn btn-quiet btn-sm" to="/admin">
              {t('lumen.admin.title', 'Administration')}
            </Link>
          </div>
        </header>
      )}
      <ServiceNote
        error={services.error}
        what={t('lumen.servarr.services', '{service} services', {
          service: name,
        })}
        title={t(
          'lumen.servarr.servicesLoadFailed',
          'Could not load {service} services',
          { service: name }
        )}
        retryLabel={t('lumen.servarr.retry', 'Retry')}
        retry={services.reload}
      />
      {editing ? (
        <ServiceForm
          key={editing.id ?? 'new'}
          provider={provider}
          initial={editing}
          done={done}
        />
      ) : services.data ? (
        <Section
          id={`services-${provider}`}
          title={t('lumen.servarr.configuredServices', 'Configured Services')}
        >
          <div className="toolbar">
            <button
              className="btn btn-primary btn-sm"
              onClick={() =>
                setEditing({
                  ...empty,
                  port: ports[provider],
                  ...(provider === 'whisparr' || provider === 'sportarr'
                    ? { isDefault: true }
                    : {}),
                  ...(provider === 'sportarr' ? { name } : {}),
                })
              }
            >
              {t('lumen.servarr.addService', 'Add {service}', {
                service: name,
              })}
            </button>
          </div>
          {services.data.length === 0 && (
            <p className="note">
              {t(
                'lumen.servarr.noServices',
                'No {service} services configured.',
                { service: name }
              )}
            </p>
          )}
          <div className="setlist">
            {services.data.map((service) => (
              <div className="set cfg-row" key={service.id}>
                <span>
                  <b>{service.name}</b>
                  <small>
                    {provider === 'aurral'
                      ? t('lumen.servarr.musicAndTracks', 'Music & Tracks')
                      : service.is4k
                        ? '4K'
                        : t('lumen.servarr.standard', 'Standard')}
                    {service.isDefault
                      ? ` · ${t('lumen.servarr.default', 'Default')}`
                      : ''}
                  </small>
                </span>
                <button
                  className="btn btn-quiet btn-sm"
                  onClick={() => setEditing(service)}
                >
                  {t('lumen.servarr.editTitle', 'Edit {service}', {
                    service: service.name,
                  })}
                </button>
              </div>
            ))}
          </div>
        </Section>
      ) : (
        !services.error && (
          <p className="note" role="status">
            {t('lumen.servarr.loadingServices', 'Loading {service} services…', {
              service: name,
            })}
          </p>
        )
      )}
    </>
  );
}
