'use client';

import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import type { Id, Locale } from '@/domain/platform/types';
import { formatMoney } from '@/i18n/format';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT, PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { importOfficialAction, resolveOfficialRowAction } from './actions';

type Props = { locale: Locale; symbol: string; legalEntities: { id: Id; name: string }[]; month: string; employees: { id: Id; name: string }[]; unmatched: { rowId: Id; rowNo: number; fullName: string; legalEntityId: Id }[] };
type Duplicate = { fullName: string; rows: number[] };
type Diff = { rowsWas: number; rowsNow: number; cardWas: number; cardNow: number; decreased: { employeeId: Id; fullName: string; was: number; now: number }[] };
type Done = { rows: number; matched: number; unmatched: number; duplicates: Duplicate[]; confirmRequired?: true; diff?: Diff };
type RowError = { row: number; column: string; messageKey: string };

/** Загрузка файла 1С за месяц и «разобрать» несопоставленных строк (M-79). Ошибки строк — понятным списком. */
export function OfficialUploadForm({ locale, symbol, legalEntities, month, employees, unmatched }: Props) {
  const t = useTranslations('payroll.official');
  const tAll = useTranslations();
  const fileRef = useRef<HTMLInputElement>(null);
  const [ip, setIp] = useState(legalEntities[0]?.id ?? '');
  const [value, setValue] = useState(month);
  const [done, setDone] = useState<Done | null>(null);
  const [pending, setPending] = useState<Diff | null>(null);
  const confirmRef = useRef(false);
  const [rowErrors, setRowErrors] = useState<RowError[]>([]);
  const send = useSubmit(() => {
    const form = new FormData();
    const file = fileRef.current?.files?.[0];
    if (file) form.set('file', file);
    form.set('legalEntityId', ip); form.set('month', value);
    if (confirmRef.current) form.set('confirmReplace', 'true');
    confirmRef.current = false;
    setRowErrors([]);
    return importOfficialAction(form);
  }, { onDone: (d) => {
    const r = d as Done;
    if (r.confirmRequired && r.diff) { setPending(r.diff); setDone(null); return; }
    setPending(null); setDone(r);
  } });
  const confirm = () => { confirmRef.current = true; void send.submit(); };
  const errors = send.state.kind === 'invalid' ? ((send.state.error.meta as { errors?: RowError[] } | undefined)?.errors ?? rowErrors) : [];
  return (
    <div className="space-y-4">
      <p className="text-body text-ink-muted">{t('upload.intro')}</p>
      <a href="/ip/payroll/template" className={SECONDARY_BUTTON} download>{t('upload.template')}</a>
      <FormStatus state={send.state} onRetry={send.retry} />
      <label className="block space-y-1"><span className="text-small font-semibold">{t('upload.ip')}</span>
        <select className={INPUT} value={ip} onChange={(e) => setIp(e.target.value)} data-testid="official-ip">{legalEntities.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
      <label className="block space-y-1"><span className="text-small font-semibold">{t('upload.month')}</span>
        <input type="month" className={INPUT} value={value} onChange={(e) => setValue(e.target.value)} data-testid="official-month" /><FieldError messageKey={send.fieldError('month')} /></label>
      <label className="block space-y-1"><span className="text-small font-semibold">{t('upload.file')}</span>
        <input ref={fileRef} type="file" accept=".xlsx" className={INPUT} data-testid="official-file" /><FieldError messageKey={send.fieldError('file')} /></label>
      <button type="button" className={PRIMARY_BUTTON} disabled={send.state.kind === 'sending'} onClick={() => void send.submit()} data-testid="official-send">{t('upload.send')}</button>
      {pending && <ReplaceDiffBox diff={pending} locale={locale} symbol={symbol} onConfirm={confirm} busy={send.state.kind === 'sending'} />}
      {errors.length > 0 && <ul className="space-y-1" data-testid="official-errors">{errors.map((e, i) => <li key={i} className="text-small text-red-text">{t('upload.errorRow', { row: e.row, column: e.column })}: {tAll(e.messageKey)}</li>)}</ul>}
      {done && <p className="text-body font-semibold" data-testid="official-done" aria-live="polite">{t('upload.done', { rows: done.rows, matched: done.matched, unmatched: done.unmatched })}</p>}
      {done && done.duplicates.length > 0 && <ul className="space-y-1" data-testid="official-duplicates">{done.duplicates.map((d, i) => <li key={i} className="text-small text-ink-muted">{t('upload.duplicate', { name: d.fullName, rows: d.rows.join(', ') })}</li>)}</ul>}
      {unmatched.length > 0 && <Unmatched employees={employees} rows={unmatched} />}
    </div>
  );
}

function Unmatched({ employees, rows }: { employees: Props['employees']; rows: Props['unmatched'] }) {
  const t = useTranslations('payroll.official');
  return (
    <section className="space-y-3" data-testid="official-unmatched">
      <h2 className="text-body font-semibold">{t('unmatched.title', { count: rows.length })}</h2>
      <p className="text-small text-ink-muted">{t('unmatched.hint')}</p>
      <ul className="space-y-3">{rows.map((r) => <UnmatchedRow key={r.rowId} row={r} employees={employees} />)}</ul>
    </section>
  );
}

function UnmatchedRow({ row, employees }: { row: Props['unmatched'][number]; employees: Props['employees'] }) {
  const t = useTranslations('payroll.official');
  const [employeeId, setEmployeeId] = useState('');
  const apply = useSubmit(() => resolveOfficialRowAction({ rowId: row.rowId, employeeId }));
  return (
    <li className="space-y-2 rounded-card bg-white p-4">
      <p className="text-body">{t('unmatched.row', { row: row.rowNo, name: row.fullName })}</p>
      <FormStatus state={apply.state} onRetry={apply.retry} />
      <select className={INPUT} value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} aria-label={t('unmatched.pick')}>
        <option value="">{t('unmatched.pick')}</option>{employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select>
      <button type="button" className={SECONDARY_BUTTON} disabled={!employeeId || apply.state.kind === 'sending'} onClick={() => void apply.submit()}>{t('unmatched.apply')}</button>
    </li>
  );
}

/** Выплаты по месяцу уже есть или ведомость утверждена: гл. бухгалтер видит расхождение и подтверждает замену. */
function ReplaceDiffBox({ diff, locale, symbol, onConfirm, busy }: { diff: Diff; locale: Locale; symbol: string; onConfirm: () => void; busy: boolean }) {
  const t = useTranslations('payroll.official');
  const m = (v: number) => formatMoney(v, { locale, symbol });
  return (
    <section className="space-y-3 rounded-card bg-white p-4" data-testid="official-replace">
      <h2 className="text-body font-semibold">{t('replace.title')}</h2>
      <p className="text-small text-ink-muted">{t('replace.hint')}</p>
      <p className="text-body">{t('replace.rows', { was: diff.rowsWas, now: diff.rowsNow })}</p>
      <p className="text-body">{t('replace.card', { was: m(diff.cardWas), now: m(diff.cardNow) })}</p>
      {diff.decreased.length > 0 && <ul className="space-y-1" data-testid="official-replace-decreased">{diff.decreased.map((d) => <li key={d.employeeId} className="text-small text-red-text">{t('replace.decreased', { name: d.fullName, was: m(d.was), now: m(d.now) })}</li>)}</ul>}
      <button type="button" className={PRIMARY_BUTTON} disabled={busy} onClick={onConfirm} data-testid="official-replace-confirm">{t('replace.confirm')}</button>
    </section>
  );
}
