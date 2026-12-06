'use client';

import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import type { SpotCheckResult } from '@/domain/cash';
import type { Id, Locale, Money } from '@/domain/platform/types';
import { formatMoney } from '@/i18n/format';
import { FormStatus } from '@/ui/kit/FormStatus';
import { MoneyInput } from '@/ui/kit/MoneyInput';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT, PRIMARY_BUTTON } from '@/ui/kit/tone';
import { spotCheckAction } from './actions';

type Option = { id: Id; label: string };
type Props = { currencySymbol: string; points: Option[]; managers: Option[] };

/** «Внезапная проверка»: выбрать точку или менеджера, насчитать слепо — учёт и разница показываются после записи. */
export function SpotCheck({ currencySymbol, points, managers }: Props) {
  const t = useTranslations('cashctl.daily');
  const router = useRouter();
  const locale = useLocale() as Locale;
  const [kind, setKind] = useState<'point' | 'manager'>('point');
  const [targetId, setTargetId] = useState('');
  const [counted, setCounted] = useState<Money | null>(null);
  const options = kind === 'point' ? points : managers;
  const id = targetId || options[0]?.id || '';
  const send = useSubmit<SpotCheckResult>((idempotencyKey) => spotCheckAction({ idempotencyKey, counted: counted ?? 0,
    target: kind === 'point' ? { kind, locationId: id } : { kind, userId: id } }), { onDone: () => router.refresh() });
  const done = send.state.kind === 'done' ? send.state.data : null;
  const fmt = (v: Money) => formatMoney(v, { locale, symbol: currencySymbol });
  return (
    <form className="space-y-3 rounded-card bg-white p-4" data-testid="spot-check" onSubmit={(e) => { e.preventDefault(); void send.submit(); }}>
      <h2 className="text-h2">{t('spotTitle')}</h2>
      <p className="text-small text-ink-muted">{t('spotHint')}</p>
      <label className="block text-small font-semibold text-ink">{t('spotKind')}
        <select name="kind" value={kind} onChange={(e) => { setKind(e.target.value as 'point' | 'manager'); setTargetId(''); }} className={`${INPUT} mt-1`}>
          <option value="point">{t('spotPoint')}</option>
          <option value="manager">{t('spotManager')}</option>
        </select>
      </label>
      <label className="block text-small font-semibold text-ink">{t('spotTarget')}
        <select name="target" value={id} onChange={(e) => setTargetId(e.target.value)} className={`${INPUT} mt-1`}>
          {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
      </label>
      <MoneyInput label={t('spotCounted')} name="counted" value={null} onChange={setCounted} currencySymbol={currencySymbol} />
      <FormStatus state={send.state} onRetry={send.retry} />
      {done ? <p className="text-body" data-testid="spot-result">{t('spotResult', { number: done.number, book: fmt(done.book), diff: fmt(done.diff) })}</p>
        : <button type="submit" className={PRIMARY_BUTTON} disabled={!counted || !id || send.state.kind === 'sending'}>{t('spotRun')}</button>}
    </form>
  );
}
