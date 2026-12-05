'use client';

import { useTranslations } from 'next-intl';
import type { ShiftFormData } from '@/domain/cash';
import type { Money } from '@/domain/platform/types';
import { MoneyInput } from '@/ui/kit/MoneyInput';
import { Anchor, PhotoSlot, Section, TextField } from './fields';
import { type CashEntry, emptyCash, type FormState, NO_REGISTER } from './model';

type Props = { data: ShiftFormData; state: FormState; onChange: (patch: Partial<FormState>) => void };

/** Выручка: наличные по каждой ККТ (сумма, Z, чеки, нарастающий итог, фото Z), по терминалам и по агрегаторам. */
export function Revenue({ data, state, onChange }: Props) {
  const t = useTranslations('cash.report');
  const sym = data.currencySymbol;
  const registers = data.location.hasCashRegister && data.refs.registers.length > 0 ? data.refs.registers : [{ id: NO_REGISTER, name: t('cashPlain') }];
  const setCash = (id: string, patch: Partial<CashEntry>) => onChange({ cash: { ...state.cash, [id]: { ...(state.cash[id] ?? emptyCash()), ...patch } } });
  const setMoney = (kind: 'card' | 'delivery', id: string, value: Money | null) => onChange({ [kind]: { ...state[kind], [id]: value } });
  return (
    <>
      <Section title={t('cashTitle')} hint={t('cashHint')}>
        {registers.map((r) => {
          const entry = state.cash[r.id] ?? emptyCash();
          return (
            <Anchor key={r.id} id={`gap-z:${r.id}`}>
              <p className="text-body font-semibold">{r.name}</p>
              <MoneyInput name={`cash-${r.id}`} label={t('cashAmount')} value={entry.amount} currencySymbol={sym} onChange={(v) => setCash(r.id, { amount: v })} />
              {r.id !== NO_REGISTER && (
                <>
                  <TextField name={`z-${r.id}`} label={t('zNumber')} inputMode="numeric" value={entry.zNumber} onChange={(v) => setCash(r.id, { zNumber: v })} />
                  <TextField name={`checks-${r.id}`} label={t('checks')} inputMode="numeric" value={entry.checks} onChange={(v) => setCash(r.id, { checks: v })} />
                  <MoneyInput label={t('cumulative')} value={entry.cumulative} currencySymbol={sym} onChange={(v) => setCash(r.id, { cumulative: v })} />
                  <PhotoSlot purpose="z_report" label={t('zPhoto')} fileId={entry.photoFileId} onUploaded={(id) => setCash(r.id, { photoFileId: id })} onRemoved={() => setCash(r.id, { photoFileId: null })} />
                </>
              )}
            </Anchor>
          );
        })}
      </Section>
      {data.refs.terminals.length > 0 && (
        <Section title={t('cardTitle')}>
          {data.refs.terminals.map((r) => (
            <Anchor key={r.id} id={`gap-card:${r.id}`}>
              <MoneyInput name={`card-${r.id}`} label={t('terminal', { name: r.label })} value={state.card[r.id] ?? null} currencySymbol={sym} onChange={(v) => setMoney('card', r.id, v)} />
            </Anchor>
          ))}
        </Section>
      )}
      {data.refs.aggregators.length > 0 && (
        <Section title={t('deliveryTitle')}>
          {data.refs.aggregators.map((r) => (
            <Anchor key={r.id} id={`gap-delivery:${r.id}`}>
              <MoneyInput name={`delivery-${r.id}`} label={r.name} value={state.delivery[r.id] ?? null} currencySymbol={sym} onChange={(v) => setMoney('delivery', r.id, v)} />
            </Anchor>
          ))}
        </Section>
      )}
    </>
  );
}
