'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { Id } from '@/domain/platform/types';
import { INPUT, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { setMinStockAction } from '../actions';

/** Минимальный остаток, который задаёт закупщик (история 76); пусто — снять. */
export function MinStockForm({ productId, locationId, minQty, label }: { productId: Id; locationId: Id; minQty: number | null; label: string }) {
  const t = useTranslations('purchasing.ui.stock');
  const [text, setText] = useState(minQty === null ? '' : String(minQty));
  const [state, setState] = useState<'idle' | 'saved' | 'error'>('idle');
  async function save() {
    const value = text.trim() === '' ? null : Number(text.replace(',', '.'));
    if (value !== null && !(Number.isFinite(value) && value >= 0)) return setState('error');
    const r = await setMinStockAction({ productId, locationId, minQty: value });
    setState(!('crash' in r) && r.ok ? 'saved' : 'error');
  }
  return (
    <div className="flex items-center gap-2">
      <input inputMode="decimal" aria-label={label} className={`${INPUT} w-28`} value={text} onChange={(e) => { setText(e.target.value); setState('idle'); }} />
      <button type="button" className={SECONDARY_BUTTON} onClick={() => void save()}>{t('save')}</button>
      {state === 'saved' && <span role="status" className="text-body text-green-text">{t('saved')}</span>}
      {state === 'error' && <span role="alert" className="text-body text-red-text">{t('error')}</span>}
    </div>
  );
}
