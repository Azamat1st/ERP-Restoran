'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { TimesheetScreen } from '@/domain/payroll';
import { formatDate } from '@/i18n/format';
import { FieldError } from '@/ui/kit/FieldError';
import { ConfirmSheet } from '@/ui/kit/ConfirmSheet';
import { FormStatus } from '@/ui/kit/FormStatus';
import { useSubmit } from '@/ui/kit/submit';
import { Tag } from '@/ui/kit/Tag';
import { INPUT, PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { closeTimesheetAction, recordTimesheetAction } from './actions';

type Row = { shifts: string; hours: string; pieces: string };
const MAX_SHIFTS = 4;
const SHIFT_OPTIONS = Array.from({ length: MAX_SHIFTS + 1 }, (_, i) => String(i));
const toNumber = (v: string): number => Number(v.replace(',', '.')) || 0;

export type TimesheetPanelProps = {
  screen: TimesheetScreen;
  today: string;
  prevDate: string;
  nextDate: string;
  /** Адрес с вопросительным знаком и своими параметрами; панель дописывает `date=`. */
  baseHref: string;
  canClose: boolean;
  monthLabel: string;
};

/** День табеля: по сотруднику смены, часы и штуки (M-83). Закрытый месяц правит только гл. бухгалтер — с причиной. */
export function TimesheetPanel({ screen, today, prevDate, nextDate, baseHref, canClose, monthLabel }: TimesheetPanelProps) {
  const t = useTranslations('payroll.screen.timesheet');
  const router = useRouter();
  const [rows, setRows] = useState<Record<string, Row>>(() => Object.fromEntries(screen.days.map((d) => [d.employeeId,
    { shifts: d.shifts === null ? '' : String(d.shifts), hours: d.hours === null ? '' : String(d.hours), pieces: d.pieces === null ? '' : String(d.pieces) }])));
  const [reason, setReason] = useState('');
  const [confirmClose, setConfirmClose] = useState(false);
  const change = (id: string, patch: Partial<Row>) => setRows((r) => ({ ...r, [id]: { ...r[id], ...patch } }));
  const entries = screen.days.filter((d) => rows[d.employeeId].shifts !== '').map((d) => {
    const r = rows[d.employeeId];
    return { employeeId: d.employeeId, shifts: toNumber(r.shifts), hours: toNumber(r.hours), pieces: toNumber(r.pieces) };
  });
  const save = useSubmit((idempotencyKey) => recordTimesheetAction({ idempotencyKey, locationId: screen.locationId, workDate: screen.date,
    reason: screen.monthClosed ? reason : null, entries }), { onDone: () => router.refresh() });
  const month = screen.date.slice(0, 7);
  const close = useSubmit(() => closeTimesheetAction({ locationId: screen.locationId, month }), { onDone: () => { setConfirmClose(false); router.refresh(); } });
  const monthEnded = month < today.slice(0, 7);
  const dateLink = (d: string) => `${baseHref}date=${d}`;
  const linkClass = `${SECONDARY_BUTTON} flex-1`;
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2" data-testid="timesheet-nav">
        <Link href={dateLink(prevDate)} className={linkClass}>{t('prev')}</Link>
        <span className="flex-1 text-center text-body font-semibold tabular-nums">{formatDate(screen.date)}</span>
        <Link href={dateLink(nextDate)} className={linkClass}>{t('next')}</Link>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Tag tone={screen.state.status === 'filled' ? 'ok' : screen.state.status === 'not_required' ? 'neutral' : 'warn'}>{t(`status.${screen.state.status}`)}</Tag>
        <span className="text-small text-ink-muted">{t('marked', { marked: screen.state.marked, total: screen.state.total })}</span>
        {screen.date !== today && <Link href={dateLink(today)} className="text-small font-semibold underline">{t('today')}</Link>}
      </div>
      {screen.monthClosed && <p className="text-small text-ink-muted" role="note">{t('closedMonth')}</p>}
      {screen.days.length === 0 ? <p className="text-body text-ink-muted">{t('empty')}</p> : (
        <form noValidate className="space-y-3" onSubmit={(e) => { e.preventDefault(); void save.submit(); }}>
          <FormStatus state={save.state} onRetry={save.retry} />
          <ul className="space-y-3">
            {screen.days.map((d) => {
              const r = rows[d.employeeId];
              return (
                <li key={d.employeeId} className="space-y-2 rounded-card bg-white p-4" data-testid="timesheet-row">
                  <div>
                    <p className="text-body font-semibold">{d.fullName}</p>
                    <p className="text-small text-ink-muted">{d.position}</p>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <label className="space-y-1">
                      <span className="text-small text-ink-muted">{t('shifts')}</span>
                      <select className={INPUT} value={r.shifts} aria-label={`${d.fullName}: ${t('shifts')}`} onChange={(e) => change(d.employeeId, { shifts: e.target.value })}>
                        <option value="" />
                        {SHIFT_OPTIONS.map((s) => <option key={s} value={s}>{s}</option>)}
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="text-small text-ink-muted">{t('hours')}</span>
                      <input className={INPUT} inputMode="decimal" value={r.hours} aria-label={`${d.fullName}: ${t('hours')}`} onChange={(e) => change(d.employeeId, { hours: e.target.value })} />
                    </label>
                    <label className="space-y-1">
                      <span className="text-small text-ink-muted">{t('pieces')}</span>
                      <input className={INPUT} inputMode="numeric" value={r.pieces} aria-label={`${d.fullName}: ${t('pieces')}`} onChange={(e) => change(d.employeeId, { pieces: e.target.value })} />
                    </label>
                  </div>
                </li>
              );
            })}
          </ul>
          {screen.monthClosed && (
            <label className="block space-y-1">
              <span className="text-small font-semibold">{t('reason')}</span>
              <input className={INPUT} value={reason} onChange={(e) => setReason(e.target.value)} />
              <FieldError messageKey={save.fieldError('reason')} />
            </label>
          )}
          {save.state.kind === 'invalid' && save.state.error.messageKey && <FieldError messageKey={save.state.error.messageKey} />}
          <button type="submit" className={PRIMARY_BUTTON} disabled={save.state.kind === 'sending' || entries.length === 0}>{t('save')}</button>
          {save.state.kind === 'done' && <p role="status" className="text-body">{t('saved')}</p>}
        </form>
      )}
      {canClose && monthEnded && !screen.monthClosed && (
        <>
          <button type="button" className={SECONDARY_BUTTON} onClick={() => setConfirmClose(true)}>{t('close')}</button>
          <ConfirmSheet open={confirmClose} onClose={() => setConfirmClose(false)} onConfirm={() => void close.submit()} busy={close.state.kind === 'sending'}
            title={t('closeQuestion', { month: monthLabel })} consequence={t('closeConsequence')} confirmLabel={t('close')} />
          {close.state.kind === 'invalid' && close.state.error.messageKey && <FieldError messageKey={close.state.error.messageKey} />}
        </>
      )}
    </div>
  );
}
