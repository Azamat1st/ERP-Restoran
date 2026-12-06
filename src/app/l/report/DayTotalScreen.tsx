'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { type ReactNode, useState } from 'react';
import type { DayTotalResult, ShiftFormData, ShiftState } from '@/domain/cash';
import { NOT_WORKED_REASONS, type NotWorkedReason } from '@/domain/cash/types';
import type { Money } from '@/domain/platform/types';
import { formatDate, formatMoney } from '@/i18n/format';
import { resolveLocale } from '@/i18n/locale';
import { FormStatus } from '@/ui/kit/FormStatus';
import { Screen } from '@/ui/kit/Screen';
import { useSubmit } from '@/ui/kit/submit';
import { Tag } from '@/ui/kit/Tag';
import { SECONDARY_BUTTON } from '@/ui/kit/tone';
import { DayTotalBlock } from '@/ui/money/DayTotalBlock';
import { markNotWorkedAction, submitDayTotalAction } from './actions';
import { AmountFields, amountsInput, DayTotalRevise, fieldOf, type Amounts } from './DayTotalRevise';
import { Choice, Section } from './fields';

const FORM_ID = 'day-total';
const NOT_WORKED_FORM_ID = 'not-worked';

type Props = { data: ShiftFormData; links: { today: string; yesterday: string } };

/** Итог дня сдан или день отмечен нерабочим: суммы, ссылка на отчёт дня и «Исправить итог», пока отчёт не закрыт. */
function TotalDone({ data, shift, header }: { data: ShiftFormData; shift: ShiftState; header: ReactNode }) {
  const t = useTranslations('cash.dayTotal');
  const tr = useTranslations('cash.report');
  const locale = resolveLocale(useLocale());
  const money = (v: Money) => formatMoney(v, { locale, symbol: data.currencySymbol });
  // «Исправить итог» — только у смены итога дня; полную смену правят полной формой
  const canRevise = shift.entryMode === 'day_total' && shift.status === 'submitted' && (data.reportStatus === 'submitted' || data.reportStatus === 'checked');
  return (
    <Screen titleKey="cash.dayTotal.title" backHref="/l">
      <div className="space-y-4" data-testid="day-total-done">
        {header}
        <div className="space-y-3 rounded-card bg-white p-4">
          <Tag tone={shift.status === 'submitted' ? 'ok' : 'neutral'}>{shift.status === 'submitted' ? t('submittedTag') : tr('notWorkedTag')}</Tag>
          {shift.notWorkedReason && <p className="text-body">{tr(`reason.${shift.notWorkedReason}`)}</p>}
          {shift.dayTotal && <DayTotalBlock cash={money(shift.dayTotal.cash)} card={money(shift.dayTotal.card)} />}
          {data.reportId && <Link href={`/money/report/${data.reportId}`} className="block text-body font-semibold underline">{tr('openCard')}</Link>}
          {canRevise && <DayTotalRevise shiftId={shift.id} total={shift.dayTotal} terminals={data.refs.terminals} currencySymbol={data.currencySymbol} />}
        </div>
      </div>
    </Screen>
  );
}

/**
 * Итог дня Маркета без ККТ (R17): две суммы — «Наличные» и «Карта», «Сдать итог» или «Не работали»; после сдачи — «Исправить итог».
 * Страница без метки оболочки: service worker её не кэширует, без сети — общий экран «Нет сети».
 */
export function DayTotalScreen({ data, links }: Props) {
  const t = useTranslations('cash.dayTotal');
  const tr = useTranslations('cash.report');
  const router = useRouter();
  const terminals = data.refs.terminals;
  const [amounts, setAmounts] = useState<Amounts>({ cash: null, card: {} });
  const [notWorked, setNotWorked] = useState(false);
  const [reason, setReason] = useState<NotWorkedReason>('day_off');
  const send = useSubmit<DayTotalResult>((idempotencyKey) => submitDayTotalAction({ idempotencyKey, locationId: data.location.id, businessDate: data.businessDate,
    ...amountsInput(amounts, terminals), clientSubmittedAt: new Date().toISOString() }), { onDone: () => router.refresh() });
  const skip = useSubmit<unknown>((idempotencyKey) => markNotWorkedAction({ idempotencyKey, locationId: data.location.id, kind: 'single', businessDate: data.businessDate, reason }),
    { onDone: () => router.refresh() });
  const header = (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-body font-semibold" data-testid="report-date">{data.location.name} · {formatDate(data.businessDate)}</p>
      <div className="flex gap-2 text-small font-semibold">
        <Link href={`/l/report?date=${links.yesterday}`} className="underline">{tr('yesterday')}</Link>
        <Link href={`/l/report?date=${links.today}`} className="underline">{tr('today')}</Link>
      </div>
    </div>
  );
  // страница рисует этот экран только у дня без смен или с итогом (режим дня, не точки): открытая полная смена сюда не попадает
  const shift = data.shifts[0];
  if (shift && shift.status !== 'open') return <TotalDone data={data} shift={shift} header={header} />;
  const filled = amounts.cash !== null || Object.values(amounts.card).some((v) => v !== null);
  return (
    <Screen titleKey="cash.dayTotal.title" backHref="/l"
      primaryAction={notWorked ? { labelKey: 'cash.report.markNotWorked', form: NOT_WORKED_FORM_ID } : { labelKey: 'cash.dayTotal.submit', form: FORM_ID, disabled: !filled }}>
      <div className="space-y-4" data-testid="day-total">
        {header}
        {notWorked ? (
          <form id={NOT_WORKED_FORM_ID} className="space-y-3" onSubmit={(e) => { e.preventDefault(); void skip.submit(); }}>
            <FormStatus state={skip.state} onRetry={skip.retry} />
            <Section title={tr('notWorkedTitle')} hint={tr('notWorkedHint')}>
              <Choice label={tr('notWorkedReason')} value={reason} onChange={setReason} options={NOT_WORKED_REASONS.map((r) => ({ id: r, label: tr(`reason.${r}`) }))} />
              <button type="button" className={`${SECONDARY_BUTTON} w-full`} onClick={() => setNotWorked(false)}>{tr('back')}</button>
            </Section>
          </form>
        ) : (
          <form id={FORM_ID} className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (filled) void send.submit(); }}>
            <FormStatus state={send.state} onRetry={send.retry} />
            <Section title={t('title')} hint={t('hint')}>
              <AmountFields amounts={amounts} terminals={terminals} currencySymbol={data.currencySymbol} onChange={setAmounts} cardError={fieldOf(send.state, 'card')} />
              <button type="button" className={`${SECONDARY_BUTTON} w-full`} data-testid="day-total-not-worked" onClick={() => setNotWorked(true)}>{t('notWorked')}</button>
            </Section>
          </form>
        )}
      </div>
    </Screen>
  );
}

