import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useLumenLocale } from '../i18n';
import { Icon } from '../icons';
import { useExperience, useYouPage } from '../settings';
import {
  entryHref,
  filterSettingsEntries,
  searchSettings,
  SECTION_KEYS,
  SETTINGS_REGISTRY,
  type SettingsEntry,
  type SettingsScope,
} from '../settings/registry';
import '../styles/search-suggest.css';

const RECENT_STORAGE_KEY = 'lumen-settings-recent-searches';
const MAX_RECENT_SEARCHES = 5;
const SETTINGS_PATH_RE = /^\/(?:me(?:\/|$)|admin(?:\/|$)|household\/|setup$)/;

function readRecentSettingsSearches(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed
          .filter((item): item is string => typeof item === 'string')
          .map((item) => item.trim())
          .filter(Boolean)
          .slice(0, MAX_RECENT_SEARCHES)
      : [];
  } catch {
    return [];
  }
}

function writeRecentSettingsSearches(items: string[]) {
  try {
    localStorage.setItem(
      RECENT_STORAGE_KEY,
      JSON.stringify(items.slice(0, MAX_RECENT_SEARCHES))
    );
  } catch {
    // Ignore storage failures in restricted contexts.
  }
}

function clearRecentSettingsStorage() {
  try {
    localStorage.removeItem(RECENT_STORAGE_KEY);
  } catch {
    // Ignore storage failures in restricted contexts.
  }
}

type SearchOption =
  | {
      kind: 'result';
      key: string;
      entry: SettingsEntry;
      title: string;
      section: string;
      help: string;
    }
  | {
      kind: 'didYouMean';
      key: string;
      term: string;
      entry: SettingsEntry;
    }
  | {
      kind: 'lookingFor';
      key: string;
      entry: SettingsEntry;
      title: string;
      section: string;
    };

export function SettingsSearch({
  context,
  value,
  onValueChange,
  label,
}: {
  context: SettingsScope;
  value?: string;
  onValueChange?: (next: string) => void;
  label?: string;
}) {
  const { t } = useLumenLocale();
  const navigate = useNavigate();
  const youView = useYouPage();
  // Profiles are presentation, never permission: the server keeps enforcing permissions and profiles can only hide, never grant.
  const experience = useExperience();
  const isAdmin = experience.isAdmin;
  const [internalQuery, setInternalQuery] = useState('');
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [active, setActive] = useState(-1);
  const [recent, setRecent] = useState<string[]>(() =>
    readRecentSettingsSearches()
  );
  const inputRef = useRef<HTMLInputElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const pointerDownOutsideRef = useRef(false);
  const listId = useId();

  useEffect(() => {
    if (!focused) return;
    let raf = 0;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && wrapRef.current?.contains(target)) {
        pointerDownOutsideRef.current = false;
        return;
      }
      pointerDownOutsideRef.current = true;
    };
    const handlePointerUp = () => {
      if (!pointerDownOutsideRef.current) return;
      raf = window.requestAnimationFrame(() => {
        pointerDownOutsideRef.current = false;
        if (document.activeElement !== inputRef.current) {
          setFocused(false);
        }
      });
    };
    window.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('pointerup', handlePointerUp, true);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('pointerup', handlePointerUp, true);
    };
  }, [focused]);

  const query = value ?? internalQuery;
  const setQuery = (next: string) => {
    if (value === undefined) setInternalQuery(next);
    onValueChange?.(next);
  };

  const visibleEntries = useMemo(
    () =>
      filterSettingsEntries(SETTINGS_REGISTRY, {
        isAdmin,
        youView,
        hiddenSettings: experience.hiddenSettings,
        features: experience.features,
      }),
    [isAdmin, youView, experience.hiddenSettings, experience.features]
  );

  const searchResult = useMemo(
    () =>
      searchSettings(query, visibleEntries, {
        limit: 8,
        context,
        localize: (item) => ({
          title: t(item.titleKey, item.title),
          help: t(item.helpKey, item.help),
          section: t(SECTION_KEYS[item.section], item.section),
        }),
      }),
    [query, visibleEntries, context, t]
  );

  const options = useMemo<SearchOption[]>(() => {
    const list: SearchOption[] = [];
    for (const match of searchResult.results) {
      list.push({
        kind: 'result',
        key: `result:${match.entry.id}`,
        entry: match.entry,
        title: match.localizedTitle,
        section: match.localizedSection,
        help: match.localizedHelp,
      });
    }
    if (searchResult.didYouMean) {
      list.push({
        kind: 'didYouMean',
        key: `dym:${searchResult.didYouMean.term}`,
        term: searchResult.didYouMean.term,
        entry: searchResult.didYouMean.entry,
      });
    }
    for (const item of searchResult.lookingFor) {
      list.push({
        kind: 'lookingFor',
        key: `lf:${item.id}`,
        entry: item,
        title: t(item.titleKey, item.title),
        section: t(SECTION_KEYS[item.section], item.section),
      });
    }
    return list;
  }, [searchResult, t]);

  useEffect(() => {
    setActive(-1);
  }, [options]);

  const trimmed = query.trim();
  const showDropdown = focused && !dismissed && trimmed.length > 0;

  const saveRecentTerm = (term: string) => {
    const cleaned = term.trim();
    if (!cleaned) return;
    const lowered = cleaned.toLowerCase();
    const next = [
      cleaned,
      ...recent.filter((item) => item.toLowerCase() !== lowered),
    ].slice(0, MAX_RECENT_SEARCHES);
    setRecent(next);
    writeRecentSettingsSearches(next);
  };

  const navigateToEntry = (item: SettingsEntry, historyTerm?: string) => {
    saveRecentTerm(historyTerm ?? (trimmed || t(item.titleKey, item.title)));
    setDismissed(true);
    setFocused(false);
    setActive(-1);
    navigate(entryHref(item), {
      state: { settingsSearchTs: Date.now(), anchor: item.anchor },
    });
  };

  const pickOption = (option: SearchOption) => {
    if (option.kind === 'didYouMean') {
      setQuery(option.term);
      setDismissed(false);
      setActive(-1);
      inputRef.current?.focus();
      return;
    }
    navigateToEntry(option.entry, trimmed || option.title);
  };

  const clearRecent = () => {
    setRecent([]);
    clearRecentSettingsStorage();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape' && showDropdown) {
      event.preventDefault();
      setDismissed(true);
      setActive(-1);
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!trimmed) return;
      if (dismissed) {
        event.preventDefault();
        setDismissed(false);
        return;
      }
      if (!options.length) return;
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((current) => {
        const next = current + step;
        if (next < -1) return options.length - 1;
        if (next >= options.length) return -1;
        return next;
      });
      return;
    }
    if (event.key === 'Enter' && trimmed) {
      if (active >= 0 && options[active]) {
        event.preventDefault();
        pickOption(options[active]);
      } else if (options.length > 0 && options[0].kind === 'result') {
        event.preventDefault();
        pickOption(options[0]);
      } else if (searchResult.didYouMean) {
        event.preventDefault();
        setQuery(searchResult.didYouMean.term);
        setDismissed(false);
      }
    }
  };

  const optionId = (index: number) => `${listId}-opt-${index}`;
  const searchLabel =
    label ?? t('lumen.settingsSearch.placeholder', 'Search settings…');

  const resultItems = options.filter((o) => o.kind === 'result');
  const didYouMeanItem = options.find((o) => o.kind === 'didYouMean');
  const lookingForItems = options.filter((o) => o.kind === 'lookingFor');

  return (
    <div ref={wrapRef} className="settings-search-wrap">
      <div className="search-suggest-anchor settings-search-anchor">
        <label className="search settings-search-box">
          <Icon name="search" size="sm" />
          <input
            ref={inputRef}
            type="search"
            value={query}
            aria-label={searchLabel}
            placeholder={searchLabel}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            aria-controls={showDropdown ? listId : undefined}
            aria-autocomplete="list"
            aria-activedescendant={
              showDropdown && active >= 0 ? optionId(active) : undefined
            }
            onFocus={() => {
              pointerDownOutsideRef.current = false;
              setFocused(true);
              setRecent(readRecentSettingsSearches());
            }}
            onBlur={() => {
              if (pointerDownOutsideRef.current) return;
              setFocused(false);
            }}
            onChange={(event) => {
              setQuery(event.target.value);
              setDismissed(false);
              setFocused(true);
            }}
            onKeyDown={handleKeyDown}
          />
        </label>

        {showDropdown && (
          <div
            id={listId}
            className="suggest settings-suggest"
            role="listbox"
            tabIndex={-1}
            aria-label={t(
              'lumen.settingsSearch.suggestions',
              'Settings suggestions'
            )}
            onMouseDown={(event) => event.preventDefault()}
          >
            {resultItems.length > 0 && (
              <div
                className="suggest-group"
                role="group"
                aria-label={t('lumen.settingsSearch.matches', 'Settings')}
              >
                <div className="suggest-heading" aria-hidden="true">
                  {t('lumen.settingsSearch.matches', 'Settings')}
                </div>
                {resultItems.map((option) => {
                  const position = options.indexOf(option);
                  return (
                    // focus remains in the search box; keyboard handled via aria-activedescendant
                    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus
                    <div
                      key={option.key}
                      id={optionId(position)}
                      role="option"
                      aria-selected={position === active}
                      className="suggest-option settings-suggest-option"
                      onPointerDown={(event) => event.preventDefault()}
                      onMouseDown={(event) => event.preventDefault()}
                      onMouseEnter={() => setActive(position)}
                      onClick={() => pickOption(option)}
                    >
                      <span className="suggest-text">
                        <span className="settings-suggest-top">
                          <span className="suggest-label">{option.title}</span>
                          <span className="settings-suggest-section">
                            {option.section}
                          </span>
                        </span>
                        <span className="settings-suggest-help">
                          {option.help}
                        </span>
                      </span>
                    </div>
                  );
                })}
              </div>
            )}

            {didYouMeanItem && (
              <div
                className="suggest-group"
                role="group"
                aria-label={t(
                  'lumen.search.suggest.didYouMean',
                  'Did you mean'
                )}
              >
                <div className="suggest-heading" aria-hidden="true">
                  {t('lumen.search.suggest.didYouMean', 'Did you mean')}
                </div>
                {(() => {
                  const position = options.indexOf(didYouMeanItem);
                  return (
                    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus
                    <div
                      id={optionId(position)}
                      role="option"
                      aria-selected={position === active}
                      className="suggest-option"
                      onPointerDown={(event) => event.preventDefault()}
                      onMouseDown={(event) => event.preventDefault()}
                      onMouseEnter={() => setActive(position)}
                      onClick={() => pickOption(didYouMeanItem)}
                    >
                      <span className="suggest-icon" aria-hidden="true">
                        <Icon name="search" size="sm" />
                      </span>
                      <span className="suggest-text">
                        <span className="suggest-label">
                          <span className="suggest-hint">
                            {t(
                              'lumen.search.suggest.didYouMean',
                              'Did you mean'
                            )}{' '}
                          </span>
                          <b>{didYouMeanItem.term}</b>
                        </span>
                      </span>
                    </div>
                  );
                })()}
              </div>
            )}

            {lookingForItems.length > 0 && (
              <div
                className="suggest-group"
                role="group"
                aria-label={t('lumen.settingsSearch.lookingFor', 'Looking for')}
              >
                <div className="suggest-heading" aria-hidden="true">
                  {t('lumen.settingsSearch.lookingFor', 'Looking for')}
                </div>
                {lookingForItems.map((option) => {
                  const position = options.indexOf(option);
                  return (
                    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus
                    <div
                      key={option.key}
                      id={optionId(position)}
                      role="option"
                      aria-selected={position === active}
                      className="suggest-option"
                      onPointerDown={(event) => event.preventDefault()}
                      onMouseDown={(event) => event.preventDefault()}
                      onMouseEnter={() => setActive(position)}
                      onClick={() => pickOption(option)}
                    >
                      <span className="suggest-text">
                        <span className="settings-suggest-top">
                          <span className="suggest-label">{option.title}</span>
                          <span className="settings-suggest-section">
                            {option.section}
                          </span>
                        </span>
                      </span>
                    </div>
                  );
                })}
              </div>
            )}

            {options.length === 0 && (
              <p className="settings-suggest-empty" role="status">
                {t(
                  'lumen.settingsSearch.noMatches',
                  'No matching settings found.'
                )}
              </p>
            )}
          </div>
        )}
      </div>

      {!trimmed && recent.length > 0 && (
        <div
          className="settings-recent"
          role="region"
          aria-label={t('lumen.search.suggest.recent', 'Recent')}
        >
          <span className="settings-recent-label">
            {t('lumen.search.suggest.recent', 'Recent')}
          </span>
          <div className="chips settings-recent-chips">
            {recent.map((term) => (
              <button
                key={term}
                type="button"
                className="chip"
                onClick={() => {
                  setQuery(term);
                  setDismissed(false);
                  setFocused(true);
                  inputRef.current?.focus();
                }}
              >
                {term}
              </button>
            ))}
            <button
              type="button"
              className="chip music-recent-clear settings-recent-clear"
              onClick={clearRecent}
            >
              {t('lumen.settingsSearch.clearRecent', 'Clear')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Expands any collapsed parent <details>/<PhoneSection>, scrolls the target
 * #anchor into view, and applies a 2-second visual highlight after navigation.
 */
export function SettingsAnchorEffect() {
  const location = useLocation();
  const navTs =
    (location.state as { settingsSearchTs?: number } | null)
      ?.settingsSearchTs ?? 0;

  useEffect(() => {
    if (!SETTINGS_PATH_RE.test(location.pathname)) return;
    const rawId = decodeURIComponent(location.hash.replace(/^#/, '')).trim();
    if (!rawId) return;

    let cancelled = false;
    let clearHitTimer = 0;
    let observer: MutationObserver | undefined;
    let giveUpTimer = 0;

    const highlightTarget = (el: HTMLElement): boolean => {
      if (cancelled) return true;
      let current: HTMLElement | null = el;
      while (current) {
        if (current instanceof HTMLDetailsElement) current.open = true;
        current = current.parentElement;
      }
      if (!(el instanceof HTMLDetailsElement)) {
        const directDetails = el.querySelectorAll<HTMLDetailsElement>(
          ':scope > details, :scope > details.phone-section'
        );
        for (const box of directDetails) box.open = true;
      }

      window.requestAnimationFrame(() => {
        if (cancelled) return;
        el.scrollIntoView({ behavior: 'auto', block: 'start' });
        el.classList.remove('settings-search-hit');
        void el.offsetWidth;
        el.classList.add('settings-search-hit');
        clearHitTimer = window.setTimeout(() => {
          el.classList.remove('settings-search-hit');
        }, 2000);
      });
      return true;
    };

    const tryResolve = () => {
      const target = document.getElementById(rawId);
      if (!target) return false;
      observer?.disconnect();
      window.clearTimeout(giveUpTimer);
      return highlightTarget(target);
    };

    if (!tryResolve()) {
      const container = document.getElementById('view') ?? document.body;
      observer = new MutationObserver(() => {
        void tryResolve();
      });
      observer.observe(container, { childList: true, subtree: true });
      giveUpTimer = window.setTimeout(() => {
        observer?.disconnect();
      }, 4500);
    }

    return () => {
      cancelled = true;
      observer?.disconnect();
      window.clearTimeout(giveUpTimer);
      window.clearTimeout(clearHitTimer);
    };
  }, [location.pathname, location.hash, navTs]);

  return null;
}
