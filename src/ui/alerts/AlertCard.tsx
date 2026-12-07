'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { type ReactNode, useCallback, useRef, useState } from 'react';
import { type AlertDetail, type AlertView, alertActionLabelKey, alertTypeLabelKey } from '@/domain/alerts/types';
import type { Id, Locale } from '@/domain/platform/types';
import { durationText } from './duration';
import { monthLabel } from '@/ui/payroll/sheet/format';
import { formatDate, formatDateTime, formatMoney, formatQty } from '@/i18n/format';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import { StatusBadge } from '@/ui/kit/StatusBadge';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT, PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { useViewer } from '@/ui/kit/viewer';
import { ShowInJournal } from '@/ui/dashboard/ShowInJournal';
import { actAlertAction, explainAlertAction } from './actions';

export type AlertEmployee = { id: Id; name: string };
type ActionDef = AlertView['actions'][number];
type Props = {
  alert: AlertView;
  /** Часовой пояс бизнеса (settings.timezone) — у next-intl по умолчанию UTC. */
  timeZone: string;
  /** Символ валюты из настроек — для полей вида с форматом 'money' (их получают только админ и закупщик, §9). */
  currencySymbol: string;
  /** Для кнопок «Вина …» (needsEmployee): кого можно выбрать. */
  employees?: AlertEmployee[];
  onActed?: (alert: AlertView) => void;
};

const OPEN_STATUSES: AlertView['status'][] = ['open', 'waiting_explanation'];

/**
 * Карточка тревоги (§11): что случилось, точка, документ, кто отвечает, сколько открыта, объяснение, кто и когда решил.
 * Админу — кнопки вида прямо в карточке (комментарий и выбор сотрудника — по требованию действия); ответственному,
 * которого спросили, — поле «Объяснение».
 */
export function AlertCard({ alert, timeZone, currencySymbol, employees = [], onActed }: Props) {
  const t = useTranslations();
  const locale = useLocale() as Locale;
  const viewer = useViewer();
  const at = (iso: string) => formatDateTime(iso, { locale, timeZone });
  const title = t(alertTypeLabelKey(alert.type));
  const isAdmin = viewer?.role === 'admin';
  const isAsked = !isAdmin && alert.status === 'waiting_explanation' && viewer?.userId === alert.responsible?.userId;

  return (
    <article id={alert.id} aria-label={title} className="scroll-mt-20 space-y-3 rounded-card border border-line bg-white p-4">
      <header className="flex items-start justify-between gap-2">
        <h2 className="text-h2 font-semibold">{title}</h2>
        <StatusBadge kind="alert" status={alert.status} />
      </header>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-body">
        {alert.location && <Row label={t('alerts.card.location')}>{alert.location.name}</Row>}
        {alert.document && (
          <Row label={t('alerts.card.document')}>
            <Link href={`/doc/${alert.document.id}`} className="underline">
              {t('ledger.document.title', { type: t(`common.docType.${alert.document.type}`), number: alert.document.number })}
            </Link>
          </Row>
        )}
        {alert.product && <Row label={t('alerts.card.product')}>{alert.product.name}</Row>}
        {alert.responsible && <Row label={t('alerts.card.responsible')}>{alert.responsible.name}</Row>}
        {alert.details.flatMap((d) => {
          const label = t(d.labelKey);
          const text = detailText(d, { t, locale, timeZone, currencySymbol });
          // Точка уже в шапке карточки; «Смена: Смена» ничего не добавляет.
          if ((d.key === 'location' && alert.location) || text === label) return [];
          return [<Row key={d.key} label={label}>{text}</Row>];
        })}
      </dl>
      {OPEN_STATUSES.includes(alert.status) && <p className="text-body text-ink-muted">{t('alerts.card.openFor', { duration: durationText(alert.openMinutes, t) })}</p>}
      {alert.explanation && (
        <div className="rounded-control bg-surface p-3 text-body">
          <p className="font-medium">{t('alerts.card.explanation')}: {alert.explanation.text}</p>
          <p className="text-ink-muted">{alert.explanation.by}, {at(alert.explanation.at)}</p>
        </div>
      )}
      {alert.resolution && (
        <div className="text-body">
          <p className="font-medium">{t(alertActionLabelKey(alert.resolution.actionId))}
            {alert.resolution.employeeName ? ` · ${alert.resolution.employeeName}` : ''}</p>
          {alert.resolution.comment && <p>{alert.resolution.comment}</p>}
          <p className="text-ink-muted">{t('alerts.card.resolvedBy', { by: alert.resolution.by, at: at(alert.resolution.at) })}</p>
        </div>
      )}
      {isAdmin && alert.location && <ShowInJournal locationId={alert.location.id} at={alert.createdAt} timeZone={timeZone} />}
      {isAdmin && alert.actions.length > 0 && <AdminActions alert={alert} employees={employees} onActed={onActed} />}
      {isAsked && <ExplainForm alert={alert} onActed={onActed} />}
    </article>
  );
}

const MONTH_KEY = /^\d{4}-\d{2}$/;
const ISO_DAY_IN_TEXT = /\b\d{4}-\d{2}-\d{2}\b/g;

type DetailFormat = { t: ReturnType<typeof useTranslations>; locale: Locale; timeZone: string; currencySymbol: string };

/** Поле data по формату, который объявил вид тревоги; деньги сюда доходят только у тех, кому они положены (домен их вырезает). */
function detailText(d: AlertDetail, f: DetailFormat): string {
  const { value } = d;
  // Логические поля («выше заказа», «не вслепую») — «да / нет» на языке экрана.
  if (typeof value === 'boolean') return f.t(value ? 'ledger.history.yes' : 'ledger.history.no');
  if (typeof value === 'string' && d.valueKeyPrefix) return f.t(`${d.valueKeyPrefix}.${value}`);
  if (d.format === 'date') return formatDate(String(value));
  if (typeof value === 'string' && MONTH_KEY.test(value) && d.format !== 'datetime') return monthLabel(value, f.locale);
  if (typeof value === 'string' && d.format !== 'datetime') return value.replace(ISO_DAY_IN_TEXT, (day) => formatDate(day));
  if (d.format === 'datetime') return formatDateTime(String(value), { locale: f.locale, timeZone: f.timeZone });
  const n = Number(value);
  if (d.format === 'money') return formatMoney(n, { locale: f.locale, symbol: f.currencySymbol });
  if (d.format === 'percent') return `${formatQty(n, f.locale)} %`;
  const unit = d.format === 'qty' && d.unit ? ` ${f.t(`common.unit.${d.unit}`)}` : '';
  return `${formatQty(n, f.locale)}${unit}`;
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-ink-muted">{label}</dt>
      {/* break-words: ссылка «Инвентаризация № 2» и значения без пробелов переносятся, а не раздвигают карточку шире телефона. */}
      <dd className="min-w-0 break-words">{children}</dd>
    </>
  );
}

function useDone(onActed: Props['onActed']) {
  const router = useRouter();
  return useCallback((view: AlertView) => {
    onActed?.(view);
    router.refresh();
  }, [onActed, router]);
}

function AdminActions({ alert, employees, onActed }: { alert: AlertView; employees: AlertEmployee[]; onActed: Props['onActed'] }) {
  const t = useTranslations();
  const [picked, setPicked] = useState<ActionDef | null>(null);
  const [comment, setComment] = useState('');
  // «Вина закупщика / отправителя»: по умолчанию выбран ответственный (автор входящего), если его можно выбрать.
  const [employeeUserId, setEmployeeUserId] = useState(() => {
    const responsible = alert.responsible?.userId ?? '';
    return employees.some((e) => e.id === responsible) ? responsible : '';
  });
  const request = useRef<Parameters<typeof actAlertAction>[0] | null>(null);
  const done = useDone(onActed);
  const send = useCallback(() => actAlertAction(request.current!), []);
  const { state, submit, retry, fieldError } = useSubmit(send, { onDone: done });
  const sending = state.kind === 'sending';

  const run = (action: ActionDef) => {
    request.current = { alertId: alert.id, actionId: action.id, comment: comment.trim() || null, employeeUserId: employeeUserId || null };
    void submit();
  };
  const choose = (action: ActionDef) => (action.needsComment || action.needsEmployee ? setPicked(action) : run(action));

  return (
    <div className="space-y-2">
      <FormStatus state={state} onRetry={retry} />
      <div className="flex flex-wrap gap-2">
        {alert.actions.map((action) => (
          <button key={action.id} type="button" aria-pressed={picked?.id === action.id} disabled={sending} onClick={() => choose(action)}
            className={SECONDARY_BUTTON}>
            {t(action.labelKey)}
          </button>
        ))}
      </div>
      {picked && (
        <div className="space-y-3 rounded-control bg-surface p-3">
          {picked.needsEmployee && (
            <label className="block space-y-1 text-body">
              <span>{t('alerts.card.employee')}</span>
              <select className={INPUT} value={employeeUserId} onChange={(event) => setEmployeeUserId(event.target.value)}>
                <option value="">{t('alerts.card.chooseEmployee')}</option>
                {employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
              </select>
              <FieldError messageKey={fieldError('employeeUserId')} />
            </label>
          )}
          {picked.needsComment && (
            <label className="block space-y-1 text-body">
              <span>{t('alerts.card.comment')}</span>
              <textarea className={INPUT} rows={2} value={comment} onChange={(event) => setComment(event.target.value)} />
              <FieldError messageKey={fieldError('comment')} />
            </label>
          )}
          <button type="button" className={PRIMARY_BUTTON} disabled={sending} onClick={() => run(picked)}>{t(picked.labelKey)}</button>
        </div>
      )}
    </div>
  );
}

function ExplainForm({ alert, onActed }: { alert: AlertView; onActed: Props['onActed'] }) {
  const t = useTranslations();
  const [text, setText] = useState('');
  const textRef = useRef('');
  const done = useDone(onActed);
  const send = useCallback(() => explainAlertAction({ alertId: alert.id, text: textRef.current.trim() }), [alert.id]);
  const { state, submit, retry, fieldError } = useSubmit(send, { onDone: done });
  return (
    <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <FormStatus state={state} onRetry={retry} />
      <label className="block space-y-1 text-body">
        <span className="font-medium">{t('alerts.card.explanation')}</span>
        <textarea className={INPUT} rows={3} required value={text} placeholder={t('alerts.card.explanationPlaceholder')}
          onChange={(event) => { setText(event.target.value); textRef.current = event.target.value; }} />
        <FieldError messageKey={fieldError('text')} />
      </label>
      <button type="submit" className={PRIMARY_BUTTON} disabled={state.kind === 'sending'}>{t('alerts.card.sendExplanation')}</button>
    </form>
  );
}
