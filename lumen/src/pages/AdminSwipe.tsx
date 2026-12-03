import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { forget } from '../apiCache';
import { Section } from '../components/cards';
import { ServiceNote } from '../components/extra';
import { SettingRow } from '../components/SettingRow';
import { friendlyError } from '../errors';
import { useApi } from '../hooks';
import { useLumenLocale } from '../i18n';
import { invalidatePublicSettings } from '../mediaServer';
import { sessionGeneration } from '../sessionState';

const path = '/settings/swipe';
interface Settings {
  enabled: boolean;
  aiProvider: 'none' | 'anthropic' | 'openai';
}

function swipeProviderSummary(
  provider: Settings['aiProvider'],
  t: ReturnType<typeof useLumenLocale>['t']
): string {
  switch (provider) {
    case 'anthropic':
      return t(
        'components.Settings.SettingsSwipe.aiAnthropic',
        'Anthropic Claude'
      );
    case 'openai':
      return t(
        'components.Settings.SettingsSwipe.aiOpenAi',
        'OpenAI-Compatible Server'
      );
    default:
      return t('components.Settings.SettingsSwipe.aiNone', 'Off');
  }
}

function Editor({ initial }: { initial: Settings }) {
  const { t } = useLumenLocale();
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();
  const pending = useRef(false);
  const dirty = draft.enabled !== saved.enabled;

  async function save() {
    if (pending.current || !dirty) return;
    pending.current = true;
    setBusy(true);
    setFeedback(undefined);
    const generation = sessionGeneration();
    const { enabled } = draft;
    let writeAcknowledged = false;
    try {
      const result = await api<Settings>(path, {
        method: 'PUT',
        body: JSON.stringify({ enabled }),
      });
      writeAcknowledged = true;
      if (generation !== sessionGeneration()) return;
      const readback = await api<Settings>(path, { cache: 'no-store' });
      if (generation !== sessionGeneration()) return;
      if (result.enabled !== enabled || readback.enabled !== enabled) {
        setFeedback({
          text: t(
            'components.Settings.SettingsSwipe.saveError',
            'Could not save Swipe settings.'
          ),
          error: true,
        });
        return;
      }
      setSaved(readback);
      setDraft(readback);
      invalidatePublicSettings();
      forget('/settings/public');
      window.dispatchEvent(new Event('lumen-settings-updated'));
      if (generation === sessionGeneration()) {
        setFeedback({
          text: t('components.Settings.SettingsSwipe.saveSuccess', 'Saved.'),
        });
      }
    } catch (failure) {
      if (generation === sessionGeneration()) {
        setFeedback({
          text: writeAcknowledged
            ? t(
                'lumen.settings.confirmFailed',
                'The server accepted the change, but Lumen could not confirm the saved state. Keep this form open and retry.'
              )
            : // like the other settings forms: a sentence the server wrote is
              // shown as is, bare status words become a plain message
              friendlyError(
                failure,
                t(
                  'components.Settings.SettingsSwipe.saveError',
                  'Could not save Swipe settings.'
                ),
                t
              ),
          error: true,
        });
      }
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <Section
      id="swipe-settings"
      title={t('components.Settings.SettingsSwipe.title', 'Swipe Discovery')}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="setlist">
          <SettingRow
            registryId="admin-swipe"
            label={t(
              'components.Settings.SettingsSwipe.enabled',
              'Enable Swipe Discovery'
            )}
          >
            {(controlId) => (
              <input
                id={controlId}
                type="checkbox"
                checked={draft.enabled}
                disabled={busy}
                onChange={(event) => {
                  setDraft({ ...draft, enabled: event.target.checked });
                  setFeedback(undefined);
                }}
              />
            )}
          </SettingRow>
          <SettingRow
            helpId="ai-swipe-provider"
            label={t(
              'components.Settings.SettingsSwipe.aiProvider',
              'AI Provider'
            )}
            help={t(
              'lumen.adminSwipe.aiMovedHelp',
              'Configure Anthropic or OpenAI-compatible AI credentials on AI Provider.'
            )}
            note={<small>{swipeProviderSummary(saved.aiProvider, t)}</small>}
          >
            <Link
              className="btn btn-quiet btn-sm"
              to="/admin/ai#swipe-ai-provider"
            >
              {t('lumen.aiProvider.configure', 'Configure AI Provider')}
            </Link>
          </SettingRow>
        </div>
        {feedback && (
          <p className="note" role={feedback.error ? 'alert' : 'status'}>
            {feedback.text}
          </p>
        )}
        <div className="toolbar">
          <button
            className="btn btn-primary btn-sm"
            type="submit"
            disabled={busy || !dirty}
          >
            {busy
              ? t('components.Settings.SettingsSwipe.saving', 'Saving…')
              : t('components.Settings.SettingsSwipe.save', 'Save Changes')}
          </button>
          {dirty && (
            <button
              className="btn btn-quiet btn-sm"
              type="button"
              disabled={busy}
              onClick={() => {
                setDraft(saved);
                setFeedback(undefined);
              }}
            >
              {t('components.Settings.SettingsSwipe.cancel', 'Discard')}
            </button>
          )}
        </div>
      </form>
    </Section>
  );
}

export default function AdminSwipe() {
  const { t } = useLumenLocale();
  const settings = useApi<Settings>(path);
  return (
    <>
      <h1>{t('lumen.adminSwipe.pageTitle', 'Swipe Settings')}</h1>
      <div className="toolbar">
        <Link className="btn btn-quiet btn-sm" to="/admin">
          {t('lumen.admin.title', 'Administration')}
        </Link>
      </div>
      <p className="note">
        {t('components.Settings.SettingsSwipe.description')}
      </p>
      <ServiceNote
        what={t('components.Settings.SettingsSwipe.title')}
        title={t('components.Settings.SettingsSwipe.loadError')}
        retryLabel={t('lumen.adminNetwork.retry', 'Retry')}
        error={settings.error}
        retry={settings.reload}
      />
      {settings.data ? (
        <Editor initial={settings.data} />
      ) : (
        !settings.error && (
          <p className="note" role="status">
            {t('lumen.adminNetwork.loading', 'Loading…')}
          </p>
        )
      )}
    </>
  );
}
