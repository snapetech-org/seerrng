// The suggestions dropdown under a search box: query suggestions ("Nate Bargatze stand-up
// specials", "Did you mean"), recent searches, people and titles. A combobox: arrow keys move,
// Enter opens, Escape closes; taps and clicks keep the keyboard up until something is chosen.
// Every search box uses it: the top bar, the Search page and the section pages (Music,
// Podcasts), each scoped to what it searches.
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { useNavigate } from 'react-router-dom';
import { artUrl, type MusicServiceSummary } from '../api';
import { useAuth } from '../auth';
import { hasMusicPagesService, type TrackRequestStatus } from '../extras';
import { useApi, usePublicSettings } from '../hooks';
import { useLumenLocale } from '../i18n';
import { Icon } from '../icons';
import { resultArt } from '../resultArt';
import {
  scopeKinds,
  scopeSuggestions,
  suggestionHref,
  useArtistSuggestions,
  useMusicSuggestions,
  usePodcastSuggestions,
  useSearchSuggestions,
  type SuggestionItem,
  type SuggestionReply,
  type SuggestionScope,
} from '../searchSuggest';
import '../styles/search-suggest.css';
import { canRequestMusic } from './detail';

type Group = 'queries' | 'recent' | 'people' | 'titles' | 'songs';
type Option = {
  key: string;
  group: Group;
  label: string;
  detail?: string;
  image?: string;
  shape?: 'round' | 'square';
  owned?: boolean;
  correction?: boolean;
  query?: string;
  href?: string;
  item?: SuggestionItem;
};

// one shared empty list: a new [] on every render would reset the highlighted row
const NO_RECENT: string[] = [];

// songs and podcast shows carry their picture in `image`; everything else by kind (an artist
// or album without one still has SeerrNG's artist-image / album-art lookup)
const thumb = (item: SuggestionItem) =>
  item.mediaType === 'track' || item.mediaType === 'podcast'
    ? (artUrl(item.image) ?? '')
    : resultArt(item, 'w92');
const isPersonLike = (item: SuggestionItem) =>
  item.mediaType === 'person' ||
  item.mediaType === 'artist' ||
  item.mediaType === 'author';
const isSquare = (item: SuggestionItem) =>
  item.mediaType === 'album' ||
  item.mediaType === 'track' ||
  item.mediaType === 'podcast';

/**
 * Whether this person can use the music search (Aurral or Lidarr behind it, and music
 * request access): the same check, and the same cached asks, as the Music page.
 */
export function useMusicSearchReady(wanted: boolean) {
  const { user } = useAuth();
  const publicSettings = usePublicSettings();
  const services = useApi<MusicServiceSummary[]>(
    wanted && user ? '/service/music' : null
  );
  const trackStatus = useApi<TrackRequestStatus>(
    wanted && user && publicSettings?.trackRequestsEnabled
      ? '/music/track-requests/status'
      : null
  );
  return (
    wanted &&
    canRequestMusic(user?.permissions) &&
    hasMusicPagesService(services.data, trackStatus.data)
  );
}

export function useSuggestionCombobox({
  term,
  enabled,
  recent = NO_RECENT,
  onSearch,
  onPick,
  openOnFocus = true,
  scope = 'all',
}: {
  term: string;
  enabled: boolean;
  /** Recent searches of this account, newest first. */
  recent?: string[];
  /** Runs a search for a chosen query suggestion or recent search. */
  onSearch: (query: string) => void;
  /** Takes a chosen person or title instead of opening its page (a filter field). */
  onPick?: (item: SuggestionItem) => void;
  /**
   * False keeps the list closed when the box gains focus until something is typed (or
   * ArrowDown): a box focused on arrival must not cover the results it shows.
   */
  openOnFocus?: boolean;
  /**
   * What the box searches: 'all', a section's kind ('movie', 'tv', 'ebook', 'audio',
   * 'comic'), 'music' (artists, albums and songs from the music search), 'podcast' (shows
   * from the podcast search) or 'artist' (an artist field: artists only).
   */
  scope?: SuggestionScope;
}) {
  const { t } = useLumenLocale();
  const nav = useNavigate();
  const listId = useId();
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [active, setActive] = useState(-1);
  const [broken, setBroken] = useState<ReadonlySet<string>>(() => new Set());
  const trimmed = term.trim();
  const asking = enabled && focused && !dismissed;
  const musicReady = useMusicSearchReady(
    scope === 'music' || scope === 'artist'
  );
  // Music and Podcasts ask the searches their pages make (one answer for both); without
  // the music search, Music narrows the shared suggestions to albums and artists
  const source =
    scope === 'podcast'
      ? 'podcast'
      : scope === 'artist'
        ? 'artist'
        : scope === 'music' && musicReady
          ? 'music'
          : 'shared';
  const shared = useSearchSuggestions(
    term,
    asking && source === 'shared',
    scopeKinds(scope)
  );
  const music = useMusicSuggestions(term, asking && source === 'music');
  const podcasts = usePodcastSuggestions(term, asking && source === 'podcast');
  const artists = useArtistSuggestions(
    term,
    asking && source === 'artist',
    musicReady
  );
  const scopedShared = useMemo(
    () => scopeSuggestions(shared, scope),
    [shared, scope]
  );
  const reply: SuggestionReply | null =
    source === 'music'
      ? music
      : source === 'podcast'
        ? podcasts
        : source === 'artist'
          ? artists
          : scopedShared;
  // typing reopens a dismissed list; a term that merely arrives with the page does not
  const lastTerm = useRef(trimmed);
  useEffect(() => {
    if (lastTerm.current === trimmed) return;
    lastTerm.current = trimmed;
    setDismissed(false);
  }, [trimmed]);

  // a box that takes its picks keeps rows without a page of their own
  const picking = Boolean(onPick);
  const options = useMemo<Option[]>(() => {
    const list: Option[] = [];
    const lower = trimmed.toLocaleLowerCase();
    for (const entry of reply?.queries ?? []) {
      list.push({
        key: `q:${entry.text}`,
        group: 'queries',
        label: entry.text,
        correction: entry.kind === 'correction',
        query: entry.text,
      });
    }
    for (const entry of recent
      .filter(
        (text) =>
          text.toLocaleLowerCase() !== lower &&
          (!lower || text.toLocaleLowerCase().startsWith(lower))
      )
      .slice(0, lower ? 2 : 5)) {
      list.push({
        key: `r:${entry}`,
        group: 'recent',
        label: entry,
        query: entry,
      });
    }
    const items: [SuggestionItem, Group][] = [
      ...(reply?.people ?? []).map((item): [SuggestionItem, Group] => [
        item,
        'people',
      ]),
      ...(reply?.titles ?? []).map((item): [SuggestionItem, Group] => [
        item,
        isPersonLike(item) ? 'people' : 'titles',
      ]),
      ...(reply?.songs ?? []).map((item): [SuggestionItem, Group] => [
        item,
        'songs',
      ]),
    ];
    for (const [item, group] of items) {
      const href = suggestionHref(item);
      if (!href && !item.query && !picking) continue;
      list.push({
        key: `${item.mediaType}:${item.id}`,
        group,
        label: item.title,
        detail: [item.year, item.subtitle].filter(Boolean).join(' · '),
        image: thumb(item),
        shape: isPersonLike(item)
          ? 'round'
          : isSquare(item)
            ? 'square'
            : undefined,
        owned: item.owned,
        href: href ?? undefined,
        query: item.query,
        item,
      });
    }
    return list;
  }, [reply, recent, trimmed, picking]);

  useEffect(() => {
    setActive(-1);
  }, [options]);

  const open = enabled && focused && !dismissed && options.length > 0;
  const choose = (option: Option) => {
    setDismissed(true);
    setActive(-1);
    if (onPick && option.item) onPick(option.item);
    else if (option.href) nav(option.href);
    else if (option.query) onSearch(option.query);
  };

  /** Handles a key in the box; true when the dropdown used it. */
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      setDismissed(true);
      return true;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (dismissed && enabled) {
        // a closed list opens (and asks for suggestions) before moving
        event.preventDefault();
        setDismissed(false);
        return true;
      }
      if (!options.length) return false;
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((current) => {
        const next = current + step;
        if (next < -1) return options.length - 1;
        if (next >= options.length) return -1;
        return next;
      });
      return true;
    }
    if (event.key === 'Enter' && open && active >= 0 && options[active]) {
      event.preventDefault();
      choose(options[active]);
      return true;
    }
    if (event.key === 'Enter') setDismissed(true);
    return false;
  };

  const optionId = (index: number) => `${listId}-option-${index}`;
  const inputProps = {
    // the box stays a search box (its native role); the list is tied to it by aria-controls
    // and the highlighted option by aria-activedescendant
    'aria-controls': open ? listId : undefined,
    'aria-autocomplete': 'list' as const,
    'aria-activedescendant': open && active >= 0 ? optionId(active) : undefined,
    onFocus: () => {
      setFocused(true);
      if (!openOnFocus) setDismissed(true);
    },
    onBlur: () => setFocused(false),
  };

  const musical = scope === 'music' || scope === 'artist';
  const headings: Record<Group, string> = {
    queries: t('lumen.search.suggest.queries', 'Searches'),
    recent: t('lumen.search.suggest.recent', 'Recent'),
    people: musical
      ? t('lumen.search.suggest.artists', 'Artists')
      : t('lumen.search.suggest.people', 'People'),
    titles: musical
      ? t('lumen.search.suggest.albums', 'Albums')
      : scope === 'podcast'
        ? t('lumen.search.suggest.shows', 'Shows')
        : t('lumen.search.suggest.titles', 'Titles'),
    songs: t('lumen.search.suggest.songs', 'Songs'),
  };
  const groups: ReactNode[] = [];
  for (const group of [
    'queries',
    'recent',
    'people',
    'titles',
    'songs',
  ] as const) {
    const members = options
      .map((option, position) => ({ option, position }))
      .filter(({ option }) => option.group === group);
    if (!members.length) continue;
    groups.push(
      <div
        className="suggest-group"
        role="group"
        aria-label={headings[group]}
        key={group}
      >
        <div className="suggest-heading" aria-hidden="true">
          {headings[group]}
        </div>
        {members.map(({ option, position }) => {
          const shape = option.shape ?? '';
          return (
            // a combobox option: focus stays in the search box, which handles the arrow keys,
            // Enter and Escape (aria-activedescendant points here), so the option takes none
            // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus
            <div
              key={option.key}
              id={optionId(position)}
              role="option"
              aria-selected={position === active}
              className="suggest-option"
              data-group={group}
              // keep focus (and the phone keyboard) in the box until a choice is made
              onPointerDown={(event) => event.preventDefault()}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setActive(position)}
              onClick={() => choose(option)}
            >
              {group === 'queries' || group === 'recent' ? (
                <span className="suggest-icon" aria-hidden="true">
                  <Icon
                    name={group === 'recent' ? 'clock' : 'search'}
                    size="sm"
                  />
                </span>
              ) : option.image && !broken.has(option.image) ? (
                <img
                  className={`suggest-thumb ${shape}`}
                  src={option.image}
                  alt=""
                  loading="lazy"
                  // a picture that does not load leaves the plain tile, not a broken icon
                  onError={() =>
                    setBroken((current) =>
                      new Set(current).add(option.image as string)
                    )
                  }
                />
              ) : (
                <span
                  className={`suggest-thumb placeholder ${shape}`}
                  aria-hidden="true"
                />
              )}
              <span className="suggest-text">
                <span className="suggest-label">
                  {option.correction && (
                    <span className="suggest-hint">
                      {t(
                        'lumen.search.suggest.didYouMean',
                        'Did you mean'
                      )}{' '}
                    </span>
                  )}
                  {option.label}
                </span>
                {option.detail && (
                  <span className="suggest-detail">{option.detail}</span>
                )}
              </span>
              {option.owned && (
                <span className="suggest-owned">
                  {t('lumen.search.suggest.owned', 'In library')}
                </span>
              )}
            </div>
          );
        })}
      </div>
    );
  }
  const list = open ? (
    <div
      className="suggest"
      id={listId}
      role="listbox"
      aria-label={t('lumen.search.suggest.label', 'Search suggestions')}
    >
      {groups}
    </div>
  ) : null;

  return {
    open,
    inputProps,
    handleKeyDown,
    list,
    close: () => setDismissed(true),
  };
}
