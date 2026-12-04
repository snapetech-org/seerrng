import { type ReactNode, useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { isAdministrator, useAuth } from '../auth';
import { useLumenLocale } from '../i18n';
import { Icon } from '../icons';
import {
  ADMIN_RAIL_SECTIONS,
  getAdminSection,
  resolveAdminSection,
} from '../settings/adminNavigation';
import { SettingsSearch } from './SettingsSearch';

function isCurrentPage(pathname: string, itemPath: string): boolean {
  const [itemRoute] = itemPath.split(/[?#]/);
  if (itemRoute === '/admin')
    return pathname === '/admin' && !itemPath.includes('#');
  if (itemRoute === '/admin/users') {
    return pathname === '/admin/users' || pathname.startsWith('/admin/users/');
  }
  if (itemRoute === '/admin/notifications') {
    return (
      pathname === '/admin/notifications' ||
      pathname.startsWith('/admin/notifications/')
    );
  }
  return pathname === itemRoute;
}

export function AdminLayout({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { t } = useLumenLocale();
  const { pathname, hash } = useLocation();
  const isAdmin = isAdministrator(user?.permissions);
  const overview = /^\/admin\/?$/.test(pathname);
  const activeSlug = resolveAdminSection(pathname);
  const activeSection = getAdminSection(activeSlug);
  const [phoneMenuOpen, setPhoneMenuOpen] = useState(false);
  // a jump from the drawer (a section, a page or a search result) closes it
  useEffect(() => setPhoneMenuOpen(false), [pathname, hash]);

  if (!isAdmin) {
    return <div className="admin-main admin-main-single">{children}</div>;
  }

  return (
    <div className="admin-shell">
      <nav
        className="admin-rail"
        aria-label={t('lumen.adminRail.aria', 'Administration sections')}
      >
        <div className="admin-rail-header">
          <span className="admin-rail-kicker">
            {t('lumen.nav.administration', 'Administration')}
          </span>
        </div>
        <ul className="admin-rail-list">
          {ADMIN_RAIL_SECTIONS.map((section) => {
            const active = section.slug === activeSlug;
            const label = t(section.titleKey, section.title);
            return (
              <li
                key={section.slug}
                className="admin-rail-group"
                data-active={active ? 'true' : 'false'}
              >
                <Link
                  to={section.href}
                  className={`admin-rail-item ${active ? 'active' : ''}`}
                  aria-current={
                    active && pathname === section.href ? 'page' : undefined
                  }
                >
                  <Icon name={section.icon} size="sm" />
                  <span>{label}</span>
                </Link>
                {active &&
                  section.pages.filter((item) => item.path !== section.href)
                    .length > 0 && (
                    <ul className="admin-rail-sublist">
                      {/* the section link above already opens its hub page */}
                      {section.pages
                        .filter((item) => item.path !== section.href)
                        .map((item) => {
                          const current = isCurrentPage(pathname, item.path);
                          return (
                            <li key={item.id}>
                              <Link
                                to={item.path}
                                className={`admin-rail-subitem ${current ? 'active' : ''}`}
                                aria-current={current ? 'page' : undefined}
                              >
                                {t(item.labelKey, item.label)}
                              </Link>
                            </li>
                          );
                        })}
                    </ul>
                  )}
              </li>
            );
          })}
        </ul>
      </nav>

      <div className="admin-phone-nav">
        <details
          className="admin-phone-drawer"
          open={phoneMenuOpen}
          onToggle={(event) => setPhoneMenuOpen(event.currentTarget.open)}
        >
          <summary className="admin-phone-summary">
            <span className="admin-phone-summary-label">
              <Icon name={activeSection.icon} size="sm" />
              <span>{t(activeSection.titleKey, activeSection.title)}</span>
            </span>
            <span className="admin-phone-summary-hint">
              {t('lumen.adminRail.sectionsButton', 'Sections')}
            </span>
          </summary>
          {/* on phones and small tablets settings search lives here, so pages stay short */}
          {/* only while open, so the page never has two settings searches */}
          {phoneMenuOpen && !overview && (
            <div className="admin-phone-search">
              <SettingsSearch
                context="admin"
                label={t('lumen.admin.searchSettings', 'Search Settings')}
              />
            </div>
          )}
          <nav
            className="admin-phone-list"
            aria-label={t('lumen.adminRail.aria', 'Administration sections')}
          >
            {ADMIN_RAIL_SECTIONS.map((section) => {
              const active = section.slug === activeSlug;
              return (
                <div
                  key={section.slug}
                  className="admin-phone-group"
                  data-active={active ? 'true' : 'false'}
                >
                  <Link
                    to={section.href}
                    className={`admin-rail-item ${active ? 'active' : ''}`}
                    onClick={() => setPhoneMenuOpen(false)}
                  >
                    <Icon name={section.icon} size="sm" />
                    <span>{t(section.titleKey, section.title)}</span>
                  </Link>
                  {active &&
                    section.pages.filter((item) => item.path !== section.href)
                      .length > 0 && (
                      <div className="admin-phone-pages">
                        {section.pages
                          .filter((item) => item.path !== section.href)
                          .map((item) => {
                            const current = isCurrentPage(pathname, item.path);
                            return (
                              <Link
                                key={item.id}
                                to={item.path}
                                className={`admin-rail-subitem ${current ? 'active' : ''}`}
                                aria-current={current ? 'page' : undefined}
                                onClick={() => setPhoneMenuOpen(false)}
                              >
                                {t(item.labelKey, item.label)}
                              </Link>
                            );
                          })}
                      </div>
                    )}
                </div>
              );
            })}
          </nav>
        </details>
      </div>

      <div className="admin-main">
        {/* Overview has its own search, which also filters its cards */}
        {!overview && (
          <div className="admin-search-bar">
            <SettingsSearch
              context="admin"
              label={t('lumen.admin.searchSettings', 'Search Settings')}
            />
          </div>
        )}
        {children}
      </div>
    </div>
  );
}
