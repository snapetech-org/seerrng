import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useLumenLocale } from '../i18n';
import { Icon } from '../icons';
import { Section } from './cards';
import { FilterSheet, usePhone } from './PhoneFilters';

// Phones keep a detail page's main actions in view and fold the occasional ones (indexer
// search, blocklist, issue reports, associations and the like) into one More sheet; wider
// screens show them inline as before. Each action keeps its own permission check: More only
// shows when two or more of them have something to offer; a single one shows in place.
export function MoreActions({ children }: { children: ReactNode }) {
  const { t } = useLumenLocale();
  const phone = usePhone();
  const probe = useRef<HTMLSpanElement>(null);
  const [count, setCount] = useState(0);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const node = probe.current;
    if (!node) return;
    const check = () => setCount(node.childElementCount);
    check();
    const watcher = new MutationObserver(check);
    watcher.observe(node, { childList: true });
    return () => watcher.disconnect();
  }, [phone]);
  if (!phone) return <span className="detail-actions">{children}</span>;
  const label = t('lumen.detail.moreActions', 'More actions');
  return (
    <>
      {/* one action needs no sheet: it shows in place */}
      <span
        ref={probe}
        hidden={count !== 1}
        className={count === 1 ? 'more-actions-single' : 'more-actions-probe'}
      >
        {children}
      </span>
      {count > 1 && (
        <button
          type="button"
          className="chip more-actions-btn"
          aria-haspopup="dialog"
          aria-label={label}
          onClick={() => setOpen(true)}
        >
          <Icon name="more" size="sm" />
          <span className="more-lbl">{t('lumen.detail.more', 'More')}</span>
        </button>
      )}
      {open && (
        <FilterSheet
          title={label}
          onClose={() => setOpen(false)}
          done={t('lumen.detail.close', 'Close')}
        >
          <div className="more-actions-list">{children}</div>
        </FilterSheet>
      )}
    </>
  );
}

// A settings group that phones fold behind its title; wider screens keep the open section.
export function PhoneSection({
  title,
  id,
  children,
}: {
  title: string;
  id?: string;
  children: ReactNode;
}) {
  const phone = usePhone();
  if (!phone)
    return (
      <Section title={title} id={id}>
        {children}
      </Section>
    );
  return (
    <details className="adv phone-section" id={id}>
      {/* still a heading for screen readers and page outlines while folded */}
      <summary>
        <Icon name="chev" size="sm" />
        <h2 className="phone-section-title">{title}</h2>
      </summary>
      <div className="phone-section-body">{children}</div>
    </details>
  );
}
