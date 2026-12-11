import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@fluentui/react-components';
import { Dismiss24Regular, ChevronLeft24Regular } from '@fluentui/react-icons';

interface ModalProps {
  open: boolean;
  title: string;
  children: ReactNode;
  actions?: ReactNode;
  onClose: () => void;
  canClose?: boolean;
  hideClose?: boolean;
  onBack?: () => void;
  subtitle?: string;
  className?: string;
}

export function Modal({
  open,
  title,
  children,
  actions,
  onClose,
  canClose = true,
  hideClose = false,
  onBack,
  subtitle,
  className = '',
}: ModalProps) {
  const titleId = useId();
  const surface = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    if (!open) return;
    document.body.classList.add('modal-open');
    const previous = document.activeElement as HTMLElement | null;
    const frame = requestAnimationFrame(() => surface.current?.focus());
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && canClose) close.current();
      if (event.key === 'Tab' && surface.current) {
        const items = [
          ...surface.current.querySelectorAll<HTMLElement>(
            'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, a[href], [tabindex="0"]',
          ),
        ].filter((element) => element.getClientRects().length > 0);
        const first = items[0];
        const last = items.at(-1);
        if (!first || !last) {
          event.preventDefault();
          surface.current.focus();
        } else if (
          event.shiftKey &&
          (document.activeElement === first ||
            document.activeElement === surface.current)
        ) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('keydown', onKeyDown);
      document.body.classList.remove('modal-open');
      previous?.focus();
    };
  }, [open, canClose]);

  if (!open) return null;

  return createPortal(
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && canClose) onClose();
      }}
    >
      <div
        className={`modal-surface ${className}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        ref={surface}
      >
        <div className="modal-heading">
          {onBack && (
            <Button
              className="modal-back"
              appearance="subtle"
              icon={<ChevronLeft24Regular />}
              aria-label="Назад"
              onClick={onBack}
            />
          )}
          <h2 id={titleId}>{title}</h2>
        </div>
        {subtitle && <p className="modal-subtitle">{subtitle}</p>}
        {!hideClose && (
          <Button
            className="modal-close"
            appearance="subtle"
            icon={<Dismiss24Regular />}
            aria-label="Закрыть"
            disabled={!canClose}
            onClick={onClose}
          />
        )}
        <div className="modal-content">{children}</div>
        {actions && <div className="modal-actions">{actions}</div>}
      </div>
    </div>,
    document.body,
  );
}
