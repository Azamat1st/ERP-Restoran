// Источник «Задач» `bank.week_close`: бух. по ИП — закрыть неделю по своим ИП; гл. бухгалтер — когда закрыли все бухгалтеры.
import { getSettings } from '@/domain/catalog';
import { addDays, reportDeadline } from '@/domain/cash/dates';
import { localDateIn, withTx } from '@/domain/platform';
import type { Ctx } from '@/domain/platform/types';
import { isoAt, type TaskRow } from '@/domain/reports/tasks';
import { lastWeekOf } from '../due';
import { readWeekStatus } from './close';

const WEEKS_BACK = 1; // только прошедшая неделя: «Закрыть неделю 25 ноя – 1 дек»
const WEEK_DAYS = 7;
const dayMonth = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;

export async function weekCloseRows(ctx: Ctx): Promise<TaskRow[]> {
  const role = ctx.actor.role;
  if (role !== 'ip_accountant' && role !== 'chief_accountant') return [];
  const settings = await getSettings();
  const last = lastWeekOf(localDateIn(ctx.now, settings.timezone));
  const rows: TaskRow[] = [];
  await withTx(async (tx) => {
    for (let i = 0; i < WEEKS_BACK; i += 1) {
      const weekStart = addDays(last.weekStart, -WEEK_DAYS * i);
      const s = await readWeekStatus(tx, ctx.actor, weekStart, ctx.now);
      const pending = role === 'ip_accountant' ? s.entities.some((e) => !e.closed) : !s.finalClosed && s.allEntitiesClosed;
      if (!pending || s.finalClosed) continue;
      const deadline = reportDeadline(addDays(s.weekEnd, 1), settings.timezone, 0);
      rows.push({ id: `bank.week_close:${weekStart}`, titleKey: 'bank.task.weekClose', titleValues: { period: `${dayMonth(s.weekStart)} – ${dayMonth(s.weekEnd)}` },
        href: role === 'ip_accountant' ? '/ip/acquiring?tab=week' : '/a/money/acquiring?tab=week', at: isoAt(deadline), dueAt: isoAt(deadline), overdue: ctx.now.getTime() > deadline.getTime() });
    }
  });
  return rows;
}
