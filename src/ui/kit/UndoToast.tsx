'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';

/** Срок «Отменить» после обратимого частого действия («Взять», «Отпустить» задачу): 8 с (U-28, X2). */
export const UNDO_TOAST_MS = 8000;

type UndoToastProps = {
  /** «Задача взята». Пока тост виден, действие уже сделано; «Отменить» его откатывает. */
  message: string;
  onUndo: () => void;
  /** Срок вышел или тост закрыт после «Отменить»: экран убирает его из дерева. */
  onDone: () => void;
  durationMs?: number;
};

/** Чёрная плашка над тем, что закреплено внизу (меню или главная кнопка): высоту задаёт `--bottom-bar` у каркаса экрана; `aria-live` — диктор читает сообщение сам. */
export function UndoToast({ message, onUndo, onDone, durationMs = UNDO_TOAST_MS }: UndoToastProps) {
  const t = useTranslations('kit');
  const done = useRef(onDone);
  useEffect(() => {
    done.current = onDone;
  });
  useEffect(() => {
    const timer = setTimeout(() => done.current(), durationMs);
    return () => clearTimeout(timer);
  }, [durationMs]);

  return (
    <div role="status" aria-live="polite" style={{ bottom: 'calc(var(--bottom-bar, 0px) + 1rem + env(safe-area-inset-bottom))' }}
      className="fixed inset-x-3 z-40 mx-auto flex max-w-md items-center gap-3 rounded-control bg-black px-4 py-2 text-on-dark on-dark shadow-soft">
      <p className="min-w-0 flex-1 text-body">{message}</p>
      <button
        type="button"
        onClick={() => {
          onUndo();
          onDone();
        }}
        className="min-h-tap shrink-0 px-2 text-body font-semibold text-green-on-dark"
      >
        {t('undo.action')}
      </button>
    </div>
  );
}
