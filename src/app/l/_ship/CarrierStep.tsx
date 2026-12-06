'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { CarrierInput, ShipResult } from '@/domain/movement/types';
import type { DomainError, Id } from '@/domain/platform/types';
import { FieldError } from '@/ui/kit/FieldError';
import { PinPad } from '@/ui/kit/PinPad';
import { isNetworkFailure, SUBMIT_TIMEOUT_MS, withTimeout } from '@/ui/kit/submit';
import { INPUT, PRIMARY_BUTTON, SECONDARY_BUTTON, TONE_CLASSES } from '@/ui/kit/tone';
import { type SendShip, toResult } from './model';

type Worker = { id: Id; fullName: string };
type Props = { workers: Worker[]; summary: string; timeZone: string; send: SendShip; onDone: (data: ShipResult) => void;
  /** Ошибка не про перевозчика (строки, перерасход, точка) — родитель возвращает к форме. */
  onRefused: (error: DomainError) => void; onBack: () => void };

const CARRIER_FIELDS = ['carrier', 'carrier.text', 'carrier.unsignedReason', 'carrier.pin', 'carrier.workerId'];
const isCarrierError = (e: DomainError) => e.code === 'PIN_INVALID' || e.code === 'RATE_LIMITED'
  || Object.keys(e.fields ?? {}).some((f) => CARRIER_FIELDS.includes(f));

/** Шаг «Кто везёт» (§10): есть работники — выбор и экран PIN, либо «Грузчика нет» с причиной; работников нет — текст «кто везёт». */
export function CarrierStep({ workers, summary, timeZone, send, onDone, onRefused, onBack }: Props) {
  const t = useTranslations('movement.carrier');
  const tr = useTranslations();
  const [worker, setWorker] = useState<Worker | null>(null);
  const [unsigned, setUnsigned] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<DomainError | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function sendPin(pin: string) {
    const result = toResult(await withTimeout(send({ workerId: worker!.id, pin }), SUBMIT_TIMEOUT_MS));
    if (result.ok) onDone(result.data);
    else if (!isCarrierError(result.error)) onRefused(result.error);
    return result;
  }

  async function sendText(carrier: CarrierInput) {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const result = toResult(await withTimeout(send(carrier), SUBMIT_TIMEOUT_MS));
      if (result.ok) return onDone(result.data);
      if (isCarrierError(result.error)) setError(result.error);
      else onRefused(result.error);
    } catch (e) {
      setMessage(isNetworkFailure(e) ? tr('common.network.notSent') : tr('common.form.crash', { code: (e as { digest?: string }).digest ?? 'CLIENT' }));
    } finally {
      setBusy(false);
    }
  }

  if (worker) return <PinPad workerName={worker.fullName} linesSummary={summary} timeZone={timeZone} onSubmit={sendPin} onReject={() => setWorker(null)} />;
  const fieldKey = error ? (error.fields?.['carrier.unsignedReason'] ?? error.fields?.['carrier.text'] ?? error.fields?.carrier ?? error.messageKey) : null;
  const textForm = (label: string, carrier: (value: string) => CarrierInput) => (
    <form noValidate className="space-y-3" onSubmit={(e) => { e.preventDefault(); void sendText(carrier(text.trim())); }}>
      <label className="block space-y-1">
        <span className="text-body font-medium">{label}</span>
        <input name="carrierText" value={text} maxLength={120} className={INPUT} aria-invalid={Boolean(fieldKey)} onChange={(e) => setText(e.target.value)} />
      </label>
      <FieldError messageKey={fieldKey} />
      {message && <p role="alert" className={`rounded-card border p-3 text-body ${TONE_CLASSES.bad}`}>{message}</p>}
      <button type="submit" disabled={busy} className={PRIMARY_BUTTON}>{t('ship')}</button>
    </form>
  );

  return (
    <div className="space-y-4">
      <h2 className="text-h2 font-semibold">{t('title')}</h2>
      <p className="text-body text-ink-muted">{summary}</p>
      {workers.length === 0 && textForm(t('text'), (value) => ({ text: value }))}
      {workers.length > 0 && !unsigned && (
        <div className="space-y-3">
          <p className="text-body font-medium">{t('pickWorker')}</p>
          {workers.map((w) => (
            <button key={w.id} type="button" className={`${SECONDARY_BUTTON} w-full text-h2`} onClick={() => setWorker(w)}>{w.fullName}</button>
          ))}
          <button type="button" className={`${SECONDARY_BUTTON} w-full`} onClick={() => setUnsigned(true)}>{t('noLoader')}</button>
        </div>
      )}
      {workers.length > 0 && unsigned && textForm(t('noLoaderReason'), (value) => ({ unsignedReason: value }))}
      <button type="button" className={`${SECONDARY_BUTTON} w-full`} onClick={unsigned ? () => setUnsigned(false) : onBack}>{t('back')}</button>
    </div>
  );
}
