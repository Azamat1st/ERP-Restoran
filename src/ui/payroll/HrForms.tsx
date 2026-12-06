'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { HR_DOC_KINDS, type HrDocKind } from '@/domain/payroll/hr/types';
import type { Id } from '@/domain/platform/types';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT, PRIMARY_BUTTON } from '@/ui/kit/tone';
import { addContractPeriodAction, markMvdNoticeAction, savePatentDetailsAction } from './hrActions';
import { uploadHrDocument } from './uploadHrDocument';

const FILE_ACCEPT = 'image/*,application/pdf';
/** Файл до 10 МБ по мобильной сети: ждём дольше обычных 20 секунд. */
const UPLOAD_TIMEOUT_MS = 90_000;

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-small font-semibold">{label}</span>
      {children}
    </label>
  );
}

/** Загрузка файла с отметкой согласия (M-87). Управляющий видит только эту форму: список и даты ему не отдаются. */
export function HrUploadForm({ employeeId, kinds = HR_DOC_KINDS }: { employeeId: Id; kinds?: readonly HrDocKind[] }) {
  const t = useTranslations('hr');
  const router = useRouter();
  const [kind, setKind] = useState<HrDocKind>(kinds[0]);
  const [file, setFile] = useState<File | null>(null);
  const [consent, setConsent] = useState(false);
  const { state, submit, retry, fieldError } = useSubmit((idempotencyKey) => {
    const form = new FormData();
    form.set('idempotencyKey', idempotencyKey);
    form.set('employeeId', employeeId);
    form.set('kind', kind);
    form.set('consent', String(consent));
    if (file) form.set('file', file);
    return uploadHrDocument(employeeId, form);
  }, { timeoutMs: UPLOAD_TIMEOUT_MS, onDone: () => { setFile(null); setConsent(false); router.refresh(); } });
  return (
    <form noValidate className="space-y-3" data-testid="hr-upload" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <FormStatus state={state} onRetry={retry} />
      <Field label={t('upload.kind')}>
        <select value={kind} className={INPUT} data-testid="hr-upload-kind" onChange={(e) => setKind(e.target.value as HrDocKind)}>
          {kinds.map((k) => <option key={k} value={k}>{t(`kind.${k}`)}</option>)}
        </select>
      </Field>
      <Field label={t('upload.file')}>
        <input type="file" accept={FILE_ACCEPT} className={INPUT} data-testid="hr-upload-file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      </Field>
      <FieldError messageKey={fieldError('file')} />
      <label className="flex items-start gap-2">
        <input type="checkbox" checked={consent} className="mt-1 size-5" data-testid="hr-upload-consent" onChange={(e) => setConsent(e.target.checked)} />
        <span className="text-small">{t('upload.consent')}</span>
      </label>
      <button type="submit" className={PRIMARY_BUTTON} data-testid="hr-upload-submit" disabled={state.kind === 'sending' || !file || !consent}>{t('upload.submit')}</button>
      {state.kind === 'done' && <p role="status" data-testid="hr-upload-done">{t('upload.done')}</p>}
    </form>
  );
}

/** Новый период договора: первый — «начало», дальше «продление»; пустое «по» — бессрочный (M-101). */
export function ContractPeriodForm({ employeeId, isFirst }: { employeeId: Id; isFirst: boolean }) {
  const t = useTranslations('hr');
  const router = useRouter();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const { state, submit, retry, fieldError } = useSubmit((idempotencyKey) => addContractPeriodAction({ idempotencyKey, employeeId, kind: isFirst ? 'start' : 'extension',
    fromDate: from, toDate: to || null }), { onDone: () => { setFrom(''); setTo(''); router.refresh(); } });
  return (
    <form noValidate className="space-y-3" data-testid="hr-period-form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <FormStatus state={state} onRetry={retry} />
      <Field label={t('contract.from')}>
        <input type="date" value={from} className={INPUT} data-testid="hr-period-from" aria-invalid={fieldError('fromDate') ? true : undefined} onChange={(e) => setFrom(e.target.value)} />
      </Field>
      <FieldError messageKey={fieldError('fromDate')} />
      <Field label={t('contract.to')}>
        <input type="date" value={to} className={INPUT} data-testid="hr-period-to" aria-invalid={fieldError('toDate') ? true : undefined} onChange={(e) => setTo(e.target.value)} />
      </Field>
      <FieldError messageKey={fieldError('toDate')} />
      <p className="text-small text-ink-muted">{t('contract.hint')}</p>
      <button type="submit" className={PRIMARY_BUTTON} data-testid="hr-period-submit" disabled={state.kind === 'sending' || !from}>{isFirst ? t('contract.add') : t('contract.extend')}</button>
    </form>
  );
}

/** Даты и регион патента: конец патента, «оплачен по» (M-101). */
export function PatentForm({ employeeId, validTo, patentPayDue, patentRegion }: { employeeId: Id; validTo: string | null; patentPayDue: string | null; patentRegion: string | null }) {
  const t = useTranslations('hr');
  const router = useRouter();
  const [end, setEnd] = useState(validTo ?? '');
  const [paid, setPaid] = useState(patentPayDue ?? '');
  const [region, setRegion] = useState(patentRegion ?? '');
  const { state, submit, retry } = useSubmit(() => savePatentDetailsAction({ employeeId, validTo: end || null, patentPayDue: paid || null, patentRegion: region || null }),
    { onDone: () => router.refresh() });
  return (
    <form noValidate className="space-y-3" data-testid="hr-patent-form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <FormStatus state={state} onRetry={retry} />
      <Field label={t('patent.validTo')}><input type="date" value={end} className={INPUT} onChange={(e) => setEnd(e.target.value)} /></Field>
      <Field label={t('patent.paidTo')}><input type="date" value={paid} className={INPUT} onChange={(e) => setPaid(e.target.value)} /></Field>
      <Field label={t('patent.region')}><input value={region} maxLength={120} className={INPUT} onChange={(e) => setRegion(e.target.value)} /></Field>
      <button type="submit" className={PRIMARY_BUTTON} data-testid="hr-patent-submit" disabled={state.kind === 'sending'}>{t('patent.save')}</button>
    </form>
  );
}

/** «Уведомление в МВД отправлено» с датой; другая дата — исправление, оно остаётся в истории. */
export function MvdForm({ employeeId, today, notifiedOn }: { employeeId: Id; today: string; notifiedOn: string | null }) {
  const t = useTranslations('hr');
  const router = useRouter();
  const [date, setDate] = useState(notifiedOn ?? today);
  const { state, submit, retry, fieldError } = useSubmit(() => markMvdNoticeAction({ employeeId, date }), { onDone: () => router.refresh() });
  return (
    <form noValidate className="space-y-3" data-testid="hr-mvd-form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <FormStatus state={state} onRetry={retry} />
      <Field label={t('mvd.date')}>
        <input type="date" value={date} max={today} className={INPUT} data-testid="hr-mvd-date" aria-invalid={fieldError('date') ? true : undefined} onChange={(e) => setDate(e.target.value)} />
      </Field>
      <FieldError messageKey={fieldError('date')} />
      <button type="submit" className={PRIMARY_BUTTON} data-testid="hr-mvd-submit" disabled={state.kind === 'sending' || !date}>{notifiedOn ? t('mvd.correct') : t('mvd.mark')}</button>
    </form>
  );
}
