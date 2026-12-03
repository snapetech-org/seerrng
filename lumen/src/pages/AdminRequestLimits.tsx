import { Link } from 'react-router-dom';
import DefaultRequestQuotas, {
  type DefaultQuotas,
} from '../components/DefaultRequestQuotas';
import { Section } from '../components/cards';
import { ServiceNote } from '../components/extra';
import { useApi } from '../hooks';
import { useLumenLocale } from '../i18n';

export default function AdminRequestLimits() {
  const { t } = useLumenLocale();
  const settings = useApi<{ defaultQuotas?: DefaultQuotas }>('/settings/main');

  return (
    <>
      <header className="ph">
        <div>
          <h1>{t('lumen.requestLimits.title', 'Request Limits')}</h1>
          <p className="note">
            {t(
              'lumen.requestLimits.subtitle',
              'Canonical home for instance-wide default request quotas across all media categories.'
            )}
          </p>
        </div>
        <div className="toolbar">
          <Link className="btn btn-quiet btn-sm" to="/admin/users">
            {t('lumen.adminUsers.title', 'Users')}
          </Link>
          <Link className="btn btn-quiet btn-sm" to="/admin/requests">
            {t('lumen.admin.dest.requestRules', 'Request Rules & Defaults')}
          </Link>
        </div>
      </header>

      <ServiceNote
        error={settings.error}
        what={t('lumen.requestLimits.what', 'request limits')}
        retry={settings.reload}
      />

      {!settings.data && !settings.error && (
        <p className="note" role="status">
          {t('lumen.requestLimits.loading', 'Loading request limits…')}
        </p>
      )}

      {settings.data?.defaultQuotas && (
        <DefaultRequestQuotas
          initial={settings.data.defaultQuotas}
          showPermissionsLink={false}
        />
      )}

      <Section
        id="request-limits-overrides"
        title={t(
          'lumen.requestLimits.overridesTitle',
          'Per-user quota overrides'
        )}
      >
        <p className="note">
          {t(
            'lumen.requestLimits.overridesHelp',
            'Accounts without a custom quota automatically inherit these server defaults. Override limits for a specific person from the Users directory.'
          )}
        </p>
        <div className="toolbar">
          <Link className="btn btn-quiet btn-sm" to="/admin/users">
            {t('lumen.requestLimits.manageUsers', 'Edit Per-User Quotas')}
          </Link>
          <Link className="btn btn-quiet btn-sm" to="/admin/requests">
            {t('lumen.requestLimits.openRules', 'Open Request Rules')}
          </Link>
        </div>
      </Section>
    </>
  );
}
