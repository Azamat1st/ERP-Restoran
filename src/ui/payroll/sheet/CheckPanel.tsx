import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { listLocations } from '@/domain/catalog';
import { defaultPayrollMonth, getMonthCheck, listPendingAdjustments } from '@/domain/payroll';
import { formatMoney } from '@/i18n/format';
import { getSettings } from '@/domain/catalog';
import type { Ctx, Locale } from '@/domain/platform/types';
import { NoAccess } from '@/ui/kit/NoAccess';
import { Tag } from '@/ui/kit/Tag';
import { AdjustmentDecision } from './AdjustmentDecision';
import { monthLabel } from './format';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** «Проверка месяца» (M-78): по каждой точке — статус ведомости и то, что мешает «Проверено» (табель, корректировки, ставки, подписи). */
export async function CheckPanel({ ctx, monthParam }: { ctx: Ctx; monthParam?: string }) {
  const month = monthParam && MONTH.test(monthParam) ? monthParam : await defaultPayrollMonth(ctx.now);
  const [result, t, locs, localeRaw, pending, settings] = await Promise.all([getMonthCheck(ctx, month), getTranslations('payroll'), listLocations(ctx, {}), getLocale(), listPendingAdjustments(ctx, month), getSettings()]);
  if (!result.ok) return <NoAccess />;
  const names = new Map((locs.ok ? locs.data : []).map((l) => [l.id, l.name]));
  return (
    <div className="space-y-4" data-testid="month-check">
      <h2 className="text-h2 font-semibold">{t('sheet.check.title')} · {monthLabel(month, localeRaw as Locale)}</h2>
      {pending.ok && pending.data.length > 0 && (
        <section className="space-y-3" data-testid="pending-adjustments">
          <h3 className="text-h2 font-semibold">{t('sheet.decide.pendingTitle')}</h3>
          <ul className="space-y-3">
            {pending.data.map((a) => (
              <li key={a.adjustmentId} className="space-y-2 rounded-card bg-white p-4" data-testid="pending-adjustment">
                <p className="text-body font-semibold">{a.fullName} · {t(`sheet.adjKind.${a.kind}`)} {formatMoney(Math.abs(a.amount), { locale: localeRaw as Locale, symbol: settings.currencySymbol })}</p>
                <p className="text-small text-ink-muted">{a.reason} · {t(a.step === 'check' ? 'sheet.decide.stepCheck' : 'sheet.decide.stepApprove')}</p>
                {a.canDecide && <AdjustmentDecision adjustmentId={a.adjustmentId} step={a.step} />}
              </li>
            ))}
          </ul>
        </section>
      )}
      {result.data.length === 0 ? <p className="text-body text-ink-muted">{t('sheet.check.empty')}</p> : (
        <ul className="space-y-3">
          {result.data.map((row) => (
            <li key={row.locationId ?? 'office'} className="space-y-2 rounded-card bg-white p-4" data-testid="check-row">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-body font-semibold">{row.locationId ? names.get(row.locationId) ?? '' : t('sheet.office')}</h3>
                <Tag tone={row.status === 'draft' ? 'neutral' : 'ok'}>{t(`sheet.status.${row.status}`)}</Tag>
                <span className="text-small text-ink-muted">{t('sheet.check.employees', { count: row.employees })}</span>
              </div>
              {row.blockers.length === 0 ? <p className="text-small text-green-text">{t('sheet.check.ready')}</p> : (
                <ul className="space-y-1">{row.blockers.map((b) => <li key={b.code} className="text-small text-red-text" data-testid={`blocker-${b.code}`}>{t(`sheet.check.blocker.${b.code}`, { count: b.count })}</li>)}</ul>
              )}
              <Link href={`/a/payroll?tab=sheet&month=${month}&place=${row.locationId ?? 'office'}`} className="text-small font-semibold underline">{t('sheet.check.open')}</Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
