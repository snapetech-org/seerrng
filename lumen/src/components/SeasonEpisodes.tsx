import { useApi } from '../hooks';
import { useLumenLocale } from '../i18n';
import { shortDate } from './cards';
import { ServiceNote } from './extra';

interface SeasonEpisode {
  episodeNumber: number;
  name?: string;
  airDate?: string | null;
  overview?: string;
  runtime?: number | null;
}

// the episodes of one season, shown when its row in the season list is opened
export default function SeasonEpisodes({
  tvId,
  season,
  id,
}: {
  tvId: number;
  season: number;
  id: string;
}) {
  const { t, locale } = useLumenLocale();
  const { data, error, reload } = useApi<{ episodes?: SeasonEpisode[] }>(
    `/tv/${tvId}/season/${season}`
  );
  const episodes = data?.episodes ?? [];
  return (
    <div className="sepisodes" id={id}>
      <ServiceNote
        error={error}
        what={t('lumen.tvAvailability.what', 'episode availability')}
        title={t('lumen.tv.episodesLoadFailure', 'Could not load episodes')}
        retryLabel={t('lumen.tvAvailability.retry', 'Retry')}
        retry={reload}
      />
      {!data && !error && (
        <p className="note" role="status">
          {t('lumen.tvAvailability.loading', 'Loading episodes…')}
        </p>
      )}
      {data && !episodes.length && (
        <p className="note">
          {t('lumen.tvAvailability.empty', 'No episodes found.')}
        </p>
      )}
      {!!episodes.length && (
        <ol className="sep-list">
          {episodes.map((episode) => (
            <li key={episode.episodeNumber}>
              <span className="sep-num">{episode.episodeNumber}</span>
              <span className="sep-text">
                <b>
                  {episode.name ||
                    t('lumen.tv.episodeNumber', 'Episode {number}', {
                      number: episode.episodeNumber,
                    })}
                </b>
                <small>
                  {[
                    episode.airDate
                      ? shortDate(episode.airDate, true, locale)
                      : t('lumen.tv.tba', 'TBA'),
                    episode.runtime
                      ? t('lumen.tv.minutes', '{count} min', {
                          count: episode.runtime,
                        })
                      : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
                {episode.overview && <p>{episode.overview}</p>}
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
