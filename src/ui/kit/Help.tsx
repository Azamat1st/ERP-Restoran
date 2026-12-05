'use client';

import { useTranslations } from 'next-intl';
import { type ReactNode, useState } from 'react';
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
  /** Ещё одно действие листа: «Написать админу». */
  extra?: ReactNode;
};

/** «?» в шапке: 44 px, открывает лист справки (HelpSheet). */
export function HelpButton({ title, helpId, onShowTips, extra }: HelpButtonProps) {
  const t = useTranslations();
  const [open, setOpen] = useState(false);
  const key = [`help.${helpId}.what`, `help.${helpId}.hint`].find((k) => helpId && t.has(k));
  const text = key ? t(key) : null;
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
      <HelpSheet open={open} onClose={() => setOpen(false)} title={title} text={text} onShowTips={onShowTips} extra={extra} />
    </>
  );
}

/** Лист «?»: что здесь и «Показать подсказки». «Написать админу» кладёт экран в `extra`. */
export function HelpSheet({ open, onClose, title, text, onShowTips, extra }: { open: boolean; onClose: () => void; title: string; text: string | null; onShowTips?: () => void; extra?: ReactNode }) {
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
      {extra && <div className="mt-4">{extra}</div>}
    </Sheet>
  );
}
