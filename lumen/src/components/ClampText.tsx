import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useLumenLocale } from '../i18n';
import { usePhone } from './PhoneFilters';

// Long descriptions on phones show about four lines, with Show more for the rest.
export function ClampText({
  children,
  className = 'ov',
  lines,
}: {
  children: ReactNode;
  className?: string;
  // a fixed number of lines on every screen size (default: four, phones only)
  lines?: number;
}) {
  const { t } = useLumenLocale();
  const phone = usePhone() || lines !== undefined;
  const box = useRef<HTMLParagraphElement>(null);
  const [overflows, setOverflows] = useState(false);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const node = box.current;
    if (!node || !phone || open) return;
    setOverflows(node.scrollHeight > node.clientHeight + 2);
  }, [phone, open, children]);
  return (
    <div className="clamp-text">
      <p
        ref={box}
        className={
          phone && !open ? `${className} clamp-${lines ?? 4}` : className
        }
      >
        {children}
      </p>
      {phone && (overflows || open) && (
        <button
          type="button"
          className={lines !== undefined ? 'more-link' : 'btn btn-quiet btn-sm'}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open
            ? t('lumen.detail.showLess', 'Show less')
            : t('lumen.detail.showMore', 'Show more')}
        </button>
      )}
    </div>
  );
}
