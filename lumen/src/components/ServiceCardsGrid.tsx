import { Link } from 'react-router-dom';
import { isAdministrator, useAuth } from '../auth';
import { useLumenLocale } from '../i18n';
import { Icon } from '../icons';
import {
  SERVICE_CARD_CATALOG,
  type ServiceCardDefinition,
  type ServiceCardSection,
  type ServiceStatusEntry,
} from '../settings/serviceStatus';
import { useLazyServiceStatuses } from '../settings/useServiceStatuses';

export function formatServiceStatusLabel(
  entry: ServiceStatusEntry | undefined,
  t: ReturnType<typeof useLumenLocale>['t']
): string {
  switch (entry?.state) {
    case 'connected':
      return t('lumen.serviceStatus.connected', 'Connected');
    case 'needs-attention':
      return t('lumen.serviceStatus.needsAttention', 'Needs attention');
    case 'off':
      return t('lumen.serviceStatus.off', 'Off');
    default:
      return t('lumen.serviceStatus.checking', 'Checking…');
  }
}

export function formatServiceStatusDetail(
  entry: ServiceStatusEntry | undefined,
  t: ReturnType<typeof useLumenLocale>['t']
): string {
  if (!entry) {
    return t('lumen.serviceStatus.note.checking', 'Checking status…');
  }
  switch (entry.noteKey) {
    case 'notSetUp':
      return t('lumen.serviceStatus.note.notSetUp', 'Not set up yet.');
    case 'disabled':
      return t('lumen.serviceStatus.note.disabled', 'Turned off.');
    case 'configured':
      return t('lumen.serviceStatus.note.configured', 'Configured and ready.');
    case 'instancesConfigured':
      return t(
        entry.count === 1
          ? 'lumen.serviceStatus.note.instanceOne'
          : 'lumen.serviceStatus.note.instancesMany',
        entry.count === 1
          ? '1 server configured'
          : '{count} servers configured',
        { count: entry.count ?? 0 }
      );
    case 'librariesEnabled':
      return t(
        entry.count === 1
          ? 'lumen.serviceStatus.note.libraryOne'
          : 'lumen.serviceStatus.note.librariesMany',
        entry.count === 1 ? '1 library enabled' : '{count} libraries enabled',
        { count: entry.count ?? 0 }
      );
    case 'noLibrariesEnabled':
      return t(
        'lumen.serviceStatus.note.noLibrariesEnabled',
        'No enabled libraries found.'
      );
    case 'clientsHealthy':
      return t(
        entry.count === 1
          ? 'lumen.serviceStatus.note.clientHealthyOne'
          : 'lumen.serviceStatus.note.clientsHealthyMany',
        entry.count === 1
          ? '1 active client responding'
          : '{count} active clients responding',
        { count: entry.count ?? 0 }
      );
    case 'clientFailing':
      return t(
        'lumen.serviceStatus.note.clientFailing',
        'One or more download clients failed a live check.'
      );
    case 'prowlarrHealthy':
      return t(
        entry.count === 1
          ? 'lumen.serviceStatus.note.prowlarrHealthyOne'
          : 'lumen.serviceStatus.note.prowlarrHealthyMany',
        entry.count === 1
          ? '1 searchable indexer active'
          : '{count} searchable indexers active',
        { count: entry.count ?? 0 }
      );
    case 'prowlarrIssue':
      return t(
        'lumen.serviceStatus.note.prowlarrIssue',
        'Indexer diagnostics reported a problem.'
      );
    case 'needsConfig':
      return t(
        'lumen.serviceStatus.note.needsConfig',
        'Configuration needs attention.'
      );
    case 'syncError':
      return t('lumen.serviceStatus.note.syncError', 'Sync reported an error.');
    case 'unreachable':
      return t(
        'lumen.serviceStatus.note.unreachable',
        'Could not check status right now.'
      );
    default:
      return t('lumen.serviceStatus.note.checking', 'Checking status…');
  }
}

export function formatLastChecked(
  timestamp: number | null | undefined,
  locale: string,
  t: ReturnType<typeof useLumenLocale>['t']
): string {
  if (!timestamp) {
    return t('lumen.serviceStatus.notChecked', 'Not checked yet');
  }
  const formatted = new Intl.DateTimeFormat(locale, {
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
  }).format(new Date(timestamp));
  return t('lumen.serviceStatus.lastCheck', 'Last check: {time}', {
    time: formatted,
  });
}

function ServiceCard({
  card,
  entry,
}: {
  card: ServiceCardDefinition;
  entry: ServiceStatusEntry | undefined;
}) {
  const { locale, t } = useLumenLocale();
  const state = entry?.state ?? 'checking';
  const title = t(card.nameKey, card.name);
  const statusLabel = formatServiceStatusLabel(entry, t);
  const detail = formatServiceStatusDetail(entry, t);
  const checkedText = formatLastChecked(entry?.lastCheckedAt, locale, t);

  return (
    <article className="service-card" data-status={state}>
      <div className="service-card-head">
        <h3>{title}</h3>
        <span className={`service-pill service-pill--${state}`}>
          {statusLabel}
        </span>
      </div>
      <p className="service-card-summary">{t(card.summaryKey, card.summary)}</p>
      <p className="service-card-detail">{detail}</p>
      <div className="service-card-foot">
        <small className="service-card-time">{checkedText}</small>
        <Link
          className="btn btn-quiet btn-sm"
          to={card.path}
          aria-label={`${t('lumen.admin.open', 'Open')} ${title}`}
        >
          {t('lumen.admin.open', 'Open')} <Icon name="chev" size="sm" />
        </Link>
      </div>
    </article>
  );
}

export function ServiceCardsGrid({
  section,
  cards: customCards,
}: {
  section?: ServiceCardSection;
  cards?: readonly ServiceCardDefinition[];
}) {
  const { user } = useAuth();
  const { t } = useLumenLocale();
  const isAdmin = isAdministrator(user?.permissions);
  const cards =
    customCards ??
    SERVICE_CARD_CATALOG.filter((item) => !section || item.section === section);
  const ids = cards.map((card) => card.id);
  const { statuses, refreshing, refresh } = useLazyServiceStatuses(
    ids,
    isAdmin
  );

  return (
    <div className="service-grid-wrap">
      <div className="toolbar service-grid-toolbar">
        <button
          type="button"
          className="btn btn-quiet btn-sm"
          disabled={refreshing}
          onClick={refresh}
        >
          <Icon name="refresh" size="sm" />{' '}
          {refreshing
            ? t('lumen.serviceStatus.refreshing', 'Checking services…')
            : t('lumen.serviceStatus.refresh', 'Refresh status')}
        </button>
      </div>
      <div className="service-cards-grid">
        {cards.map((card) => (
          <ServiceCard key={card.id} card={card} entry={statuses[card.id]} />
        ))}
      </div>
    </div>
  );
}
