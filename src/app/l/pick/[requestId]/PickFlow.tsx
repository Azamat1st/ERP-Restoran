'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useMemo, useState } from 'react';
import type { CarrierInput, OverdraftLine, PickList, ShipResult } from '@/domain/movement/types';
import type { BaseUnit, DomainError } from '@/domain/platform/types';
import { formatDate, formatQty } from '@/i18n/format';
import { resolveLocale } from '@/i18n/locale';
import { DraftPrompt } from '@/ui/kit/DraftPrompt';
import { draftKey, drafts } from '@/ui/kit/drafts';
import { FieldError } from '@/ui/kit/FieldError';
import { QtyInput, type QtyInputValue } from '@/ui/kit/QtyInput';
import { Screen } from '@/ui/kit/Screen';
import { TONE_CLASSES } from '@/ui/kit/tone';
import { shipAction } from '../../actions';
import { qtyFields, useDraftSave } from '../../receive/lines';
import { CarrierStep } from '../../_ship/CarrierStep';
import { OverdraftConfirm } from '../../_ship/OverdraftConfirm';
import { baseQtyOf, EPS, linesSummary, overdraftOf } from '../../_ship/model';
import { Shipped } from '../../_ship/Shipped';

const FORM_ID = 'pick';
type Line = PickList['lines'][number];
type Step = 'sheet' | 'carrier' | 'done';
const productOf = (l: Line) => ({ baseUnit: l.unit, packUnits: l.packUnits, hasPieces: l.hasPieces });

/** Лист сборки: «собрано» заполнено остатком заявки (не слепой ввод); перерасход по учёту подтверждается до шага «Кто везёт». */
export function PickFlow({ list, timeZone }: { list: PickList; timeZone: string }) {
  const t = useTranslations('movement');
  const tu = useTranslations('common.unit');
  const locale = resolveLocale(useLocale());
  const key = draftKey('/l/pick', list.requestId);
  const initial = () => Object.fromEntries(list.lines.map((l) => [l.requestLineId, { text: String(l.remaining), unit: null } satisfies QtyInputValue]));
  const [qty, setQty] = useState<Record<string, QtyInputValue>>(initial);
  const [dirty, setDirty] = useState(false);
  const [step, setStep] = useState<Step>('sheet');
  const [confirmed, setConfirmed] = useState(false);
  const [refused, setRefused] = useState<DomainError | null>(null);
  const [serverOver, setServerOver] = useState<OverdraftLine[] | null>(null);
  const [done, setDone] = useState<ShipResult | null>(null);
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [clientCreatedAt] = useState(() => new Date().toISOString());
  useDraftSave(key, qty, dirty);

  const picked = useMemo(() => list.lines.map((l) => ({ line: l, qty: baseQtyOf(productOf(l), qty[l.requestLineId] ?? { text: '', unit: null }) })), [list.lines, qty]);
  const over: OverdraftLine[] = serverOver ?? picked.filter((p) => p.line.bookBalance !== null && p.qty > p.line.bookBalance + EPS)
    .map((p) => ({ productId: p.line.productId, productName: p.line.productName, unit: p.line.unit, book: p.line.bookBalance ?? 0, shipping: p.qty }));
  const shortage = picked.some((p) => p.qty + EPS < p.line.remaining);
  const nothing = picked.every((p) => p.qty <= EPS);
  const fmt = (n: number) => formatQty(n, locale);
  const unit = (u: BaseUnit) => tu(u);
  const summary = linesSummary(picked.map((p) => ({ name: p.line.productName, qty: p.qty, unit: p.line.unit })), fmt, unit);

  const send = useCallback((carrier: CarrierInput) => shipAction({ idempotencyKey, kind: 'by_request', requestId: list.requestId, toLocationId: list.toLocation.id,
    lines: list.lines.map((l) => {
      const fields = qtyFields(productOf(l), qty[l.requestLineId] ?? { text: '', unit: null });
      return { productId: l.productId, requestLineId: l.requestLineId, ...fields, qty: fields.qty ?? 0 };
    }),
    reasonCode: null, reasonText: null, photoIds: [], carrier, overdraftConfirmed: confirmed, clientCreatedAt }), [idempotencyKey, list, qty, confirmed, clientCreatedAt]);

  const onRefused = (error: DomainError) => {
    const lines = overdraftOf(error);
    setServerOver(lines);
    setConfirmed(false);
    setRefused(lines ? null : error);
    setStep('sheet');
  };
  const onDone = (data: ShipResult) => {
    drafts.clear(key);
    setDone(data);
    setStep('done');
  };
  const edit = (id: string) => (value: QtyInputValue) => {
    setDirty(true);
    setServerOver(null);
    setQty((q) => ({ ...q, [id]: value }));
  };
  const canNext = !nothing && (over.length === 0 || confirmed);

  return (
    <Screen titleKey="movement.pick.title" titleValues={{ number: list.number }} backHref={step === 'sheet' ? '/l' : undefined}
      primaryAction={step === 'sheet' ? { labelKey: 'movement.pick.next', form: FORM_ID, disabled: !canNext } : undefined}>
      {step === 'done' && done && <Shipped result={done} />}
      {step === 'carrier' && (
        <CarrierStep workers={list.workers} summary={summary} timeZone={timeZone} send={send} onDone={onDone} onRefused={onRefused} onBack={() => setStep('sheet')} />
      )}
      {step === 'sheet' && (
        <form id={FORM_ID} noValidate className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (canNext) { setRefused(null); setStep('carrier'); } }}>
          <DraftPrompt<Record<string, QtyInputValue>> draftKey={key} onRestore={(value) => { if (value && typeof value === 'object') setQty({ ...initial(), ...value }); }}
            onDiscard={() => undefined} />
          <p className="text-h2 font-semibold">{t('pick.to', { name: list.toLocation.name })}</p>
          {list.urgent && <p className={`rounded-card border p-3 text-body ${TONE_CLASSES.warn}`}>{t('request.urgentMark', { reason: list.urgentReason ?? '' })}</p>}
          {list.neededBy && <p className="text-body font-semibold">{t('request.neededBy')}: {formatDate(list.neededBy)}</p>}
          {list.lines.length > 0 && list.lines.every((l) => l.remaining <= EPS) && <p className="text-body text-ink-muted">{t('pick.nothing')}</p>}
          <ul className="space-y-3">
            {list.lines.map((l, i) => (
              <li key={l.requestLineId} className="space-y-2 rounded-card border border-line bg-white p-3">
                <p className="text-h2 font-semibold">{l.productName}</p>
                <p className="text-body text-ink-muted">
                  {t('pick.requested', { qty: `${fmt(l.requested)} ${unit(l.unit)}` })} · {t('pick.shippedQty', { qty: `${fmt(l.shipped)} ${unit(l.unit)}` })}
                </p>
                <p className="text-body">
                  <span className="font-medium">{t('pick.remaining', { qty: `${fmt(l.remaining)} ${unit(l.unit)}` })}</span>
                  {l.bookBalance !== null && (
                    <span className={l.bookBalance < 0 ? 'ml-2 font-semibold text-red-text' : 'ml-2 text-ink-muted'}>
                      {t('pick.book', { qty: `${fmt(l.bookBalance)} ${unit(l.unit)}` })}
                    </span>
                  )}
                </p>
                <QtyInput name={`picked-${i}`} label={t('pick.picked')} product={productOf(l)} value={qty[l.requestLineId] ?? { text: '', unit: null }}
                  errorKey={refused?.fields?.[`lines.${i}.qty`] ?? null} onChange={edit(l.requestLineId)} />
              </li>
            ))}
          </ul>
          {shortage && !nothing && <p className={`rounded-card border p-3 text-body ${TONE_CLASSES.warn}`}>{t('pick.shortage')}</p>}
          <OverdraftConfirm lines={over} confirmed={confirmed} onChange={setConfirmed} />
          {refused && <FieldError messageKey={refused.fields?.lines ?? refused.messageKey} />}
        </form>
      )}
    </Screen>
  );
}
