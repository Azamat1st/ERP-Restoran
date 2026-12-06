import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { getSettings, listLocations } from '@/domain/catalog';
import { listLegalEntities } from '@/domain/money';
import { defaultPayrollMonth, getPayrollScreen, listPayouts } from '@/domain/payroll';
import type { Ctx, Locale } from '@/domain/platform/types';
import { formatDateTime, formatMoney } from '@/i18n/format';
import { NoAccess } from '@/ui/kit/NoAccess';
import { Tag } from '@/ui/kit/Tag';
import { INPUT, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { PayCashButton, PayoutRowActions } from './PayoutControls';
import { monthLabel } from './sheet/format';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Вкладка «Выплаты» (M-80 – M-82): «Выдать зарплату» у утверждённых ведомостей и «История выплат» с подписью и отменой. */
export async function PayoutsPanel({ ctx, monthParam }: { ctx: Ctx; monthParam?: string }) {
  const month = monthParam && MONTH.test(monthParam) ? monthParam : await defaultPayrollMonth(ctx.now);
  const [screen, history, t, ts, settings, locs, ips, localeRaw] = await Promise.all([
    getPayrollScreen(ctx, { month }), listPayouts(ctx, { month }), getTranslations('payroll.payouts'), getTranslations('payroll.sheet'), getSettings(),
    listLocations(ctx, {}), listLegalEntities(ctx, { activeOnly: true }), getLocale(),
  ]);
  if (!screen.ok || !history.ok) return <NoAccess />;
  const locale = localeRaw as Locale;
  const money = (v: number) => formatMoney(v, { locale, symbol: settings.currencySymbol });
  const names = new Map((locs.ok ? locs.data : []).map((l) => [l.id, l.name]));
  const ipNames = new Map((ips.ok ? ips.data : []).map((i) => [i.id, i.name]));
  const payable = screen.data.groups.filter((g) => g.status === 'approved' || g.status === 'paid');
  const isChief = ctx.actor.role === 'chief_accountant' || ctx.actor.role === 'admin';
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-h2 font-semibold" data-testid="payouts-heading">{t('heading', { month: monthLabel(month, locale) })}</h2>
        <p className="text-small text-ink-muted">{t('hint')}</p>
      </div>
      <form method="get" className="flex gap-2">
        <input type="hidden" name="tab" value="payouts" />
        <input type="month" name="month" defaultValue={month} className={INPUT} aria-label={t('month')} />
        <button type="submit" className={SECONDARY_BUTTON}>{t('show')}</button>
      </form>
      <section className="space-y-3" data-testid="payouts-sheets">
        {payable.length === 0 ? <p className="text-body text-ink-muted" data-testid="payouts-nothing">{t('noApproved')}</p> : payable.map((g) => (
          <div key={g.locationId ?? 'office'} className="space-y-2 rounded-card bg-white p-4" data-testid="payout-sheet" data-place={g.locationId ?? 'office'}>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-h2">{g.locationId ? (names.get(g.locationId) ?? '') : ts('office')}</h3>
              <Tag tone="ok">{ts(`status.${g.status}`)}</Tag>
              {g.tiles.view === 'full' && <span className="ml-auto text-body font-semibold tabular-nums">{t('remaining')}: {money(g.tiles.remaining)}</span>}
            </div>
            {g.status === 'approved' && isChief && <PayCashButton locationId={g.locationId} month={month} />}
            <Link href={`/a/payroll/print?month=${month}${g.locationId ? `&place=${g.locationId}` : ''}`} className={SECONDARY_BUTTON}>{t('print')}</Link>
          </div>
        ))}
      </section>
      <section className="space-y-3">
        <h2 className="text-h2">{t('history')}</h2>
        {history.data.length === 0 ? <p className="text-body text-ink-muted" data-testid="payouts-empty">{t('historyEmpty')}</p> : (
          <ul className="space-y-2">
            {history.data.map((p) => (
              <li key={p.id} className="space-y-2 rounded-card bg-white p-4" data-testid="payout-row" data-status={p.status}>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <span className="text-body font-semibold">{p.fullName}</span>
                  <span className="text-small text-ink-muted">{formatDateTime(p.createdAt, { locale, timeZone: settings.timezone })}</span>
                  <span className="text-small">{t(`kind.${p.channel}`)} · {t(`source.${p.source}`)}{p.legalEntityId ? ` · ${ipNames.get(p.legalEntityId) ?? ''}` : ''}</span>
                  <span className={`ml-auto text-body font-semibold tabular-nums ${p.status === 'cancelled' ? 'text-ink-muted line-through' : ''}`}>{money(p.amount)}</span>
                </div>
                {p.status === 'cancelled' && <p className="text-small text-ink-muted">{t('cancelledBecause', { reason: p.cancelReason ?? '' })}</p>}
                {p.status === 'active' && p.signatureReceivedAt && <p className="text-small text-ink-muted" data-testid="payout-signed">{t('signedAt', { at: formatDateTime(p.signatureReceivedAt, { locale, timeZone: settings.timezone }) })}</p>}
                {p.status === 'active' && isChief && p.source === 'main_cash' && <PayoutRowActions payoutId={p.id} isSigned={p.signatureReceivedAt !== null} />}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
