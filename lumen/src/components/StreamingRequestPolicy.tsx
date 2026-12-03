import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useLocation } from 'react-router-dom';
import { api } from '../api';
import { forget } from '../apiCache';
import { friendlyError } from '../errors';
import { useApi } from '../hooks';
import { useLumenLocale } from '../i18n';
import { Section } from './cards';
import { ServiceNote } from './extra';
import { SettingRow } from './SettingRow';

type Policy = {
  enabled: boolean;
  condition: 'available' | 'unavailable';
  action: 'reject' | 'pending' | 'approve';
  rejectionMessage: string;
  allowUserOverride: boolean;
};

const endpoint = '/settings/main';
const defaults: Policy = {
  enabled: false,
  condition: 'available',
  action: 'reject',
  rejectionMessage: '',
  allowUserOverride: false,
};

function PolicyForm({ initial }: { initial: Policy }) {
  const { t } = useLumenLocale();
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [failure, setFailure] = useState('');
  const pending = useRef(false);
  const policy = { ...draft, rejectionMessage: draft.rejectionMessage.trim() };
  const changed = (Object.keys(defaults) as (keyof Policy)[]).some(
    (key) => saved[key] !== policy[key]
  );

  function change<K extends keyof Policy>(key: K, value: Policy[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
    setNotice('');
    setFailure('');
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || !changed) return;
    pending.current = true;
    setBusy(true);
    setNotice('');
    setFailure('');
    try {
      const result = await api<{ streamingRequestPolicy?: Policy }>(endpoint, {
        method: 'POST',
        body: JSON.stringify({ streamingRequestPolicy: policy }),
      });
      const updated = result.streamingRequestPolicy;
      if (
        !updated ||
        (Object.keys(defaults) as (keyof Policy)[]).some(
          (key) => updated[key] !== policy[key]
        )
      ) {
        throw new Error(
          t(
            'lumen.streamingPolicy.confirmFailure',
            'Could not confirm the saved streaming request policy.'
          )
        );
      }
      setSaved(updated);
      setDraft(updated);
      forget(endpoint);
      setNotice(
        t('lumen.streamingPolicy.saved', 'Streaming request policy saved.')
      );
    } catch (error) {
      setFailure(
        friendlyError(
          error,
          t(
            'lumen.streamingPolicy.saveFailure',
            'Could not save streaming request policy.'
          )
        )
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(event) => void save(event)}>
      <div className="setlist">
        <SettingRow
          helpId="streaming-policy-enabled"
          label={t(
            'lumen.streamingPolicy.enabled',
            'Enable Streaming Request Policy'
          )}
          help={t(
            'lumen.streamingPolicy.description',
            'Apply an action based on the requester’s streaming subscriptions.'
          )}
        >
          {(controlId) => (
            <input
              id={controlId}
              type="checkbox"
              aria-label={t(
                'lumen.streamingPolicy.enabled',
                'Enable Streaming Request Policy'
              )}
              checked={draft.enabled}
              disabled={busy}
              onChange={(event) => change('enabled', event.target.checked)}
            />
          )}
        </SettingRow>
        {draft.enabled && (
          <>
            <SettingRow
              field
              helpId="streaming-policy-when"
              label={t('lumen.streamingPolicy.when', 'When the title is')}
            >
              {(controlId) => (
                <select
                  id={controlId}
                  className="cfg-input"
                  value={draft.condition}
                  disabled={busy}
                  onChange={(event) =>
                    change(
                      'condition',
                      event.target.value as Policy['condition']
                    )
                  }
                >
                  <option value="available">
                    {t(
                      'lumen.streamingPolicy.available',
                      'Available on their subscriptions'
                    )}
                  </option>
                  <option value="unavailable">
                    {t(
                      'lumen.streamingPolicy.unavailable',
                      'Unavailable on their subscriptions'
                    )}
                  </option>
                </select>
              )}
            </SettingRow>
            <SettingRow
              field
              helpId="streaming-policy-action"
              label={t('lumen.streamingPolicy.action', 'Request action')}
            >
              {(controlId) => (
                <select
                  id={controlId}
                  className="cfg-input"
                  value={draft.action}
                  disabled={busy}
                  onChange={(event) =>
                    change('action', event.target.value as Policy['action'])
                  }
                >
                  <option value="reject">
                    {t('lumen.streamingPolicy.reject', 'Reject')}
                  </option>
                  <option value="pending">
                    {t('lumen.streamingPolicy.pending', 'Require approval')}
                  </option>
                  <option value="approve">
                    {t('lumen.streamingPolicy.approve', 'Approve')}
                  </option>
                </select>
              )}
            </SettingRow>
            {draft.action === 'reject' && (
              <SettingRow
                field
                helpId="streaming-policy-rejection"
                label={t(
                  'lumen.streamingPolicy.rejectionMessage',
                  'Rejection message'
                )}
              >
                {(controlId) => (
                  <textarea
                    id={controlId}
                    className="cfg-json"
                    rows={3}
                    maxLength={1000}
                    value={draft.rejectionMessage}
                    disabled={busy}
                    onChange={(event) =>
                      change('rejectionMessage', event.target.value)
                    }
                  />
                )}
              </SettingRow>
            )}
            <SettingRow
              helpId="streaming-policy-override"
              label={t(
                'lumen.streamingPolicy.allowOverride',
                'Allow per-user overrides'
              )}
            >
              {(controlId) => (
                <input
                  id={controlId}
                  type="checkbox"
                  checked={draft.allowUserOverride}
                  disabled={busy}
                  onChange={(event) =>
                    change('allowUserOverride', event.target.checked)
                  }
                />
              )}
            </SettingRow>
          </>
        )}
      </div>
      <div className="toolbar">
        <button className="btn btn-tonal btn-sm" disabled={busy || !changed}>
          {t('lumen.streamingPolicy.save', 'Save Streaming Request Policy')}
        </button>
      </div>
      {notice && (
        <p className="note" role="status">
          {notice}
        </p>
      )}
      {failure && (
        <p className="note" role="alert">
          {failure}
        </p>
      )}
    </form>
  );
}

export default function StreamingRequestPolicy() {
  const { t } = useLumenLocale();
  const { hash } = useLocation();
  const settings = useApi<{ streamingRequestPolicy?: Policy }>(endpoint);
  useEffect(() => {
    if (settings.data && hash === '#streaming-request-policy') {
      document
        .getElementById('streaming-request-policy')
        ?.scrollIntoView({ block: 'start' });
    }
  }, [settings.data, hash]);
  return (
    <Section
      id="streaming-request-policy"
      title={t('lumen.streamingPolicy.title', 'Streaming Request Policy')}
    >
      <ServiceNote
        error={settings.error}
        what={t('lumen.streamingPolicy.what', 'streaming request policy')}
        retry={settings.reload}
      />
      {settings.data ? (
        <PolicyForm
          initial={{ ...defaults, ...settings.data.streamingRequestPolicy }}
        />
      ) : (
        !settings.error && (
          <p className="note" role="status">
            {t(
              'lumen.streamingPolicy.loading',
              'Loading streaming request policy…'
            )}
          </p>
        )
      )}
    </Section>
  );
}
