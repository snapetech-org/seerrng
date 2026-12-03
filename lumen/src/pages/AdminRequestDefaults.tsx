import { Link } from 'react-router-dom';
import { Section } from '../components/cards';
import DefaultUserPermissions from '../components/DefaultUserPermissions';
import { ServiceNote } from '../components/extra';
import { InstanceRequestSettings } from '../components/InstanceRequestSettings';
import StreamingRequestPolicy from '../components/StreamingRequestPolicy';
import { useApi } from '../hooks';
import { useLumenLocale } from '../i18n';

// Canonical home for instance request rules, streaming request policy, and new-user defaults.
export default function AdminRequestDefaults() {
  const { t } = useLumenLocale();
  const settings = useApi<{
    defaultPermissions?: number;
  }>('/settings/main');
  const permissions = settings.data?.defaultPermissions;
  return (
    <>
      <header className="ph">
        <div>
          <h1>
            {t('lumen.admin.dest.requestRules', 'Request Rules & Defaults')}
          </h1>
          <p className="note">
            {t(
              'lumen.adminRequests.subtitle',
              'Canonical home for instance-wide request behavior, streaming request rules, and new-user defaults.'
            )}
          </p>
        </div>
        <div className="toolbar">
          <Link className="btn btn-quiet btn-sm" to="/admin">
            {t('lumen.admin.title', 'Administration')}
          </Link>
          <Link className="btn btn-quiet btn-sm" to="/admin/users">
            {t('lumen.adminUsers.title', 'Users')}
          </Link>
          <Link className="btn btn-quiet btn-sm" to="/admin/request-limits">
            {t('lumen.requestLimits.title', 'Request Limits')}
          </Link>
          <Link className="btn btn-quiet btn-sm" to="/admin/override-rules">
            {t('lumen.admin.dest.overrideRules', 'Request Override Rules')}
          </Link>
          <Link className="btn btn-quiet btn-sm" to="/admin/categories">
            {t('lumen.adminGeneral.mediaCategories', 'Media Categories')}
          </Link>
        </div>
      </header>
      <ServiceNote
        error={settings.error}
        what={t('lumen.adminGeneral.requestSettings.what', 'request settings')}
        retry={settings.reload}
      />
      <InstanceRequestSettings
        anchorReady={Boolean(settings.data || settings.error)}
      />
      <StreamingRequestPolicy />
      <Section
        id="default-request-quotas"
        title={t('lumen.adminGeneral.quotas.title', 'Default Request Quotas')}
        link={[
          t('lumen.requestLimits.openCanonical', 'Manage in Request Limits'),
          '/admin/request-limits',
        ]}
      >
        <p className="note">
          {t(
            'lumen.adminRequests.quotasMoved',
            'Default request limits and quota windows across all media categories are configured in Request Limits.'
          )}
        </p>
      </Section>
      <Section
        id="override-rules-link"
        title={t('lumen.admin.dest.overrideRules', 'Request Override Rules')}
        link={[t('lumen.admin.open', 'Open'), '/admin/override-rules']}
      >
        <p className="note">
          {t(
            'lumen.adminRequests.overrideRulesHelp',
            'Route matching requests to specific Radarr, Sonarr, Lidarr, or Bookshelf quality profiles, root folders, and tags.'
          )}
        </p>
      </Section>
      {typeof permissions === 'number' &&
        Number.isSafeInteger(permissions) &&
        permissions >= 0 && <DefaultUserPermissions initial={permissions} />}
    </>
  );
}
