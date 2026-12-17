import { useLumenLocale } from '../i18n';

export function PlexWaiting({ cancel }: { cancel: () => void }) {
  const { t } = useLumenLocale();
  return (
    <div className="login-quick" aria-live="polite">
      <p className="login-wait">
        {t('lumen.login.quickWaiting', 'Waiting for Approval…')}
      </p>
      <button type="button" className="btn btn-quiet btn-sm" onClick={cancel}>
        {t('lumen.login.cancel', 'Cancel')}
      </button>
    </div>
  );
}
