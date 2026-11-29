import { useEffect, useRef, type RefObject } from 'react';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

// Sheets can stack (a genre sheet opened from inside the filter sheet, both mounted at once):
// the page stays inert and unscrollable until the last one closes, and Escape / Tab belong to
// the one on top (highest z-index, then the later one in the document).
let openDialogs = 0;
let pageOverflow = '';
function topDialog() {
  let top: Element | null = null;
  let topZ = -Infinity;
  for (const modal of document.querySelectorAll('[aria-modal="true"]')) {
    const wrap = modal.closest('.sheet-wrap') ?? modal;
    const z = Number(getComputedStyle(wrap).zIndex) || 0;
    if (z >= topZ) {
      top = modal;
      topZ = z;
    }
  }
  return top;
}

// Shared behaviour of the sheets that set aria-modal: focus moves in on open, Tab stays inside,
// Escape closes, the page behind can't be reached (inert) or scrolled, and focus goes back to
// whatever opened the dialog when it closes.
export function useDialog(
  ref: RefObject<HTMLElement | null>,
  onClose: () => void
) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    const opener = document.activeElement as HTMLElement | null;
    const root = document.getElementById('root');
    if (openDialogs === 0) pageOverflow = document.body.style.overflow;
    openDialogs += 1;
    if (root) root.inert = true;
    document.body.style.overflow = 'hidden';
    if (!box.hasAttribute('tabindex')) box.tabIndex = -1;
    // the control marked data-autofocus (the safe choice in a confirmation), else the first
    // control, else the dialog itself
    (
      box.querySelector<HTMLElement>('[data-autofocus]') ||
      box.querySelector<HTMLElement>(FOCUSABLE) ||
      box
    ).focus({
      preventScroll: true,
    });
    const onKey = (e: KeyboardEvent) => {
      const top = topDialog();
      if (top && top !== box) return;
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeRef.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const items = [...box.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
        (x) => x.offsetParent !== null || x === document.activeElement
      );
      if (!items.length) {
        e.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const at = document.activeElement;
      if (e.shiftKey && (at === first || at === box)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && at === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      openDialogs = Math.max(0, openDialogs - 1);
      if (openDialogs === 0) {
        if (root) root.inert = false;
        document.body.style.overflow = pageOverflow;
      }
      if (opener && document.contains(opener))
        opener.focus({ preventScroll: true });
    };
  }, [ref]);
}
