import Spinner from '@app/assets/spinner.svg';
import AssociationBadge from '@app/components/Association/AssociationBadge';
import AvailabilitySubscriptionButton from '@app/components/AvailabilitySubscriptionButton';
import Badge from '@app/components/Common/Badge';
import Button from '@app/components/Common/Button';
import IndexerSearchLink from '@app/components/Common/IndexerSearchLink';
import { PageStatus } from '@app/components/Common/LoadingSpinner';
import MediaServerPlayButton from '@app/components/Common/MediaServerPlayButton';
import PageErrorMessage from '@app/components/Common/PageErrorMessage';
import PageTitle from '@app/components/Common/PageTitle';
import Tooltip from '@app/components/Common/Tooltip';
import { ContinuationButton } from '@app/components/Continuation';
import DiscoverDetailNavigation from '@app/components/Discover/DiscoverDetailNavigation';
import { canReportSeriesIssue } from '@app/components/IssueDetails/issueMediaFormat';
import LiveTvButton from '@app/components/LiveTv/LiveTvButton';
import AccessOptions from '@app/components/MediaDetails/AccessOptions';
import MediaServerCollectionButton from '@app/components/MediaDetails/MediaServerCollectionButton';
import MediaServerWatchlistButton from '@app/components/MediaDetails/MediaServerWatchlistButton';
import RequestButton from '@app/components/RequestButton';
import SeriesDetailsLayout from '@app/components/TvDetails/SeriesDetailsLayout';
import useSettings from '@app/hooks/useSettings';
import useTitleBlocklist from '@app/hooks/useTitleBlocklist';
import useToasts from '@app/hooks/useToasts';
import useUpstreamTheme from '@app/hooks/useUpstreamTheme';
import { Permission, UserType, useUser } from '@app/hooks/useUser';
import globalMessages from '@app/i18n/globalMessages';
import ErrorPage from '@app/pages/_error';
import { sortCrewPriority } from '@app/utils/creditHelpers';
import defineMessages from '@app/utils/defineMessages';
import { isDiscoverNavigationContextId } from '@app/utils/discoverNavigation';
import { mediaRefreshInterval } from '@app/utils/refreshIntervalHelper';
import { getSafeHref } from '@app/utils/safeUrl';
import { isActiveSeasonRequest } from '@app/utils/tvRequestSelection';
import {
  CogIcon,
  ExclamationTriangleIcon,
  EyeSlashIcon,
  FilmIcon,
  MinusCircleIcon,
  StarIcon,
} from '@heroicons/react/24/outline';
import type { RatingResponse } from '@server/api/ratings';
import {
  MediaRequestStatus,
  MediaStatus,
  MediaType,
} from '@server/constants/media';
import type { EpisodeQueueAccessResponse } from '@server/interfaces/api/userSettingsInterfaces';
import type { TvDetails as TvDetailsType } from '@server/models/Tv';
import axios, { type AxiosError } from 'axios';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/router';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useIntl } from 'react-intl';
import useSWR from 'swr';
import EpisodeAlert from './EpisodeAlert';

const BlocklistModal = dynamic(() => import('@app/components/BlocklistModal'), {
  ssr: false,
});
const IssueModal = dynamic(() => import('@app/components/IssueModal'), {
  ssr: false,
});
const ManageSlideOver = dynamic(
  () => import('@app/components/ManageSlideOver'),
  { ssr: false }
);

const messages = defineMessages('components.TvDetails', {
  pageHeading: 'Series Details',
  loading: 'Loading Series Details',
  loadError: 'Series Details Could Not Be Loaded',
  loadErrorHint: 'Series details could not be fetched, please try again.',
  retryMetadataTooltip:
    'Fetch the series metadata again and check for updated information.',
  watchtrailer: 'Watch Trailer',
  trailer: 'Trailer',
  reportissue: 'Report an Issue',
  manageseries: 'Manage Series',
  watchlistSuccess: '<strong>{title}</strong> added to watchlist successfully!',
  watchlistDeleted:
    '<strong>{title}</strong> removed from watchlist successfully!',
  watchlistError: 'Something went wrong. Please try again.',
  removefromwatchlist: 'Remove From Watchlist',
  addtowatchlist: 'Add To Watchlist',
  franchise: 'Franchise',
  selectToPlay: 'No playable episodes are currently available.',
  episodeQueueOff: 'Episode Queue · off · managed by admin',
  episodeQueueDefault: 'Episode Queue · {count} episode set by admin',
  episodeQueueDefaultPlural: 'Episode Queue · {count} episodes set by admin',
});

interface TvDetailsProps {
  tv?: TvDetailsType;
  seasonBrowser?: ReactNode;
  showRelated?: boolean;
  expandInformation?: boolean;
  collapseInformation?: boolean;
  showOverview?: boolean;
  showInformationControls?: boolean;
  showPageTitle?: boolean;
  embedded?: boolean;
  additionalLoading?: boolean;
}

const TvDetails = ({
  tv,
  seasonBrowser,
  showRelated,
  expandInformation,
  collapseInformation,
  showOverview,
  showInformationControls,
  showPageTitle = true,
  embedded = false,
  additionalLoading = false,
}: TvDetailsProps) => {
  const upstream = useUpstreamTheme() && !embedded;
  const settings = useSettings();
  const { user, hasPermission } = useUser();
  const router = useRouter();
  const intl = useIntl();
  const [showManager, setShowManager] = useState(false);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [showIssueModal, setShowIssueModal] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const [toggleWatchlist, setToggleWatchlist] = useState(!tv?.onUserWatchlist);
  const [isBlocklistUpdating, setIsBlocklistUpdating] = useState(false);
  const [showBlocklistModal, setShowBlocklistModal] = useState(false);
  const { addToast } = useToasts();
  const tvId =
    typeof router.query.tvId === 'string'
      ? router.query.tvId
      : tv?.id
        ? tv.id.toString()
        : '';
  const sawDownload = useRef(false);

  const {
    data,
    error,
    mutate: revalidate,
    isValidating: seriesLoading,
  } = useSWR<TvDetailsType, AxiosError>(tvId ? `/api/v1/tv/${tvId}` : null, {
    fallbackData: tv,
    refreshInterval: (latest) =>
      mediaRefreshInterval(latest?.mediaInfo, sawDownload, 15000),
  });
  useEffect(() => {
    setToggleWatchlist(!data?.onUserWatchlist);
  }, [data?.onUserWatchlist]);
  const { data: ratingData, isValidating: ratingsLoading } =
    useSWR<RatingResponse>(tvId ? `/api/v1/tv/${tvId}/ratingscombined` : null);
  const { data: episodeQueueAccess } = useSWR<EpisodeQueueAccessResponse>(
    user?.id ? `/api/v1/user/${user.id}/settings/episode-queue` : null
  );
  const sortedCrew = useMemo(
    () => sortCrewPriority(data?.credits.crew ?? []),
    [data]
  );

  useEffect(() => {
    if (router.query.manage === '1') {
      setShowManager(true);
      void router.replace(
        {
          pathname: router.pathname,
          query: {
            tvId: router.query.tvId,
            ...(isDiscoverNavigationContextId(router.query.discoverContext)
              ? { discoverContext: router.query.discoverContext }
              : {}),
            ...(router.query.issues === '1' ? { issues: '1' } : {}),
          },
        },
        undefined,
        { shallow: true }
      );
    }
  }, [router, router.query.manage]);

  const closeBlocklistModal = useCallback(
    () => setShowBlocklistModal(false),
    []
  );
  const {
    isBlocklisted,
    checking: checkingBlocklist,
    error: blocklistError,
    setBlocklisted,
  } = useTitleBlocklist(
    data?.id,
    MediaType.TV,
    data?.mediaInfo?.status === MediaStatus.BLOCKLISTED
  );

  const pageHeading = showPageTitle && (
    <div className={upstream ? 'upstream-detail-status-row' : 'page-title-row'}>
      {!upstream && (
        <h1 className="page-title">
          {intl.formatMessage(messages.pageHeading)}
        </h1>
      )}
      <PageStatus
        active={
          seriesLoading ||
          ratingsLoading ||
          detailsLoading ||
          checkingBlocklist ||
          additionalLoading
        }
        label={intl.formatMessage(messages.loading)}
      />
    </div>
  );
  const metadataRetry = {
    onClick: () => revalidate(),
    tooltip: intl.formatMessage(messages.retryMetadataTooltip),
    busy: seriesLoading,
  };
  const loadErrorMessage = (
    <PageErrorMessage
      title={intl.formatMessage(messages.loadError)}
      description={intl.formatMessage(messages.loadErrorHint)}
      retry={metadataRetry}
    />
  );

  const failureStatus = error?.response?.status;
  if (failureStatus && [401, 403, 404].includes(failureStatus)) {
    return <ErrorPage statusCode={failureStatus} />;
  }

  if (!data && !error) {
    return (
      <>
        <PageTitle title={intl.formatMessage(messages.pageHeading)} />
        {pageHeading}
      </>
    );
  }
  if (!data) {
    return (
      <>
        <PageTitle title={intl.formatMessage(messages.pageHeading)} />
        {pageHeading}
        {loadErrorMessage}
      </>
    );
  }

  const trailerVideo = data.relatedVideos
    ?.filter((video) => video.type === 'Trailer')
    .sort((a, b) => a.size - b.size)
    .pop();
  const trailerUrl =
    trailerVideo?.site === 'YouTube' &&
    settings.currentSettings.youtubeUrl !== ''
      ? `${settings.currentSettings.youtubeUrl}${trailerVideo.key}`
      : trailerVideo?.url;
  const safeTrailerUrl = trailerUrl ? getSafeHref(trailerUrl) : undefined;

  const allRequestedSeasons = (is4k: boolean): number[] => {
    const requestedSeasons = (data.mediaInfo?.requests ?? [])
      .filter(
        (request) =>
          request.is4k === is4k &&
          request.status !== MediaRequestStatus.DECLINED &&
          request.status !== MediaRequestStatus.FAILED &&
          request.status !== MediaRequestStatus.COMPLETED
      )
      .flatMap((request) =>
        request.seasons
          .filter(isActiveSeasonRequest)
          .map((season) => season.seasonNumber)
      );
    const availableSeasons = (data.mediaInfo?.seasons ?? [])
      .filter(
        (season) =>
          [
            MediaStatus.AVAILABLE,
            MediaStatus.PARTIALLY_AVAILABLE,
            MediaStatus.PROCESSING,
          ].includes(season[is4k ? 'status4k' : 'status']) &&
          !requestedSeasons.includes(season.seasonNumber)
      )
      .map((season) => season.seasonNumber);

    return [...new Set([...requestedSeasons, ...availableSeasons])];
  };
  const visibleSeasons = data.seasons.filter(
    (season) =>
      season.episodeCount > 0 &&
      (settings.currentSettings.enableSpecialEpisodes ||
        season.seasonNumber !== 0)
  );
  const expectedSeasonNumbers = visibleSeasons.map(
    (season) => season.seasonNumber
  );
  const isComplete = expectedSeasonNumbers.every((seasonNumber) =>
    allRequestedSeasons(false).includes(seasonNumber)
  );
  const is4kComplete = expectedSeasonNumbers.every((seasonNumber) =>
    allRequestedSeasons(true).includes(seasonNumber)
  );

  const onClickWatchlistBtn = async () => {
    setIsUpdating(true);
    try {
      await axios.post('/api/v1/watchlist', {
        tmdbId: data.id,
        mediaType: MediaType.TV,
        title: data.name,
      });
      addToast(
        <span>
          {intl.formatMessage(messages.watchlistSuccess, {
            title: data.name,
            strong: (msg: ReactNode) => <strong>{msg}</strong>,
          })}
        </span>,
        { appearance: 'success', autoDismiss: true }
      );
      setToggleWatchlist(false);
    } catch {
      addToast(intl.formatMessage(messages.watchlistError), {
        appearance: 'error',
        autoDismiss: true,
      });
    } finally {
      setIsUpdating(false);
    }
  };

  const onClickDeleteWatchlistBtn = async () => {
    setIsUpdating(true);
    try {
      await axios.delete(
        `/api/v1/watchlist/${data.id}?mediaType=${MediaType.TV}`
      );
      addToast(
        <span>
          {intl.formatMessage(messages.watchlistDeleted, {
            title: data.name,
            strong: (msg: ReactNode) => <strong>{msg}</strong>,
          })}
        </span>,
        { appearance: 'info', autoDismiss: true }
      );
      setToggleWatchlist(true);
    } catch {
      addToast(intl.formatMessage(messages.watchlistError), {
        appearance: 'error',
        autoDismiss: true,
      });
    } finally {
      setIsUpdating(false);
    }
  };

  const onClickHideItemBtn = async () => {
    setIsBlocklistUpdating(true);
    try {
      await axios.post('/api/v1/blocklist', {
        tmdbId: data.id,
        mediaType: 'tv',
        title: data.name,
        user: user?.id,
      });
      await setBlocklisted(true);
      addToast(
        <span>
          {intl.formatMessage(globalMessages.blocklistSuccess, {
            title: data.name,
            strong: (msg: ReactNode) => <strong>{msg}</strong>,
          })}
        </span>,
        { appearance: 'success', autoDismiss: true }
      );
      await revalidate();
    } catch (e) {
      if (axios.isAxiosError(e) && e.response?.status === 412) {
        await setBlocklisted(true);
        addToast(
          <span>
            {intl.formatMessage(globalMessages.blocklistDuplicateError, {
              title: data.name,
              strong: (msg: ReactNode) => <strong>{msg}</strong>,
            })}
          </span>,
          { appearance: 'info', autoDismiss: true }
        );
      } else {
        addToast(intl.formatMessage(globalMessages.blocklistError), {
          appearance: 'error',
          autoDismiss: true,
        });
      }
    } finally {
      setIsBlocklistUpdating(false);
      closeBlocklistModal();
    }
  };

  const canUseBlocklist = hasPermission(Permission.MANAGE_BLOCKLIST);
  const isBlocklistAvailable =
    !isBlocklisted && !checkingBlocklist && !blocklistError;
  const canUseReportIssue = hasPermission(
    [Permission.CREATE_ISSUES, Permission.MANAGE_ISSUES],
    { type: 'or' }
  );
  const canReport4kIssue =
    settings.currentSettings.series4kEnabled &&
    hasPermission([Permission.REQUEST_4K, Permission.REQUEST_4K_TV], {
      type: 'or',
    });
  const isReportIssueAvailable = canReportSeriesIssue(
    data.mediaInfo,
    canReport4kIssue
  );
  const canUseManage = hasPermission(Permission.MANAGE_REQUESTS);
  const isManageAvailable = !!data.mediaInfo;
  const canPlayMedia = hasPermission(
    [Permission.REQUEST, Permission.REQUEST_TV],
    { type: 'or' }
  );
  const playbackActions = canPlayMedia
    ? (itemIds: string[], is4k: boolean) => (
        <MediaServerPlayButton
          mediaUrl={data.mediaInfo?.mediaUrl}
          mediaUrl4k={data.mediaInfo?.mediaUrl4k}
          iOSPlexUrl={data.mediaInfo?.iOSPlexUrl}
          iOSPlexUrl4k={data.mediaInfo?.iOSPlexUrl4k}
          mediaId={data.mediaInfo?.id}
          itemIds={itemIds}
          defaultIs4k={is4k}
          include4k={
            settings.currentSettings.series4kEnabled &&
            hasPermission([Permission.REQUEST_4K, Permission.REQUEST_4K_TV], {
              type: 'or',
            })
          }
          disabled={itemIds.length === 0}
          disabledReason={intl.formatMessage(messages.selectToPlay)}
        />
      )
    : undefined;

  const indexerCompanionActions = (
    <>
      {canUseBlocklist && (
        <Tooltip
          content={intl.formatMessage(
            isBlocklistAvailable
              ? globalMessages.addToBlocklist
              : globalMessages.alreadyBlocklisted
          )}
        >
          <Button
            buttonType="blocklist"
            buttonSize="sm"
            onClick={() => setShowBlocklistModal(true)}
            disabled={!isBlocklistAvailable}
            disabledReason={intl.formatMessage(
              globalMessages.alreadyBlocklisted
            )}
            aria-label={intl.formatMessage(globalMessages.addToBlocklist)}
          >
            <EyeSlashIcon />
          </Button>
        </Tooltip>
      )}
      {canUseManage && (
        <Tooltip
          content={intl.formatMessage(
            isManageAvailable
              ? messages.manageseries
              : globalMessages.manageUnavailable
          )}
        >
          <Button
            buttonType="manage"
            buttonSize="sm"
            onClick={() => setShowManager(true)}
            disabled={!isManageAvailable}
            disabledReason={intl.formatMessage(
              globalMessages.manageUnavailable
            )}
            aria-label={intl.formatMessage(messages.manageseries)}
          >
            <CogIcon />
            <span>{intl.formatMessage(globalMessages.manage)}</span>
          </Button>
        </Tooltip>
      )}
    </>
  );

  const reportIssueAction = (
    <>
      {canUseReportIssue && (
        <Tooltip
          content={intl.formatMessage(
            isReportIssueAvailable
              ? messages.reportissue
              : globalMessages.reportIssueUnavailable
          )}
        >
          <Button
            buttonType="reportIssue"
            buttonSize="sm"
            onClick={() => setShowIssueModal(true)}
            disabled={!isReportIssueAvailable}
            disabledReason={intl.formatMessage(
              globalMessages.reportIssueUnavailable
            )}
            aria-label={intl.formatMessage(messages.reportissue)}
          >
            <ExclamationTriangleIcon />
            <span>{intl.formatMessage(globalMessages.reportIssue)}</span>
          </Button>
        </Tooltip>
      )}
    </>
  );

  const primaryActions = (
    <>
      <DiscoverDetailNavigation id={Number(tvId)} mediaType="tv" />
      {safeTrailerUrl && (
        <Button
          as="a"
          href={safeTrailerUrl}
          target="_blank"
          rel="noopener noreferrer"
          buttonType="trailer"
          buttonSize="sm"
          title={intl.formatMessage(messages.watchtrailer)}
          aria-label={intl.formatMessage(messages.watchtrailer)}
        >
          <FilmIcon />
          <span>{intl.formatMessage(messages.trailer)}</span>
        </Button>
      )}
      <AssociationBadge mediaType="tv" id={data.id} variant="button" />
    </>
  );

  const requestAction = (
    <RequestButton
      singleRequestEntry
      buttonSize="sm"
      buttonType="detailRequest"
      mediaType="tv"
      onUpdate={() => revalidate()}
      tmdbId={data.id}
      media={data.mediaInfo}
      isShowComplete={isComplete}
      is4kShowComplete={is4kComplete}
    />
  );

  const indexerSearchAction = (
    <IndexerSearchLink category="tv" title={data.name} />
  );

  const isAnime =
    data.originalLanguage === 'ja' &&
    data.genres.some((genre) => genre.id === 16);

  const secondaryActions = (
    <>
      {user && episodeQueueAccess && (
        <Badge
          badgeType={
            episodeQueueAccess.defaultEpisodeCount > 0 ? 'success' : 'default'
          }
        >
          {episodeQueueAccess.defaultEpisodeCount > 0
            ? intl.formatMessage(
                episodeQueueAccess.defaultEpisodeCount === 1
                  ? messages.episodeQueueDefault
                  : messages.episodeQueueDefaultPlural,
                { count: episodeQueueAccess.defaultEpisodeCount }
              )
            : intl.formatMessage(messages.episodeQueueOff)}
        </Badge>
      )}
      {isAnime && !embedded && (
        <>
          <ContinuationButton
            tvId={data.id}
            seasons={data.seasons
              .filter((season) => season.seasonNumber > 0)
              .map((season) => ({
                seasonNumber: season.seasonNumber,
                name: season.name,
              }))}
          />
          <Button
            as="a"
            href={`/franchise/tv/${data.id}`}
            buttonType="association"
            buttonSize="sm"
          >
            {intl.formatMessage(messages.franchise)}
          </Button>
        </>
      )}
      <LiveTvButton
        titles={[data.name, data.originalName]}
        mediaType="tv"
        tmdbId={data.id}
      />
      <AvailabilitySubscriptionButton mediaType="tv" tmdbId={data.id} />
      {data.mediaInfo?.status !== MediaStatus.BLOCKLISTED &&
        user?.userType !== UserType.PLEX && (
          <Tooltip
            content={intl.formatMessage(
              toggleWatchlist
                ? messages.addtowatchlist
                : messages.removefromwatchlist
            )}
          >
            <Button
              buttonType={toggleWatchlist ? 'ghost' : 'default'}
              buttonSize="sm"
              onClick={
                toggleWatchlist
                  ? onClickWatchlistBtn
                  : onClickDeleteWatchlistBtn
              }
              aria-label={intl.formatMessage(
                toggleWatchlist
                  ? messages.addtowatchlist
                  : messages.removefromwatchlist
              )}
            >
              {isUpdating ? (
                <Spinner />
              ) : toggleWatchlist ? (
                <StarIcon data-icon-tone="accent" />
              ) : (
                <MinusCircleIcon />
              )}
            </Button>
          </Tooltip>
        )}
    </>
  );

  return (
    <>
      <PageTitle title={data.name} />
      {pageHeading}
      {showBlocklistModal && (
        <BlocklistModal
          tmdbId={data.id}
          type="tv"
          show={showBlocklistModal}
          onCancel={closeBlocklistModal}
          onComplete={onClickHideItemBtn}
          isUpdating={isBlocklistUpdating}
        />
      )}
      {showIssueModal && (
        <IssueModal
          onCancel={() => setShowIssueModal(false)}
          show={showIssueModal}
          mediaType="tv"
          tmdbId={data.id}
        />
      )}
      {showManager && canUseManage && isManageAvailable && (
        <ManageSlideOver
          data={data}
          mediaType="tv"
          onClose={() => {
            setShowManager(false);
            void router.replace(
              {
                pathname: router.pathname,
                query: {
                  tvId: router.query.tvId,
                  ...(isDiscoverNavigationContextId(
                    router.query.discoverContext
                  )
                    ? { discoverContext: router.query.discoverContext }
                    : {}),
                },
              },
              undefined,
              { shallow: true }
            );
          }}
          revalidate={() => revalidate()}
          show={showManager}
        />
      )}
      {!embedded && (
        <AccessOptions
          data={data}
          mediaType="tv"
          titles={[data.name, data.originalName]}
        />
      )}
      {!embedded &&
        settings.currentSettings.trackEpisodeAvailability &&
        visibleSeasons.length > 0 &&
        hasPermission([Permission.REQUEST, Permission.REQUEST_TV], {
          type: 'or',
        }) && (
          <EpisodeAlert
            key={data.id}
            tv={data.id}
            seasons={visibleSeasons}
            fourK={settings.currentSettings.series4kEnabled}
          />
        )}
      <SeriesDetailsLayout
        seasonBrowser={seasonBrowser}
        showRelated={showRelated}
        expandInformation={expandInformation}
        collapseInformation={collapseInformation}
        showOverview={showOverview}
        showInformationControls={showInformationControls}
        embedded={embedded}
        metadataRetry={metadataRetry}
        statusMessage={error && loadErrorMessage}
        onLoadingChange={setDetailsLoading}
        data={data}
        ratingData={ratingData}
        sortedCrew={sortedCrew}
        visibleSeasons={visibleSeasons}
        show4kAvailability={
          settings.currentSettings.series4kEnabled &&
          hasPermission(
            [
              Permission.MANAGE_REQUESTS,
              Permission.REQUEST_4K,
              Permission.REQUEST_4K_TV,
            ],
            { type: 'or' }
          )
        }
        primaryActions={primaryActions}
        secondaryActions={secondaryActions}
        indexerSearchAction={indexerSearchAction}
        indexerCompanionActions={indexerCompanionActions}
        reportIssueAction={reportIssueAction}
        requestAction={requestAction}
        playbackActions={playbackActions}
        mediaServerWatchlistAction={
          !embedded
            ? (is4k, onLoadingChange) => (
                <MediaServerWatchlistButton
                  tvId={data.id}
                  is4k={is4k}
                  onLoadingChange={onLoadingChange}
                />
              )
            : undefined
        }
        mediaServerCollectionAction={
          !embedded
            ? (is4k, onLoadingChange) => (
                <MediaServerCollectionButton
                  tvId={data.id}
                  is4k={is4k}
                  onLoadingChange={onLoadingChange}
                />
              )
            : undefined
        }
      />
    </>
  );
};

export default TvDetails;
