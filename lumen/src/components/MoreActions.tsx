import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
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

// Inside a folded phone group, PhoneSubsection shows a small heading instead of a section.
const PhoneGroupContext = createContext(false);

// A settings group that phones fold behind its title; wider screens keep the open section.
// With splitOnWide, wider screens show each PhoneSubsection inside as its own section (as
// before), while phones fold them together under one title.
export function PhoneSection({
  title,
  id,
  splitOnWide = false,
  children,
}: {
  title: string;
  id?: string;
  splitOnWide?: boolean;
  children: ReactNode;
}) {
  const phone = usePhone();
  if (!phone)
    return splitOnWide ? (
      <>{children}</>
    ) : (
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
      <div className="phone-section-body">
        <PhoneGroupContext.Provider value={true}>
          {children}
        </PhoneGroupContext.Provider>
      </div>
    </details>
  );
}

// One group inside a combined PhoneSection: its own section on wider screens, a small
// heading inside the shared fold on phones.
export function PhoneSubsection({
  title,
  id,
  children,
}: {
  title: string;
  id?: string;
  children: ReactNode;
}) {
  const grouped = useContext(PhoneGroupContext);
  if (!grouped)
    return (
      <Section title={title} id={id}>
        {children}
      </Section>
    );
  return (
    <div className="phone-sub" id={id}>
      <h3 className="phone-sub-title">{title}</h3>
      {children}
    </div>
  );
}
