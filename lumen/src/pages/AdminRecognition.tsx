import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiError } from '../api';
import { Section } from '../components/cards';
import { ServiceNote } from '../components/extra';
import { SettingRow } from '../components/SettingRow';
import { useApi } from '../hooks';
import { useLumenLocale } from '../i18n';
import { sessionGeneration } from '../sessionState';

const path = '/settings/recognition';
const mib = 1024 * 1024;

interface Settings {
  enabled: boolean;
  localOcr: boolean;
  visionProvider: 'none' | 'anthropic' | 'openai';
  externalConsent: boolean;
  maxImageBytes: number;
}

function visionProviderSummary(
  provider: Settings['visionProvider'],
  t: ReturnType<typeof useLumenLocale>['t']
): string {
  switch (provider) {
    case 'anthropic':
      return 'Anthropic Claude';
    case 'openai':
      return t(
        'lumen.adminRecognition.provider.openai',
        'OpenAI-Compatible Server'
      );
    default:
      return t('lumen.adminRecognition.provider.off', 'Off (Local Only)');
  }
}

function Editor({
  initial,
  localOcr,
  onSaved,
}: {
  initial: Settings;
  localOcr?: boolean;
  onSaved: () => void;
}) {
  const { t } = useLumenLocale();
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();
  const pending = useRef(false);
  const dirty =
    draft.enabled !== saved.enabled ||
    draft.localOcr !== saved.localOcr ||
    draft.maxImageBytes !== saved.maxImageBytes;

  function update(changes: Partial<Settings>) {
    setDraft((previous) => ({ ...previous, ...changes }));
    setFeedback(undefined);
  }

  async function save() {
    if (pending.current || !dirty) return;
    pending.current = true;
    setBusy(true);
    setFeedback(undefined);
    const generation = sessionGeneration();
    const { enabled, localOcr, maxImageBytes } = draft;
    let writeAcknowledged = false;
    try {
      const result = await api<Settings>(path, {
        method: 'PUT',
        body: JSON.stringify({
          enabled,
          localOcr,
          maxImageBytes,
        }),
      });
      writeAcknowledged = true;
      if (generation !== sessionGeneration()) return;
      const readback = await api<Settings>(path, { cache: 'no-store' });
      if (generation !== sessionGeneration()) return;
      const expected = {
        enabled,
        localOcr,
        maxImageBytes: maxImageBytes || 6 * mib,
      };
      const confirmed = Object.entries(expected).every(
        ([field, value]) =>
          result[field as keyof Settings] === value &&
          readback[field as keyof Settings] === value
      );
      if (!confirmed) {
        setFeedback({
          text: t(
            'lumen.adminRecognition.saveFailure',
            'Could not save recognition settings.'
          ),
          error: true,
        });
        return;
      }
      setSaved(readback);
      setDraft(readback);
      onSaved();
      setFeedback({
        text: t(
          'lumen.adminRecognition.settingsSaved',
          'Recognition settings saved.'
        ),
      });
    } catch (failure) {
      if (generation === sessionGeneration()) {
        setFeedback({
          text: writeAcknowledged
            ? t(
                'lumen.adminRecognition.confirmFailure',
                'Could not confirm the saved recognition settings.'
              )
            : failure instanceof ApiError
              ? failure.message
              : t(
                  'lumen.adminRecognition.saveFailure',
                  'Could not save recognition settings.'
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
      id="share-to-request"
      title={t('lumen.adminRecognition.sectionTitle', 'Share to Request')}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="setlist">
          <SettingRow
            registryId="admin-recognition"
            label={t(
              'lumen.adminRecognition.enabled',
              'Enable Share to Request'
            )}
          >
            {(controlId) => (
              <input
                id={controlId}
                type="checkbox"
                checked={draft.enabled}
                disabled={busy}
                onChange={(event) => update({ enabled: event.target.checked })}
              />
            )}
          </SettingRow>
          <SettingRow
            helpId="recognition-local-ocr"
            label={t(
              'lumen.adminRecognition.localOcr',
              'Read Images With Local Text Recognition'
            )}
            note={
              saved.localOcr && localOcr !== undefined ? (
                <small>
                  {localOcr
                    ? t(
                        'lumen.adminRecognition.ocrAvailable',
                        'Tesseract is available.'
                      )
                    : t(
                        'lumen.adminRecognition.ocrUnavailable',
                        'Tesseract is unavailable.'
                      )}
                </small>
              ) : undefined
            }
          >
            {(controlId) => (
              <input
                id={controlId}
                type="checkbox"
                checked={draft.localOcr}
                disabled={busy}
                onChange={(event) => update({ localOcr: event.target.checked })}
              />
            )}
          </SettingRow>
          <SettingRow
            helpId="recognition-vision-provider"
            label={t('lumen.adminRecognition.provider', 'Vision Provider')}
            help={t(
              'lumen.adminRecognition.aiMovedHelp',
              'Manage AI & Vision provider settings in one canonical place.'
            )}
            note={
              <small>{visionProviderSummary(saved.visionProvider, t)}</small>
            }
          >
            <Link
              className="btn btn-quiet btn-sm"
              to="/admin/ai#vision-ai-provider"
            >
              {t('lumen.aiProvider.configure', 'Configure AI Provider')}
            </Link>
          </SettingRow>
          <SettingRow
            field
            helpId="recognition-max-image"
            label={t('lumen.adminRecognition.maxImage', 'Largest Image (MiB)')}
          >
            {(controlId) => (
              <input
                id={controlId}
                className="cfg-input"
                type="number"
                min={0.0625}
                max={20}
                step="any"
                required
                disabled={busy}
                value={
                  Number.isFinite(draft.maxImageBytes)
                    ? draft.maxImageBytes / mib
                    : ''
                }
                onChange={(event) =>
                  update({
                    maxImageBytes: Math.round(event.target.valueAsNumber * mib),
                  })
                }
              />
            )}
          </SettingRow>
        </div>
        {feedback && (
          <p className="note" role={feedback.error ? 'alert' : 'status'}>
            {feedback.text}
          </p>
        )}
        <div className="toolbar">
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
              {t('lumen.adminRecognition.discardChanges', 'Discard Changes')}
            </button>
          )}
          <button
            className="btn btn-primary btn-sm"
            type="submit"
            disabled={busy || !dirty}
          >
            {t('lumen.adminRecognition.saveChanges', 'Save Changes')}
          </button>
        </div>
      </form>
    </Section>
  );
}

export default function AdminRecognition() {
  const { t } = useLumenLocale();
  const settings = useApi<Settings>(path);
  const capabilities = useApi<{ localOcr: boolean }>('/resolve/capabilities');
  return (
    <>
      <header className="ph">
        <h1>
          {t('lumen.adminRecognition.pageTitle', 'Share and Image Recognition')}
        </h1>
      </header>
      <div className="toolbar">
        <Link className="btn btn-quiet btn-sm" to="/admin">
          {t('lumen.nav.administration', 'Administration')}
        </Link>
      </div>
      <ServiceNote
        what="recognition settings"
        title={t(
          'lumen.adminRecognition.loadFailureTitle',
          'Couldn’t load Recognition Settings'
        )}
        error={settings.error}
        retryLabel={t('lumen.common.retry', 'Retry')}
        retry={settings.reload}
      />
      {settings.data ? (
        <Editor
          initial={settings.data}
          localOcr={capabilities.data?.localOcr}
          onSaved={capabilities.reload}
        />
      ) : (
        !settings.error && (
          <p className="note" role="status">
            {t(
              'lumen.adminRecognition.loading',
              'Loading recognition settings…'
            )}
          </p>
        )
      )}
    </>
  );
}
