'use client';

import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { Sheet } from './Sheet';
import { PRIMARY_BUTTON } from './tone';

type ConfirmSheetProps = {
  open: boolean;
  /** «Не отменять», «Закрыть» — отказ; он же закрывает лист крестиком, Esc и касанием мимо. */
  onClose: () => void;
  onConfirm: () => void;
  /** Вопрос с номером: «Отменить отгрузку № 123?». */
  title: string;
  /** Строка последствий: «Остаток склада вернётся на 12 кг». */
  consequence?: string;
  /** Подпись опасной кнопки — тот же глагол, что в вопросе: «Отменить отгрузку». */
  confirmLabel: string;
  /** Подпись безопасной кнопки; по умолчанию «Назад». */
  cancelLabel?: string;
  /** Идёт отправка: опасная кнопка занята и не нажимается дважды. */
  busy?: boolean;
  /** Опасная кнопка недоступна, пока не заполнено обязательное (причина). */
  confirmDisabled?: boolean;
  /** Поле под строкой последствий — причина, статус отправки. */
  children?: ReactNode;
};

/**
 * Подтверждение необратимого действия — одно на все отмены и отключения (X1, X4). Безопасная кнопка — главная,
 * чёрная, в фокусе по умолчанию; опасная — обводка с `red-text` и в стороне от неё (≥ 24 px, X3).
 */
export function ConfirmSheet({ open, onClose, onConfirm, title, consequence, confirmLabel, cancelLabel, busy = false, confirmDisabled = false, children }: ConfirmSheetProps) {
  const t = useTranslations('kit');
  return (
    <Sheet open={open} onClose={onClose} title={title}>
      {consequence && <p className="text-body text-ink-muted">{consequence}</p>}
      {children}
      <div className="mt-6 flex flex-col gap-6">
        <button
          type="button"
          disabled={busy || confirmDisabled}
          onClick={onConfirm}
          className="flex min-h-control w-full items-center justify-center rounded-control border border-red-text bg-white px-4 text-body font-semibold text-red-text disabled:opacity-50"
        >
          {confirmLabel}
        </button>
        <button type="button" data-autofocus onClick={onClose} className={PRIMARY_BUTTON}>
          {cancelLabel ?? t('confirm.back')}
        </button>
      </div>
    </Sheet>
  );
}
