import { useLumenLocale } from '../i18n';
import { SettingRow } from './SettingRow';

export const mediaCategoryLabels = {
  movie: 'Movies',
  tv: 'Series',
  music: 'Music',
  ebook: 'Ebooks',
  audiobook: 'Audiobooks',
  comic: 'Comics',
  magazine: 'Magazines',
  adult: 'Adult',
  sports: 'Sports',
  retro: 'Retro Software',
  modern: 'Modern Software',
  game: 'Games',
};

const mediaCategoryDescriptionIds: Partial<
  Record<keyof typeof mediaCategoryLabels, string>
> = {
  movie: 'movieDescription',
  tv: 'tvDescription',
  music: 'musicDescription',
  ebook: 'ebookDescription',
  audiobook: 'audiobookDescription',
  comic: 'comicDescription',
  magazine: 'magazineDescription',
  retro: 'retroDescription',
  modern: 'modernDescription',
  game: 'gameDescription',
};

export default function MediaCategorySwitches({
  values,
  disabled,
  disableUnavailable = false,
  onChange,
}: {
  values: Record<string, boolean | undefined>;
  disabled: boolean;
  disableUnavailable?: boolean;
  showDescriptions?: boolean;
  onChange: (key: string, enabled: boolean) => void;
}) {
  const { t } = useLumenLocale();
  return (
    <div
      className="setlist"
      role="group"
      aria-label={t(
        'components.Settings.SettingsCategories.groupTitle',
        'Enabled Media Categories'
      )}
    >
      {Object.entries(mediaCategoryLabels).map(([key, label]) => {
        const category = key as keyof typeof mediaCategoryLabels;
        const descriptionId = mediaCategoryDescriptionIds[category];
        const labelId =
          category === 'sports'
            ? 'lumen.mediaCategory.sports'
            : `components.Settings.SettingsCategories.${category}`;
        const localizedLabel = t(labelId, label);
        const description = descriptionId
          ? t(
              `components.Settings.SettingsCategories.${descriptionId}`,
              `${label} discovery and requests.`
            )
          : undefined;
        const helpId =
          category === 'adult'
            ? 'admin-category-adult'
            : category === 'sports'
              ? 'admin-category-sports'
              : undefined;
        return (
          <SettingRow
            key={key}
            helpId={helpId}
            label={localizedLabel}
            help={description}
          >
            {(controlId) => (
              <input
                id={controlId}
                type="checkbox"
                aria-label={localizedLabel}
                disabled={
                  disabled || (disableUnavailable && values[key] === undefined)
                }
                checked={values[key] ?? false}
                onChange={(event) => onChange(key, event.target.checked)}
              />
            )}
          </SettingRow>
        );
      })}
    </div>
  );
}
