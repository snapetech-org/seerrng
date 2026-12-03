// smooth scrolling unless the person asked their device for less motion
// (the same rule as motion.ts, kept here so node tests can load this module)
const scrollBehavior = (): ScrollBehavior =>
  typeof matchMedia === 'function' &&
  matchMedia('(prefers-reduced-motion: reduce)').matches
    ? 'auto'
    : 'smooth';

export const SETTINGS_PATH_RE =
  /^\/(?:me(?:\/|$)|admin(?:\/|$)|household\/|setup(?:\/|$))/;

export const SETTING_HIT_DURATION_MS = 2000;

/**
 * Old anchors whose rows moved to another page: links and bookmarks to the old
 * place open the setting where it lives now.
 */
export const LEGACY_SETTING_ANCHORS: Readonly<Record<string, string>> = {
  '/admin/lumen#lumen-lock-non-admins':
    '/admin/general#lock-lumen-for-non-admins',
  '/admin/lumen#lumen-signin-methods': '/admin/general#local-login',
  '/admin/lumen#lumen-request-settings':
    '/admin/requests#instance-request-settings',
  '/admin/categories#age-gate': '/admin/age-rating#age-gate',
  '/admin/requests#default-request-quotas':
    '/admin/request-limits#default-request-quotas',
  '/admin/requests#override-rules-link': '/admin/override-rules#override-rules',
  '/admin/discovery#streaming-request-policy':
    '/admin/requests#streaming-request-policy',
};

export function legacySettingTarget(
  pathname: string,
  hash: string
): string | undefined {
  const id = decodeAnchorId(hash);
  if (!id) return undefined;
  const path = pathname.replace(/\/+$/, '') || '/';
  return Object.hasOwn(LEGACY_SETTING_ANCHORS, `${path}#${id}`)
    ? LEGACY_SETTING_ANCHORS[`${path}#${id}`]
    : undefined;
}

let activeHitTimer: number | undefined;
let activeHitElement: HTMLElement | null = null;

function decodeAnchorId(rawId: string): string {
  const cleaned = rawId.replace(/^#/, '').trim();
  if (!cleaned) return '';
  try {
    return decodeURIComponent(cleaned).trim();
  } catch {
    return cleaned;
  }
}

function expandFoldedAncestorsAndSelf(el: HTMLElement) {
  let current: HTMLElement | null = el;
  while (current) {
    if (current instanceof HTMLDetailsElement) {
      current.open = true;
    }
    const parentFold = current.closest('section.phone-fold');
    if (parentFold) {
      const inner = parentFold.querySelector(
        ':scope > details.phone-section, :scope > details.adv'
      );
      if (inner instanceof HTMLDetailsElement) {
        inner.open = true;
      }
    }
    current = current.parentElement;
  }

  const directFold = el.querySelector(
    ':scope > details.phone-section, :scope > details.adv'
  );
  if (directFold instanceof HTMLDetailsElement) {
    directFold.open = true;
  }
}

function resolveVisualTarget(el: HTMLElement): HTMLElement {
  const anchorFor = el.dataset.anchorFor;
  if (anchorFor) {
    const target = document.getElementById(anchorFor);
    if (target) return target;
  }
  if (el.classList.contains('setting-anchor-alias')) {
    const container = el.closest(
      '.setting-row, .set, section, article, details'
    );
    if (container instanceof HTMLElement) return container;
  }
  return el;
}

export function playSettingHighlight(el: HTMLElement): () => void {
  const target = resolveVisualTarget(el);
  if (activeHitTimer !== undefined) {
    window.clearTimeout(activeHitTimer);
    activeHitTimer = undefined;
  }
  if (activeHitElement && activeHitElement !== target) {
    activeHitElement.classList.remove('settings-search-hit');
  }
  target.classList.remove('settings-search-hit');
  void target.offsetWidth;
  target.classList.add('settings-search-hit');
  activeHitElement = target;

  activeHitTimer = window.setTimeout(() => {
    target.classList.remove('settings-search-hit');
    if (activeHitElement === target) activeHitElement = null;
    activeHitTimer = undefined;
  }, SETTING_HIT_DURATION_MS);

  return () => {
    if (activeHitTimer !== undefined) {
      window.clearTimeout(activeHitTimer);
      activeHitTimer = undefined;
    }
    target.classList.remove('settings-search-hit');
    if (activeHitElement === target) activeHitElement = null;
  };
}

/**
 * Expands any collapsed <details> or <PhoneSection> containers around a setting
 * #anchor, scrolls it into view, and plays a ~2s highlight animation.
 */
export function focusSettingAnchor(
  rawId: string,
  options: { timeoutMs?: number } = {}
): () => void {
  const id = decodeAnchorId(rawId);
  if (!id || typeof document === 'undefined') return () => {};

  let cancelled = false;
  let observer: MutationObserver | undefined;
  let giveUpTimer = 0;
  let rafId = 0;
  let clearHighlight: (() => void) | undefined;
  let stopHolding: (() => void) | undefined;

  // Content above the setting often loads after it (other sections fetch
  // their data), which pushes it out of view. For a short while, bring it
  // back after such changes, unless the person has started scrolling.
  const holdInView = (target: HTMLElement) => {
    const container = document.getElementById('view') ?? document.body;
    let frame = 0;
    const settle = new MutationObserver(() => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        if (cancelled || !target.isConnected) return;
        const top = target.getBoundingClientRect().top;
        if (top < -2 || top > window.innerHeight * 0.4) {
          target.scrollIntoView({ behavior: 'auto', block: 'start' });
        }
      });
    });
    settle.observe(container, { childList: true, subtree: true });
    const stop = () => {
      settle.disconnect();
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      for (const type of ['wheel', 'touchstart', 'keydown', 'pointerdown'])
        window.removeEventListener(type, stop, true);
    };
    const timer = window.setTimeout(stop, 2500);
    for (const type of ['wheel', 'touchstart', 'keydown', 'pointerdown'])
      window.addEventListener(type, stop, true);
    stopHolding = stop;
  };

  const activateTarget = (el: HTMLElement): boolean => {
    expandFoldedAncestorsAndSelf(el);
    const visualTarget = resolveVisualTarget(el);
    rafId = window.requestAnimationFrame(() => {
      if (cancelled) return;
      visualTarget.scrollIntoView({
        behavior: scrollBehavior(),
        block: 'start',
      });
      clearHighlight = playSettingHighlight(visualTarget);
      holdInView(visualTarget);
    });
    return true;
  };

  const tryResolve = (): boolean => {
    const target = document.getElementById(id);
    if (!target) return false;
    observer?.disconnect();
    observer = undefined;
    window.clearTimeout(giveUpTimer);
    return activateTarget(target);
  };

  if (!tryResolve()) {
    const container = document.getElementById('view') ?? document.body;
    observer = new MutationObserver(() => {
      void tryResolve();
    });
    observer.observe(container, { childList: true, subtree: true });
    giveUpTimer = window.setTimeout(() => {
      observer?.disconnect();
      observer = undefined;
    }, options.timeoutMs ?? 4500);
  }

  return () => {
    cancelled = true;
    observer?.disconnect();
    window.clearTimeout(giveUpTimer);
    if (rafId) window.cancelAnimationFrame(rafId);
    stopHolding?.();
    clearHighlight?.();
  };
}
