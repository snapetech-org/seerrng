import { connectionHostsPath, type Host } from '../api';
import { useApi } from '../hooks';
import { useLumenLocale } from '../i18n';
import { SettingRow } from './SettingRow';

export function SavedConnectionHost({
  disabled,
  onSelect,
}: {
  disabled: boolean;
  onSelect: (hostname: string) => void;
}) {
  const { t } = useLumenLocale();
  const hosts = useApi<Host[]>(connectionHostsPath);
  if (!hosts.data?.length) return null;

  return (
    <SettingRow
      field
      helpId="saved-connection-host"
      label={t('lumen.savedConnectionHost.label', 'Saved Connection Host')}
    >
      {(controlId) => (
        <select
          id={controlId}
          className="cfg-select"
          disabled={disabled}
          value=""
          onChange={(event) => {
            if (event.target.value) onSelect(event.target.value);
          }}
        >
          <option value="">
            {t('lumen.savedConnectionHost.choose', 'Choose a Saved Host')}
          </option>
          {hosts.data!.map(({ name, hostname }) => (
            <option key={name} value={hostname}>
              {name}
            </option>
          ))}
        </select>
      )}
    </SettingRow>
  );
}
