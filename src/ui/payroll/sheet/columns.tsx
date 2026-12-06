import type { ReactNode } from 'react';
import type { getTranslations } from 'next-intl/server';
import { NEGATIVE_ADJUSTMENT_KINDS, type SheetRow } from '@/domain/payroll/sheet/types';

export type Tr = Awaited<ReturnType<typeof getTranslations>>;
export type Money = (kopecks: number) => string;
export type Cell = { key: string; head: string; render: (r: SheetRow) => ReactNode };

const sub = (text: string) => <span className="block text-small text-ink-muted">{text}</span>;

/** Колонки по виду роли (M-77): та же проекция, что в выгрузке; чего роль видеть не должна, колонки нет. */
export function columnsFor(view: SheetRow['view'], t: Tr, money: Money, slipHref?: (employeeId: string) => string): Cell[] {
  const employee: Cell = { key: 'employee', head: t('sheet.col.employee'), render: (r) => (
    <span><span className="font-semibold">{r.fullName}</span>{sub(r.position)}
      {slipHref && <a href={slipHref(r.employeeId)} className="text-small font-semibold underline">{t('sheet.export.slip')}</a>}</span>) };
  const worked: Cell = { key: 'worked', head: t('sheet.col.worked'), render: (r) => t('sheet.row.worked', { worked: r.workedDays, norm: r.normDays }) };
  if (view === 'official') {
    return [employee, worked,
      { key: 'card', head: t('sheet.col.card'), render: (r) => (r.view === 'official' ? money(r.cardPlanned) : null) },
      { key: 'cardPaid', head: t('sheet.col.cardPaid'), render: (r) => (r.view === 'official' ? money(r.cardPaid) : null) },
      { key: 'advancesCard', head: t('sheet.col.advancesCard'), render: (r) => (r.view === 'official' ? money(r.advancesCard) : null) }];
  }
  if (view === 'to_pay') {
    return [employee, worked,
      { key: 'advances', head: t('sheet.col.advances'), render: (r) => (r.view === 'to_pay' ? money(r.advances) : null) },
      { key: 'debts', head: t('sheet.col.debts'), render: (r) => (r.view === 'to_pay' ? t('sheet.row.debtLine', { start: money(r.debtStart), offset: money(r.offset), carry: money(r.carry) }) : null) },
      { key: 'toPay', head: t('sheet.col.toPay'), render: (r) => (r.view === 'to_pay' ? <strong data-testid="sheet-to-pay">{money(r.toPay)}</strong> : null) }];
  }
  const rate = (r: Extract<SheetRow, { view: 'full' }>): string => {
    if (r.isMixedRate) return t('sheet.row.mixed');
    if (!r.rateLabel) return '—';
    return r.rateLabel.kind === 'percent' ? t('sheet.row.ratePercent', { percent: r.rateLabel.percent ?? 0 })
      : t('sheet.row.rate', { kind: t(`screen.rateKind.${r.rateLabel.kind}`), amount: money(r.rateLabel.amount ?? 0) });
  };
  return [employee,
    { key: 'rate', head: t('sheet.col.rate'), render: (r) => (r.view === 'full' ? <span>{rate(r)}{sub(t('sheet.row.worked', { worked: r.workedDays, norm: r.normDays }))}</span> : null) },
    { key: 'accrued', head: t('sheet.col.accrued'), render: (r) => (r.view !== 'full' ? null : (
      <span><strong>{money(r.accrued)}</strong>
        {r.adjustments.map((a) => sub(`${t(`sheet.adjKind.${a.kind}`)} ${NEGATIVE_ADJUSTMENT_KINDS.includes(a.kind) ? '−' : ''}${money(Math.abs(a.amount))} · ${a.reason}`))}
        {r.incomplete && <span className="block text-small text-red-text">{t('sheet.row.incomplete')}</span>}</span>)) },
    { key: 'advances', head: t('sheet.col.advances'), render: (r) => (r.view === 'full' ? money(r.advances) : null) },
    { key: 'card', head: t('sheet.col.card'), render: (r) => (r.view !== 'full' ? null : (
      <span>{money(r.cardPlanned)}{r.cardPlanned > 0 && sub(r.cardPaid >= r.cardPlanned ? t('sheet.row.cardDone', { amount: money(r.cardPaid) }) : t('sheet.row.cardWaiting'))}</span>)) },
    { key: 'cash', head: t('sheet.col.cash'), render: (r) => (r.view !== 'full' ? null : (
      <span>{money(r.cashPart)}{r.cashPaid > 0 && sub(t('sheet.row.cashDone', { amount: money(r.cashPaid) }))}</span>)) },
    { key: 'debts', head: t('sheet.col.debts'), render: (r) => (r.view === 'full' ? t('sheet.row.debtLine', { start: money(r.debtStart), offset: money(r.offset), carry: money(r.carry) }) : null) },
    { key: 'toPay', head: t('sheet.col.toPay'), render: (r) => (r.view === 'full' ? <strong className="text-green-text" data-testid="sheet-to-pay">{money(r.toPay)}</strong> : null) }];
}

/** Крупное число карточки на телефоне: «к выдаче» (у бухгалтера по ИП — «на карту»). */
export function headlineOf(r: SheetRow, money: Money): string {
  return money(r.view === 'official' ? r.cardPlanned : r.toPay);
}
