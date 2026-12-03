import {
  isValidElement,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Link } from 'react-router-dom';
import { useLumenLocale } from '../i18n';
import { Icon } from '../icons';
import { resolveSettingHelp } from '../settings/settingHelp';

export interface HelpTipProps {
  /** Human-readable name of the setting for the ? button's accessible label. */
  label: string;
  /** Plain-text explanation shown inside the detail popover. */
  text: string;
  /** Optional DOM id for the ? button. */
  id?: string;
  /** Id of the visible setting label; screen readers read it as the ?'s description. */
  describedBy?: string;
}

export function HelpTip({ label, text, id, describedBy }: HelpTipProps) {
  const { t } = useLumenLocale();
  const [open, setOpen] = useState(false);
  const [placement, setPlacement] = useState<'bottom' | 'top'>('bottom');
  const [align, setAlign] = useState<'start' | 'end'>('start');
  const popoverId = useId();
  const wrapRef = useRef<HTMLSpanElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open || !btnRef.current || !popRef.current) return;
    const btnRect = btnRef.current.getBoundingClientRect();
    const popRect = popRef.current.getBoundingClientRect();
    const margin = 16;

    if (
      btnRect.bottom + popRect.height + margin > window.innerHeight &&
      btnRect.top > popRect.height + margin
    ) {
      setPlacement('top');
    } else {
      setPlacement('bottom');
    }

    const rtl =
      document.documentElement.dir === 'rtl' ||
      getComputedStyle(btnRef.current).direction === 'rtl';
    if (rtl) {
      if (btnRect.right - popRect.width < margin) setAlign('end');
      else setAlign('start');
    } else if (btnRect.left + popRect.width + margin > window.innerWidth) {
      setAlign('end');
    } else {
      setAlign('start');
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        btnRef.current?.focus();
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && !wrapRef.current?.contains(target)) {
        setOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [open]);

  if (!text.trim()) return null;

  return (
    // Clicks inside the tip must not reach a surrounding <label> or row
    // toggle; keyboard users work the ? and Close buttons directly.
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
    <span
      className="help-tip"
      ref={wrapRef}
      onClick={(event) => event.stopPropagation()}
    >
      <button
        ref={btnRef}
        id={id}
        type="button"
        className="help-tip-btn"
        // A short name plus the setting as its description: the ? never
        // competes with the setting's own label for that label text.
        aria-label={t('lumen.helpTip.aria', 'More help')}
        aria-describedby={describedBy}
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setOpen((previous) => !previous);
        }}
      >
        ?
      </button>
      {open && (
        // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions
        <div
          ref={popRef}
          id={popoverId}
          className="help-tip-popover"
          role="dialog"
          aria-label={t('lumen.helpTip.detailsAria', '{label} details', {
            label,
          })}
          data-placement={placement}
          data-align={align}
          onClick={(event) => event.stopPropagation()}
        >
          <div className="help-tip-popover-head">
            <strong className="help-tip-popover-title">{label}</strong>
            <button
              type="button"
              className="help-tip-close"
              aria-label={t('lumen.helpTip.close', 'Close help')}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                setOpen(false);
                btnRef.current?.focus();
              }}
            >
              <Icon name="x" size="sm" />
            </button>
          </div>
          <p className="help-tip-text">{text}</p>
        </div>
      )}
    </span>
  );
}

// Plain text of a label node, so the ? button always has a spoken name.
function nodeText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number')
    return String(node).trim();
  if (Array.isArray(node)) return node.map(nodeText).join(' ').trim();
  if (isValidElement<{ children?: ReactNode }>(node))
    return nodeText(node.props.children);
  return '';
}

export interface SettingRowProps {
  /** Anchor ID preserved on the row container. */
  id?: string;
  /** Wrapper element tag ('div' default, 'li' inside lists). */
  as?: 'div' | 'li';
  /** Registry entry ID in SETTINGS_REGISTRY used as single source for help text. */
  registryId?: string;
  /** Supplementary help ID in SETTING_HELP catalog. */
  helpId?: string;
  /** Visible setting label. */
  label: ReactNode;
  /** Plain string label used by HelpTip when label contains badges/elements. */
  helpLabel?: string;
  /** Optional badge or indicator rendered inline after the label. */
  badge?: ReactNode;
  /** Override one-line help text (defaults to registry/catalog). */
  help?: string;
  /** i18n key for explicit help text. */
  helpKey?: string;
  helpValues?: Record<string, string | number>;
  /** Extra status/hint line below the one-line help text. */
  note?: ReactNode;
  /** Override detail text for the ? popover (defaults to catalog details or help). */
  details?: string;
  /** i18n key for explicit detail text. */
  detailsKey?: string;
  detailsValues?: Record<string, string | number>;
  /** Associates the <label> with the control id cleanly without wrapping HelpTip. */
  htmlFor?: string;
  /** Additional classes appended alongside 'set cfg-row setting-row'. */
  className?: string;
  /** When set, marks the row so wide controls stack cleanly on narrow phones. */
  field?: boolean;
  /** Accessible switch toggle rendered cleanly outside label and HelpTip. */
  switchControl?: {
    id?: string;
    checked: boolean;
    disabled?: boolean;
    onToggle: () => void;
  };
  /** Control slot on the trailing edge (node or render-prop receiving controlId). */
  children?: ReactNode | ((controlId: string) => ReactNode);
}

export function SettingRow({
  id,
  as = 'div',
  registryId,
  helpId,
  label,
  helpLabel,
  badge,
  help,
  helpKey,
  helpValues,
  note,
  details,
  detailsKey,
  detailsValues,
  htmlFor,
  className,
  field = false,
  switchControl,
  children,
}: SettingRowProps) {
  const { t } = useLumenLocale();
  const autoId = useId();
  const labelId = useId();
  const resolvedControlId = switchControl?.id ?? htmlFor ?? autoId;
  const plainLabel =
    helpLabel ||
    nodeText(label) ||
    t('lumen.helpTip.thisSetting', 'this setting');
  const resolved = resolveSettingHelp({
    t,
    registryId,
    helpId,
    help,
    helpKey,
    helpValues,
    details,
    detailsKey,
    detailsValues,
  });

  const usesLabelElement =
    Boolean(switchControl) ||
    Boolean(htmlFor) ||
    typeof children === 'function';

  const rowClasses = [
    'set',
    'cfg-row',
    'setting-row',
    field ? 'setting-row--field' : '',
    switchControl ? 'setting-row--switch' : '',
    switchControl?.disabled ? 'locked' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  const controlNode =
    typeof children === 'function' ? children(resolvedControlId) : children;

  const content = (
    <>
      <div className="setting-row-meta">
        <div className="setting-row-head">
          {usesLabelElement ? (
            <label
              id={labelId}
              className="setting-row-label"
              htmlFor={resolvedControlId}
            >
              {label}
            </label>
          ) : (
            <span id={labelId} className="setting-row-label">
              {label}
            </span>
          )}
          {badge}
          <HelpTip
            label={plainLabel}
            text={resolved.details}
            describedBy={labelId}
          />
        </div>
        {resolved.help && (
          <small className="setting-row-help">{resolved.help}</small>
        )}
        {note}
      </div>
      {switchControl ? (
        <div className="setting-row-control">
          <button
            id={resolvedControlId}
            type="button"
            role="switch"
            aria-checked={switchControl.checked}
            aria-disabled={switchControl.disabled || undefined}
            disabled={switchControl.disabled}
            className="setting-switch-btn"
            onClick={(event) => {
              event.stopPropagation();
              if (!switchControl.disabled) switchControl.onToggle();
            }}
          >
            <span className="sw" aria-hidden="true" />
          </button>
        </div>
      ) : (
        controlNode !== undefined &&
        controlNode !== null &&
        controlNode !== false && (
          <div className="setting-row-control">{controlNode}</div>
        )
      )}
    </>
  );

  const handleRowClick = switchControl
    ? (event: React.MouseEvent<HTMLElement>) => {
        if (switchControl.disabled) return;
        const target = event.target as HTMLElement | null;
        if (
          target?.closest(
            'a, button, input, select, textarea, label, .help-tip'
          )
        ) {
          return;
        }
        switchControl.onToggle();
      }
    : undefined;

  if (as === 'li') {
    return (
      // A mouse shortcut only: the switch button inside is the keyboard and
      // screen-reader control for the same toggle.
      // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions
      <li id={id} className={rowClasses} onClick={handleRowClick}>
        {content}
      </li>
    );
  }

  return (
    // A mouse shortcut only: the switch button inside is the keyboard and
    // screen-reader control for the same toggle.
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
    <div id={id} className={rowClasses} onClick={handleRowClick}>
      {content}
    </div>
  );
}

export function RelatedSettingFooter({
  links,
}: {
  links: readonly { label: string; to: string }[];
}) {
  const { t } = useLumenLocale();
  if (!links.length) return null;
  return (
    <div className="setting-related">
      <span className="setting-related-label">
        {t('lumen.settings.relatedLabel', 'Related:')}
      </span>
      {links.map((item) => (
        <Link key={item.to} className="setting-related-link" to={item.to}>
          <span>{item.label}</span>
          <Icon name="chev" size="sm" />
        </Link>
      ))}
    </div>
  );
}

export function AnchorAlias({
  id,
  targetId,
}: {
  id: string;
  targetId?: string;
}) {
  return (
    <span
      id={id}
      className="setting-anchor-alias"
      data-anchor-for={targetId}
      aria-hidden="true"
    />
  );
}
