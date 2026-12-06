import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { getSettings } from '@/domain/catalog';
import type { Ctx, Id, Locale } from '@/domain/platform/types';
import { type CustomerDebtEntryView, type CustomerDebtPosition, getCustomerDebt } from '@/domain/sales';
import { formatDate, formatDateTime, formatMoney } from '@/i18n/format';
import { ActionRow } from '@/ui/kit/ActionRow';
import { Tag } from '@/ui/kit/Tag';

type T = Awaited<ReturnType<typeof getTranslations>>;

/**
 * Долг в карточке покупателя (R21, решение 19 части A2B): остаток или аванс, просрочено, открытые позиции (гашение «старые первыми» —
 * `customerDebtsSql`) и история книги: оплата — «пришло 05.12 · внесено 07.12». «Поправка долга» — только учредителю (A01).
 */
export async function DebtBlock({ ctx, customerId }: { ctx: Ctx; customerId: Id }) {
  const res = await getCustomerDebt(ctx, { customerId });
  if (!res.ok) return null;
  const debt = res.data;
  const [t, settings, locale] = await Promise.all([getTranslations('sales.debt'), getSettings(), getLocale() as Promise<Locale>]);
  const money = (kopecks: number) => formatMoney(kopecks, { locale, symbol: settings.currencySymbol });
  const at = (iso: string) => formatDateTime(iso, { locale, timeZone: settings.timezone });
  const open = debt.positions.filter((p) => p.remaining > 0);
  const summary = debt.balance > 0 ? t('balance', { amount: money(debt.balance) }) : debt.balance < 0 ? t('advance', { amount: money(debt.advance) }) : t('none');

  return (
    <section aria-label={t('title')} className="space-y-3 rounded-card bg-white p-4 text-ink">
      <h2 className="text-h2 font-semibold">{t('title')}</h2>
      <p data-testid="customer-debt" className="text-body font-semibold">{summary}</p>
      {debt.overdue > 0 && <Tag tone="bad">{t('overdue', { amount: money(debt.overdue) })}</Tag>}
      {open.length > 0 && (
        <div className="space-y-1">
          <h3 className="text-small font-semibold text-ink-muted">{t('open')}</h3>
          <ul className="divide-y divide-line" data-testid="customer-debt-positions">
            {open.map((p) => <PositionRow key={p.id} p={p} t={t} money={money} />)}
          </ul>
        </div>
      )}
      {debt.history.length > 0 && (
        <div className="space-y-1">
          <h3 className="text-small font-semibold text-ink-muted">{t('history')}</h3>
          <ul className="divide-y divide-line" data-testid="customer-debt-history">
            {debt.history.map((h) => (
              <li key={h.id} className="py-2 text-body">
                <p>{historyText(h, t, money, at)}</p>
                <p className="text-small text-ink-muted">{[h.kind === 'payment' ? null : at(h.createdAt), h.byName].filter(Boolean).join(' · ')}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
      {debt.canAdjust && <ActionRow label={t('adjust')} icon="receipt" href={`/a/customers/${customerId}/debt`} />}
    </section>
  );
}

function PositionRow({ p, t, money }: { p: CustomerDebtPosition; t: T; money: (k: number) => string }) {
  const title = p.kind === 'sale' && p.documentId ? <Link href={`/doc/${p.documentId}`} className="underline">{t('sale', { number: p.number ?? '' })}</Link>
    : t('adjustment', { date: p.acceptedOn ? formatDate(p.acceptedOn) : '' });
  const meta = [t('remaining', { amount: money(p.remaining), total: money(p.amount) }), p.dueDate ? t('due', { date: formatDate(p.dueDate) }) : null,
    p.overdueDays > 0 ? t('overdueDays', { days: p.overdueDays }) : null].filter(Boolean).join(' · ');
  return (
    <li className="py-2 text-body">
      <p className="font-medium">{title}</p>
      <p className={`text-small ${p.overdueDays > 0 ? 'text-red-text' : 'text-ink-muted'}`}>{meta}</p>
    </li>
  );
}

function historyText(h: CustomerDebtEntryView, t: T, money: (k: number) => string, at: (iso: string) => string): string {
  const amount = money(h.amount);
  switch (h.kind) {
    case 'shipment': return t('h.shipment', { number: h.number ?? '', amount });
    case 'correction': return t('h.correction', { number: h.number ?? '', amount });
    case 'payment': return t('h.payment', { amount: money(-h.amount), paid: formatDate(h.businessDate), entered: at(h.createdAt) });
    case 'adjustment': return t('h.adjustment', { amount, reason: h.reason ?? '' });
  }
}
