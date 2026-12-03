import { useCallback, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { forget } from '../apiCache';
import ApplicationApiKey from '../components/ApplicationApiKey';
import { FoldSections, Section } from '../components/cards';
import { type DefaultQuotas } from '../components/DefaultRequestQuotas';
import DownloadPathMappings, {
  type DownloadPathMapping,
} from '../components/DownloadPathMappings';
import { ServiceNote } from '../components/extra';
import {
  AnchorAlias,
  RelatedSettingFooter,
  SettingRow,
} from '../components/SettingRow';
import SpotifyCredentials from '../components/SpotifyCredentials';
import { friendlyError } from '../errors';
import { useApi } from '../hooks';
import { useLumenLocale } from '../i18n';
import { invalidatePublicSettings } from '../mediaServer';
import { sessionGeneration } from '../sessionState';

const path = '/settings/main';
type Frontend = 'native' | 'lumen' | 'external';
type AvailabilityMode = 'show' | 'distinguish' | 'hide';

interface ApplicationSettings {
  applicationTitle: string;
  applicationUrl: string;
  youtubeUrl: string;
  cacheImages: boolean;
  versionCheck: boolean;
  defaultFrontend: Frontend;
  enforceDefaultFrontend: boolean;
  lockLumenForNonAdmins: boolean;
  lumenPublicUrl: string;
  localLogin: boolean;
  mediaServerLogin: boolean;
  newPlexLogin: boolean;
  jellyfinQuickConnectOnly: boolean;
  otherUsersAvailability: AvailabilityMode;
}

const textFields = [
  {
    key: 'applicationTitle',
    label: 'Application Title',
    registryId: 'admin-application-title',
  },
  {
    key: 'applicationUrl',
    label: 'Application URL',
    registryId: 'admin-application-url',
  },
  {
    key: 'youtubeUrl',
    label: 'YouTube Trailer URL',
    registryId: 'admin-youtube-url',
  },
] as const;
const switches = [
  {
    key: 'cacheImages',
    registryId: 'admin-cache-images',
    label: 'Cache Images',
    help: 'Proxy and cache supported images on the SeerrNG server.',
  },
  {
    key: 'versionCheck',
    registryId: 'admin-version-check',
    label: 'Version Check',
    help: 'Automatically check GitHub for new versions.',
  },
  {
    key: 'enforceDefaultFrontend',
    registryId: 'admin-enforce-default-frontend',
    label: 'Enforce Default Interface',
    help: 'Use the instance default even when a browser remembers a different choice.',
  },
  {
    key: 'lockLumenForNonAdmins',
    registryId: 'admin-lock-lumen-non-admins',
    label: 'Keep Non-Administrators in Lumen',
    help: 'Redirect signed-out visitors and non-administrators from classic SeerrNG pages to bundled Lumen, and hide the SeerrNG links on the sign-in page.',
  },
  {
    key: 'localLogin',
    registryId: 'admin-local-login',
    label: 'Local Sign-In',
    help: 'Allow users to sign in with their SeerrNG email and password.',
  },
  {
    key: 'mediaServerLogin',
    registryId: 'admin-media-server-login',
    label: 'Media Server Sign-In',
    help: 'Allow users to sign in with their linked media server account.',
  },
  {
    key: 'newPlexLogin',
    registryId: 'admin-new-plex-login',
    label: 'Allow New Media Server Users',
    help: 'Let eligible media server users sign in without importing their accounts first.',
  },
  {
    key: 'jellyfinQuickConnectOnly',
    registryId: 'admin-jellyfin-quick-connect',
    label: 'Require Jellyfin Quick Connect',
    help: 'Use Quick Connect for Jellyfin sign-in and disable Jellyfin password and plugin sign-in.',
  },
] as const;

type GeneralMessage = (
  key: string,
  fallback: string,
  values?: Record<string, string | number>
) => string;

function ApplicationForm({
  initial,
  jellyfin,
  n,
}: {
  initial: ApplicationSettings;
  jellyfin: boolean;
  n: GeneralMessage;
}) {
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [failure, setFailure] = useState('');
  const pending = useRef(false);
  const values = {
    ...draft,
    applicationTitle: draft.applicationTitle.trim(),
    applicationUrl: draft.applicationUrl.trim(),
    youtubeUrl: draft.youtubeUrl.trim(),
    lumenPublicUrl:
      draft.defaultFrontend === 'external'
        ? draft.lumenPublicUrl.trim()
        : saved.lumenPublicUrl,
    lockLumenForNonAdmins:
      draft.defaultFrontend === 'lumen' && draft.lockLumenForNonAdmins,
  };
  const changed = (Object.keys(values) as (keyof ApplicationSettings)[]).filter(
    (key) => values[key] !== saved[key]
  );
  const loginChanged =
    changed.includes('localLogin') || changed.includes('mediaServerLogin');
  const loginValid =
    !loginChanged || values.localLogin || values.mediaServerLogin;
  const valid =
    Boolean(values.applicationTitle) &&
    (values.defaultFrontend !== 'external' || Boolean(values.lumenPublicUrl)) &&
    loginValid;

  function change<Key extends keyof ApplicationSettings>(
    key: Key,
    value: ApplicationSettings[Key]
  ) {
    setDraft((current) => ({ ...current, [key]: value }));
    setNotice('');
    setFailure('');
  }

  async function save() {
    if (pending.current || !changed.length || !valid) return;
    const generation = sessionGeneration();
    pending.current = true;
    setBusy(true);
    setNotice('');
    setFailure('');
    let writeAcknowledged = false;
    try {
      const result = await api<ApplicationSettings>(path, {
        method: 'POST',
        body: JSON.stringify(
          Object.fromEntries(changed.map((key) => [key, values[key]]))
        ),
      });
      writeAcknowledged = true;
      if (generation !== sessionGeneration()) return;
      const readback = await api<ApplicationSettings>(path);
      if (generation !== sessionGeneration()) return;
      if (
        changed.some(
          (key) => result[key] !== values[key] || readback[key] !== values[key]
        )
      ) {
        setFailure(
          n(
            'lumen.adminGeneral.confirmFailure',
            'Could not confirm the saved application settings.'
          )
        );
        return;
      }
      invalidatePublicSettings();
      forget('/settings/public');
      setDraft(values);
      setSaved(values);
      setNotice(n('lumen.adminGeneral.saved', 'Application settings saved.'));
    } catch (error) {
      if (generation === sessionGeneration())
        setFailure(
          writeAcknowledged
            ? n(
                'lumen.adminGeneral.confirmFailure',
                'Could not confirm the saved application settings.'
              )
            : friendlyError(
                error,
                n(
                  'lumen.adminGeneral.saveFailure',
                  'Could not save application settings.'
                ),
                (id, fallback) => n(id, fallback)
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
        void save();
      }}
    >
      <div className="setlist">
        {textFields.map(({ key, label, registryId }) => (
          <SettingRow
            id={key.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())}
            key={key}
            field
            registryId={registryId}
            label={n(`lumen.adminGeneral.field.${key}`, label)}
            help={
              key === 'applicationUrl'
                ? n(
                    'lumen.adminGeneral.applicationUrlHelp',
                    'Public address used in links sent by SeerrNG.'
                  )
                : key === 'youtubeUrl'
                  ? n(
                      'lumen.adminGeneral.youtubeUrlHelp',
                      'Optional URL prefix for a self-hosted YouTube player. SeerrNG appends the video ID.'
                    )
                  : undefined
            }
          >
            {(controlId) => (
              <input
                id={controlId}
                className="cfg-input"
                type={key === 'applicationTitle' ? 'text' : 'url'}
                required={key === 'applicationTitle'}
                aria-label={n(`lumen.adminGeneral.field.${key}`, label)}
                maxLength={512}
                disabled={busy}
                value={draft[key]}
                onChange={(event) => change(key, event.target.value)}
              />
            )}
          </SettingRow>
        ))}
        <SettingRow
          id="default-interface"
          field
          registryId="admin-default-interface"
          label={n('lumen.adminGeneral.defaultInterface', 'Default Interface')}
        >
          {(controlId) => (
            <select
              id={controlId}
              className="cfg-input"
              aria-label={n(
                'lumen.adminGeneral.defaultInterface',
                'Default Interface'
              )}
              disabled={busy}
              value={draft.defaultFrontend}
              onChange={(event) =>
                change('defaultFrontend', event.target.value as Frontend)
              }
            >
              <option value="native">
                {n('lumen.adminGeneral.fullSeerr', 'Full SeerrNG')}
              </option>
              <option value="lumen">
                {n('lumen.adminGeneral.bundledLumen', 'Bundled Lumen')}
              </option>
              <option value="external">
                {n('lumen.adminGeneral.standaloneLumen', 'Standalone Lumen')}
              </option>
            </select>
          )}
        </SettingRow>
        {draft.defaultFrontend !== 'lumen' && (
          <AnchorAlias
            id="lock-lumen-for-non-admins"
            targetId="default-interface"
          />
        )}
        {draft.defaultFrontend === 'external' && (
          <SettingRow
            id="lumen-companion-url"
            field
            helpId="admin-companion-url"
            label={n('lumen.adminGeneral.companionUrl', 'Lumen Companion URL')}
          >
            {(controlId) => (
              <input
                id={controlId}
                className="cfg-input"
                type="url"
                aria-label={n(
                  'lumen.adminGeneral.companionUrl',
                  'Lumen Companion URL'
                )}
                required
                maxLength={512}
                disabled={busy}
                value={draft.lumenPublicUrl}
                onChange={(event) =>
                  change('lumenPublicUrl', event.target.value)
                }
              />
            )}
          </SettingRow>
        )}
        <SettingRow
          id="other-users-availability"
          field
          registryId="admin-other-users-availability"
          label={n(
            'lumen.adminGeneral.otherAvailability',
            'Other Users’ Availability'
          )}
          help={n(
            'lumen.adminGeneral.otherAvailabilityHelp',
            'Choose how availability appears when the viewer has no approved or completed request for that copy.'
          )}
        >
          {(controlId) => (
            <select
              id={controlId}
              className="cfg-input"
              aria-label={n(
                'lumen.adminGeneral.otherAvailability',
                'Other Users’ Availability'
              )}
              disabled={busy}
              value={draft.otherUsersAvailability}
              onChange={(event) =>
                change(
                  'otherUsersAvailability',
                  event.target.value as AvailabilityMode
                )
              }
            >
              <option value="show">
                {n(
                  'lumen.adminGeneral.availabilityShow',
                  'Show Availability for Everyone'
                )}
              </option>
              <option value="distinguish">
                {n(
                  'lumen.adminGeneral.availabilityDistinguish',
                  'Mark Shared Availability'
                )}
              </option>
              <option value="hide">
                {n(
                  'lumen.adminGeneral.availabilityHide',
                  'Hide Shared Availability'
                )}
              </option>
            </select>
          )}
        </SettingRow>
        {switches
          .filter(({ key }) => {
            if (key === 'lockLumenForNonAdmins')
              return draft.defaultFrontend === 'lumen';
            if (key === 'jellyfinQuickConnectOnly')
              return jellyfin && draft.mediaServerLogin;
            if (key === 'newPlexLogin') return draft.mediaServerLogin;
            return true;
          })
          .map(({ key, registryId, label, help }) => (
            <SettingRow
              id={key.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())}
              key={key}
              registryId={registryId}
              label={n(`lumen.adminGeneral.switch.${key}`, label)}
              help={n(`lumen.adminGeneral.help.${key}`, help)}
            >
              {(controlId) => (
                <input
                  id={controlId}
                  type="checkbox"
                  aria-label={n(`lumen.adminGeneral.switch.${key}`, label)}
                  disabled={busy}
                  checked={draft[key]}
                  onChange={(event) => change(key, event.target.checked)}
                />
              )}
            </SettingRow>
          ))}
      </div>
      {!loginValid && (
        <p className="note" role="alert">
          {n(
            'lumen.adminGeneral.keepSignIn',
            'Keep at least one sign-in method enabled.'
          )}
        </p>
      )}
      {loginChanged && !draft.mediaServerLogin && draft.localLogin && (
        <p className="note">
          {n(
            'lumen.adminGeneral.mediaServerPasswordNeeded',
            'Users who rely on media server sign-in need a SeerrNG password to sign in.'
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
          disabled={busy || !changed.length || !valid}
        >
          {n('lumen.adminGeneral.saveButton', 'Save Application Settings')}
        </button>
      </div>
      <RelatedSettingFooter
        links={[
          {
            label: n(
              'lumen.adminGeneral.requestDefaults.title',
              'Request Defaults'
            ),
            to: '/admin/requests#instance-request-settings',
          },
          {
            label: n('lumen.adminGeneral.mediaCategories', 'Media Categories'),
            to: '/admin/categories#available-categories',
          },
        ]}
      />
    </form>
  );
}

export default function AdminGeneral() {
  const { t } = useLumenLocale();
  const n = useCallback<GeneralMessage>(
    (key, fallback, values) => t(key, fallback, values),
    [t]
  );
  const formatError = useCallback(
    (error: unknown, fallback: string) =>
      friendlyError(
        error,
        n('lumen.adminGeneral.loadFailure', fallback),
        (id, message) => n(id, message)
      ),
    [n]
  );
  const settings = useApi<
    ApplicationSettings & {
      mediaServerType?: number;
      defaultQuotas?: DefaultQuotas;
      defaultPermissions?: number;
      apiKey?: string;
      downloadPathMappings?: DownloadPathMapping[];
      spotifyClientId?: string;
      spotifyClientSecret?: string;
    }
  >(path, { formatError });
  return (
    <>
      <header className="ph">
        <h1>{n('lumen.adminGeneral.title', 'General Settings')}</h1>
        <div className="toolbar">
          <Link className="btn btn-quiet btn-sm" to="/admin">
            {n('lumen.admin.title', 'Administration')}
          </Link>
        </div>
      </header>
      <FoldSections>
        <Section
          id="application"
          title={n('lumen.adminGeneral.application', 'Application')}
        >
          <ServiceNote
            error={settings.error}
            what={n(
              'lumen.adminGeneral.applicationSettings',
              'application settings'
            )}
            retry={settings.reload}
          />
          {settings.data ? (
            <ApplicationForm
              n={n}
              jellyfin={settings.data.mediaServerType === 2}
              initial={{
                applicationTitle: settings.data.applicationTitle ?? '',
                applicationUrl: settings.data.applicationUrl ?? '',
                youtubeUrl: settings.data.youtubeUrl ?? '',
                cacheImages: settings.data.cacheImages === true,
                versionCheck: settings.data.versionCheck === true,
                defaultFrontend: settings.data.defaultFrontend ?? 'native',
                enforceDefaultFrontend:
                  settings.data.enforceDefaultFrontend === true,
                lockLumenForNonAdmins:
                  settings.data.lockLumenForNonAdmins === true,
                lumenPublicUrl: settings.data.lumenPublicUrl ?? '',
                localLogin: settings.data.localLogin !== false,
                mediaServerLogin: settings.data.mediaServerLogin !== false,
                newPlexLogin: settings.data.newPlexLogin !== false,
                jellyfinQuickConnectOnly:
                  settings.data.jellyfinQuickConnectOnly === true,
                otherUsersAvailability:
                  settings.data.otherUsersAvailability ?? 'show',
              }}
            />
          ) : (
            !settings.error && (
              <p className="note" role="status">
                {n(
                  'lumen.adminGeneral.loading',
                  'Loading application settings…'
                )}
              </p>
            )
          )}
        </Section>
        {settings.data?.apiKey && (
          <ApplicationApiKey initial={settings.data.apiKey} />
        )}
        {settings.data && <SpotifyCredentials initial={settings.data} />}
        {settings.data && (
          <DownloadPathMappings
            initial={settings.data.downloadPathMappings ?? []}
          />
        )}
      </FoldSections>
    </>
  );
}
