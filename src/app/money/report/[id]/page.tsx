import { getLocale, getTranslations } from 'next-intl/server';
import { getDailyReport } from '@/domain/cash';
import { getSettings } from '@/domain/catalog';
import { can } from '@/domain/identity';
import { listEmployees } from '@/domain/payroll';
import { formatMoney } from '@/i18n/format';
import { resolveLocale } from '@/i18n/locale';
import { currentCtx } from '@/ui/identity/server';
import { ListCard } from '@/ui/kit/ListCard';
import { NoAccess } from '@/ui/kit/NoAccess';
import { Screen } from '@/ui/kit/Screen';
import { Tag } from '@/ui/kit/Tag';
import { ShortageDecision } from './ShortageDecision';

/** Карточка отчёта дня: итоги, смены (пересчёты, разница, Z), строки и решение по недостаче. Своя точка и бухгалтерия; чужое — «Не найдено». */
export default async function DailyReportPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const { id } = await params;
  const [t, locale, settings, card] = await Promise.all([getTranslations('cash.card'), getLocale(), getSettings(), getDailyReport(ctx, { id })]);
  if (!card.ok) return card.error.code === 'FORBIDDEN' ? <NoAccess /> : <Screen titleKey="cash.card.title" backHref="/l"><p className="text-body text-ink-muted">{t('notFound')}</p></Screen>;
  const r = card.data;
  const money = (v: number) => formatMoney(v, { locale: resolveLocale(locale), symbol: settings.currencySymbol });
  const canDecide = can(ctx.actor, 'approval.check');
  const people = canDecide ? await listEmployees(ctx, { locationId: r.locationId, status: ['active'] }) : null;
  const employees = people?.ok ? people.data.map((e) => ({ id: e.id, fullName: e.fullName })) : [];
  const totals: [string, number][] = [['revenue', r.totals.revenue], ['cash', r.totals.cash], ['card', r.totals.card], ['delivery', r.totals.delivery], ['refunds', r.totals.refunds],
    ['commission', r.totals.commission], ['expensesCash', r.totals.expensesCash], ['expensesDebt', r.totals.expensesDebt], ['advances', r.totals.advances]];
  return (
    <Screen titleKey="cash.card.title" backHref="/l/report">
      <div className="space-y-4" data-testid="daily-report">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-body font-semibold">{r.locationName} · {r.businessDate}</p>
          <Tag tone={r.status === 'draft' ? 'warn' : 'ok'}>{t(`status.${r.status}`)}</Tag>
          {r.preliminary && <Tag tone="warn">{t('preliminary')}</Tag>}
        </div>
        <div className="flex flex-col gap-2">
          {totals.map(([k, v]) => <ListCard key={k} title={t(`totals.${k}`)} meta="" value={money(v)} />)}
        </div>
        {r.shifts.map((s) => (
          <section key={s.id} className="space-y-3 rounded-card bg-white p-4" data-testid={`shift-${s.kind}`}>
            <h2 className="text-h2">{t(`shiftKind.${s.kind}`)} <Tag tone={s.status === 'not_worked' ? 'neutral' : s.status === 'submitted' ? 'ok' : 'warn'}>{t(`shiftStatus.${s.status}`)}</Tag></h2>
            {s.notWorkedReason && <p className="text-body">{t(`reason.${s.notWorkedReason}`)}</p>}
            {s.status === 'submitted' && (
              <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-body">
                <dt className="text-ink-muted">{t('openedCount')}</dt><dd className="text-right tabular-nums">{s.openedCount === null ? '—' : money(s.openedCount)}</dd>
                <dt className="text-ink-muted">{t('handedOver')}</dt><dd className="text-right tabular-nums">{s.handedOver === null ? '—' : money(s.handedOver)}</dd>
                <dt className="text-ink-muted">{t('closingCount')}</dt><dd className="text-right tabular-nums">{s.closingCount === null ? '—' : money(s.closingCount)}</dd>
                <dt className="text-ink-muted">{t('expected')}</dt><dd className="text-right tabular-nums">{s.expected === null ? '—' : money(s.expected)}</dd>
                <dt className="font-semibold">{t('diff')}</dt><dd className="text-right font-semibold tabular-nums">{s.diff === null ? '—' : money(s.diff)}</dd>
              </dl>
            )}
            {s.diffComment && <p className="text-body">{t('diffComment', { text: s.diffComment })}</p>}
            {s.zReports.map((z) => <p key={z.id} className="text-small text-ink-muted">{t('z', { number: z.zNumber ?? '—', checks: z.checksCount ?? '—' })}</p>)}
            {s.lines.length > 0 && (
              <div className="flex flex-col gap-2">
                {s.lines.map((l) => <ListCard key={l.id} title={t(`lineKind.${l.kind}`)} meta={l.reason ?? l.payee ?? ''} value={money(l.amount)} />)}
              </div>
            )}
            {s.shortage?.status === 'pending' && canDecide && <ShortageDecision shiftId={s.id} amountLabel={money(s.shortage.amount)} employees={employees} />}
            {s.shortage?.status === 'pending' && !canDecide && <Tag tone="warn">{t('shortageWaiting', { amount: money(s.shortage.amount) })}</Tag>}
            {s.shortage && s.shortage.status !== 'pending' && <Tag tone="neutral">{t(`shortage.${s.shortage.status}`, { amount: money(s.shortage.amount) })}</Tag>}
          </section>
        ))}
      </div>
    </Screen>
  );
}
