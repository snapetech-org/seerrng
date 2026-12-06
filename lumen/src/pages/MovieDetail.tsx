import { Fragment, useCallback, useState, type ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import {
  ApiError,
  mediaLink,
  MediaStatus,
  requestMovie,
  tmdbImg,
  youtubeTrailerUrl,
  type MovieDetails,
  type Paged,
  type RequestOptions,
  type TitleResult,
} from '../api';
import { isAdministrator, useAuth, useMediaServerName } from '../auth';
import AvailabilitySubscriptionButton from '../components/AvailabilitySubscriptionButton';
import BlocklistButton from '../components/BlocklistButton';
import {
  Rail,
  Section,
  shortDate,
  StatLabel,
  statusOf,
  TitleCard,
  withoutPending4k,
} from '../components/cards';
import { ClampText } from '../components/ClampText';
import type { MovieCollection } from '../components/CollectionRequestSheet';
import { ConfirmSheet } from '../components/ConfirmSheet';
import {
  ActionBar,
  AdvancedOptions,
  canManageRequests,
  canRequest4k,
  canRequestMovies,
  CastCrewDisclosure,
  CastGrid,
  DesktopFacts,
  DetailHero,
  DetailPoster,
  DetailTitle,
  DetailTop,
  DiscoverDetailNavigation,
  Facts,
  fmtRun,
  originalLanguageLink,
  Pill,
  productionCountryLinks,
  SubjectTagsDisclosure,
  TrailerButton,
  useDesktopDetail,
  VideoDisclosure,
} from '../components/detail';
import { ServiceNote } from '../components/extra';
import IndexerSearchLink from '../components/IndexerSearchLink';
import LiveTvAirings from '../components/LiveTvAirings';
import { ManageVideoSheet } from '../components/ManageVideoSheet';
import { useMemberMovieRequest } from '../components/memberMovieRequest';
import { MoreActions } from '../components/MoreActions';
import ReportIssueButton from '../components/ReportIssueButton';
import { useVideoRequestQuota } from '../components/requestSheet';
import { useToast } from '../components/toast';
import { videoMetadataRows } from '../components/VideoMetadataFacts';
import VideoPlaybackButton from '../components/VideoPlaybackButton';
import VideoRatings from '../components/VideoRatings';
import WatchlistButton from '../components/WatchlistButton';
import { localToday } from '../dates';
import { friendlyError } from '../errors';
import { useApi, usePublicSettings, useVisibleMediaRefresh } from '../hooks';
import { useLumenLocale } from '../i18n';
import { Icon } from '../icons';
import { useExperience } from '../settings';
import { useTitleRegions } from '../streamingRegion';
import { useLiveMediaProgress } from '../useLiveDownloadProgress';
import { isSharedVideoCopy, videoPlaybackMedia } from '../videoAvailability';
import { AssociationLink } from './Associations';

function movieCurrency(value: number | undefined, locale: string) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? new Intl.NumberFormat(locale, {
        style: 'currency',
        currency: 'USD',
        maximumFractionDigits: 0,
      }).format(value)
    : '';
}

function MovieCollectionSummary({ id, name }: { id: number; name: string }) {
  const { t } = useLumenLocale();
  const { data, error, reload } = useApi<MovieCollection>(`/collection/${id}`);
  const collection = data?.id === id ? data : undefined;

  return (
    <section className="card" data-testid="movie-collection-summary">
      <h2>
        <Link to={`/collection/${id}`}>{collection?.name || name}</Link>
      </h2>
      {collection?.overview ? <p>{collection.overview}</p> : null}
      {collection ? (
        <p>
          {t('lumen.movie.collectionSize', 'Collection size: {count} movies', {
            count: collection.parts.length,
          })}
        </p>
      ) : error ? (
        <div role="status">
          <span>
            {t(
              'lumen.movie.collectionLoadFailed',
              'Collection details could not be loaded.'
            )}
          </span>{' '}
          <button className="chip" type="button" onClick={() => void reload()}>
            {t('lumen.common.retry', 'Retry')}
          </button>
        </div>
      ) : (
        <p role="status">
          {t('lumen.movie.collectionLoading', 'Loading collection details…')}
        </p>
      )}
    </section>
  );
}

// desktop: the collection's movies as a poster row, in place of the folded summary box
function MovieCollectionRow({ id, name }: { id: number; name: string }) {
  const { t } = useLumenLocale();
  const { data, error, reload } = useApi<MovieCollection>(`/collection/${id}`);
  const collection = data?.id === id ? data : undefined;
  return (
    <section className="dsec" data-testid="movie-collection">
      <div className="dsec-head">
        <h2>
          <Link to={`/collection/${id}`}>{collection?.name || name}</Link>
        </h2>
        {collection && (
          <span className="dsec-meta">
            {t(
              'lumen.movie.collectionSize',
              'Collection size: {count} movies',
              {
                count: collection.parts.length,
              }
            )}
          </span>
        )}
      </div>
      {collection ? (
        <Rail>
          {collection.parts.map((part) => (
            <TitleCard key={part.id} it={{ ...part, mediaType: 'movie' }} />
          ))}
        </Rail>
      ) : error ? (
        <div role="status">
          <span>
            {t(
              'lumen.movie.collectionLoadFailed',
              'Collection details could not be loaded.'
            )}
          </span>{' '}
          <button className="chip" type="button" onClick={() => void reload()}>
            {t('lumen.common.retry', 'Retry')}
          </button>
        </div>
      ) : (
        <p className="note" role="status">
          {t('lumen.movie.collectionLoading', 'Loading collection details…')}
        </p>
      )}
    </section>
  );
}

export default function MovieDetail() {
  const { t, locale } = useLumenLocale();
  const serverName = useMediaServerName();
  const { id } = useParams();
  const [manageOpen, setManageOpen] = useState(false);
  const desktop = useDesktopDetail();
  const [quality] = useSearchParams();
  const {
    data: m,
    error,
    reload,
    refresh,
    revalidate,
  } = useApi<MovieDetails>(`/movie/${id}`, {
    currentPathOnly: true,
    keepDuringRefresh: true,
  });
  const selected4k = quality.get('quality') === '4k';
  const status4k = m?.mediaInfo?.status4k;
  useVisibleMediaRefresh(
    selected4k &&
      (status4k === MediaStatus.PENDING || status4k === MediaStatus.PROCESSING),
    revalidate
  );
  const like = useApi<Paged<TitleResult>>(
    m?.id ? `/movie/${encodeURIComponent(String(id))}/recommendations` : null
  ).data;
  const similar = useApi<Paged<TitleResult>>(
    m?.id ? `/movie/${encodeURIComponent(String(id))}/similar` : null
  ).data;
  const pub = usePublicSettings();
  const { user } = useAuth();
  // Profiles are presentation, never permission: the server keeps enforcing permissions and profiles can only hide, never grant.
  const experience = useExperience();
  const { ratingRegion, streamingProviders } = useTitleRegions(
    m?.watchProviders,
    !!m?.releases?.results.length,
    user?.id,
    pub
  );

  const progressMedia = useLiveMediaProgress(
    m?.mediaInfo,
    isAdministrator(user?.permissions)
  );
  // A profile can block movie requests (the server refuses them too);
  // permissions keep working as before.
  const canRequest = experience.features.requestTypes.movie !== false;
  const can4k =
    !!user &&
    canRequest &&
    canRequest4k(user.permissions, 'movie') &&
    experience.features.requesting.serverQualityPicker;
  const toast = useToast();
  const movieFlow = useMemberMovieRequest();
  const quota = useVideoRequestQuota('movie');
  const requireApproval = quota.status?.restricted === true;
  const [opts, setOpts] = useState<RequestOptions>({});
  const [busy, setBusy] = useState(false);
  const [override, setOverride] = useState<{
    movieId: number;
    options: RequestOptions;
    message: string;
  }>();
  const onOpts = useCallback((o: RequestOptions) => setOpts(o), []);

  if (error && !m)
    return (
      <ServiceNote
        error={error}
        what="this movie"
        title={t('lumen.detail.loadMovie', 'Couldn’t load this movie')}
        retry={reload}
      />
    );
  if (!m) return <div className="detail-loading" aria-busy="true" />;

  const regionReleases =
    m.releases?.results.find((release) => release.iso_3166_1 === ratingRegion)
      ?.release_dates ?? [];
  const releaseKinds = new Map([
    [3, t('components.MovieDetails.Layout.theatrical', 'Theatrical')],
    [4, t('components.MovieDetails.Layout.digital', 'Digital')],
    [5, t('components.MovieDetails.Layout.physical', 'Physical')],
  ]);
  const certification = regionReleases.find(
    (release) => release.certification
  )?.certification;
  const releaseDates = new Map<number, { label: string; date: string }>();
  for (const release of regionReleases) {
    const label = releaseKinds.get(release.type);
    const day = release.release_date?.slice(0, 10);
    if (!label || !day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
    const date = new Date(day);
    if (Number.isFinite(date.valueOf()) && date.toISOString().startsWith(day))
      releaseDates.set(release.type, { label, date: day });
  }

  // A pending 4K copy must not make the independent HD request look requested.
  const requestMedia = withoutPending4k(progressMedia);
  const s = statusOf(requestMedia, false, serverName);
  const mode = pub?.otherUsersAvailability;
  const visibleStatus = statusOf(requestMedia, false, serverName, mode);
  const playableStatus =
    mode === 'distinguish'
      ? statusOf(requestMedia, false, serverName, 'hide')
      : visibleStatus;
  const shared4k = isSharedVideoCopy(m.mediaInfo, true, mode);
  const blocklisted = m.mediaInfo?.status === MediaStatus.BLOCKLISTED;
  const s4k = m.mediaInfo?.status4k;
  const progress4k =
    s4k === MediaStatus.PROCESSING && progressMedia?.downloadStatus4k?.length
      ? statusOf(
          { status: s4k, downloadStatus: progressMedia.downloadStatus4k },
          false,
          serverName
        )
      : null;
  const available4k =
    s4k === MediaStatus.AVAILABLE || s4k === MediaStatus.PARTIAL;
  const visible4k = available4k && !(shared4k && mode === 'hide');
  const canPlaySelectedQuality = selected4k
    ? visible4k
    : playableStatus?.k === 'ok';
  const fourKLabel = shared4k
    ? t('lumen.status.shared', 'Available to Other Users')
    : s4k === MediaStatus.PARTIAL
      ? t('lumen.status.partlyOnServer', 'Partly on {server}', {
          server: serverName,
        })
      : t('lumen.status.onServer', 'On {server}', { server: serverName });
  const date = m.releaseDate || '';
  const unreleased = date > localToday();
  const director = (m.credits?.crew || [])
    .filter((c) => c.job === 'Director')
    .map((c) => c.name)
    .join(', ');
  const screenplay = (m.credits?.crew ?? []).find((credit) =>
    ['Screenplay', 'Writer', 'Story'].includes(credit.job ?? '')
  );
  const trailer = youtubeTrailerUrl(m.relatedVideos, pub?.youtubeUrl);
  // a 4K copy is in hand or on its way (requested, downloading, partly or fully there)
  const has4k =
    !!s4k && s4k >= MediaStatus.PENDING && s4k <= MediaStatus.AVAILABLE;
  const submit = async (options: RequestOptions) => {
    if (busy) return;
    setBusy(true);
    setOverride(undefined);
    try {
      const result = await requestMovie(m.id, options);
      movieFlow.requested(
        result.quotaException
          ? t(
              'lumen.requestSummary.approvalRequested',
              'Approval requested for {title}',
              {
                title: m.title || 'this movie',
              }
            )
          : t(
              options.is4k
                ? 'lumen.requestSummary.movieRequested4k'
                : 'lumen.requestSummary.movieRequested',
              options.is4k ? 'Requested {title} in 4K' : 'Requested {title}',
              { title: m.title || 'this movie' }
            ),
        result,
        refresh,
        !!options.is4k
      );
      refresh();
      quota.refresh();
    } catch (error) {
      if (
        !options.bypassStreamingRequestPolicy &&
        error instanceof ApiError &&
        error.code === 'STREAMING_REQUEST_POLICY_REJECTED' &&
        error.allowOverride
      ) {
        setOverride({ movieId: m.id, options, message: error.message });
      } else {
        toast(
          friendlyError(error, 'Request failed', (id, fallback) =>
            t(id, fallback)
          )
        );
      }
    } finally {
      setBusy(false);
    }
  };
  const request = (force4k = false) => {
    // A dedicated 4K request must use the 4K server's defaults.
    const destination =
      force4k && !opts.is4k
        ? { is4k: true, userId: opts.userId }
        : { ...opts, is4k: force4k || !!opts.is4k };
    // members confirm first when the download would start at once
    return movieFlow.confirm(
      m.title || t('lumen.detail.thisMovie', 'this movie'),
      () =>
        submit({
          ...destination,
          requestQuotaApproval: requireApproval || undefined,
        }),
      !!destination.is4k
    );
  };

  const playback = videoPlaybackMedia(m.mediaInfo, mode);
  const fourKPlayback =
    selected4k && visible4k && !shared4k
      ? mediaLink(
          {
            mediaUrl4k: playback?.mediaUrl4k,
            iOSPlexUrl4k: playback?.iOSPlexUrl4k,
          },
          true,
          'movie',
          serverName
        )
      : undefined;
  const main = fourKPlayback?.href ? (
    <a className="btn btn-primary" {...fourKPlayback}>
      <Icon name="play" />
      {t('lumen.movie.watch4kOn', 'Watch 4K on {server}', {
        server: serverName,
      })}
    </a>
  ) : playableStatus?.k === 'ok' ? (
    <a
      className="btn btn-primary"
      {...mediaLink(playback, false, 'movie', serverName)}
    >
      <Icon name="play" />
      {t('lumen.tv.watchOn', 'Watch on {server}', { server: serverName })}
    </a>
  ) : s ? (
    visibleStatus && (
      <button className="btn btn-tonal" disabled>
        <Icon name={visibleStatus.ico} />
        <StatLabel s={visibleStatus} />
      </button>
    )
  ) : !canRequest ? null : (
    <button
      className="btn btn-primary"
      disabled={busy}
      onClick={() => request()}
    >
      <Icon name="plus" />
      {requireApproval
        ? t('lumen.movie.action.requestApproval', 'Request Approval')
        : unreleased
          ? t(
              'lumen.movie.action.requestOnRelease',
              'Request · downloads on release'
            )
          : t('lumen.movie.action.request', 'Request')}
    </button>
  );
  // offered whether or not the HD copy is here or requested: they're separate files
  const fourK =
    !blocklisted && pub?.movie4kEnabled && can4k && !has4k ? (
      <button
        className="btn btn-quiet"
        disabled={busy}
        onClick={() => request(true)}
      >
        <Icon name="plus" />
        {requireApproval
          ? t('lumen.movie.action.request4kApproval', 'Request 4K Approval')
          : t('lumen.movie.action.request4k', 'Request 4K')}
      </button>
    ) : null;
  const trailerBtn = trailer ? <TrailerButton href={trailer} /> : null;

  // both qualities on the server: one chip says so instead of two
  const bothOnServer =
    visibleStatus?.k === 'ok' &&
    visible4k &&
    !shared4k &&
    s4k !== MediaStatus.PARTIAL;
  const overview = m.overview ? (
    <>
      {m.tagline && <b className="tagline-inline">{m.tagline} </b>}
      {m.overview}
    </>
  ) : (
    t('lumen.detail.overviewUnavailable', 'Overview unavailable')
  );
  const line = [
    unreleased
      ? t('lumen.movie.theaters', 'In theaters {date}', {
          date: shortDate(date, true, locale),
        })
      : date.slice(0, 4),
    certification && <span className="cert">{certification}</span>,
    fmtRun(m.runtime),
    m.genres
      .filter(
        (g) => Number.isInteger(g.id) && g.id > 0 && g.id <= 1_000_000_000
      )
      .slice(0, 3)
      .map((g, index) => (
        <Fragment key={g.id}>
          {index > 0 ? ', ' : null}
          <Link to={`/movies?genre=${g.id}`}>{g.name}</Link>
        </Fragment>
      )),
  ];
  const notes = (
    <>
      <ServiceNote
        error={error}
        what="this movie"
        title={t('lumen.detail.loadMovie', 'Couldn’t load this movie')}
        retry={reload}
      />
      {selected4k && !fourKPlayback?.href && (
        <p className="note" role="status">
          {t('lumen.movie.playbackUnavailable', '4K playback is unavailable.')}
        </p>
      )}
    </>
  );
  const pills = (
    <div className="dpills">
      {bothOnServer ? (
        <Pill k="ok" icon="check">
          <StatLabel s={visibleStatus!} /> ·{' '}
          {t('lumen.status.hdAnd4k', 'HD + 4K')}
        </Pill>
      ) : (
        visibleStatus && (
          <Pill k={visibleStatus.k} icon={visibleStatus.ico}>
            <StatLabel s={visibleStatus} />
          </Pill>
        )
      )}
      {visible4k && !bothOnServer && (
        <Pill k={shared4k ? 'wait' : 'ok'} icon={shared4k ? 'user' : 'check'}>
          {shared4k
            ? `4K · ${t('lumen.status.shared', 'Available to Other Users')}`
            : s4k === MediaStatus.PARTIAL
              ? `4K · ${t('lumen.status.partlyOnServer', 'Partly on {server}', {
                  server: serverName,
                })}`
              : t('lumen.status.on4kServer', '4K on {server}', {
                  server: serverName,
                })}
        </Pill>
      )}
      {(s4k === MediaStatus.PENDING || s4k === MediaStatus.PROCESSING) && (
        <Pill k={progress4k?.k ?? 'wait'} icon={progress4k?.ico ?? 'clock'}>
          {progress4k ? (
            <>
              4K · <StatLabel s={progress4k} />
            </>
          ) : (
            <>4K · {t('lumen.movie.fact.requested', 'Requested')}</>
          )}
        </Pill>
      )}
      <VideoRatings
        mediaType="movie"
        id={m.id}
        voteAverage={m.voteAverage}
        voteCount={m.voteCount}
      />
      <LiveTvAirings
        key={`live-tv:${m.id}`}
        tmdbId={m.id}
        mediaType="movie"
        title={m.title}
        original={m.originalTitle}
      />
    </div>
  );
  const extras = (
    <>
      {m.mediaInfo?.id &&
        user &&
        canRequestMovies(user.permissions) &&
        canPlaySelectedQuality &&
        (!selected4k || (visible4k && !!pub?.movie4kEnabled && can4k)) && (
          <VideoPlaybackButton
            mediaId={m.mediaInfo.id}
            is4k={selected4k}
            title={m.title || ''}
          />
        )}
      <IndexerSearchLink category="movie" title={m.title} />
      <BlocklistButton
        mediaType="movie"
        id={m.id}
        requestedId={id}
        title={m.title}
        onChange={refresh}
      />
      <ReportIssueButton
        type="movie"
        title={m.title}
        media={m.mediaInfo}
        allow4k={!!pub?.movie4kEnabled && can4k}
      />
    </>
  );
  const follow = (
    <>
      <WatchlistButton key={m.id} mediaType="movie" detail={m} />
      <AvailabilitySubscriptionButton
        key={m.id}
        mediaType="movie"
        tmdbId={m.id}
      />
    </>
  );
  const manageBtn = (
    <>
      {m.mediaInfo?.id && canManageRequests(user?.permissions) && (
        <button
          className="btn btn-tonal"
          type="button"
          onClick={() => setManageOpen(true)}
        >
          <Icon name="list" />
          {t('lumen.manageVideo.open', 'Manage')}
        </button>
      )}
    </>
  );
  const releasedLabel =
    releaseDates.size > 1
      ? t('lumen.movie.fact.releaseDates', 'Release Dates')
      : t('lumen.movie.fact.released', 'Released');
  const factRows: [string, ReactNode][] = [
    [
      t('lumen.movie.fact.streamingProviders', 'Streaming Providers'),
      streamingProviders,
    ],
    [
      t('lumen.movie.fact.originalLanguage', 'Original Language'),
      originalLanguageLink(m.originalLanguage, '/movies', locale),
    ],
    [
      t('lumen.movie.fact.productionCountries', 'Production Countries'),
      productionCountryLinks(m.productionCountries, '/movies', locale),
    ],
    [
      t('lumen.movie.fact.productionStudios', 'Production Studios'),
      m.productionCompanies?.length
        ? m.productionCompanies.map(({ id, name }, index) => (
            <span key={`${id}:${index}`}>
              {index > 0 && ', '}
              {Number.isSafeInteger(id) && id > 0 && id <= 1_000_000_000 ? (
                <Link to={`/movies?studio=${id}`}>{name}</Link>
              ) : (
                name
              )}
            </span>
          ))
        : null,
    ],
    [t('lumen.movie.fact.status', 'Status'), m.status],
    [t('lumen.movie.fact.runtime', 'Runtime'), fmtRun(m.runtime)],
    [t('lumen.movie.fact.budget', 'Budget'), movieCurrency(m.budget, locale)],
    [
      t('lumen.movie.fact.revenue', 'Revenue'),
      movieCurrency(m.revenue, locale),
    ],
    [
      releasedLabel,
      releaseDates.size
        ? [...releaseDates.values()].map(({ label, date }, index) => (
            <span key={label}>
              {index > 0 && <br />}
              {label} · {shortDate(date, false, locale)}, {date.slice(0, 4)}
            </span>
          ))
        : date
          ? `${shortDate(date, false, locale)}, ${date.slice(0, 4)}`
          : '',
    ],
    [t('lumen.movie.fact.director', 'Director'), director],
    [
      t('components.MovieSummaryCard.screenplay', 'Screenplay'),
      screenplay && (
        <Link to={`/person/${screenplay.id}`}>{screenplay.name}</Link>
      ),
    ],
    [t('lumen.movie.fact.rated', 'Rated'), certification],
    [
      t('lumen.movie.fact.collection', 'Collection'),
      m.collection && (
        <Link to={`/collection/${m.collection.id}`}>{m.collection.name}</Link>
      ),
    ],
    ...videoMetadataRows(
      m.metadataSources,
      m.supplementalMetadata,
      (m.credits?.crew ?? []).map(({ name }) => name),
      locale,
      t
    ),
    [
      '4K',
      pub?.movie4kEnabled
        ? available4k
          ? visible4k
            ? fourKLabel
            : ''
          : has4k
            ? t('lumen.movie.fact.requested', 'Requested')
            : t('lumen.movie.fact.notYet', 'Not yet')
        : '',
    ],
  ];
  // desktop shows a short list; the rest sits behind "All details"
  // one line each: the theatrical date and the first studio; the full lists stay in All details
  const shortFactLabels = [
    t('lumen.movie.fact.status', 'Status'),
    t('lumen.movie.fact.budget', 'Budget'),
    t('lumen.movie.fact.originalLanguage', 'Original Language'),
  ];
  const firstRelease = releaseDates.get(3)?.date ?? date;
  const firstStudio = m.productionCompanies?.[0];
  const shortFacts: [string, ReactNode][] = [
    [t('lumen.movie.fact.status', 'Status'), m.status],
    [
      t('lumen.movie.fact.release', 'Release'),
      firstRelease
        ? `${shortDate(firstRelease, false, locale)}, ${firstRelease.slice(0, 4)}`
        : '',
    ],
    [t('lumen.movie.fact.budget', 'Budget'), movieCurrency(m.budget, locale)],
    [
      t('lumen.movie.fact.studio', 'Studio'),
      firstStudio &&
        (Number.isSafeInteger(firstStudio.id) &&
        firstStudio.id > 0 &&
        firstStudio.id <= 1_000_000_000 ? (
          <Link to={`/movies?studio=${firstStudio.id}`}>
            {firstStudio.name}
          </Link>
        ) : (
          firstStudio.name
        )),
    ],
    [
      t('lumen.movie.fact.originalLanguage', 'Original Language'),
      originalLanguageLink(m.originalLanguage, '/movies', locale),
    ],
  ];
  const restFacts = factRows.filter((row) => !shortFactLabels.includes(row[0]));
  const related = (
    <>
      <Section
        title={t('lumen.movie.relatedTitles', 'Related Titles')}
        link={['Recommendations', `/movie/${id}/recommendations`]}
      >
        {!desktop && (
          <div className="toolbar">
            <AssociationLink mediaType="movie" id={id} />
          </div>
        )}
        {!!like?.results.length && (
          <Rail>
            {like.results.map((x) => (
              <TitleCard key={x.id} it={{ ...x, mediaType: 'movie' }} />
            ))}
          </Rail>
        )}
      </Section>
      {!!similar?.results.length && (
        <Section
          title={t('lumen.movie.similar', 'Similar Movies')}
          link={[
            t('lumen.movie.similar', 'Similar Movies'),
            `/movie/${id}/similar`,
          ]}
        >
          <Rail>
            {similar.results.map((item) => (
              <TitleCard key={item.id} it={{ ...item, mediaType: 'movie' }} />
            ))}
          </Rail>
        </Section>
      )}
    </>
  );
  const sheets = (
    <>
      {manageOpen && m.mediaInfo?.id && (
        <ManageVideoSheet
          kind="movie"
          title={m.title || ''}
          year={m.releaseDate?.slice(0, 4)}
          media={
            m.mediaInfo as NonNullable<typeof m.mediaInfo> & { id: number }
          }
          onClose={() => setManageOpen(false)}
          onUpdated={refresh}
          mediaServerType={pub?.mediaServerType}
          tmdbId={m.id}
          details={m}
        />
      )}
      {override?.movieId === m.id && (
        <ConfirmSheet
          title={t('lumen.movie.policy.title', 'Streaming Request Policy')}
          body={override.message}
          confirm={t('lumen.movie.policy.requestAnyway', 'Request Anyway')}
          cancel={t('lumen.movie.policy.cancel', 'Cancel')}
          onClose={() => setOverride(undefined)}
          onConfirm={() =>
            submit({ ...override.options, bypassStreamingRequestPolicy: true })
          }
        />
      )}
    </>
  );
  // desktop: poster, actions, options and a few facts in a side column; title, cast,
  // collection and related on the right
  if (desktop)
    return (
      <article className="detail detail-rail">
        {movieFlow.sheet}
        <DetailHero
          backdrop={tmdbImg(m.backdropPath, 'w1280')}
          poster={tmdbImg(m.posterPath)}
        />
        <DiscoverDetailNavigation id={m.id} mediaType="movie" />
        <div className="drail-layout">
          <aside className="drail">
            <DetailPoster
              poster={tmdbImg(m.posterPath)}
              status={visibleStatus}
            />
            <div className="dacts pc drail-acts">
              {main}
              {manageBtn}
              {fourK}
            </div>
            {!s && canRequest && (
              <AdvancedOptions
                key={pub?.movie4kEnabled && can4k && !has4k ? 'with-4k' : 'hd'}
                kind="movie"
                is4k={false}
                allow4k={!!pub?.movie4kEnabled && can4k && !has4k}
                onChange={onOpts}
              />
            )}
            <div className="dopts">
              {extras}
              {trailerBtn}
              {follow}
            </div>
            <div id="details">
              <DesktopFacts
                rows={shortFacts}
                rest={restFacts}
                brief={[
                  t('lumen.movie.fact.release', 'Release'),
                  t('lumen.movie.fact.studio', 'Studio'),
                ]}
              />
            </div>
          </aside>
          <div className="drail-main">
            <DetailTitle title={m.title || ''} line={line} />
            <div className="dstatus">{pills}</div>
            <div className="dintro">
              <ClampText lines={4}>{overview}</ClampText>
            </div>
            {notes}
            <CastGrid
              key={`credits-${m.id}`}
              cast={m.credits?.cast}
              crew={m.credits?.crew}
            />
            {m.collection && (
              <MovieCollectionRow
                id={m.collection.id}
                name={m.collection.name}
              />
            )}
            {related}
          </div>
        </div>
        {sheets}
      </article>
    );
  return (
    <article className="detail">
      {movieFlow.sheet}
      <DetailTop
        navigation={<DiscoverDetailNavigation id={m.id} mediaType="movie" />}
        overview={overview}
        status={visibleStatus}
        backdrop={tmdbImg(m.backdropPath, 'w1280')}
        poster={tmdbImg(m.posterPath)}
        title={m.title || ''}
        line={line}
      />
      <div className="dbody">
        {notes}
        <div className="dstatus">
          {pills}
          <MoreActions>{extras}</MoreActions>
          {follow}
        </div>
        <div className="dacts pc">
          {manageBtn}
          {main}
          {fourK}
          {trailerBtn}
        </div>
        {m.collection && (
          <VideoDisclosure
            media="movie"
            panel="collection"
            label={t('lumen.movie.collection', 'Collection')}
            testId="movie-collection"
            deferChildrenUntilOpen
          >
            <MovieCollectionSummary
              id={m.collection.id}
              name={m.collection.name}
            />
          </VideoDisclosure>
        )}
        {!s && canRequest && (
          <AdvancedOptions
            key={pub?.movie4kEnabled && can4k && !has4k ? 'with-4k' : 'hd'}
            kind="movie"
            is4k={false}
            allow4k={!!pub?.movie4kEnabled && can4k && !has4k}
            onChange={onOpts}
          />
        )}
        <div className="dcols">
          <div style={{ display: 'grid', gap: 22 }}>
            <CastCrewDisclosure
              key={`credits-${m.id}`}
              media="movie"
              cast={m.credits?.cast}
              crew={m.credits?.crew}
            />
            {(fourK || trailerBtn) && (
              <div className="ph-only-row">
                {fourK}
                {trailerBtn}
              </div>
            )}
          </div>
          <aside>
            <VideoDisclosure
              media="movie"
              panel="details"
              alsoPinnedBy={['subjectTags']}
              label={t('lumen.detail.details', 'Details')}
            >
              <VideoDisclosure
                bare
                media="movie"
                panel="details"
                label={t('lumen.detail.movieDetails', 'Movie Details')}
              >
                <Facts rows={factRows} />
              </VideoDisclosure>
              <SubjectTagsDisclosure
                bare
                key={`tags-${m.id}`}
                media="movie"
                tags={m.keywords}
              />
            </VideoDisclosure>
          </aside>
        </div>
        {related}
      </div>
      <ActionBar
        title={m.title || ''}
        meta={[fmtRun(m.runtime), certification].filter(Boolean).join(' · ')}
      >
        {m.mediaInfo?.id && canManageRequests(user?.permissions) && (
          <button
            className="btn btn-tonal ab-manage"
            type="button"
            aria-label={t('lumen.manageVideo.open', 'Manage')}
            onClick={() => setManageOpen(true)}
          >
            <Icon name="list" />
            <span className="ab-lbl">
              {t('lumen.manageVideo.open', 'Manage')}
            </span>
          </button>
        )}
        {main}
      </ActionBar>
      {sheets}
    </article>
  );
}
