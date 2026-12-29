import ThemePicker from '@app/components/Layout/ThemePicker';
import { useTheme } from '@app/context/ThemeContext';
import useNativeBranding from '@app/hooks/useNativeBranding';
import useSettings from '@app/hooks/useSettings';
import { useUser } from '@app/hooks/useUser';
import versionedAsset from '@app/utils/versionedAsset';
import {
  ChevronLeftIcon,
  MoonIcon,
  SunIcon,
} from '@heroicons/react/24/outline';
import type { QuotaResponse } from '@server/interfaces/api/userInterfaces';
import Image from 'next/image';
import Link from 'next/link';
import { useIntl } from 'react-intl';
import useSWR from 'swr';
import messages from './messages';

export function PersiusBrand() {
  const { logo, icon } = useNativeBranding();
  const { currentSettings } = useSettings();

  return (
    <Link href="/" className="persius-brand">
      {logo ? (
        <Image
          className="persius-brand-logo"
          src={logo}
          alt={currentSettings.applicationTitle}
          width={180}
          height={30}
          unoptimized
        />
      ) : (
        <>
          <Image
            src={icon ?? versionedAsset('/os_icon.svg')}
            alt=""
            width={30}
            height={30}
            unoptimized
          />
          <strong>SeerrNG</strong>
        </>
      )}
    </Link>
  );
}

export function PersiusAccountLabel() {
  const { user } = useUser();
  const intl = useIntl();
  const { data } = useSWR<QuotaResponse>(
    user ? `/api/v1/user/${user.id}/quota` : null
  );
  return (
    <span className="persius-account-label">
      <strong>{user?.displayName}</strong>
      {data &&
        (data.movie?.limit ?? 0) > 0 &&
        data.movie?.remaining !== undefined && (
          <small>
            {intl.formatMessage(messages.movieQuota, {
              count: data.movie.remaining,
            })}
          </small>
        )}
    </span>
  );
}

export function PersiusDock() {
  const { mode, toggleMode } = useTheme();
  const intl = useIntl();
  return (
    <aside
      className="persius-dock"
      aria-label={intl.formatMessage(messages.appearance)}
    >
      <div className="persius-dock-picker">
        <ThemePicker triggerIcon={<ChevronLeftIcon aria-hidden="true" />} />
      </div>
      <button
        type="button"
        onClick={toggleMode}
        aria-label={intl.formatMessage(messages.toggleMode)}
      >
        {mode === 'dark' ? (
          <SunIcon aria-hidden="true" />
        ) : (
          <MoonIcon aria-hidden="true" />
        )}
      </button>
    </aside>
  );
}
