import { getLocale, getTranslations } from 'next-intl/server';
import { getSettings } from '@/domain/catalog';
import { can } from '@/domain/identity/permissions';
import type { PaymentRequestRow } from '@/domain/payables';
import type { Ctx, Locale } from '@/domain/platform/types';
import { formatDate, formatMoney } from '@/i18n/format';
import { ListCard } from '@/ui/kit/ListCard';
import { Tag } from '@/ui/kit/Tag';
import { RequestButtons } from './RequestButtons';

/** Список заявок на оплату: номер, кому, сумма, срок, статус и кнопки по правам читателя (решение домена всё равно проверит). */
export async function RequestList({ rows, ctx }: { rows: PaymentRequestRow[]; ctx: Ctx }) {
  const [t, locale, settings] = await Promise.all([getTranslations('payRequests'), getLocale() as Promise<Locale>, getSettings()]);
  if (rows.length === 0) return <p className="text-small text-ink-muted" data-testid="requests-empty">{t('empty')}</p>;
  return (
    <div className="flex flex-col gap-3" data-testid="request-list">
      {rows.map((r) => {
        const step = r.nextStep;
        const actions = {
          decide: step !== null && r.authorUserId !== ctx.actor.userId && can(ctx.actor, step === 'check' ? 'approval.check' : 'approval.final', { authorUserId: r.authorUserId }),
          markSent: r.status === 'approved' && can(ctx.actor, 'payment_request.mark_sent', { legalEntityId: r.legalEntityId }),
          cancel: r.authorUserId === ctx.actor.userId ? ['submitted', 'checked', 'approved', 'returned', 'sent'].includes(r.status) : can(ctx.actor, 'debts.pay') && r.status !== 'cancelled',
        };
        return (
          <div key={r.id} data-testid={`request-${r.number}`} data-status={r.status}>
            <ListCard title={`${r.number} · ${r.payeeName}`} meta={`${r.legalEntityName}${r.locationName ? ` · ${r.locationName}` : ''} · ${t('due', { date: formatDate(r.dueDate) })} · ${r.purpose}`}
              value={formatMoney(r.amount, { locale, symbol: settings.currencySymbol })}
              tag={<span className="flex flex-wrap gap-2"><Tag tone={r.overdue ? 'bad' : r.status === 'paid' ? 'ok' : r.status === 'rejected' || r.status === 'cancelled' ? 'neutral' : r.status === 'returned' ? 'warn' : 'transit'}>{r.overdue ? t('overdue') : t(`status.${r.status}`)}</Tag>{r.roleVacant && <Tag tone="neutral">{t('roleVacant')}</Tag>}</span>} />
            {r.allocations.length > 0 && (
              <ul className="mt-1 text-small text-ink-muted" data-testid={`request-allocations-${r.number}`}>
                {r.allocations.map((a) => <li key={a.invoiceEntryId}>{t('allocationLine', { number: a.invoiceNumber ?? t('invoiceNoNumber'), date: formatDate(a.businessDate), amount: formatMoney(a.amount, { locale, symbol: settings.currencySymbol }) })}</li>)}
              </ul>
            )}
            {r.invoiceFileId && <a className="mt-1 inline-block text-small underline" href={`/api/files/${r.invoiceFileId}`} target="_blank" rel="noreferrer" data-testid={`request-invoice-${r.number}`}>{t('invoice')}</a>}
            {(actions.decide || actions.markSent || actions.cancel) && <RequestButtons id={r.id} number={r.number} can={actions} />}
          </div>
        );
      })}
    </div>
  );
}
