import { useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useLumenLocale } from '../i18n';
import { Icon } from '../icons';
import { useDialog } from './useDialog';

// Phones (the same width as the genre sheet) keep a page's filters behind one Filters button:
// the control people flip most stays on the page, the rest opens in a bottom sheet, and each
// filter in use shows as a removable chip on one scrolling line. Wider screens keep the page's
// own inline filters.
const PHONE = '(max-width: 699px)';
const subscribePhone = (cb: () => void) => {
  const m = window.matchMedia(PHONE);
  m.addEventListener('change', cb);
  return () => m.removeEventListener('change', cb);
};
export const usePhone = () =>
  useSyncExternalStore(subscribePhone, () => window.matchMedia(PHONE).matches);

/** Whether the screen is phone-sized right now (no updates; see Section in cards.tsx). */
export const isPhoneNow = () => window.matchMedia(PHONE).matches;

export type AppliedFilter = {
  key: string;
  label: string;
  // the chip's accessible name; defaults to "Remove {label}"
  aria?: string;
  remove: () => void;
};

export function FilterSheet({
  title,
  onClose,
  clear,
  done,
  children,
}: {
  title: string;
  onClose: () => void;
  clear?: ReactNode;
  done: string;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  useDialog(box, onClose);
  return createPortal(
    <div className="sheet-wrap open">
      <div className="sheet-scrim" aria-hidden="true" onClick={onClose} />
      <div
        ref={box}
        className="sheet browse-filter-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="grab" />
        <div className="pk">
          <header className="browse-filter-head">
            <h2>{title}</h2>
          </header>
          {children}
          <div className={clear ? 'pk-foot' : 'pk-foot pk-foot-single'}>
            {clear}
            <button
              type="button"
              className="btn btn-primary"
              data-autofocus
              onClick={onClose}
            >
              {done}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}

export function AppliedFilters({
  chips,
  leading,
}: {
  chips: AppliedFilter[];
  leading?: ReactNode;
}) {
  const { t } = useLumenLocale();
  if (!chips.length && !leading) return null;
  return (
    <div
      className="browse-applied"
      role="group"
      aria-label={t('lumen.browse.activeFilters', 'Active filters')}
    >
      {leading}
      {chips.map((chip) => (
        <button
          key={chip.key}
          type="button"
          className="chip"
          aria-label={
            chip.aria ??
            t('lumen.browse.removeFilter', 'Remove {name}', {
              name: chip.label,
            })
          }
          onClick={chip.remove}
        >
          {chip.label}
          <Icon name="x" size="sm" />
        </button>
      ))}
    </div>
  );
}

// The phone filter area: one row (the page's main switch, then Filters with a count), the
// applied-filter chips, and the sheet. `children` are the sheet's inline controls (laid out
// like the page's toolbar); `panel` is anything below them, such as a More Filters block.
export function PhoneFilterBar({
  primary,
  chips,
  count = chips.length,
  leading,
  clear,
  onClear,
  panel,
  defaultOpen = false,
  bodyLabel,
  children,
}: {
  primary?: ReactNode;
  chips: AppliedFilter[];
  count?: number;
  leading?: ReactNode;
  clear?: ReactNode;
  onClear?: () => void;
  panel?: ReactNode;
  // open from the start (Books: a genre picked on the landing keeps the picker open)
  defaultOpen?: boolean;
  // a name for the sheet's controls, where the page names its filter group
  bodyLabel?: string;
  children?: ReactNode;
}) {
  const { t } = useLumenLocale();
  const [open, setOpen] = useState(defaultOpen);
  const title = t('lumen.browse.filters', 'Filters');
  const clearNode =
    clear ??
    (onClear ? (
      <button
        type="button"
        className="btn btn-quiet btn-sm filters-clear"
        aria-disabled={!count}
        onClick={() => {
          if (count) onClear();
        }}
      >
        {t('lumen.filters.clearAll', 'Clear all')}
      </button>
    ) : undefined);
  const hasSheet = Boolean(children || panel);
  return (
    <div className="phone-filters">
      {(primary || hasSheet) && (
        <div className="toolbar browse-toolbar phone-filter-row">
          {primary}
          {hasSheet && (
            <button
              type="button"
              className="chip browse-filters-btn"
              aria-haspopup="dialog"
              aria-expanded={open}
              onClick={() => setOpen(true)}
            >
              {title}
              {count > 0 && <span className="n">{count}</span>}
            </button>
          )}
        </div>
      )}
      <AppliedFilters chips={chips} leading={leading} />
      {open && hasSheet && (
        <FilterSheet
          title={title}
          onClose={() => setOpen(false)}
          clear={clearNode}
          done={t('lumen.browse.filtersDone', 'Show results')}
        >
          {children && (
            <div
              className="toolbar browse-toolbar browse-filter-body"
              role={bodyLabel ? 'group' : undefined}
              aria-label={bodyLabel}
            >
              {children}
            </div>
          )}
          {panel}
        </FilterSheet>
      )}
    </div>
  );
}
