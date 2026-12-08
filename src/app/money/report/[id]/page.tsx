import { getLocale, getTranslations } from 'next-intl/server';
import { getClosedEditRequest, getDailyReport, getShiftForm, linesAsInput, listReportEvents, type ReportEvent } from '@/domain/cash';
import { getSettings } from '@/domain/catalog';
import { can } from '@/domain/identity';
import { listEmployees } from '@/domain/payroll';
import { formatDate, formatDateTime, formatMoney } from '@/i18n/format';
import { resolveLocale } from '@/i18n/locale';
import { currentCtx } from '@/ui/identity/server';
import { ListCard } from '@/ui/kit/ListCard';
import { NoAccess } from '@/ui/kit/NoAccess';
import { Screen } from '@/ui/kit/Screen';
import { Tag } from '@/ui/kit/Tag';
import { DayTotalBlock } from '@/ui/money/DayTotalBlock';
import { DayTotalRevise } from '@/app/l/report/DayTotalRevise';
import { ReportControl } from './ReportControl';
import { ReviseForm } from './ReviseForm';
import { ShortageDecision } from './ShortageDecision';

/** Карточка отчёта дня: итоги, смены (пересчёты, разница, Z), строки и решение по недостаче. Своя точка и бухгалтерия; чужое — «Не найдено». */
export default async function DailyReportPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const { id } = await params;
  const [t, tc, td, locale, settings, card, events, closedEditRes] = await Promise.all([getTranslations('cash.card'), getTranslations('cashctl.card'), getTranslations('cash.dayTotal'), getLocale(), getSettings(),
    getDailyReport(ctx, { id }), listReportEvents(ctx, { reportId: id }), getClosedEditRequest(ctx, { reportId: id })]);
  if (!card.ok) return card.error.code === 'FORBIDDEN' ? <NoAccess /> : <Screen titleKey="cash.card.title" backHref="/l"><p className="text-body text-ink-muted">{t('notFound')}</p></Screen>;
  const r = card.data;
  const money = (v: number) => formatMoney(v, { locale: resolveLocale(locale), symbol: settings.currencySymbol });
  const canDecide = can(ctx.actor, 'approval.check');
  const canCheck = can(ctx.actor, 'cash.report.check');
  const closedEdit = closedEditRes.ok ? closedEditRes.data : null;
  const canRevise = can(ctx.actor, 'cash.shift.work', { locationId: r.locationId }) && (r.status !== 'closed' ? r.status !== 'draft' : closedEdit?.state === 'approved');
  const at = (d: Date) => formatDateTime(d, { locale: resolveLocale(locale), timeZone: settings.timezone });
  const backHref = canCheck ? '/a/money/daily' : ctx.actor.role === 'cash_manager' ? '/cash/daily' : '/l/report';
  const people = canDecide ? await listEmployees(ctx, { locationId: r.locationId, status: ['active'] }) : null;
  // итог дня правится двумя суммами (терминалы точки — из формы дня), полная смена — общей формой правки
  const totalForm = canRevise && r.shifts.some((s) => s.entryMode === 'day_total' && s.status === 'submitted') ? await getShiftForm(ctx, { locationId: r.locationId, businessDate: r.businessDate }) : null;
  const terminals = totalForm?.ok ? totalForm.data.refs.terminals : [];
  const closedEditId = r.status === 'closed' ? closedEdit?.requestId ?? null : null;
  /** Прежние суммы ревизии: у итога дня — наличные и карта, у полной смены — ожидаемая и разница. */
  const beforeText = (b: NonNullable<ReportEvent['before']>) => (b.dayTotal ? td('before', { cash: money(b.dayTotal.cash), card: money(b.dayTotal.card) })
    : tc('before', { expected: b.expected === null ? '—' : money(b.expected), diff: b.diff === null ? '—' : money(b.diff) }));
  const employees = people?.ok ? people.data.map((e) => ({ id: e.id, fullName: e.fullName })) : [];
  const totals: [string, number][] = [['revenue', r.totals.revenue], ['cash', r.totals.cash], ['card', r.totals.card], ['delivery', r.totals.delivery], ['refunds', r.totals.refunds],
    ['commission', r.totals.commission], ['expensesCash', r.totals.expensesCash], ['expensesDebt', r.totals.expensesDebt], ['advances', r.totals.advances]];
  return (
    <Screen titleKey="cash.card.title" backHref={backHref}>
      <div className="space-y-4" data-testid="daily-report">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-body font-semibold">{r.locationName} · {formatDate(r.businessDate)}</p>
          <Tag tone={r.status === 'draft' ? 'warn' : 'ok'}>{t(`status.${r.status}`)}</Tag>
          {r.preliminary && <Tag tone="warn">{t('preliminary')}</Tag>}
        </div>
        <ReportControl reportId={r.id} status={r.status} canCheck={canCheck} canAskEdit={canCheck || can(ctx.actor, 'cash.shift.work', { locationId: r.locationId })}
          canDecide={can(ctx.actor, 'cash.report.closed_edit')} closedEdit={closedEdit} />
        <a href={`/money/report/${r.id}/print`} className="inline-block text-body font-semibold text-green-text underline" data-testid="print-report">{tc('print')}</a>
        <div className="flex flex-col gap-2">
          {totals.map(([k, v]) => <ListCard key={k} title={t(`totals.${k}`)} meta="" value={money(v)} />)}
        </div>
        {r.shifts.map((s) => (
          <section key={s.id} className="space-y-3 rounded-card bg-white p-4" data-testid={`shift-${s.kind}`}>
            <h2 className="text-h2">{t(`shiftKind.${s.kind}`)} <Tag tone={s.status === 'not_worked' ? 'neutral' : s.status === 'submitted' ? 'ok' : 'warn'}>{t(`shiftStatus.${s.status}`)}</Tag></h2>
            {s.notWorkedReason && <p className="text-body">{t(`reason.${s.notWorkedReason}`)}</p>}
            {s.dayTotal && <DayTotalBlock cash={money(s.dayTotal.cash)} card={money(s.dayTotal.card)} />}
            {s.status === 'submitted' && s.entryMode !== 'day_total' && (
              <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-body">
                <dt className="text-ink-muted">{t('openedCount')}</dt><dd className="text-right tabular-nums">{s.openedCount === null ? '—' : money(s.openedCount)}</dd>
                <dt className="text-ink-muted">{t('handedOver')}</dt><dd className="text-right tabular-nums">{s.handedOver === null ? '—' : money(s.handedOver)}</dd>
                <dt className="text-ink-muted">{t('closingCount')}</dt><dd className="text-right tabular-nums">{s.closingCount === null ? '—' : money(s.closingCount)}</dd>
                <dt className="text-ink-muted">{t('expected')}</dt><dd className="text-right tabular-nums">{s.expected === null ? '—' : money(s.expected)}</dd>
                <dt className="font-semibold">{t('diff')}</dt><dd className="text-right font-semibold tabular-nums">{s.diff === null ? '—' : money(s.diff)}</dd>
              </dl>
            )}
            {s.diffComment && <p className="text-body">{t('diffComment', { text: s.diffComment })}</p>}
            {s.zReports.map((z) => (
              <div key={z.id} className="flex items-center gap-3" data-testid="z-report">
                <p className="text-small text-ink-muted">{t('z', { number: z.zNumber ?? '—', checks: z.checksCount ?? '—' })}</p>
                {z.photoFileId && r.fileKinds[z.photoFileId] === 'pdf' && (
                  <a href={`/api/files/${z.photoFileId}`} download data-testid="z-pdf"><Tag tone="neutral">{t('pdf')}</Tag></a>
                )}
                {z.photoFileId && r.fileKinds[z.photoFileId] !== 'pdf' && (
                  <a href={`/api/files/${z.photoFileId}`} target="_blank" rel="noreferrer" data-testid="z-photo">
                    {/* eslint-disable-next-line @next/next/no-img-element -- фото Z из защищённого /api/files, оптимизатор не нужен */}
                    <img src={`/api/files/${z.photoFileId}`} alt={tc('zPhoto')} className="h-16 w-16 rounded-control object-cover" />
                  </a>
                )}
              </div>
            ))}
            {s.lines.length > 0 && (
              <div className="flex flex-col gap-2">
                {s.lines.map((l) => (
                  <div key={l.id} className="space-y-1">
                    <ListCard title={t(`lineKind.${l.kind}`)} meta={l.reason ?? l.payee ?? ''} value={money(l.amount)} />
                    {/* чек расхода — фото или PDF (R48) через /api/files с прежними правами: фото открывается во вкладке, PDF скачивается (сервер отдаёт его attachment) */}
                    {l.kind === 'expense' && l.photoFileId && (
                      <a href={`/api/files/${l.photoFileId}`} {...(r.fileKinds[l.photoFileId] === 'pdf' ? { download: true } : { target: '_blank', rel: 'noreferrer' })}
                        data-testid="receipt-file" data-kind={r.fileKinds[l.photoFileId] ?? 'image'}
                        className="inline-block text-body font-semibold text-green-text underline">{t('receiptFile')}{r.fileKinds[l.photoFileId] === 'pdf' ? ` · ${t('pdf')}` : ''}</a>
                    )}
                  </div>
                ))}
              </div>
            )}
            {canRevise && s.status === 'submitted' && s.entryMode === 'day_total' && (
              <DayTotalRevise shiftId={s.id} total={s.dayTotal} terminals={terminals} currencySymbol={settings.currencySymbol} closedEditId={closedEditId} />
            )}
            {canRevise && s.status === 'submitted' && s.entryMode !== 'day_total' && <ReviseForm shiftId={s.id} shiftLabel={t(`shiftKind.${s.kind}`)} lines={linesAsInput(s.lines, s.zReports)}
              currencySymbol={settings.currencySymbol} closedEditId={closedEditId} />}
            {s.shortage?.status === 'pending' && canDecide && <ShortageDecision shiftId={s.id} amountLabel={money(s.shortage.amount)} employees={employees}
              closedEditId={closedEdit?.state === 'approved' ? closedEditId : null} />}
            {s.shortage?.status === 'pending' && !canDecide && <Tag tone="warn">{t('shortageWaiting', { amount: money(s.shortage.amount) })}</Tag>}
            {s.shortage && s.shortage.status !== 'pending' && <Tag tone="neutral">{t(`shortage.${s.shortage.status}`, { amount: money(s.shortage.amount) })}</Tag>}
          </section>
        ))}
        {events.ok && events.data.length > 0 && (
          <section className="space-y-2" data-testid="report-history">
            <h2 className="text-h2">{tc('history')}</h2>
            {events.data.map((e) => (
              <ListCard key={e.id} title={tc(`event.${e.kind}`, { revision: e.revision ?? 0 })} meta={`${e.by} · ${at(e.at)}${e.reason ? ` · ${e.reason}` : ''}`}
                value={e.before ? beforeText(e.before) : ''} />
            ))}
          </section>
        )}
      </div>
    </Screen>
  );
}
