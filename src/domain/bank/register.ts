import { alertActionLabelKey, registerAlertType, type AlertFieldDef } from '@/domain/alerts';
import { registerJob } from '@/domain/platform';
import { registerTaskSource } from '@/domain/reports/tasks';
import { statementDueRows, statementMissingCheck } from './due';
import { RECORDED_REVERSED_SOURCE } from './recorded';
import { recordedReversedRows } from './recordedTasks';
import { weekCloseRows } from './recon/tasks';

const HOUR_MS = 3_600_000;

const field = (key: string, format: AlertFieldDef['format'], moneyKind?: AlertFieldDef['moneyKind']): AlertFieldDef =>
  ({ key, labelKey: `bank.alert.field.${key}`, format, ...(moneyKind ? { moneyKind } : {}) });
const money = (key: string) => field(key, 'money', 'finance');

/** Тревоги банка: платёж без заявки (M-58) и расхождение баланса выписки (M-59). */
export function register(): void {
  registerAlertType({ type: 'payment_without_request',
    actions: [{ id: 'return_to_accountant', labelKey: alertActionLabelKey('return_to_accountant'), isAsk: true }, { id: 'explanation_accepted', labelKey: alertActionLabelKey('explanation_accepted') }],
    fields: [field('date', 'text'), money('amount'), field('payee', 'text'), field('inn', 'text'), field('purpose', 'text'), field('entity', 'text'), field('reason', 'text')] });
  registerAlertType({ type: 'account_balance_mismatch',
    actions: [{ id: 'fixed', labelKey: alertActionLabelKey('fixed') }, { id: 'explanation_accepted', labelKey: alertActionLabelKey('explanation_accepted') }],
    fields: [field('account', 'text'), field('period', 'text'), money('diff'), money('opening'), money('closing'), money('erpBalance'), money('erpDiff')] });
  registerAlertType({ type: 'statement_missing', actions: [], fields: [field('entity', 'text'), field('account', 'text'), field('period', 'text')] });
  registerTaskSource({ id: 'bank.statement_due', workspaces: ['ip_bank'], group: 'do', list: statementDueRows, count: async (ctx) => (await statementDueRows(ctx)).length });
  registerAlertType({ type: 'card_recon_mismatch',
    actions: [{ id: 'ask_accountant', labelKey: alertActionLabelKey('ask_accountant'), isAsk: true }, { id: 'accepted', labelKey: alertActionLabelKey('accepted') }],
    fields: [field('subject', 'text'), field('week', 'text'), money('expected'), money('received'), money('diff')] });
  registerTaskSource({ id: 'bank.week_close', workspaces: ['ip_bank', 'accounting'], group: 'do', list: weekCloseRows, count: async (ctx) => (await weekCloseRows(ctx)).length });
  // «Уже учтён в ERP», а запись в ERP потом отменили: строку вернуть к разбору (риск 1 ревью таска 18)
  registerTaskSource({ id: RECORDED_REVERSED_SOURCE, workspaces: ['ip_bank', 'accounting', 'network'], group: 'do', list: recordedReversedRows,
    count: async (ctx) => (await recordedReversedRows(ctx)).length });
  registerJob('bank.statementMissingCheck', HOUR_MS, statementMissingCheck);
}
