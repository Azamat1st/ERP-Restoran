'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import type { OverdraftLine, PostedResult } from '@/domain/movement/types';
import type { BaseUnit, DomainError, Id } from '@/domain/platform/types';
import { formatQty } from '@/i18n/format';
import { resolveLocale } from '@/i18n/locale';
import { DraftPrompt } from '@/ui/kit/DraftPrompt';
import { draftKey, drafts } from '@/ui/kit/drafts';
import { FieldError } from '@/ui/kit/FieldError';
import { PinPad } from '@/ui/kit/PinPad';
import { Screen } from '@/ui/kit/Screen';
import { SUBMIT_TIMEOUT_MS, withTimeout } from '@/ui/kit/submit';
import { SECONDARY_BUTTON } from '@/ui/kit/tone';
import { baseQtyOf, linesSummary, overdraftOf, toResult } from '../_ship/model';
import { OverdraftConfirm } from '../_ship/OverdraftConfirm';
import { useDraftSave } from '../receive/lines';
import type { SheetProduct } from '../receive/products';
import { issueAction } from './actions';
import { isOpLines, LinesField, type OpLine, toQtyLine } from './lines';
import { Posted } from './Posted';

const FORM_ID = 'issue';
const KEY = draftKey('/l/issue');
const PIN_ERRORS = ['PIN_INVALID', 'RATE_LIMITED'];
type Worker = { id: Id; fullName: string };
type Draft = { workerId: Id | null; lines: OpLine[] };
type Step = 'lines' | 'pin' | 'done';
const isDraft = (v: unknown): v is Draft => Boolean(v) && isOpLines((v as Draft).lines);

/** Выдача: работник и строки → «Передать» → телефон к работнику: «Вы получаете: …» + PIN / «Не согласен» → «Выдано». До PIN ничего не пишется. */
export function IssueForm({ workers, products, timeZone }: { workers: Worker[]; products: SheetProduct[]; timeZone: string }) {
  const t = useTranslations('movement');
  const tu = useTranslations('common.unit');
  const locale = resolveLocale(useLocale());
  const [form, setForm] = useState<Draft>({ workerId: workers.length === 1 ? workers[0].id : null, lines: [] });
  const [dirty, setDirty] = useState(false);
  const [step, setStep] = useState<Step>('lines');
  const [over, setOver] = useState<OverdraftLine[]>([]);
  const [confirmed, setConfirmed] = useState(false);
  const [refused, setRefused] = useState<DomainError | null>(null);
  const [done, setDone] = useState<PostedResult | null>(null);
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [clientCreatedAt] = useState(() => new Date().toISOString());
  useDraftSave(KEY, form, dirty);
  const change = (patch: Partial<Draft>) => { setDirty(true); setOver([]); setConfirmed(false); setForm((f) => ({ ...f, ...patch })); };
  const fieldError = (f: string) => refused?.fields?.[f] ?? null;
  const worker = workers.find((w) => w.id === form.workerId) ?? null;
  const summary = linesSummary(form.lines.map((l) => ({ name: l.product.name, qty: baseQtyOf(l.product, l.qty), unit: l.product.baseUnit })),
    (n) => formatQty(n, locale), (u: BaseUnit) => tu(u));
  const ready = worker !== null && form.lines.length > 0 && (over.length === 0 || confirmed);

  async function sendPin(pin: string) {
    const result = toResult(await withTimeout(issueAction({ idempotencyKey, workerId: form.workerId ?? '', pin, lines: form.lines.map(toQtyLine),
      overdraftConfirmed: confirmed, clientCreatedAt }), SUBMIT_TIMEOUT_MS));
    if (result.ok) {
      drafts.clear(KEY);
      setDone(result.data);
      setStep('done');
    } else if (!PIN_ERRORS.includes(result.error.code)) {
      const lines = overdraftOf(result.error); // перерасход и ошибки строк — обратно к строкам
      setOver(lines ?? []);
      setConfirmed(false);
      setRefused(lines ? null : result.error);
      setStep('lines');
    }
    return result;
  }

  if (step === 'pin' && worker) {
    return (
      <Screen titleKey="movement.issue.title">
        <PinPad workerName={worker.fullName} linesSummary={summary} timeZone={timeZone} onSubmit={sendPin} onReject={() => setStep('lines')} />
      </Screen>
    );
  }
  return (
    <Screen titleKey="movement.issue.title" backHref={step === 'lines' ? '/l' : undefined}
      primaryAction={step === 'lines' ? { labelKey: 'movement.issue.hand', form: FORM_ID, disabled: !ready } : undefined}>
      {step === 'done' && done && <Posted title={t('issue.done')} result={done} />}
      {step === 'lines' && (
        <form id={FORM_ID} noValidate className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (ready) { setRefused(null); setStep('pin'); } }}>
          <DraftPrompt<unknown> draftKey={KEY} onRestore={(v) => { if (isDraft(v)) setForm(v); }} onDiscard={() => undefined} />
          {workers.length === 0 && <p className="text-body text-ink-muted">{t('issue.noWorkers')}</p>}
          <fieldset className="space-y-2">
            <legend className="text-body font-medium">{t('issue.worker')}</legend>
            {workers.map((w) => (
              <button key={w.id} type="button" data-tour="worker" aria-pressed={form.workerId === w.id} onClick={() => change({ workerId: w.id })}
                className={`${SECONDARY_BUTTON} w-full text-h2 ${form.workerId === w.id ? 'border-black bg-black text-white' : ''}`}>{w.fullName}</button>
            ))}
          </fieldset>
          <FieldError messageKey={fieldError('workerId')} />
          <LinesField lines={form.lines} products={products} fieldError={fieldError} onChange={(lines) => change({ lines })} />
          <OverdraftConfirm lines={over} confirmed={confirmed} onChange={setConfirmed} />
          {refused && !Object.keys(refused.fields ?? {}).length && <FieldError messageKey={refused.messageKey} />}
        </form>
      )}
    </Screen>
  );
}
