import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { forget } from '../apiCache';
import { Section } from '../components/cards';
import { ServiceNote } from '../components/extra';
import InstanceAgeGate, {
  type AgeGateSettings,
} from '../components/InstanceAgeGate';
import { SettingRow } from '../components/SettingRow';
import { friendlyError } from '../errors';
import { useApi } from '../hooks';
import { useLumenLocale } from '../i18n';
import { invalidatePublicSettings } from '../mediaServer';
import { sessionGeneration } from '../sessionState';

const endpoint = '/settings/main';

interface AgeRatingMainSettings {
  ageGate?: AgeGateSettings;
  includeAdult?: boolean;
}

function AdultContentSection({ initial }: { initial: boolean }) {
  const { t } = useLumenLocale();
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [failure, setFailure] = useState('');
  const pending = useRef(false);
  const changed = draft !== saved;

  async function save() {
    if (pending.current || !changed) return;
    const generation = sessionGeneration();
    pending.current = true;
    setBusy(true);
    setNotice('');
    setFailure('');
    let writeAcknowledged = false;
    try {
      const result = await api<{ includeAdult?: boolean }>(endpoint, {
        method: 'POST',
        body: JSON.stringify({ includeAdult: draft }),
      });
      writeAcknowledged = true;
      if (generation !== sessionGeneration()) return;
      const readback = await api<{ includeAdult?: boolean }>(endpoint, {
        cache: 'no-store',
      });
      if (generation !== sessionGeneration()) return;
      if (result.includeAdult !== draft || readback.includeAdult !== draft) {
        setFailure(
          t(
            'lumen.ageRating.adultConfirmFailure',
            'Could not confirm the saved adult content setting.'
          )
        );
        return;
      }
      invalidatePublicSettings();
      forget('/settings/public');
      forget(endpoint);
      setSaved(Boolean(readback.includeAdult));
      setDraft(Boolean(readback.includeAdult));
      setNotice(
        t('lumen.ageRating.adultSaved', 'Adult content setting saved.')
      );
    } catch (error) {
      if (generation === sessionGeneration()) {
        setFailure(
          writeAcknowledged
            ? t(
                'lumen.ageRating.adultConfirmFailure',
                'Could not confirm the saved adult content setting.'
              )
            : friendlyError(
                error,
                t(
                  'lumen.ageRating.adultSaveFailure',
                  'Could not save adult content setting.'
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
      id="adult-content"
      title={t(
        'lumen.ageRating.adultTitle',
        'Adult Content in Search & Discovery'
      )}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="setlist">
          <SettingRow
            registryId="admin-include-adult"
            label={t(
              'lumen.discoveryRegions.visibility.includeAdult',
              'Include Adult Content in TMDB Search and Discovery'
            )}
            help={t(
              'lumen.ageRating.adultHelp',
              'Controls whether adult titles can appear in TMDB search and discovery results. Age-gate restrictions still block restricted accounts.'
            )}
          >
            {(controlId) => (
              <input
                id={controlId}
                type="checkbox"
                aria-label={t(
                  'lumen.discoveryRegions.visibility.includeAdult',
                  'Include Adult Content in TMDB Search and Discovery'
                )}
                checked={draft}
                disabled={busy}
                onChange={(event) => {
                  setDraft(event.target.checked);
                  setNotice('');
                  setFailure('');
                }}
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
            disabled={busy || !changed}
          >
            {t('lumen.ageRating.saveAdult', 'Save Adult Content Setting')}
          </button>
        </div>
      </form>
    </Section>
  );
}

export default function AdminAgeRating() {
  const { t } = useLumenLocale();
  const settings = useApi<AgeRatingMainSettings>(endpoint);

  return (
    <>
      <header className="ph">
        <div>
          <h1>{t('lumen.ageRating.title', 'Age Rating')}</h1>
          <p className="note">
            {t(
              'lumen.ageRating.subtitle',
              'Single canonical home for instance-wide age-gate defaults, rating ceilings, and adult TMDB discovery.'
            )}
          </p>
        </div>
        <div className="toolbar">
          <Link className="btn btn-quiet btn-sm" to="/admin/users">
            {t('lumen.adminUsers.title', 'Users')}
          </Link>
          <Link className="btn btn-quiet btn-sm" to="/admin/categories">
            {t('lumen.adminGeneral.mediaCategories', 'Media Categories')}
          </Link>
        </div>
      </header>

      <ServiceNote
        error={settings.error}
        what={t('lumen.ageRating.what', 'age rating settings')}
        retry={settings.reload}
      />

      {!settings.data && !settings.error && (
        <p className="note" role="status">
          {t('lumen.ageRating.loading', 'Loading age rating settings…')}
        </p>
      )}

      {settings.data?.ageGate && (
        <InstanceAgeGate initial={settings.data.ageGate} />
      )}

      {settings.data && (
        <AdultContentSection initial={settings.data.includeAdult === true} />
      )}

      <Section
        id="age-rating-overrides"
        title={t('lumen.ageRating.overridesTitle', 'Per-user overrides')}
      >
        <p className="note">
          {t(
            'lumen.ageRating.overridesHelp',
            'Individual account overrides for age gate and movie or series maturity ceilings live on each user’s profile in Users.'
          )}
        </p>
        <div className="toolbar">
          <Link className="btn btn-quiet btn-sm" to="/admin/users">
            {t('lumen.ageRating.manageUsers', 'Manage User Restrictions')}
          </Link>
          <Link className="btn btn-quiet btn-sm" to="/admin/discovery">
            {t('lumen.admin.dest.discovery', 'Discovery Integrations')}
          </Link>
        </div>
      </Section>
    </>
  );
}
