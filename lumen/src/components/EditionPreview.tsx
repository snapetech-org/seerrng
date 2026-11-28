import { useLumenLocale } from '../i18n';

// Edition and narration pickers show the first few rows; the rest open with "All N editions".
export const EDITION_PREVIEW = 4;

// Only folds when it hides at least two rows. A row kept by `keep` (the selection) always shows.
export const foldsEditions = (count: number) => count > EDITION_PREVIEW + 1;

export function previewRows<T>(
  rows: T[],
  open: boolean,
  keep: (row: T) => boolean
): T[] {
  if (open || !foldsEditions(rows.length)) return rows;
  return rows.filter((row, i) => i < EDITION_PREVIEW || keep(row));
}

export function MoreEditions({
  open,
  onToggle,
  label,
}: {
  open: boolean;
  onToggle: () => void;
  // the closed label, e.g. "All 12 editions"
  label: string;
}) {
  const { t } = useLumenLocale();
  return (
    <button
      type="button"
      className="more-link"
      aria-expanded={open}
      onClick={onToggle}
    >
      {open ? t('lumen.detail.showFewer', 'Show fewer') : label}
    </button>
  );
}
