import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { friendlyError } from '../errors';
import { useApi } from '../hooks';
import { useLumenLocale } from '../i18n';
import {
  groupKey,
  permissionDescriptions,
  permissionGroups,
} from '../permissionOptions';
import { ConfirmSheet } from './ConfirmSheet';
import { ServiceNote } from './extra';
import { SettingRow } from './SettingRow';

interface RequestService {
  id: number;
  name: string;
  isDefault: boolean;
  requestButtonLabel?: string;
}

export default function ManagedPermissions({
  id,
  name,
  actorId,
  actorPermissions,
  onSaved,
}: {
  id: number;
  name: string;
  actorId: number;
  actorPermissions: number;
  onSaved: () => void;
}) {
  const { t } = useLumenLocale();
  const path = `/user/${id}/settings/permissions`;
  const { data, error, reload } = useApi<{
    permissions: number;
    requestServices?: string[];
    contentRestricted?: boolean | null;
  }>(path);
  const radarr = useApi<RequestService[]>('/service/radarr');
  const sonarr = useApi<RequestService[]>('/service/sonarr');
  const [services, setServices] = useState<string[]>();
  const [restriction, setRestriction] = useState<
    'default' | 'restricted' | 'unrestricted'
  >();
  const [draft, setDraft] = useState<bigint>();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const [notice, setNotice] = useState('');
  const working = useRef(false);
  const saved = BigInt(data?.permissions ?? 0);
  const current = draft ?? saved;
  const held = BigInt(actorPermissions);
  const admin = (held & 2n) !== 0n;
  const targetAdmin = (current & 2n) !== 0n;
  const editable = !!data && (admin || (saved & ~held) === 0n);

  const configured = { radarr: radarr.data, sonarr: sonarr.data };
  const serviceKeys = Object.entries(configured).flatMap(([type, entries]) =>
    (entries ?? []).map((service) => `${type}:${service.id}`)
  );
  const available = Object.entries(configured).flatMap(([type, entries]) =>
    (entries ?? [])
      .filter((service) => service.requestButtonLabel && !service.isDefault)
      .map((service) => ({
        key: `${type}:${service.id}`,
        label: `${service.requestButtonLabel} (${service.name})`,
      }))
  );
  const savedServices = data?.requestServices ?? [];
  const selectedServices = services ?? savedServices;
  const servicesChanged =
    !!radarr.data &&
    !!sonarr.data &&
    !!services &&
    (services.length !== savedServices.length ||
      services.some((service) => !savedServices.includes(service)));
  const savedRestriction =
    data?.contentRestricted == null
      ? 'default'
      : data.contentRestricted
        ? 'restricted'
        : 'unrestricted';
  const selectedRestriction = restriction ?? savedRestriction;
  const changed =
    current !== saved ||
    servicesChanged ||
    selectedRestriction !== savedRestriction;

  async function save() {
    if (!editable || !changed || working.current) return;
    working.current = true;
    setBusy(true);
    setFailure('');
    setNotice('');
    try {
      await api(path, {
        method: 'POST',
        body: JSON.stringify({
          permissions: Number(current),
          ...(servicesChanged && {
            requestServices: selectedServices
              .filter((service) => serviceKeys.includes(service))
              .sort(),
          }),
          ...(selectedRestriction !== savedRestriction && {
            contentRestricted:
              selectedRestriction === 'default'
                ? null
                : selectedRestriction === 'restricted',
          }),
        }),
      });
      setDraft(undefined);
      setServices(undefined);
      setRestriction(undefined);
      setNotice(t('lumen.managedPermissions.saved', 'Permissions saved.'));
      reload();
      onSaved();
    } catch (error) {
      setFailure(
        friendlyError(
          error,
          t(
            'lumen.managedPermissions.saveFailure',
            'Could not save permissions.'
          )
        )
      );
    } finally {
      setBusy(false);
      setConfirm(false);
      working.current = false;
    }
  }

  return (
    <div>
      <ServiceNote
        error={error}
        what="permissions"
        title={t(
          'lumen.managedPermissions.loadFailure',
          'Couldn’t load permissions'
        )}
        retryLabel={t('lumen.managedPermissions.retry', 'Retry')}
        retry={reload}
      />
      {!data && !error && (
        <p className="note" role="status">
          {t('lumen.managedPermissions.loading', 'Loading permissions…')}
        </p>
      )}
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
      {data && (
        <details open>
          <summary>
            {t('lumen.managedPermissions.title', 'Explicit Permissions')}
          </summary>
          {!editable && (
            <p className="note">
              {t(
                'lumen.managedPermissions.delegationWarning',
                'This account has permissions outside your delegated access.'
              )}
            </p>
          )}
          {targetAdmin && (
            <p className="note">
              {t(
                'lumen.managedPermissions.adminWarning',
                'Administrators have all permissions.'
              )}
            </p>
          )}
          <div
            className="perm-groups"
            role="group"
            aria-label={t(
              'lumen.managedPermissions.groupLabel',
              'Explicit Permissions'
            )}
          >
            {permissionGroups.map(([group, options]) => (
              <div className="perm-group" key={group}>
                <h3>
                  {t(`lumen.permissions.group.${groupKey(group)}`, group)}
                </h3>
                <div className="setlist perm-grid">
                  {options.map(([bit, label, messageKey]) => {
                    const checked = (current & bit) !== 0n;
                    const disabled =
                      busy ||
                      !editable ||
                      (bit === 2n && actorId !== 1) ||
                      (!admin && (held & bit) === 0n) ||
                      (bit !== 2n && targetAdmin);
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
                            checked={checked}
                            disabled={disabled}
                            onChange={(event) => {
                              setNotice('');
                              setDraft(
                                event.target.checked
                                  ? current | bit
                                  : current & ~bit
                              );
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
          <div className="setlist" style={{ marginTop: 10 }}>
            <SettingRow
              field
              helpId="managed-user-age-gate"
              label={t('lumen.managedPermissions.ageGate', 'Age Gate')}
            >
              {(controlId) => (
                <select
                  id={controlId}
                  className="cfg-select"
                  value={selectedRestriction}
                  disabled={busy || !editable}
                  onChange={(event) =>
                    setRestriction(
                      event.target.value as typeof selectedRestriction
                    )
                  }
                >
                  <option value="default">
                    {t(
                      'lumen.managedPermissions.ageGate.default',
                      'Use Server Default'
                    )}
                  </option>
                  <option value="restricted">
                    {t(
                      'lumen.managedPermissions.ageGate.restricted',
                      'Restricted'
                    )}
                  </option>
                  <option value="unrestricted">
                    {t(
                      'lumen.managedPermissions.ageGate.unrestricted',
                      'Unrestricted'
                    )}
                  </option>
                </select>
              )}
            </SettingRow>
          </div>
          <div className="toolbar">
            <Link className="btn btn-quiet btn-sm" to="/admin/age-rating">
              {t(
                'lumen.ageRating.instanceDefaultsLink',
                'View instance age rating defaults'
              )}
            </Link>
          </div>
          <ServiceNote
            error={radarr.error}
            what="Radarr destinations"
            title={t(
              'lumen.managedPermissions.radarrLoadFailure',
              'Couldn’t load Radarr destinations'
            )}
            retryLabel={t('lumen.managedPermissions.retry', 'Retry')}
            retry={radarr.reload}
          />
          <ServiceNote
            error={sonarr.error}
            what="Sonarr destinations"
            title={t(
              'lumen.managedPermissions.sonarrLoadFailure',
              'Couldn’t load Sonarr destinations'
            )}
            retryLabel={t('lumen.managedPermissions.retry', 'Retry')}
            retry={sonarr.reload}
          />
          {!!radarr.data && !!sonarr.data && !!available.length && (
            <div
              className="setlist"
              role="group"
              aria-label={t(
                'lumen.managedPermissions.destinationsLabel',
                'Request Destinations'
              )}
            >
              {available.map(({ key, label }) => (
                <SettingRow
                  key={key}
                  helpId="managed-user-request-dest"
                  label={label}
                >
                  {(controlId) => (
                    <input
                      id={controlId}
                      type="checkbox"
                      checked={selectedServices.includes(key)}
                      disabled={busy || !editable}
                      onChange={(event) => {
                        setServices(
                          event.target.checked
                            ? [...selectedServices, key]
                            : selectedServices.filter((entry) => entry !== key)
                        );
                      }}
                    />
                  )}
                </SettingRow>
              ))}
            </div>
          )}
          <div className="toolbar">
            <button
              className="btn btn-tonal btn-sm"
              disabled={busy || !editable || !changed}
              onClick={() => setConfirm(true)}
            >
              {t('lumen.managedPermissions.save', 'Save Permissions')}
            </button>
          </div>
        </details>
      )}
      {confirm && (
        <ConfirmSheet
          title={t(
            'lumen.managedPermissions.confirmTitle',
            'Save permissions for {name}?',
            { name }
          )}
          body={t(
            'lumen.managedPermissions.confirmBody',
            'The new permissions take effect immediately.'
          )}
          confirm={t('lumen.managedPermissions.save', 'Save Permissions')}
          cancel={t('lumen.managedPermissions.goBack', 'Go Back')}
          busy={busy}
          onConfirm={() => void save()}
          onClose={() => {
            if (!working.current) setConfirm(false);
          }}
        />
      )}
    </div>
  );
}
