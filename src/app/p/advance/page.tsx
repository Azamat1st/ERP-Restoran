import { getLocale, getTranslations } from 'next-intl/server';
import { getSettings } from '@/domain/catalog';
import { getMyAdvance, purchasesCountText } from '@/domain/payables';
import type { Locale } from '@/domain/platform/types';
import { formatDateTime, formatMoney } from '@/i18n/format';
import { KpiCard } from '@/ui/kit/KpiCard';
import { ListCard } from '@/ui/kit/ListCard';
import { Screen } from '@/ui/kit/Screen';
import { DataTable } from '@/ui/table/DataTable';
import { purchaserAccess } from '../access';
import { AdvanceActions } from './AdvanceActions';

/** /p/advance — «Ежедневный отчёт» закупщика по подотчёту: выдано, закуплено, возвращено, остаток; «Получил», «Вернуть остаток», «Отчитаться». */
export default async function AdvancePage() {
  const access = await purchaserAccess();
  if (!access.ok) return null;
  const [t, tRaw, locale, settings, mine] = await Promise.all([getTranslations('advances.ui'), getTranslations(), getLocale() as Promise<Locale>, getSettings(), getMyAdvance(access.data)]);
  const money = (v: number) => formatMoney(v, { locale, symbol: settings.currencySymbol });
  const adv = mine.ok ? mine.data : null;
  // Четыре числа — сводка по этой выдаче (по связям); «В подотчёте» и сумма возврата — остаток места (денежная правда).
  const purchasesCount = adv ? purchasesCountText((key) => String(tRaw.raw(key)), locale, adv.purchases) : '';
  const returnHint = adv?.returnTo.kind === 'bank_account' ? t('returnTo.bank', { name: adv.returnTo.name }) : t('returnTo.main');
  return (
    <Screen titleKey="advances.ui.title" backHref="/p">
      <div className="flex flex-col gap-4">
        {!adv ? <p className="text-body text-ink-muted" data-testid="advance-empty">{t('empty')}</p> : (
          <>
            {adv.awaitingReceive && <p className="text-body" data-testid="advance-await">{t('awaitingReceive', { amount: money(adv.issued || 0) })}</p>}
            <KpiCard variant="mint" label={t('homeCard')} value={money(Math.max(adv.balance, 0))} testId="advance-balance" />
            {adv.balance < 0 && <p className="text-body font-semibold">{t('owed', { amount: money(-adv.balance) })}</p>}
            <section className="flex flex-col gap-2" data-testid="advance-totals">
              <ListCard title={t('issued')} meta={t('limit', { limit: money(adv.limit) })} value={money(adv.issued)} />
              <ListCard title={t('spent')} meta="" value={money(adv.spent)} />
              <ListCard title={t('returned')} meta="" value={money(adv.returned)} />
              <ListCard title={t('balance')} meta={adv.dueAt ? t('dueAt', { at: formatDateTime(adv.dueAt, { locale, timeZone: settings.timezone }) }) : ''} value={money(adv.remaining)} />
              {adv.purchases > 0 && <div data-testid="advance-purchases"><ListCard title={t('purchasesLink')} meta={purchasesCount} href={`/p/purchases?advance=${adv.advanceId}`} /></div>}
            </section>
            {adv.status === 'reported' && <p className="text-body" data-testid="advance-reported">{t('reported')}</p>}
            <AdvanceActions advanceId={adv.advanceId} status={adv.status} awaitingReceive={adv.awaitingReceive} balance={adv.balance} returnPending={adv.returnPending}
              returnHint={returnHint} currencySymbol={settings.currencySymbol} />
          </>
        )}
        <h2 className="text-h2">{t('reportLink')}</h2>
        <DataTable reportId="advances" />
      </div>
    </Screen>
  );
}
