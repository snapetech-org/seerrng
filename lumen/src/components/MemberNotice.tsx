import { Link } from 'react-router-dom';
import { useLumenLocale } from '../i18n';
import { Avatar } from './Shell';

// What members see instead of a page they cannot use: plain words, a way back,
// and nothing about servers, settings or the full SeerrNG interface.

/** An administrator page opened by someone who isn't an administrator. */
export function AdminOnly() {
  const { t } = useLumenLocale();
  return (
    <>
      <header className="ph">
        <div className="ph-row">
          <div>
            <h1>
              {t('lumen.member.adminOnlyTitle', 'This page is for admins')}
            </h1>
          </div>
          <Avatar className="avatar ph-only-avatar" />
        </div>
      </header>
      <div className="empty" data-testid="admin-only">
        <b>{t('lumen.member.adminOnlyTitle', 'This page is for admins')}</b>
        <p>
          {t(
            'lumen.member.adminOnlyBody',
            'Only your admin can open it. Everything you can use is in Discover, Search, Requests and You.'
          )}
        </p>
        <div className="toolbar" style={{ justifyContent: 'center' }}>
          <Link className="btn btn-tonal btn-sm" to="/">
            {t('lumen.category.backDiscover', 'Back to Discover')}
          </Link>
          <Link className="btn btn-quiet btn-sm" to="/me">
            {t('components.Layout.Sidebar.you', 'You')}
          </Link>
        </div>
      </div>
    </>
  );
}

/** A member feature this account doesn't have (Issues, Track Requests without music). */
export function NotOnYourAccount() {
  const { t } = useLumenLocale();
  return (
    <div className="empty" data-testid="not-on-account">
      <p>
        {t(
          'lumen.member.notOnAccount',
          'This isn’t available on your account. Ask your admin.'
        )}
      </p>
      <Link to="/" style={{ color: 'var(--accent)' }}>
        {t('lumen.category.backDiscover', 'Back to Discover')}
      </Link>
    </div>
  );
}

/** A feature or category this server doesn't offer, as a member reads it. */
export function NotAvailableHere({ title }: { title?: string }) {
  const { t } = useLumenLocale();
  return (
    <div className="empty" data-testid="not-available">
      {title && <b>{title}</b>}
      <p>
        {t(
          'lumen.member.notAvailable',
          'This isn’t available on this server. Ask your admin.'
        )}
      </p>
      <Link to="/" style={{ color: 'var(--accent)' }}>
        {t('lumen.category.backDiscover', 'Back to Discover')}
      </Link>
    </div>
  );
}
