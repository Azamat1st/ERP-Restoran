'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Icon, type IconName } from './Icon';
import { Sheet } from './Sheet';

export type OverflowItem = {
  id: string;
  label: string;
  icon?: IconName;
  disabled?: boolean;
  onSelect: () => void;
};

/** «⋯» — редкие действия экрана: «Выгрузить в Excel», «Показать в журнале». Лист закрывается до действия. */
export function OverflowMenu({ items, title }: { items: OverflowItem[]; title?: string }) {
  const t = useTranslations('kit');
  const [open, setOpen] = useState(false);
  if (items.length === 0) return null;
  const label = title ?? t('overflow.label');
  return (
    <>
      <button
        type="button"
        aria-label={label}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        data-tour="overflow"
        className="flex size-control items-center justify-center rounded-control border border-line-input bg-white text-ink"
      >
        <Icon name="more" />
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title={label}>
        <ul className="flex flex-col gap-2">
          {items.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                disabled={item.disabled}
                onClick={() => {
                  setOpen(false);
                  item.onSelect();
                }}
                className="flex min-h-row w-full items-center gap-3 rounded-control bg-surface px-4 text-left text-body font-semibold text-ink disabled:opacity-50"
              >
                {item.icon && <Icon name={item.icon} size={20} />}
                {item.label}
              </button>
            </li>
          ))}
        </ul>
      </Sheet>
    </>
  );
}
