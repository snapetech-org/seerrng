import type { Page } from '@playwright/test';

// Finds layout bugs a screenshot review would catch: controls cut off by a container that
// clips (not a scrolling row), controls overlapping each other, anything off the side of
// the window, and things that should be hidden (closed menus, folded boxes) still taking
// up space on screen. Returns readable lines; an empty list means the page is clean.
export async function layoutProblems(page: Page, scope = 'body') {
  return page.evaluate((scopeSelector) => {
    const problems: string[] = [];
    const root = document.querySelector(scopeSelector) ?? document.body;
    const name = (el: Element) => {
      const cls =
        typeof el.className === 'string'
          ? el.className
              .trim()
              .split(/\s+/)
              .filter(Boolean)
              .slice(0, 3)
              .join('.')
          : '';
      const text = (el.getAttribute('aria-label') || el.textContent || '')
        .trim()
        .replace(/\s+/g, ' ')
        .slice(0, 32);
      return `${el.tagName.toLowerCase()}${cls ? '.' + cls : ''} "${text}"`;
    };
    const shown = (el: Element) => {
      // Reading a rectangle can force layout inside a closed disclosure.
      // Ask the engine whether the box is rendered before measuring it.
      if (!el.checkVisibility()) return null;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return null;
      for (let a: Element | null = el; a; a = a.parentElement) {
        const cs = getComputedStyle(a);
        if (cs.visibility === 'hidden' || cs.opacity === '0') return null;
        if (a.getAttribute('aria-hidden') === 'true') return null;
      }
      return r;
    };
    const clips = (v: string) => v === 'hidden' || v === 'clip';
    const scrolls = (v: string) => v === 'auto' || v === 'scroll';

    // 1. hidden things that still show
    for (const el of root.querySelectorAll(
      '[hidden], details:not([open]) > :not(summary)'
    )) {
      if (el.closest('summary')) continue;
      if (shown(el)) problems.push(`shown while hidden: ${name(el)}`);
    }

    const controls = [
      ...root.querySelectorAll(
        'button, a.btn, a.chip, .chip, .pill, [role="checkbox"], [role="menuitem"], summary, input, select'
      ),
    ].filter((el) => shown(el));

    for (const el of controls) {
      const r = el.getBoundingClientRect();
      // 2. cut off by a clipping parent (stop at a scrolling row: those cut on purpose)
      for (
        let a = el.parentElement;
        a && a !== document.body;
        a = a.parentElement
      ) {
        const cs = getComputedStyle(a);
        if (scrolls(cs.overflowX) || scrolls(cs.overflowY)) break;
        const p = a.getBoundingClientRect();
        const cutX =
          clips(cs.overflowX) && (r.left < p.left - 2 || r.right > p.right + 2);
        const cutY =
          clips(cs.overflowY) && (r.top < p.top - 2 || r.bottom > p.bottom + 2);
        if (cutX || cutY) {
          problems.push(`cut off by ${name(a).split(' ')[0]}: ${name(el)}`);
          break;
        }
      }
      // 3. off the side of the window (nothing should scroll sideways)
      let inScroller = false;
      for (let a = el.parentElement; a; a = a.parentElement) {
        const cs = getComputedStyle(a);
        if (scrolls(cs.overflowX)) inScroller = true;
      }
      if (!inScroller && (r.left < -1 || r.right > innerWidth + 1))
        problems.push(`off screen: ${name(el)}`);
    }

    // 4. controls on top of each other (nested ones and open menus are fine)
    for (let i = 0; i < controls.length; i++) {
      const a = controls[i];
      const ra = a.getBoundingClientRect();
      for (let j = i + 1; j < controls.length; j++) {
        const b = controls[j];
        if (a.contains(b) || b.contains(a)) continue;
        // an open menu sits on top of the page on purpose
        if (a.closest('[data-popover]') || b.closest('[data-popover]'))
          continue;
        const rb = b.getBoundingClientRect();
        const w = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
        const h = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
        if (w > 2 && h > 2) problems.push(`overlap: ${name(a)} / ${name(b)}`);
      }
    }
    // 5. grouped option lists: each row starts where the one above ends
    for (const list of root.querySelectorAll('.dopts')) {
      const rows = [...list.children].filter((el) => shown(el));
      for (let i = 1; i < rows.length; i++) {
        const gap =
          rows[i].getBoundingClientRect().top -
          rows[i - 1].getBoundingClientRect().bottom;
        if (Math.abs(gap) > 1)
          problems.push(`gap of ${Math.round(gap)}px above ${name(rows[i])}`);
      }
    }
    if (document.documentElement.scrollWidth > innerWidth + 1)
      problems.push(
        `page scrolls sideways (${document.documentElement.scrollWidth}px)`
      );
    return [...new Set(problems)];
  }, scope);
}
