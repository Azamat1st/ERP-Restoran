import { getLocale, getTranslations } from 'next-intl/server';
import { addDays } from '@/domain/cash/dates';
import { getSettings } from '@/domain/catalog';
import { isWeekStart, lastWeekOf, listReconCandidates, listReconRows, weekEndOf } from '@/domain/bank';
import { can } from '@/domain/identity/permissions';
import { localDateIn } from '@/domain/platform';
import type { Ctx, Locale } from '@/domain/platform/types';
import { reconcileAction } from '@/app/a/money/acquiring/recon-actions';
import { formatMoney } from '@/i18n/format';
import { Tag } from '@/ui/kit/Tag';
import { ReconForm } from './ReconForm';

const WEEK_DAYS = 7;
export const weekOf = async (ctx: Ctx, param?: string) => (param && isWeekStart(param) ? param : lastWeekOf(localDateIn(ctx.now, (await getSettings()).timezone)).weekStart);

/** Вкладка «Сверки»: объекты за неделю (терминалы, агрегаторы, инкассация), ожидаемое и зачисленное; сверяет гл. бухгалтер, бух. по ИП смотрит. */
export async function ReconTab({ ctx, base, week: weekParam, open }: { ctx: Ctx; base: string; week?: string; open?: string }) {
  const [t, locale, settings] = await Promise.all([getTranslations('bank'), getLocale(), getSettings()]);
  const week = await weekOf(ctx, weekParam);
  const rows = await listReconRows(ctx, { weekStart: week });
  const canRun = can(ctx.actor, 'bank.recon.run');
  const money = (v: number) => formatMoney(v, { locale: locale as Locale, symbol: settings.currencySymbol });
  const href = (w: string, extra = '') => `${base}?tab=recon&week=${w}${extra}`;
  const opened = canRun && rows.ok ? rows.data.find((r) => r.key === open) : undefined;
  const candidates = opened ? await listReconCandidates(ctx, { weekStart: week, subject: opened.subject }) : null;
  return (
    <div className="space-y-4" data-testid="recon-tab">
      <nav className="flex items-center justify-between gap-2 text-body">
        <a className="min-h-tap py-3" href={href(addDays(week, -WEEK_DAYS))}>{t('recon.prev')}</a>
        <strong data-testid="recon-week">{week} — {weekEndOf(week)}</strong>
        <a className="min-h-tap py-3" href={href(addDays(week, WEEK_DAYS))}>{t('recon.next')}</a>
      </nav>
      <p className="text-small text-ink-muted">{canRun ? t('recon.help') : t('recon.viewOnly')}</p>
      {rows.ok && rows.data.length === 0 && <p className="rounded-card bg-white p-4 text-body" data-testid="recon-empty">{t('recon.empty')}</p>}
      <ul className="space-y-3">
        {(rows.ok ? rows.data : []).map((r) => (
          <li key={r.key} className="space-y-1 rounded-card bg-white p-4" data-testid={`recon-row-${r.key}`}>
            <div className="flex items-center justify-between gap-2"><span className="text-body font-semibold">{r.label}</span><Tag tone="neutral">{t(`reconKind.${r.kind}`)}</Tag></div>
            <p className="text-small text-ink-muted">{r.entity}</p>
            <p className="text-body">{t('recon.gross')}: {money(r.expectedGross)} · {t('recon.commission')}: {money(r.commission)}</p>
            <p className="text-body font-semibold">{t('recon.expected')}: {money(r.expectedGross - r.commission)}</p>
            {r.received === null ? <p className="text-small text-ink-muted">{t('recon.notDone')}</p> : (
              <p className="text-body">{t('recon.received')}: {money(r.received)} · {t('recon.diff')}: {money(r.diff ?? 0)}{' '}
                <Tag tone={r.withinTolerance ? 'ok' : 'bad'}>{r.withinTolerance ? t('recon.within') : t('recon.mismatch')}</Tag>
                {r.revision ? <span className="text-small text-ink-muted"> · {t('recon.revision', { n: r.revision })}</span> : null}</p>
            )}
            {canRun && <a className="inline-flex min-h-tap items-center text-body font-semibold text-green-text" href={href(week, `&open=${encodeURIComponent(r.key)}`)}>{t('recon.open')}</a>}
          </li>
        ))}
      </ul>
      {opened && candidates?.ok && (
        <ReconForm action={reconcileAction.bind(null, week, opened.subject)}
          candidates={candidates.data.map((c) => ({ id: c.id, date: c.date, amountLabel: money(c.amount), counterparty: c.counterparty, purpose: c.purpose, suggested: c.suggested }))} />
      )}
    </div>
  );
}
