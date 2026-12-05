// «Руководителям» (U-20, M-92, С9): отчёты по группам `REPORT_GROUPS`. Определения денежных отчётов несут `group` сами;
// у отчётов первого круга группа назначена здесь — один отчёт в одной группе. Копии экранов (журнал, тревоги, предложения,
// справочники, «Мои …») группы не имеют: их таблицы живут в своих разделах, определения и выгрузка остаются.
import type { Ctx } from '@/domain/platform/types';
import { metaOf } from './engine';
import { REPORTS } from './registry';
import { REPORT_GROUPS, type ReportDefinition, type ReportGroup, type ReportId, type ReportMeta } from './types';

export const FIRST_ROUND_GROUP: Partial<Record<ReportId, ReportGroup>> = {
  balances: 'goods', received: 'goods', receipts: 'goods', transfers: 'goods', issues_output: 'goods', write_offs_returns: 'goods',
  inventories: 'goods',
  purchases: 'purchasing', requests: 'purchasing', price_history: 'purchasing', purchasers: 'purchasing',
  pluses_minuses: 'control', discrepancies: 'control',
};

export const groupOf = (def: ReportDefinition): ReportGroup | null => def.group ?? FIRST_ROUND_GROUP[def.id] ?? null;

export type ReportGroupView = { group: ReportGroup; reports: ReportMeta[] };

/** Группы, непустые для пользователя, в порядке `REPORT_GROUPS`; внутри — порядок реестра (экран сортирует по алфавиту языка). */
export function listReportGroups(ctx: Ctx): ReportGroupView[] {
  const visible = Object.values(REPORTS).filter((def) => def.query && def.access(ctx.actor) && (def.listed?.(ctx.actor) ?? true));
  return REPORT_GROUPS.map((group) => ({ group, reports: visible.filter((def) => groupOf(def) === group).map((def) => metaOf(def, ctx.actor)) }))
    .filter((g) => g.reports.length > 0);
}
