import EmbyLogo from '@app/assets/services/emby-icon-only.svg';
import JellyfinLogo from '@app/assets/services/jellyfin-icon.svg';
import PlexLogo from '@app/assets/services/plex.svg';
import ApiMessageText from '@app/components/Common/ApiMessageText';
import Button from '@app/components/Common/Button';
import ButtonWithLoader from '@app/components/Common/ButtonWithLoader';
import ImageFader from '@app/components/Common/ImageFader';
import PageTitle from '@app/components/Common/PageTitle';
import LanguagePicker from '@app/components/Layout/LanguagePicker';
import JellyfinLogin from '@app/components/Login/JellyfinLogin';
import LocalLogin from '@app/components/Login/LocalLogin';
import OidcLoginButton from '@app/components/Login/OidcLoginButton';
import PlexLoginButton from '@app/components/Login/PlexLoginButton';
import TransportSecurityNotice from '@app/components/TransportSecurityNotice';
import useNativeBranding from '@app/hooks/useNativeBranding';
import useSettings from '@app/hooks/useSettings';
import { useUser } from '@app/hooks/useUser';
import defineMessages from '@app/utils/defineMessages';
import { getSafeReturnPath } from '@app/utils/loginReturn';
import versionedAsset from '@app/utils/versionedAsset';
import { captureWatchSessionInviteTokenFromHash } from '@app/utils/watchSessionInvite';
import { Transition } from '@headlessui/react';
import { XCircleIcon } from '@heroicons/react/24/solid';
import { MediaServerType, ServerType } from '@server/constants/server';
import axios from 'axios';
import { useRouter } from 'next/dist/client/router';
import Image from 'next/image';
import { useEffect, useRef, useState, type JSX } from 'react';
import { useIntl } from 'react-intl';
import { CSSTransition, SwitchTransition } from 'react-transition-group';
import useSWR from 'swr';

const messages = defineMessages('components.Login', {
  signinFailed: 'Unable to complete sign-in.',
  sessionMissing:
    'Sign-in succeeded, but the browser session could not be established.',
  loginLinkFailed: 'Unable to use this sign-in link.',
  plexSessionMissing:
    'Plex sign-in succeeded, but Seerr could not establish a browser session. Check that you are using the HTTPS URL or that direct HTTP session cookies are enabled.',
  plexSigninFailed: 'Unable to complete Plex sign-in.',
  signin: 'Sign In',
  signinheader: 'Sign in to continue',
  signinwithplex: 'Use your Plex account',
  signinwithjellyfin: 'Use your {mediaServerName} account',
  signinwithoverseerr: 'Use your {applicationTitle} account',
  loginLinkTitle: 'Sign in with a one-time link',
  loginLinkHelp:
    'Use this only if you expected a link from your administrator.',
  loginLinkContinue: 'Continue with sign-in link',
  loginLinkUsing: 'Signing in…',
  orsigninwith: 'Or sign in with',
  movie: 'Movie',
  series: 'Series',
});

export type LoginBackdrop = {
  path: string;
  title: string;
  mediaType: 'movie' | 'tv';
  year?: string;
};

const Login = ({
  initialBackdrops,
}: {
  initialBackdrops?: LoginBackdrop[];
}) => {
  const intl = useIntl();
  // Keep error copy current without restarting an in-flight Plex sign-in.
  const intlRef = useRef(intl);
  intlRef.current = intl;
  const router = useRouter();
  const settings = useSettings();
  const { logo: brandLogo, icon: brandIcon } = useNativeBranding();
  const { user, revalidate } = useUser();

  const [error, setError] = useState('');
  const [isProcessing, setProcessing] = useState(false);
  const [authToken, setAuthToken] = useState<string | undefined>(undefined);
  const [transportReady, setTransportReady] = useState(false);
  const [loginLinkToken, setLoginLinkToken] = useState<string>();
  const [loginLinkProcessing, setLoginLinkProcessing] = useState(false);
  const [preferMediaServer, setPreferMediaServer] = useState(true);
  const mediaServerLogin =
    settings.currentSettings.mediaServerLogin && preferMediaServer;

  useEffect(() => {
    if (!router.isReady) return;
    const requestedReturnTo = getSafeReturnPath(
      Array.isArray(router.query.returnTo)
        ? router.query.returnTo[0]
        : router.query.returnTo
    );
    if (
      requestedReturnTo &&
      requestedReturnTo.split(/[?#]/, 1)[0] === '/watch-sessions/join'
    ) {
      captureWatchSessionInviteTokenFromHash();
    }
    const params = new URLSearchParams(window.location.hash.slice(1));
    const token = params.get('loginToken');
    if (token && /^[A-Za-z0-9_-]{43}$/.test(token)) {
      setLoginLinkToken(token);
    }
    if (params.has('loginToken')) {
      window.history.replaceState(
        window.history.state,
        '',
        `${window.location.pathname}${window.location.search}`
      );
    }
  }, [router.isReady, router.query.returnTo]);

  const handleGeneratedLoginLink = async () => {
    if (!loginLinkToken) return;
    setLoginLinkProcessing(true);
    setError('');
    try {
      const response = await axios.post('/api/v1/auth/login-link', {
        token: loginLinkToken,
      });
      if (!response.data?.id)
        throw new Error(intl.formatMessage(messages.signinFailed));
      const authenticatedUser = await revalidate();
      if (!authenticatedUser) {
        throw new Error(intl.formatMessage(messages.sessionMissing));
      }
    } catch (caught) {
      setError(
        axios.isAxiosError(caught) &&
          typeof caught.response?.data?.message === 'string'
          ? caught.response.data.message
          : caught instanceof Error
            ? caught.message
            : intl.formatMessage(messages.loginLinkFailed)
      );
      setLoginLinkToken(undefined);
    } finally {
      setLoginLinkProcessing(false);
    }
  };

  // Effect that is triggered when the `authToken` comes back from the Plex OAuth
  // We take the token and attempt to sign in. If we get a success message, we will
  // ask swr to revalidate the user which _should_ come back with a valid user.
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const login = async () => {
      setProcessing(true);
      try {
        const response = await axios.post(
          '/api/v1/auth/plex',
          { authToken },
          { signal: controller.signal }
        );

        if (active) {
          if (!response.data?.id) {
            throw new Error(
              intlRef.current.formatMessage(messages.plexSigninFailed)
            );
          }

          const authenticatedUser = await revalidate();
          if (!authenticatedUser) {
            throw new Error(
              intlRef.current.formatMessage(messages.plexSessionMissing)
            );
          }
        }
      } catch (e) {
        if (active && !axios.isCancel(e)) {
          const message = axios.isAxiosError(e)
            ? e.response?.data?.message
            : e instanceof Error
              ? e.message
              : undefined;
          setError(
            message || intlRef.current.formatMessage(messages.plexSigninFailed)
          );
        }
      } finally {
        if (active) {
          setAuthToken(undefined);
          setProcessing(false);
        }
      }
    };
    if (authToken) {
      void login();
    }

    return () => {
      active = false;
      controller.abort();
    };
  }, [authToken, revalidate]);

  // Effect that is triggered whenever `useUser`'s user changes. If we get a new
  // valid user, we redirect the user to the home page as the login was successful.
  useEffect(() => {
    if (user && router.isReady) {
      const requested = getSafeReturnPath(
        Array.isArray(router.query.returnTo)
          ? router.query.returnTo[0]
          : router.query.returnTo
      );
      // The browser carries a fragment through the sign-in redirect; restore it
      // only when the saved destination does not already have one.
      const withFragment =
        requested && !requested.includes('#')
          ? getSafeReturnPath(`${requested}${window.location.hash}`)
          : undefined;
      // A new document cannot reuse another account's SWR responses.
      window.location.assign(withFragment ?? requested ?? '/');
    }
  }, [user, router]);

  const { data: backdrops } = useSWR<LoginBackdrop[]>('/api/v1/backdrops', {
    fallbackData: initialBackdrops,
    revalidateOnMount: !initialBackdrops,
    refreshInterval: 0,
    refreshWhenHidden: false,
    revalidateOnFocus: false,
  });

  const mediaServerName =
    settings.currentSettings.mediaServerType === MediaServerType.PLEX
      ? ServerType.PLEX
      : settings.currentSettings.mediaServerType === MediaServerType.JELLYFIN
        ? ServerType.JELLYFIN
        : settings.currentSettings.mediaServerType === MediaServerType.EMBY
          ? ServerType.EMBY
          : undefined;

  const MediaServerLogo =
    settings.currentSettings.mediaServerType === MediaServerType.PLEX
      ? PlexLogo
      : settings.currentSettings.mediaServerType === MediaServerType.JELLYFIN
        ? JellyfinLogo
        : settings.currentSettings.mediaServerType === MediaServerType.EMBY
          ? EmbyLogo
          : undefined;

  const isJellyfin =
    settings.currentSettings.mediaServerType === MediaServerType.JELLYFIN ||
    settings.currentSettings.mediaServerType === MediaServerType.EMBY;
  const mediaServerLoginRef = useRef<HTMLDivElement>(null);
  const localLoginRef = useRef<HTMLDivElement>(null);
  const loginRef = preferMediaServer ? mediaServerLoginRef : localLoginRef;

  const loginFormVisible =
    (isJellyfin && settings.currentSettings.mediaServerLogin) ||
    settings.currentSettings.localLogin;
  const additionalLoginOptions = [
    settings.currentSettings.mediaServerLogin &&
      (settings.currentSettings.mediaServerType === MediaServerType.PLEX ? (
        <PlexLoginButton
          key="plex"
          isProcessing={isProcessing}
          onAuthToken={(authToken) => setAuthToken(authToken)}
          onError={setError}
          large={!isJellyfin && !settings.currentSettings.localLogin}
        />
      ) : (
        settings.currentSettings.localLogin &&
        (mediaServerLogin ? (
          <ButtonWithLoader
            key="seerr"
            data-testid="seerr-login-button"
            className="min-w-0 flex-grow"
            onClick={() => setPreferMediaServer(false)}
          >
            <Image
              src={brandIcon ?? versionedAsset('/os_icon.svg')}
              alt=""
              width={20}
              height={20}
              unoptimized
              className="me-2 h-5"
            />
            <span>{settings.currentSettings.applicationTitle}</span>
          </ButtonWithLoader>
        ) : (
          <ButtonWithLoader
            key="mediaserver"
            data-testid="mediaserver-login-button"
            className="min-w-0 flex-grow"
            onClick={() => setPreferMediaServer(true)}
          >
            <MediaServerLogo />
            <span>{mediaServerName}</span>
          </ButtonWithLoader>
        ))
      )),
    isJellyfin && settings.currentSettings.plexLoginWithOtherMediaServer && (
      <PlexLoginButton
        key="plex-alongside"
        isProcessing={isProcessing}
        onAuthToken={(authToken) => setAuthToken(authToken)}
        onError={setError}
      />
    ),
    ...settings.currentSettings.openIdProviders.map((provider) => (
      <OidcLoginButton
        key={provider.slug}
        provider={provider}
        onError={setError}
      />
    )),
  ].filter((o): o is JSX.Element => !!o);

  return (
    <div className="auth-login-page relative flex min-h-screen flex-col bg-gray-900">
      <PageTitle title={intl.formatMessage(messages.signin)} />
      <ImageFader
        backgroundImages={
          backdrops?.map(
            (backdrop) => `https://image.tmdb.org/t/p/original${backdrop.path}`
          ) ?? []
        }
        backgroundTitles={
          backdrops?.map(
            (backdrop) =>
              intl.formatMessage(
                backdrop.mediaType === 'tv' ? messages.series : messages.movie
              ) +
              ': ' +
              backdrop.title +
              (backdrop.year ? ' (' + backdrop.year + ')' : '')
          ) ?? []
        }
      />
      <div className="absolute end-4 top-4 z-50">
        <LanguagePicker />
      </div>
      <div className="auth-login-brand relative z-40 flex flex-col items-center px-4 sm:mx-auto sm:w-full sm:max-w-md">
        <div className="relative h-48 w-full max-w-full drop-shadow-[0_2px_8px_rgba(15,23,42,0.65)]">
          <Image
            src={brandLogo ?? versionedAsset('/logo_stacked.svg')}
            unoptimized={!!brandLogo}
            alt={settings.currentSettings.applicationTitle || 'SeerrNG'}
            fill
            priority
            fetchPriority="high"
            className="object-contain"
          />
        </div>
      </div>
      <div className="relative z-50 mt-4 sm:mx-auto sm:w-full sm:max-w-md">
        <TransportSecurityNotice onReadinessChange={setTransportReady} />
      </div>
      <div className="auth-login-form relative z-50 sm:mx-auto sm:w-full sm:max-w-md">
        <div className="auth-frosted-surface app-card-main refreshed-card-surface overflow-hidden rounded-xl border border-gray-700 shadow-lg shadow-gray-950/20">
          <>
            <Transition
              as="div"
              show={!!error}
              enter="transition-opacity duration-300"
              enterFrom="opacity-0"
              enterTo="opacity-100"
              leave="transition-opacity duration-300"
              leaveFrom="opacity-100"
              leaveTo="opacity-0"
            >
              <div
                className="bg-red-600 p-4"
                role="alert"
                aria-live="assertive"
              >
                <div className="flex">
                  <div className="flex-shrink-0">
                    <XCircleIcon className="h-5 w-5 text-red-300" />
                  </div>
                  <div className="ms-3">
                    <h3 className="text-sm font-medium text-red-300">
                      {<ApiMessageText>{error}</ApiMessageText>}
                    </h3>
                  </div>
                </div>
              </div>
            </Transition>
            <div className="px-10 py-8">
              {transportReady && loginLinkToken && (
                <div className="mb-6">
                  <h2 className="refreshed-detail-text mb-2 text-center text-lg font-bold">
                    {intl.formatMessage(messages.loginLinkTitle)}
                  </h2>
                  <p className="refreshed-detail-text-muted mb-4 text-center text-sm">
                    {intl.formatMessage(messages.loginLinkHelp)}
                  </p>
                  <Button
                    buttonType="primary"
                    type="button"
                    className="w-full"
                    disabled={loginLinkProcessing}
                    onClick={() => void handleGeneratedLoginLink()}
                  >
                    {intl.formatMessage(
                      loginLinkProcessing
                        ? messages.loginLinkUsing
                        : messages.loginLinkContinue
                    )}
                  </Button>
                </div>
              )}
              {transportReady && loginFormVisible && (
                <SwitchTransition mode="out-in">
                  <CSSTransition
                    key={preferMediaServer ? 'ms' : 'local'}
                    nodeRef={loginRef}
                    timeout={{ enter: 300, exit: 150 }}
                    onEntered={() => {
                      document
                        .querySelector<HTMLInputElement>('#email, #username')
                        ?.focus();
                    }}
                    classNames={{
                      enter: 'opacity-0',
                      enterActive:
                        'transition-opacity duration-300 opacity-100',
                      exit: 'opacity-100',
                      exitActive: 'transition-opacity duration-150 opacity-0',
                    }}
                  >
                    <div ref={loginRef} className="button-container">
                      {isJellyfin &&
                      (mediaServerLogin ||
                        !settings.currentSettings.localLogin) ? (
                        <JellyfinLogin
                          serverType={settings.currentSettings.mediaServerType}
                          revalidate={revalidate}
                        />
                      ) : (
                        settings.currentSettings.localLogin && (
                          <LocalLogin revalidate={revalidate} />
                        )
                      )}
                    </div>
                  </CSSTransition>
                </SwitchTransition>
              )}

              {transportReady &&
                additionalLoginOptions.length > 0 &&
                (loginFormVisible ? (
                  <div className="flex items-center py-5">
                    <div className="flex-grow border-t border-gray-600" />
                    <span className="refreshed-detail-text-muted mx-2 flex-shrink text-sm">
                      {intl.formatMessage(messages.orsigninwith)}
                    </span>
                    <div className="flex-grow border-t border-gray-600" />
                  </div>
                ) : (
                  <h2 className="refreshed-detail-text mb-6 text-center text-lg font-bold">
                    {intl.formatMessage(messages.signinheader)}
                  </h2>
                ))}

              {transportReady && (
                <div
                  className={`flex w-full flex-wrap gap-2 ${
                    !loginFormVisible ? 'flex-col' : ''
                  }`}
                >
                  {additionalLoginOptions}
                </div>
              )}
            </div>
          </>
        </div>
      </div>
    </div>
  );
};

export default Login;
