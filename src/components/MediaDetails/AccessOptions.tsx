import LiveTvButton from '@app/components/LiveTv/LiveTvButton';
import {
  liveTvAiringsKey,
  useLiveTvStatus,
  type LiveTvAiring,
} from '@app/hooks/useLiveTv';
import useSettings from '@app/hooks/useSettings';
import { Permission, useUser } from '@app/hooks/useUser';
import { planning } from '@app/utils/planningMessages';
import { getViewerAvailabilityPresentation } from '@app/utils/viewerAvailabilityPresentation';
import { MediaStatus } from '@server/constants/media';
import type { MovieDetails } from '@server/models/Movie';
import type { TvDetails } from '@server/models/Tv';
import { useEffect, useState } from 'react';
import { useIntl } from 'react-intl';
import useSWR from 'swr';

export default function AccessOptions({
  data,
  mediaType,
  titles,
}: {
  data: MovieDetails | TvDetails;
  mediaType: 'movie' | 'tv';
  titles: string[];
}) {
  const intl = useIntl();
  const { user, hasPermission } = useUser();
  const { currentSettings } = useSettings();
  const { data: status } = useLiveTvStatus();
  const { data: guide } = useSWR<{ airings: LiveTvAiring[] }>(
    status?.configured ? liveTvAiringsKey(titles) : null,
    { refreshInterval: 60000 }
  );
  const region =
    user?.settings?.streamingRegion ?? currentSettings.streamingRegion ?? 'US';
  const key = JSON.stringify(['providers', user?.id, region]);
  const [saved, update] = useState<{ key: string; ids: number[] }>({
    key: '',
    ids: [],
  });
  const [error, fail] = useState(false);
  useEffect(() => {
    if (!user?.id) return;
    try {
      const ids = JSON.parse(localStorage.getItem(key) || '[]');
      update({
        key,
        ids: Array.isArray(ids) ? ids.filter(Number.isSafeInteger) : [],
      });
    } catch {
      fail(true);
    }
  }, [key, user?.id]);
  const selected = saved.key === key ? saved.ids : [];
  function toggle(id: number) {
    const ids = selected.includes(id)
      ? selected.filter((item) => item !== id)
      : [...selected, id];
    update({ key, ids });
    try {
      localStorage.setItem(key, JSON.stringify(ids));
      fail(false);
    } catch {
      fail(true);
    }
  }
  const movie = mediaType === 'movie';
  const canView = hasPermission(
    [
      Permission.REQUEST,
      movie ? Permission.REQUEST_MOVIE : Permission.REQUEST_TV,
    ],
    { type: 'or' }
  );
  const fourK =
    (movie
      ? currentSettings.movie4kEnabled
      : currentSettings.series4kEnabled) &&
    hasPermission(
      [
        Permission.REQUEST_4K,
        movie ? Permission.REQUEST_4K_MOVIE : Permission.REQUEST_4K_TV,
      ],
      { type: 'or' }
    );
  const copies = [false, true].filter((hi) => {
    if (!canView || (hi && !fourK)) return false;
    const state = hi ? data.mediaInfo?.status4k : data.mediaInfo?.status;
    return (
      (state === MediaStatus.AVAILABLE ||
        state === MediaStatus.PARTIALLY_AVAILABLE) &&
      !getViewerAvailabilityPresentation(
        state,
        currentSettings.otherUsersAvailability,
        data.mediaInfo?.viewerRequestCoverage?.[hi ? 'fourK' : 'standard']
      ).hidePlayback
    );
  });
  const providers = [
    ...(data.watchProviders?.find((p) => p.iso_3166_1 === region)?.flatrate ??
      []),
  ].sort(
    (a, b) => Number(selected.includes(b.id)) - Number(selected.includes(a.id))
  );
  const next = guide?.airings
    .filter((a) => Date.parse(a.stop) > Date.now())
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))[0];
  if (!user || (!copies.length && !providers.length && !next)) return null;
  return (
    <details className="app-card-main card-layout">
      <summary>
        Ways to watch ·{' '}
        {copies.length
          ? intl.formatMessage(planning.inLibrary)
          : providers.some((p) => selected.includes(p.id))
            ? intl.formatMessage(planning.listed)
            : next
              ? intl.formatMessage(planning.airing)
              : intl.formatMessage(planning.checkStreaming)}
      </summary>
      {copies.length > 0 && (
        <p>
          Library · {copies.map((hi) => (hi ? '4K' : 'Standard')).join(', ')}.{' '}
          {movie
            ? intl.formatMessage(planning.usePlay)
            : intl.formatMessage(planning.chooseSeason)}
        </p>
      )}
      {providers.length > 0 && (
        <>
          <p>
            Streaming listings in {region}. Select services you have on this
            device. Check the title and language in the service before relying
            on it.
          </p>
          <div className="app-action-row">
            {providers.map((p) => (
              <label key={p.id}>
                <input
                  type="checkbox"
                  checked={selected.includes(p.id)}
                  onChange={() => toggle(p.id)}
                />
                {p.name}
              </label>
            ))}
          </div>
          {error && <p role="alert">These choices could not be saved.</p>}
          <a
            href={
              'https://www.themoviedb.org/' +
              mediaType +
              '/' +
              data.id +
              '/watch?locale=' +
              encodeURIComponent(region)
            }
            target="_blank"
            rel="noopener noreferrer"
          >
            View streaming options on TMDB
          </a>
        </>
      )}
      {next && (
        <>
          <p>
            Guide match · {next.channelName} ·{' '}
            {new Date(next.start).toLocaleString()}. Check the programme before
            recording.
          </p>
          <LiveTvButton
            mediaType={mediaType}
            titles={titles}
            tmdbId={data.id}
          />
        </>
      )}
    </details>
  );
}
