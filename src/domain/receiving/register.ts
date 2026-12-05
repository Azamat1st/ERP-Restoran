// Регистрация модуля `receiving` при старте: receipt_discrepancy (с обработчиком), not_received, unplanned_delivery и проверка сроков.
import { alertActionLabelKey, registerAlertType, type AlertFieldDef, type AlertView } from '@/domain/alerts';
import { desc, sql } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { documents } from '@/db/schema';
import { registerJob, withTx } from '@/domain/platform';
import { awaitingReceiptWhere } from '@/domain/reports/awaiting';
import { isoAt, registerTaskSource } from '@/domain/reports/tasks';
import { runOverdueCheck } from './overdue';
import { onDiscrepancyAction } from './resolve';

const OVERDUE_CHECK_MS = 5 * 60_000;
const field = (key: string, format: AlertFieldDef['format'], unitKey?: string): AlertFieldDef =>
  ({ key, labelKey: `receiving.alert.field.${key}`, format, ...(unitKey ? { unitKey } : {}) });
const isPurchase = (a: AlertView) => a.document?.type === 'purchase';
const action = (id: string, extra: { isAsk?: boolean; needsComment?: boolean; needsEmployee?: boolean; availableWhen?: (a: AlertView) => boolean } = {}) =>
  ({ id, labelKey: alertActionLabelKey(id), ...extra });

/** «Ждут приёмки» в точке пространства: строки «Задач» и их счёт — одно условие `awaitingReceiptWhere`. */
function registerAwaitingTask(): void {
  registerTaskSource({
    id: 'receiving.await', workspaces: ['location'], group: 'do',
    list: async (ctx) => {
      if (!ctx.actingLocationId) return [];
      const rows = await getDb().select({ id: documents.id, number: documents.number, createdAt: documents.createdAt }).from(documents)
        .where(awaitingReceiptWhere(ctx.actingLocationId)).orderBy(desc(documents.createdAt));
      return rows.map((d) => ({ id: `await:${d.id}`, titleKey: 'nav.task.await', titleValues: { number: d.number }, href: `/doc/${d.id}`, at: isoAt(d.createdAt) }));
    },
    count: async (ctx) => {
      if (!ctx.actingLocationId) return 0;
      const [row] = await getDb().select({ n: sql<number>`count(*)::int` }).from(documents).where(awaitingReceiptWhere(ctx.actingLocationId));
      return row?.n ?? 0;
    },
  });
}

export function register(): void {
  registerAwaitingTask();
  registerAlertType({ type: 'receipt_discrepancy', onAction: onDiscrepancyAction,
    actions: [action('supplier_claim', { availableWhen: isPurchase }), action('purchaser_fault', { needsEmployee: true, availableWhen: isPurchase }),
      action('sender_fault', { needsEmployee: true, availableWhen: (a) => a.document?.type === 'transfer' }), action('write_off'),
      action('accept_surplus', { availableWhen: (a) => Number(a.data.surplusLines ?? 0) > 0 }), action('ask', { isAsk: true })],
    fields: [field('from', 'text'), field('outLines', 'number'), field('diff', 'qty', 'unit'), field('diffPieces', 'number'), field('shortageValue', 'money'),
      field('surplusValue', 'money'), field('surplusLines', 'number'), field('attempt', 'number'), field('notBlind', 'text'), field('unit', 'text')] });
  registerAlertType({ type: 'not_received', actions: [action('accepted', { needsComment: true })],
    fields: [field('dueAt', 'datetime'), field('stage', 'text')] });
  registerAlertType({ type: 'unplanned_delivery', actions: [action('accepted'), action('ask', { isAsk: true })],
    fields: [field('supplier', 'text'), field('lineCount', 'number')] });
  registerJob('receiving.overdueCheck', OVERDUE_CHECK_MS, (sys) => withTx((tx) => runOverdueCheck(tx, sys)));
}
