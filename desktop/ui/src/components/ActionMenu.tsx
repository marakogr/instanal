import { useEffect, useRef, useState, type ReactNode } from 'react';

export interface ActionMenuItem {
  label: string;
  onSelect: () => void;
  icon?: ReactNode;
  danger?: boolean;
  separated?: boolean;
  disabled?: boolean;
}

export function ActionMenu({
  label,
  text,
  icon,
  items,
  primary = false,
  upwards = false,
}: {
  label: string;
  text?: string;
  icon?: ReactNode;
  items: ActionMenuItem[];
  primary?: boolean;
  upwards?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() =>
      root.current
        ?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')
        ?.focus(),
    );
    function outside(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    function keyboard(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
        trigger.current?.focus();
      }
      if (event.key === 'Tab') {
        setOpen(false);
        trigger.current?.focus();
      }
      if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        event.preventDefault();
        const items = [
          ...(root.current?.querySelectorAll<HTMLElement>(
            '[role="menuitem"]:not(:disabled)',
          ) ?? []),
        ];
        const index = items.indexOf(document.activeElement as HTMLElement);
        let next =
          (index + (event.key === 'ArrowUp' ? -1 : 1) + items.length) %
          items.length;
        if (event.key === 'Home') next = 0;
        if (event.key === 'End') next = items.length - 1;
        items[next]?.focus();
      }
    }
    document.addEventListener('pointerdown', outside);
    root.current?.addEventListener('keydown', keyboard);
    const current = root.current;
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('pointerdown', outside);
      current?.removeEventListener('keydown', keyboard);
    };
  }, [open]);
  return (
    <div
      ref={root}
      className={`action-menu${upwards ? ' action-menu--up' : ''}`}
    >
      <button
        ref={trigger}
        type="button"
        className={`ui-button${primary ? ' ui-button--primary' : ''}${!text ? ' ui-button--icon' : ''}`}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {icon}
        {text}
      </button>
      {open && (
        <div role="menu" className="action-menu__popup" aria-label={label}>
          {items.map((item) => (
            <div key={item.label}>
              {item.separated && <hr role="separator" />}
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                disabled={item.disabled}
                className={item.danger ? 'menu-danger' : ''}
                onClick={() => {
                  setOpen(false);
                  trigger.current?.focus();
                  item.onSelect();
                }}
              >
                {item.icon}
                {item.label}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
