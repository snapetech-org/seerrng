import BlocklistedTagsSelector from '@app/components/BlocklistedTagsSelector';
import Button from '@app/components/Common/Button';
import PageTitle from '@app/components/Common/PageTitle';
import SensitiveInput from '@app/components/Common/SensitiveInput';
import LanguageSelector from '@app/components/LanguageSelector';
import RegionSelector from '@app/components/RegionSelector';
import { GenreSelector } from '@app/components/Selector';
import CopyButton from '@app/components/Settings/CopyButton';
import SettingsBadge from '@app/components/Settings/SettingsBadge';
import { useSettingsDisplay } from '@app/components/Settings/SettingsDisplay';
import Field, {
  default as SettingsField,
} from '@app/components/Settings/SettingsField';
import SettingsFormRow from '@app/components/Settings/SettingsFormRow';
import SettingsGroup from '@app/components/Settings/SettingsGroup';
import SettingsHelp from '@app/components/Settings/SettingsHelp';
import SettingsLoadState from '@app/components/Settings/SettingsLoadState';
import { availableLanguages } from '@app/context/LanguageContext';
import useLocale from '@app/hooks/useLocale';
import useToasts from '@app/hooks/useToasts';
import useUpstreamTheme from '@app/hooks/useUpstreamTheme';
import { Permission, useUser } from '@app/hooks/useUser';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import { isValidURL } from '@app/utils/urlValidationHelper';
import { ArrowDownOnSquareIcon } from '@heroicons/react/24/outline';
import { ArrowPathIcon } from '@heroicons/react/24/solid';
import { OtherUserAvailabilityMode } from '@server/constants/availability';
import { DEFAULT_STREAMING_REQUEST_POLICY } from '@server/constants/streamingRequestPolicy';
import type { UserSettingsGeneralResponse } from '@server/interfaces/api/userSettingsInterfaces';
import type { MainSettings } from '@server/lib/settings';
import type { AvailableLocale } from '@server/types/languages';
import axios from 'axios';
import { Form, Formik } from 'formik';
import { useIntl } from 'react-intl';
import useSWR, { mutate } from 'swr';
import * as Yup from 'yup';

const downloadPathMappingsExample = `[
  {
    "serviceType": "radarr",
    "serviceId": 1,
    "remoteRoot": "/movies",
    "localRoot": "/mnt/media/movies"
  }
]`;

const messages = defineMessages('components.Settings.SettingsMain', {
  regionalGroup: 'Regional Content',
  blocklistGroup: 'Automatic Blocklist Rules',
  requestsGroup: 'Request and Episode Rules',
  maintenanceGroup: 'Cache and Updates',
  general: 'General',
  generalsettings: 'General Settings',
  generalsettingsDescription:
    'Configure global and default settings for Seerr.',
  apikey: 'API Key',
  apikeyCopied: 'Copied API key to clipboard.',
  regenerateApiKey:
    'Generate a new API key. Apps using the current key will need the new key to connect.',
  applicationTitle: 'Application Title',
  applicationurl: 'Application URL',
  discoverRegion: 'Discover Region',
  discoverRegionTip: 'Filter content by regional availability',
  originallanguage: 'Discover Language',
  originallanguageTip: 'Filter content by original language',
  blocklistRegion: 'Blocklist Region',
  blocklistRegionTip:
    'Region used for blocklist content scanning (independent of discover settings)',
  blocklistLanguage: 'Blocklist Language',
  blocklistLanguageTip:
    'Language used for blocklist content scanning (independent of discover settings)',
  blocklistedTags: 'Blocklist Content with Tags',
  blocklistedTagsTip:
    'Automatically add content with tags to the blocklist using the "Process Blocklist Rules" job',
  blocklistedGenresMovie: 'Blocklist Movies by Genre',
  blocklistedGenresMovieTip:
    'Automatically add movies in these genres to the blocklist using the "Process Blocklist Rules" job',
  blocklistedGenresTv: 'Blocklist Series by Genre',
  blocklistedGenresTvTip:
    'Automatically add series in these genres to the blocklist using the "Process Blocklist Rules" job',
  blocklistedTagsLimit: 'Limit Pages per Blocklist Tag or Genre',
  blocklistedTagsLimitTip:
    'The "Process Blocklist Rules" job scans this many pages per tag or genre for each sort. Larger limits cover more titles but take longer to process.',
  streamingRegion: 'Streaming Region',
  streamingRegionTip: 'Show streaming sites by regional availability',
  streamingPolicy: 'Streaming Availability Request Policy',
  streamingPolicyTip:
    'Apply an optional movie and series request rule to each requester’s selected streaming subscriptions. Use the user’s Streaming Region, then the global Streaming Region, then US. Only TMDB subscription streaming (Flatrate) availability counts; rent, buy, and missing regional data do not trigger the rule.',
  streamingPolicyCondition: 'When the Title Is',
  streamingPolicyAvailable: 'Available on a Selected Service',
  streamingPolicyUnavailable: 'Not Available on Selected Services',
  streamingPolicyAction: 'Matching Request Behavior',
  streamingPolicyReject: 'Reject the Request',
  streamingPolicyPending: 'Leave the Request Pending',
  streamingPolicyApprove: 'Approve the Request Automatically',
  streamingPolicyMessage: 'Rejection Message',
  streamingPolicyMessageTip:
    'Optional. Use {title}, {providers}, and {region} to include request details.',
  streamingPolicyAllowOverride: 'Allow Users to Request Anyway',
  streamingPolicyAllowOverrideTip:
    'Show the requester a per-request option to continue after a policy rejection. Normal permissions and quotas still apply.',
  hideBlocklisted: 'Hide Blocklisted Items',
  hideBlocklistedTip:
    'Hide blocklisted items from discover pages for all users with the "Manage Blocklist" permission',
  toastApiKeySuccess: 'New API key generated successfully!',
  toastApiKeyFailure: 'Something went wrong while generating a new API key.',
  toastSettingsSuccess: 'Settings saved successfully!',
  defaultInterface: 'Default Interface',
  defaultDesign: 'Default Interface Design',
  defaultDesignHelp:
    'Choose the design new and server-default users see. Users can choose another design and return to this setting at any time.',
  fullInterface: 'Full SeerrNG',
  includedLumen: 'Included Lumen',
  configuredLumen: 'Configured Lumen companion',
  defaultInterfaceHelp:
    'Choose what opens at this server’s home address. Full SeerrNG is at /seerrng unless non-administrators are locked to Lumen. Included Lumen uses /lumen/ and has separate presentation settings from a companion container.',
  enforceDefaultInterface: 'Apply Default Interface to All Users',
  enforceDefaultInterfaceHelp:
    'Override saved Full SeerrNG home choices when people visit the server’s home address. Direct access to Full SeerrNG remains available unless the Lumen lock is enabled.',
  lockLumenForNonAdmins: 'Lock Lumen for Non-Administrators',
  lockLumenForNonAdminsHelp:
    'Send signed-in non-administrators to included Lumen if they open a Full SeerrNG page. Administrators can still use Full SeerrNG.',
  openSavedInterface: 'Open the saved default interface',
  lumenAddress: 'Lumen Companion Address',
  lumenAddressHelp:
    'The address people already use for your companion, for example http://server:5080. Save before opening it.',

  toastSettingsFailure: 'Something went wrong while saving settings.',
  hideAvailable: 'Hide Available Media',
  hideAvailableTip:
    'Hide available media from the discover pages but not search results',
  otherUsersAvailability: "Other Users' Availability",
  otherUsersAvailabilityTip:
    'Choose how movie and TV availability appears when the current viewer has no approved or completed request for that copy. This changes SeerrNG display only; media-server access is controlled by your media server.',
  otherUsersAvailabilityShow: 'Show Availability for Everyone',
  otherUsersAvailabilityDistinguish: 'Mark Shared Availability',
  otherUsersAvailabilityHide: 'Hide Shared Availability',
  hideRequested: 'Hide Requested Media',
  hideRequestedTip:
    'Hide media that has been requested from the discover pages but not search results',
  enable4k: 'Enable 4K',
  enable4kTip:
    'This global switch controls 4K movie and TV requests, issue reports, and separate availability tracking. The “4K Server” option on a Radarr or Sonarr connection only marks a separate instance for 4K; it does not enable 4K. When off, 4K options are hidden and future scans stop recording 4K separately. Existing request and issue records are retained.',
  cacheImages: 'Enable Image Caching',
  cacheImagesTip:
    'Cache externally sourced images (requires a significant amount of disk space)',
  includeAdult: 'Include Adult Content',
  includeAdultTip:
    'Include adult content in TMDB searches and movie discovery results',
  validationApplicationTitle: 'You must provide an application title',
  validationApplicationUrl: 'You must provide a valid URL',
  validationApplicationUrlTrailingSlash: 'URL must not end in a trailing slash',
  partialRequestsEnabled: 'Allow Partial Series Requests',
  tvSeasonWatchGateEnabled: 'Require the Previous Season to Be Watched',
  tvSeasonWatchGateEnabledTip:
    'When enabled, this rule applies to everyone. Otherwise, users can request approval from Profile → TV Season Rule, then turn it on for their own account. Turning it off does not remove their approval. Later-season requests require every episode of the previous regular season to be watched. Specials are excluded; playback is checked against the requester’s linked Plex, Jellyfin, or Emby account. Administrators and request managers can override the rule.',
  personMovieBulkRequestsEnabled:
    'Allow Requesting All Movies From a Person Page',
  personMovieBulkRequestsEnabledTip:
    'Let users request every movie listed on a person page. Requests are sent in batches of 100 and still follow normal permissions and request quotas.',
  enableSpecialEpisodes: 'Allow Special Episodes Requests',
  trackEpisodeAvailability: 'Track Individual Episode Availability',
  trackEpisodeAvailabilityTip:
    'Record which TV episodes have files in Sonarr, Plex, Jellyfin, or Emby during library scans. Sonarr tracking requires TheTVDB. For each media-server TV library, configure its episode numbering order to match the selected TV or anime metadata provider. Incomplete scans keep the last complete results; 4K indicators require Enable 4K.',
  locale: 'Display Language',
  youtubeUrl: 'YouTube URL',
  youtubeUrlTip:
    'Base URL for YouTube videos if a self-hosted YouTube instance is used.',
  versionCheck: 'Version Check',
  versionCheckTip: 'Automatically check for new versions on GitHub.',
  validationUrl: 'You must provide a valid URL',
  playlistIntegrations: 'Playlist Integrations',
  playlistIntegrationsDescription:
    'Configure the provider credentials used when users import playlists into SeerrNG.',
  spotifyClientId: 'Spotify Client ID',
  spotifyClientIdTip:
    'Create an application in the Spotify Developer Dashboard and copy its client ID.',
  spotifyClientSecret: 'Spotify Client Secret',
  spotifyClientSecretTip:
    'The Spotify client secret is stored in SeerrNG and never shown in full after saving.',
  youtubeApiKey: 'YouTube Data API Key',
  youtubeApiKeyTip:
    'A Google YouTube Data API v3 key is required for public YouTube playlists.',
  comicsMetadata: 'Comics Metadata',
  comicsMetadataDescription:
    'Configure the metadata provider used to discover and request comics.',
  magazinesMetadata: 'Magazine Catalog',
  magazinesMetadataDescription:
    'Add public magazine discovery alongside titles tracked by LazyLibrarian.',
  googleBooksApiKey: 'Google Books API Key',
  googleBooksApiKeyTip:
    'A Google Books API key enables searches of the public magazine catalog.',
  downloadCopies: 'Download Copies',
  downloadCopiesDescription:
    'Allow SeerrNG to serve imported files through Request Status. Path mappings connect a manager-reported library path to a read-only path mounted inside SeerrNG.',
  downloadPathMappings: 'Library Path Mappings',
  downloadPathMappingsTip:
    'Enter a JSON array. Each mapping has serviceType, optional serviceId, remoteRoot, and localRoot. Use narrow library roots; SeerrNG only offers files that resolve inside a mapped root.',
  // Escape the JSON braces so ICU renders the sample literally.
  downloadPathMappingsExample:
    '[\n  \'{\'\n    "serviceType": "radarr",\n    "serviceId": 1,\n    "remoteRoot": "/movies",\n    "localRoot": "/mnt/media/movies"\n  \'}\'\n]',
  downloadPathMappingsJsonError:
    'Enter a JSON array with at most 100 path mappings.',
  validationDownloadPathMappingsJson:
    'Enter a JSON array with at most 100 path mappings.',
  comicVineApiKey: 'ComicVine API Key',
  comicVineApiKeyTip:
    'A free ComicVine API key is required for comic discovery and requests.',
  metronToken: 'Metron API Token',
  metronTokenTip:
    'Optional. Metron searches comics when ComicVine search fails. Comic details still require ComicVine.',
  moreInterfaceOptions: 'More interface options',
  moreContentOptions: 'More content options',
  moreAvailabilityOptions: 'More availability options',
  moreStreamingRequestOptions: 'More streaming request options',
  moreBlocklistFilters: 'More blocklist filters',
  moreRequestRules: 'More request rules',
  moreIntegrationSettings: 'More integrations and library settings',
});

const SettingsMain = () => {
  const { addToast } = useToasts();
  const { user: currentUser, hasPermission: userHasPermission } = useUser();
  const { compact: compactSettings } = useSettingsDisplay();
  const upstream = useUpstreamTheme();
  const compact = upstream ? false : compactSettings;
  const intl = useIntl();
  const { setLocale } = useLocale();
  const {
    data,
    error,
    mutate: revalidate,
  } = useSWR<MainSettings>('/api/v1/settings/main');
  const { data: userData } = useSWR<UserSettingsGeneralResponse>(
    currentUser ? `/api/v1/user/${currentUser.id}/settings/main` : null
  );

  const MainSettingsSchema = Yup.object().shape({
    applicationTitle: Yup.string().required(
      intl.formatMessage(messages.validationApplicationTitle)
    ),
    applicationUrl: Yup.string()
      .test(
        'valid-url',
        intl.formatMessage(messages.validationApplicationUrl),
        isValidURL
      )
      .test(
        'no-trailing-slash',
        intl.formatMessage(messages.validationApplicationUrlTrailingSlash),
        (value) => !value || !value.endsWith('/')
      ),
    blocklistedTagsLimit: Yup.number()
      .test(
        'positive',
        'Number must be greater than 0.',
        (value) => (value ?? 0) >= 0
      )
      .test(
        'lte-250',
        'Number must be less than or equal to 250.',
        (value) => (value ?? 0) <= 250
      ),
    youtubeUrl: Yup.string().url(intl.formatMessage(messages.validationUrl)),
    downloadPathMappingsJson: Yup.string().test(
      'download-path-mappings-json',
      intl.formatMessage(messages.validationDownloadPathMappingsJson),
      (value) => {
        try {
          const parsed = JSON.parse(value || '[]');
          return Array.isArray(parsed) && parsed.length <= 100;
        } catch {
          return false;
        }
      }
    ),
    streamingRequestPolicy: Yup.object().shape({
      enabled: Yup.boolean().required(),
      condition: Yup.string().oneOf(['available', 'unavailable']).required(),
      action: Yup.string().oneOf(['reject', 'pending', 'approve']).required(),
      rejectionMessage: Yup.string().max(1000),
      allowUserOverride: Yup.boolean().required(),
    }),
  });

  const regenerate = async () => {
    try {
      await axios.post('/api/v1/settings/main/regenerate');

      revalidate();
      addToast(intl.formatMessage(messages.toastApiKeySuccess), {
        autoDismiss: true,
        appearance: 'success',
      });
    } catch {
      addToast(intl.formatMessage(messages.toastApiKeyFailure), {
        autoDismiss: true,
        appearance: 'error',
      });
    }
  };

  if (!data) {
    return (
      <SettingsLoadState failed={Boolean(error)} onRetry={() => revalidate()} />
    );
  }

  return (
    <>
      <PageTitle
        title={[
          intl.formatMessage(messages.general),
          intl.formatMessage(globalMessages.settings),
        ]}
      />
      {upstream && (
        <div className="mb-6">
          <h3 className="heading">
            {intl.formatMessage(messages.generalsettings)}
          </h3>
          <p className="description">
            {intl.formatMessage(messages.generalsettingsDescription)}
          </p>
        </div>
      )}
      <Formik
        initialValues={{
          applicationTitle: data?.applicationTitle,
          applicationUrl: data?.applicationUrl,
          defaultFrontend: data.defaultFrontend ?? 'native',
          defaultInterfaceTheme: data.defaultInterfaceTheme ?? 'seerrOrig',
          enforceDefaultFrontend: data.enforceDefaultFrontend ?? false,
          lockLumenForNonAdmins: data.lockLumenForNonAdmins ?? false,
          lumenPublicUrl: data.lumenPublicUrl ?? '',
          hideAvailable: data?.hideAvailable,
          otherUsersAvailability:
            data?.otherUsersAvailability ?? OtherUserAvailabilityMode.SHOW,
          hideBlocklisted: data?.hideBlocklisted,
          hideRequested: data?.hideRequested ?? false,
          locale: data?.locale ?? 'en',
          discoverRegion: data?.discoverRegion,
          originalLanguage: data?.originalLanguage,
          streamingRegion: data?.streamingRegion || 'US',
          streamingRequestPolicy: {
            ...DEFAULT_STREAMING_REQUEST_POLICY,
            ...data?.streamingRequestPolicy,
          },
          blocklistRegion: data?.blocklistRegion || '',
          blocklistLanguage: data?.blocklistLanguage || '',
          blocklistedTags: data?.blocklistedTags,
          blocklistedGenresMovie: data?.blocklistedGenresMovie ?? '',
          blocklistedGenresTv: data?.blocklistedGenresTv ?? '',
          blocklistedTagsLimit: data?.blocklistedTagsLimit ?? 50,
          partialRequestsEnabled: data?.partialRequestsEnabled,
          enable4k: data?.enable4k ?? true,
          tvSeasonWatchGateEnabled: data?.tvSeasonWatchGateEnabled ?? false,
          personMovieBulkRequestsEnabled:
            data?.personMovieBulkRequestsEnabled ?? false,
          enableSpecialEpisodes: data?.enableSpecialEpisodes,
          trackEpisodeAvailability: data?.trackEpisodeAvailability ?? false,
          cacheImages: data?.cacheImages,
          includeAdult: data?.includeAdult ?? false,
          youtubeUrl: data?.youtubeUrl,
          versionCheck: data?.versionCheck,
          spotifyClientId: data?.spotifyClientId ?? '',
          spotifyClientSecret: data?.spotifyClientSecret ?? '',
          youtubeApiKey: data?.youtubeApiKey ?? '',
          comicVineApiKey: data?.comicVineApiKey ?? '',
          metronToken: data?.metronToken ?? '',
          googleBooksApiKey: data?.googleBooksApiKey ?? '',
          downloadPathMappingsJson: JSON.stringify(
            data?.downloadPathMappings ?? [],
            null,
            2
          ),
        }}
        enableReinitialize
        validationSchema={MainSettingsSchema}
        onSubmit={async (values, { resetForm }) => {
          try {
            await axios.post('/api/v1/settings/main', {
              applicationTitle: values.applicationTitle,
              applicationUrl: values.applicationUrl,
              defaultFrontend: values.defaultFrontend,
              defaultInterfaceTheme: values.defaultInterfaceTheme,
              enforceDefaultFrontend: values.enforceDefaultFrontend,
              lockLumenForNonAdmins:
                values.defaultFrontend === 'lumen' &&
                values.lockLumenForNonAdmins,
              lumenPublicUrl: values.lumenPublicUrl,
              hideAvailable: values.hideAvailable,
              otherUsersAvailability: values.otherUsersAvailability,
              hideBlocklisted: values.hideBlocklisted,
              hideRequested: values.hideRequested,
              locale: values.locale,
              discoverRegion: values.discoverRegion,
              streamingRegion: values.streamingRegion,
              streamingRequestPolicy: values.streamingRequestPolicy,
              originalLanguage: values.originalLanguage,
              blocklistRegion: values.blocklistRegion,
              blocklistLanguage: values.blocklistLanguage,
              blocklistedTags: values.blocklistedTags,
              blocklistedGenresMovie: values.blocklistedGenresMovie,
              blocklistedGenresTv: values.blocklistedGenresTv,
              blocklistedTagsLimit: values.blocklistedTagsLimit,
              partialRequestsEnabled: values.partialRequestsEnabled,
              enable4k: values.enable4k,
              tvSeasonWatchGateEnabled: values.tvSeasonWatchGateEnabled,
              personMovieBulkRequestsEnabled:
                values.personMovieBulkRequestsEnabled,
              enableSpecialEpisodes: values.enableSpecialEpisodes,
              trackEpisodeAvailability: values.trackEpisodeAvailability,
              cacheImages: values.cacheImages,
              includeAdult: values.includeAdult,
              youtubeUrl: values.youtubeUrl,
              versionCheck: values?.versionCheck,
              spotifyClientId: values.spotifyClientId,
              spotifyClientSecret: values.spotifyClientSecret,
              youtubeApiKey: values.youtubeApiKey,
              comicVineApiKey: values.comicVineApiKey,
              metronToken: values.metronToken,
              googleBooksApiKey: values.googleBooksApiKey,
              downloadPathMappings: JSON.parse(
                values.downloadPathMappingsJson || '[]'
              ),
            });
            resetForm({ values });
            void revalidate();
            mutate('/api/v1/settings/public');
            mutate('/api/v1/status?checkUpdateAvailable=false');

            if (setLocale) {
              setLocale(
                (userData?.locale
                  ? userData.locale
                  : values.locale) as AvailableLocale
              );
            }

            addToast(intl.formatMessage(messages.toastSettingsSuccess), {
              autoDismiss: true,
              appearance: 'success',
            });
          } catch {
            addToast(intl.formatMessage(messages.toastSettingsFailure), {
              autoDismiss: true,
              appearance: 'error',
            });
          }
        }}
      >
        {({
          errors,
          touched,
          isSubmitting,
          dirty,
          isValid,
          values,
          setFieldValue,
        }) => {
          const cacheImagesRow = (
            <SettingsFormRow
              htmlFor="cacheImages"
              label={intl.formatMessage(messages.cacheImages)}
              description={intl.formatMessage(messages.cacheImagesTip)}
              badge={<SettingsBadge badgeType="experimental" />}
              labelClassName="checkbox-label"
            >
              <SettingsField
                type="checkbox"
                id="cacheImages"
                name="cacheImages"
                onChange={() => {
                  setFieldValue('cacheImages', !values.cacheImages);
                }}
              />
            </SettingsFormRow>
          );
          const versionCheckRow = (
            <SettingsFormRow
              htmlFor="versionCheck"
              label={intl.formatMessage(messages.versionCheck)}
              description={intl.formatMessage(messages.versionCheckTip)}
            >
              <Field
                type="checkbox"
                id="versionCheck"
                name="versionCheck"
                onChange={() => {
                  setFieldValue('versionCheck', !values.versionCheck);
                }}
              />
            </SettingsFormRow>
          );
          return (
            <Form
              className={
                upstream ? 'section settings-page-form' : 'settings-page-form'
              }
              data-testid="settings-main-form"
              data-settings-dirty={dirty}
              data-settings-submitting={isSubmitting}
            >
              <section
                className={
                  upstream
                    ? 'upstream-settings-main-group'
                    : 'app-card-sub settings-group-card'
                }
              >
                {!upstream && (
                  <>
                    <h3 className="settings-group-heading">
                      {intl.formatMessage(messages.generalsettings)}
                    </h3>
                    <SettingsHelp className="settings-group-description">
                      {intl.formatMessage(messages.generalsettingsDescription)}
                    </SettingsHelp>
                  </>
                )}
                <div
                  className={
                    upstream
                      ? 'upstream-settings-main-content'
                      : 'settings-group-content'
                  }
                >
                  {userHasPermission(Permission.ADMIN) && (
                    <div className="form-row">
                      <label htmlFor="apiKey" className="text-label">
                        {intl.formatMessage(messages.apikey)}
                      </label>
                      <div className="form-input-area">
                        <div className="form-input-field">
                          <SensitiveInput
                            type="text"
                            id="apiKey"
                            className="rounded-s-only"
                            value={data?.apiKey}
                            readOnly
                          />
                          <CopyButton
                            textToCopy={data?.apiKey ?? ''}
                            toastMessage={intl.formatMessage(
                              messages.apikeyCopied
                            )}
                            key={data?.apiKey}
                          />
                          <button
                            onClick={(e) => {
                              e.preventDefault();
                              regenerate();
                            }}
                            aria-label={intl.formatMessage(
                              messages.regenerateApiKey
                            )}
                            className="input-action"
                            type="button"
                          >
                            <ArrowPathIcon />
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                  <div className="form-row">
                    <label htmlFor="applicationTitle" className="text-label">
                      {intl.formatMessage(messages.applicationTitle)}
                    </label>
                    <div className="form-input-area">
                      <div className="form-input-field">
                        <Field
                          id="applicationTitle"
                          name="applicationTitle"
                          type="text"
                        />
                      </div>
                      {errors.applicationTitle &&
                        touched.applicationTitle &&
                        typeof errors.applicationTitle === 'string' && (
                          <div className="error">{errors.applicationTitle}</div>
                        )}
                    </div>
                  </div>
                  <div className="form-row">
                    <label htmlFor="applicationUrl" className="text-label">
                      {intl.formatMessage(messages.applicationurl)}
                    </label>
                    <div className="form-input-area">
                      <div className="form-input-field">
                        <Field
                          id="applicationUrl"
                          name="applicationUrl"
                          type="text"
                          inputMode="url"
                        />
                      </div>
                      {errors.applicationUrl &&
                        touched.applicationUrl &&
                        typeof errors.applicationUrl === 'string' && (
                          <div className="error">{errors.applicationUrl}</div>
                        )}
                    </div>
                  </div>
                  <div className="form-row">
                    <label
                      htmlFor="defaultInterfaceTheme"
                      className="text-label"
                    >
                      {intl.formatMessage(messages.defaultDesign)}
                    </label>
                    <div className="form-input-area">
                      <div className="form-input-field">
                        <Field
                          as="select"
                          id="defaultInterfaceTheme"
                          name="defaultInterfaceTheme"
                        >
                          <option value="seerrOrig">Seerr</option>
                          <option value="seerrNGJ">SeerrNGJ</option>
                          <option value="persiusNG">PersiusNG</option>
                        </Field>
                      </div>
                      <p className="settings-form-row-description">
                        {intl.formatMessage(messages.defaultDesignHelp)}
                      </p>
                    </div>
                  </div>
                  <details
                    open={!upstream}
                    className={upstream ? 'mt-3' : undefined}
                  >
                    {upstream && (
                      <summary className="cursor-pointer text-sm font-medium text-gray-300">
                        {intl.formatMessage(messages.moreInterfaceOptions)}
                      </summary>
                    )}
                    <div className="form-row">
                      <label htmlFor="defaultFrontend" className="text-label">
                        {intl.formatMessage(messages.defaultInterface)}
                      </label>
                      <div className="form-input-area">
                        <div className="form-input-field">
                          <Field
                            as="select"
                            id="defaultFrontend"
                            name="defaultFrontend"
                          >
                            <option value="native">
                              {intl.formatMessage(messages.fullInterface)}
                            </option>
                            <option value="lumen">
                              {intl.formatMessage(messages.includedLumen)}
                            </option>
                            <option value="external">
                              {intl.formatMessage(messages.configuredLumen)}
                            </option>
                          </Field>
                        </div>
                        <p className="settings-form-row-description">
                          {intl.formatMessage(messages.defaultInterfaceHelp)}
                        </p>
                        <a href="/?interface=default">
                          {intl.formatMessage(messages.openSavedInterface)}
                        </a>
                      </div>
                    </div>
                    <SettingsFormRow
                      htmlFor="enforceDefaultFrontend"
                      label={intl.formatMessage(
                        messages.enforceDefaultInterface
                      )}
                      description={intl.formatMessage(
                        messages.enforceDefaultInterfaceHelp
                      )}
                      labelClassName="checkbox-label"
                    >
                      <SettingsField
                        type="checkbox"
                        id="enforceDefaultFrontend"
                        name="enforceDefaultFrontend"
                        onChange={() => {
                          setFieldValue(
                            'enforceDefaultFrontend',
                            !values.enforceDefaultFrontend
                          );
                        }}
                      />
                    </SettingsFormRow>
                    {values.defaultFrontend === 'lumen' && (
                      <SettingsFormRow
                        htmlFor="lockLumenForNonAdmins"
                        label={intl.formatMessage(
                          messages.lockLumenForNonAdmins
                        )}
                        description={intl.formatMessage(
                          messages.lockLumenForNonAdminsHelp
                        )}
                        labelClassName="checkbox-label"
                      >
                        <SettingsField
                          type="checkbox"
                          id="lockLumenForNonAdmins"
                          name="lockLumenForNonAdmins"
                          onChange={() => {
                            setFieldValue(
                              'lockLumenForNonAdmins',
                              !values.lockLumenForNonAdmins
                            );
                          }}
                        />
                      </SettingsFormRow>
                    )}
                    {values.defaultFrontend === 'external' && (
                      <div className="form-row">
                        <label htmlFor="lumenPublicUrl" className="text-label">
                          {intl.formatMessage(messages.lumenAddress)}
                        </label>
                        <div className="form-input-area">
                          <div className="form-input-field">
                            <Field
                              id="lumenPublicUrl"
                              name="lumenPublicUrl"
                              type="url"
                              required
                            />
                          </div>
                          <p className="settings-form-row-description">
                            {intl.formatMessage(messages.lumenAddressHelp)}
                          </p>
                        </div>
                      </div>
                    )}
                  </details>
                  {!compact && cacheImagesRow}
                  <div className="form-row">
                    <label htmlFor="locale" className="text-label">
                      {intl.formatMessage(messages.locale)}
                    </label>
                    <div className="form-input-area">
                      <div className="form-input-field">
                        <Field as="select" id="locale" name="locale">
                          {(
                            Object.keys(
                              availableLanguages
                            ) as (keyof typeof availableLanguages)[]
                          ).map((key) => (
                            <option
                              key={key}
                              value={availableLanguages[key].code}
                              lang={availableLanguages[key].code}
                            >
                              {availableLanguages[key].display}
                            </option>
                          ))}
                        </Field>
                      </div>
                    </div>
                  </div>
                  <details
                    open={!upstream}
                    className={upstream ? 'mt-3' : undefined}
                  >
                    {upstream && (
                      <summary className="cursor-pointer text-sm font-medium text-gray-300">
                        {intl.formatMessage(messages.moreContentOptions)}
                      </summary>
                    )}
                    <SettingsFormRow
                      htmlFor="includeAdult"
                      label={intl.formatMessage(messages.includeAdult)}
                      description={intl.formatMessage(messages.includeAdultTip)}
                      labelClassName="checkbox-label"
                    >
                      <SettingsField
                        type="checkbox"
                        id="includeAdult"
                        name="includeAdult"
                        onChange={() => {
                          setFieldValue('includeAdult', !values.includeAdult);
                        }}
                      />
                    </SettingsFormRow>
                  </details>
                  <SettingsGroup
                    inline
                    title={intl.formatMessage(messages.regionalGroup)}
                    configured={true}
                    fields={[
                      'discoverRegion',
                      'originalLanguage',
                      'streamingRegion',
                    ]}
                  >
                    <SettingsFormRow
                      htmlFor="discoverRegion"
                      label={intl.formatMessage(messages.discoverRegion)}
                      description={intl.formatMessage(
                        messages.discoverRegionTip
                      )}
                    >
                      <div className="form-input-field">
                        <RegionSelector
                          value={values.discoverRegion ?? ''}
                          name="discoverRegion"
                          onChange={setFieldValue}
                        />
                      </div>
                    </SettingsFormRow>
                    <SettingsFormRow
                      htmlFor="originalLanguage"
                      label={intl.formatMessage(messages.originallanguage)}
                      description={intl.formatMessage(
                        messages.originallanguageTip
                      )}
                    >
                      <div className="form-input-field">
                        <LanguageSelector
                          setFieldValue={setFieldValue}
                          value={values.originalLanguage}
                          fieldName="originalLanguage"
                        />
                      </div>
                    </SettingsFormRow>
                    <SettingsFormRow
                      htmlFor="streamingRegion"
                      label={intl.formatMessage(messages.streamingRegion)}
                      description={intl.formatMessage(
                        messages.streamingRegionTip
                      )}
                    >
                      <div className="form-input-field">
                        <RegionSelector
                          value={values.streamingRegion}
                          name="streamingRegion"
                          onChange={setFieldValue}
                          regionType="streaming"
                          disableAll
                        />
                      </div>
                    </SettingsFormRow>
                  </SettingsGroup>
                  <details
                    open={!upstream}
                    className={upstream ? 'mt-3' : undefined}
                  >
                    {upstream && (
                      <summary className="cursor-pointer text-sm font-medium text-gray-300">
                        {intl.formatMessage(
                          messages.moreStreamingRequestOptions
                        )}
                      </summary>
                    )}
                    <SettingsFormRow
                      htmlFor="streamingRequestPolicy.enabled"
                      label={intl.formatMessage(messages.streamingPolicy)}
                      description={intl.formatMessage(
                        messages.streamingPolicyTip
                      )}
                      labelClassName="checkbox-label"
                    >
                      <SettingsField
                        type="checkbox"
                        id="streamingRequestPolicy.enabled"
                        name="streamingRequestPolicy.enabled"
                        onChange={() => {
                          setFieldValue(
                            'streamingRequestPolicy.enabled',
                            !values.streamingRequestPolicy.enabled
                          );
                        }}
                      />
                    </SettingsFormRow>
                    {values.streamingRequestPolicy.enabled && (
                      <>
                        <SettingsFormRow
                          htmlFor="streamingRequestPolicy.condition"
                          label={intl.formatMessage(
                            messages.streamingPolicyCondition
                          )}
                        >
                          <div className="form-input-field">
                            <Field
                              as="select"
                              id="streamingRequestPolicy.condition"
                              name="streamingRequestPolicy.condition"
                            >
                              <option value="available">
                                {intl.formatMessage(
                                  messages.streamingPolicyAvailable
                                )}
                              </option>
                              <option value="unavailable">
                                {intl.formatMessage(
                                  messages.streamingPolicyUnavailable
                                )}
                              </option>
                            </Field>
                          </div>
                        </SettingsFormRow>
                        <SettingsFormRow
                          htmlFor="streamingRequestPolicy.action"
                          label={intl.formatMessage(
                            messages.streamingPolicyAction
                          )}
                        >
                          <div className="form-input-field">
                            <Field
                              as="select"
                              id="streamingRequestPolicy.action"
                              name="streamingRequestPolicy.action"
                            >
                              <option value="reject">
                                {intl.formatMessage(
                                  messages.streamingPolicyReject
                                )}
                              </option>
                              <option value="pending">
                                {intl.formatMessage(
                                  messages.streamingPolicyPending
                                )}
                              </option>
                              <option value="approve">
                                {intl.formatMessage(
                                  messages.streamingPolicyApprove
                                )}
                              </option>
                            </Field>
                          </div>
                        </SettingsFormRow>
                        {values.streamingRequestPolicy.action === 'reject' && (
                          <>
                            <SettingsFormRow
                              htmlFor="streamingRequestPolicy.rejectionMessage"
                              label={intl.formatMessage(
                                messages.streamingPolicyMessage
                              )}
                              description={intl.formatMessage(
                                messages.streamingPolicyMessageTip
                              )}
                            >
                              <Field
                                as="textarea"
                                id="streamingRequestPolicy.rejectionMessage"
                                name="streamingRequestPolicy.rejectionMessage"
                                maxLength={1000}
                                rows={3}
                              />
                            </SettingsFormRow>
                            <SettingsFormRow
                              htmlFor="streamingRequestPolicy.allowUserOverride"
                              label={intl.formatMessage(
                                messages.streamingPolicyAllowOverride
                              )}
                              description={intl.formatMessage(
                                messages.streamingPolicyAllowOverrideTip
                              )}
                              labelClassName="checkbox-label"
                            >
                              <SettingsField
                                type="checkbox"
                                id="streamingRequestPolicy.allowUserOverride"
                                name="streamingRequestPolicy.allowUserOverride"
                                onChange={() => {
                                  setFieldValue(
                                    'streamingRequestPolicy.allowUserOverride',
                                    !values.streamingRequestPolicy
                                      .allowUserOverride
                                  );
                                }}
                              />
                            </SettingsFormRow>
                          </>
                        )}
                      </>
                    )}
                  </details>
                  <SettingsGroup
                    inline
                    title={intl.formatMessage(messages.blocklistGroup)}
                    configured={true}
                    fields={[
                      'blocklistRegion',
                      'blocklistLanguage',
                      'blocklistedTags',
                      'blocklistedGenresMovie',
                      'blocklistedGenresTv',
                      'blocklistedTagsLimit',
                    ]}
                  >
                    <SettingsFormRow
                      htmlFor="blocklistRegion"
                      label={intl.formatMessage(messages.blocklistRegion)}
                      description={intl.formatMessage(
                        messages.blocklistRegionTip
                      )}
                    >
                      <div className="form-input-field">
                        <RegionSelector
                          value={values.blocklistRegion}
                          name="blocklistRegion"
                          onChange={setFieldValue}
                          regionType="discover"
                        />
                      </div>
                    </SettingsFormRow>
                    <SettingsFormRow
                      htmlFor="blocklistLanguage"
                      label={intl.formatMessage(messages.blocklistLanguage)}
                      description={intl.formatMessage(
                        messages.blocklistLanguageTip
                      )}
                    >
                      <div className="form-input-field">
                        <LanguageSelector
                          setFieldValue={setFieldValue}
                          serverValue={data?.blocklistLanguage}
                          value={values.blocklistLanguage}
                          fieldName="blocklistLanguage"
                        />
                      </div>
                    </SettingsFormRow>
                    <SettingsFormRow
                      htmlFor="blocklistedTags"
                      label={intl.formatMessage(messages.blocklistedTags)}
                      description={intl.formatMessage(
                        messages.blocklistedTagsTip
                      )}
                    >
                      <div className="form-input-field">
                        <BlocklistedTagsSelector
                          defaultValue={values.blocklistedTags}
                        />
                      </div>
                    </SettingsFormRow>
                    <details
                      open={!upstream}
                      className={upstream ? 'mt-3' : undefined}
                    >
                      {upstream && (
                        <summary className="cursor-pointer text-sm font-medium text-gray-300">
                          {intl.formatMessage(messages.moreBlocklistFilters)}
                        </summary>
                      )}
                      <SettingsFormRow
                        htmlFor="blocklistedGenresMovie"
                        label={intl.formatMessage(
                          messages.blocklistedGenresMovie
                        )}
                        description={intl.formatMessage(
                          messages.blocklistedGenresMovieTip
                        )}
                      >
                        <div className="form-input-field">
                          <GenreSelector
                            type="movie"
                            inputId="blocklistedGenresMovie"
                            isMulti
                            defaultValue={values.blocklistedGenresMovie}
                            onChange={(genres) =>
                              setFieldValue(
                                'blocklistedGenresMovie',
                                (genres ?? [])
                                  .map((genre) => genre.value)
                                  .join(',')
                              )
                            }
                          />
                        </div>
                      </SettingsFormRow>
                      <SettingsFormRow
                        htmlFor="blocklistedGenresTv"
                        label={intl.formatMessage(messages.blocklistedGenresTv)}
                        description={intl.formatMessage(
                          messages.blocklistedGenresTvTip
                        )}
                      >
                        <div className="form-input-field">
                          <GenreSelector
                            type="tv"
                            inputId="blocklistedGenresTv"
                            isMulti
                            defaultValue={values.blocklistedGenresTv}
                            onChange={(genres) =>
                              setFieldValue(
                                'blocklistedGenresTv',
                                (genres ?? [])
                                  .map((genre) => genre.value)
                                  .join(',')
                              )
                            }
                          />
                        </div>
                      </SettingsFormRow>
                    </details>
                    <SettingsFormRow
                      htmlFor="blocklistedTagsLimit"
                      label={intl.formatMessage(messages.blocklistedTagsLimit)}
                      description={intl.formatMessage(
                        messages.blocklistedTagsLimitTip
                      )}
                      badge={<SettingsBadge badgeType="advanced" />}
                    >
                      <SettingsField
                        id="blocklistedTagsLimit"
                        name="blocklistedTagsLimit"
                        type="text"
                        inputMode="numeric"
                        className="short"
                        placeholder="50"
                      />
                      {errors.blocklistedTagsLimit &&
                        touched.blocklistedTagsLimit &&
                        typeof errors.blocklistedTagsLimit === 'string' && (
                          <div className="error">
                            {errors.blocklistedTagsLimit}
                          </div>
                        )}
                    </SettingsFormRow>
                  </SettingsGroup>
                  <SettingsFormRow
                    htmlFor="hideAvailable"
                    label={intl.formatMessage(messages.hideAvailable)}
                    description={intl.formatMessage(messages.hideAvailableTip)}
                    badge={<SettingsBadge badgeType="experimental" />}
                    labelClassName="checkbox-label"
                  >
                    <SettingsField
                      type="checkbox"
                      id="hideAvailable"
                      name="hideAvailable"
                      onChange={() => {
                        setFieldValue('hideAvailable', !values.hideAvailable);
                      }}
                    />
                  </SettingsFormRow>
                  <details
                    open={!upstream}
                    className={upstream ? 'mt-3' : undefined}
                  >
                    {upstream && (
                      <summary className="cursor-pointer text-sm font-medium text-gray-300">
                        {intl.formatMessage(messages.moreAvailabilityOptions)}
                      </summary>
                    )}
                    <SettingsFormRow
                      htmlFor="otherUsersAvailability"
                      label={intl.formatMessage(
                        messages.otherUsersAvailability
                      )}
                      description={intl.formatMessage(
                        messages.otherUsersAvailabilityTip
                      )}
                    >
                      <div className="form-input-field">
                        <Field
                          as="select"
                          id="otherUsersAvailability"
                          name="otherUsersAvailability"
                          data-testid="other-users-availability-setting"
                        >
                          <option value={OtherUserAvailabilityMode.SHOW}>
                            {intl.formatMessage(
                              messages.otherUsersAvailabilityShow
                            )}
                          </option>
                          <option value={OtherUserAvailabilityMode.DISTINGUISH}>
                            {intl.formatMessage(
                              messages.otherUsersAvailabilityDistinguish
                            )}
                          </option>
                          <option value={OtherUserAvailabilityMode.HIDE}>
                            {intl.formatMessage(
                              messages.otherUsersAvailabilityHide
                            )}
                          </option>
                        </Field>
                      </div>
                    </SettingsFormRow>
                  </details>
                  <SettingsFormRow
                    htmlFor="hideBlocklisted"
                    label={intl.formatMessage(messages.hideBlocklisted)}
                    description={intl.formatMessage(
                      messages.hideBlocklistedTip
                    )}
                    labelClassName="checkbox-label"
                  >
                    <SettingsField
                      type="checkbox"
                      id="hideBlocklisted"
                      name="hideBlocklisted"
                      onChange={() => {
                        setFieldValue(
                          'hideBlocklisted',
                          !values.hideBlocklisted
                        );
                      }}
                    />
                  </SettingsFormRow>
                  {upstream && (
                    <SettingsFormRow
                      htmlFor="hideRequested"
                      label={intl.formatMessage(messages.hideRequested)}
                      description={intl.formatMessage(
                        messages.hideRequestedTip
                      )}
                      labelClassName="checkbox-label"
                    >
                      <SettingsField
                        type="checkbox"
                        id="hideRequested"
                        name="hideRequested"
                        onChange={() => {
                          setFieldValue('hideRequested', !values.hideRequested);
                        }}
                      />
                    </SettingsFormRow>
                  )}
                  <SettingsGroup
                    inline
                    title={intl.formatMessage(messages.requestsGroup)}
                    configured={true}
                    fields={[
                      'enable4k',
                      'partialRequestsEnabled',
                      'tvSeasonWatchGateEnabled',
                      'personMovieBulkRequestsEnabled',
                      'enableSpecialEpisodes',
                      'trackEpisodeAvailability',
                    ]}
                  >
                    <div className="form-row">
                      <label
                        htmlFor="partialRequestsEnabled"
                        className="checkbox-label"
                      >
                        <span className="me-2">
                          {intl.formatMessage(messages.partialRequestsEnabled)}
                        </span>
                      </label>
                      <div className="form-input-area">
                        <SettingsField
                          type="checkbox"
                          id="partialRequestsEnabled"
                          name="partialRequestsEnabled"
                          onChange={() => {
                            setFieldValue(
                              'partialRequestsEnabled',
                              !values.partialRequestsEnabled
                            );
                          }}
                        />
                      </div>
                    </div>
                    <SettingsFormRow
                      htmlFor="enableSpecialEpisodes"
                      label={intl.formatMessage(messages.enableSpecialEpisodes)}
                      labelClassName="checkbox-label"
                    >
                      <SettingsField
                        type="checkbox"
                        id="enableSpecialEpisodes"
                        name="enableSpecialEpisodes"
                        onChange={() => {
                          setFieldValue(
                            'enableSpecialEpisodes',
                            !values.enableSpecialEpisodes
                          );
                        }}
                      />
                    </SettingsFormRow>
                    <details
                      open={!upstream}
                      className={upstream ? 'mt-3' : undefined}
                    >
                      {upstream && (
                        <summary className="cursor-pointer text-sm font-medium text-gray-300">
                          {intl.formatMessage(messages.moreRequestRules)}
                        </summary>
                      )}
                      <SettingsFormRow
                        htmlFor="enable4k"
                        label={intl.formatMessage(messages.enable4k)}
                        description={intl.formatMessage(messages.enable4kTip)}
                        labelClassName="checkbox-label"
                      >
                        <SettingsField
                          type="checkbox"
                          id="enable4k"
                          name="enable4k"
                          onChange={() => {
                            setFieldValue('enable4k', !values.enable4k);
                          }}
                        />
                      </SettingsFormRow>
                      <SettingsFormRow
                        htmlFor="tvSeasonWatchGateEnabled"
                        label={intl.formatMessage(
                          messages.tvSeasonWatchGateEnabled
                        )}
                        description={intl.formatMessage(
                          messages.tvSeasonWatchGateEnabledTip
                        )}
                        labelClassName="checkbox-label"
                      >
                        <SettingsField
                          type="checkbox"
                          id="tvSeasonWatchGateEnabled"
                          name="tvSeasonWatchGateEnabled"
                          onChange={() => {
                            setFieldValue(
                              'tvSeasonWatchGateEnabled',
                              !values.tvSeasonWatchGateEnabled
                            );
                          }}
                        />
                      </SettingsFormRow>
                      <SettingsFormRow
                        htmlFor="personMovieBulkRequestsEnabled"
                        label={intl.formatMessage(
                          messages.personMovieBulkRequestsEnabled
                        )}
                        description={intl.formatMessage(
                          messages.personMovieBulkRequestsEnabledTip
                        )}
                        labelClassName="checkbox-label"
                      >
                        <SettingsField
                          type="checkbox"
                          id="personMovieBulkRequestsEnabled"
                          name="personMovieBulkRequestsEnabled"
                          onChange={() => {
                            setFieldValue(
                              'personMovieBulkRequestsEnabled',
                              !values.personMovieBulkRequestsEnabled
                            );
                          }}
                        />
                      </SettingsFormRow>
                      <SettingsFormRow
                        htmlFor="trackEpisodeAvailability"
                        label={intl.formatMessage(
                          messages.trackEpisodeAvailability
                        )}
                        description={intl.formatMessage(
                          messages.trackEpisodeAvailabilityTip
                        )}
                        labelClassName="checkbox-label"
                      >
                        <SettingsField
                          type="checkbox"
                          id="trackEpisodeAvailability"
                          name="trackEpisodeAvailability"
                          onChange={() => {
                            setFieldValue(
                              'trackEpisodeAvailability',
                              !values.trackEpisodeAvailability
                            );
                          }}
                        />
                      </SettingsFormRow>
                    </details>
                  </SettingsGroup>
                  <SettingsFormRow
                    htmlFor="youtubeUrl"
                    label={intl.formatMessage(messages.youtubeUrl)}
                    description={intl.formatMessage(messages.youtubeUrlTip)}
                  >
                    <div className="form-input-field">
                      <Field
                        id="youtubeUrl"
                        name="youtubeUrl"
                        type="text"
                        inputMode="url"
                      />
                    </div>
                    {errors.youtubeUrl &&
                      touched.youtubeUrl &&
                      typeof errors.youtubeUrl === 'string' && (
                        <div className="error">{errors.youtubeUrl}</div>
                      )}
                  </SettingsFormRow>
                  {compact ? (
                    <SettingsGroup
                      inline
                      title={intl.formatMessage(messages.maintenanceGroup)}
                      configured={true}
                      fields={['cacheImages', 'versionCheck']}
                    >
                      {cacheImagesRow}
                      {versionCheckRow}
                    </SettingsGroup>
                  ) : (
                    versionCheckRow
                  )}
                </div>
              </section>
              <details
                open={!upstream}
                className={upstream ? 'mt-4' : undefined}
              >
                {upstream && (
                  <summary className="cursor-pointer text-sm font-medium text-gray-300">
                    {intl.formatMessage(messages.moreIntegrationSettings)}
                  </summary>
                )}
                <SettingsGroup
                  title={intl.formatMessage(messages.playlistIntegrations)}
                  description={intl.formatMessage(
                    messages.playlistIntegrationsDescription
                  )}
                  configured={Boolean(
                    (data?.spotifyClientId && data?.spotifyClientSecret) ||
                    data?.youtubeApiKey
                  )}
                  fields={[
                    'spotifyClientId',
                    'spotifyClientSecret',
                    'youtubeApiKey',
                  ]}
                  className="app-card-sub settings-group-card"
                >
                  <SettingsFormRow
                    htmlFor="spotifyClientId"
                    label={
                      <a
                        href="https://developer.spotify.com/dashboard"
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {intl.formatMessage(messages.spotifyClientId)}
                      </a>
                    }
                    description={intl.formatMessage(
                      messages.spotifyClientIdTip
                    )}
                  >
                    <div className="form-input-field">
                      <Field
                        id="spotifyClientId"
                        name="spotifyClientId"
                        type="text"
                      />
                    </div>
                  </SettingsFormRow>
                  <SettingsFormRow
                    htmlFor="spotifyClientSecret"
                    label={
                      <a
                        href="https://developer.spotify.com/dashboard"
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {intl.formatMessage(messages.spotifyClientSecret)}
                      </a>
                    }
                    description={intl.formatMessage(
                      messages.spotifyClientSecretTip
                    )}
                  >
                    <div className="form-input-field">
                      <SensitiveInput
                        as="field"
                        id="spotifyClientSecret"
                        name="spotifyClientSecret"
                        type="text"
                        value={values.spotifyClientSecret}
                        onChange={(
                          event: React.ChangeEvent<HTMLInputElement>
                        ) =>
                          setFieldValue(
                            'spotifyClientSecret',
                            event.target.value
                          )
                        }
                      />
                    </div>
                  </SettingsFormRow>
                  <SettingsFormRow
                    htmlFor="youtubeApiKey"
                    label={
                      <a
                        href="https://developers.google.com/youtube/data/guides/authentication"
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {intl.formatMessage(messages.youtubeApiKey)}
                      </a>
                    }
                    description={intl.formatMessage(messages.youtubeApiKeyTip)}
                  >
                    <div className="form-input-field">
                      <SensitiveInput
                        as="field"
                        id="youtubeApiKey"
                        name="youtubeApiKey"
                        type="text"
                        value={values.youtubeApiKey}
                        onChange={(
                          event: React.ChangeEvent<HTMLInputElement>
                        ) => setFieldValue('youtubeApiKey', event.target.value)}
                      />
                    </div>
                  </SettingsFormRow>
                </SettingsGroup>
                <SettingsGroup
                  title={intl.formatMessage(messages.comicsMetadata)}
                  description={intl.formatMessage(
                    messages.comicsMetadataDescription
                  )}
                  configured={Boolean(
                    data?.comicVineApiKey || data?.metronToken
                  )}
                  fields={['comicVineApiKey', 'metronToken']}
                  className="app-card-sub settings-group-card"
                >
                  <SettingsFormRow
                    htmlFor="comicVineApiKey"
                    label={
                      <a
                        href="https://comicvine.gamespot.com/api/"
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {intl.formatMessage(messages.comicVineApiKey)}
                      </a>
                    }
                    description={intl.formatMessage(
                      messages.comicVineApiKeyTip
                    )}
                  >
                    <div className="form-input-field">
                      <SensitiveInput
                        as="field"
                        id="comicVineApiKey"
                        name="comicVineApiKey"
                        type="text"
                        value={values.comicVineApiKey}
                        onChange={(
                          event: React.ChangeEvent<HTMLInputElement>
                        ) =>
                          setFieldValue('comicVineApiKey', event.target.value)
                        }
                      />
                    </div>
                  </SettingsFormRow>
                  <SettingsFormRow
                    htmlFor="metronToken"
                    label={
                      <a
                        href="https://metron.cloud/accounts/tokens/"
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {intl.formatMessage(messages.metronToken)}
                      </a>
                    }
                    description={intl.formatMessage(messages.metronTokenTip)}
                  >
                    <div className="form-input-field">
                      <SensitiveInput
                        as="field"
                        id="metronToken"
                        name="metronToken"
                        type="text"
                        value={values.metronToken}
                        onChange={(
                          event: React.ChangeEvent<HTMLInputElement>
                        ) => setFieldValue('metronToken', event.target.value)}
                      />
                    </div>
                  </SettingsFormRow>
                </SettingsGroup>
                <SettingsGroup
                  title={intl.formatMessage(messages.magazinesMetadata)}
                  description={intl.formatMessage(
                    messages.magazinesMetadataDescription
                  )}
                  configured={Boolean(data?.googleBooksApiKey)}
                  fields={['googleBooksApiKey']}
                  className="settings-group-card"
                >
                  <SettingsFormRow
                    htmlFor="googleBooksApiKey"
                    label={
                      <a
                        href="https://developers.google.com/books/docs/v1/using#APIKey"
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {intl.formatMessage(messages.googleBooksApiKey)}
                      </a>
                    }
                    description={intl.formatMessage(
                      messages.googleBooksApiKeyTip
                    )}
                  >
                    <div className="form-input-field">
                      <SensitiveInput
                        as="field"
                        id="googleBooksApiKey"
                        name="googleBooksApiKey"
                        type="text"
                        value={values.googleBooksApiKey}
                        onChange={(
                          event: React.ChangeEvent<HTMLInputElement>
                        ) =>
                          setFieldValue('googleBooksApiKey', event.target.value)
                        }
                      />
                    </div>
                  </SettingsFormRow>
                </SettingsGroup>
                <SettingsGroup
                  title={intl.formatMessage(messages.downloadCopies)}
                  description={intl.formatMessage(
                    messages.downloadCopiesDescription
                  )}
                  configured={Boolean(data?.downloadPathMappings?.length)}
                  fields={['downloadPathMappingsJson']}
                  className="settings-group-card"
                >
                  <SettingsFormRow
                    htmlFor="downloadPathMappingsJson"
                    label={intl.formatMessage(messages.downloadPathMappings)}
                    description={intl.formatMessage(
                      messages.downloadPathMappingsTip
                    )}
                    badge={<SettingsBadge badgeType="advanced" />}
                  >
                    <div className="form-input-field">
                      <Field
                        as="textarea"
                        id="downloadPathMappingsJson"
                        name="downloadPathMappingsJson"
                        rows={8}
                        spellCheck={false}
                        placeholder={downloadPathMappingsExample}
                        className="w-full font-mono text-xs"
                      />
                    </div>
                    {errors.downloadPathMappingsJson &&
                      touched.downloadPathMappingsJson && (
                        <div className="error">
                          {intl.formatMessage(
                            messages.downloadPathMappingsJsonError
                          )}
                        </div>
                      )}
                  </SettingsFormRow>
                </SettingsGroup>
              </details>
              <div className="actions">
                <div className="flex justify-end">
                  <span className="ms-3 inline-flex rounded-md shadow-sm">
                    <Button
                      buttonType="primary"
                      type="submit"
                      disabled={isSubmitting || !isValid}
                    >
                      <ArrowDownOnSquareIcon />
                      <span>
                        {isSubmitting
                          ? intl.formatMessage(globalMessages.saving)
                          : intl.formatMessage(globalMessages.save)}
                      </span>
                    </Button>
                  </span>
                </div>
              </div>
            </Form>
          );
        }}
      </Formik>
    </>
  );
};

export default SettingsMain;
