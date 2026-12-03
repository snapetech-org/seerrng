import { Link } from 'react-router-dom';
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
      <StreamingRequestPolicy
        relatedLinks={[
          {
            label: t('lumen.requestLimits.title', 'Request Limits'),
            to: '/admin/request-limits#default-request-quotas',
          },
          {
            label: t(
              'lumen.admin.dest.overrideRules',
              'Request Override Rules'
            ),
            to: '/admin/override-rules',
          },
          {
            label: t('lumen.adminGeneral.mediaCategories', 'Media Categories'),
            to: '/admin/categories#available-categories',
          },
          {
            label: t('lumen.adminUsers.title', 'Users'),
            to: '/admin/users#users-list',
          },
        ]}
      />
      {typeof permissions === 'number' &&
        Number.isSafeInteger(permissions) &&
        permissions >= 0 && <DefaultUserPermissions initial={permissions} />}
    </>
  );
}
