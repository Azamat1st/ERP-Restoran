'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Icon } from './Icon';
import { Sheet } from './Sheet';
import { SECONDARY_BUTTON } from './tone';

type HelpButtonProps = {
  /** Заголовок экрана: «Справка: Приёмка» для диктора и заголовок листа. */
  title: string;
  /** id раздела: текст — `help.<id>.what`. Нет текста — лист говорит, что описания пока нет. */
  helpId?: string;
  /** Запуск подсказок экскурсии; кнопки «Показать подсказки» нет, пока слой экскурсии не подключён. */
  onShowTips?: () => void;
};

/** «?» в шапке: 44 px, открывает лист справки (HelpSheet). */
export function HelpButton({ title, helpId, onShowTips }: HelpButtonProps) {
  const t = useTranslations();
  const [open, setOpen] = useState(false);
  const key = helpId ? `help.${helpId}.what` : null;
  const text = key && t.has(key) ? t(key) : null;
  return (
    <>
      <button
        type="button"
        aria-label={t('kit.help.label', { title })}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        data-tour="help"
        className="flex size-tap shrink-0 items-center justify-center rounded-full text-ink"
      >
        <Icon name="help" />
      </button>
      <HelpSheet open={open} onClose={() => setOpen(false)} title={title} text={text} onShowTips={onShowTips} />
    </>
  );
}

/** Лист «?»: что здесь и «Показать подсказки». «Написать админу» остаётся в шапке до таска «Задачи». */
export function HelpSheet({ open, onClose, title, text, onShowTips }: { open: boolean; onClose: () => void; title: string; text: string | null; onShowTips?: () => void }) {
  const t = useTranslations('kit.help');
  return (
    <Sheet open={open} onClose={onClose} title={title}>
      <p className="text-body text-ink">{text ?? t('empty')}</p>
      {onShowTips && (
        <button
          type="button"
          onClick={() => {
            onClose();
            onShowTips();
          }}
          className={`${SECONDARY_BUTTON} mt-4 w-full`}
        >
          {t('showTips')}
        </button>
      )}
    </Sheet>
  );
}
