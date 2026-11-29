import { useEffect } from 'react';
import { useApi } from '../hooks';
import { useLumenLocale } from '../i18n';

type RatingSource = 'musicbrainz' | 'lidarr' | 'theaudiodb' | 'discogs';
type Rating = {
  score: number;
  votes: number;
  url: string;
  source: RatingSource;
  scale?: 5 | 10;
};
type RatingResponse = {
  ratings?: Rating[];
  failedSources?: RatingSource[];
};

const SOURCES: { id: RatingSource; label: string; fallback: string }[] = [
  { id: 'musicbrainz', label: 'MusicBrainz', fallback: 'MusicBrainz' },
  { id: 'lidarr', label: 'Lidarr', fallback: 'Lidarr' },
  { id: 'theaudiodb', label: 'TheAudioDB', fallback: 'TheAudioDB' },
  { id: 'discogs', label: 'Discogs', fallback: 'Discogs' },
];

function safeRatingUrl(value: string): string | undefined {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.href : undefined;
  } catch {
    return undefined;
  }
}

export default function MusicRatings({ albumId }: { albumId: string }) {
  const { t, locale } = useLumenLocale();
  const { data, error, revalidate } = useApi<RatingResponse>(
    `/music/${encodeURIComponent(albumId)}/rating`
  );
  useEffect(() => {
    if (!data?.failedSources?.length) return;
    const timer = window.setInterval(revalidate, 60_000);
    return () => window.clearInterval(timer);
  }, [data?.failedSources?.length, revalidate]);
  if (!data || error) return null;
  const failed = new Set(data.failedSources ?? []);
  type Shown = {
    id: RatingSource;
    full: string;
    short?: string;
    href?: string;
  };
  const shown = SOURCES.flatMap(({ id, label }): Shown[] => {
    const rating = (data.ratings ?? []).find((item) => item.source === id);
    if (failed.has(id))
      return [
        {
          id,
          full: t(
            'lumen.music.ratingUnavailable',
            '{source}: temporarily unavailable',
            { source: label }
          ),
        },
      ];
    if (
      !rating ||
      !Number.isFinite(rating.score) ||
      rating.score < 0 ||
      rating.score > (rating.scale ?? 10)
    )
      return [];
    const score = new Intl.NumberFormat(locale, {
      maximumFractionDigits: 1,
    }).format(rating.score);
    return [
      {
        id,
        full: t(
          'lumen.music.ratingScore',
          '{source}: {score}/{scale} from {votes} votes',
          {
            source: label,
            score,
            scale: rating.scale ?? 10,
            votes: new Intl.NumberFormat(locale).format(rating.votes),
          }
        ),
        short: `${label} ${score}/${rating.scale ?? 10}`,
        href: safeRatingUrl(rating.url),
      },
    ];
  });
  // sources with no rating show nothing; none at all hides the row
  if (!shown.length) return null;
  return (
    <ul
      className="chips wrap music-ratings"
      id="music-ratings"
      data-testid="music-ratings"
      aria-label={t('lumen.music.ratings', 'Ratings')}
    >
      {shown.map(({ id, full, short, href }) => (
        <li className="chip" key={id} title={full}>
          {href ? (
            <a href={href} target="_blank" rel="noreferrer" aria-label={full}>
              {short ?? full}
            </a>
          ) : short ? (
            <span aria-label={full}>{short}</span>
          ) : (
            full
          )}
        </li>
      ))}
    </ul>
  );
}
