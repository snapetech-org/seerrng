import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import {
  Link,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router-dom';
import { getSafeHref } from '../../../src/utils/safeUrl';
import {
  api,
  artUrl,
  tmdbImg,
  type Person,
  type ProductionCountry,
  type RequestOptions,
  type SubjectTag,
  type TvDetails,
  type VideoDetailPins,
} from '../api';
import { useAuth } from '../auth';
import {
  getDiscoverNavigationState,
  type DiscoverMediaType,
} from '../discoverNavigation';
import { friendlyError } from '../errors';
import { useApi } from '../hooks';
import { useLumenLocale } from '../i18n';
import { Icon, type IconName } from '../icons';
import { sessionGeneration } from '../sessionState';
import { useExperience } from '../settings';
import { Glyph, type Stat } from './cards';
import { ClampText } from './ClampText';
import { useToast } from './toast';

const hue = (s: string) =>
  [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 0);
const initials = (n: string) =>
  n
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
export const fmtRun = (m?: number) =>
  !m
    ? ''
    : m < 60
      ? `${m}m`
      : `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}`;
export const fmtHrs = (sec?: number | null) =>
  !sec ? '' : fmtRun(Math.round(sec / 60));

export function TrailerButton({ href }: { href: string }) {
  const { t } = useLumenLocale();
  const safeHref = getSafeHref(href);
  if (!safeHref) return null;
  return (
    <a
      className="btn btn-quiet"
      // React treats this as a URL attribute; getSafeHref rejects executable schemes.
      href={safeHref}
      target="_blank"
      rel="noopener noreferrer"
    >
      <Icon name="play" />
      {t('lumen.detail.trailer', 'Trailer')}
    </a>
  );
}

export function Pill({
  k,
  icon,
  children,
}: {
  k: 'ok' | 'dl' | 'wait' | 'bad' | 'neutral';
  icon?: IconName;
  children: ReactNode;
}) {
  return (
    <span className={`pill ${k}`}>
      {icon && <Icon name={icon} />}
      {children}
    </span>
  );
}

export function People({
  list,
  full = false,
}: {
  list: Person[];
  full?: boolean;
}) {
  const { t } = useLumenLocale();
  const listId = useId();
  const [expanded, setExpanded] = useState(false);
  const visible = full || expanded ? list : list.slice(0, 10);
  return (
    <>
      <div id={listId} className="people">
        {visible.map((person, index) => {
          const role = person.character || person.job;
          const portrait = tmdbImg(person.profilePath, 'w185');
          const content = (
            <>
              <i
                aria-hidden="true"
                style={{ background: `hsl(${hue(person.name)} 40% 40%)` }}
              >
                {portrait ? (
                  <img src={portrait} alt="" loading="lazy" />
                ) : (
                  initials(person.name)
                )}
              </i>
              <span>
                {person.name}
                {role && <small>{role}</small>}
              </span>
            </>
          );
          const key = `${person.id}:${role ?? ''}:${index}`;
          return Number.isSafeInteger(person.id) &&
            person.id > 0 &&
            person.id <= 1_000_000_000 ? (
            <Link className="person" key={key} to={`/person/${person.id}`}>
              {content}
            </Link>
          ) : (
            <span className="person" key={key}>
              {content}
            </span>
          );
        })}
      </div>
      {!full && list.length > 10 && (
        <div className="toolbar">
          <button
            className="chip"
            type="button"
            aria-controls={listId}
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded
              ? t('lumen.detail.showFewerCredits', 'Show Fewer Credits')
              : t('lumen.detail.showAllCredits', 'Show All {count} Credits', {
                  count: list.length,
                })}
          </button>
        </div>
      )}
    </>
  );
}

// Starring and Crew share one folded "Cast & Crew" box. It keeps the saved "Keep open" choice
// of the old Starring box (cast) and also opens for people who kept the old Crew box open.
export function CastCrewDisclosure({
  media,
  cast,
  crew,
}: {
  media: 'movie' | 'tv';
  cast?: Person[];
  crew?: Person[];
}) {
  const { t } = useLumenLocale();
  const { hash } = useLocation();
  if (!cast?.length && !crew?.length && hash !== '#cast' && hash !== '#crew')
    return null;
  return (
    <VideoDisclosure
      media={media}
      panel="cast"
      alsoPinnedBy={['crew']}
      anchors={['crew']}
      label={t('lumen.detail.castCrew', 'Cast & Crew')}
      testId="detail-cast-crew"
    >
      <CreditsDisclosure bare media={media} credit="cast" people={cast} />
      <CreditsDisclosure bare media={media} credit="crew" people={crew} />
    </VideoDisclosure>
  );
}

export function CreditsDisclosure({
  media,
  credit,
  people,
  bare = false,
}: {
  media: 'movie' | 'tv';
  credit: 'cast' | 'crew';
  people?: Person[];
  // a part of a combined box: a small heading instead of its own folded box
  bare?: boolean;
}) {
  const { t } = useLumenLocale();
  const { hash } = useLocation();
  const { id } = useParams();
  if (!people?.length && hash !== `#${credit}`) return null;

  return (
    <VideoDisclosure
      bare={bare}
      media={media}
      panel={credit}
      label={
        credit === 'cast'
          ? t('lumen.detail.starring', 'Starring')
          : t('lumen.detail.crew', 'Crew')
      }
    >
      {people?.length ? (
        <People list={people} />
      ) : (
        <p>{t('lumen.detail.noCredits', 'No credits available.')}</p>
      )}
      {id && !!people?.length && (
        <div className="toolbar">
          <Link className="chip" to={`/${media}/${id}/${credit}`}>
            {credit === 'cast'
              ? t('lumen.detail.openFullCast', 'Open Full Cast')
              : t('lumen.detail.openFullCrew', 'Open Full Crew')}
          </Link>
        </div>
      )}
    </VideoDisclosure>
  );
}

export function SubjectTagsDisclosure({
  media,
  tags,
  bare = false,
}: {
  media: 'movie' | 'tv';
  tags?: SubjectTag[];
  bare?: boolean;
}) {
  const { t } = useLumenLocale();
  const { user } = useAuth();
  const contentId = useId();
  const storageKey = `seerr.subjectTagVisibility:${user?.id ?? 'anonymous'}`;
  const [visible, setVisible] = useState(() => {
    try {
      return localStorage.getItem(storageKey) !== 'hidden';
    } catch {
      return true;
    }
  });
  const browse = media === 'movie' ? '/movies' : '/series';

  function toggleVisibility() {
    setVisible(!visible);
    try {
      localStorage.setItem(storageKey, visible ? 'hidden' : 'visible');
    } catch {
      // The current panel still works when storage is unavailable.
    }
  }

  return (
    <VideoDisclosure
      bare={bare}
      media={media}
      panel="subjectTags"
      label={t('lumen.detail.subjectTags', 'Subject Tags')}
    >
      {tags?.length ? (
        <>
          <div className="toolbar">
            <button
              type="button"
              className="chip"
              aria-pressed={visible}
              aria-controls={contentId}
              onClick={toggleVisibility}
            >
              {t('lumen.detail.showSubjectTags', 'Show Subject Tags')}
            </button>
          </div>
          <div id={contentId} hidden={!visible}>
            <div className="toolbar">
              {tags.map((tag) => (
                <Link
                  className="chip"
                  key={tag.id}
                  to={`${browse}?keywords=${tag.id}`}
                >
                  {tag.name}
                </Link>
              ))}
            </div>
          </div>
        </>
      ) : (
        <p className="note">
          {t('lumen.detail.noSubjectTags', 'No subject tags.')}
        </p>
      )}
    </VideoDisclosure>
  );
}

export function OverviewDisclosure({ overview }: { overview?: string }) {
  const { t } = useLumenLocale();
  return (
    <VideoDisclosure
      media="tv"
      panel="overview"
      label={t('lumen.detail.overview', 'Overview')}
    >
      <p className="ov">
        {overview ||
          t('lumen.detail.overviewUnavailable', 'Overview unavailable')}
      </p>
    </VideoDisclosure>
  );
}

export function VideoDisclosure({
  media,
  panel,
  label,
  testId,
  deferChildrenUntilOpen = false,
  bare = false,
  alsoPinnedBy = [],
  anchors = [],
  children,
}: {
  media: 'movie' | 'tv' | 'book' | 'music';
  panel: keyof VideoDetailPins;
  label: string;
  testId?: string;
  deferChildrenUntilOpen?: boolean;
  // a part of a combined box: its content under a small heading, no folded box of its own
  bare?: boolean;
  // boxes that were merged into this one: a saved "Keep open" on any of them opens it too
  alsoPinnedBy?: (keyof VideoDetailPins)[];
  // links to a merged part (#crew) open this box and scroll to that part
  anchors?: string[];
  children: ReactNode;
}) {
  const { t } = useLumenLocale();
  const { user, refresh } = useAuth();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const disclosure = useRef<HTMLDetailsElement>(null);
  const { hash, key } = useLocation();
  const anchor = panel === 'subjectTags' ? undefined : panel;
  const anchorList = anchors.join(' ');

  useEffect(() => {
    const element = disclosure.current;
    if (!element) return;
    const target = [anchor, ...anchorList.split(' ')].find(
      (name) => name && hash === `#${name}`
    );
    if (target) {
      element.open = true;
      (
        element.querySelector(`[data-anchor="${target}"]`) ?? element
      ).scrollIntoView();
    }
  }, [anchor, anchorList, hash, key]);

  const pending = useRef(false);
  const legacy: Partial<VideoDetailPins> = {
    cast: user?.settings?.detailDisclosureCastPinned,
    crew: user?.settings?.detailDisclosureCrewPinned,
    subjectTags: user?.settings?.detailDisclosureSubjectTagsPinned,
  };
  const savedPin = (name: keyof VideoDetailPins) =>
    user?.settings?.detailDisclosurePins?.[media]?.[name] ??
    (media === 'movie' && legacy[name] === true);
  const pinned = savedPin(panel) || alsoPinnedBy.some(savedPin);
  const preference =
    panel === 'subjectTags'
      ? t('lumen.detail.subjectTagPreference', 'subject tag')
      : panel === 'overview'
        ? t('lumen.detail.overviewPreference', 'overview')
        : panel === 'artists'
          ? t('lumen.detail.artistListPreference', 'artist list')
          : panel === 'collection'
            ? t('lumen.detail.collectionPreference', 'collection')
            : panel === 'details'
              ? media === 'book'
                ? t('lumen.detail.bookDetailsPreference', 'book details')
                : media === 'music'
                  ? t('lumen.detail.albumDetailsPreference', 'album details')
                  : media === 'tv'
                    ? t('lumen.detail.tvDetailsPreference', 'series details')
                    : t('lumen.detail.movieDetailsPreference', 'movie details')
              : t('lumen.detail.creditPreference', 'credit');

  async function togglePin() {
    if (!user || pending.current) return;
    const generation = sessionGeneration();
    pending.current = true;
    setBusy(true);
    try {
      // closing for good also clears the merged boxes' old choices, so it stays closed
      const body: Partial<VideoDetailPins> = { [panel]: !pinned };
      if (pinned) for (const name of alsoPinnedBy) body[name] = false;
      const result = await api<VideoDetailPins>(
        `/user/${user.id}/settings/detail-disclosures/${media}`,
        { method: 'POST', body: JSON.stringify(body) }
      );
      if (generation !== sessionGeneration()) return;
      if (result[panel] !== !pinned) {
        toast(
          t(
            'lumen.detail.confirmPinFailure',
            'Could not confirm the saved {preference} preference.',
            { preference }
          )
        );
        return;
      }
      await refresh();
    } catch {
      if (generation === sessionGeneration())
        toast(
          t(
            'lumen.detail.savePinFailure',
            'Could not save the {preference} preference. Try again.',
            { preference }
          )
        );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  if (bare)
    return (
      <section className="adv-sub" data-anchor={panel} data-testid={testId}>
        <h3 className="adv-sub-title">{label}</h3>
        {children}
      </section>
    );

  return (
    <details
      ref={disclosure}
      id={anchor}
      className="adv"
      data-testid={testId}
      open={pinned}
      onToggle={(event) => setExpanded(event.currentTarget.open)}
    >
      <summary>
        <Icon name="chev" size="sm" />
        {label}
      </summary>
      {deferChildrenUntilOpen
        ? pinned || expanded
          ? children
          : null
        : children}
      {user && (
        <div className="toolbar">
          <button
            className="chip"
            type="button"
            aria-pressed={pinned}
            disabled={busy}
            onClick={() => void togglePin()}
          >
            {t('lumen.detail.keepOpen', 'Keep {label} Open', { label })}
          </button>
        </div>
      )}
    </details>
  );
}

export function originalLanguageLink(
  language: string | undefined,
  path: '/movies' | '/series',
  locale: string
) {
  if (!language || !/^[a-z]{2}$/.test(language)) return null;
  const localizedName = new Intl.DisplayNames([locale], {
    type: 'language',
    fallback: 'none',
  }).of(language);
  return (
    <Link to={path + '?language=' + language}>{localizedName ?? language}</Link>
  );
}

export function productionCountryLinks(
  countries: ProductionCountry[] | undefined,
  browse: '/movies' | '/series',
  locale: string
) {
  const unique = new Map<string, string>();
  for (const { iso_3166_1: code, name } of countries ?? []) {
    if (/^[A-Z]{2}$/.test(code) && !unique.has(code)) {
      const localizedName = new Intl.DisplayNames([locale], {
        type: 'region',
        fallback: 'none',
      }).of(code);
      unique.set(code, localizedName ?? name ?? code);
    }
  }
  if (!unique.size) return null;
  return [...unique].map(([code, name], index) => (
    <span key={code}>
      {index > 0 && ', '}
      <Link to={`${browse}?country=${code}`}>{name}</Link>
    </span>
  ));
}

export function Facts({
  rows,
  variant,
}: {
  rows: [string, ReactNode][];
  // 'list': label and value on one line each, for the desktop side column
  variant?: 'list';
}) {
  return (
    <dl className={variant === 'list' ? 'facts2 facts-list' : 'facts2'}>
      {rows
        .filter((r) => r[1])
        .map(([a, b]) => (
          <div key={a}>
            <dt>{a}</dt>
            <dd>{b}</dd>
          </div>
        ))}
    </dl>
  );
}

// art that fails to load is left out, as if there were none; the hero falls back to the poster
function useDetailArt(backdrop?: string, poster?: string) {
  const [failed, setFailed] = useState<string[]>([]);
  const ok = (src?: string) => (src && !failed.includes(src) ? src : undefined);
  const drop = (src: string) => () => setFailed((f) => f.concat(src));
  const safeBackdrop = artUrl(backdrop);
  const safePoster = ok(artUrl(poster));
  const hero = ok(safeBackdrop) || safePoster;
  return { safeBackdrop, safePoster, hero, drop };
}

// Desktop detail pages use their own layouts (movie: side column, series: large hero). The
// choice is made once per page, like Section's phone fold: switching element trees remounts
// everything inside and would throw away unsaved request options.
const DESKTOP = '(min-width: 1040px)';
export function useDesktopDetail() {
  const [desktop] = useState(
    () =>
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia(DESKTOP).matches
  );
  return desktop;
}

// the backdrop alone, for the desktop layouts
export function DetailHero({
  backdrop,
  poster,
  className = '',
  children,
}: {
  backdrop?: string;
  poster?: string;
  className?: string;
  children?: ReactNode;
}) {
  const { safeBackdrop, hero, drop } = useDetailArt(backdrop, poster);
  return (
    <div className={`dhero ${safeBackdrop ? '' : 'blur'} ${className}`}>
      {hero && (
        <img
          // React treats this as an image URL, not HTML; artUrl restricts it to safe paths/HTTPS.
          src={hero}
          referrerPolicy="no-referrer"
          alt=""
          onError={drop(hero)}
        />
      )}
      {children}
    </div>
  );
}

// the poster alone, with the same status glyph as the phone layout
export function DetailPoster({
  poster,
  status,
}: {
  poster?: string;
  status?: Stat;
}) {
  const { safePoster, drop } = useDetailArt(undefined, poster);
  return (
    <div className="dposter">
      {safePoster && (
        <img
          // React treats this as an image URL, not HTML; artUrl restricts it to safe paths/HTTPS.
          src={safePoster}
          referrerPolicy="no-referrer"
          alt=""
          onError={drop(safePoster)}
        />
      )}
      <Glyph s={status ?? null} />
    </div>
  );
}

// title and the one fact line, shared by the desktop layouts
export function DetailTitle({
  title,
  line,
}: {
  title: string;
  line: ReactNode[];
}) {
  return (
    <div className="dtitle">
      <h1>{title}</h1>
      <div className="dline-wrap">
        <div className="dline">
          {line
            .filter((x) => (Array.isArray(x) ? x.length > 0 : Boolean(x)))
            .map((x, i) => (
              <span key={i}>{x}</span>
            ))}
        </div>
      </div>
    </div>
  );
}

// Desktop facts: a short list always shown, the rest behind one "All details" link.
export function DesktopFacts({
  rows,
  rest,
  brief = [],
  more,
}: {
  rows: [string, ReactNode][];
  rest: [string, ReactNode][];
  // shown with the full list, e.g. subject tags on phones
  more?: ReactNode;
  // short-only rows (e.g. the first studio) that the full list replaces once opened
  brief?: string[];
}) {
  const { t } = useLumenLocale();
  const { hash } = useLocation();
  const [expanded, setExpanded] = useState(hash === '#details');
  // a fact with no value (e.g. an empty "Created by" list) is left out, not shown blank
  const filled = (row: [string, ReactNode]) =>
    Array.isArray(row[1]) ? row[1].length > 0 : !!row[1];
  const short = rows.filter(filled);
  const extra = rest.filter(filled);
  return (
    <div className="dfacts">
      <Facts
        variant="list"
        rows={
          expanded
            ? [...short.filter((row) => !brief.includes(row[0])), ...extra]
            : short
        }
      />
      {expanded && more}
      {(extra.length > 0 || !!more) && (
        <button
          className="linklike"
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded
            ? t('lumen.detail.fewerDetails', 'Fewer details')
            : t('lumen.detail.allDetails', 'All details')}
        </button>
      )}
    </div>
  );
}

// Desktop "⋯" button: a small menu for the actions that don't need a button of their own.
// The menu stays mounted while closed so anything it opened keeps its state.
export function OverflowMenu({ children }: { children: ReactNode }) {
  const { t } = useLumenLocale();
  const menuId = useId();
  const [open, setOpen] = useState(false);
  // near the right edge of the window the menu opens leftward instead
  const [alignEnd, setAlignEnd] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  const label = t('lumen.detail.moreActions', 'More actions');
  return (
    <div className="doverflow" ref={root}>
      <button
        type="button"
        className="btn btn-tonal doverflow-btn"
        aria-label={label}
        title={label}
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => {
          const box = root.current?.getBoundingClientRect();
          setAlignEnd(!!box && box.left + 240 > window.innerWidth);
          setOpen(!open);
        }}
      >
        <Icon name="more" />
      </button>
      <div
        className={`doverflow-menu dopts ${alignEnd ? 'end' : ''}`}
        id={menuId}
        hidden={!open}
        data-popover
      >
        {children}
      </div>
    </div>
  );
}

// Desktop cast: one row of round portraits, then the full cast and crew behind one
// button. Same links and roles as the phone's credit chips.
// a 1040-1279px window fits four portraits without breaking names mid-word;
// chosen once per page, like the layout itself
const castRow = () =>
  typeof window === 'undefined'
    ? 6
    : window.matchMedia?.('(max-width: 1039px)').matches
      ? 12
      : window.matchMedia?.('(max-width: 1279px)').matches
        ? 4
        : 6;
export function CastGrid({ cast, crew }: { cast?: Person[]; crew?: Person[] }) {
  const { t } = useLumenLocale();
  const listId = useId();
  const [expanded, setExpanded] = useState(false);
  const [CAST_ROW] = useState(castRow);
  const { hash } = useLocation();
  const all = hash === '#cast' || hash === '#crew';
  if (!cast?.length && !crew?.length) return null;
  const open = expanded || all;
  // one row (four or six) until opened; opened shows every cast member, then the crew
  const shown = open ? (cast ?? []) : (cast ?? []).slice(0, CAST_ROW);
  const more = (cast?.length ?? 0) > CAST_ROW || !!crew?.length;
  return (
    <section className="dsec" id="cast" data-testid="detail-cast-crew">
      <div className="dsec-head">
        <h2>{t('lumen.detail.cast', 'Cast')}</h2>
        {more && (
          <button
            className="linklike"
            type="button"
            aria-controls={crew?.length ? 'crew' : listId}
            aria-expanded={open}
            onClick={() => setExpanded(!open)}
          >
            {open
              ? t('lumen.detail.showFewerCredits', 'Show Fewer Credits')
              : t('lumen.detail.fullCastCrew', 'Full Cast & Crew')}
          </button>
        )}
      </div>
      {!!shown.length && (
        <div
          // phones and tablets: one row that scrolls sideways
          className={CAST_ROW > 6 ? 'cast-grid cast-scroll' : 'cast-grid'}
          id={listId}
          style={
            CAST_ROW > 6
              ? undefined
              : { gridTemplateColumns: `repeat(${CAST_ROW}, minmax(0, 1fr))` }
          }
        >
          {shown.map((person, index) => {
            const role = person.character || person.job;
            const portrait = tmdbImg(person.profilePath, 'w185');
            const content = (
              <>
                <i
                  aria-hidden="true"
                  style={{ background: `hsl(${hue(person.name)} 40% 40%)` }}
                >
                  {portrait ? (
                    <img
                      // React treats this as an image URL, not HTML; tmdbImg builds a local proxy path.
                      src={portrait}
                      alt=""
                      loading="lazy"
                    />
                  ) : (
                    initials(person.name)
                  )}
                </i>
                <b>{person.name}</b>
                {role && <small>{role}</small>}
              </>
            );
            const key = `${person.id}:${role ?? ''}:${index}`;
            return Number.isSafeInteger(person.id) &&
              person.id > 0 &&
              person.id <= 1_000_000_000 ? (
              <Link className="cast-card" key={key} to={`/person/${person.id}`}>
                {content}
              </Link>
            ) : (
              <span className="cast-card" key={key}>
                {content}
              </span>
            );
          })}
        </div>
      )}
      {open && !!crew?.length && (
        <section id="crew" className="adv-sub" data-anchor="crew">
          <h3 className="adv-sub-title">{t('lumen.detail.crew', 'Crew')}</h3>
          <People full list={crew} />
        </section>
      )}
    </section>
  );
}

// the shared top of every detail page: backdrop hero, poster, title and one fact line
export function DetailTop({
  backdrop,
  poster,
  square,
  whole,
  title,
  by,
  line,
  status,
  navigation,
  overview,
}: {
  backdrop?: string;
  poster?: string;
  square?: boolean;
  // book art is not always poster-shaped: show all of it instead of cropping
  whole?: boolean;
  title: string;
  by?: ReactNode;
  line: ReactNode[];
  // in the library, requested or downloading: the posters' corner glyph, on this poster too
  status?: Stat;
  navigation?: ReactNode;
  // a short description shown right under the title, two lines with Show more
  overview?: ReactNode;
}) {
  // the floating back button lives in Shell, so it's there while the page loads or if it fails
  const { safeBackdrop, safePoster, hero, drop } = useDetailArt(
    backdrop,
    poster
  );
  return (
    <>
      <div className={`dhero ${safeBackdrop ? '' : 'blur'}`}>
        {hero && (
          <img
            src={hero}
            referrerPolicy="no-referrer"
            alt=""
            onError={drop(hero)}
          />
        )}
      </div>
      <div className="dtop">
        <div
          className={`dposter ${square ? 'sq' : ''} ${whole ? 'whole' : ''}`}
        >
          {safePoster && (
            <img
              src={safePoster}
              referrerPolicy="no-referrer"
              alt=""
              onError={drop(safePoster)}
            />
          )}
          <Glyph s={status ?? null} />
        </div>
        <div className="dtitle">
          <h1>{title}</h1>
          {by && <div className="by">{by}</div>}
          <div className="dline-wrap">
            <div className="dline">
              {line
                .filter((x) => (Array.isArray(x) ? x.length > 0 : Boolean(x)))
                .map((x, i) => (
                  <span key={i}>{x}</span>
                ))}
            </div>
          </div>
        </div>
      </div>
      {navigation}
      {overview && (
        <div className="dintro">
          <ClampText lines={2}>{overview}</ClampText>
        </div>
      )}
    </>
  );
}

export function DiscoverDetailNavigation({
  id,
  mediaType,
}: {
  id: number;
  mediaType: DiscoverMediaType;
}) {
  const { t } = useLumenLocale();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const contextId = params.get('discoverContext');
  const key = `${contextId ?? ''}:${mediaType}:${id}`;
  const [stored, setStored] = useState<{
    key: string;
    state?: ReturnType<typeof getDiscoverNavigationState>;
  }>();
  useEffect(() => {
    setStored({
      key,
      state: getDiscoverNavigationState(contextId, { id, mediaType }),
    });
  }, [contextId, id, key, mediaType]);
  const state = stored?.key === key ? stored.state : undefined;
  if (!state?.previous && !state?.next) return null;
  const open = (item: { id: number; mediaType: DiscoverMediaType }) => {
    if (!contextId) return;
    navigate(
      `/${item.mediaType}/${item.id}?discoverContext=${encodeURIComponent(contextId)}`
    );
  };
  return (
    <div
      className="dnav"
      role="group"
      aria-label={t(
        'lumen.detail.discoverNavigation',
        'Other titles from Discover'
      )}
    >
      {state.previous && (
        <button
          type="button"
          className="icon-btn"
          aria-label={t('i18n.previous', 'Previous')}
          title={t('i18n.previous', 'Previous')}
          onClick={() => open(state.previous!)}
        >
          <Icon name="chevL" />
        </button>
      )}
      {state.next && (
        <button
          type="button"
          className="icon-btn"
          aria-label={t('i18n.next', 'Next')}
          title={t('i18n.next', 'Next')}
          onClick={() => open(state.next!)}
        >
          <Icon name="chev" />
        </button>
      )}
    </div>
  );
}

export const ActionBar = ({
  title,
  meta,
  children,
}: {
  title: string;
  meta?: string;
  children: ReactNode;
}) => (
  <div className="actionbar">
    <span className="ab-meta">
      <b>{title}</b>
      {meta}
    </span>
    {children}
  </div>
);

// ---- admin-only request options: which server, quality profile and folder ----
const MANAGE = 2 | 16; // ADMIN | MANAGE_REQUESTS
const REQUEST_VIEW = 16384;
const REQUEST_ACCESS = 2 | 32; // ADMIN | REQUEST
const ADMIN_REQUEST = 2n;
interface Server {
  id: number;
  name: string;
  is4k: boolean;
  isDefault: boolean;
}
interface ServerDetail {
  profiles: { id: number; name: string }[];
  metadataProfiles?: { id: number; name: string }[];
  rootFolders: { id: number; path: string }[];
  languageProfiles?: { id: number; name: string }[] | null;
  metadataLanguages?: { id: number; name: string }[];
  tags?: { id: number; label: string }[];
  server: {
    activeProfileId: number;
    activeAnimeProfileId?: number;
    activeAnimeDirectory?: string;
    activeAnimeLanguageProfileId?: number;
    activeMetadataProfileId?: number;
    activeDirectory: string;
    activeLanguageProfileId?: number;
    activeTags?: number[];
  };
}

const permissionBits = (permissions?: number) =>
  typeof permissions === 'number' &&
  Number.isSafeInteger(permissions) &&
  permissions >= 0
    ? permissions
    : 0;

// who may pick the Radarr/Sonarr server, quality and folder for a request
export const canManageRequests = (permissions?: number) =>
  (permissionBits(permissions) & MANAGE) !== 0;
export const canChooseRequestOptions = (permissions?: number) =>
  (permissionBits(permissions) & (MANAGE | 8192)) !== 0;
export const canViewAllRequests = (permissions?: number) =>
  (permissionBits(permissions) & (MANAGE | REQUEST_VIEW)) !== 0;
// Native navigation grants request workflows to request users and administrators.
export const canUseRequestAccess = (permissions?: number) =>
  (permissionBits(permissions) & REQUEST_ACCESS) !== 0;
export const canUseShare = canUseRequestAccess;
// "can request something": the general Request permission or any per-kind one.
// Invited members only get per-kind permissions (the general one would open
// every category), so features not tied to one kind check this instead.
const ANY_REQUEST =
  ADMIN_REQUEST |
  32n | // request
  262144n | // movies
  524288n | // series
  4294967296n | // music
  34359738368n | // books
  274877906944n | // comics
  2199023255552n | // magazines
  35184372088832n; // sports
export const canRequestAnything = (permissions?: number) =>
  (BigInt(permissionBits(permissions)) & ANY_REQUEST) !== 0n;

// Menu entries for features that may be off or empty for this account: each
// asks the server's cheap check once, and the entry shows only when it says yes.
export function useSwipeAvailable(permissions?: number, enabled = true) {
  const status = useApi<{ mediaTypes?: string[] }>(
    enabled && canRequestAnything(permissions) ? '/swipe/status' : null
  );
  return !!status.data?.mediaTypes?.length;
}
export function useCollectorPicksAvailable(permissions?: number) {
  // admins always get the entry: its page tells them how to turn it on
  const admin = (permissionBits(permissions) & 2) !== 0;
  const feed = useApi<{ available?: boolean }>(
    canRequestMusic(permissions) && !admin ? '/collectors?check=1' : null
  );
  return admin || feed.data?.available === true;
}
export function useBookRecommendationsAvailable(permissions?: number) {
  const allowed = canRequestBook(permissions);
  // admins can always open it: the page tells them how to connect Hardcover
  const admin = (permissionBits(permissions) & 2) !== 0;
  const check = useApi<{ available?: boolean }>(
    allowed && !admin ? '/book-recommendations?check=1' : null
  );
  return allowed && (admin || check.data?.available === true);
}

/** Share & Identify links show only while the server has Share to Request turned on. */
export function useShareAvailable(permissions?: number) {
  const allowed = canUseShare(permissions);
  const caps = useApi<{ enabled: boolean }>(
    allowed ? '/resolve/capabilities' : null
  );
  return allowed && caps.data?.enabled !== false;
}
export const canRequestMusic = (permissions?: number) =>
  (BigInt(permissionBits(permissions)) &
    (ADMIN_REQUEST | 32n | 4294967296n)) !==
  0n;
export { canRequestAdult } from '../adultPermissions';
export const canRequestBook = (permissions?: number) =>
  (BigInt(permissionBits(permissions)) &
    (ADMIN_REQUEST | 32n | 34359738368n)) !==
  0n;
export const canRequestComic = (permissions?: number) =>
  (BigInt(permissionBits(permissions)) &
    (ADMIN_REQUEST | 32n | 274877906944n)) !==
  0n;
export const canRequestMovies = (permissions?: number) =>
  (permissionBits(permissions) & (2 | 32 | 262144)) !== 0;
export const canRequestSeries = (permissions?: number) =>
  (permissionBits(permissions) & (2 | 32 | 524288)) !== 0;
// who may request in 4K: Admin, Request 4K, or Request 4K Movies / Request 4K Series
export const canRequest4k = (
  permissions: number | undefined,
  kind: 'movie' | 'tv'
) =>
  (permissionBits(permissions) &
    (2 | 1024 | (kind === 'movie' ? 2048 : 4096))) !==
  0;
// who may make a request in someone else's name: SeerrNG wants Manage Users and Manage
// Requests together (or Admin)
export const canRequestAs = (permissions?: number) => {
  const p = permissionBits(permissions);
  return (p & 2) !== 0 || (p & (8 | 16)) === (8 | 16);
};
interface RequestUser {
  id: number;
  displayName: string;
  permissions?: number;
}

export function AdvancedOptions({
  kind,
  is4k,
  onChange,
  inline = false,
  onReady,
  initial,
  allow4k = false,
  serverIds,
  series,
}: {
  kind: 'movie' | 'tv' | 'music';
  series?: { id: number; tvdbId?: number | null };
  is4k: boolean;
  // also list the 4K servers (for people who may request 4K); picking one makes it a 4K request
  allow4k?: boolean;
  serverIds?: number[];
  onChange: (o: RequestOptions) => void;
  // changing an existing request: start from its server, quality, folder and requester
  initial?: RequestOptions;
  inline?: boolean; // always open, no "Advanced" toggle (the quick-request sheet)
  onReady?: (ready: boolean) => void;
}) {
  const { t } = useLumenLocale();
  const { user } = useAuth();
  // Profiles are presentation, never permission: the server keeps enforcing permissions and profiles can only hide, never grant.
  const experience = useExperience();
  const allowed =
    canChooseRequestOptions(user?.permissions) &&
    experience.features.requesting.serverQualityPicker;
  const svc = kind === 'movie' ? 'radarr' : kind === 'tv' ? 'sonarr' : 'lidarr';
  const [open, setOpen] = useState(inline);
  const [servers, setServers] = useState<Server[] | null>(null);
  const [detail, setDetail] = useState<ServerDetail | null>(null);
  const [err, setErr] = useState('');
  const [o, setO] = useState<RequestOptions>({});
  const [chosen, setChosen] = useState({
    profile: false,
    rootFolder: false,
    languageProfile: false,
  });
  const asAllowed = canRequestAs(user?.permissions);
  const [people, setPeople] = useState<RequestUser[] | null>(null);
  const [asUser, setAsUser] = useState<number | undefined>(initial?.userId);
  useEffect(() => {
    if (!allowed || !open || !asAllowed || people) return;
    api<{ results: RequestUser[] }>('/user?take=100&skip=0&sort=displayname')
      .then((d) => setPeople(d.results))
      .catch(() => setPeople([])); // the picker just stays hidden
  }, [allowed, open, asAllowed, people]);

  useEffect(() => {
    if (!allowed || !open || servers) return;
    api<Server[]>(`/service/${svc}`)
      .then((s) => {
        const scoped = serverIds
          ? s.filter((x) => serverIds.includes(x.id))
          : s;
        const mine = allow4k
          ? [...scoped].sort((a, b) => Number(a.is4k) - Number(b.is4k))
          : scoped.filter((x) => x.is4k === is4k);
        setServers(mine);
        const d =
          mine.find((x) => x.id === initial?.serverId) ||
          mine.find((x) => x.isDefault && x.is4k === is4k) ||
          mine.find(
            (x) =>
              x.is4k === is4k &&
              user?.requestServices?.includes(`${svc}:${x.id}`)
          ) ||
          mine.find((x) => x.is4k === is4k) ||
          mine[0];
        if (d) setO((x) => ({ ...x, serverId: d.id }));
      })
      .catch((e) =>
        setErr(
          friendlyError(
            e,
            t(
              'lumen.detail.serverLoadFailed',
              'Could not load request servers.'
            ),
            (id, fallback) => t(id, fallback)
          )
        )
      );
  }, [allowed, open, servers, svc, is4k, allow4k, serverIds]);
  useEffect(() => {
    if (o.serverId == null) return;
    let live = true;
    const serverId = o.serverId;
    setDetail(null);
    setErr('');
    api<ServerDetail>(`/service/${svc}/${o.serverId}`)
      .then(async (d) => {
        if (
          live &&
          kind === 'tv' &&
          series &&
          !initial &&
          (d.server.activeAnimeProfileId ||
            d.server.activeAnimeDirectory ||
            d.server.activeAnimeLanguageProfileId)
        ) {
          const title = await api<TvDetails>('/tv/' + series.id);
          if (title.keywords?.some((keyword) => keyword.id === 210024)) {
            d = {
              ...d,
              server: {
                ...d.server,
                activeProfileId:
                  d.server.activeAnimeProfileId || d.server.activeProfileId,
                activeDirectory:
                  d.server.activeAnimeDirectory || d.server.activeDirectory,
                activeLanguageProfileId:
                  d.server.activeAnimeLanguageProfileId ||
                  d.server.activeLanguageProfileId,
              },
            };
          }
        }
        if (!live) return;
        setDetail(d);
        setO((x) =>
          x.serverId !== serverId
            ? x
            : {
                ...x,
                profileId:
                  x.profileId ??
                  (serverId === initial?.serverId &&
                  d.profiles.some((p) => p.id === initial?.profileId)
                    ? initial?.profileId
                    : d.server.activeProfileId),
                metadataProfileId:
                  x.metadataProfileId ??
                  (serverId === initial?.serverId &&
                  d.metadataProfiles?.some(
                    (p) => p.id === initial?.metadataProfileId
                  )
                    ? initial?.metadataProfileId
                    : (d.server.activeMetadataProfileId ??
                      d.metadataProfiles?.[0]?.id)),
                rootFolder:
                  x.rootFolder ??
                  (serverId === initial?.serverId &&
                  d.rootFolders.some((r) => r.path === initial?.rootFolder)
                    ? initial?.rootFolder
                    : d.server.activeDirectory),
                languageProfileId:
                  serverId === initial?.serverId &&
                  d.languageProfiles?.some(
                    ({ id }) => id === initial.languageProfileId
                  )
                    ? initial.languageProfileId
                    : d.languageProfiles?.find(
                        ({ id }) => id === d.server.activeLanguageProfileId
                      )?.id,
                metadataLanguageId:
                  serverId === initial?.serverId &&
                  d.metadataLanguages?.some(
                    ({ id }) => id === initial.metadataLanguageId
                  )
                    ? initial.metadataLanguageId
                    : initial?.metadataLanguageId == null
                      ? undefined
                      : null,
                tags:
                  serverId === initial?.serverId && initial.tags != null
                    ? initial.tags.filter((id) =>
                        d.tags?.some((tag) => tag.id === id)
                      )
                    : initial?.tags != null
                      ? null
                      : undefined,
              }
        );
      })
      .catch(
        (e) =>
          live &&
          setErr(
            friendlyError(
              e,
              t(
                'lumen.detail.serverSettingsFailed',
                'Could not load {service} request options. Check the service and try again.',
                {
                  service:
                    svc === 'radarr'
                      ? 'Radarr'
                      : svc === 'sonarr'
                        ? 'Sonarr'
                        : 'Lidarr',
                }
              ),
              (id, fallback) => t(id, fallback)
            )
          )
      );
    return () => {
      live = false;
    };
  }, [o.serverId, svc, t, series?.id, kind]);
  // with 4K servers listed, the chosen server decides whether this is a 4K request
  const picked4k = allow4k
    ? servers?.find((x) => x.id === o.serverId)?.is4k
    : undefined;
  const seriesId = series?.id;
  const { data: lookupDetails } = useApi<TvDetails>(
    open &&
      allowed &&
      detail &&
      kind === 'tv' &&
      series &&
      series.tvdbId === undefined
      ? `/tv/${series.id}`
      : null,
    { currentPathOnly: true }
  );
  const tvdbId = series?.tvdbId ?? lookupDetails?.externalIds?.tvdbId;
  const lookupPath =
    open &&
    allowed &&
    kind === 'tv' &&
    detail &&
    series &&
    tvdbId &&
    o.serverId != null
      ? `/service/sonarr/lookup/${series.id}?${new URLSearchParams({
          is4k: String(picked4k ?? is4k),
          serverId: String(o.serverId),
          ...(o.metadataLanguageId != null
            ? { language: String(o.metadataLanguageId) }
            : {}),
        })}`
      : null;
  const { data: lookup } = useApi<
    { tvdbId: number; seasonTypes?: { type: string; name: string }[] }[]
  >(lookupPath, { currentPathOnly: true });
  const seasonTypes =
    (Array.isArray(lookup) ? lookup : []).find((item) => item.tvdbId === tvdbId)
      ?.seasonTypes ?? [];
  const [order, setOrder] = useState<{ path: string; type: string }>();
  const proposedOrder =
    order && order.path === lookupPath
      ? order.type
      : o.serverId === initial?.serverId && order === undefined
        ? initial?.sonarrSeasonType
        : undefined;
  const selectedOrder = seasonTypes.find(
    ({ type }) => type === proposedOrder
  )?.type;
  const seasonOverride =
    selectedOrder ??
    (initial?.sonarrSeasonType &&
    (o.serverId !== initial.serverId || (order && order.path === lookupPath))
      ? null
      : undefined);
  // The API evaluates the quota override against the user receiving the request.
  const requesterId = (asAllowed ? asUser : undefined) ?? user?.id;
  const requesterPermissions =
    requesterId === user?.id
      ? user?.permissions
      : people?.find(({ id }) => id === requesterId)?.permissions;
  const quotaRequesterId =
    !initial &&
    open &&
    canManageRequests(user?.permissions) &&
    canManageRequests(requesterPermissions)
      ? requesterId
      : undefined;
  const { data: quotas } = useApi<
    Partial<Record<'movie' | 'tv' | 'music', { limit?: number }>>
  >(quotaRequesterId ? `/user/${quotaRequesterId}/quota` : null, {
    currentPathOnly: true,
  });
  const canOverrideQuota =
    quotaRequesterId !== undefined && (quotas?.[kind]?.limit ?? 0) > 0;
  const [overrideQuota, setOverrideQuota] = useState(false);
  const ignoreQuota = canOverrideQuota && overrideQuota;
  useEffect(() => {
    if (!open) return onChange({});
    const base = picked4k === undefined ? { ...o } : { ...o, is4k: picked4k };
    if (ignoreQuota) base.ignoreQuota = true;
    if (seriesId) base.sonarrSeasonType = seasonOverride;
    if (!initial && kind !== 'music') {
      base.requesterSelectedOptions = { ...chosen, tags: o.tags !== undefined };
      // Let the server apply user defaults and override rules for untouched fields.
      if (!chosen.profile) delete base.profileId;
      if (!chosen.rootFolder) delete base.rootFolder;
      if (!chosen.languageProfile) delete base.languageProfileId;
    } else if (!initial && kind === 'music') {
      base.requesterSelectedOptions = {
        tags: o.tags !== undefined,
        profile: o.profileId !== undefined,
        rootFolder: !!o.rootFolder,
        metadataProfile: o.metadataProfileId !== undefined,
      };
    }
    onChange(
      // a new request is the admin's own unless someone else is picked; a request being
      // changed always says whose it is (picking "Me" moves it to the admin)
      asUser && (asUser !== user?.id || initial?.userId !== undefined)
        ? { ...base, userId: asUser }
        : base
    );
  }, [
    o,
    chosen,
    open,
    asUser,
    user?.id,
    initial,
    kind,
    onChange,
    picked4k,
    seriesId,
    seasonOverride,
    ignoreQuota,
  ]);
  // no server of this kind set up: nothing to choose, SeerrNG decides (as its own dialog does)
  const none = !!servers && !servers.length;
  useEffect(() => {
    onReady?.(
      !err &&
        (none ||
          (!!detail &&
            o.serverId != null &&
            o.profileId != null &&
            !!o.rootFolder))
    );
  }, [detail, err, o, onReady, none]);

  if (!allowed) return null;
  const defaultTags =
    detail?.server.activeTags?.filter((id) =>
      detail.tags?.some((tag) => tag.id === id)
    ) ?? [];
  const selectedTags = o.tags ?? defaultTags;
  const body = (
    <>
      {err && <p className="note">{err}</p>}
      {!servers && !err && open && (
        <p className="note">
          {t('lumen.detail.loadingServers', 'Loading servers…')}
        </p>
      )}
      {none && !err && (
        <p className="note">
          {t(
            'lumen.detail.noServer',
            'No {service} server to choose; SeerrNG uses its defaults.',
            {
              service:
                svc === 'radarr'
                  ? 'Radarr'
                  : svc === 'sonarr'
                    ? 'Sonarr'
                    : 'Lidarr',
            }
          )}
        </p>
      )}
      {servers && !none && (
        <div className="adv-grid">
          {asAllowed && !!people?.length && user && (
            <label className="sel">
              <span className="lbl">
                {t('lumen.detail.requestAs', 'Request as')}
              </span>
              <select
                value={asUser ?? user.id}
                onChange={(e) => {
                  setOverrideQuota(false);
                  setAsUser(Number(e.target.value));
                }}
              >
                <option value={user.id}>
                  {t('lumen.detail.me', 'Me')} ({user.displayName})
                </option>
                {people
                  .filter((x) => x.id !== user.id)
                  .map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.displayName}
                    </option>
                  ))}
              </select>
            </label>
          )}
          <label className="sel">
            <span className="lbl">{t('lumen.detail.server', 'Server')}</span>
            <select
              value={o.serverId ?? ''}
              onChange={(e) => {
                setDetail(null);
                setOrder(undefined);
                setChosen({
                  profile: false,
                  rootFolder: false,
                  languageProfile: false,
                });
                setO({ serverId: +e.target.value });
              }}
            >
              {servers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                  {allow4k && s.is4k && !/4k/i.test(s.name) ? ' · 4K' : ''}
                  {s.isDefault
                    ? ` (${t('lumen.detail.default', 'default')})`
                    : ''}
                </option>
              ))}
            </select>
          </label>
          {detail && (
            <>
              <label className="sel">
                <span className="lbl">
                  {t('lumen.detail.quality', 'Quality')}
                </span>
                <select
                  value={o.profileId ?? ''}
                  onChange={(e) => {
                    setChosen((v) => ({ ...v, profile: true }));
                    setO((x) => ({ ...x, profileId: +e.target.value }));
                  }}
                >
                  {detail.profiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              {kind === 'music' && !!detail.metadataProfiles?.length && (
                <label className="sel">
                  <span className="lbl">
                    {t('lumen.servarr.metadataProfile', 'Metadata Profile')}
                  </span>
                  <select
                    value={o.metadataProfileId ?? ''}
                    onChange={(e) =>
                      setO((x) => ({
                        ...x,
                        metadataProfileId: Number(e.target.value),
                      }))
                    }
                  >
                    {detail.metadataProfiles.map((profile) => (
                      <option key={profile.id} value={profile.id}>
                        {profile.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label className="sel">
                <span className="lbl">
                  {t('lumen.detail.folder', 'Folder')}
                </span>
                <select
                  value={o.rootFolder ?? ''}
                  onChange={(e) => {
                    setChosen((v) => ({ ...v, rootFolder: true }));
                    setO((x) => ({ ...x, rootFolder: e.target.value }));
                  }}
                >
                  {detail.rootFolders.map((r) => (
                    <option key={r.id} value={r.path}>
                      {r.path}
                    </option>
                  ))}
                </select>
              </label>
              {kind === 'tv' && !!detail.languageProfiles?.length && (
                <label className="sel">
                  <span className="lbl">
                    {t('lumen.detail.languageProfile', 'Language Profile')}
                  </span>
                  <select
                    value={o.languageProfileId ?? ''}
                    onChange={(event) => {
                      setChosen((v) => ({ ...v, languageProfile: true }));
                      const value = event.target.value;
                      setO((previous) => ({
                        ...previous,
                        languageProfileId:
                          value === '' ? undefined : Number(value),
                      }));
                    }}
                  >
                    <option value="" disabled>
                      {t('lumen.detail.sonarrDefault', 'Sonarr Default')}
                    </option>
                    {detail.languageProfiles.map(({ id, name }) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {kind === 'tv' && !!detail.metadataLanguages?.length && (
                <label className="sel">
                  <span className="lbl">
                    {t('lumen.detail.metadataLanguage', 'Metadata Language')}
                  </span>
                  <select
                    value={o.metadataLanguageId ?? ''}
                    onChange={(event) => {
                      const value = event.target.value;
                      setOrder(undefined);
                      setO((previous) => ({
                        ...previous,
                        metadataLanguageId: value === '' ? null : Number(value),
                      }));
                    }}
                  >
                    <option value="">
                      {t('lumen.detail.sonarrDefault', 'Sonarr Default')}
                    </option>
                    {detail.metadataLanguages.map(({ id, name }) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {lookupPath && seasonTypes.length > 1 && (
                <label className="sel">
                  <span className="lbl">
                    {t('lumen.detail.seasonOrder', 'Season Order')}
                  </span>
                  <select
                    value={selectedOrder ?? ''}
                    onChange={(event) =>
                      setOrder({ path: lookupPath, type: event.target.value })
                    }
                  >
                    <option value="">
                      {t('lumen.detail.sonarrDefault', 'Sonarr Default')}
                    </option>
                    {seasonTypes.map(({ type, name }) => (
                      <option key={type} value={type}>
                        {name === type ? name : `${name} (${type})`}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </>
          )}
        </div>
      )}
      {canOverrideQuota && (
        <div className="setlist">
          <label className="set cfg-row">
            <span>{t('lumen.detail.ignoreQuota', 'Ignore Request Quota')}</span>
            <input
              type="checkbox"
              checked={ignoreQuota}
              onChange={(event) => setOverrideQuota(event.target.checked)}
            />
          </label>
        </div>
      )}
      {!!detail?.tags?.length && (
        <div
          role="group"
          aria-label={t('lumen.detail.requestTags', 'Request Tags')}
        >
          <p className="note">
            {t('lumen.detail.requestTags', 'Request Tags')}
          </p>
          <div className="setlist">
            {detail.tags.map(({ id, label }) => (
              <label key={id} className="set cfg-row">
                <span>{label}</span>
                <input
                  type="checkbox"
                  checked={selectedTags.includes(id)}
                  onChange={(event) => {
                    const checked = event.target.checked;
                    setO((previous) => {
                      const tags = previous.tags ?? defaultTags;
                      return {
                        ...previous,
                        tags: checked
                          ? [...new Set([...tags, id])]
                          : tags.filter((tag) => tag !== id),
                      };
                    });
                  }}
                />
              </label>
            ))}
          </div>
        </div>
      )}
    </>
  );
  if (inline) return <div className="adv adv-inline">{body}</div>;
  return (
    <details
      className="adv"
      onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}
    >
      <summary>
        <Icon name="info" size="sm" />
        {t('lumen.detail.advancedOptions', 'Advanced Request Options')}
      </summary>
      {body}
    </details>
  );
}
