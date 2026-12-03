import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiError } from '../api';
import { Section } from '../components/cards';
import { ServiceNote } from '../components/extra';
import { SettingRow } from '../components/SettingRow';
import { friendlyError } from '../errors';
import { useApi } from '../hooks';
import { useLumenLocale } from '../i18n';
import { sessionGeneration } from '../sessionState';

const swipePath = '/settings/swipe';
const recognitionPath = '/settings/recognition';
const defaultAnthropicModel = 'claude-opus-5-5';

interface SwipeAiSettings {
  enabled: boolean;
  aiProvider: 'none' | 'anthropic' | 'openai';
  aiApiKeyConfigured?: boolean;
  aiModel: string;
  aiBaseUrl: string;
  aiEffort: 'low' | 'medium' | 'high';
}

interface RecognitionAiSettings {
  enabled: boolean;
  localOcr: boolean;
  visionProvider: 'none' | 'anthropic' | 'openai';
  visionApiKeyConfigured?: boolean;
  visionBaseUrl: string;
  visionModel: string;
  externalConsent: boolean;
  maxImageBytes: number;
}

function SwipeAiEditor({ initial }: { initial: SwipeAiSettings }) {
  const { t } = useLumenLocale();
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [key, setKey] = useState('');
  const [clear, setClear] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();
  const pending = useRef(false);
  const dirty =
    clear || key.length > 0 || JSON.stringify(draft) !== JSON.stringify(saved);

  function update(patch: Partial<SwipeAiSettings>) {
    setDraft((current) => ({ ...current, ...patch }));
    setFeedback(undefined);
  }

  async function submit(test: boolean) {
    if (pending.current || (test ? draft.aiProvider === 'none' : !dirty))
      return;
    pending.current = true;
    setBusy(true);
    setFeedback(undefined);
    const generation = sessionGeneration();
    let writeAcknowledged = false;
    const { aiProvider, aiModel, aiBaseUrl, aiEffort } = draft;
    // only the provider's own fields, as Swipe settings sent them before the
    // provider moved here: never echo what the server returned (secrets,
    // flags), an explicit clear flag, and a key only when one was typed
    const payload = {
      aiProvider,
      aiModel,
      aiBaseUrl,
      aiEffort,
      clearAiApiKey: clear,
      ...(!clear && key.trim() ? { aiApiKey: key.trim() } : {}),
    };
    try {
      if (test) {
        await api(`${swipePath}/test`, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      } else {
        const updated = await api<SwipeAiSettings>(swipePath, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        writeAcknowledged = true;
        if (generation !== sessionGeneration()) return;
        const readback = await api<SwipeAiSettings>(swipePath, {
          cache: 'no-store',
        });
        if (generation !== sessionGeneration()) return;
        if (
          updated.aiProvider !== aiProvider ||
          readback.aiProvider !== aiProvider ||
          readback.aiEffort !== aiEffort ||
          (aiProvider === 'openai' &&
            (readback.aiModel !== aiModel.trim() ||
              readback.aiBaseUrl !== aiBaseUrl.trim()))
        ) {
          throw new Error('Could not confirm the saved AI provider settings.');
        }
        setSaved(readback);
        setDraft(readback);
        setKey('');
        setClear(false);
        window.dispatchEvent(new Event('lumen-settings-updated'));
      }
      if (generation === sessionGeneration()) {
        setFeedback({
          text: test
            ? t(
                aiProvider === 'anthropic'
                  ? 'components.Settings.SettingsSwipe.testOk'
                  : 'components.Settings.SettingsSwipe.testOkGeneric',
                'AI provider connection succeeded.'
              )
            : t(
                'components.Settings.SettingsSwipe.saveSuccess',
                'AI provider settings saved.'
              ),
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
            : test && failure instanceof ApiError
              ? failure.message
              : friendlyError(
                  failure,
                  t(
                    'components.Settings.SettingsSwipe.saveError',
                    'Could not save AI provider settings.'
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
      id="swipe-ai-provider"
      title={t('lumen.aiProvider.swipeTitle', 'Discovery & Swipe AI Provider')}
      link={[t('lumen.admin.dest.swipe', 'Swipe Settings'), '/admin/swipe']}
    >
      <p className="note">
        {t(
          'components.Settings.SettingsSwipe.aiNote',
          'Configure the AI model and credentials used for Swipe discovery ranking.'
        )}
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit(false);
        }}
      >
        <div className="setlist">
          <SettingRow
            field
            helpId="ai-swipe-provider"
            label={t(
              'components.Settings.SettingsSwipe.aiProvider',
              'AI Provider'
            )}
          >
            {(controlId) => (
              <select
                id={controlId}
                className="cfg-select"
                aria-label={t(
                  'components.Settings.SettingsSwipe.aiProvider',
                  'AI Provider'
                )}
                disabled={busy}
                value={draft.aiProvider}
                onChange={(event) => {
                  const nextProvider = event.target
                    .value as SwipeAiSettings['aiProvider'];
                  update({
                    aiProvider: nextProvider,
                    aiModel:
                      nextProvider === 'anthropic'
                        ? defaultAnthropicModel
                        : nextProvider === 'openai' &&
                            draft.aiModel === defaultAnthropicModel
                          ? ''
                          : draft.aiModel,
                  });
                }}
              >
                <option value="none">
                  {t('components.Settings.SettingsSwipe.aiNone', 'Off')}
                </option>
                <option value="anthropic">
                  {t(
                    'components.Settings.SettingsSwipe.aiAnthropic',
                    'Anthropic Claude'
                  )}
                </option>
                <option value="openai">
                  {t(
                    'components.Settings.SettingsSwipe.aiOpenAi',
                    'OpenAI-Compatible Server'
                  )}
                </option>
              </select>
            )}
          </SettingRow>
          {draft.aiProvider !== 'none' && (
            <>
              <SettingRow
                field
                helpId="ai-swipe-model"
                label={t('components.Settings.SettingsSwipe.model', 'Model ID')}
                help={t(
                  draft.aiProvider === 'anthropic'
                    ? 'components.Settings.SettingsSwipe.modelHelp'
                    : 'components.Settings.SettingsSwipe.openAiModelHelp',
                  draft.aiProvider === 'anthropic'
                    ? 'Claude model ID. Leave empty for the default ({model}).'
                    : 'The model name the server expects, for example a model you pulled into Ollama.',
                  { model: defaultAnthropicModel }
                )}
              >
                {(controlId) => (
                  <input
                    id={controlId}
                    className="cfg-input"
                    maxLength={100}
                    aria-label={t(
                      'components.Settings.SettingsSwipe.model',
                      'Model ID'
                    )}
                    value={draft.aiModel}
                    disabled={busy}
                    onChange={(event) =>
                      update({ aiModel: event.target.value })
                    }
                  />
                )}
              </SettingRow>
              {draft.aiProvider === 'openai' && (
                <SettingRow
                  field
                  helpId="ai-swipe-base-url"
                  label={t(
                    'components.Settings.SettingsSwipe.baseUrl',
                    'Base URL'
                  )}
                  help={t(
                    'components.Settings.SettingsSwipe.baseUrlHelp',
                    'OpenAI-compatible base endpoint URL.'
                  )}
                >
                  {(controlId) => (
                    <input
                      id={controlId}
                      className="cfg-input"
                      type="url"
                      aria-label={t(
                        'components.Settings.SettingsSwipe.baseUrl',
                        'Base URL'
                      )}
                      maxLength={2048}
                      value={draft.aiBaseUrl}
                      disabled={busy}
                      onChange={(event) =>
                        update({ aiBaseUrl: event.target.value })
                      }
                    />
                  )}
                </SettingRow>
              )}
              <SettingRow
                field
                helpId="ai-swipe-effort"
                label={t(
                  'components.Settings.SettingsSwipe.effort',
                  'Reasoning Effort'
                )}
                help={t(
                  'components.Settings.SettingsSwipe.effortHelp',
                  'Balance response speed against ranking depth.'
                )}
              >
                {(controlId) => (
                  <select
                    id={controlId}
                    className="cfg-select"
                    aria-label={t(
                      'components.Settings.SettingsSwipe.effort',
                      'Reasoning Effort'
                    )}
                    disabled={busy}
                    value={draft.aiEffort}
                    onChange={(event) =>
                      update({
                        aiEffort: event.target
                          .value as SwipeAiSettings['aiEffort'],
                      })
                    }
                  >
                    <option value="low">
                      {t('components.Settings.SettingsSwipe.low', 'Low')}
                    </option>
                    <option value="medium">
                      {t('components.Settings.SettingsSwipe.medium', 'Medium')}
                    </option>
                    <option value="high">
                      {t('components.Settings.SettingsSwipe.high', 'High')}
                    </option>
                  </select>
                )}
              </SettingRow>
              <SettingRow
                field
                helpId="ai-swipe-api-key"
                label={t(
                  draft.aiProvider === 'anthropic'
                    ? 'components.Settings.SettingsSwipe.apiKey'
                    : 'components.Settings.SettingsSwipe.openAiKey',
                  'API Key'
                )}
                help={
                  draft.aiProvider === 'openai'
                    ? t(
                        'components.Settings.SettingsSwipe.openAiKeyHelp',
                        'Leave blank if your local server does not require authentication.'
                      )
                    : undefined
                }
              >
                {(controlId) => (
                  <input
                    id={controlId}
                    className="cfg-input"
                    type="password"
                    aria-label={t(
                      draft.aiProvider === 'anthropic'
                        ? 'components.Settings.SettingsSwipe.apiKey'
                        : 'components.Settings.SettingsSwipe.openAiKey',
                      'API Key'
                    )}
                    maxLength={512}
                    autoComplete="new-password"
                    value={key}
                    placeholder={
                      saved.aiApiKeyConfigured
                        ? t(
                            'components.Settings.SettingsSwipe.savedSecret',
                            'Saved'
                          )
                        : undefined
                    }
                    disabled={busy || clear}
                    onChange={(event) => {
                      setKey(event.target.value);
                      setFeedback(undefined);
                    }}
                  />
                )}
              </SettingRow>
            </>
          )}
          {saved.aiApiKeyConfigured && (
            <SettingRow
              helpId="ai-swipe-clear-key"
              label={t(
                'components.Settings.SettingsSwipe.clearSecret',
                'Remove Saved API Key'
              )}
            >
              {(controlId) => (
                <input
                  id={controlId}
                  type="checkbox"
                  aria-label={t(
                    'components.Settings.SettingsSwipe.clearSecret',
                    'Remove Saved API Key'
                  )}
                  checked={clear}
                  disabled={busy}
                  onChange={(event) => {
                    setClear(event.target.checked);
                    setFeedback(undefined);
                  }}
                />
              )}
            </SettingRow>
          )}
        </div>
        {feedback && (
          <p className="note" role={feedback.error ? 'alert' : 'status'}>
            {feedback.text}
          </p>
        )}
        <div className="toolbar">
          <button
            className="btn btn-quiet btn-sm"
            type="button"
            disabled={busy || draft.aiProvider === 'none'}
            onClick={() => void submit(true)}
          >
            {busy
              ? t('components.Settings.SettingsSwipe.testing', 'Testing…')
              : t('components.Settings.SettingsSwipe.test', 'Test Connection')}
          </button>
          <button
            className="btn btn-primary btn-sm"
            type="submit"
            disabled={busy || !dirty}
          >
            {busy
              ? t('components.Settings.SettingsSwipe.saving', 'Saving…')
              : t('lumen.aiProvider.saveSwipe', 'Save Discovery AI')}
          </button>
          {dirty && (
            <button
              className="btn btn-quiet btn-sm"
              type="button"
              disabled={busy}
              onClick={() => {
                setDraft(saved);
                setKey('');
                setClear(false);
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

function VisionAiEditor({ initial }: { initial: RecognitionAiSettings }) {
  const { t } = useLumenLocale();
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [key, setKey] = useState('');
  const [clearKey, setClearKey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();
  const pending = useRef(false);
  const dirty =
    clearKey ||
    key.length > 0 ||
    JSON.stringify(draft) !== JSON.stringify(saved);

  function update(patch: Partial<RecognitionAiSettings>) {
    setDraft((current) => ({ ...current, ...patch }));
    setFeedback(undefined);
  }

  async function save() {
    if (pending.current || !dirty) return;
    pending.current = true;
    setBusy(true);
    setFeedback(undefined);
    const generation = sessionGeneration();
    let writeAcknowledged = false;
    try {
      const updated = await api<RecognitionAiSettings>(recognitionPath, {
        method: 'PUT',
        // only the provider's own fields; never echo what the server returned
        body: JSON.stringify({
          visionProvider: draft.visionProvider,
          visionBaseUrl: draft.visionBaseUrl.trim(),
          visionModel: draft.visionModel.trim(),
          externalConsent: draft.externalConsent,
          ...(clearKey
            ? { clearVisionApiKey: true }
            : key.trim()
              ? { visionApiKey: key.trim() }
              : {}),
        }),
      });
      writeAcknowledged = true;
      if (generation !== sessionGeneration()) return;
      const readback = await api<RecognitionAiSettings>(recognitionPath, {
        cache: 'no-store',
      });
      if (generation !== sessionGeneration()) return;
      if (
        updated.visionProvider !== draft.visionProvider ||
        readback.visionProvider !== draft.visionProvider ||
        readback.externalConsent !== draft.externalConsent
      ) {
        throw new Error(
          t(
            'lumen.adminRecognition.confirmFailure',
            'Could not confirm the saved recognition settings.'
          )
        );
      }
      setSaved(readback);
      setDraft(readback);
      setKey('');
      setClearKey(false);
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
      id="vision-ai-provider"
      title={t(
        'lumen.aiProvider.visionTitle',
        'Image Recognition Vision Provider'
      )}
      link={[
        t('lumen.admin.dest.shareRecognition', 'Share and Image Recognition'),
        '/admin/recognition',
      ]}
    >
      <p className="note">
        {t(
          'lumen.aiProvider.visionHelp',
          'Configure the vision AI provider used when Share to Request analyzes uploaded screenshots.'
        )}
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="setlist">
          <SettingRow
            field
            helpId="recognition-vision-provider"
            label={t('lumen.adminRecognition.provider', 'Vision Provider')}
          >
            {(controlId) => (
              <select
                id={controlId}
                className="cfg-select"
                aria-label={t(
                  'lumen.adminRecognition.provider',
                  'Vision Provider'
                )}
                value={draft.visionProvider}
                disabled={busy}
                onChange={(event) =>
                  update({
                    visionProvider: event.target
                      .value as RecognitionAiSettings['visionProvider'],
                    externalConsent: false,
                  })
                }
              >
                <option value="none">
                  {t('lumen.adminRecognition.provider.off', 'Off (Local Only)')}
                </option>
                <option value="anthropic">Anthropic Claude</option>
                <option value="openai">
                  {t(
                    'lumen.adminRecognition.provider.openai',
                    'OpenAI-Compatible Server'
                  )}
                </option>
              </select>
            )}
          </SettingRow>
          {draft.visionProvider !== 'none' && (
            <>
              {draft.visionProvider === 'openai' && (
                <SettingRow
                  field
                  helpId="recognition-vision-base-url"
                  label={t('lumen.adminRecognition.baseUrl', 'Base URL')}
                >
                  {(controlId) => (
                    <input
                      id={controlId}
                      className="cfg-input"
                      inputMode="url"
                      maxLength={2048}
                      disabled={busy}
                      value={draft.visionBaseUrl}
                      onChange={(event) =>
                        update({
                          visionBaseUrl: event.target.value,
                          externalConsent: false,
                        })
                      }
                    />
                  )}
                </SettingRow>
              )}
              <SettingRow
                field
                helpId="recognition-vision-model"
                label={t('lumen.adminRecognition.modelId', 'Model ID')}
              >
                {(controlId) => (
                  <input
                    id={controlId}
                    className="cfg-input"
                    maxLength={100}
                    disabled={busy}
                    value={draft.visionModel}
                    onChange={(event) =>
                      update({ visionModel: event.target.value })
                    }
                  />
                )}
              </SettingRow>
              <SettingRow
                field
                helpId="recognition-vision-api-key"
                label={t('lumen.adminRecognition.apiKey', 'API Key')}
              >
                {(controlId) => (
                  <input
                    id={controlId}
                    className="cfg-input"
                    type="password"
                    autoComplete="new-password"
                    placeholder={
                      saved.visionApiKeyConfigured
                        ? t('lumen.adminRecognition.savedCredential', 'Saved')
                        : undefined
                    }
                    maxLength={512}
                    disabled={busy || clearKey}
                    value={key}
                    onChange={(event) => setKey(event.target.value)}
                  />
                )}
              </SettingRow>
              {saved.visionApiKeyConfigured && (
                <SettingRow
                  helpId="recognition-vision-clear-key"
                  label={t(
                    'lumen.adminRecognition.removeSavedKey',
                    'Remove Saved API Key'
                  )}
                >
                  {(controlId) => (
                    <input
                      id={controlId}
                      type="checkbox"
                      checked={clearKey}
                      disabled={busy}
                      onChange={(event) => setClearKey(event.target.checked)}
                    />
                  )}
                </SettingRow>
              )}
              <SettingRow
                helpId="recognition-external-consent"
                label={t(
                  'lumen.adminRecognition.externalConsent',
                  'Allow Uploaded Images to Be Sent to This Provider'
                )}
              >
                {(controlId) => (
                  <input
                    id={controlId}
                    type="checkbox"
                    checked={draft.externalConsent}
                    disabled={busy}
                    onChange={(event) =>
                      update({ externalConsent: event.target.checked })
                    }
                  />
                )}
              </SettingRow>
            </>
          )}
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
                setKey('');
                setClearKey(false);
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
            {t('lumen.aiProvider.saveVision', 'Save Vision AI')}
          </button>
        </div>
      </form>
    </Section>
  );
}

export default function AdminAiProvider() {
  const { t } = useLumenLocale();
  const swipe = useApi<SwipeAiSettings>(swipePath);
  const recognition = useApi<RecognitionAiSettings>(recognitionPath);

  return (
    <>
      <header className="ph">
        <div>
          <h1>{t('lumen.aiProvider.title', 'AI Provider')}</h1>
          <p className="note">
            {t(
              'lumen.aiProvider.subtitle',
              'Canonical home for Anthropic and OpenAI-compatible AI providers used across Swipe discovery ranking and screenshot recognition.'
            )}
          </p>
        </div>
        <div className="toolbar">
          <Link className="btn btn-quiet btn-sm" to="/admin/swipe">
            {t('lumen.admin.dest.swipe', 'Swipe Settings')}
          </Link>
          <Link className="btn btn-quiet btn-sm" to="/admin/recognition">
            {t(
              'lumen.admin.dest.shareRecognition',
              'Share and Image Recognition'
            )}
          </Link>
        </div>
      </header>

      <ServiceNote
        error={swipe.error}
        what={t('lumen.aiProvider.swipeWhat', 'Discovery AI settings')}
        retry={swipe.reload}
      />
      <ServiceNote
        error={recognition.error}
        what={t('lumen.aiProvider.visionWhat', 'Vision AI settings')}
        retry={recognition.reload}
      />

      {swipe.data ? (
        <SwipeAiEditor initial={swipe.data} />
      ) : (
        !swipe.error && (
          <p className="note" role="status">
            {t(
              'lumen.aiProvider.loadingSwipe',
              'Loading Discovery AI settings…'
            )}
          </p>
        )
      )}

      {recognition.data ? (
        <VisionAiEditor initial={recognition.data} />
      ) : (
        !recognition.error && (
          <p className="note" role="status">
            {t('lumen.aiProvider.loadingVision', 'Loading Vision AI settings…')}
          </p>
        )
      )}
    </>
  );
}
