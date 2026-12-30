import type { PairClient } from '@app/components/TvDetails/SharedCheckpoint';
import Together, { useTogether } from '@app/components/TvDetails/Together';
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  api,
  ApiError,
  mediaLink,
  MediaStatus,
  requestSeries,
  tmdbImg,
  youtubeTrailerUrl,
  type Paged,
  type RequestOptions,
  type SeasonRequestSelection,
  type SeriesRequestOptions,
  type TitleResult,
  type TvDetails,
} from '../api';
import { isAdministrator, useAuth, useMediaServerName } from '../auth';
import AnimeContinuation from '../components/AnimeContinuation';
import AvailabilitySubscriptionButton from '../components/AvailabilitySubscriptionButton';
import BlocklistButton from '../components/BlocklistButton';
import {
  Rail,
  Section,
  shortDate,
  StatLabel,
  statusOf,
  TitleCard,
} from '../components/cards';
import { ClampText } from '../components/ClampText';
import { ConfirmSheet } from '../components/ConfirmSheet';
import {
  ActionBar,
  AdvancedOptions,
  canManageRequests,
  canRequestSeries,
  CastGrid,
  DesktopFacts,
  DetailHero,
  DetailPoster,
  DetailTitle,
  DetailTop,
  DiscoverDetailNavigation,
  fmtRun,
  originalLanguageLink,
  OverflowMenu,
  Pill,
  productionCountryLinks,
  SubjectTagsDisclosure,
  TrailerButton,
  useDesktopDetail,
} from '../components/detail';
import { DetailRequestOptions } from '../components/DetailRequestOptions';
import { EpisodeAvailabilityPanel } from '../components/EpisodeAvailabilityPanel';
import { ServiceNote } from '../components/extra';
import IndexerSearchLink from '../components/IndexerSearchLink';
import LiveTvAirings from '../components/LiveTvAirings';
import { ManageVideoSheet } from '../components/ManageVideoSheet';
import MediaServerCollectionsButton from '../components/MediaServerCollectionsButton';
import MediaServerSavedItemButton from '../components/MediaServerSavedItemButton';
import { useMemberMovieRequest } from '../components/memberMovieRequest';
import { MoreActions } from '../components/MoreActions';
import ReportIssueButton from '../components/ReportIssueButton';
import {
  useAsksRequestOptions,
  useOffers4k,
  useVideoRequestQuota,
} from '../components/requestSheet';
import SeasonEpisodes from '../components/SeasonEpisodes';
import { useToast } from '../components/toast';
import TvCollectionLinks from '../components/TvCollectionLinks';
import TvEpisodeRequestSheet from '../components/TvEpisodeRequestSheet';
import { videoMetadataRows } from '../components/VideoMetadataFacts';
import VideoPlaybackButton from '../components/VideoPlaybackButton';
import VideoRatings from '../components/VideoRatings';
import WatchlistButton from '../components/WatchlistButton';
import { localToday } from '../dates';
import { friendlyError } from '../errors';
import { useApi, usePublicSettings, useVisibleMediaRefresh } from '../hooks';
import { useLumenLocale } from '../i18n';
import { Icon } from '../icons';
import { scrollBehavior } from '../motion';
import { seasonList, seriesRequestSummary } from '../seriesRequestSummary';
import { useExperience, usePrefs } from '../settings';
import { useTitleRegions } from '../streamingRegion';
import { useLiveMediaProgress } from '../useLiveDownloadProgress';
import {
  isSharedVideoCopy,
  isSharedVideoSeason,
  videoPlaybackMedia,
} from '../videoAvailability';
import { AssociationLink } from './Associations';

type SeasonState = 'have' | 'part' | 'asked' | 'none';
const stateOf = (status?: number): SeasonState =>
  status === MediaStatus.AVAILABLE
    ? 'have'
    : status === MediaStatus.PARTIAL
      ? 'part'
      : status === MediaStatus.PENDING || status === MediaStatus.PROCESSING
        ? 'asked'
        : 'none';

// request status: 1 waiting for approval, 2 approved (3 declined, 4 failed, 5 completed)
const live = (status?: number) => status === 1 || status === 2;

const pairClient: PairClient = (path, body) =>
  api(path, body ? { method: 'POST', body: JSON.stringify(body) } : {});
export default function TvDetail() {
  const { t: translate, locale } = useLumenLocale();
  const serverName = useMediaServerName();
  const { user } = useAuth();

  const { id } = useParams();
  const together = useTogether(user?.id, Number(id), pairClient);
  const [manageOpen, setManageOpen] = useState(false);
  const desktop = useDesktopDetail();
  const loc = useLocation();
  const navigate = useNavigate();
  const {
    data: t,
    error,
    reload,
    refresh,
    revalidate,
  } = useApi<TvDetails>(`/tv/${id}`, {
    currentPathOnly: true,
    keepDuringRefresh: true,
  });
  const like = useApi<Paged<TitleResult>>(
    t?.id ? `/tv/${encodeURIComponent(String(id))}/recommendations` : null
  ).data;
  const similar = useApi<Paged<TitleResult>>(
    t?.id ? `/tv/${encodeURIComponent(String(id))}/similar` : null
  ).data;
  const progressMedia = useLiveMediaProgress(
    t?.mediaInfo,
    isAdministrator(user?.permissions)
  );
  const pub = usePublicSettings();
  const { ratingRegion, streamingProviders } = useTitleRegions(
    t?.watchProviders,
    !!t?.contentRatings?.results.length,
    user?.id,
    pub
  );
  const { prefs } = usePrefs();
  const toast = useToast();
  // members confirm a request that would start downloading at once, or get
  // Undo while it waits for approval (as for movies)
  const seriesFlow = useMemberMovieRequest('tv');
  // seasons whose episode list is open in the season list
  const [openSeasons, setOpenSeasons] = useState<Set<number>>(() => new Set());
  const [sel, setSel] = useState<Set<number>>(new Set());
  const quota = useVideoRequestQuota('tv');
  const asksOptions = useAsksRequestOptions();
  const [destinationRequest, setDestinationRequest] = useState<{
    id: number;
    is4k: boolean;
    seasons: number[];
  }>();
  const [opts, setOpts] = useState<RequestOptions>({});
  // new seasons are asked for only when someone chooses it: off for members,
  // on for request managers as before
  const [monitorFutureSeasons, setMonitorFutureSeasons] = useState(() =>
    canManageRequests(user?.permissions)
  );
  const requesterId = opts.userId ?? user?.id;
  const episodeQueue = useApi<{ defaultEpisodeCount: number; status: string }>(
    requesterId ? `/user/${requesterId}/settings/episode-queue` : null,
    { currentPathOnly: true }
  ).data;
  const seasonWatchAccess = useApi<{
    status: string;
    globallyEnabled?: boolean;
  }>(
    requesterId ? `/user/${requesterId}/settings/tv-season-watch-gate` : null
  ).data;
  const [busy, setBusy] = useState(false);
  const episodeSubmission = useRef(false);
  const [episodesOpen, setEpisodesOpen] = useState(false);
  const [episodeError, setEpisodeError] = useState<string>();
  const [episodeOverride, setEpisodeOverride] = useState<{
    message: string;
    confirm: () => Promise<void>;
  }>();
  const [streamingOverride, setStreamingOverride] = useState<{
    seriesId: number;
    seasons: number[] | 'all';
    options: SeriesRequestOptions;
    message: string;
  }>();
  const [watchFailure, setWatchFailure] = useState<{
    selection: string;
    message: string;
    needsAccount: boolean;
  }>();
  const onOpts = useCallback((o: RequestOptions) => setOpts(o), []);
  // people who may request 4K series pick 1080p or 4K here, admins or not
  const offers4k = useOffers4k('tv');
  const params = new URLSearchParams(loc.search);
  const fourK = params.get('quality') === '4k';
  const setFourK = (selected: boolean) => {
    const next = new URLSearchParams(params);
    if (selected) next.set('quality', '4k');
    else next.delete('quality');
    navigate(
      { search: next.toString(), hash: loc.hash },
      { replace: true, preventScrollReset: true }
    );
  };
  const is4k = offers4k && fourK;
  const pending4k = (status?: number) =>
    status === MediaStatus.PENDING || status === MediaStatus.PROCESSING;
  useVisibleMediaRefresh(
    is4k &&
      (pending4k(t?.mediaInfo?.status4k) ||
        !!t?.mediaInfo?.seasons?.some(({ status4k }) => pending4k(status4k))),
    revalidate
  );

  const specials = pub?.enableSpecialEpisodes === true;
  const seasons = useMemo(
    () =>
      (t?.seasons || []).filter(
        (s) => s.seasonNumber > 0 || (specials && s.seasonNumber === 0)
      ),
    [t, specials]
  );
  const stat = useMemo(() => {
    const m = new Map<number, SeasonState>();
    for (const s of t?.mediaInfo?.seasons || [])
      m.set(s.seasonNumber, stateOf(is4k ? s.status4k : s.status));
    // SeerrNG only fills in mediaInfo.seasons once Sonarr has synced them, so a fresh request
    // shows up in the requests alone: its seasons count as asked until then
    for (const r of t?.mediaInfo?.requests || [])
      if (!!r.is4k === !!is4k && live(r.status))
        for (const s of r.seasons || [])
          if (
            live(s.status ?? r.status) &&
            (m.get(s.seasonNumber) ?? 'none') === 'none'
          )
            m.set(s.seasonNumber, 'asked');
    return m;
  }, [t, is4k]);
  const activeRequestSeasons = useMemo(() => {
    const requested = new Set<number>();
    for (const r of t?.mediaInfo?.requests || [])
      if (!!r.is4k === !!is4k && live(r.status))
        for (const s of r.seasons || [])
          if (live(s.status ?? r.status)) requested.add(s.seasonNumber);
    return requested;
  }, [t, is4k]);
  const missing = seasons
    .filter((s) => {
      const st = stat.get(s.seasonNumber) || 'none';
      return (
        (st === 'none' || st === 'part') &&
        !activeRequestSeasons.has(s.seasonNumber)
      );
    })
    .map((s) => s.seasonNumber);
  // "entire series" means the numbered seasons: Specials (season 0) are
  // only asked for when ticked
  const missingSeasons = missing.filter((seasonNumber) => seasonNumber > 0);
  const numberedSeasonCount = seasons.filter(
    ({ seasonNumber }) => seasonNumber > 0
  ).length;
  const mode = pub?.otherUsersAvailability;
  const coverage = t?.mediaInfo?.viewerRequestCoverage;
  const sharedSeasons = new Set(
    seasons
      .filter(({ seasonNumber }) => {
        const state = stat.get(seasonNumber);
        return (
          (state === 'have' || state === 'part') &&
          isSharedVideoSeason(coverage, seasonNumber, !!is4k, mode)
        );
      })
      .map(({ seasonNumber }) => seasonNumber)
  );
  const have = seasons.filter(
    ({ seasonNumber }) =>
      !sharedSeasons.has(seasonNumber) && stat.get(seasonNumber) === 'have'
  ).length;
  const part = seasons.filter(
    ({ seasonNumber }) =>
      !sharedSeasons.has(seasonNumber) && stat.get(seasonNumber) === 'part'
  ).length;
  const watchable = have + part > 0;
  // A series link opens the whole library entry, including any shared seasons.
  const canPlay = watchable && sharedSeasons.size === 0;
  const asked = seasons.filter(
    (s) =>
      stat.get(s.seasonNumber) === 'asked' ||
      (activeRequestSeasons.has(s.seasonNumber) &&
        stat.get(s.seasonNumber) !== 'have')
  ).length;
  // partial requests off on the server (or hidden by profile) = it's the whole show or nothing
  // Profiles are presentation, never permission: the server keeps enforcing permissions and profiles can only hide, never grant.
  const experience = useExperience();
  // A profile can block TV requests (the server refuses them too); permissions
  // keep working as before.
  const canRequest = experience.features.requestTypes.tv !== false;
  const partialOk =
    pub?.partialRequestsEnabled !== false &&
    experience.features.requesting.seasonPicker;

  // seasons still to air can't be watched yet: a whole-series request leaves
  // them out unless they are picked (or the server only takes whole series)
  const airedToday = localToday();
  const missingAired = missingSeasons.filter((seasonNumber) => {
    const airDate = seasons.find(
      (s) => s.seasonNumber === seasonNumber
    )?.airDate;
    return !!airDate && airDate <= airedToday;
  });
  // ticks reset when the show (or the defaults) change, not when a background refresh lands
  const showId = t?.id;
  useEffect(() => {
    // Nothing is ticked on open: "Request entire series" is its own button.
    setSel(new Set(!partialOk ? missing : []));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showId, prefs.wholeSeriesDefault, partialOk, is4k, specials]);
  // seasons that were just requested (or arrived) can no longer be ticked
  const missingKey = missing.join(',');
  useEffect(() => {
    setSel((x) => {
      const keep = [...x].filter((s) => missing.includes(s));
      return keep.length === x.size ? x : new Set(keep);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [missingKey]);
  const loaded = !!t;
  const seasonAnchor = /^#season-(0|[1-9]\d*)$/.exec(loc.hash)?.[1];
  const anchor =
    seasonAnchor !== undefined &&
    seasons.some(({ seasonNumber }) => String(seasonNumber) === seasonAnchor)
      ? `season-${seasonAnchor}`
      : loc.hash === '#seasons' || seasonAnchor !== undefined
        ? 'seasons'
        : undefined;
  useEffect(() => {
    if (loaded && anchor)
      document
        .getElementById(anchor)
        ?.scrollIntoView({ behavior: scrollBehavior() });
  }, [loaded, id, anchor]);

  if (error && !t)
    return (
      <ServiceNote
        error={error}
        what="this series"
        title={translate(
          'lumen.detail.loadSeries',
          'Couldn’t load this series'
        )}
        retry={reload}
      />
    );
  if (!t) return <div className="detail-loading" aria-busy="true" />;

  const detailSeasonCount = t.seasons.filter(
    (season) => season.seasonNumber !== 0 && season.episodeCount !== 0
  ).length;

  const n = sel.size;
  const approvalFor = (count: number) =>
    !!count &&
    (quota.status?.restricted === true ||
      (!!quota.status?.limit && count > (quota.status.remaining ?? 0)));
  const requireApproval = approvalFor(n);
  const selectedSeasons = [...sel].sort((a, b) => a - b);
  const selectionKey = JSON.stringify([
    t.id,
    is4k,
    opts.userId,
    selectedSeasons,
  ]);
  const gateFailure =
    watchFailure?.selection === selectionKey ? watchFailure : undefined;
  const watchRule =
    pub?.tvSeasonWatchGateEnabled === true ||
    seasonWatchAccess?.globallyEnabled === true ||
    seasonWatchAccess?.status === 'enabled';
  const futureSeasonsRestricted =
    watchRule || episodeQueue?.defaultEpisodeCount !== 0;
  // members see the episode queue in plain words, and only when it is on
  const memberEpisodeQueue = canManageRequests(user?.permissions)
    ? 0
    : (episodeQueue?.defaultEpisodeCount ?? 0);
  const labelFor = (picked: number[]) => {
    const count = picked.length;
    const covers = (list: number[]) =>
      count === list.length &&
      list.every((seasonNumber) => picked.includes(seasonNumber));
    return labelText(count, covers);
  };
  const labelText = (
    n: number,
    selectedMissing: (list: number[]) => boolean
  ) =>
    !n
      ? translate('lumen.tv.pickSeasons', 'Pick seasons')
      : (selectedMissing(missing) || selectedMissing(missingSeasons)) && n > 1
        ? selectedMissing(missingSeasons) &&
          missingSeasons.length === numberedSeasonCount
          ? translate('lumen.tv.requestEntireSeries', 'Request entire series')
          : translate(
              asked
                ? 'lumen.tv.requestMoreSeasons'
                : 'lumen.tv.requestMissingSeasons',
              asked
                ? 'Request {count} more seasons'
                : 'Request {count} missing seasons',
              { count: n }
            )
        : n === 1
          ? translate('lumen.tv.requestSeason', 'Request {count} season', {
              count: n,
            })
          : translate('lumen.tv.requestSeasons', 'Request {count} seasons', {
              count: n,
            });
  // "entire series" = every missing season that has aired (new ones follow
  // through "Also get new seasons"), as the old pre-ticked default did
  const entireSeasons = missingAired.length
    ? missingAired
    : missingSeasons.length
      ? missingSeasons
      : missing;
  // The shortcut's label counts like the "N of M seasons" line: Specials apart,
  // so "Every season on Plex" never sits next to "Request 1 missing season".
  // The request itself still sends entireSeasons.
  const entireNumbered = entireSeasons.filter(
    (seasonNumber) => seasonNumber > 0
  );
  const entireLabel =
    !entireNumbered.length && entireSeasons.length
      ? translate('lumen.tv.requestSpecials', 'Request Specials')
      : entireNumbered.length === 1 && numberedSeasonCount !== 1
        ? translate('lumen.tv.requestMissingSeason', 'Request 1 missing season')
        : labelFor(entireNumbered);
  const toggle = (sn: number) => {
    if (!partialOk) return;
    setSel((x) => {
      const y = new Set(x);
      if (y.has(sn)) y.delete(sn);
      else y.add(sn);
      return y;
    });
  };
  const blocklisted = t.mediaInfo?.status === MediaStatus.BLOCKLISTED;
  const pendingEpisodes = new Map<number, Set<number>>();
  const wholeRequests = new Set<number>();
  for (const request of t.mediaInfo?.requests ?? []) {
    if (!!request.is4k !== is4k || !live(request.status)) continue;
    for (const season of request.seasons ?? []) {
      if (!live(season.status ?? request.status)) continue;
      if (season.episodeNumbers == null) wholeRequests.add(season.seasonNumber);
      else {
        const covered =
          pendingEpisodes.get(season.seasonNumber) ?? new Set<number>();
        season.episodeNumbers.forEach((episode) => covered.add(episode));
        pendingEpisodes.set(season.seasonNumber, covered);
      }
    }
  }
  const episodeSeasons = seasons.filter(({ seasonNumber, episodeCount }) => {
    const media = t.mediaInfo?.seasons?.find(
      (item) => item.seasonNumber === seasonNumber
    );
    const status = is4k ? media?.status4k : media?.status;
    return (
      episodeCount > 0 &&
      !wholeRequests.has(seasonNumber) &&
      status !== MediaStatus.AVAILABLE &&
      status !== MediaStatus.BLOCKLISTED &&
      (status !== MediaStatus.PROCESSING || pendingEpisodes.has(seasonNumber))
    );
  });
  const canPickEpisodes =
    canRequest &&
    pub?.partialRequestsEnabled === true &&
    experience.features.requesting.seasonPicker &&
    !blocklisted &&
    !(is4k && t.mediaInfo?.status4k === MediaStatus.BLOCKLISTED) &&
    !!episodeSeasons.length &&
    (is4k || canRequestSeries(user?.permissions));
  const episodeApproval =
    quota.status?.restricted === true ||
    (!!quota.status?.limit && (quota.status.remaining ?? 0) < 1);
  const submitEpisodes = async (
    selections: SeasonRequestSelection[],
    options: RequestOptions & { seasonRequests: SeasonRequestSelection[] } = {
      ...opts,
      is4k,
      seasonRequests: selections,
      requestQuotaApproval: episodeApproval || undefined,
    }
  ) => {
    if (busy || episodeSubmission.current || !canPickEpisodes) return;
    episodeSubmission.current = true;
    setBusy(true);
    setEpisodeError(undefined);
    try {
      const result = await requestSeries(
        t.id,
        selections.map(({ seasonNumber }) => seasonNumber),
        {
          ...options,
          monitorFutureSeasons:
            !futureSeasonsRestricted && monitorFutureSeasons,
        }
      );
      toast(
        result.quotaException
          ? translate(
              'lumen.requestSummary.approvalRequested',
              'Approval requested for {title}',
              {
                title: t.name || 'this series',
              }
            )
          : translate(
              'lumen.requestSummary.episodesRequested',
              'Episodes requested for {title}',
              {
                title: t.name || 'this series',
              }
            )
      );
      setEpisodesOpen(false);
      refresh();
      quota.refresh();
    } catch (error) {
      if (
        !options.bypassStreamingRequestPolicy &&
        error instanceof ApiError &&
        error.code === 'STREAMING_REQUEST_POLICY_REJECTED' &&
        error.allowOverride
      ) {
        setEpisodeOverride({
          message: error.message,
          confirm: () =>
            submitEpisodes(selections, {
              ...options,
              bypassStreamingRequestPolicy: true,
            }),
        });
      } else {
        setEpisodeError(
          friendlyError(error, 'Could not request episodes', (id, fallback) =>
            translate(id, fallback)
          )
        );
      }
      if (error instanceof ApiError && error.code === 'REQUEST_NOT_CONFIRMED')
        refresh();
    } finally {
      episodeSubmission.current = false;
      setBusy(false);
    }
  };
  const submitSeasons = async (
    requestedSeasons: number[] | 'all',
    options: SeriesRequestOptions,
    failureKey = selectionKey
  ) => {
    if (busy) return;
    setStreamingOverride(undefined);
    setWatchFailure(undefined);
    setBusy(true);
    try {
      const result = await requestSeries(t.id, requestedSeasons, {
        ...options,
        monitorFutureSeasons:
          !options.seasonRequests &&
          !futureSeasonsRestricted &&
          monitorFutureSeasons,
      });
      seriesFlow.requested(
        result.quotaException
          ? translate(
              'lumen.requestSummary.approvalRequested',
              'Approval requested for {title}',
              {
                title: t.name || 'this series',
              }
            )
          : options.seasonRequests
            ? translate(
                'lumen.requestSummary.episodesRequested',
                'Episodes requested for {title}',
                { title: t.name || 'this series' }
              )
            : seriesRequestSummary(
                t.name || 'this series',
                result,
                !!options.is4k,
                translate
              ),
        result,
        refresh,
        !!options.is4k
      );
      refresh();
      quota.refresh();
    } catch (e) {
      if (
        !options.bypassStreamingRequestPolicy &&
        e instanceof ApiError &&
        e.code === 'STREAMING_REQUEST_POLICY_REJECTED' &&
        e.allowOverride
      ) {
        setStreamingOverride({
          seriesId: t.id,
          seasons: requestedSeasons,
          options,
          message: e.message,
        });
      } else if (e instanceof ApiError && e.code === 'TV_SEASON_WATCH_GATE') {
        setWatchFailure({
          selection: failureKey,
          message: friendlyError(
            e,
            'Could not verify the previous season. Try again.',
            (id, fallback) => translate(id, fallback)
          ),
          needsAccount: e.reason === 'account-required',
        });
        document
          .getElementById('seasons')
          ?.scrollIntoView({ behavior: scrollBehavior() });
      } else {
        toast(
          friendlyError(e, 'Request failed', (id, fallback) =>
            translate(id, fallback)
          )
        );
        if (e instanceof ApiError && e.code === 'REQUEST_NOT_CONFIRMED')
          refresh();
      }
    } finally {
      setBusy(false);
    }
  };

  const requestList = (list: number[]) => {
    if (!list.length || blocklisted) return;
    const picked = [...list].sort((a, b) => a - b);
    // the cards show what is being requested (and the season-gate note keys on it)
    setSel(new Set(picked));
    if (
      asksOptions ||
      (t.externalIds?.tvdbId &&
        (!episodeQueue || episodeQueue.defaultEpisodeCount > 0))
    ) {
      setDestinationRequest({ id: t.id, is4k, seasons: picked });
      return;
    }
    return confirmSeasons(picked, opts);
  };
  const confirmSeasons = (picked: number[], options: RequestOptions) => {
    const numberedSeasons = seasons
      .map((s) => s.seasonNumber)
      .filter((num) => num > 0);
    // A hidden season picker means the shortcut requests all regular seasons,
    // but an explicit Specials-only action must retain its season-0 scope.
    const whole =
      !picked.includes(0) && (!partialOk || picked.length === seasons.length);
    return seriesFlow.confirm(
      t.name || translate('lumen.detail.thisSeries', 'this series'),
      () =>
        submitSeasons(
          whole ? 'all' : picked,
          {
            ...options,
            ...(is4k ? { is4k: true } : {}),
            requestQuotaApproval: approvalFor(picked.length) || undefined,
          },
          JSON.stringify([t.id, is4k, options.userId, picked])
        ),
      is4k,
      {
        selected: whole ? numberedSeasons : picked,
        total: whole ? numberedSeasons.length : seasons.length,
      }
    );
  };
  const request = () => requestList(selectedSeasons);

  const today = localToday();
  const seasonViews = seasons.map((s) => {
    const st = stat.get(s.seasonNumber) || 'none';
    const requested =
      st === 'asked' || activeRequestSeasons.has(s.seasonNumber);
    const shared = sharedSeasons.has(s.seasonNumber);
    const locked = st === 'have' || requested;
    const on = locked || sel.has(s.seasonNumber);
    const notAired = !s.airDate || s.airDate > today;
    const yr = s.airDate
      ? s.airDate > today
        ? translate('lumen.tv.premieres', 'Premieres {date}', {
            date: shortDate(s.airDate, true, locale),
          })
        : s.airDate.slice(0, 4)
      : translate('lumen.tv.tba', 'TBA');
    const name =
      s.name ||
      (s.seasonNumber === 0
        ? translate('lumen.tv.specials', 'Specials')
        : translate('lumen.tvEpisodeRequest.seasonNumber', 'Season {number}', {
            number: s.seasonNumber,
          }));
    const pick = () => {
      if (!locked) toggle(s.seasonNumber);
    };
    const keys = (e: ReactKeyboardEvent) => {
      if (!locked && (e.key === ' ' || e.key === 'Enter')) {
        e.preventDefault();
        toggle(s.seasonNumber);
      }
    };
    return {
      s,
      st,
      requested,
      shared,
      locked,
      on,
      notAired,
      yr,
      name,
      pick,
      keys,
    };
  });
  const years = [
    (t.firstAirDate || '').slice(0, 4),
    t.status === 'Ended' && t.lastEpisodeToAir
      ? t.lastEpisodeToAir.airDate.slice(0, 4)
      : '',
  ].filter(Boolean);
  const rating = t.contentRatings?.results.find(
    (r) => r.iso_3166_1 === ratingRegion
  )?.rating;
  // counts leave Specials out, like the season count in the header
  const haveNumbered = seasons.filter(
    ({ seasonNumber }) =>
      seasonNumber > 0 &&
      !sharedSeasons.has(seasonNumber) &&
      stat.get(seasonNumber) === 'have'
  ).length;
  const hasMissingSpecials =
    specials &&
    seasons.some(
      ({ seasonNumber, episodeCount }) => seasonNumber === 0 && episodeCount > 0
    ) &&
    (stat.get(0) !== 'have' || sharedSeasons.has(0));
  const statusLine = haveNumbered
    ? haveNumbered === numberedSeasonCount && !hasMissingSpecials
      ? translate('lumen.tv.status.everySeasonOn', 'Every season on {server}', {
          server: serverName,
        })
      : hasMissingSpecials && haveNumbered === numberedSeasonCount
        ? translate('lumen.tv.status.partlyOn', 'Partly on {server}', {
            server: serverName,
          })
        : translate(
            'lumen.tv.status.seasonsOn',
            '{have} of {total} seasons on {server}',
            {
              have: haveNumbered,
              total: numberedSeasonCount,
              server: serverName,
            }
          )
    : have || part
      ? translate('lumen.tv.status.partlyOn', 'Partly on {server}', {
          server: serverName,
        })
      : '';
  // the series' own state, as the poster glyph says it (downloading x%, requested, ...)
  const mine = statusOf(
    is4k && progressMedia
      ? {
          ...progressMedia,
          status: progressMedia.status4k ?? 1,
          status4k: undefined,
          downloadStatus: progressMedia.downloadStatus4k,
        }
      : progressMedia,
    false,
    serverName
  );
  const sharedAvailability =
    sharedSeasons.size > 0 ||
    (!watchable && isSharedVideoCopy(t.mediaInfo, !!is4k, mode));
  const visibleStatus =
    mine?.k === 'ok' && sharedAvailability
      ? watchable
        ? { ...mine, word: statusLine }
        : mode === 'distinguish'
          ? ({
              k: 'wait',
              word: translate(
                'lumen.tv.availableOthers',
                'Available to Other Users'
              ),
              ico: 'user',
            } as const)
          : null
      : mine;
  const playbackMedia = videoPlaybackMedia(t.mediaInfo, mode);
  const trailer = youtubeTrailerUrl(t.relatedVideos, pub?.youtubeUrl);
  const asks = (t.mediaInfo?.requests || []).filter(
    (r) => !!r.is4k === !!is4k && live(r.status)
  );
  const main = blocklisted ? (
    <button className="btn btn-tonal" disabled>
      {translate('lumen.tv.blocklisted', 'Blocklisted')}
    </button>
  ) : missing.length ? (
    canRequest ? (
      <>
        <button
          className="btn btn-primary"
          data-bar-hide={n > 0 && partialOk && missing.length > 1}
          disabled={!entireSeasons.length || busy}
          onClick={() => requestList(entireSeasons)}
        >
          <Icon name="plus" />
          {approvalFor(entireSeasons.length)
            ? translate('lumen.tv.requestApproval', 'Request Approval')
            : entireLabel}
          {is4k ? translate('lumen.tv.in4k', ' in 4K') : ''}
        </button>
        {partialOk && missing.length > 1 && (
          <button
            className={`btn ${!desktop && n ? 'btn-primary' : 'btn-tonal'} req-selected`}
            data-bar-hide={!n}
            title={
              n
                ? undefined
                : translate('lumen.tv.pickSeasonsFirst', 'Pick seasons first')
            }
            disabled={!n || busy}
            onClick={request}
          >
            {!n
              ? translate(
                  'lumen.tv.requestSelectedSeasons',
                  'Request selected seasons'
                )
              : requireApproval
                ? translate('lumen.tv.requestApproval', 'Request Approval')
                : desktop
                  ? // both buttons show on desktop: keep this one's label distinct
                    labelText(n, () => false)
                  : labelFor(selectedSeasons)}
            {n && is4k ? translate('lumen.tv.in4k', ' in 4K') : ''}
          </button>
        )}
      </>
    ) : null
  ) : canPlay ? (
    <a
      className="btn btn-primary"
      {...mediaLink(playbackMedia, !!is4k, 'tv', serverName)}
      onClickCapture={together.warn}
      onAuxClickCapture={together.warn}
    >
      <Icon name="play" />
      {translate('lumen.tv.watchOn', 'Watch on {server}', {
        server: serverName,
      })}
    </a>
  ) : sharedAvailability ? null : (
    <button className="btn btn-tonal" disabled>
      <Icon name={mine?.ico || 'clock'} />
      <StatLabel s={mine ?? { word: 'Requested' }} />
    </button>
  );
  const overview =
    t.overview ||
    translate('lumen.detail.overviewUnavailable', 'Overview unavailable');
  const line = [
    years.join('–'),
    rating && <span className="cert">{rating}</span>,
    detailSeasonCount === 1
      ? translate('lumen.tv.oneSeason', '{count} season', { count: 1 })
      : detailSeasonCount > 1
        ? translate('lumen.tv.seasonCount', '{count} seasons', {
            count: detailSeasonCount,
          })
        : '',
    t.episodeRunTime?.[0]
      ? translate('lumen.tv.episodesDuration', '{duration} episodes', {
          duration: fmtRun(t.episodeRunTime[0]),
        })
      : '',
    t.genres
      .filter(
        (g) => Number.isSafeInteger(g.id) && g.id > 0 && g.id <= 1_000_000_000
      )
      .slice(0, 3)
      .map((g, index) => (
        <Fragment key={g.id}>
          {index > 0 ? ', ' : null}
          <Link to={`/series?genre=${g.id}`}>{g.name}</Link>
        </Fragment>
      )),
  ];
  const queueLabel =
    episodeQueue &&
    canManageRequests(user?.permissions) &&
    (episodeQueue.defaultEpisodeCount > 0
      ? translate(
          episodeQueue.defaultEpisodeCount === 1
            ? 'lumen.tv.episodeQueue.one'
            : 'lumen.tv.episodeQueue.many',
          episodeQueue.defaultEpisodeCount === 1
            ? 'Episode Queue: 1 episode'
            : 'Episode Queue: {count} episodes',
          { count: episodeQueue.defaultEpisodeCount }
        )
      : translate('lumen.tv.episodeQueue.off', 'Episode Queue: off'));
  const pills = (
    <div className="dpills">
      {desktop && episodeQueue && queueLabel && (
        <Pill
          k={episodeQueue.defaultEpisodeCount > 0 ? 'ok' : 'neutral'}
          icon="clock"
        >
          {queueLabel}
        </Pill>
      )}
      {memberEpisodeQueue > 0 && (
        <Pill k="ok" icon="clock">
          {translate(
            memberEpisodeQueue === 1
              ? 'lumen.tv.nextEpisodes.one'
              : 'lumen.tv.nextEpisodes.many',
            memberEpisodeQueue === 1
              ? 'Gets the next episode as you watch'
              : 'Gets the next {count} episodes as you watch',
            { count: memberEpisodeQueue }
          )}
        </Pill>
      )}
      {watchable && (
        <Pill k="ok" icon="check">
          {statusLine}
        </Pill>
      )}
      {mode === 'distinguish' && sharedAvailability && (
        <Pill k="wait" icon="user">
          {translate('lumen.tv.availableOthers', 'Available to Other Users')}
        </Pill>
      )}
      {asked > 0 && (
        <Pill k="wait" icon="clock">
          {asked === 1
            ? translate('lumen.tv.status.seasonRequested', '1 season requested')
            : translate(
                'lumen.tv.status.seasonsRequested',
                '{count} seasons requested',
                { count: asked }
              )}
        </Pill>
      )}
      <VideoRatings
        mediaType="tv"
        id={t.id}
        voteAverage={t.voteAverage}
        voteCount={t.voteCount}
      />
      <LiveTvAirings
        key={`live-tv:${t.id}`}
        tmdbId={t.id}
        mediaType="tv"
        title={t.name}
        original={t.originalName}
      />
    </div>
  );
  const queueNote = !desktop && queueLabel && (
    <span className="dnote" data-testid="tv-episode-queue-note">
      <Icon name="clock" />
      {queueLabel}
    </span>
  );
  const extras = (
    <>
      <IndexerSearchLink category="tv" title={t.name} />
      <BlocklistButton
        mediaType="tv"
        id={t.id}
        requestedId={id}
        title={t.name}
        onChange={refresh}
      />
      <ReportIssueButton
        type="tv"
        title={t.name}
        media={t.mediaInfo}
        allow4k={offers4k}
        tvId={t.id}
      />
    </>
  );
  const follow = (
    <>
      <WatchlistButton key={t.id} mediaType="tv" detail={t} />
      <AvailabilitySubscriptionButton key={t.id} mediaType="tv" tmdbId={t.id} />
    </>
  );
  const actions = (
    <>
      {t.mediaInfo?.id && canManageRequests(user?.permissions) && (
        <button
          className="btn btn-tonal"
          type="button"
          onClick={() => setManageOpen(true)}
        >
          <Icon name="list" />
          {translate('lumen.manageVideo.open', 'Manage')}
        </button>
      )}
      {main}
      {trailer && <TrailerButton href={trailer} />}
      {canPlay && missing.length > 0 && (
        <a
          className="btn btn-quiet"
          {...mediaLink(playbackMedia, !!is4k, 'tv', serverName)}
          onClickCapture={together.warn}
          onAuxClickCapture={together.warn}
        >
          <Icon name="play" />
          {translate('lumen.tv.watchOn', 'Watch on {server}', {
            server: serverName,
          })}
        </a>
      )}
    </>
  );
  const hasMediaServer = [1, 2, 3].includes(pub?.mediaServerType ?? 0);
  const mediaServerItems = hasMediaServer && (
    <>
      {t.mediaInfo?.id &&
        user &&
        canRequestSeries(user.permissions) &&
        watchable && (
          <VideoPlaybackButton
            mediaId={t.mediaInfo.id}
            is4k={!!is4k}
            mediaType="tv"
            blockedGroupIndexes={[...sharedSeasons]}
            title={t.name || ''}
          />
        )}
      <MediaServerSavedItemButton
        key={`media-server-saved:${t.id}:${pub?.mediaServerType}:${is4k}`}
        tvId={t.id}
        title={t.name || 'series'}
        serverType={pub!.mediaServerType!}
        is4k={!!is4k}
      />
      <MediaServerCollectionsButton
        key={`media-server-collections:${t.id}:${pub?.mediaServerType}:${is4k}`}
        tvId={t.id}
        serverType={pub!.mediaServerType!}
        is4k={!!is4k}
      />
    </>
  );
  const factRows: [string, ReactNode][] = [
    [
      translate('lumen.tv.fact.streamingProviders', 'Streaming Providers'),
      streamingProviders,
    ],
    [
      translate('lumen.tv.fact.originalLanguage', 'Original Language'),
      originalLanguageLink(t.originalLanguage, '/series', locale),
    ],
    [
      translate('lumen.tv.fact.productionCountries', 'Production Countries'),
      productionCountryLinks(t.productionCountries, '/series', locale),
    ],
    [
      translate('lumen.movie.fact.productionStudios', 'Production Studios'),
      t.productionCompanies?.length
        ? t.productionCompanies.map(({ id, name }, index) => (
            <span key={`${id}:${index}`}>
              {index > 0 && ', '}
              {Number.isSafeInteger(id) && id > 0 && id <= 1_000_000_000 ? (
                <Link to={`/series?studio=${id}`}>{name}</Link>
              ) : (
                name
              )}
            </span>
          ))
        : null,
    ],
    [
      translate('lumen.tv.fact.firstAirDate', 'First Air Date'),
      shortDate(t.firstAirDate, true, locale),
    ],
    [
      translate('lumen.tv.fact.genres', 'Genres'),
      t.genres?.length
        ? t.genres.map(({ id, name }, index) => (
            <span key={`${id}:${name}`}>
              {index > 0 && ', '}
              {Number.isSafeInteger(id) && id > 0 && id <= 1_000_000_000 ? (
                <Link to={`/series?genre=${id}`}>{name}</Link>
              ) : (
                name
              )}
            </span>
          ))
        : null,
    ],
    [
      translate('lumen.tv.fact.network', 'Network'),
      t.networks?.length
        ? t.networks.map(({ id, name }, index) => (
            <span key={`${id ?? name}:${index}`}>
              {index > 0 && ', '}
              {id &&
              Number.isSafeInteger(id) &&
              id > 0 &&
              id <= 1_000_000_000 ? (
                <Link to={`/series?network=${id}`}>{name}</Link>
              ) : (
                name
              )}
            </span>
          ))
        : null,
    ],
    [translate('lumen.tv.fact.seriesType', 'Series Type'), t.type],
    [
      translate('lumen.tv.fact.status', 'Status'),
      t.status === 'Returning Series'
        ? translate('lumen.tv.fact.stillAiring', 'Still airing')
        : ((
            {
              Planned: translate(
                'lumen.browse.seriesStatusOption.1',
                'Planned'
              ),
              'In Production': translate(
                'lumen.browse.seriesStatusOption.2',
                'In Production'
              ),
              Ended: translate('lumen.browse.seriesStatusOption.3', 'Ended'),
              Canceled: translate(
                'lumen.browse.seriesStatusOption.4',
                'Canceled'
              ),
              Pilot: translate('lumen.browse.seriesStatusOption.5', 'Pilot'),
            } as Record<string, string>
          )[t.status ?? ''] ?? t.status),
    ],
    [
      translate('lumen.tv.fact.episodeLength', 'Episode length'),
      fmtRun(t.episodeRunTime?.[0]),
    ],
    [
      translate('lumen.tv.fact.episodes', 'Episodes'),
      t.numberOfEpisodes > 0 ? t.numberOfEpisodes : null,
    ],
    [
      translate('lumen.tv.fact.createdBy', 'Created by'),
      t.createdBy?.map(({ id, name }, index) => (
        <span key={`${id ?? name}:${index}`}>
          {index > 0 && ', '}
          {id !== undefined &&
          Number.isSafeInteger(id) &&
          id > 0 &&
          id <= 1_000_000_000 ? (
            <Link to={`/person/${id}`}>{name}</Link>
          ) : (
            name
          )}
        </span>
      )),
    ],
    [
      translate('lumen.tv.fact.lastAired', 'Last aired'),
      t.lastEpisodeToAir
        ? `S${t.lastEpisodeToAir.seasonNumber} E${t.lastEpisodeToAir.episodeNumber} · ${shortDate(t.lastEpisodeToAir.airDate, true, locale)}`
        : t.lastAirDate !== t.firstAirDate
          ? shortDate(t.lastAirDate, true, locale)
          : '',
    ],
    [
      translate('lumen.tv.fact.nextEpisode', 'Next episode'),
      t.nextEpisodeToAir
        ? `S${t.nextEpisodeToAir.seasonNumber} E${t.nextEpisodeToAir.episodeNumber} · ${shortDate(t.nextEpisodeToAir.airDate, true, locale)}`
        : '',
    ],
    ...videoMetadataRows(
      t.metadataSources,
      t.supplementalMetadata,
      [
        ...(t.createdBy ?? []).map(({ name }) => name),
        ...(t.credits?.crew ?? []).map(({ name }) => name),
      ],
      locale,
      translate
    ),
  ];
  // desktop hero buttons: Watch first, then Manage and the request; the rest in "⋯"
  const watchBtn = canPlay ? (
    <a
      className="btn btn-primary"
      {...mediaLink(playbackMedia, !!is4k, 'tv', serverName)}
      onClickCapture={together.warn}
      onAuxClickCapture={together.warn}
    >
      <Icon name="play" />
      {translate('lumen.tv.watchOn', 'Watch on {server}', {
        server: serverName,
      })}
    </a>
  ) : null;
  const heroActions = (
    <>
      {watchBtn}
      {t.mediaInfo?.id && canManageRequests(user?.permissions) && (
        <button
          className="btn btn-tonal"
          type="button"
          onClick={() => setManageOpen(true)}
        >
          <Icon name="list" />
          {translate('lumen.manageVideo.open', 'Manage')}
        </button>
      )}
      {(missing.length > 0 || !canPlay) && (
        <span className={watchBtn ? 'dhero-second' : 'dhero-first'}>
          {main}
        </span>
      )}
      <OverflowMenu>
        {trailer && <TrailerButton href={trailer} />}
        <Link className="btn btn-quiet btn-sm" to={`/franchise/tv/${id}`}>
          {translate('lumen.tv.franchise', 'Franchise')}
        </Link>
      </OverflowMenu>
    </>
  );
  // desktop details card: the few facts people look for; the rest behind "All details"
  const shortFactLabels = [
    translate('lumen.tv.fact.status', 'Status'),
    translate('lumen.tv.fact.nextEpisode', 'Next episode'),
    translate('lumen.tv.fact.network', 'Network'),
    translate('lumen.tv.fact.createdBy', 'Created by'),
    translate('lumen.tv.fact.originalLanguage', 'Original Language'),
  ];
  const shortFacts: [string, ReactNode][] = [
    ...shortFactLabels.flatMap((label) =>
      factRows.filter((row) => row[0] === label)
    ),
    [
      translate('lumen.tv.status.onServer', 'On {server}', {
        server: serverName,
      }),
      statusLine,
    ],
  ];
  const restFacts = factRows.filter((row) => !shortFactLabels.includes(row[0]));
  const requestOptions = (
    <>
      {missing.length > 0 && canRequest && (
        // keyed by quality: 4K lists the 4K servers with their own defaults
        <AdvancedOptions
          key={is4k ? '4k' : 'hd'}
          kind="tv"
          series={{ id: t.id, tvdbId: t.externalIds?.tvdbId ?? null }}
          is4k={is4k}
          onChange={onOpts}
        />
      )}
      {missing.length > 0 && canRequest && (
        <label className="set cfg-row">
          <span>
            <strong>
              {translate(
                'lumen.tv.alsoGetNewSeasons',
                'Also get new seasons when they air'
              )}
            </strong>
            {canManageRequests(user?.permissions) && (
              <small>
                {translate(
                  'lumen.tv.monitorFutureSeasonsHelp',
                  'Monitor future seasons in Sonarr after this request.'
                )}
              </small>
            )}
          </span>
          <input
            type="checkbox"
            checked={!futureSeasonsRestricted && monitorFutureSeasons}
            disabled={futureSeasonsRestricted || busy}
            onChange={(event) => setMonitorFutureSeasons(event.target.checked)}
            aria-label={translate(
              'lumen.tv.alsoGetNewSeasons',
              'Also get new seasons when they air'
            )}
          />
        </label>
      )}
    </>
  );
  const castBlock = (
    <CastGrid
      key={`credits-${t.id}`}
      cast={t.credits?.cast}
      crew={t.credits?.crew}
    />
  );
  const related = (
    <>
      {t.originalLanguage === 'ja' && t.genres?.some(({ id }) => id === 16) && (
        <AnimeContinuation
          key={id}
          source="tv"
          id={t.id}
          seasons={seasons.filter(({ seasonNumber }) => seasonNumber > 0)}
        />
      )}
      <Section
        title={translate('lumen.tv.relatedTitles', 'Related Titles')}
        link={[
          translate('lumen.tv.recommendations', 'Recommendations'),
          `/tv/${id}/recommendations`,
        ]}
      >
        {!!like?.results.length && (
          <Rail>
            {like.results.map((x) => (
              <TitleCard key={x.id} it={{ ...x, mediaType: 'tv' }} />
            ))}
          </Rail>
        )}
      </Section>
      {!!similar?.results.length && (
        <Section
          title={translate('lumen.tv.similar', 'Similar Series')}
          link={[
            translate('lumen.tv.similar', 'Similar Series'),
            `/tv/${id}/similar`,
          ]}
        >
          <Rail>
            {similar.results.map((item) => (
              <TitleCard key={item.id} it={{ ...item, mediaType: 'tv' }} />
            ))}
          </Rail>
        </Section>
      )}
    </>
  );
  // desktop: the hero carries the poster, title, overview and the main actions
  const heroTop = (
    <>
      <DetailHero
        className="dhero-big"
        backdrop={tmdbImg(t.backdropPath, 'w1280')}
        poster={tmdbImg(t.posterPath)}
      >
        <div className="dhero-content">
          <DetailPoster poster={tmdbImg(t.posterPath)} status={visibleStatus} />
          <div className="dhero-text">
            <div className="dstatus">{pills}</div>
            <DetailTitle title={t.name || ''} line={line} />
            <div className="dintro">
              <ClampText lines={2}>{overview}</ClampText>
            </div>
            <div className="dacts pc dhero-acts">{heroActions}</div>
          </div>
        </div>
      </DetailHero>
      <DiscoverDetailNavigation id={t.id} mediaType="tv" />
    </>
  );
  return (
    <article className={desktop ? 'detail detail-hero' : 'detail'}>
      {desktop ? (
        heroTop
      ) : (
        <DetailTop
          navigation={<DiscoverDetailNavigation id={t.id} mediaType="tv" />}
          overview={overview}
          status={visibleStatus}
          backdrop={tmdbImg(t.backdropPath, 'w1280')}
          poster={tmdbImg(t.posterPath)}
          title={t.name || ''}
          line={line}
        />
      )}
      <div className="dbody">
        <ServiceNote
          error={error}
          what="this series"
          title={translate(
            'lumen.detail.loadSeries',
            'Couldn’t load this series'
          )}
          retry={reload}
        />
        {!desktop && (
          <div className="dstatus">
            {pills}
            <MoreActions>
              {queueNote}
              {extras}
            </MoreActions>
            {follow}
          </div>
        )}
        {!desktop && <div className="dacts pc">{actions}</div>}
        {asks.length > 0 && (
          <ul className="note request-summary rinfo">
            {asks.map((r) => {
              const ss = (r.seasons || [])
                .filter((x) => live(x.status ?? r.status))
                .map((x) => x.seasonNumber);
              return (
                <li key={r.id}>
                  {r.status === 1 ? (
                    translate(
                      'lumen.tv.waitingForApproval',
                      'Waiting for approval'
                    )
                  ) : mine?.k === 'dl' ? (
                    <StatLabel s={mine} />
                  ) : (
                    translate('lumen.tv.approved', 'Approved')
                  )}
                  {' · '}
                  {translate('lumen.tv.requestedBy', 'requested by {name}', {
                    name:
                      r.requestedBy?.displayName ||
                      translate(
                        'lumen.manageVideo.unknownUser',
                        'Unknown user'
                      ),
                  })}
                  {r.createdAt
                    ? ' · ' +
                      translate('lumen.tv.requestedOn', 'on {date}', {
                        date: shortDate(r.createdAt, true, locale),
                      })
                    : ''}
                  {ss.length
                    ? ' · ' +
                      (ss.length === seasons.length
                        ? translate('lumen.tv.entireSeries', 'Entire series')
                        : seasonList(ss, translate))
                    : ''}
                </li>
              );
            })}
          </ul>
        )}
        {offers4k && (
          <div
            className="seg"
            role="group"
            aria-label={translate(
              'lumen.browse.availabilityQuality',
              'Quality'
            )}
            style={{ justifySelf: 'start' }}
          >
            {(
              [
                [false, '1080p'],
                [true, '4K'],
              ] as [boolean, string][]
            ).map(([v, label]) => (
              <button
                key={label}
                type="button"
                aria-pressed={fourK === v}
                onClick={() => setFourK(v)}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        <div className="dcols">
          <div style={{ display: 'grid', gap: 22 }}>
            {desktop && castBlock}
            <div id="seasons">
              <div className={desktop ? 'dsec-head' : 'sec-head'}>
                <h2>{translate('lumen.tv.seasons', 'Seasons')}</h2>
                {canPickEpisodes && (
                  <button
                    className="linklike"
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setEpisodeError(undefined);
                      setEpisodeOverride(undefined);
                      if (
                        t.externalIds?.tvdbId &&
                        episodeQueue?.defaultEpisodeCount
                      ) {
                        requestList(episodeSeasons.map((s) => s.seasonNumber));
                      } else setEpisodesOpen(true);
                    }}
                  >
                    {translate(
                      'lumen.tvEpisodeRequest.open',
                      'Request Episodes'
                    )}
                  </button>
                )}
              </div>
              {watchRule && (
                <p className="note">
                  {translate(
                    'lumen.tv.laterSeasonNote',
                    'Later seasons may require finishing the previous regular season on your linked media server.'
                  )}
                </p>
              )}
              {gateFailure && (
                <div className="note" role="alert">
                  <p>{gateFailure.message}</p>
                  {gateFailure.needsAccount && (
                    <Link
                      className="btn btn-tonal btn-sm"
                      to="/me/account/linked-accounts"
                    >
                      {translate(
                        'lumen.account.linked.linkAccount',
                        'Link Account'
                      )}
                    </Link>
                  )}
                </div>
              )}
              {missing.length > 1 && (
                <p className="note" style={{ margin: '-4px 0 12px' }}>
                  {!partialOk
                    ? translate(
                        'lumen.tv.wholeShowOnly',
                        'This server requests whole shows only.'
                      )
                    : translate(
                        'lumen.tv.pickOrEntire',
                        'Pick seasons, or request the entire series.'
                      )}
                </p>
              )}
              {episodesOpen && canPickEpisodes && (
                <TvEpisodeRequestSheet
                  key={String(is4k)}
                  tvId={t.id}
                  title={t.name ?? ''}
                  posterPath={t.posterPath}
                  year={t.firstAirDate?.slice(0, 4)}
                  seasons={episodeSeasons}
                  initialSeason={
                    seasonAnchor === undefined
                      ? undefined
                      : Number(seasonAnchor)
                  }
                  initialEpisode={
                    /^[1-9]\d{0,8}$/.test(params.get('episode') ?? '')
                      ? Number(params.get('episode'))
                      : undefined
                  }
                  pending={pendingEpisodes}
                  is4k={is4k}
                  approval={episodeApproval}
                  busy={busy}
                  error={episodeError}
                  streamingOverride={episodeOverride}
                  close={() => {
                    if (!busy) setEpisodesOpen(false);
                  }}
                  submit={submitEpisodes}
                />
              )}
              {
                <div
                  className="slist"
                  role="group"
                  aria-label={translate('lumen.tv.seasons', 'Seasons')}
                >
                  {seasonViews.map((v) => {
                    const {
                      s,
                      st,
                      requested,
                      shared,
                      locked,
                      on,
                      notAired,
                      yr,
                    } = v;
                    const open = openSeasons.has(s.seasonNumber);
                    const episodesId = `season-${s.seasonNumber}-episodes`;
                    // a Request button on each season that can still be asked for
                    const askable =
                      partialOk &&
                      canRequest &&
                      !blocklisted &&
                      !locked &&
                      missing.includes(s.seasonNumber);
                    return (
                      <div
                        key={s.seasonNumber}
                        className={`sitem ${open ? 'open' : ''}`}
                      >
                        <div className="shead">
                          <div
                            id={`season-${s.seasonNumber}`}
                            className={`srow ${locked ? 'locked' : ''}`}
                            role="checkbox"
                            aria-checked={on}
                            aria-disabled={locked || !partialOk}
                            tabIndex={locked ? -1 : 0}
                            onClick={v.pick}
                            onKeyDown={v.keys}
                          >
                            <span className="cbx">
                              <Icon name="check" />
                            </span>
                            <span>
                              <b>{v.name}</b>
                              <small>
                                {s.episodeCount}{' '}
                                {s.episodeCount === 1
                                  ? translate('lumen.tv.episode', 'episode')
                                  : translate(
                                      'lumen.tv.episodes',
                                      'episodes'
                                    )}{' '}
                                · {yr}
                              </small>
                            </span>
                            {shared && mode === 'distinguish' && (
                              <Pill k="wait" icon="user">
                                {translate(
                                  'lumen.tv.availableOthers',
                                  'Available to Other Users'
                                )}
                              </Pill>
                            )}
                            {!shared && st === 'have' && (
                              <Pill k="ok" icon="check">
                                {translate(
                                  'lumen.tv.status.onServer',
                                  'On {server}',
                                  { server: serverName }
                                )}
                              </Pill>
                            )}
                            {!shared && st === 'part' && !requested && (
                              <Pill k="ok" icon="check">
                                {translate(
                                  'lumen.tv.status.partlyOnServer',
                                  'Partly on {server}',
                                  { server: serverName }
                                )}
                              </Pill>
                            )}
                            {!shared && st === 'part' && requested && (
                              <Pill k="wait" icon="clock">
                                {translate(
                                  'lumen.tv.status.partlyRequestedOnServer',
                                  'Partly on {server} · Requested',
                                  { server: serverName }
                                )}
                              </Pill>
                            )}
                            {requested &&
                              (shared || (st !== 'have' && st !== 'part')) && (
                                <Pill k="wait" icon="clock">
                                  {translate(
                                    'lumen.status.requested',
                                    'Requested'
                                  )}
                                </Pill>
                              )}
                            {notAired && !requested && st === 'none' && (
                              <Pill k="neutral" icon="clock">
                                {translate(
                                  'lumen.tv.notAiredYet',
                                  'Not aired yet'
                                )}
                              </Pill>
                            )}
                          </div>
                          <div className="sacts">
                            {askable && (
                              <button
                                type="button"
                                className="btn btn-tonal btn-sm"
                                disabled={busy}
                                aria-label={translate(
                                  'lumen.tv.requestSeasonNamed',
                                  'Request {season}',
                                  { season: v.name }
                                )}
                                onClick={() => requestList([s.seasonNumber])}
                              >
                                <Icon name="plus" />
                                <span className="sreq-lbl">
                                  {translate(
                                    'lumen.movie.action.request',
                                    'Request'
                                  )}
                                </span>
                              </button>
                            )}
                            {s.episodeCount > 0 && (
                              <button
                                type="button"
                                className="icon-btn sexpand"
                                aria-expanded={open}
                                aria-controls={open ? episodesId : undefined}
                                aria-label={translate(
                                  open
                                    ? 'lumen.tv.hideEpisodesOf'
                                    : 'lumen.tv.showEpisodesOf',
                                  open
                                    ? 'Hide episodes of {season}'
                                    : 'Show episodes of {season}',
                                  { season: v.name }
                                )}
                                onClick={() =>
                                  setOpenSeasons((prev) => {
                                    const next = new Set(prev);
                                    if (next.has(s.seasonNumber))
                                      next.delete(s.seasonNumber);
                                    else next.add(s.seasonNumber);
                                    return next;
                                  })
                                }
                              >
                                <Icon name="chev" />
                              </button>
                            )}
                          </div>
                        </div>
                        {open && (
                          <SeasonEpisodes
                            tvId={t.id}
                            season={s.seasonNumber}
                            id={episodesId}
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              }
            </div>
            {pub?.trackEpisodeAvailability === true && seasons.length > 0 && (
              <EpisodeAvailabilityPanel
                key={t.id}
                tvId={t.id}
                seasons={seasons}
                coverage={coverage}
              />
            )}
            {/* phones and tablets: request options (they apply to both request buttons) under the list */}
            {!desktop && missing.length > 0 && canRequest && (
              <section
                className="dside-card dside-request"
                data-testid="tv-request-options"
              >
                {requestOptions}
              </section>
            )}
            {!desktop && castBlock}
            {desktop && related}
          </div>
          <aside>
            {
              <>
                <section
                  id="details"
                  className="dside-card"
                  data-testid="tv-details-card"
                >
                  <h2>{translate('lumen.detail.details', 'Details')}</h2>
                  <DesktopFacts
                    rows={shortFacts}
                    rest={restFacts}
                    more={
                      !desktop && (
                        <SubjectTagsDisclosure
                          bare
                          key={`tags-${t.id}`}
                          media="tv"
                          tags={t.keywords}
                        />
                      )
                    }
                  />
                </section>
                <div
                  className="dopts"
                  id={hasMediaServer ? 'mediaServer' : undefined}
                  data-testid={hasMediaServer ? 'tv-media-server' : undefined}
                >
                  {mediaServerItems}
                  {desktop && extras}
                  {!desktop && trailer && <TrailerButton href={trailer} />}
                  <TvCollectionLinks key={t.id} id={t.id} />
                  {!desktop && (
                    <Link to={`/franchise/tv/${id}`}>
                      <Icon name="layers" />
                      {translate('lumen.tv.franchise', 'Franchise')}
                    </Link>
                  )}
                  {!desktop && <AssociationLink mediaType="tv" id={id} icon />}
                  {desktop && follow}
                </div>
                {/* request options (incl. "Also get new seasons") apply to both request buttons */}
                {desktop && missing.length > 0 && canRequest && (
                  <section className="dside-card dside-request">
                    {requestOptions}
                  </section>
                )}
                <Together
                  copy={({ id, defaultMessage }) =>
                    translate(id, defaultMessage)
                  }
                  key={together.identity}
                  lumen
                  plan={together}
                />
              </>
            }
          </aside>
        </div>
        {!desktop && related}
      </div>
      <ActionBar
        title={t.name || ''}
        meta={
          statusLine ||
          (detailSeasonCount === 1
            ? translate('lumen.tv.oneSeason', '{count} season', { count: 1 })
            : detailSeasonCount > 1
              ? translate('lumen.tv.seasonCount', '{count} seasons', {
                  count: detailSeasonCount,
                })
              : '')
        }
      >
        {t.mediaInfo?.id && canManageRequests(user?.permissions) && (
          <button
            className="btn btn-tonal ab-manage"
            type="button"
            aria-label={translate('lumen.manageVideo.open', 'Manage')}
            onClick={() => setManageOpen(true)}
          >
            <Icon name="list" />
            <span className="ab-lbl">
              {translate('lumen.manageVideo.open', 'Manage')}
            </span>
          </button>
        )}
        {/* phones only get this bar: keep a way to watch the seasons already there */}
        {canPlay && missing.length > 0 && (
          <a
            className="icon-btn"
            aria-label={translate('lumen.tv.watchOn', 'Watch on {server}', {
              server: serverName,
            })}
            title={translate('lumen.tv.watchOn', 'Watch on {server}', {
              server: serverName,
            })}
            {...mediaLink(playbackMedia, !!is4k, 'tv', serverName)}
            onClickCapture={together.warn}
            onAuxClickCapture={together.warn}
          >
            <Icon name="play" />
          </a>
        )}
        {main}
      </ActionBar>
      {manageOpen && t.mediaInfo?.id && (
        <ManageVideoSheet
          kind="tv"
          title={t.name || ''}
          year={t.firstAirDate?.slice(0, 4)}
          media={
            t.mediaInfo as NonNullable<typeof t.mediaInfo> & { id: number }
          }
          onClose={() => setManageOpen(false)}
          onUpdated={refresh}
          mediaServerType={pub?.mediaServerType}
          tmdbId={t.id}
          details={t}
        />
      )}
      {destinationRequest?.id === t.id && destinationRequest.is4k === is4k && (
        <DetailRequestOptions
          kind="tv"
          title={t.name || translate('lumen.detail.thisSeries', 'this series')}
          series={{ id: t.id, tvdbId: t.externalIds?.tvdbId ?? null }}
          is4k={is4k}
          fixedOptions={asksOptions ? undefined : opts}
          queue={{
            id: t.id,
            tvdbId: t.externalIds?.tvdbId,
            seasons: destinationRequest.seasons.filter(
              (n) => n > 0 && episodeSeasons.some((s) => s.seasonNumber === n)
            ),
            pending: pendingEpisodes,
          }}
          onClose={() => setDestinationRequest(undefined)}
          onSubmit={(options) => {
            setDestinationRequest(undefined);
            const start = options.seasonRequests?.[0];
            if (start) {
              void submitSeasons([start.seasonNumber], {
                ...options,
                requestQuotaApproval: approvalFor(1) || undefined,
              });
            } else {
              void confirmSeasons(destinationRequest.seasons, options);
            }
          }}
        />
      )}
      {streamingOverride?.seriesId === t.id && (
        <ConfirmSheet
          title={translate(
            'lumen.tv.streamingPolicy',
            'Streaming Request Policy'
          )}
          body={streamingOverride.message}
          confirm={translate('lumen.tv.requestAnyway', 'Request Anyway')}
          cancel={translate('lumen.tv.cancel', 'Cancel')}
          onClose={() => setStreamingOverride(undefined)}
          onConfirm={() =>
            submitSeasons(streamingOverride.seasons, {
              ...streamingOverride.options,
              bypassStreamingRequestPolicy: true,
            })
          }
        />
      )}
      {seriesFlow.sheet}
    </article>
  );
}
