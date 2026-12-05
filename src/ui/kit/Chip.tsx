'use client';

import { useTranslations } from 'next-intl';
import { Icon } from './Icon';

/** Применённый фильтр: текст и «×». Вся плашка — одна цель ≥ 44 px, нажатие убирает фильтр. */
export function Chip({ label, onRemove }: { label: string; onRemove: () => void }) {
  const t = useTranslations('kit');
  return (
    <button
      type="button"
      onClick={onRemove}
      aria-label={t('filters.remove', { label })}
      className="inline-flex min-h-tap items-center gap-2 rounded-pill bg-grey-tag px-3 text-small font-semibold text-grey-tag-text"
    >
      <span>{label}</span>
      <Icon name="x" size={16} />
    </button>
  );
}
