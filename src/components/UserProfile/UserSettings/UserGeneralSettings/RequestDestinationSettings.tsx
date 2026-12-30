import defineMessages from '@app/utils/defineMessages';
import type { RequestDestinationServiceOption } from '@server/interfaces/api/serviceInterfaces';
import type {
  RequestDestinationDefaultKey,
  UserRequestDestinationDefaults,
} from '@server/interfaces/api/userSettingsInterfaces';
import { useMemo } from 'react';
import { useIntl } from 'react-intl';
import useSWR from 'swr';

const messages = defineMessages(
  'components.UserProfile.UserSettings.UserGeneralSettings.RequestDestinations',
  {
    title: 'Default Request Destinations',
    description:
      'Choose which connected service receives requests in each category. Other configured services remain available in request options.',
    useAutomatic: 'Use automatic service default',
    unavailable: 'Saved destination (not currently configured)',
    loading: 'Loading request destinations…',
    failed: 'Could not load request destinations.',
    noServices: 'No request services are configured.',
    movie: 'Movies · Standard',
    movie4k: 'Movies · 4K',
    tv: 'Series · Standard',
    tv4k: 'Series · 4K',
    music: 'Music',
    ebook: 'Books',
    audiobook: 'Audiobooks',
    comic: 'Comics',
    magazine: 'Magazines',
    sports: 'Sports',
    adult: 'Adult',
  }
);

const destinationKeys: RequestDestinationDefaultKey[] = [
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

const destinationId = (destination: {
  serviceType: string;
  serverId: number;
}) => `${destination.serviceType}:${destination.serverId}`;

const RequestDestinationSettings = ({
  canEdit,
  value,
  onChange,
}: {
  canEdit: boolean;
  value: UserRequestDestinationDefaults;
  onChange: (value: UserRequestDestinationDefaults) => void;
}) => {
  const intl = useIntl();
  const { data, error, isLoading } = useSWR<RequestDestinationServiceOption[]>(
    canEdit ? '/api/v1/service/request-destinations' : null
  );
  const grouped = useMemo(() => {
    const byKey = new Map<
      RequestDestinationDefaultKey,
      RequestDestinationServiceOption[]
    >();
    for (const option of data ?? []) {
      const options = byKey.get(option.key) ?? [];
      options.push(option);
      byKey.set(option.key, options);
    }
    return destinationKeys.flatMap((key) => {
      const options = byKey.get(key) ?? [];
      return options.length ? [{ key, options }] : [];
    });
  }, [data]);

  if (!canEdit) return null;

  const selectDestination = (
    key: RequestDestinationDefaultKey,
    selectedId: string
  ) => {
    const next = { ...value };
    const selected = (data ?? []).find(
      (option) => option.key === key && destinationId(option) === selectedId
    );
    if (!selected) {
      delete next[key];
    } else {
      next[key] = {
        serviceType: selected.serviceType,
        serverId: selected.serverId,
      };
    }
    onChange(next);
  };

  return (
    <>
      <div className="form-row">
        <label className="text-label">
          <span>{intl.formatMessage(messages.title)}</span>
          <span className="label-tip">
            {intl.formatMessage(messages.description)}
          </span>
        </label>
        <div className="form-input-area">
          {isLoading && <p>{intl.formatMessage(messages.loading)}</p>}
          {error && (
            <p role="status" className="label-tip">
              {intl.formatMessage(messages.failed)}
            </p>
          )}
          {!grouped.length && !isLoading && !error && (
            <p>{intl.formatMessage(messages.noServices)}</p>
          )}
        </div>
      </div>
      {grouped.map(({ key, options }) => {
        const preference = value[key];
        const selectedId = preference ? destinationId(preference) : '';
        const savedUnavailable =
          !!preference &&
          !options.some((option) => destinationId(option) === selectedId);
        return (
          <div className="form-row" key={key}>
            <label
              className="text-label"
              htmlFor={`request-destination-${key}`}
            >
              {intl.formatMessage(messages[key])}
            </label>
            <div className="form-input-field">
              <select
                id={`request-destination-${key}`}
                value={selectedId}
                onChange={(event) => selectDestination(key, event.target.value)}
                title={preference ? destinationId(preference) : undefined}
              >
                <option value="">
                  {intl.formatMessage(messages.useAutomatic)}
                </option>
                {savedUnavailable && (
                  <option value={selectedId}>
                    {intl.formatMessage(messages.unavailable)}
                  </option>
                )}
                {options.map((option) => (
                  <option
                    key={destinationId(option)}
                    value={destinationId(option)}
                  >
                    {option.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
        );
      })}
    </>
  );
};

export default RequestDestinationSettings;
