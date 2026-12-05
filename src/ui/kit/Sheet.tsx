'use client';

import { useTranslations } from 'next-intl';
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

type SheetProps = {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  /** Нижняя полоса с действиями: «Показать 24», «Не отменять». */
  footer?: ReactNode;
};

/**
 * Нижний лист (на компьютере — диалог по центру). Уходит в `body`: шапка и нижнее меню — свои слои.
 * Esc и нажатие на затемнение закрывают; Tab ходит по кругу внутри; фокус — на элементе с `data-autofocus`,
 * иначе на заголовке; по закрытии возвращается на кнопку, открывшую лист.
 */
export function Sheet({ open, onClose, title, children, footer }: SheetProps) {
  const t = useTranslations('kit');
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);

  useEffect(() => {
    if (!open) return;
    opener.current = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const target = panel.current?.querySelector<HTMLElement>('[data-autofocus]') ?? panel.current;
    target?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      if (opener.current instanceof HTMLElement) opener.current.focus();
    };
  }, [open]);

  if (!open) return null;

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== 'Tab' || !panel.current) return;
    const items = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
    if (items.length === 0) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-night/60 lg:items-center" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        className="flex max-h-[90dvh] w-full max-w-xl flex-col rounded-t-panel bg-white shadow-soft outline-none lg:max-h-[80dvh] lg:rounded-panel"
      >
        <div className="flex items-start gap-2 px-5 pt-5">
          <h2 id={titleId} className="min-w-0 flex-1 text-h2">
            {title}
          </h2>
          <button type="button" onClick={onClose} aria-label={t('close')} className="-mr-2 -mt-1 flex size-tap shrink-0 items-center justify-center rounded-full text-ink-muted">
            <Icon name="x" size={20} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && (
          <div className="pb-safe border-t border-line-divider">
            <div className="px-5 pb-5 pt-3">{footer}</div>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
