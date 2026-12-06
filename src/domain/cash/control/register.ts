// Регистрация контроля кассы: тревоги `report_overdue` и `z_report_gap`, фоновая проверка срока, источники «Задач».
import { alertActionLabelKey, registerAlertType, type AlertFieldDef } from '@/domain/alerts';
import { registerJob } from '@/domain/platform';
import { registerTaskSource } from '@/domain/reports/tasks';
import { reportCheckRows, reportFixRows, reportOverdueCheck } from './overdue';

const FIVE_MINUTES_MS = 300_000;
const field = (key: string, format: AlertFieldDef['format'], valueKeyPrefix?: string): AlertFieldDef => ({ key, labelKey: `cashctl.alert.field.${key}`, format, ...(valueKeyPrefix ? { valueKeyPrefix } : {}) });

export function registerControl(): void {
  registerAlertType({ type: 'report_overdue', actions: [], fields: [field('location', 'text'), field('date', 'text')] });
  registerAlertType({ type: 'z_report_gap', actions: [{ id: 'assign_check', labelKey: alertActionLabelKey('assign_check') }, { id: 'explanation_accepted', labelKey: alertActionLabelKey('explanation_accepted') }],
    fields: [field('location', 'text'), field('date', 'text'), field('register', 'text'), field('zNumber', 'text'), field('previousZ', 'text'), field('gap', 'text', 'cashctl.zGap')] });
  registerJob('cash.reportOverdueCheck', FIVE_MINUTES_MS, reportOverdueCheck);
  registerTaskSource({ id: 'cash.report_check', workspaces: ['accounting'], group: 'decide', list: reportCheckRows, count: async (ctx) => (await reportCheckRows(ctx)).length });
  registerTaskSource({ id: 'cash.report_fix', workspaces: ['location'], group: 'do', list: reportFixRows, count: async (ctx) => (await reportFixRows(ctx)).length });
}
