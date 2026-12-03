import { useRef, useState } from 'react';
import { api } from '../api';
import { forget } from '../apiCache';
import { friendlyError } from '../errors';
import { useLumenLocale } from '../i18n';
import { movieCertifications, tvCertifications } from '../maturityRatings';
import { invalidatePublicSettings } from '../mediaServer';
import { sessionGeneration } from '../sessionState';
import { Section } from './cards';
import { SettingRow } from './SettingRow';

export interface AgeGateSettings {
  defaultRestricted: boolean;
  maxMovieCertification: string;
  maxTvCertification: string;
  certificationCountry: string;
}

const limits = [
  [
    'maxMovieCertification',
    'Highest Movie Rating',
    movieCertifications,
    'admin-age-gate-movie-max',
  ],
  [
    'maxTvCertification',
    'Highest Series Rating',
    tvCertifications,
    'admin-age-gate-tv-max',
  ],
] as const;

export default function InstanceAgeGate({
  initial,
}: {
  initial: AgeGateSettings;
}) {
  const { t } = useLumenLocale();
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const [notice, setNotice] = useState('');
  const pending = useRef(false);
  const values = {
    ...draft,
    certificationCountry: draft.certificationCountry.trim().toUpperCase(),
  };
  const changed = (Object.keys(values) as (keyof AgeGateSettings)[]).filter(
    (key) => values[key] !== saved[key]
  );
  const validCountry = /^[A-Z]{2}$/.test(values.certificationCountry);

  function change<Key extends keyof AgeGateSettings>(
    key: Key,
    value: AgeGateSettings[Key]
  ) {
    setDraft((current) => ({ ...current, [key]: value }));
    setNotice('');
    setFailure('');
  }

  async function save() {
    if (pending.current || !changed.length || !validCountry) return;
    const generation = sessionGeneration();
    pending.current = true;
    setBusy(true);
    setNotice('');
    setFailure('');
    try {
      const result = await api<{ ageGate?: AgeGateSettings }>(
        '/settings/main',
        {
          method: 'POST',
          body: JSON.stringify({
            ageGate: Object.fromEntries(
              changed.map((key) => [key, values[key]])
            ),
          }),
        }
      );
      if (generation !== sessionGeneration()) return;
      const readback = await api<{ ageGate?: AgeGateSettings }>(
        '/settings/main'
      );
      if (generation !== sessionGeneration()) return;
      if (
        !result.ageGate ||
        !readback.ageGate ||
        changed.some(
          (key) =>
            result.ageGate?.[key] !== values[key] ||
            readback.ageGate?.[key] !== values[key]
        )
      ) {
        setFailure(
          t(
            'lumen.adminCategories.ageGateConfirmFailure',
            'Could not confirm the saved Age Gate settings.'
          )
        );
        return;
      }
      invalidatePublicSettings();
      forget('/settings/public');
      setSaved(readback.ageGate);
      setDraft(readback.ageGate);
      setNotice(
        t('lumen.adminCategories.ageGateSaved', 'Age Gate settings saved.')
      );
    } catch (error) {
      if (generation === sessionGeneration()) {
        setFailure(
          friendlyError(
            error,
            t(
              'lumen.adminCategories.ageGateSaveFailure',
              'Could not save Age Gate settings.'
            ),
            t
          )
        );
      }
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <Section
      id="age-gate"
      title={t(
        'components.Settings.SettingsCategories.ageGateTitle',
        'Age Gate'
      )}
    >
      <p className="note">
        {t(
          'components.Settings.SettingsCategories.ageGateDescription',
          'Restricted accounts cannot see or request Adult content, and mature titles are hidden server-side using available ratings and tags.'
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
            id="age-gate-default"
            registryId="admin-age-gate-default"
            label={t(
              'components.Settings.SettingsCategories.ageGateDefault',
              'Restrict Accounts by Default'
            )}
            help={t(
              'components.Settings.SettingsCategories.ageGateDefaultDescription',
              'Applies to accounts without an explicit restriction setting. Administrators are exempt.'
            )}
          >
            {(controlId) => (
              <input
                id={controlId}
                type="checkbox"
                aria-label={t(
                  'components.Settings.SettingsCategories.ageGateDefault',
                  'Restrict Accounts by Default'
                )}
                checked={draft.defaultRestricted}
                disabled={busy}
                onChange={(event) =>
                  change('defaultRestricted', event.target.checked)
                }
              />
            )}
          </SettingRow>
          {limits.map(([key, label, options, helpId]) => (
            <SettingRow
              id={`age-gate-${key}`}
              key={key}
              field
              helpId={helpId}
              label={t(
                `components.Settings.SettingsCategories.${key === 'maxMovieCertification' ? 'ageGateMovieMax' : 'ageGateTvMax'}`,
                label
              )}
            >
              {(controlId) => (
                <select
                  id={controlId}
                  className="cfg-input"
                  aria-label={t(
                    `components.Settings.SettingsCategories.${key === 'maxMovieCertification' ? 'ageGateMovieMax' : 'ageGateTvMax'}`,
                    label
                  )}
                  disabled={busy}
                  value={draft[key]}
                  onChange={(event) => change(key, event.target.value)}
                >
                  {options.map((rating) => (
                    <option key={rating}>{rating}</option>
                  ))}
                </select>
              )}
            </SettingRow>
          ))}
          <SettingRow
            id="age-gate-country"
            field
            registryId="admin-age-gate-country"
            label={t(
              'components.Settings.SettingsCategories.ageGateCountry',
              'Rating Country'
            )}
            help={t(
              'components.Settings.SettingsCategories.ageGateCountryDescription',
              'Enter a two-letter country code such as US.'
            )}
          >
            {(controlId) => (
              <input
                id={controlId}
                className="cfg-input"
                aria-label={t(
                  'components.Settings.SettingsCategories.ageGateCountry',
                  'Rating Country'
                )}
                maxLength={2}
                disabled={busy}
                value={draft.certificationCountry}
                onChange={(event) =>
                  change('certificationCountry', event.target.value)
                }
              />
            )}
          </SettingRow>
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
            disabled={busy || !changed.length || !validCountry}
          >
            {t('lumen.adminCategories.saveAgeGate', 'Save Age Gate')}
          </button>
        </div>
      </form>
    </Section>
  );
}
