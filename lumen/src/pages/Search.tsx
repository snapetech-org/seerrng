import {
  Fragment,
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react';
import {
  Link,
  Navigate,
  useLocation,
  useNavigationType,
  useSearchParams,
} from 'react-router-dom';
import {
  api,
  ApiError,
  artUrl,
  type BookResult,
  type Paged,
  type TitleResult,
  type VideoSearchResult,
} from '../api';
import { cacheGeneration } from '../apiCache';
import { bookFormatServiceEnabled } from '../bookFormats';
import {
  BookCard,
  CollectionCard,
  Section,
  TitleCard,
} from '../components/cards';
import { ComicCard } from '../components/comics';
import {
  CategorySettingsNote,
  ExtraCard,
  MagazineCard,
  ServiceNote,
} from '../components/extra';
import { usePhone } from '../components/PhoneFilters';
import { useSuggestionCombobox } from '../components/SearchSuggestions';
import { TopResultCard } from '../components/TopResultCard';
import { friendlyError } from '../errors';
import {
  artistOf,
  useExtras,
  type Album,
  type ComicWork,
  type League,
  type Magazine,
} from '../extras';
import { cachedApi, useApi, usePublicSettings } from '../hooks';
import { useLumenLocale } from '../i18n';
import { Icon } from '../icons';
import {
  clearRecentSearches,
  readRecentSearches,
  saveRecentSearches,
} from '../recentSearches';
import { resultArt } from '../resultArt';
import {
  albumArtists,
  creatorFirst,
  nameLead,
  titleAndCreatorMatch,
} from '../searchLead';
import {
  activeMusicSearchFilters,
  musicSearchFilters,
  normalizeSearchParams,
  scopedSearchPath,
  searchResultPage,
  videoFilterKeys,
} from '../searchParams';
import type { SearchIntentInfo, TopResult } from '../searchStream';
import { podcastShowHref } from '../searchSuggest';
import { sessionGeneration } from '../sessionState';
import { useExperience, usePrefs } from '../settings';
import { isAbort, runStreamedSearch } from '../streamedSearch';
import { BookSeriesResults } from './BookSeriesSearch';
import { PersonCard } from './People';
import { LeagueCard } from './Sports';

// albums are rare here: the Music chunk loads only when one is shown
const LazyAlbumCard = lazy(() =>
  import('./Music').then((m) => ({ default: m.AlbumCard }))
);
const AlbumCard = (props: ComponentProps<typeof LazyAlbumCard>) => (
  <Suspense
    fallback={<div className="card card-skeleton" aria-hidden="true" />}
  >
    <LazyAlbumCard {...props} />
  </Suspense>
);

// a podcast show in the All results: opens the show, or its preview when the library
// doesn't have it (the Podcasts page's search card, without loading that page's chunk)
function PodcastShowCard({ show }: { show: PodcastResult }) {
  const { t } = useLumenLocale();
  return (
    <ExtraCard
      href={podcastShowHref(show) ?? '/podcasts'}
      img={show.coverUrl ?? undefined}
      title={show.title}
      shape="sq"
      titleKind="album"
      icon="mic"
      stat={
        show.inLibrary
          ? {
              k: 'ok',
              word: t('lumen.podcasts.inLibrary', 'In your podcasts'),
              ico: 'check',
            }
          : null
      }
      meta={[
        show.author,
        show.episodeCount
          ? t('lumen.podcasts.episodeCount', '{count} episodes', {
              count: show.episodeCount,
            })
          : '',
      ]
        .filter(Boolean)
        .join(' · ')}
      note={
        show.following
          ? t('lumen.podcasts.followingShort', 'Following')
          : undefined
      }
    />
  );
}

const SCOPES = {
  all: 'All',
  movie: 'Movies',
  tv: 'Series',
  ebook: 'Books',
  audio: 'Audiobooks',
  comic: 'Comics/Manga',
  author: 'Authors',
  music: 'Music',
  magazine: 'Magazines',
  sports: 'Sports',
} as const;
type AuthorResult = {
  mediaType: 'author';
  id: string;
  name: string;
  posterPath?: string | null;
};
type ArtistResult = {
  mediaType: 'artist';
  id: string;
  name: string;
  artistThumb?: string | null;
};

// a small round picture in an artist or author chip; none (or one that fails) leaves the
// plain chip
function ChipFace({ src }: { src: string }) {
  const [failed, setFailed] = useState('');
  const safeSrc = artUrl(src);
  if (!safeSrc || failed === src) return null;
  return (
    <img
      className="chip-face"
      // React treats this as an image URL, not HTML; artUrl restricts it to safe paths/HTTPS.
      // codeql[js/xss-through-dom]
      src={safeSrc}
      alt=""
      loading="lazy"
      onError={() => setFailed(src)}
    />
  );
}
// a show from the podcast directory (the streamed search's podcasts group)
type PodcastResult = {
  mediaType: 'podcast';
  id: string;
  title: string;
  // null when the directory has none (read as "no author")
  author?: string;
  coverUrl?: string | null;
  feedUrl?: string | null;
  episodeCount?: number | null;
  inLibrary?: boolean;
  libraryItemId?: string | null;
  following?: boolean;
};
type SearchResult =
  | VideoSearchResult
  | AuthorResult
  | ArtistResult
  | Album
  | Magazine
  | League
  | PodcastResult;
type SearchPage = Paged<SearchResult> & { partial?: boolean };
type SearchReply = {
  path: string;
  session: number;
  generation: number;
  page: SearchPage;
};
type Scope = keyof typeof SCOPES;
const scopeMessageKeys: Record<Scope, string> = {
  all: 'all',
  movie: 'movie',
  tv: 'tv',
  ebook: 'ebook',
  audio: 'audio',
  comic: 'comic',
  author: 'author',
  music: 'music',
  magazine: 'magazine',
  sports: 'sports',
};
const searchTitleCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
});

type SearchSortFields = {
  title?: string;
  name?: string;
  releaseDate?: string;
  firstAirDate?: string;
  firstPublishYear?: number;
  'first-release-date'?: string;
  startYear?: string;
  year?: number;
  voteAverage?: number;
  author?: string;
  publisher?: string;
  directors?: string[];
  writers?: string[];
  'artist-credit'?: Album['artist-credit'];
};

function searchDate(item: SearchSortFields) {
  const value = String(
    item.releaseDate ||
      item.firstAirDate ||
      item['first-release-date'] ||
      item.firstPublishYear ||
      item.startYear ||
      item.year ||
      ''
  );
  return /^\d{4}(?:-\d{2}(?:-\d{2})?)?$/.test(value) &&
    Number.isFinite(Date.parse(value))
    ? value
    : '';
}

const searchSortKeys = {
  title: (item: SearchSortFields) => item.title || item.name,
  date: searchDate,
  rating: (item: SearchSortFields) => {
    const rating = item.voteAverage;
    return typeof rating === 'number' && rating > 0 && rating <= 10
      ? rating
      : undefined;
  },
  artist: artistOf,
  author: (item: SearchSortFields) => item.author,
  publisher: (item: SearchSortFields) => item.publisher,
  writer: (item: SearchSortFields) => item.writers?.[0],
  director: (item: SearchSortFields) => item.directors?.[0],
};

const searchSortOptions: {
  field: keyof typeof searchSortKeys;
  asc: string;
  desc: string;
  scopes: Scope[] | null;
  defaultOrder: 'asc' | 'desc';
}[] = [
  {
    field: 'title',
    asc: 'Title A–Z',
    desc: 'Title Z–A',
    scopes: null,
    defaultOrder: 'asc',
  },
  {
    field: 'date',
    asc: 'Oldest First',
    desc: 'Newest First',
    scopes: null,
    defaultOrder: 'desc',
  },
  {
    field: 'rating',
    asc: 'Lowest Rated',
    desc: 'Highest Rated',
    scopes: ['movie', 'tv'],
    defaultOrder: 'desc',
  },
  {
    field: 'writer',
    asc: 'Writer A–Z',
    desc: 'Writer Z–A',
    scopes: ['movie', 'tv'],
    defaultOrder: 'asc',
  },
  {
    field: 'director',
    asc: 'Director A–Z',
    desc: 'Director Z–A',
    scopes: ['movie', 'tv'],
    defaultOrder: 'asc',
  },
  {
    field: 'artist',
    asc: 'Artist A–Z',
    desc: 'Artist Z–A',
    scopes: ['music'],
    defaultOrder: 'asc',
  },
  {
    field: 'author',
    asc: 'Author A–Z',
    desc: 'Author Z–A',
    scopes: ['ebook', 'audio'],
    defaultOrder: 'asc',
  },
  {
    field: 'publisher',
    asc: 'Publisher A–Z',
    desc: 'Publisher Z–A',
    scopes: ['ebook', 'audio'],
    defaultOrder: 'asc',
  },
];

function sortSearchResults<T extends SearchSortFields>(
  items: T[] | null,
  field: keyof typeof searchSortKeys | undefined,
  order: 'asc' | 'desc'
) {
  if (!items || !field) return items ?? [];
  const value = searchSortKeys[field];
  return [...items].sort((left, right) => {
    const a = value(left);
    const b = value(right);
    if (!a || !b) return Number(!a) - Number(!b);
    const comparison =
      typeof a === 'number' && typeof b === 'number'
        ? a - b
        : searchTitleCollator.compare(String(a), String(b));
    return comparison * (order === 'desc' ? -1 : 1);
  });
}
// Search stays in the section you came from (?f=movie|tv|ebook|audio|comic); "All" widens it
export default function Search() {
  const [params, setP] = useSearchParams();
  const p = useMemo(() => normalizeSearchParams(params), [params]);
  if (p.get('f') === 'software') {
    const search = new URLSearchParams();
    for (const key of ['q', 'category', 'game', 'catalogProvider']) {
      const value = p.get(key);
      if (value && value.length <= 256) search.set(key, value);
    }
    return (
      <Navigate
        replace
        to={{ pathname: '/software', search: search.toString() }}
      />
    );
  }
  return <SearchResults p={p} setP={setP} />;
}

function SearchResults({
  p,
  setP,
}: {
  p: URLSearchParams;
  setP: ReturnType<typeof useSearchParams>[1];
}) {
  const phone = usePhone();
  const { t } = useLumenLocale();
  const scopeName = (scope: Scope) =>
    t(`lumen.search.scope.${scopeMessageKeys[scope]}`, SCOPES[scope]);
  const { prefs } = usePrefs();
  const [q, setQ] = useState(p.get('q') || '');
  const requestedScope = p.get('f') ?? '';
  const f = Object.hasOwn(SCOPES, requestedScope)
    ? (requestedScope as Scope)
    : 'all';
  const [titles, setTitles] = useState<SearchResult[] | null>(null);
  const [books, setBooks] = useState<BookResult[] | null>(null);
  const [comics, setComics] = useState<ComicWork[] | null>(null);
  const [recent, setRecent] = useState<string[]>(readRecentSearches);
  const [totalPages, setTotalPages] = useState(1);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [failedSources, setFailedSources] = useState<string[]>([]);
  // what the streamed "All" search understood: the top result card, section order, spelling
  const [topResult, setTopResult] = useState<TopResult<SearchResult> | null>(
    null
  );
  const [intentInfo, setIntentInfo] = useState<SearchIntentInfo | null>(null);
  const [correctedQuery, setCorrectedQuery] = useState<string | null>(null);
  const [didYouMean, setDidYouMean] = useState<string | null>(null);
  const lastReply = useRef<SearchReply | null>(null);
  const retryReply = useRef<SearchReply | null>(null);
  const [attempt, setAttempt] = useState(0);
  const navType = useNavigationType();
  // a new key per history entry, even when Enter pushes the same URL typing already showed
  const entryKey = useLocation().key;
  const extras = useExtras();
  const experience = useExperience();
  const publicSettings = usePublicSettings();
  const categorySettingsReady = extras.ready;
  const movieEnabled =
    extras.categoryEnabled('movie') && experience.isMenuVisible('movies');
  const tvEnabled =
    extras.categoryEnabled('tv') && experience.isMenuVisible('series');
  const ebookEnabled =
    extras.categoryEnabled('ebook') &&
    bookFormatServiceEnabled(publicSettings, 'ebook') &&
    experience.isMenuVisible('books');
  const audiobookEnabled =
    extras.categoryEnabled('audiobook') &&
    bookFormatServiceEnabled(publicSettings, 'audiobook') &&
    experience.isMenuVisible('audiobooks');
  // comics join the search once the category is on and its catalogue answers
  const comicsOn =
    extras.list.some((e) => e.key === 'comic') &&
    experience.isMenuVisible('comics');
  const musicOn =
    extras.list.some((e) => e.key === 'music') &&
    experience.isMenuVisible('music');
  const magazinesOn =
    extras.list.some((e) => e.key === 'magazine') &&
    experience.isMenuVisible('magazines');
  // an Audiobookshelf podcast library is set up (probed by useExtras)
  const podcastsOn =
    extras.list.some((e) => e.key === 'podcast') &&
    experience.isMenuVisible('podcasts');
  const sportsOn =
    extras.list.some((e) => e.key === 'sports') &&
    experience.isMenuVisible('sports');
  const term0 = (p.get('q') || '').trim();
  const bookEnabled = ebookEnabled || audiobookEnabled;
  const seriesFormat =
    f === 'ebook' ? 'ebook' : f === 'audio' ? 'audiobook' : undefined;
  const resultPage = searchResultPage(p);
  const showSeries =
    resultPage === 1 &&
    prefs.showBooks &&
    categorySettingsReady &&
    bookEnabled &&
    publicSettings?.booksEnabled === true &&
    (f === 'all' || seriesFormat !== undefined) &&
    term0.length >= 2 &&
    term0.length <= 200;
  const [seriesTerm, setSeriesTerm] = useState('');
  useEffect(() => {
    if (!showSeries) return;
    const timer = setTimeout(() => setSeriesTerm(term0), 300);
    return () => clearTimeout(timer);
  }, [showSeries, term0]);
  const titlePath = scopedSearchPath(p, f, term0);
  const hasVideoFilters =
    (f === 'movie' || f === 'tv') && titlePath.startsWith('/discover/');
  const hasMusicFilters = f === 'music' && activeMusicSearchFilters(p);
  const hasDiscoveryFilters = hasVideoFilters || hasMusicFilters;
  const hasSearch = !!term0 || hasDiscoveryFilters;
  const scopeEnabled: Record<Scope, boolean> = {
    all:
      movieEnabled ||
      tvEnabled ||
      (prefs.showBooks && (ebookEnabled || audiobookEnabled)) ||
      comicsOn ||
      musicOn ||
      magazinesOn ||
      sportsOn,
    movie: movieEnabled,
    tv: tvEnabled,
    ebook: ebookEnabled && prefs.showBooks,
    audio: audiobookEnabled && prefs.showBooks,
    comic:
      extras.categoryEnabled('comic') && experience.isMenuVisible('comics'),
    author: bookEnabled && prefs.showBooks,
    music: extras.categoryEnabled('music') && experience.isMenuVisible('music'),
    magazine:
      extras.categoryEnabled('magazine') &&
      experience.isMenuVisible('magazines'),
    sports:
      extras.categoryEnabled('sports') && experience.isMenuVisible('sports'),
  };
  const currentScopeEnabled = scopeEnabled[f];
  const disabledScope =
    categorySettingsReady && f !== 'all' && !scopeEnabled[f] && !!term0;
  const wantsTitles =
    hasSearch &&
    categorySettingsReady &&
    scopeEnabled[f] &&
    (f !== 'all' ||
      movieEnabled ||
      tvEnabled ||
      (prefs.showBooks && bookEnabled) ||
      musicOn ||
      magazinesOn ||
      sportsOn) &&
    (f === 'all' ||
      f === 'movie' ||
      f === 'tv' ||
      f === 'author' ||
      f === 'music' ||
      f === 'magazine' ||
      f === 'sports');
  // nothing typed yet: something to tap instead of an empty screen
  const trending = useApi<Paged<VideoSearchResult>>(
    !hasSearch && categorySettingsReady && (movieEnabled || tvEnabled)
      ? '/discover/trending'
      : null
  ).data;
  const trendingTitles = trending?.results.filter(
    (result): result is TitleResult =>
      (result.mediaType === 'movie' && movieEnabled) ||
      (result.mediaType === 'tv' && tvEnabled)
  );
  // a search is remembered when it's finished (Enter, or a result opened), not on every keystroke,
  // so slow typing on a phone doesn't fill the list with "the off", "the offi"…
  const remember = (t: string) => {
    t = t.trim();
    if (t.length < 2) return;
    setRecent((cur) => {
      const next = [t, ...cur.filter((r) => r !== t)].slice(0, 6);
      saveRecentSearches(next);
      return next;
    });
  };
  const forget = () => {
    setRecent([]);
    clearRecentSearches();
  };
  // Enter in the desktop search bar opens /search?q= as a new history entry (typing only replaces
  // it), so a pushed query counts as a finished search, also when already on this page
  useEffect(() => {
    if (navType === 'PUSH' && term0) remember(term0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entryKey]);
  const scopes = (Object.keys(SCOPES) as Scope[]).filter(
    (s) =>
      (prefs.showBooks || (s !== 'ebook' && s !== 'audio' && s !== 'author')) &&
      (scopeEnabled[s] || s === 'all') &&
      (comicsOn || s !== 'comic' || f === 'comic') &&
      (musicOn || s !== 'music' || f === 'music') &&
      (magazinesOn || s !== 'magazine' || f === 'magazine') &&
      (sportsOn || s !== 'sports' || f === 'sports')
  );

  // The box follows the address only when something else changed it (Back, a recent search,
  // a link). Copying back our own typing raced fast keystrokes: an older address arriving
  // after a newer key overwrote the box and letters went missing.
  const typed = useRef(new Set<string>());
  useEffect(() => {
    const fromUrl = p.get('q') || '';
    if (navType === 'REPLACE' && typed.current.has(fromUrl)) return; // one of our own keystrokes, maybe an old one
    typed.current.clear();
    setQ(fromUrl);
  }, [p, navType, entryKey]);
  useEffect(() => {
    const term = term0;
    if (!hasSearch) {
      setTitles(null);
      setBooks(null);
      setComics(null);
      setSearching(false);
      setSearchError(null);
      setTopResult(null);
      setIntentInfo(null);
      setCorrectedQuery(null);
      setDidYouMean(null);
      return;
    }
    let live = true;
    // typing on cancels the search for the older words
    const controller = new AbortController();
    const session = sessionGeneration();
    const generation = cacheGeneration();
    const reusable = retryReply.current;
    retryReply.current = null;
    setSearching(true);
    const timer = setTimeout(async () => {
      const wantBooks =
        categorySettingsReady &&
        prefs.showBooks &&
        (f === 'all'
          ? ebookEnabled || audiobookEnabled
          : f === 'ebook'
            ? ebookEnabled
            : f === 'audio' && audiobookEnabled);
      // one card per work, editions inside (AniList finds the manga)
      const wantComics =
        categorySettingsReady &&
        scopeEnabled.comic &&
        ((comicsOn && f === 'all') || f === 'comic');
      const format = f === 'audio' ? 'audiobook' : 'ebook';
      // All searches both catalogues; the chips narrow to one
      const formats =
        f === 'all'
          ? [
              ...(ebookEnabled ? ['ebook'] : []),
              ...(audiobookEnabled ? ['audiobook'] : []),
            ]
          : [format];
      let error: string | null = null;
      let catalogueUnavailable = false;
      // which kinds of results a provider failed to give (for the quiet note under the results):
      // 'titles' | 'books' | 'comics', or a source the streamed search named ("Music")
      const failed = new Set<string>();
      const failure = (e: unknown) => {
        error = friendlyError(e, t('lumen.search.failed', 'Search failed'));
        return null;
      };
      const keepTitle = ({ mediaType }: SearchResult) => {
        if (mediaType === 'movie' && !movieEnabled) return false;
        if (mediaType === 'tv' && !tvEnabled) return false;
        if (mediaType === 'collection' && !movieEnabled) return false;
        if (mediaType === 'person' && !movieEnabled && !tvEnabled) return false;
        if (mediaType === 'author' && !bookEnabled) return false;
        if (f === 'music')
          return mediaType === 'album' || mediaType === 'artist';
        if (f === 'author' || f === 'tv' || f === 'magazine' || f === 'sports')
          return mediaType === f;
        if (f === 'movie') return mediaType === 'movie';
        return (
          mediaType === 'movie' ||
          mediaType === 'tv' ||
          mediaType === 'person' ||
          mediaType === 'collection' ||
          (prefs.showBooks && mediaType === 'author') ||
          (musicOn && (mediaType === 'album' || mediaType === 'artist')) ||
          (magazinesOn && mediaType === 'magazine') ||
          (podcastsOn && f === 'all' && mediaType === 'podcast')
        );
      };
      // "All" streams: movies and series show while music, authors and magazines still load.
      // Books and comics come from their own endpoints below, so the stream skips them.
      const streamable = f === 'all' && titlePath.startsWith('/search?');
      const groups = [
        ...(movieEnabled || tvEnabled ? ['video'] : []),
        ...(musicOn ? ['music'] : []),
        ...(prefs.showBooks && bookEnabled ? ['authors'] : []),
        ...(magazinesOn ? ['magazines'] : []),
        ...(podcastsOn ? ['podcasts'] : []),
      ];
      const stream: {
        snapshot: Awaited<
          ReturnType<typeof runStreamedSearch<SearchResult>>
        > | null;
      } = { snapshot: null };
      const streamTitles = () =>
        runStreamedSearch<SearchResult>(titlePath, {
          groups: groups.length ? groups : undefined,
          signal: controller.signal,
          ignoreMusicTopResult: !musicOn,
          onUpdate: (snapshot) => {
            if (!live) return;
            setIntentInfo(snapshot.intent ?? null);
            setDidYouMean(snapshot.didYouMean ?? null);
            setCorrectedQuery(snapshot.correctedQuery ?? null);
            if (snapshot.results.length || snapshot.done) {
              setTopResult(snapshot.topResult ?? null);
              setTitles(snapshot.results.filter(keepTitle));
              // the first answer is on screen: slower groups fill in without a spinner
              setSearching(false);
            }
          },
        }).then((snapshot): SearchPage => {
          stream.snapshot = snapshot;
          return {
            page: resultPage,
            totalPages: snapshot.totalPages,
            results: snapshot.results,
            partial: snapshot.partial,
          };
        });
      const comicsAsk = wantComics
        ? cachedApi<Paged<ComicWork>>(
            `/discover/comics?query=${encodeURIComponent(term)}&group=works&page=${resultPage}`
          ).catch((e: unknown) => {
            failed.add('comics');
            return failure(e);
          })
        : null;
      const [tr, ...brs] = await Promise.all([
        wantsTitles
          ? reusable?.path === titlePath &&
            reusable.session === session &&
            reusable.generation === generation
            ? reusable.page
            : (streamable
                ? streamTitles()
                : api<SearchPage>(titlePath, { signal: controller.signal })
              ).catch((e: unknown) => {
                if (!live || isAbort(e)) return null;
                failed.add('titles');
                return failure(e);
              })
          : null,
        ...formats.map((fmt) =>
          wantBooks
            ? cachedApi<Paged<BookResult>>(
                `/discover/books?format=${fmt}&query=${encodeURIComponent(term)}&page=${resultPage}`
              ).catch((e: unknown) => {
                catalogueUnavailable ||=
                  e instanceof ApiError && e.status >= 500;
                failed.add('books');
                return failure(e);
              })
            : null
        ),
      ]);
      const br = brs.find(Boolean) ?? null;
      const cr = await comicsAsk;
      if (!live) return;
      lastReply.current =
        tr && !tr.partial
          ? { path: titlePath, session, generation, page: tr }
          : null;
      const resultsOnPage = <T,>(response: Paged<T> | null) =>
        response && resultPage <= response.totalPages ? response.results : [];
      const foundComics = resultsOnPage(cr);
      const foundTitles = resultsOnPage(tr).filter(keepTitle);
      let foundBooks = brs.flatMap((r, i) =>
        resultsOnPage(r)
          .filter((b) => b.mediaType === 'book')
          .map((b) =>
            f === 'all' && formats[i] === 'audiobook'
              ? { ...b, bookFormat: 'audiobook' }
              : b
          )
      );
      // The format-neutral metadata endpoint also serves audiobook-only households.
      // Only canonical Open Library works can be retargeted as audiobook cards.
      if (
        resultPage === 1 &&
        format === 'audiobook' &&
        wantBooks &&
        (br || catalogueUnavailable) &&
        !foundBooks.length
      ) {
        const more = await api<Paged<BookResult>>(
          `/book/search?query=${encodeURIComponent(term)}&page=1`
        ).catch(failure);
        if (!live) return;
        foundBooks = (more?.results || [])
          .filter((b) => b.mediaType === 'book' && /^OL[1-9]\d*W$/.test(b.id))
          .map((b) => ({ ...b, bookFormat: 'audiobook' }));
      }
      setTotalPages(
        Math.min(
          500,
          Math.max(
            1,
            ...[tr, cr, ...brs].map((result) => result?.totalPages ?? 1)
          )
        )
      );
      setTitles(foundTitles);
      setBooks(foundBooks);
      setComics(foundComics);
      const snapshot = stream.snapshot;
      if (snapshot?.partial && snapshot.failedSources.length)
        for (const source of snapshot.failedSources) failed.add(source);
      else if (tr?.partial) failed.add('titles');
      if (!snapshot && !(streamable && reusable?.path === titlePath)) {
        // a scoped search has no top result or intent of its own
        setTopResult(null);
        setIntentInfo(null);
        setCorrectedQuery(null);
        setDidYouMean(null);
      }
      setFailedSources([...failed]);
      setSearchError(
        error ??
          (tr?.partial
            ? t(
                'lumen.search.providerFailed',
                'A search provider did not respond. Try again.'
              )
            : null)
      );
      setSearching(false);
    }, 300);
    return () => {
      live = false;
      clearTimeout(timer);
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    titlePath,
    f,
    term0,
    hasSearch,
    wantsTitles,
    resultPage,
    prefs.showBooks,
    attempt,
    comicsOn,
    musicOn,
    magazinesOn,
    podcastsOn,
    categorySettingsReady,
    movieEnabled,
    tvEnabled,
    ebookEnabled,
    audiobookEnabled,
    bookEnabled,
    currentScopeEnabled,
    t,
  ]);

  const setParam = (k: string, v: string) => {
    const n = new URLSearchParams(p);
    if (k === 'q' || k === 'f') n.delete('page');
    if (!v || v === 'all') n.delete(k);
    else n.set(k, v);
    setP(n, { replace: true });
  };
  function moveResultPage(page: number) {
    const next = new URLSearchParams(p);
    if (page === 1) next.delete('page');
    else next.set('page', String(page));
    setP(next);
  }

  const ph =
    f === 'all'
      ? prefs.showBooks
        ? comicsOn
          ? t(
              'lumen.search.placeholder.allBooksManga',
              'Movies, series, books, manga…'
            )
          : t(
              'lumen.search.placeholder.allBooksNarrators',
              'Movies, series, books, narrators…'
            )
        : comicsOn
          ? t(
              'lumen.search.placeholder.allVideoComics',
              'Movies, series, comics…'
            )
          : t('lumen.search.placeholder.allVideo', 'Movies and series…')
      : f === 'comic'
        ? t('lumen.search.placeholder.comics', 'Search comics and manga…')
        : t('lumen.search.placeholder.scope', 'Search {scope}…', {
            scope: scopeName(f).toLowerCase(),
          });
  const sortOptions = searchSortOptions.filter(
    ({ scopes }) => !scopes || scopes.includes(f)
  );
  const sortFieldMessage = (field: keyof typeof searchSortKeys) =>
    t(
      `lumen.search.sortGroup.${field}`,
      field[0].toUpperCase() + field.slice(1)
    );
  const sortMessage = (
    field: keyof typeof searchSortKeys,
    order: 'asc' | 'desc',
    fallback: string
  ) => t(`lumen.search.sort.${field}.${order}`, fallback);
  const activeSort = sortOptions.find(({ field }) => field === p.get('sort'));
  const sortField = activeSort?.field;
  const requestedOrder = p.get('order');
  const sortOrder =
    requestedOrder === 'asc' || requestedOrder === 'desc'
      ? requestedOrder
      : (activeSort?.defaultOrder ?? 'desc');
  // a title with its author ("saga brian k vaughan") names that book: it is the top result unless
  // the query's intent found something
  const namedBook =
    f === 'all' && term0 && books
      ? books.find((book) =>
          titleAndCreatorMatch(term0, book.title, [book.author])
        )
      : undefined;
  const bestTop =
    namedBook && (!topResult || topResult.reason === 'match')
      ? ({
          kind: 'title',
          reason: 'intent',
          item: namedBook,
          works: [],
        } as unknown as TopResult<SearchResult>)
      : topResult;
  // music is never the top result for an account without music access
  const allowedTop =
    bestTop &&
    !musicOn &&
    (bestTop.item.mediaType === 'album' || bestTop.item.mediaType === 'artist')
      ? null
      : bestTop;
  // the top result card (All, first page, best-match order); what it shows is not repeated below
  const topShown =
    f === 'all' && resultPage === 1 && !sortField && allowedTop
      ? allowedTop
      : null;
  const inTop = new Set(
    topShown
      ? [
          ...topShown.works,
          ...(topShown.kind === 'person' ? [topShown.item] : []),
        ].map((item) => `${item.mediaType}:${item.id}`)
      : []
  );
  const orderedTitles = sortSearchResults(titles, sortField, sortOrder).filter(
    (item) => !inTop.has(`${item.mediaType}:${item.id}`)
  );
  const people =
    f === 'all'
      ? orderedTitles.filter((t): t is TitleResult => t.mediaType === 'person')
      : [];
  const collections = orderedTitles.filter((t) => t.mediaType === 'collection');
  const movies = orderedTitles.filter(
    (t): t is TitleResult => t.mediaType === 'movie'
  );
  const shows = orderedTitles.filter(
    (t): t is TitleResult => t.mediaType === 'tv'
  );
  const authors = orderedTitles.filter(
    (item): item is AuthorResult => item.mediaType === 'author'
  );
  const foundAlbums = orderedTitles.filter(
    (item): item is Album => item.mediaType === 'album'
  );
  const artists = orderedTitles.filter(
    (item): item is ArtistResult => item.mediaType === 'artist'
  );
  const magazines = orderedTitles.filter(
    (item): item is Magazine => item.mediaType === 'magazine'
  );
  const leagues = orderedTitles.filter(
    (item): item is League => item.mediaType === 'sports'
  );
  const podcasts = orderedTitles.filter(
    (item): item is PodcastResult => item.mediaType === 'podcast'
  );
  const foundBooks = sortSearchResults(books, sortField, sortOrder);
  // a plain name that turns out to be an author or a band: their books or music lead ("penn
  // cole", "radiohead"), unless the query asked for a kind of result or a film has that title
  const askedKind =
    !!intentInfo?.mediaType || !!intentInfo?.format || !!intentInfo?.role;
  const lead =
    f === 'all' && !sortField && !askedKind && term0
      ? nameLead({
          query: term0,
          authors,
          books: foundBooks.map((book) => ({
            creators: [book.author],
            title: book.title,
          })),
          artists,
          albums: foundAlbums.map((album) => ({
            creators: albumArtists(album),
            title: album.title,
          })),
          videos: [...movies, ...shows, ...collections],
        })
      : [];
  // within a section, the works by the named author or artist come first
  const albums = sortField
    ? foundAlbums
    : creatorFirst(foundAlbums, term0, albumArtists);
  const bookCards = sortField
    ? foundBooks
    : creatorFirst(
        foundBooks,
        term0,
        (book) => [book.author],
        (book) => book.firstPublishYear
      );
  const comicCards = sortSearchResults(comics, sortField, sortOrder);
  const nothing =
    titles !== null &&
    books !== null &&
    comics !== null &&
    !movies.length &&
    !collections.length &&
    !shows.length &&
    !people.length &&
    !authors.length &&
    !albums.length &&
    !artists.length &&
    !magazines.length &&
    !leagues.length &&
    !podcasts.length &&
    !bookCards.length &&
    !comicCards.length &&
    !topShown;
  // sections in the order the query asked for ("metallica live": albums first), else the usual
  const defaultSectionOrder = [
    'movie',
    'collection',
    'tv',
    'person',
    'album',
    'artist',
    'author',
    'book',
    'sports',
    'magazine',
    'comic',
    'podcast',
  ];
  const sectionRank = (type: string) => {
    if (lead.includes(type)) return lead.indexOf(type) - lead.length;
    const asked = intentInfo?.sections?.indexOf(type) ?? -1;
    return asked >= 0 && f === 'all'
      ? asked
      : 100 + defaultSectionOrder.indexOf(type);
  };
  // suggestions under the phone search box (desktop uses the one in the top bar)
  const phoneSuggestions = useSuggestionCombobox({
    term: q,
    // scoped to the filter: Music suggests artists, albums and songs from the music search
    enabled: f !== 'sports' && f !== 'magazine',
    scope: f,
    // the page already lists recent searches while the box is empty
    recent: q.trim() ? recent : [],
    // the phone box is focused when the page opens: stay closed until something is typed
    openOnFocus: false,
    onSearch: (value) => {
      setQ(value);
      const next = new URLSearchParams(p);
      next.delete('page');
      next.set('q', value);
      setP(next);
    },
  });

  return (
    <>
      <CategorySettingsNote error={extras.error} retry={extras.retry} />
      <header className="ph">
        <div className="ph-row">
          <div>
            {f !== 'all' && (
              <div className="eyebrow">
                {t('lumen.search.inScope', 'In {scope}', {
                  scope: scopeName(f),
                })}
              </div>
            )}
            <h1>{t('lumen.search.heading', 'Search')}</h1>
          </div>
        </div>
        {/* phones only: on desktop the top search bar is the search box (the mockup hides this one) */}
        <div className="search-suggest-anchor" id="sq-anchor">
          <label className="search" id="sq-label" htmlFor="sq">
            <Icon name="search" />
            <input
              id="sq"
              type="search"
              // This user-invoked search route focuses its visible phone search field; desktop uses the shared header.
              // eslint-disable-next-line jsx-a11y/no-autofocus
              autoFocus={!window.matchMedia('(min-width: 1040px)').matches}
              placeholder={ph}
              value={q}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="search"
              {...phoneSuggestions.inputProps}
              onChange={(e) => {
                typed.current.add(e.target.value);
                setQ(e.target.value);
                setParam('q', e.target.value);
              }}
              onKeyDown={(e) => {
                if (phoneSuggestions.handleKeyDown(e)) return;
                if (e.key !== 'Enter') return;
                remember(e.currentTarget.value);
                // phones: put the keyboard away so the results can be seen
                e.currentTarget.blur();
              }}
            />
          </label>
          {phoneSuggestions.list}
        </div>
        {!hasSearch && !!recent.length && (
          <Section
            title={t('lumen.search.recent', 'Recent searches')}
            action={
              <button className="link" onClick={forget}>
                {t('lumen.search.clear', 'Clear')}
              </button>
            }
          >
            <div className="recent">
              {recent.map((r) => (
                <button
                  key={r}
                  className="chip"
                  onClick={() => {
                    setQ(r);
                    setParam('q', r);
                  }}
                >
                  <Icon name="clock" size="sm" />
                  {r}
                </button>
              ))}
            </div>
          </Section>
        )}
        <div
          className="chips"
          role="group"
          aria-label={t('lumen.search.searchIn', 'Search in')}
        >
          {scopes.map((s) => (
            <button
              key={s}
              className="chip"
              aria-pressed={f === s}
              onClick={() => setParam('f', s)}
            >
              {scopeName(s)}
            </button>
          ))}
          {extras.list.some(({ key }) => key === 'game') && (
            <Link
              className="chip"
              to={
                '/software' + (term0 ? '?q=' + encodeURIComponent(term0) : '')
              }
            >
              {t('lumen.search.software', 'Software')}
            </Link>
          )}
          {phone && hasSearch && (
            <label className="sel sort-chip">
              <select
                aria-label={t('lumen.search.sortResults', 'Sort Results')}
                value={sortField ? `${sortField}:${sortOrder}` : ''}
                onChange={(event) => {
                  const next = new URLSearchParams(p);
                  next.delete('sort');
                  next.delete('order');
                  const [field, order] = event.target.value.split(':');
                  if (field) next.set('sort', field);
                  if (order) next.set('order', order);
                  setP(next, { replace: true });
                }}
              >
                <option value="">
                  {t('lumen.search.bestMatch', 'Best Match')}
                </option>
                {sortOptions.map(({ field, asc, desc }) => (
                  <optgroup key={field} label={sortFieldMessage(field)}>
                    <option value={`${field}:asc`}>
                      {sortMessage(field, 'asc', asc)}
                    </option>
                    <option value={`${field}:desc`}>
                      {sortMessage(field, 'desc', desc)}
                    </option>
                  </optgroup>
                ))}
              </select>
            </label>
          )}
        </div>
        {hasSearch && !phone && (
          <div className="toolbar">
            <label className="sel">
              <span className="lbl">
                {t('lumen.search.sortResults', 'Sort Results')}
              </span>
              <select
                value={sortField ? `${sortField}:${sortOrder}` : ''}
                onChange={(event) => {
                  const next = new URLSearchParams(p);
                  next.delete('sort');
                  next.delete('order');
                  const [field, order] = event.target.value.split(':');
                  if (field) next.set('sort', field);
                  if (order) next.set('order', order);
                  setP(next, { replace: true });
                }}
              >
                <option value="">
                  {t('lumen.search.bestMatch', 'Best Match')}
                </option>
                {sortOptions.map(({ field, asc, desc }) => (
                  <optgroup key={field} label={sortFieldMessage(field)}>
                    <option value={`${field}:asc`}>
                      {sortMessage(field, 'asc', asc)}
                    </option>
                    <option value={`${field}:desc`}>
                      {sortMessage(field, 'desc', desc)}
                    </option>
                  </optgroup>
                ))}
              </select>
            </label>
          </div>
        )}
        {hasDiscoveryFilters && (
          <div className="toolbar">
            <button
              type="button"
              className="chip"
              onClick={() => {
                const next = new URLSearchParams(p);
                for (const key of f === 'music'
                  ? musicSearchFilters
                  : videoFilterKeys)
                  next.delete(key);
                if (f !== 'music') next.delete('certificationMode');
                next.delete('page');
                setP(next, { replace: true });
              }}
            >
              {t('lumen.search.clearFilters', 'Clear Discovery Filters')}
            </button>
          </div>
        )}
      </header>
      {!hasSearch && (
        <Section title={t('lumen.search.browse', 'Browse')}>
          <div className="chips wrap">
            {(
              [
                ['/movies', scopeName('movie'), movieEnabled],
                ['/series', scopeName('tv'), tvEnabled],
                ['/books', scopeName('ebook'), prefs.showBooks && ebookEnabled],
                [
                  '/audiobooks',
                  scopeName('audio'),
                  prefs.showBooks && audiobookEnabled,
                ],
                [
                  '/soon',
                  t('lumen.search.comingSoon', 'Coming soon'),
                  movieEnabled,
                ],
              ] as const
            )
              .filter((x) => x[2])
              .map(([to, t]) => (
                <Link key={to} className="chip" to={to}>
                  {t}
                </Link>
              ))}
            {extras.list.map((e) => (
              <Link key={e.path} className="chip" to={e.path}>
                {e.label}
              </Link>
            ))}
          </div>
        </Section>
      )}
      {!hasSearch && !!trendingTitles?.length && (
        <Section title={t('lumen.search.trending', 'Trending this week')}>
          <div className="grid">
            {trendingTitles.slice(0, 12).map((m) => (
              <TitleCard key={m.mediaType + m.id} it={m} />
            ))}
          </div>
        </Section>
      )}
      {searching && (
        <p className="note searching" role="status">
          {t('lumen.search.searching', 'Searching…')}
        </p>
      )}
      {!searching && nothing && (
        <ServiceNote
          error={searchError}
          what={nothing ? 'search results' : 'some search results'}
          retryLabel={t('lumen.search.retry', 'Retry')}
          retry={() => {
            retryReply.current = lastReply.current;
            setAttempt((n) => n + 1);
          }}
        />
      )}
      {nothing && !searching && !searchError && (
        <div className="empty">
          <b>
            {disabledScope
              ? t(
                  'lumen.category.disabledForAccount',
                  'This category is turned off for your account.'
                )
              : term0
                ? f === 'all'
                  ? t('lumen.search.noMatches', 'No matches for “{term}”', {
                      term: term0,
                    })
                  : t(
                      'lumen.search.noScopeMatches',
                      'No {scope} for “{term}”',
                      { scope: scopeName(f).toLowerCase(), term: term0 }
                    )
                : t(
                    'lumen.search.noDiscoveryResults',
                    'No titles match these discovery filters.'
                  )}
          </b>
          {f !== 'all' ? (
            <button
              className="btn btn-tonal btn-sm"
              style={{ marginTop: 12 }}
              onClick={() => setParam('f', 'all')}
            >
              {t('lumen.search.searchEverything', 'Search everything')}
            </button>
          ) : (
            t(
              'lumen.search.tryFewerWords',
              'Try fewer words, an author or a narrator.'
            )
          )}
        </div>
      )}
      {f === 'all' && hasSearch && correctedQuery && !lead.length && (
        <p className="note search-spelling" role="status">
          {t('lumen.search.showingResultsFor', 'Showing results for {term}', {
            term: correctedQuery,
          })}
        </p>
      )}
      {f === 'all' &&
        hasSearch &&
        !correctedQuery &&
        // a query that names an author, a band or a title with its author is no misspelling
        !lead.length &&
        didYouMean &&
        didYouMean !== term0.toLocaleLowerCase() && (
          <p className="note search-spelling">
            {t('lumen.search.didYouMean', 'Did you mean')}{' '}
            <button
              type="button"
              className="link"
              onClick={() => {
                setQ(didYouMean);
                setParam('q', didYouMean);
              }}
            >
              {didYouMean}
            </button>
            ?
          </p>
        )}
      <div
        className={`results ${searching ? 'stale' : ''}`}
        onClickCapture={(e) => {
          if ((e.target as HTMLElement).closest('a,button')) remember(term0);
        }}
      >
        {topShown && <TopResultCard top={topShown} />}
        {(
          [
            [
              'movie',
              !!movies.length && (
                <Section title={t('lumen.search.section.movies', 'Movies')}>
                  <div className="grid">
                    {movies.map((m) => (
                      <TitleCard key={m.id} it={m} />
                    ))}
                  </div>
                </Section>
              ),
            ],
            [
              'collection',
              !!collections.length && (
                <Section
                  title={t('lumen.search.section.collections', 'Collections')}
                >
                  <div className="grid">
                    {collections.map((collection) => (
                      <CollectionCard
                        key={collection.id}
                        collection={collection}
                      />
                    ))}
                  </div>
                </Section>
              ),
            ],
            [
              'tv',
              !!shows.length && (
                <Section title={t('lumen.search.section.series', 'Series')}>
                  <div className="grid">
                    {shows.map((m) => (
                      <TitleCard key={m.id} it={m} />
                    ))}
                  </div>
                </Section>
              ),
            ],
            [
              'person',
              !!people.length && (
                <Section title={t('lumen.search.section.people', 'People')}>
                  <div className="grid">
                    {people.map((person) => (
                      <PersonCard key={person.id} person={person} />
                    ))}
                  </div>
                </Section>
              ),
            ],
            [
              'album',
              !!albums.length && (
                <Section title={t('lumen.search.section.albums', 'Albums')}>
                  <div className="sqg grid">
                    {albums.map((album) => (
                      <AlbumCard key={album.id} a={album} />
                    ))}
                  </div>
                </Section>
              ),
            ],
            [
              'artist',
              !!artists.length && (
                <Section title={t('lumen.search.section.artists', 'Artists')}>
                  <div className="chips wrap">
                    {artists.map((artist) => (
                      <Link
                        key={artist.id}
                        className="chip chip-with-face"
                        to={'/artist/' + encodeURIComponent(artist.id)}
                      >
                        <ChipFace src={resultArt(artist)} />
                        {artist.name}
                      </Link>
                    ))}
                  </div>
                </Section>
              ),
            ],
            [
              'author',
              !!authors.length && (
                <Section title={t('lumen.search.section.authors', 'Authors')}>
                  <div className="chips wrap">
                    {authors.map((author) => (
                      <Link
                        key={author.id}
                        className="chip chip-with-face"
                        to={'/author/' + encodeURIComponent(author.id)}
                      >
                        <ChipFace src={resultArt(author)} />
                        {author.name}
                      </Link>
                    ))}
                  </div>
                </Section>
              ),
            ],
            [
              'book',
              !!bookCards.length && (
                <Section
                  title={
                    f === 'audio' || !ebookEnabled
                      ? t('lumen.search.section.audiobooks', 'Audiobooks')
                      : f === 'ebook' || !audiobookEnabled
                        ? t('lumen.search.section.books', 'Books')
                        : t(
                            'lumen.search.section.booksAndAudiobooks',
                            'Books & audiobooks'
                          )
                  }
                >
                  <div className={`grid ${f === 'audio' ? 'sqg' : ''}`}>
                    {bookCards.map((b) => (
                      <BookCard key={`${b.id}:${b.bookFormat ?? ''}`} b={b} />
                    ))}
                  </div>
                </Section>
              ),
            ],
            [
              'sports',
              !!leagues.length && (
                <Section title={t('lumen.search.section.leagues', 'Leagues')}>
                  <div className="sqg grid">
                    {leagues.map((league) => (
                      <LeagueCard key={league.id} league={league} />
                    ))}
                  </div>
                </Section>
              ),
            ],
            [
              'magazine',
              !!magazines.length && (
                <Section
                  title={t('lumen.search.section.magazines', 'Magazines')}
                >
                  <div className="grid">
                    {magazines.map((magazine) => (
                      <MagazineCard key={magazine.id} magazine={magazine} />
                    ))}
                  </div>
                </Section>
              ),
            ],
            [
              'comic',
              !!comicCards.length && (
                <Section
                  title={t(
                    'lumen.search.section.comicsManga',
                    'Comics & manga'
                  )}
                >
                  <div className="comic-grid grid">
                    {comicCards.map((w) => (
                      <ComicCard key={w.id} w={w} />
                    ))}
                  </div>
                </Section>
              ),
            ],
            [
              'podcast',
              !!podcasts.length && (
                <Section title={t('lumen.search.section.podcasts', 'Podcasts')}>
                  <div className="sqg grid">
                    {podcasts.map((show, index) => (
                      <PodcastShowCard
                        key={`${show.id}-${index}`}
                        show={show}
                      />
                    ))}
                  </div>
                </Section>
              ),
            ],
          ] as [string, ReactNode][]
        )
          .sort(([left], [right]) => sectionRank(left) - sectionRank(right))
          .map(([type, node]) => (
            <Fragment key={type}>{node}</Fragment>
          ))}
      </div>
      {/* some providers failed but others answered: one quiet line, not an error card */}
      {!searching && !nothing && searchError && (
        <p className="note search-service-note" role="status">
          {t(
            'lumen.search.someSourcesFailed',
            'Some sources didn’t answer ({sources}).',
            {
              sources:
                failedSources
                  .map((source) =>
                    source === 'books' || source === 'Books'
                      ? t('lumen.search.source.books', 'Books')
                      : source === 'comics' || source === 'Comics'
                        ? t('lumen.search.source.comics', 'Comics')
                        : source === 'Movies & TV'
                          ? t('lumen.search.source.video', 'Movies & TV')
                          : source === 'Music'
                            ? t('lumen.search.source.music', 'Music')
                            : source === 'Authors'
                              ? t('lumen.search.source.authors', 'Authors')
                              : source === 'Magazines'
                                ? t(
                                    'lumen.search.source.magazines',
                                    'Magazines'
                                  )
                                : source === 'Podcasts'
                                  ? t(
                                      'lumen.search.source.podcasts',
                                      'Podcasts'
                                    )
                                  : t(
                                      'lumen.search.source.titles',
                                      'Movies, series and music'
                                    )
                  )
                  .join(', ') ||
                t('lumen.search.source.some', 'some providers'),
            }
          )}{' '}
          <button
            type="button"
            className="link"
            onClick={() => {
              retryReply.current = lastReply.current;
              setAttempt((n) => n + 1);
            }}
          >
            {t('lumen.search.retry', 'Retry')}
          </button>
        </p>
      )}
      {showSeries && seriesTerm === term0 && (
        <BookSeriesResults
          query={term0}
          format={seriesFormat}
          limit={6}
          section={{
            title: t('lumen.search.bookSeries', 'Book Series'),
            link: [
              t('lumen.search.viewAllSeries', 'View All Series Results'),
              '/book-series?' +
                new URLSearchParams({
                  query: term0,
                  ...(seriesFormat ? { format: seriesFormat } : {}),
                }),
            ],
          }}
        />
      )}
      {hasSearch && (resultPage > 1 || totalPages > 1) && (
        <nav
          className="toolbar"
          aria-label={t('lumen.search.resultPages', 'Search Result Pages')}
        >
          <button
            className="btn btn-quiet btn-sm"
            type="button"
            disabled={searching || resultPage <= 1}
            onClick={() => moveResultPage(resultPage - 1)}
          >
            {t('lumen.search.previousPage', 'Previous Page')}
          </button>
          <span className="note">
            {t('lumen.search.page', 'Page {page}', { page: resultPage })}
          </span>
          <button
            className="btn btn-quiet btn-sm"
            type="button"
            disabled={
              searching ||
              (nothing && !!searchError) ||
              resultPage >= totalPages
            }
            onClick={() => moveResultPage(resultPage + 1)}
          >
            {t('lumen.search.nextPage', 'Next Page')}
          </button>
        </nav>
      )}
    </>
  );
}
