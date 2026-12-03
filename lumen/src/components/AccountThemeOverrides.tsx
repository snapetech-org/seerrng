import { advancedThemePresets } from '@app/utils/advancedThemePresets';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { friendlyError } from '../errors';
import { useLumenLocale } from '../i18n';
import { sessionGeneration } from '../sessionState';
import {
  isThemeColor,
  normalizeThemeColor,
  themeColors,
} from '../themeOverrides';
import { Section } from './cards';
import { ConfirmSheet } from './ConfirmSheet';
import { SettingRow } from './SettingRow';

export default function AccountThemeOverrides() {
  const { t } = useLumenLocale();
  const { user, refresh } = useAuth();
  const saved = user?.settings?.advancedThemeOverrides;
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [editingJson, setEditingJson] = useState(false);
  const [json, setJson] = useState('{}');
  const [jsonBase, setJsonBase] = useState<Record<string, string | number>>({});
  const [selectedPreset, setSelectedPreset] = useState(
    typeof saved?.preset === 'string' ? saved.preset : ''
  );
  const [confirmReset, setConfirmReset] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const pending = useRef(false);
  const resettableKeys = Object.keys(saved ?? {});
  const overrideLabel = (key: string) => {
    if (key === 'preset')
      return t('lumen.account.themePreset', 'Built-in Theme Preset');
    const match = themeColors.find(([token]) => token === key);
    return match ? t(match[3], match[2]) : key;
  };
  const dirty = Object.keys(draft).length > 0;
  const jsonDirty = json !== JSON.stringify(jsonBase, null, 2);
  const invalid = Object.values(draft).some(
    (value) => value.trim() !== '' && !isThemeColor(value.trim())
  );

  useEffect(() => {
    setSelectedPreset(typeof saved?.preset === 'string' ? saved.preset : '');
  }, [saved?.preset]);

  function applyPreset() {
    const preset = advancedThemePresets.find(
      (item) => item.id === selectedPreset
    );
    if (!preset || !user) return;
    let current: Record<string, string | number> = { ...(saved ?? {}) };
    for (const [key, value] of Object.entries(draft)) {
      if (value.trim()) current[key] = value.trim();
      else delete current[key];
    }
    if (editingJson) {
      try {
        const parsed: unknown = JSON.parse(json);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
          throw new Error();
        const entries = Object.entries(parsed);
        if (
          entries.some(
            ([, value]) =>
              typeof value !== 'string' && typeof value !== 'number'
          )
        )
          throw new Error();
        current = { ...current, ...Object.fromEntries(entries) };
      } catch {
        setNotice('');
        setError(
          t(
            'lumen.account.themeOverrideInvalidJson',
            'Enter a JSON object with string or numeric override values.'
          )
        );
        return;
      }
    }
    const target = { ...preset.overrides, ...current, preset: preset.id };
    const changes: Record<string, string | number | null> = Object.fromEntries(
      Object.entries(target).filter(([key, value]) => saved?.[key] !== value)
    );
    for (const key of Object.keys(saved ?? {}))
      if (!Object.hasOwn(target, key)) changes[key] = null;
    if (Object.keys(changes).length === 0) return;
    void save(changes);
  }

  async function save(
    changes: Record<string, string | number | null>,
    reset = false
  ) {
    if (!user || pending.current || Object.keys(changes).length === 0) return;
    const generation = sessionGeneration();
    pending.current = true;
    setBusy(true);
    setNotice('');
    setError('');
    try {
      await api(`/user/${user.id}/settings/advanced-theme`, {
        method: 'POST',
        body: JSON.stringify({ changes }),
      });
      const confirmed = await refresh();
      if (generation !== sessionGeneration()) return;
      const readback = confirmed?.settings?.advancedThemeOverrides;
      if (
        !confirmed ||
        Object.keys(changes).some((key) => {
          const expected = changes[key];
          const actual = readback?.[key] ?? null;
          return (
            actual !== expected &&
            !(
              isThemeColor(expected) &&
              normalizeThemeColor(actual) === normalizeThemeColor(expected)
            )
          );
        })
      ) {
        setError(
          t(
            'lumen.account.themeOverrideConfirmFailure',
            'The server accepted the save, but Lumen could not confirm the updated colors.'
          )
        );
        return;
      }
      setDraft({});
      if (reset) setSelectedPreset('');
      if (editingJson) openJson(readback ?? {});
      setNotice(
        t(
          reset
            ? 'lumen.account.themeOverridesReset'
            : editingJson
              ? 'pages.profile.advancedTheme.saved'
              : 'lumen.account.themeColorsSaved',
          reset
            ? 'Theme overrides cleared.'
            : editingJson
              ? 'Your theme overrides were saved.'
              : 'Theme colors saved.'
        )
      );
    } catch (cause) {
      if (generation === sessionGeneration())
        setError(
          friendlyError(
            cause,
            t(
              'lumen.account.themeColorsSaveFailure',
              'Could not save theme colors.'
            )
          )
        );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  function openJson(value: Record<string, string | number>) {
    setJsonBase(value);
    setJson(JSON.stringify(value, null, 2));
  }

  function saveJson() {
    try {
      const parsed: unknown = JSON.parse(json);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
        throw new Error();
      const values = Object.entries(parsed);
      if (
        values.some(
          ([, value]) => typeof value !== 'string' && typeof value !== 'number'
        )
      )
        throw new Error();
      const changes = new Map<string, string | number | null>();
      for (const key of Object.keys(jsonBase))
        if (!Object.hasOwn(parsed, key)) changes.set(key, null);
      for (const [key, value] of values)
        if (jsonBase[key] !== value) changes.set(key, value);
      void save(Object.fromEntries(changes));
    } catch {
      setNotice('');
      setError('Enter a JSON object with string or numeric override values.');
    }
  }

  return (
    <Section
      title={t('pages.profile.advancedTheme.title', 'Advanced Theme Overrides')}
      id="advanced-theme"
    >
      <div className="toolbar">
        <button
          className="btn btn-quiet btn-sm"
          type="button"
          disabled={busy || dirty}
          onClick={() => {
            setNotice('');
            setError('');
            if (!editingJson && !jsonDirty) openJson(saved ?? {});
            setEditingJson(!editingJson);
          }}
        >
          {t(
            editingJson
              ? 'lumen.account.themeEditColors'
              : 'lumen.account.themeEditAll',
            editingJson ? 'Edit Theme Colors' : 'Edit All Overrides'
          )}
        </button>
      </div>
      {!editingJson ? (
        <p className="note">
          {t(
            'lumen.account.themeColorHelp',
            'Enter a hex color such as #2950e0, or clear the field to use the default.'
          )}
        </p>
      ) : (
        <p className="note">
          {t(
            'lumen.account.themeJsonHelp',
            'Edit the account override object. Remove a key to restore its default.'
          )}
        </p>
      )}
      <div className="setlist">
        <SettingRow
          id="theme-preset"
          field
          helpId="theme-preset"
          label={t('lumen.account.themePreset', 'Built-in Theme Preset')}
          helpKey="lumen.account.themePresetHelp"
          help="Applying a preset saves it to your account and keeps existing override values, which continue to take precedence."
        >
          {(inputId) => (
            <select
              id={inputId}
              className="cfg-input"
              value={selectedPreset}
              disabled={busy}
              onChange={(event) => setSelectedPreset(event.target.value)}
            >
              <option value="">
                {t('lumen.account.themePresetPlaceholder', 'Choose a preset')}
              </option>
              {advancedThemePresets.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.name}
                </option>
              ))}
            </select>
          )}
        </SettingRow>
        <div className="toolbar">
          <button
            id="reset-theme-overrides"
            className="btn btn-quiet btn-sm"
            type="button"
            disabled={busy || !selectedPreset || invalid}
            onClick={applyPreset}
          >
            {t('lumen.account.applyThemePreset', 'Apply Theme Preset')}
          </button>
          <button
            id="reset-theme-overrides"
            className="btn btn-quiet btn-sm"
            type="button"
            disabled={busy || resettableKeys.length === 0}
            onClick={() => setConfirmReset(true)}
          >
            {t('lumen.account.resetThemeOverrides', 'Reset Theme Overrides')}
          </button>
        </div>
      </div>
      <form
        id="theme-colors"
        onSubmit={(event) => {
          event.preventDefault();
          if (editingJson) saveJson();
          else if (dirty && !invalid)
            void save(
              Object.fromEntries(
                Object.entries(draft).map(([key, value]) => [
                  key,
                  value.trim() || null,
                ])
              )
            );
        }}
      >
        {editingJson ? (
          <div className="setlist">
            <SettingRow
              id="theme-json"
              field
              helpId="theme-json"
              label={t(
                'lumen.account.themeOverrideJson',
                'Theme Override JSON'
              )}
            >
              {(inputId) => (
                <textarea
                  id={inputId}
                  className="cfg-json"
                  rows={10}
                  spellCheck={false}
                  value={json}
                  disabled={busy}
                  onChange={(event) => setJson(event.target.value)}
                />
              )}
            </SettingRow>
          </div>
        ) : (
          <div className="setlist">
            {themeColors.map(([key, , label, messageKey]) => (
              <SettingRow
                key={key}
                field
                helpId="theme-color"
                label={t(messageKey, label)}
              >
                {(inputId) => (
                  <input
                    id={inputId}
                    className="cfg-input"
                    value={draft[key] ?? saved?.[key] ?? ''}
                    maxLength={7}
                    disabled={busy}
                    onChange={(event) =>
                      setDraft({ ...draft, [key]: event.target.value })
                    }
                  />
                )}
              </SettingRow>
            ))}
          </div>
        )}
        {error && (
          <p className="note" role="alert">
            {error ===
            'Enter a JSON object with string or numeric override values.'
              ? t(
                  'lumen.account.themeOverrideInvalidJson',
                  'Enter a JSON object with string or numeric override values.'
                )
              : error}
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
            type="submit"
            disabled={busy || (editingJson ? !jsonDirty : !dirty || invalid)}
          >
            {t(
              editingJson
                ? 'pages.profile.advancedTheme.save'
                : 'lumen.account.saveThemeColors',
              editingJson ? 'Save overrides' : 'Save Theme Colors'
            )}
          </button>
        </div>
      </form>
      {confirmReset && (
        <ConfirmSheet
          title={t(
            'lumen.account.resetThemeOverridesQuestion',
            'Reset theme overrides?'
          )}
          body={t(
            'lumen.account.resetThemeOverridesConfirmHelp',
            'The following settings will be reset:'
          )}
          confirm={t('lumen.me.reset', 'Reset')}
          cancel={t('lumen.common.cancel', 'Cancel')}
          busy={busy}
          onClose={() => {
            if (!pending.current) setConfirmReset(false);
          }}
          onConfirm={() => {
            const changes = Object.fromEntries(
              resettableKeys.map((key) => [key, null])
            );
            setConfirmReset(false);
            void save(changes, true);
          }}
        >
          <ul className="reset-list">
            {resettableKeys.map((key) => (
              <li key={key}>{overrideLabel(key)}</li>
            ))}
          </ul>
        </ConfirmSheet>
      )}
    </Section>
  );
}
