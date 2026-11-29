// The suggestions dropdown under a search box: query suggestions ("Nate Bargatze stand-up
// specials", "Did you mean"), recent searches, people and titles. A combobox: arrow keys move,
// Enter opens, Escape closes; taps and clicks keep the keyboard up until something is chosen.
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
import { tmdbImg } from '../api';
import { useLumenLocale } from '../i18n';
import { Icon } from '../icons';
import {
  suggestionHref,
  useSearchSuggestions,
  type SuggestionItem,
} from '../searchSuggest';
import '../styles/search-suggest.css';

type Option = {
  key: string;
  group: 'queries' | 'recent' | 'people' | 'titles';
  label: string;
  detail?: string;
  image?: string;
  owned?: boolean;
  correction?: boolean;
  query?: string;
  href?: string;
};

const thumb = (item: SuggestionItem) =>
  item.posterPath?.startsWith('/') ? tmdbImg(item.posterPath, 'w92') : '';

export function useSuggestionCombobox({
  term,
  enabled,
  recent = [],
  onSearch,
  openOnFocus = true,
}: {
  term: string;
  enabled: boolean;
  /** Recent searches of this account, newest first. */
  recent?: string[];
  /** Runs a search for a chosen query suggestion or recent search. */
  onSearch: (query: string) => void;
  /**
   * False keeps the list closed when the box gains focus until something is typed (or
   * ArrowDown): a box focused on arrival must not cover the results it shows.
   */
  openOnFocus?: boolean;
}) {
  const { t } = useLumenLocale();
  const nav = useNavigate();
  const listId = useId();
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [active, setActive] = useState(-1);
  const trimmed = term.trim();
  const reply = useSearchSuggestions(term, enabled && focused && !dismissed);
  // typing reopens a dismissed list; a term that merely arrives with the page does not
  const lastTerm = useRef(trimmed);
  useEffect(() => {
    if (lastTerm.current === trimmed) return;
    lastTerm.current = trimmed;
    setDismissed(false);
  }, [trimmed]);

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
    for (const item of [...(reply?.people ?? []), ...(reply?.titles ?? [])]) {
      const href = suggestionHref(item);
      if (!href) continue;
      const person =
        item.mediaType === 'person' ||
        item.mediaType === 'artist' ||
        item.mediaType === 'author';
      list.push({
        key: `${item.mediaType}:${item.id}`,
        group: person ? 'people' : 'titles',
        label: item.title,
        detail: [item.year, item.subtitle].filter(Boolean).join(' · '),
        image: thumb(item),
        owned: item.owned,
        href,
      });
    }
    return list;
  }, [reply, recent, trimmed]);

  useEffect(() => {
    setActive(-1);
  }, [options]);

  const open = enabled && focused && !dismissed && options.length > 0;
  const choose = (option: Option) => {
    setDismissed(true);
    setActive(-1);
    if (option.href) nav(option.href);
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

  const headings: Record<Option['group'], string> = {
    queries: t('lumen.search.suggest.queries', 'Searches'),
    recent: t('lumen.search.suggest.recent', 'Recent'),
    people: t('lumen.search.suggest.people', 'People'),
    titles: t('lumen.search.suggest.titles', 'Titles'),
  };
  const groups: ReactNode[] = [];
  for (const group of ['queries', 'recent', 'people', 'titles'] as const) {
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
              ) : option.image ? (
                <img
                  className={`suggest-thumb ${group === 'people' ? 'round' : ''}`}
                  src={option.image}
                  alt=""
                  loading="lazy"
                />
              ) : (
                <span
                  className={`suggest-thumb placeholder ${group === 'people' ? 'round' : ''}`}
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
