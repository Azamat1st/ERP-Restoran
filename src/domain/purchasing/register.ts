// Регистрация модуля `purchasing` при старте: виды тревог price_growth, purchase_duplicate, receipt_total_mismatch (§11).
import { and, desc, eq, or, sql } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { products, purchaseTasks } from '@/db/schema';
import { alertActionLabelKey, registerAlertType, type AlertFieldDef } from '@/domain/alerts';
import { isoAt, registerTaskSource } from '@/domain/reports/tasks';
import { fail, lockDocument } from '@/domain/ledger';
import { cancelPurchaseInTx } from './purchases';

const field = (key: string, format: AlertFieldDef['format']): AlertFieldDef => ({ key, labelKey: `purchasing.alert.field.${key}`, format });
const action = (id: string, isAsk = false) => ({ id, labelKey: alertActionLabelKey(id), ...(isAsk ? { isAsk } : {}) });

/** Задачи закупщика по происхождению: заявка склада, нехватка, минимум. Свободные и свои взятые (как у прежнего значка). */
const myPurchaseTasks = (ctx: { actor: { userId: string } }, origin: 'request' | 'shortage' | 'min_stock') =>
  and(eq(purchaseTasks.origin, origin), or(eq(purchaseTasks.status, 'open'), and(eq(purchaseTasks.status, 'in_progress'), eq(purchaseTasks.takenBy, ctx.actor.userId))));

function registerPurchaseTasks(): void {
  for (const origin of ['request', 'shortage', 'min_stock'] as const) {
    registerTaskSource({
      id: origin, workspaces: ['purchasing'], group: 'do',
      list: async (ctx) => {
        const rows = await getDb().select({ id: purchaseTasks.id, name: products.name, createdAt: purchaseTasks.createdAt, urgent: purchaseTasks.urgent })
          .from(purchaseTasks).innerJoin(products, eq(products.id, purchaseTasks.productId))
          .where(myPurchaseTasks(ctx, origin)).orderBy(desc(purchaseTasks.createdAt));
        return rows.map((r) => ({ id: `task:${r.id}`, titleKey: 'nav.task.purchase', titleValues: { product: r.name }, href: '/p/tasks', at: isoAt(r.createdAt), overdue: r.urgent }));
      },
      count: async (ctx) => {
        const [row] = await getDb().select({ n: sql<number>`count(*)::int` }).from(purchaseTasks).where(myPurchaseTasks(ctx, origin));
        return row?.n ?? 0;
      },
    });
  }
}

export function register(): void {
  registerPurchaseTasks();
  registerAlertType({ type: 'price_growth', actions: [action('accepted'), action('ask_purchaser', true)],
    // lines — массив строк с ценами: объявлен как деньги, чтобы роли без денег его не получали; карточка рисует только простые поля.
    fields: [field('product', 'text'), field('newPrice', 'money'), field('lastPrice', 'money'), field('avgPrice', 'money'), field('lastDate', 'text'),
      field('pct', 'percent'), field('diff', 'money'), field('lineCount', 'number'), field('lines', 'money'),
      // «выше заказа» (G09.1) пишет receiving при накладной; подпись — в его словаре.
      { key: 'aboveOrder', labelKey: 'receiving.alert.field.aboveOrder', format: 'text' }] });
  registerAlertType({ type: 'receipt_total_mismatch', actions: [action('accepted'), action('ask_purchaser', true)],
    fields: [field('linesSum', 'money'), field('receiptTotal', 'money'), field('diff', 'money'), field('reason', 'text')] });
  registerAlertType({ type: 'purchase_duplicate', actions: [action('duplicate'), action('not_duplicate')],
    fields: [field('otherNumber', 'number'), field('otherDate', 'text'), field('invoiceNumber', 'text')],
    // «Дубль» отменяет закупку в пути; у принятой — подсказка «исправьте закупку» (тревога остаётся открытой).
    onAction: async (tx, ctx, alert, actionId) => {
      if (actionId !== 'duplicate' || !alert.document) return;
      const doc = await lockDocument(tx, alert.document.id);
      if (doc.status === 'cancelled') return;
      if (doc.status !== 'ordered' && doc.status !== 'in_transit') fail('CONFLICT', 'purchasing.duplicate.alreadyReceived');
      await cancelPurchaseInTx(tx, ctx, { id: doc.id, number: doc.number }, `Дубль закупки № ${String(alert.data.otherNumber ?? '').trim()}`);
    } });
}
