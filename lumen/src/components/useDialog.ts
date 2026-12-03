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

// Drag to dismiss: on phones a sheet rises from the bottom, and pulling its grab handle or
// header down closes it like Escape does (so a sheet that refuses to close while it is busy
// refuses this too and springs back).
const DRAG_HANDLE =
  '.grab, .pk > header, .pk-head, .sheet-head, [data-sheet-handle]';
const NOT_A_HANDLE =
  'button, a, input, select, textarea, label, summary, [role="button"], [contenteditable="true"]';
const DISMISS_DISTANCE = 100; // px pulled down
const FLICK_SPEED = 0.5; // px per ms, for a quick flick that ends sooner
const reducedMotion = () =>
  typeof matchMedia === 'function' &&
  matchMedia('(prefers-reduced-motion: reduce)').matches;

function useDragToDismiss(
  ref: RefObject<HTMLElement | null>,
  closeRef: { current: () => void }
) {
  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    let drag: {
      id: number;
      startY: number;
      lastY: number;
      lastT: number;
      speed: number;
      dy: number;
    } | null = null;
    // a bottom sheet (phones); tablets and desktops show a centred dialog instead
    const isBottomSheet = () => {
      const rect = box.getBoundingClientRect();
      return Math.abs(window.innerHeight - rect.bottom) < 2;
    };
    const scrolledToTop = () =>
      box.scrollTop <= 0 &&
      [...box.querySelectorAll<HTMLElement>('.pk, .body')].every(
        (part) => part.scrollTop <= 0
      );
    const settle = () => {
      if (!box.isConnected) return;
      if (reducedMotion()) {
        box.style.transform = '';
        box.style.transition = '';
        return;
      }
      box.style.transition = 'transform 0.2s var(--ease, ease-out)';
      box.style.transform = '';
      window.setTimeout(() => {
        if (box.isConnected && !drag) box.style.transition = '';
      }, 220);
    };
    const onDown = (event: PointerEvent) => {
      if (drag || (event.pointerType === 'mouse' && event.button !== 0)) return;
      const target = event.target instanceof Element ? event.target : null;
      const handle = target?.closest(DRAG_HANDLE);
      if (!target || !handle || !box.contains(handle)) return;
      if (target.closest(NOT_A_HANDLE)) return;
      const top = topDialog();
      if (top && top !== box) return;
      if (!isBottomSheet() || !scrolledToTop()) return;
      drag = {
        id: event.pointerId,
        startY: event.clientY,
        lastY: event.clientY,
        lastT: event.timeStamp,
        speed: 0,
        dy: 0,
      };
      try {
        (handle as HTMLElement).setPointerCapture(event.pointerId);
      } catch {
        // capture is a nicety: moves still reach the sheet while over it
      }
    };
    const onMove = (event: PointerEvent) => {
      if (!drag || event.pointerId !== drag.id) return;
      const elapsed = Math.max(1, event.timeStamp - drag.lastT);
      drag.speed = (event.clientY - drag.lastY) / elapsed;
      drag.lastY = event.clientY;
      drag.lastT = event.timeStamp;
      drag.dy = Math.max(0, event.clientY - drag.startY);
      event.preventDefault();
      // the sheet follows the finger, unless the device asks for less motion
      if (!reducedMotion()) {
        box.style.transition = 'none';
        box.style.transform = drag.dy ? `translateY(${drag.dy}px)` : '';
      }
    };
    const onEnd = (event: PointerEvent) => {
      if (!drag || event.pointerId !== drag.id) return;
      const { dy, speed } = drag;
      drag = null;
      const dismiss =
        event.type !== 'pointercancel' &&
        (dy > DISMISS_DISTANCE || (dy > 24 && speed > FLICK_SPEED));
      if (dismiss) {
        closeRef.current();
        // still here: the sheet is busy and stays open, so it springs back
        requestAnimationFrame(settle);
      } else settle();
    };
    box.addEventListener('pointerdown', onDown);
    box.addEventListener('pointermove', onMove);
    box.addEventListener('pointerup', onEnd);
    box.addEventListener('pointercancel', onEnd);
    return () => {
      box.removeEventListener('pointerdown', onDown);
      box.removeEventListener('pointermove', onMove);
      box.removeEventListener('pointerup', onEnd);
      box.removeEventListener('pointercancel', onEnd);
    };
  }, [ref, closeRef]);
}

// Shared behaviour of the sheets that set aria-modal: focus moves in on open, Tab stays inside,
// Escape closes, a bottom sheet can be pulled down to close, the page behind can't be reached
// (inert) or scrolled, and focus goes back to whatever opened the dialog when it closes.
export function useDialog(
  ref: RefObject<HTMLElement | null>,
  onClose: () => void
) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useDragToDismiss(ref, closeRef);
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
