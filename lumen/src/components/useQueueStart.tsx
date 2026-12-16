import { useState } from 'react';
import { useAuth } from '../auth';
import { eligibleEpisode, type SeasonEpisodes } from '../episodeSelection';
import { useApi } from '../hooks';
import { useLumenLocale } from '../i18n';
import { canSetEpisodeQueue, EpisodeQueueLength } from './EpisodeQueueLength';

export interface QueueSeries {
  id: number;
  tvdbId?: number | null;
  seasons: number[];
  pending: ReadonlyMap<number, Set<number>>;
}

export function useQueueStart(
  series: QueueSeries | undefined,
  userId: number | undefined,
  is4k: boolean
) {
  const { user } = useAuth();
  const { t } = useLumenLocale();
  const owner = userId ?? user?.id;
  const manager = canSetEpisodeQueue(user?.permissions);
  const { data, error, reload } = useApi<{ defaultEpisodeCount: number }>(
    series && owner ? `/user/${owner}/settings/episode-queue` : null,
    { currentPathOnly: true }
  );
  const key = JSON.stringify([series?.id, owner, is4k]);
  const [draft, setDraft] = useState<{
    key: string;
    count: number;
    season?: number;
    episode?: number;
  }>();
  const choice = draft?.key === key ? draft : undefined;
  const count = manager ? (choice?.count ?? -1) : -1;
  // An inherited queue only applies to matched shows. Explicit overrides
  // require a match and must never silently expand to a whole series.
  const active =
    count === -1
      ? !!series?.tvdbId && (data?.defaultEpisodeCount ?? 0) > 0
      : count > 0;
  const season =
    series?.seasons.find((n) => n === choice?.season) ?? series?.seasons[0];
  const tvdbId = series?.tvdbId;
  const {
    data: rows,
    error: failed,
    reload: retry,
  } = useApi<SeasonEpisodes[]>(
    series && active && tvdbId && season
      ? `/tv/${series.id}/seasons?seasonNumbers=${season}`
      : null,
    { currentPathOnly: true }
  );
  if (!series) return { blocked: false };
  const episodes =
    season && Array.isArray(rows)
      ? rows
          .find((row) => row.seasonNumber === season)
          ?.episodes?.filter((ep) =>
            eligibleEpisode(season, ep, series.pending, is4k ? 'fourK' : 'hd')
          )
      : undefined;
  const episode =
    choice?.season === season &&
    episodes?.some((ep) => ep.episodeNumber === choice?.episode)
      ? choice?.episode
      : undefined;
  const start =
    active && tvdbId && season && episode
      ? { seasonNumber: season, episodeNumbers: [episode] }
      : undefined;
  const label = t('lumen.requests.episodeQueue.title', 'Episode Queue');
  const retryButton = (retry: () => void) => (
    <button type="button" className="linklike" onClick={retry}>
      {t('lumen.requests.episodeQueue.retry', 'Retry Episode Queue')}
    </button>
  );
  return {
    blocked: !data || (active && !start),
    override: count === -1 ? undefined : count,
    start,
    controls: error ? (
      retryButton(reload)
    ) : !data ? (
      <p className="note">
        {t(
          'lumen.requests.episodeQueue.loading',
          'Loading the account default…'
        )}
      </p>
    ) : (
      <>
        {manager && (
          <EpisodeQueueLength
            label={label}
            defaultEpisodeCount={data.defaultEpisodeCount}
            draft={count}
            setDraft={(count) => setDraft({ key, count })}
          />
        )}
        {active && (
          <>
            <p className="note">
              {!tvdbId
                ? t(
                    'lumen.requests.episodeQueue.identity',
                    'Episode Queue requires a TVDB match.'
                  )
                : t(
                    'lumen.requests.episodeQueue.start',
                    'Choose one episode to start Episode Queue. Playback on a linked Plex, Jellyfin or Emby account advances the queue.'
                  )}
            </p>
            {!!tvdbId && (
              <>
                {!!season && (
                  <label className="sel">
                    <span className="lbl">
                      {t(
                        'lumen.requests.episodeQueue.season',
                        'Starting season'
                      )}
                    </span>
                    <select
                      value={season}
                      onChange={(e) =>
                        setDraft({ key, count, season: Number(e.target.value) })
                      }
                    >
                      {series.seasons.map((n) => (
                        <option value={n} key={n}>
                          {n}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {failed || (rows && season && !episodes) ? (
                  retryButton(retry)
                ) : !season || episodes?.length === 0 ? (
                  <p role="status" className="note">
                    {t(
                      'lumen.requests.episodeQueue.empty',
                      'No episodes are available to request in this season.'
                    )}
                  </p>
                ) : (
                  <label className="sel">
                    <span className="lbl">
                      {t(
                        'lumen.requests.episodeQueue.episode',
                        'Starting episode'
                      )}
                    </span>
                    <select
                      disabled={!episodes}
                      value={episode ?? ''}
                      onChange={(e) =>
                        setDraft({
                          key,
                          count,
                          season,
                          episode: Number(e.target.value),
                        })
                      }
                    >
                      <option value="">
                        {t(
                          'lumen.requests.episodeQueue.choose',
                          'Choose episode'
                        )}
                      </option>
                      {episodes?.map((ep) => (
                        <option key={ep.episodeNumber} value={ep.episodeNumber}>
                          {ep.episodeNumber} {ep.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </>
            )}
          </>
        )}
      </>
    ),
  };
}
