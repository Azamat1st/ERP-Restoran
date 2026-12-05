'use client';

import { useTranslations } from 'next-intl';
import { type ReactNode, useState } from 'react';
import { Icon } from './Icon';
import { Sheet } from './Sheet';
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from './tone';

type FilterSheetProps = {
  /** Сколько фильтров применено: «Фильтры (2)». */
  appliedCount: number;
  /** «Показать» — применить поля листа. */
  onApply: () => void;
  onReset: () => void;
  /** Сколько строк получится: «Показать 24». Не знаем заранее — просто «Показать». */
  resultCount?: number;
  busy?: boolean;
  children: ReactNode;
};

/** Кнопка «Фильтры (N)» над данными и лист с полями; заканчивается «Показать N». Применённые — чипы (`Chip`) снаружи. */
export function FilterSheet({ appliedCount, onApply, onReset, resultCount, busy = false, children }: FilterSheetProps) {
  const t = useTranslations('kit.filters');
  const [open, setOpen] = useState(false);
  const title = appliedCount > 0 ? t('buttonCount', { count: appliedCount }) : t('button');
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} data-tour="filters" className={`${SECONDARY_BUTTON} gap-2`}>
        <Icon name="sliders" size={18} />
        {title}
      </button>
      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title={t('title')}
        footer={
          <div className="flex gap-3">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                onReset();
                setOpen(false);
              }}
              className={SECONDARY_BUTTON}
            >
              {t('reset')}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                onApply();
                setOpen(false);
              }}
              className={PRIMARY_BUTTON}
            >
              {resultCount === undefined ? t('show') : t('showCount', { count: resultCount })}
            </button>
          </div>
        }
      >
        <div className="flex flex-col gap-4">{children}</div>
      </Sheet>
    </>
  );
}
