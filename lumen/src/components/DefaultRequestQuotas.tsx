import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { friendlyError } from '../errors';
import { useLumenLocale } from '../i18n';
import { quotaCategories } from '../quotaCategories';
import { sessionGeneration } from '../sessionState';
import { Section } from './cards';
import { HelpTip, RelatedSettingFooter, SettingRow } from './SettingRow';

const categories = { ...quotaCategories, adult: 'Adult' };
const fields = [
  ['quotaLimit', 'Request Limit', 'admin-quota-limit'],
  ['quotaDays', 'Quota Days', 'admin-quota-days'],
] as const;

type Category = keyof typeof categories;
type Quota = Partial<Record<(typeof fields)[number][0], number>>;
export type DefaultQuotas = Partial<Record<Category, Quota>>;
type Draft = Partial<Record<keyof Quota, string>>;

export default function DefaultRequestQuotas({
  initial,
  showPermissionsLink,
  relatedLinks,
}: {
  initial: DefaultQuotas;
  showPermissionsLink: boolean;
  relatedLinks?: readonly { label: string; to: string }[];
}) {
  const { t } = useLumenLocale();
  const [saved, setSaved] = useState(initial);
  const [drafts, setDrafts] = useState<Partial<Record<Category, Draft>>>({});
  const available = (Object.keys(categories) as Category[]).filter(
    (key) => saved[key]
  );
  const [selection, setSelection] = useState<Category>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [failure, setFailure] = useState('');
  const pending = useRef(false);
  const category = selection ?? available[0];
  const quota = saved[category];
  const draft = drafts[category];
  const changed = fields.flatMap(([key]) => {
    const raw = draft?.[key];
    return raw !== undefined &&
      (raw === '' || Number(raw) !== (quota?.[key] ?? 0))
      ? [[key, raw] as const]
      : [];
  });
  const valid = changed.every(
    ([, value]) => /^\d+$/.test(value) && Number(value) <= 10_000
  );

  async function save() {
    if (!quota || !changed.length || !valid || pending.current) return;
    const generation = sessionGeneration();
    pending.current = true;
    setBusy(true);
    setNotice('');
    setFailure('');
    let writeAcknowledged = false;
    try {
      const result = await api<{ defaultQuotas?: DefaultQuotas }>(
        '/settings/main',
        {
          method: 'POST',
          body: JSON.stringify({
            defaultQuotas: {
              [category]: Object.fromEntries(
                changed.map(([key, value]) => [key, Number(value)])
              ),
            },
          }),
        }
      );
      writeAcknowledged = true;
      if (generation !== sessionGeneration()) return;
      const mutationResult = result.defaultQuotas?.[category];
      if (
        !mutationResult ||
        changed.some(([key, value]) => mutationResult[key] !== Number(value))
      ) {
        setFailure(
          t(
            'lumen.adminGeneral.quotas.confirmFailure',
            'Could not confirm the saved default quota.'
          )
        );
        return;
      }
      const readback = await api<{ defaultQuotas?: DefaultQuotas }>(
        '/settings/main',
        { cache: 'no-store' }
      );
      if (generation !== sessionGeneration()) return;
      const confirmed = readback.defaultQuotas?.[category];
      if (
        !confirmed ||
        changed.some(([key, value]) => confirmed[key] !== Number(value))
      ) {
        setFailure(
          t(
            'lumen.adminGeneral.quotas.confirmFailure',
            'Could not confirm the saved default quota. Try again.'
          )
        );
        return;
      }
      setSaved((current) => ({ ...current, [category]: confirmed }));
      setDrafts((current) => ({ ...current, [category]: undefined }));
      setNotice(
        t('lumen.adminGeneral.quotas.saved', 'Default request quota saved.')
      );
    } catch (error) {
      if (generation === sessionGeneration()) {
        setFailure(
          writeAcknowledged
            ? t(
                'lumen.adminGeneral.quotas.confirmFailure',
                'Could not confirm the saved default quota. Try again.'
              )
            : friendlyError(
                error,
                t(
                  'lumen.adminGeneral.quotas.saveFailure',
                  'Could not save the default quota.'
                )
              )
        );
      }
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  if (!quota) return null;
  return (
    <Section
      title={t('lumen.adminGeneral.quotas.title', 'Default Request Quotas')}
      id="default-request-quotas"
      link={[
        t(
          'lumen.adminGeneral.quotas.categoriesLink',
          'Default User Categories'
        ),
        '/admin/categories#default-user-categories',
      ]}
      action={
        <span className="toolbar">
          <HelpTip
            label={t(
              'lumen.adminGeneral.quotas.title',
              'Default Request Quotas'
            )}
            text={t(
              'lumen.adminGeneral.quotas.helpDetails',
              'A request limit of 0 allows unlimited requests. With a positive limit, 0 quota days counts requests across all time.'
            )}
          />
          {showPermissionsLink && (
            <Link to="#default-user-permissions">
              {t(
                'lumen.adminGeneral.quotas.permissionsLink',
                'Default User Permissions'
              )}
            </Link>
          )}
        </span>
      }
    >
      <p className="note">
        {t(
          'lumen.adminGeneral.quotas.shortHelp',
          'Default quotas apply to accounts without a per-user override.'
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
            helpId="admin-quota-type"
            label={t(
              'lumen.adminGeneral.quotas.categoryLabel',
              'Quota Media Type'
            )}
          >
            {(controlId) => (
              <select
                id={controlId}
                className="cfg-select"
                value={category}
                disabled={busy}
                onChange={(event) => {
                  setSelection(event.target.value as Category);
                  setFailure('');
                  setNotice('');
                }}
              >
                {available.map((key) => (
                  <option key={key} value={key}>
                    {t(
                      `lumen.adminGeneral.quotas.category.${key}`,
                      categories[key]
                    )}
                  </option>
                ))}
              </select>
            )}
          </SettingRow>
          {fields.map(([key, label, helpId]) => (
            <SettingRow
              field
              key={key}
              helpId={helpId}
              label={t(`lumen.adminGeneral.quotas.${key}`, label)}
            >
              {(controlId) => (
                <input
                  id={controlId}
                  className="cfg-input"
                  type="number"
                  min={0}
                  max={10000}
                  required
                  disabled={busy}
                  value={draft?.[key] ?? quota[key] ?? 0}
                  onChange={(event) => {
                    const value = event.target.value;
                    setDrafts((current) => ({
                      ...current,
                      [category]: { ...current[category], [key]: value },
                    }));
                    setNotice('');
                    setFailure('');
                  }}
                />
              )}
            </SettingRow>
          ))}
        </div>
        <div className="toolbar">
          <button
            className="btn btn-primary btn-sm"
            disabled={busy || !valid || !changed.length}
          >
            {t('lumen.adminGeneral.quotas.save', 'Save Default Quota')}
          </button>
        </div>
      </form>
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
      {relatedLinks && <RelatedSettingFooter links={relatedLinks} />}
    </Section>
  );
}
