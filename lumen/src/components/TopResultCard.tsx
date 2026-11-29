// "Top result": shown above the result sections when the search knows what you meant. A person
// comes with the works that fit the search (Nate Bargatze with his stand-up specials); a series
// asked for by season opens at that season.
import { Link } from 'react-router-dom';
import { tmdbImg, type TitleResult } from '../api';
import { useLumenLocale } from '../i18n';
import type { TopResult } from '../searchStream';
import '../styles/search-suggest.css';
import { TitleCard } from './cards';

type TopItem = {
  id: number | string;
  mediaType: string;
  title?: string;
  name?: string;
  posterPath?: string;
  profilePath?: string;
  releaseDate?: string;
  firstAirDate?: string;
  'first-release-date'?: string;
};

const isTitle = (item: TopItem): item is TitleResult & TopItem =>
  (item.mediaType === 'movie' || item.mediaType === 'tv') &&
  typeof item.id === 'number';

const hrefFor = (item: TopItem, season?: number) => {
  const id = encodeURIComponent(String(item.id));
  switch (item.mediaType) {
    case 'person':
      return `/person/${id}`;
    case 'movie':
      return `/movie/${id}`;
    case 'tv':
      return `/tv/${id}${season !== undefined ? `#season-${season}` : ''}`;
    case 'collection':
      return `/collection/${id}`;
    case 'album':
      return `/music/${id}`;
    case 'artist':
      return `/artist/${id}`;
    case 'author':
      return `/author/${id}`;
    case 'book':
      return `/book/${id}`;
    case 'comic':
      return `/comic/${id}`;
    default:
      return null;
  }
};

export function TopResultCard({ top }: { top: TopResult<TopItem> }) {
  const { t } = useLumenLocale();
  const item = top.item;
  const name = item.title ?? item.name ?? '';
  const href = hrefFor(item, top.season);
  if (!href || !name) return null;
  const image = tmdbImg(item.profilePath ?? item.posterPath, 'w185');
  const year = String(
    item.releaseDate ?? item.firstAirDate ?? item['first-release-date'] ?? ''
  ).slice(0, 4);
  const person = top.kind === 'person';
  const works = top.works.filter(isTitle);
  const kindLabel = person
    ? t('lumen.search.top.person', 'Person')
    : item.mediaType === 'tv'
      ? t('lumen.search.top.series', 'Series')
      : item.mediaType === 'movie'
        ? t('lumen.search.top.movie', 'Movie')
        : '';
  return (
    <section
      className="top-result"
      aria-label={t('lumen.search.top.heading', 'Top result')}
    >
      <div className="top-result-head">
        <Link className="top-result-main" to={href}>
          {image ? (
            <img
              className={`top-result-img ${person ? 'round' : ''}`}
              src={image}
              alt=""
            />
          ) : (
            <span
              className={`top-result-img placeholder ${person ? 'round' : ''}`}
              aria-hidden="true"
            />
          )}
          <span className="top-result-text">
            <span className="eyebrow">
              {t('lumen.search.top.heading', 'Top result')}
            </span>
            <b className="top-result-name">{name}</b>
            <span className="top-result-meta">
              {[kindLabel, year].filter(Boolean).join(' · ')}
            </span>
          </span>
        </Link>
        {!person && top.season !== undefined && (
          <Link className="btn btn-tonal btn-sm" to={href}>
            {t('lumen.search.top.openSeason', 'Open season {season}', {
              season: top.season,
            })}
          </Link>
        )}
      </div>
      {works.length > 0 && (
        <div className="top-result-works">
          <h3 className="top-result-label">
            {top.label ??
              (top.reason === 'intent'
                ? t('lumen.search.top.matches', 'Matches')
                : t('lumen.search.top.knownFor', 'Known for'))}
          </h3>
          <div className="top-result-row">
            {works.slice(0, 12).map((work) => (
              <TitleCard key={`${work.mediaType}:${work.id}`} it={work} />
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
