import { useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { Section } from '../components/cards';
import { ServiceCardsGrid } from '../components/ServiceCardsGrid';
import { SettingsSearch } from '../components/SettingsSearch';
import { useLumenLocale } from '../i18n';
import { Icon } from '../icons';
import {
  getAdminSection,
  isValidAdminSectionSlug,
  type AdminRailSection,
} from '../settings/adminNavigation';
import { SERVICE_CARD_CATALOG } from '../settings/serviceStatus';

const extraSectionLinks: Partial<Record<AdminRailSection['slug'], string[]>> = {
  'media-servers': ['/admin/library-migration'],
  downloads: ['/admin/connection-hosts'],
};

export default function AdminSectionPage() {
  const { sectionKey } = useParams<{ sectionKey: string }>();
  const { t } = useLumenLocale();
  const [search, setSearch] = useState('');

  if (!isValidAdminSectionSlug(sectionKey)) {
    return <Navigate to="/admin" replace />;
  }
  if (sectionKey === 'overview') {
    return <Navigate to="/admin" replace />;
  }

  const section = getAdminSection(sectionKey);
  const serviceCards = SERVICE_CARD_CATALOG.filter(
    (card) => card.section === section.slug
  );
  const extraPaths = extraSectionLinks[section.slug];
  const pagesToShow = extraPaths
    ? section.pages.filter((page) => extraPaths.includes(page.path))
    : section.pages;

  return (
    <>
      <header className="ph">
        <div>
          <h1>{t(section.titleKey, section.title)}</h1>
          <p className="note">{t(section.summaryKey, section.summary)}</p>
        </div>
        <div className="toolbar">
          <Link className="btn btn-quiet btn-sm" to="/admin">
            {t('lumen.admin.nav.overviewHome', 'Overview & setup')}
          </Link>
        </div>
      </header>

      <div className="toolbar">
        <SettingsSearch
          context="admin"
          value={search}
          onValueChange={setSearch}
          label={t('lumen.admin.searchSettings', 'Search Settings')}
        />
      </div>

      {serviceCards.length > 0 && (
        <Section
          id={`section-${section.slug}-services`}
          title={t('lumen.serviceStatus.heading', 'Services & live status')}
        >
          <ServiceCardsGrid cards={serviceCards} />
        </Section>
      )}

      {pagesToShow.length > 0 && (
        <Section
          id={`section-${section.slug}-pages`}
          title={
            serviceCards.length > 0
              ? t('lumen.adminRail.moreTools', 'Tools & related pages')
              : t(section.titleKey, section.title)
          }
        >
          <div className="setlist">
            {pagesToShow.map((page) => {
              const label = t(page.labelKey, page.label);
              return (
                <div className="set" key={page.id}>
                  <span>
                    <b>
                      {label}
                      {page.canonical && (
                        <>
                          {' '}
                          <span className="admin-canonical-badge">
                            {t('lumen.adminRail.canonical', 'Canonical')}
                          </span>
                        </>
                      )}
                    </b>
                    <small>{t(page.descriptionKey, page.description)}</small>
                  </span>
                  <Link
                    className="go"
                    to={page.path}
                    aria-label={`${t('lumen.admin.open', 'Open')} ${label}`}
                  >
                    {t('lumen.admin.open', 'Open')}{' '}
                    <Icon name="chev" size="sm" />
                  </Link>
                </div>
              );
            })}
          </div>
        </Section>
      )}
    </>
  );
}
