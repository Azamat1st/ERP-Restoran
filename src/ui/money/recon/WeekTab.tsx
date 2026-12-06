import { getTranslations } from 'next-intl/server';
import { formatDate } from '@/i18n/format';
import { addDays } from '@/domain/cash/dates';
import { getWeekStatus } from '@/domain/bank';
import { can } from '@/domain/identity/permissions';
import type { Ctx } from '@/domain/platform/types';
import { closeWeekAction } from '@/app/a/money/acquiring/recon-actions';
import { Tag } from '@/ui/kit/Tag';
import { CloseWeekButton } from './CloseWeekButton';
import { weekOf } from './ReconTab';

const WEEK_DAYS = 7;

/** Вкладка «Неделя банка»: кто из бухгалтеров закрыл свои ИП; бух. по ИП закрывает свои, гл. бухгалтер — последним. */
export async function WeekTab({ ctx, base, week: weekParam }: { ctx: Ctx; base: string; week?: string }) {
  const t = await getTranslations('bank');
  const week = await weekOf(ctx, weekParam);
  const status = await getWeekStatus(ctx, { weekStart: week });
  if (!status.ok) return null;
  const s = status.data;
  const isIp = ctx.actor.role === 'ip_accountant';
  const mineOpen = s.entities.filter((e) => !e.closed);
  const canFinal = !isIp && can(ctx.actor, 'bank.week.close') && s.ended && !s.finalClosed;
  const period = `${formatDate(s.weekStart)} — ${formatDate(s.weekEnd)}`;
  const href = (w: string) => `${base}?tab=week&week=${w}`;
  return (
    <div className="space-y-4" data-testid="week-tab">
      <nav className="flex items-center justify-between gap-2 text-body">
        <a className="min-h-tap py-3" href={href(addDays(week, -WEEK_DAYS))}>{t('recon.prev')}</a>
        <strong data-testid="week-range">{s.weekStart} — {s.weekEnd}</strong>
        <a className="min-h-tap py-3" href={href(addDays(week, WEEK_DAYS))}>{t('recon.next')}</a>
      </nav>
      {s.finalClosed && <p className="rounded-card bg-white p-4 text-body font-semibold" data-testid="week-final-closed">{t('week.finalClosed')}</p>}
      {!s.ended && <p className="text-small text-ink-muted">{t('week.notEnded')}</p>}
      <ul className="space-y-2">
        {s.entities.map((e) => (
          <li key={e.legalEntityId} className="flex items-center justify-between gap-2 rounded-card bg-white p-4" data-testid={`week-entity-${e.legalEntityId}`}>
            <span className="text-body"><span className="font-semibold">{e.name}</span><span className="block text-small text-ink-muted">{e.accountant ?? t('week.noAccountant')}</span></span>
            <Tag tone={e.closed ? 'ok' : 'neutral'}>{e.closed ? t('week.closed') : t('week.open')}</Tag>
          </li>
        ))}
      </ul>
      {!s.finalClosed && s.ended && isIp && mineOpen.length > 0 && <CloseWeekButton labelKey="bank.week.closeMine" period={period} action={closeWeekAction.bind(null, week, undefined)} />}
      {canFinal && !s.allEntitiesClosed && <p className="text-small text-ink-muted" data-testid="week-waiting">{t('week.waiting')}</p>}
      {canFinal && s.allEntitiesClosed && <CloseWeekButton labelKey="bank.week.closeFinal" period={period} action={closeWeekAction.bind(null, week, undefined)} />}
    </div>
  );
}
