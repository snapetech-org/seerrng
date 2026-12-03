import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { api } from '../api';
import { friendlyError } from '../errors';
import { useLumenLocale } from '../i18n';
import {
  groupKey,
  permissionDescriptions,
  permissionGroups,
} from '../permissionOptions';
import { sessionGeneration } from '../sessionState';
import { Section } from './cards';
import { ConfirmSheet } from './ConfirmSheet';
import { SettingRow } from './SettingRow';

export default function DefaultUserPermissions({
  initial,
}: {
  initial: number;
}) {
  const { t } = useLumenLocale();
  const { hash } = useLocation();
  const editor = useRef<HTMLDetailsElement>(null);
  // a link to this setting opens its editor; the shared anchor effect
  // scrolls to it and plays the highlight
  useEffect(() => {
    if (hash === '#default-user-permissions' && editor.current)
      editor.current.open = true;
  }, [hash]);
  const [saved, setSaved] = useState(BigInt(initial));
  const [draft, setDraft] = useState(BigInt(initial));
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [failure, setFailure] = useState('');
  const pending = useRef(false);
  const grantsAdmin = (draft & 2n) !== 0n;

  async function save() {
    if (pending.current || draft === saved) return;
    const generation = sessionGeneration();
    pending.current = true;
    setBusy(true);
    setNotice('');
    setFailure('');
    let writeAcknowledged = false;
    try {
      const result = await api<{ defaultPermissions?: number }>(
        '/settings/main',
        {
          method: 'POST',
          body: JSON.stringify({ defaultPermissions: Number(draft) }),
        }
      );
      writeAcknowledged = true;
      if (generation !== sessionGeneration()) return;
      if (result.defaultPermissions !== Number(draft)) {
        setFailure(
          t(
            'lumen.adminGeneral.permissions.confirmFailure',
            'Could not confirm the saved default permissions.'
          )
        );
        return;
      }
      const readback = await api<{ defaultPermissions?: number }>(
        '/settings/main',
        { cache: 'no-store' }
      );
      if (generation !== sessionGeneration()) return;
      if (readback.defaultPermissions !== Number(draft)) {
        setFailure(
          t(
            'lumen.adminGeneral.permissions.confirmFailure',
            'Could not confirm the saved default permissions.'
          )
        );
        return;
      }
      setSaved(draft);
      setNotice(
        t('lumen.adminGeneral.permissions.saved', 'Default permissions saved.')
      );
    } catch (error) {
      if (generation === sessionGeneration()) {
        setFailure(
          writeAcknowledged
            ? t(
                'lumen.adminGeneral.permissions.confirmFailure',
                'Could not confirm the saved default permissions.'
              )
            : friendlyError(
                error,
                t(
                  'lumen.adminGeneral.permissions.saveFailure',
                  'Could not save default permissions.'
                )
              )
        );
      }
    } finally {
      pending.current = false;
      setBusy(false);
      setConfirm(false);
    }
  }

  return (
    <Section
      title={t(
        'lumen.adminGeneral.permissions.title',
        'Default User Permissions'
      )}
      id="default-user-permissions"
    >
      <details ref={editor}>
        <summary>
          {t('lumen.adminGeneral.permissions.edit', 'Edit Default Permissions')}
        </summary>
        <p className="note">
          {t(
            'lumen.adminGeneral.permissions.help',
            'SeerrNG assigns these permissions to new accounts that use the instance defaults.'
          )}
        </p>
        {grantsAdmin && (
          <p className="note">
            {t(
              'lumen.adminGeneral.permissions.adminWarning',
              'This default grants full administrator access.'
            )}
          </p>
        )}
        <div
          className="perm-groups"
          role="group"
          aria-label={t(
            'lumen.adminGeneral.permissions.group',
            'Default Permissions'
          )}
        >
          {permissionGroups.map(([group, options]) => (
            <div className="perm-group" key={group}>
              <h3>{t(`lumen.permissions.group.${groupKey(group)}`, group)}</h3>
              <div className="setlist perm-grid">
                {options.map(([bit, label, messageKey]) => {
                  const description = permissionDescriptions[String(bit)];
                  const helpText = description
                    ? t(description[0], description[1])
                    : t(
                        'lumen.permissions.fallbackHelp',
                        'Grants this capability when enabled for an account.'
                      );
                  return (
                    <SettingRow
                      key={label}
                      label={t(messageKey, label)}
                      help={helpText}
                    >
                      {(controlId) => (
                        <input
                          id={controlId}
                          type="checkbox"
                          aria-label={t(messageKey, label)}
                          checked={(draft & bit) !== 0n}
                          disabled={busy || bit === 2n || grantsAdmin}
                          onChange={(event) => {
                            const checked = event.target.checked;
                            setDraft((current) =>
                              checked ? current | bit : current & ~bit
                            );
                            setNotice('');
                            setFailure('');
                          }}
                        />
                      )}
                    </SettingRow>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
        {failure && (
          <p className="note" role="alert">
            {failure}
          </p>
        )}
        {notice && (
          <p className="note" role="status">
            {notice}
          </p>
        )}
        <div className="toolbar">
          <button
            className="btn btn-primary btn-sm"
            disabled={busy || draft === saved}
            onClick={() => setConfirm(true)}
          >
            {t(
              'lumen.adminGeneral.permissions.save',
              'Save Default Permissions'
            )}
          </button>
        </div>
      </details>
      {confirm && (
        <ConfirmSheet
          title={t(
            'lumen.adminGeneral.permissions.confirmTitle',
            'Save Default Permissions?'
          )}
          body={t(
            'lumen.adminGeneral.permissions.confirmBody',
            'New accounts using the instance defaults will receive these permissions.'
          )}
          confirm={t(
            'lumen.adminGeneral.permissions.save',
            'Save Default Permissions'
          )}
          cancel={t('lumen.adminGeneral.permissions.goBack', 'Go Back')}
          busy={busy}
          onConfirm={() => void save()}
          onClose={() => {
            if (!pending.current) setConfirm(false);
          }}
        />
      )}
    </Section>
  );
}
