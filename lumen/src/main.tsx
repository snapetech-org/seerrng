import { lazy, StrictMode, Suspense, useEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
  useMatch,
  useParams,
} from 'react-router-dom';
import { AuthProvider, isAdministrator, useAuth } from './auth';
import { AdminLayout } from './components/AdminLayout';
import { ExtraGate } from './components/extra';
import { MediaCategoryRoute } from './components/MediaCategoryRoute';
import { AdminOnly } from './components/MemberNotice';
import { PageBoundary } from './components/PageBoundary';
import RequestDestinationPicker from './components/RequestDestinationPicker';
import Shell, { Placeholder } from './components/Shell';
import { ToastProvider } from './components/toast';
import { embedded } from './deployment';
import { canManageDownloads } from './downloadPermissions';
import type { ExperienceMenuKey } from './experience';
import type { Extra } from './extras';
import { usePublicSettings } from './hooks';
import { LumenLocaleProvider, useLumenLocale } from './i18n';
import { canSearchIndexers } from './indexerPermissions';
import { clearLoginLinkFromAddress } from './loginLink';
import { MediaServerProvider } from './mediaServer';
import { nativeDiscoverDestination } from './nativeDiscoverRoutes';
import { PrefsProvider, useExperience } from './settings';
import './styles/app-react.css';
import './styles/app.css';
import './styles/fonts.css';
import './styles/lumen.css';
import './styles/touch.css';

// Each page is its own chunk: the first visit downloads the shell and that page only.
// Loaders are kept by module so the current page can start downloading before sign-in
// finishes (preloadRoute) and React.lazy reuses the same request.
const pages = {
  MusicHome: () => import('./components/MusicHome'),
  Podcasts: () => import('./components/Podcasts'),
  AdminHome: () => import('./pages/AdminHome'),
  Associations: () => import('./pages/Associations'),
  BookDetail: () => import('./pages/BookDetail'),
  BookRecommendations: () => import('./pages/BookRecommendations'),
  Books: () => import('./pages/Books'),
  Browse: () => import('./pages/Browse'),
  Calendar: () => import('./pages/Calendar'),
  Collectors: () => import('./pages/Collectors'),
  Comics: () => import('./pages/Comics'),
  Discover: () => import('./pages/Discover'),
  Following: () => import('./pages/Following'),
  Franchise: () => import('./pages/Franchise'),
  GameLibrary: () => import('./pages/GameLibrary'),
  Games: () => import('./pages/Games'),
  HouseholdProfile: () => import('./pages/HouseholdProfile'),
  Library: () => import('./pages/Library'),
  LibrarySources: () => import('./pages/LibrarySources'),
  MyBooks: () => import('./pages/MyBooks'),
  Login: () => import('./pages/Login'),
  LumenSettings: () => import('./pages/LumenSettings'),
  Me: () => import('./pages/Me'),
  MovieDetail: () => import('./pages/MovieDetail'),
  Music: () => import('./pages/Music'),
  Patches: () => import('./pages/Patches'),
  People: () => import('./pages/People'),
  PlaylistImport: () => import('./pages/PlaylistImport'),
  PlexLoading: () => import('./pages/PlexLoading'),
  ProviderDiscovery: () => import('./pages/ProviderDiscovery'),
  RelatedVideo: () => import('./pages/RelatedVideo'),
  Requests: () => import('./pages/Requests'),
  Search: () => import('./pages/Search'),
  Share: () => import('./pages/Share'),
  SongIdentify: () => import('./pages/SongIdentify'),
  Soon: () => import('./pages/Soon'),
  Sports: () => import('./pages/Sports'),
  TmdbList: () => import('./pages/TmdbList'),
  TrackRequests: () => import('./pages/TrackRequests'),
  Trending: () => import('./pages/Trending'),
  TvDetail: () => import('./pages/TvDetail'),
  VideoCredits: () => import('./pages/VideoCredits'),
  Watchlist: () => import('./pages/Watchlist'),
};
const MusicPlaylist = lazy(() =>
  pages.MusicHome().then((m) => ({ default: m.MusicPlaylist }))
);
const PodcastDetail = lazy(() =>
  pages.Podcasts().then((m) => ({ default: m.PodcastDetail }))
);
const PodcastPreview = lazy(() =>
  pages.Podcasts().then((m) => ({ default: m.PodcastPreview }))
);
const PodcastsHome = lazy(() =>
  pages.Podcasts().then((m) => ({ default: m.PodcastsHome }))
);
const AdminHome = lazy(pages.AdminHome);
const Associations = lazy(pages.Associations);
const BookDetail = lazy(pages.BookDetail);
const BookRecommendations = lazy(pages.BookRecommendations);
const Books = lazy(pages.Books);
const Browse = lazy(pages.Browse);
const GenreDirectory = lazy(() =>
  pages.Browse().then((m) => ({ default: m.GenreDirectory }))
);
const Calendar = lazy(pages.Calendar);
const Collectors = lazy(pages.Collectors);
const ComicDetail = lazy(() =>
  pages.Comics().then((m) => ({ default: m.ComicDetail }))
);
const Comics = lazy(() => pages.Comics().then((m) => ({ default: m.Comics })));
const MagazineDetail = lazy(() =>
  pages.Comics().then((m) => ({ default: m.MagazineDetail }))
);
const Magazines = lazy(() =>
  pages.Comics().then((m) => ({ default: m.Magazines }))
);
const Discover = lazy(pages.Discover);
const Following = lazy(pages.Following);
const Franchise = lazy(pages.Franchise);
const GameLibrary = lazy(pages.GameLibrary);
const GameDetail = lazy(() =>
  pages.Games().then((m) => ({ default: m.GameDetail }))
);
const Games = lazy(() => pages.Games().then((m) => ({ default: m.Games })));
const SoftwareBookmark = lazy(() =>
  pages.Games().then((m) => ({ default: m.SoftwareBookmark }))
);
const HouseholdProfile = lazy(pages.HouseholdProfile);
const Library = lazy(pages.Library);
const LibrarySources = lazy(pages.LibrarySources);
const ManageLibrarySources = lazy(() =>
  pages
    .LibrarySources()
    .then((module) => ({ default: module.ManageLibrarySources }))
);
const MyBooks = lazy(pages.MyBooks);
const Login = lazy(pages.Login);
const LumenSettings = lazy(pages.LumenSettings);
const Me = lazy(pages.Me);
const MovieDetail = lazy(pages.MovieDetail);
const AlbumDetail = lazy(() =>
  pages.Music().then((m) => ({ default: m.AlbumDetail }))
);
const Artist = lazy(() => pages.Music().then((m) => ({ default: m.Artist })));
const Music = lazy(() => pages.Music().then((m) => ({ default: m.Music })));
const Patches = lazy(pages.Patches);
const PatchDetail = lazy(() =>
  pages.Patches().then((m) => ({ default: m.PatchDetail }))
);
const PersonDetail = lazy(pages.People);
const PlaylistImport = lazy(pages.PlaylistImport);
const PlexLoading = lazy(pages.PlexLoading);
const ProviderDiscovery = lazy(pages.ProviderDiscovery);
const RelatedVideo = lazy(() =>
  pages.RelatedVideo().then((m) => ({ default: m.RelatedVideo }))
);
const Requests = lazy(pages.Requests);
const Search = lazy(pages.Search);
const Share = lazy(pages.Share);
const SongIdentify = lazy(pages.SongIdentify);
const Soon = lazy(pages.Soon);
const Adult = lazy(() => pages.Sports().then((m) => ({ default: m.Adult })));
const LeagueDetail = lazy(() =>
  pages.Sports().then((m) => ({ default: m.LeagueDetail }))
);
const SceneDetail = lazy(() =>
  pages.Sports().then((m) => ({ default: m.SceneDetail }))
);
const Sports = lazy(() => pages.Sports().then((m) => ({ default: m.Sports })));
const TmdbList = lazy(pages.TmdbList);
const TrackRequests = lazy(pages.TrackRequests);
const Trending = lazy(pages.Trending);
const TvDetail = lazy(pages.TvDetail);
const VideoCredits = lazy(pages.VideoCredits);
const Watchlist = lazy(pages.Watchlist);
const UserWatchlist = lazy(() =>
  pages.Watchlist().then((m) => ({ default: m.UserWatchlist }))
);

// the page being opened starts downloading at once, alongside the sign-in check
const routePreloads: [RegExp, () => Promise<unknown>][] = [
  [/^\/$/, pages.Discover],
  [/^\/requests(\/|$)/, pages.Requests],
  [/^\/movie\//, pages.MovieDetail],
  [/^\/tv\//, pages.TvDetail],
  [/^\/search(\/|$)/, pages.Search],
  [/^\/(movies|series)(\/|$)/, pages.Browse],
  [/^\/(music|artist|album)(\/|$)/, pages.Music],
  [/^\/podcasts?(\/|$)/, pages.Podcasts],
  [/^\/book\//, pages.BookDetail],
  [/^\/(books|audiobooks)(\/|$)/, pages.Books],
  [/^\/(comics?|magazines?)(\/|$)/, pages.Comics],
  [/^\/person\//, pages.People],
  [/^\/watchlist(\/|$)/, pages.Watchlist],
  [/^\/(?:admin|me)\/lumen$/, pages.LumenSettings],
  [/^\/me$/, pages.Me],
  [/^\/soon(\/|$)/, pages.Soon],
  [/^\/trending(\/|$)/, pages.Trending],
  [/^\/following(\/|$)/, pages.Following],
  [/^\/library(\/|$)/, pages.Library],
  [/^\/games?(\/|$)/, pages.Games],
  [/^\/admin$/, pages.AdminHome],
];
function preloadRoute(pathname: string) {
  const base = import.meta.env.BASE_URL.replace(/\/$/, '');
  const path =
    base && pathname.startsWith(base)
      ? pathname.slice(base.length) || '/'
      : pathname;
  for (const [pattern, load] of routePreloads)
    if (pattern.test(path)) return void load().catch(() => {});
}
preloadRoute(window.location.pathname);

const BookSeriesSearch = lazy(() => import('./pages/BookSeriesSearch'));
const BookSeriesCatalog = lazy(() => import('./pages/BookSeriesCatalog'));
const BookSeriesRequests = lazy(() => import('./pages/BookSeriesRequests'));
const GameDiscovery = lazy(() => import('./pages/GameDiscovery'));
const AdminUsers = lazy(() => import('./pages/AdminUsers'));
const AdminAbout = lazy(() => import('./pages/AdminAbout'));
const AdminDiscovery = lazy(() => import('./pages/AdminDiscovery'));
const AdminAgeRating = lazy(() => import('./pages/AdminAgeRating'));
const AdminAiProvider = lazy(() => import('./pages/AdminAiProvider'));
const AdminRequestLimits = lazy(() => import('./pages/AdminRequestLimits'));
const AdminSectionPage = lazy(() => import('./pages/AdminSectionPage'));
const AdminLibraryMigration = lazy(
  () => import('./pages/AdminLibraryMigration')
);
const AdminNotifications = lazy(() => import('./pages/AdminNotifications'));
const AdminMediaLibraries = lazy(() => import('./pages/AdminMediaLibraries'));
const AdminMetadata = lazy(() => import('./pages/AdminMetadata'));
const AdminReaders = lazy(() => import('./pages/AdminReaders'));
const AdminUrlConnection = lazy(() => import('./pages/AdminUrlConnection'));
const AdminOverrideRules = lazy(() => import('./pages/AdminOverrideRules'));
const AdminDownloadClients = lazy(() => import('./pages/AdminDownloadClients'));
const AdminReaderDelivery = lazy(() => import('./pages/AdminReaderDelivery'));
const AdminSoftwareAcquisition = lazy(
  () => import('./pages/AdminSoftwareAcquisition')
);
const AdminTunerr = lazy(() => import('./pages/AdminTunerr'));
const AdminRecognition = lazy(() => import('./pages/AdminRecognition'));
const AdminSwipe = lazy(() => import('./pages/AdminSwipe'));
const AdminRequestService = lazy(() => import('./pages/AdminRequestService'));
const AdminServarr = lazy(() => import('./pages/AdminServarr'));
const AdminProwlarr = lazy(() => import('./pages/AdminProwlarr'));
const WatchSessions = lazy(() => import('./pages/WatchSessions'));
const Swipe = lazy(() => import('./pages/Swipe'));
const AdminConnectionHosts = lazy(() => import('./pages/AdminConnectionHosts'));
const AdminNetwork = lazy(() => import('./pages/AdminNetwork'));
const AdminGeneral = lazy(() => import('./pages/AdminGeneral'));
const AdminRequestDefaults = lazy(() => import('./pages/AdminRequestDefaults'));
const AdminCategories = lazy(() => import('./pages/AdminCategories'));
const AdminCaches = lazy(() => import('./pages/AdminCaches'));
const AdminJobs = lazy(() => import('./pages/AdminJobs'));
const BookGrouping = lazy(() => import('./pages/BookGrouping'));
const Recordings = lazy(() => import('./pages/Recordings'));
const AdminLogs = lazy(() => import('./pages/AdminLogs'));
const ResetPassword = lazy(() => import('./pages/ResetPassword'));
const IndexerSearch = lazy(() => import('./pages/IndexerSearch'));
const TvRequestSettings = lazy(() => import('./pages/TvRequestSettings'));
const LinkedAccounts = lazy(() => import('./pages/LinkedAccounts'));
const ClientTokens = lazy(() => import('./pages/ClientTokens'));
const NotificationSettings = lazy(() => import('./pages/NotificationSettings'));
const AccountSettings = lazy(() => import('./pages/AccountSettings'));
const Setup = lazy(() => import('./pages/Setup'));
const CuratedCollection = lazy(() => import('./pages/CuratedCollection'));
const CollectionDetail = lazy(() => import('./pages/CollectionDetail'));
const Blocklist = lazy(() => import('./pages/Blocklist'));
const Issues = lazy(() => import('./pages/Issues'));
const Downloads = lazy(() => import('./pages/Downloads'));

function ExtraRoute({
  category,
  children,
}: {
  category: Extra;
  children: ReactNode;
}) {
  return <ExtraGate k={category}>{children}</ExtraGate>;
}

function CuratedCollectionRoute() {
  const { kind } = useParams();
  if (kind === 'music')
    return (
      <ExtraRoute category="music">
        <CuratedCollection />
      </ExtraRoute>
    );
  return <CuratedCollection />;
}

function UserRequestsBookmark() {
  const { requesterId = '' } = useParams();
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  if (
    !/^[1-9]\d{0,9}$/.test(requesterId) ||
    Number(requesterId) > 1_000_000_000
  )
    return <Navigate to="/requests" replace />;
  params.delete('userId');
  params.set('requestedBy', requesterId);
  return <Navigate to={`/requests?${params}`} replace />;
}

function UserProfileBookmark() {
  const { userId = '' } = useParams();
  if (!/^[1-9]\d{0,9}$/.test(userId) || Number(userId) > 1_000_000_000)
    return <Navigate to="/me" replace />;
  return <Navigate to={`/household/${userId}`} replace />;
}

function UserWatchlistBookmark() {
  const { userId = '' } = useParams();
  const { search } = useLocation();
  if (!/^[1-9]\d{0,9}$/.test(userId) || Number(userId) > 1_000_000_000)
    return <Navigate to="/watchlist" replace />;
  return <Navigate to={`/watchlist/user/${userId}${search}`} replace />;
}

function UserSettingsBookmark() {
  const { userId = '' } = useParams();
  const { pathname, search } = useLocation();
  const { user } = useAuth();
  if (!/^[1-9]\d{0,9}$/.test(userId) || Number(userId) > 1_000_000_000)
    return <Navigate to="/me" replace />;

  const suffix = pathname.split(`/users/${userId}/settings`)[1] ?? '';
  const parts = suffix.split('/').filter(Boolean);
  const page = parts[0] ?? 'main';
  const targetIsSelf = user?.id === Number(userId);
  const ownDestination: Record<string, string> = {
    password: '/me/account#password',
    permissions: '/me/account#account-permissions',
    'linked-accounts': '/me/account/linked-accounts',
    'tv-request-access': '/me/account/tv-requests',
    'episode-queue': '/me/account/tv-requests#episode-queue',
    maturity: '/me/account#maturity-controls',
    notifications: '/me/account/notifications',
    'client-tokens': '/me/account/client-tokens',
  };
  if (targetIsSelf) {
    if (page === 'notifications') {
      const channel = parts[1];
      const anchor = [
        'discord',
        'email',
        'pushbullet',
        'pushover',
        'telegram',
        'webpush',
      ].includes(channel ?? '')
        ? `#notification-${channel}`
        : '';
      return (
        <Navigate to={`/me/account/notifications${search}${anchor}`} replace />
      );
    }
    const destination = ownDestination[page] ?? '/me/account';
    const [path, anchor] = destination.split('#');
    return (
      <Navigate to={`${path}${search}${anchor ? `#${anchor}` : ''}`} replace />
    );
  }

  if (((user?.permissions ?? 0) & (2 | 8)) === 0) return <AdminOnly />;

  const managedPanel: Record<string, string> = {
    'linked-accounts': 'linked-accounts',
    'tv-request-access': 'tv-request-access',
    'episode-queue': 'episode-queue',
    notifications: 'notifications',
    password: 'password',
    permissions: 'permissions',
    maturity: 'maturity',
    main: 'main',
  };
  const panel = managedPanel[page];
  const destination = panel
    ? `/admin/users/${userId}/${panel}`
    : `/admin/users/${userId}`;
  return <Navigate to={`${destination}${search}`} replace />;
}

function ProfileWatchlistBookmark() {
  const { search } = useLocation();
  return <Navigate to={`/watchlist${search}`} replace />;
}

function ProfileBookmark() {
  const { search } = useLocation();
  return <Navigate to={`/household/me${search}`} replace />;
}

function NativeDiscoverBookmark() {
  const { pathname, search, hash } = useLocation();
  return (
    <Navigate to={nativeDiscoverDestination(pathname, search, hash)} replace />
  );
}

function NativeComingSoonBookmark() {
  const { search, hash } = useLocation();
  return <Navigate to={`/soon${search}${hash}`} replace />;
}

function NativeUsersBookmark() {
  const { search, hash } = useLocation();
  return <Navigate to={`/admin/users${search}${hash}`} replace />;
}

function NativeBookSeriesBookmark() {
  const { id = '' } = useParams();
  const { search, hash } = useLocation();
  return (
    <Navigate
      to={`/book-series/detail/${encodeURIComponent(id)}${search}${hash}`}
      replace
    />
  );
}

function NativeSettingsBookmark() {
  const { pathname, search, hash } = useLocation();
  const parts = pathname.split('/').filter(Boolean).slice(1);
  const page = parts[0] ?? 'main';
  const params = new URLSearchParams(search);
  const searchTarget = params.get('settingsSearchTarget');
  let destination = '/admin';

  if (page === 'services' || page === 'prowlarr') {
    if (
      page === 'prowlarr' ||
      searchTarget === 'prowlarr' ||
      searchTarget === 'prowlarr-settings-title' ||
      hash === '#prowlarr'
    )
      destination = '/admin/prowlarr';
    else if (page === 'services') destination = '/admin/section/apps';
  } else if (page === 'notifications') {
    const channel = parts[1];
    const channels = [
      'apprise',
      'discord',
      'email',
      'gotify',
      'ntfy',
      'pushbullet',
      'pushover',
      'slack',
      'telegram',
      'webhook',
      'webpush',
    ];
    destination = channels.includes(channel ?? '')
      ? `/admin/notifications/${channel}`
      : '/admin/notifications';
  } else {
    const destinations: Record<string, string> = {
      about: '/admin/about',
      categories: '/admin/categories',
      'client-tokens': '/me/account/client-tokens',
      discovery: '/admin/discovery',
      'episode-queue': '/me/account/tv-requests#episode-queue',
      jellyfin: '/admin/media-libraries',
      jobs: '/admin/jobs',
      'linked-accounts': '/me/account/linked-accounts',
      'library-migration': '/admin/library-migration',
      logs: '/admin/logs',
      maturity: '/me/account#maturity-controls',
      main: '/admin/general',
      metadata: '/admin/metadata',
      network: '/admin/network',
      password: '/me/account#password',
      permissions: '/me/account#account-permissions',
      plex: '/admin/media-libraries',
      'tv-request-access': '/me/account/tv-requests',
      users: '/admin/request-limits#default-request-quotas',
    };
    destination = destinations[page] ?? '/admin';
    if (searchTarget === 'enable4k') destination = '/admin/requests';
    if (searchTarget === 'apiKey') destination = '/admin/general';
  }

  const [path, destinationHash] = destination.split('#');
  const anchor = destinationHash ?? hash.slice(1);
  return (
    <Navigate to={`${path}${search}${anchor ? `#${anchor}` : ''}`} replace />
  );
}

function ProfileSettingsBookmark() {
  const { pathname, search } = useLocation();
  const suffix = pathname.split('/profile/settings')[1] ?? '';
  const parts = suffix.split('/').filter(Boolean);
  const page = parts[0] ?? 'main';
  const destinations: Record<string, string> = {
    main: '/me/account',
    password: '/me/account#password',
    permissions: '/me/account#account-permissions',
    'linked-accounts': '/me/account/linked-accounts',
    'client-tokens': '/me/account/client-tokens',
    'episode-queue': '/me/account/tv-requests#episode-queue',
    'tv-request-access': '/me/account/tv-requests',
    maturity: '/me/account#maturity-controls',
  };
  if (page === 'notifications') {
    const channel = parts[1];
    const anchor = [
      'discord',
      'email',
      'pushbullet',
      'pushover',
      'telegram',
      'webpush',
    ].includes(channel ?? '')
      ? `#notification-${channel}`
      : '';
    return (
      <Navigate to={`/me/account/notifications${search}${anchor}`} replace />
    );
  }
  const destination = destinations[page] ?? '/me/account';
  const [path, anchor] = destination.split('#');
  return (
    <Navigate to={`${path}${search}${anchor ? `#${anchor}` : ''}`} replace />
  );
}

function AdvancedThemeBookmark() {
  const { search } = useLocation();
  return <Navigate to={`/me/account${search}#advanced-theme`} replace />;
}

function ServerUnavailable({ onRetry }: { onRetry: () => void }) {
  const { t } = useLumenLocale();
  return (
    <div className="boot boot-note" role="alert">
      <p>
        {t(
          'lumen.login.serverUnreachable',
          'Can’t reach the server. Check your connection and try again.'
        )}
      </p>
      <button className="btn btn-primary" onClick={onRetry}>
        {t('lumen.login.retry', 'Retry')}
      </button>
    </div>
  );
}

// shown while a page's chunk downloads: the page's rough shape, not a blank screen
function PageSkeleton() {
  const { t } = useLumenLocale();
  return (
    <div
      className="page-skeleton"
      role="status"
      aria-busy="true"
      aria-label={t('lumen.common.loading', 'Loading…')}
    >
      <span className="sk-title" />
      <span className="sk-row" />
      <span className="sk-row" />
    </div>
  );
}

function RouteChunkLoading() {
  const { t } = useLumenLocale();
  return (
    <p className="note" role="status">
      {t('lumen.common.loading', 'Loading…')}
    </p>
  );
}

function FeatureRoute({
  feature,
  children,
}: {
  feature: ExperienceMenuKey;
  children: ReactNode;
}) {
  // Profiles are presentation, never permission: the server keeps enforcing permissions and profiles can only hide, never grant.
  const experience = useExperience();
  const { t } = useLumenLocale();
  if (!experience.isMenuVisible(feature)) {
    return (
      <p className="note" role="status">
        {t(
          'lumen.experience.featureHidden',
          'This section is hidden by your experience profile.'
        )}
      </p>
    );
  }
  return <>{children}</>;
}

function AssociationRoute() {
  const { mediaType } = useParams();
  if (mediaType === 'movie')
    return (
      <MediaCategoryRoute categories={['movie']}>
        <Associations />
      </MediaCategoryRoute>
    );
  if (mediaType === 'tv')
    return (
      <MediaCategoryRoute categories={['tv']}>
        <Associations />
      </MediaCategoryRoute>
    );
  return <Associations />;
}

function App() {
  const { user, unreachable, refresh } = useAuth();
  const location = useLocation();
  const settings = usePublicSettings();
  const setup = useMatch('/setup');
  const plexLoading = useMatch('/login/plex/loading');
  const resetLink = useMatch('/resetpassword/:guid');
  const resetRequest = useMatch('/resetpassword');
  useEffect(() => {
    if (user) clearLoginLinkFromAddress();
  }, [user, location.hash]);
  if (setup) {
    return (
      <LumenLocaleProvider userId={user?.id}>
        <Suspense fallback={<div className="boot" aria-busy="true" />}>
          <Setup />
        </Suspense>
      </LumenLocaleProvider>
    );
  }
  if (plexLoading) {
    return (
      <LumenLocaleProvider userId={user?.id}>
        <PlexLoading />
      </LumenLocaleProvider>
    );
  }
  if (resetLink || resetRequest) {
    return (
      <LumenLocaleProvider userId={user?.id}>
        <Suspense fallback={<div className="boot" aria-busy="true" />}>
          <Routes>
            <Route
              path="/resetpassword"
              element={<ResetPassword key="request" />}
            />
            <Route
              path="/resetpassword/:guid"
              element={<ResetPassword key={location.pathname} />}
            />
          </Routes>
        </Suspense>
      </LumenLocaleProvider>
    );
  }
  if (!embedded && settings?.initialized === false)
    return <Navigate to="/setup" replace />;
  if (unreachable && !user)
    return (
      <LumenLocaleProvider userId={null}>
        <ServerUnavailable onRetry={() => void refresh()} />
      </LumenLocaleProvider>
    );
  if (user === undefined) return <div className="boot" aria-busy="true" />;
  if (user === null) {
    return (
      <LumenLocaleProvider userId={null}>
        <Login />
      </LumenLocaleProvider>
    );
  }
  // prettier-ignore
  return (
    <LumenLocaleProvider userId={user.id}>
      <RequestDestinationPicker user={user} />
      <Shell>
      <PageBoundary key={location.pathname}>
        <Suspense fallback={<PageSkeleton />}>
        <Routes>
          <Route path="/discover/*" element={<NativeDiscoverBookmark />} />
          <Route
            path="/coming-soon"
            element={<NativeComingSoonBookmark />}
          />
          <Route path="/users" element={<NativeUsersBookmark />} />
          <Route
            path="/settings/*"
            element={<NativeSettingsBookmark />}
          />
          <Route path="/login" element={<Navigate to="/" replace />} />
          <Route
            path="/"
            element={
              <FeatureRoute feature="discover">
                <Discover />
              </FeatureRoute>
            }
          />
          <Route
            path="/series/:id"
            element={<NativeBookSeriesBookmark />}
          />
          <Route
            path="/providers"
            element={
              <FeatureRoute feature="providers">
                <ProviderDiscovery />
              </FeatureRoute>
            }
          />
          <Route
            path="/share"
            element={
              <FeatureRoute feature="share">
                <Share />
              </FeatureRoute>
            }
          />
          <Route
            path="/identify"
            element={
              <FeatureRoute feature="music">
                <ExtraRoute category="music">
                  <SongIdentify />
                </ExtraRoute>
              </FeatureRoute>
            }
          />
          <Route
            path="/music/playlist-import"
            element={
              <FeatureRoute feature="music">
                <ExtraRoute category="music">
                  <PlaylistImport />
                </ExtraRoute>
              </FeatureRoute>
            }
          />
          <Route
            path="/track-requests"
            element={
              <FeatureRoute feature="music">
                <ExtraRoute category="music">
                  <TrackRequests />
                </ExtraRoute>
              </FeatureRoute>
            }
          />
          <Route path="/trending" element={<MediaCategoryRoute categories={['movie', 'tv']}><Trending /></MediaCategoryRoute>} />
          <Route path="/associations/:mediaType/:id" element={<AssociationRoute />} />
          <Route
            path="/list/:id"
            element={<MediaCategoryRoute categories={['movie', 'tv']}><TmdbList /></MediaCategoryRoute>}
          />
          <Route path="/franchise/tv/:id" element={<MediaCategoryRoute categories={['tv']}><Franchise /></MediaCategoryRoute>} />
          <Route path="/franchise/anime/:id" element={<Franchise />} />
          <Route
            path="/movies/genres"
            element={
              <FeatureRoute feature="movies">
                <MediaCategoryRoute categories={['movie']}>
                  <GenreDirectory kind="movie" />
                </MediaCategoryRoute>
              </FeatureRoute>
            }
          />
          <Route
            path="/series/genres"
            element={
              <FeatureRoute feature="series">
                <MediaCategoryRoute categories={['tv']}>
                  <GenreDirectory kind="tv" />
                </MediaCategoryRoute>
              </FeatureRoute>
            }
          />
          <Route
            path="/movies"
            element={
              <FeatureRoute feature="movies">
                <MediaCategoryRoute categories={['movie']}>
                  <Browse key="movie" kind="movie" />
                </MediaCategoryRoute>
              </FeatureRoute>
            }
          />
          <Route
            path="/author/:id"
            element={
              <Suspense
                fallback={<div className="detail-loading" aria-busy="true" />}
              >
                <MediaCategoryRoute categories={['ebook', 'audiobook']}>
                  <BookGrouping kind="author" />
                </MediaCategoryRoute>
              </Suspense>
            }
          />
          <Route
            path="/book-series"
            element={
              <Suspense
                fallback={<div className="detail-loading" aria-busy="true" />}
              >
                <MediaCategoryRoute categories={['ebook', 'audiobook']}>
                  <BookSeriesSearch />
                </MediaCategoryRoute>
              </Suspense>
            }
          />
          <Route
            path="/book-series/catalog"
            element={
              <Suspense
                fallback={<div className="detail-loading" aria-busy="true" />}
              >
                <MediaCategoryRoute categories={['ebook', 'audiobook']}>
                  <BookSeriesCatalog />
                </MediaCategoryRoute>
              </Suspense>
            }
          />
          <Route
            path="/book-series/detail/:id"
            element={
              <Suspense
                fallback={<div className="detail-loading" aria-busy="true" />}
              >
                <MediaCategoryRoute categories={['ebook', 'audiobook']}>
                  <BookGrouping kind="series-detail" />
                </MediaCategoryRoute>
              </Suspense>
            }
          />
          <Route
            path="/book-series/:id"
            element={
              <Suspense
                fallback={<div className="detail-loading" aria-busy="true" />}
              >
                <MediaCategoryRoute categories={['ebook', 'audiobook']}>
                  <BookGrouping kind="series" />
                </MediaCategoryRoute>
              </Suspense>
            }
          />
          <Route
            path="/series"
            element={
              <FeatureRoute feature="series">
                <MediaCategoryRoute categories={['tv']}>
                  <Browse key="tv" kind="tv" />
                </MediaCategoryRoute>
              </FeatureRoute>
            }
          />
          <Route
            path="/books/recommendations"
            element={
              <FeatureRoute feature="bookRecommendations">
                <MediaCategoryRoute categories="book-recommendations">
                  <BookRecommendations />
                </MediaCategoryRoute>
              </FeatureRoute>
            }
          />
          <Route
            path="/books"
            element={
              <FeatureRoute feature="books">
                <MediaCategoryRoute categories={['ebook']}>
                  <Books key="ebook" format="ebook" />
                </MediaCategoryRoute>
              </FeatureRoute>
            }
          />
          <Route
            path="/audiobooks"
            element={
              <FeatureRoute feature="audiobooks">
                <MediaCategoryRoute categories={['audiobook']}>
                  <Books key="audiobook" format="audiobook" />
                </MediaCategoryRoute>
              </FeatureRoute>
            }
          />
          <Route path="/movie/:id" element={<MediaCategoryRoute categories={['movie']}><MovieDetail /></MediaCategoryRoute>} />
          <Route
            path="/movie/:id/similar"
            element={<MediaCategoryRoute categories={['movie']}><RelatedVideo media="movie" relation="similar" /></MediaCategoryRoute>}
          />
          <Route
            path="/movie/:id/recommendations"
            element={<MediaCategoryRoute categories={['movie']}><RelatedVideo media="movie" relation="recommendations" /></MediaCategoryRoute>}
          />
          <Route path="/person/:id" element={<MediaCategoryRoute categories={['movie', 'tv']}><PersonDetail /></MediaCategoryRoute>} />
          <Route path="/tv/:id" element={<MediaCategoryRoute categories={['tv']}><TvDetail /></MediaCategoryRoute>} />
          <Route
            path="/tv/:id/similar"
            element={<MediaCategoryRoute categories={['tv']}><RelatedVideo media="tv" relation="similar" /></MediaCategoryRoute>}
          />
          <Route
            path="/tv/:id/recommendations"
            element={<MediaCategoryRoute categories={['tv']}><RelatedVideo media="tv" relation="recommendations" /></MediaCategoryRoute>}
          />
          <Route
            path="/movie/:id/:credit"
            element={<MediaCategoryRoute categories={['movie']}><VideoCredits media="movie" /></MediaCategoryRoute>}
          />
          <Route path="/tv/:id/:credit" element={<MediaCategoryRoute categories={['tv']}><VideoCredits media="tv" /></MediaCategoryRoute>} />
          <Route path="/book/:id" element={<MediaCategoryRoute categories="book-detail"><BookDetail /></MediaCategoryRoute>} />
          <Route
            path="/music"
            element={
              <FeatureRoute feature="music">
                <ExtraRoute category="music">
                  <Music />
                </ExtraRoute>
              </FeatureRoute>
            }
          />
          <Route
            path="/podcasts"
            element={
              <FeatureRoute feature="podcasts">
                <ExtraRoute category="podcast">
                  <PodcastsHome />
                </ExtraRoute>
              </FeatureRoute>
            }
          />
          <Route
            path="/podcasts/preview"
            element={
              <FeatureRoute feature="podcasts">
                <ExtraRoute category="podcast">
                  <PodcastPreview />
                </ExtraRoute>
              </FeatureRoute>
            }
          />
          <Route
            path="/podcasts/:id"
            element={
              <FeatureRoute feature="podcasts">
                <ExtraRoute category="podcast">
                  <PodcastDetail />
                </ExtraRoute>
              </FeatureRoute>
            }
          />
          <Route
            path="/music/playlist/:provider/:id"
            element={
              <FeatureRoute feature="music">
                <ExtraRoute category="music">
                  <MusicPlaylist />
                </ExtraRoute>
              </FeatureRoute>
            }
          />
          <Route
            path="/music/collectors"
            element={
              <FeatureRoute feature="collectorPicks">
                <ExtraRoute category="music">
                  <Collectors />
                </ExtraRoute>
              </FeatureRoute>
            }
          />
          <Route
            path="/music/:id"
            element={
              <FeatureRoute feature="music">
                <ExtraRoute category="music">
                  <AlbumDetail />
                </ExtraRoute>
              </FeatureRoute>
            }
          />
          <Route
            path="/artist/:id"
            element={
              <FeatureRoute feature="music">
                <ExtraRoute category="music">
                  <Artist />
                </ExtraRoute>
              </FeatureRoute>
            }
          />
          <Route
            path="/comics"
            element={
              <FeatureRoute feature="comics">
                <ExtraRoute category="comic">
                  <Comics />
                </ExtraRoute>
              </FeatureRoute>
            }
          />
          <Route
            path="/comic/:id"
            element={
              <FeatureRoute feature="comics">
                <ExtraRoute category="comic">
                  <ComicDetail />
                </ExtraRoute>
              </FeatureRoute>
            }
          />
          <Route
            path="/magazines"
            element={
              <FeatureRoute feature="magazines">
                <ExtraRoute category="magazine">
                  <Magazines />
                </ExtraRoute>
              </FeatureRoute>
            }
          />
          <Route
            path="/magazine/:title"
            element={
              <FeatureRoute feature="magazines">
                <ExtraRoute category="magazine">
                  <MagazineDetail />
                </ExtraRoute>
              </FeatureRoute>
            }
          />
          <Route
            path="/games"
            element={
              <FeatureRoute feature="games">
                <ExtraRoute category="game">
                  <Games />
                </ExtraRoute>
              </FeatureRoute>
            }
          />
          <Route
            path="/games/discovery"
            element={
              <FeatureRoute feature="games">
                <Suspense
                  fallback={<RouteChunkLoading />}
                >
                  <ExtraRoute category="game">
                    <GameDiscovery />
                  </ExtraRoute>
                </Suspense>
              </FeatureRoute>
            }
          />
          <Route
            path="/software"
            element={
              <FeatureRoute feature="software">
                <ExtraRoute category="game">
                  <SoftwareBookmark />
                </ExtraRoute>
              </FeatureRoute>
            }
          />
          <Route
            path="/patches"
            element={
              <FeatureRoute feature="patches">
                <ExtraRoute category="game">
                  <Patches />
                </ExtraRoute>
              </FeatureRoute>
            }
          />
          <Route
            path="/patches/:id"
            element={
              <FeatureRoute feature="patches">
                <ExtraRoute category="game">
                  <PatchDetail />
                </ExtraRoute>
              </FeatureRoute>
            }
          />
          <Route
            path="/game-library"
            element={
              <FeatureRoute feature="games">
                <GameLibrary />
              </FeatureRoute>
            }
          />
          <Route
            path="/game/:category/:id"
            element={
              <FeatureRoute feature="games">
                <ExtraRoute category="game">
                  <GameDetail />
                </ExtraRoute>
              </FeatureRoute>
            }
          />
          <Route
            path="/sports"
            element={
              <FeatureRoute feature="sports">
                <ExtraRoute category="sports">
                  <Sports />
                </ExtraRoute>
              </FeatureRoute>
            }
          />
          <Route
            path="/sportarr/:id"
            element={
              <FeatureRoute feature="sports">
                <ExtraRoute category="sports">
                  <LeagueDetail />
                </ExtraRoute>
              </FeatureRoute>
            }
          />
          <Route
            path="/adult"
            element={
              <FeatureRoute feature="adult">
                <ExtraRoute category="adult">
                  <Adult />
                </ExtraRoute>
              </FeatureRoute>
            }
          />
          <Route
            path="/adult/:id"
            element={
              <FeatureRoute feature="adult">
                <ExtraRoute category="adult">
                  <SceneDetail />
                </ExtraRoute>
              </FeatureRoute>
            }
          />
          <Route
            path="/search"
            element={
              <FeatureRoute feature="search">
                <Search />
              </FeatureRoute>
            }
          />
          <Route path="/profile" element={<ProfileBookmark />} />
          <Route
            path="/profile/watchlist"
            element={<ProfileWatchlistBookmark />}
          />
          <Route
            path="/profile/settings/*"
            element={<ProfileSettingsBookmark />}
          />
          <Route
            path="/profile/advanced-theme"
            element={<AdvancedThemeBookmark />}
          />
          <Route path="/household/:id" element={<HouseholdProfile />} />
          <Route path="/users/:userId" element={<UserProfileBookmark />} />
          <Route
            path="/users/:requesterId/requests"
            element={<UserRequestsBookmark />}
          />
          <Route
            path="/users/:userId/watchlist"
            element={<UserWatchlistBookmark />}
          />
          <Route
            path="/users/:userId/settings/*"
            element={<UserSettingsBookmark />}
          />
          <Route
            path="/requests"
            element={
              <FeatureRoute feature="requests">
                <Requests />
              </FeatureRoute>
            }
          />
          <Route
            path="/book-series/requests"
            element={
              <FeatureRoute feature="requests">
                <Suspense
                  fallback={<RouteChunkLoading />}
                >
                  <MediaCategoryRoute categories={['ebook', 'audiobook']}>
                    <BookSeriesRequests />
                  </MediaCategoryRoute>
                </Suspense>
              </FeatureRoute>
            }
          />
          <Route
            path="/requests/status"
            element={
              <FeatureRoute feature="requests">
                <Requests />
              </FeatureRoute>
            }
          />
          <Route
            path="/requests/by-user/:requesterId"
            element={<UserRequestsBookmark />}
          />
          <Route
            path="/following"
            element={
              <FeatureRoute feature="following">
                <Following />
              </FeatureRoute>
            }
          />
          <Route
            path="/downloads"
            element={
              <FeatureRoute feature="downloads">
                <Suspense
                  fallback={<RouteChunkLoading />}
                >
                  <Downloads allowed={canManageDownloads(user.permissions)} />
                </Suspense>
              </FeatureRoute>
            }
          />
          <Route
            path="/indexer-search"
            element={
              <FeatureRoute feature="indexerSearch">
                <Suspense
                  fallback={<RouteChunkLoading />}
                >
                  <IndexerSearch allowed={canSearchIndexers(user.permissions)} />
                </Suspense>
              </FeatureRoute>
            }
          />
          <Route
            path="/issues/:issueId?"
            element={
              <FeatureRoute feature="issues">
                <Suspense
                  fallback={<RouteChunkLoading />}
                >
                  <Issues />
                </Suspense>
              </FeatureRoute>
            }
          />
          <Route
            path="/blocklist"
            element={
              <FeatureRoute feature="blocklist">
                <Suspense
                  fallback={<RouteChunkLoading />}
                >
                  <Blocklist />
                </Suspense>
              </FeatureRoute>
            }
          />
          <Route
            path="/collections/:kind/:id"
            element={
              <Suspense
                fallback={<div className="detail-loading" aria-busy="true" />}
              >
                <CuratedCollectionRoute />
              </Suspense>
            }
          />
          <Route
            path="/collection/:id"
            element={
              <Suspense
                fallback={<RouteChunkLoading />}
              >
                <CollectionDetail />
              </Suspense>
            }
          />
          <Route
            path="/watchlist"
            element={
              <FeatureRoute feature="watchlist">
                <Watchlist />
              </FeatureRoute>
            }
          />
          <Route
            path="/watchlist/discover"
            element={
              <FeatureRoute feature="watchlist">
                <Watchlist discover />
              </FeatureRoute>
            }
          />
          <Route path="/watchlist/user/:userId" element={<UserWatchlist />} />
          <Route
            path="/library"
            element={
              <FeatureRoute feature="myMedia">
                <Library />
              </FeatureRoute>
            }
          />
          <Route
            path="/library-sources"
            element={
              <FeatureRoute feature="myMedia">
                <LibrarySources />
              </FeatureRoute>
            }
          />
          <Route
            path="/my-books"
            element={
              <FeatureRoute feature="myMedia">
                <MyBooks />
              </FeatureRoute>
            }
          />
          <Route
            path="/recordings"
            element={
              <FeatureRoute feature="recordings">
                <Suspense
                  fallback={<div className="detail-loading" aria-busy="true" />}
                >
                  <Recordings />
                </Suspense>
              </FeatureRoute>
            }
          />
          <Route
            path="/watch-sessions/:id?"
            element={
              <FeatureRoute feature="watchSessions">
                <Suspense
                  fallback={<RouteChunkLoading />}
                >
                  <WatchSessions />
                </Suspense>
              </FeatureRoute>
            }
          />
          <Route
            path="/calendar"
            element={
              <FeatureRoute feature="calendar">
                <Calendar />
              </FeatureRoute>
            }
          />
          <Route
            path="/swipe"
            element={
              <FeatureRoute feature="swipe">
                <Suspense
                  fallback={<RouteChunkLoading />}
                >
                  <Swipe />
                </Suspense>
              </FeatureRoute>
            }
          />
          <Route
            path="/soon"
            element={
              <FeatureRoute feature="comingSoon">
                <MediaCategoryRoute categories={['movie', 'tv']}>
                  <Soon />
                </MediaCategoryRoute>
              </FeatureRoute>
            }
          />
          <Route path="/me" element={<Me />} />
          <Route
            path="/me/account"
            element={
              <Suspense
                fallback={<RouteChunkLoading />}
              >
                <AccountSettings />
              </Suspense>
            }
          />
          <Route
            path="/me/account/client-tokens"
            element={
              <Suspense
                fallback={<RouteChunkLoading />}
              >
                <ClientTokens />
              </Suspense>
            }
          />
          <Route
            path="/me/account/linked-accounts"
            element={
              <Suspense
                fallback={<RouteChunkLoading />}
              >
                <LinkedAccounts />
              </Suspense>
            }
          />
          <Route
            path="/me/account/tv-requests"
            element={
              <Suspense
                fallback={<RouteChunkLoading />}
              >
                <TvRequestSettings />
              </Suspense>
            }
          />
          <Route
            path="/me/account/notifications"
            element={
              <Suspense
                fallback={<RouteChunkLoading />}
              >
                <NotificationSettings />
              </Suspense>
            }
          />
          <Route
            path="/admin"
            element={
              isAdministrator(user.permissions) ? (
                <AdminLayout>
                  <AdminHome />
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/admin/library-sources"
            element={
              isAdministrator(user.permissions) ? (
                <AdminLayout>
                  <ManageLibrarySources />
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/admin/section/:sectionKey"
            element={
              isAdministrator(user.permissions) ? (
                <AdminLayout>
                  <Suspense fallback={<RouteChunkLoading />}>
                    <AdminSectionPage />
                  </Suspense>
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/admin/age-rating"
            element={
              isAdministrator(user.permissions) ? (
                <AdminLayout>
                  <Suspense fallback={<RouteChunkLoading />}>
                    <AdminAgeRating />
                  </Suspense>
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/admin/ai"
            element={
              isAdministrator(user.permissions) ? (
                <AdminLayout>
                  <Suspense fallback={<RouteChunkLoading />}>
                    <AdminAiProvider />
                  </Suspense>
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/admin/request-limits"
            element={
              isAdministrator(user.permissions) ? (
                <AdminLayout>
                  <Suspense fallback={<RouteChunkLoading />}>
                    <AdminRequestLimits />
                  </Suspense>
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/admin/override-rules"
            element={
              isAdministrator(user.permissions) ? (
                <AdminLayout>
                  <Suspense
                    fallback={<RouteChunkLoading />}
                  >
                    <AdminOverrideRules />
                  </Suspense>
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/admin/logs"
            element={
              isAdministrator(user.permissions) ? (
                <AdminLayout>
                  <Suspense
                    fallback={<RouteChunkLoading />}
                  >
                    <AdminLogs />
                  </Suspense>
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/admin/jobs"
            element={
              isAdministrator(user.permissions) ? (
                <AdminLayout>
                  <Suspense
                    fallback={<RouteChunkLoading />}
                  >
                    <AdminJobs />
                  </Suspense>
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/admin/caches"
            element={
              isAdministrator(user.permissions) ? (
                <AdminLayout>
                  <Suspense
                    fallback={<RouteChunkLoading />}
                  >
                    <AdminCaches />
                  </Suspense>
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/admin/categories"
            element={
              isAdministrator(user.permissions) ? (
                <AdminLayout>
                  <Suspense
                    fallback={<RouteChunkLoading />}
                  >
                    <AdminCategories />
                  </Suspense>
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/admin/general"
            element={
              isAdministrator(user.permissions) ? (
                <AdminLayout>
                  <Suspense
                    fallback={<RouteChunkLoading />}
                  >
                    <AdminGeneral />
                  </Suspense>
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/admin/requests"
            element={
              isAdministrator(user.permissions) ? (
                <AdminLayout>
                  <Suspense
                    fallback={<RouteChunkLoading />}
                  >
                    <AdminRequestDefaults />
                  </Suspense>
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/admin/network"
            element={
              isAdministrator(user.permissions) ? (
                <AdminLayout>
                  <Suspense
                    fallback={<RouteChunkLoading />}
                  >
                    <AdminNetwork />
                  </Suspense>
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/admin/connection-hosts"
            element={
              isAdministrator(user.permissions) ? (
                <AdminLayout>
                  <Suspense
                    fallback={<RouteChunkLoading />}
                  >
                    <AdminConnectionHosts />
                  </Suspense>
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/admin/prowlarr"
            element={
              isAdministrator(user.permissions) ? (
                <AdminLayout>
                  <Suspense
                    fallback={<RouteChunkLoading />}
                  >
                    <AdminProwlarr />
                  </Suspense>
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/admin/radarr"
            element={
              isAdministrator(user.permissions) ? (
                <AdminLayout>
                  <Suspense
                    fallback={<RouteChunkLoading />}
                  >
                    <AdminServarr key="radarr" provider="radarr" />
                  </Suspense>
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/admin/sonarr"
            element={
              isAdministrator(user.permissions) ? (
                <AdminLayout>
                  <Suspense
                    fallback={<RouteChunkLoading />}
                  >
                    <AdminServarr key="sonarr" provider="sonarr" />
                  </Suspense>
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/admin/lidarr"
            element={
              isAdministrator(user.permissions) ? (
                <AdminLayout>
                  <Suspense
                    fallback={<RouteChunkLoading />}
                  >
                    <AdminServarr key="lidarr" provider="lidarr" />
                  </Suspense>
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/admin/aurral"
            element={
              isAdministrator(user.permissions) ? (
                <AdminLayout>
                  <Suspense
                    fallback={<RouteChunkLoading />}
                  >
                    <AdminServarr key="aurral" provider="aurral" />
                  </Suspense>
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/admin/readarr"
            element={
              isAdministrator(user.permissions) ? (
                <AdminLayout>
                  <Suspense
                    fallback={<RouteChunkLoading />}
                  >
                    <AdminServarr key="readarr" provider="readarr" />
                  </Suspense>
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/admin/lazylibrarian"
            element={
              isAdministrator(user.permissions) ? (
                <AdminLayout>
                  <Suspense
                    fallback={<RouteChunkLoading />}
                  >
                    <AdminServarr key="lazylibrarian" provider="lazylibrarian" />
                  </Suspense>
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/admin/mylar"
            element={
              isAdministrator(user.permissions) ? (
                <AdminLayout>
                  <Suspense
                    fallback={<RouteChunkLoading />}
                  >
                    <AdminServarr key="mylar" provider="mylar" />
                  </Suspense>
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/admin/kapowarr"
            element={
              isAdministrator(user.permissions) ? (
                <AdminLayout>
                  <Suspense
                    fallback={<RouteChunkLoading />}
                  >
                    <AdminServarr key="kapowarr" provider="kapowarr" />
                  </Suspense>
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/admin/backissue"
            element={
              isAdministrator(user.permissions) ? (
                <AdminLayout>
                  <Suspense
                    fallback={<RouteChunkLoading />}
                  >
                    <AdminServarr key="backissue" provider="backissue" />
                  </Suspense>
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/admin/sportarr"
            element={
              isAdministrator(user.permissions) ? (
                <AdminLayout>
                  <Suspense
                    fallback={<RouteChunkLoading />}
                  >
                    <AdminServarr key="sportarr" provider="sportarr" />
                  </Suspense>
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/admin/soulseek"
            element={
              isAdministrator(user.permissions) ? (
                <AdminLayout>
                  <Suspense
                    fallback={<RouteChunkLoading />}
                  >
                    <AdminRequestService key="slskdn" provider="slskdn" />
                  </Suspense>
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/admin/reader-delivery"
            element={
              isAdministrator(user.permissions) ? (
                <AdminLayout>
                  <Suspense
                    fallback={<RouteChunkLoading />}
                  >
                    <AdminReaderDelivery />
                  </Suspense>
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/admin/software-acquisition"
            element={
              isAdministrator(user.permissions) ? (
                <AdminLayout>
                  <Suspense
                    fallback={<RouteChunkLoading />}
                  >
                    <AdminSoftwareAcquisition />
                  </Suspense>
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/admin/tunerr"
            element={
              isAdministrator(user.permissions) ? (
                <AdminLayout>
                  <Suspense
                    fallback={<RouteChunkLoading />}
                  >
                    <AdminTunerr />
                  </Suspense>
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/admin/recognition"
            element={
              isAdministrator(user.permissions) ? (
                <AdminLayout>
                  <Suspense
                    fallback={<RouteChunkLoading />}
                  >
                    <AdminRecognition />
                  </Suspense>
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/admin/swipe"
            element={
              isAdministrator(user.permissions) ? (
                <AdminLayout>
                  <Suspense
                    fallback={<RouteChunkLoading />}
                  >
                    <AdminSwipe />
                  </Suspense>
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/admin/download-clients"
            element={
              isAdministrator(user.permissions) ? (
                <AdminLayout>
                  <Suspense
                    fallback={<RouteChunkLoading />}
                  >
                    <AdminDownloadClients />
                  </Suspense>
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/admin/readmeabook"
            element={
              isAdministrator(user.permissions) ? (
                <AdminLayout>
                  <Suspense
                    fallback={<RouteChunkLoading />}
                  >
                    <AdminRequestService
                      key="readmeabook"
                      provider="readmeabook"
                    />
                  </Suspense>
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/admin/navidrome"
            element={
              isAdministrator(user.permissions) ? (
                <AdminLayout>
                  <Suspense
                    fallback={<RouteChunkLoading />}
                  >
                    <AdminUrlConnection key="navidrome" provider="navidrome" />
                  </Suspense>
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/admin/jellystat"
            element={
              isAdministrator(user.permissions) ? (
                <AdminLayout>
                  <Suspense
                    fallback={<RouteChunkLoading />}
                  >
                    <AdminUrlConnection key="jellystat" provider="jellystat" />
                  </Suspense>
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/admin/audiobookshelf"
            element={
              isAdministrator(user.permissions) ? (
                <AdminLayout>
                  <Suspense
                    fallback={<RouteChunkLoading />}
                  >
                    <AdminReaders
                      key="audiobookshelf"
                      provider="audiobookshelf"
                    />
                  </Suspense>
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/admin/kavita"
            element={
              isAdministrator(user.permissions) ? (
                <AdminLayout>
                  <Suspense
                    fallback={<RouteChunkLoading />}
                  >
                    <AdminReaders key="kavita" provider="kavita" />
                  </Suspense>
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/admin/whisparr"
            element={
              isAdministrator(user.permissions) ? (
                <AdminLayout>
                  <Suspense
                    fallback={<RouteChunkLoading />}
                  >
                    <AdminServarr key="whisparr" provider="whisparr" />
                  </Suspense>
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/admin/discovery"
            element={
              isAdministrator(user.permissions) ? (
                <AdminLayout>
                  <Suspense
                    fallback={<RouteChunkLoading />}
                  >
                    <AdminDiscovery />
                  </Suspense>
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/admin/metadata"
            element={
              isAdministrator(user.permissions) ? (
                <AdminLayout>
                  <Suspense
                    fallback={<RouteChunkLoading />}
                  >
                    <AdminMetadata />
                  </Suspense>
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/admin/media-libraries"
            element={
              isAdministrator(user.permissions) ? (
                <AdminLayout>
                  <Suspense
                    fallback={<RouteChunkLoading />}
                  >
                    <AdminMediaLibraries />
                  </Suspense>
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/admin/notifications/:channel?"
            element={
              isAdministrator(user.permissions) ? (
                <AdminLayout>
                  <Suspense
                    fallback={<RouteChunkLoading />}
                  >
                    <AdminNotifications />
                  </Suspense>
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/admin/library-migration"
            element={
              isAdministrator(user.permissions) ? (
                <AdminLayout>
                  <Suspense
                    fallback={<RouteChunkLoading />}
                  >
                    <AdminLibraryMigration />
                  </Suspense>
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/admin/about"
            element={
              isAdministrator(user.permissions) ? (
                <AdminLayout>
                  <Suspense
                    fallback={<RouteChunkLoading />}
                  >
                    <AdminAbout />
                  </Suspense>
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/admin/users/:userId?/:panel?"
            element={
              (user.permissions & (2 | 8)) !== 0 ? (
                <AdminLayout>
                  <Suspense
                    fallback={<RouteChunkLoading />}
                  >
                    <AdminUsers />
                  </Suspense>
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/admin/lumen"
            element={
              isAdministrator(user.permissions) ? (
                <AdminLayout>
                  <Suspense fallback={<RouteChunkLoading />}>
                    <LumenSettings />
                  </Suspense>
                </AdminLayout>
              ) : (
                <AdminOnly />
              )
            }
          />
          <Route
            path="/me/lumen"
            element={<Navigate to="/admin/lumen" replace />}
          />
          <Route path="*" element={<Placeholder title="Page not found" />} />
        </Routes>
        </Suspense>
      </PageBoundary>
      </Shell>
    </LumenLocaleProvider>
  );
}

// Remove obsolete native offline caches only in the companion deployment.
if (!embedded && 'caches' in window) {
  caches
    .keys()
    .then((keys) =>
      keys
        .filter((k) => k.startsWith('seerrng'))
        .forEach((k) => caches.delete(k))
    )
    .catch(() => {});
}

if ('serviceWorker' in navigator) {
  void navigator.serviceWorker
    .register(`${import.meta.env.BASE_URL}share-worker.js`, {
      scope: import.meta.env.BASE_URL,
    })
    .catch(() => {});
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter basename={import.meta.env.BASE_URL}>
      <MediaServerProvider>
        <AuthProvider>
          <PrefsProvider>
            <ToastProvider>
              <Suspense fallback={<div className="boot" aria-busy="true" />}>
                <App />
              </Suspense>
            </ToastProvider>
          </PrefsProvider>
        </AuthProvider>
      </MediaServerProvider>
    </BrowserRouter>
  </StrictMode>
);
