// Регистрация долгов поставщикам: тревоги `prepayment_open` и `supplier_debt_overdue`, суточная проверка.
import { sql } from 'drizzle-orm';
import { alertActionLabelKey, autoClose, raise, registerAlertType, type AlertFieldDef } from '@/domain/alerts';
import { getSettings } from '@/domain/catalog';
import { businessDateOf } from '@/domain/money';
import { registerJob, withTx } from '@/domain/platform';
import { freeCredits, invoiceStates } from './ledger';

const DAY_MS = 86_400_000;
const field = (key: string, format: AlertFieldDef['format'], moneyKind?: AlertFieldDef['moneyKind']): AlertFieldDef => ({ key, labelKey: `debts.alert.field.${key}`, format, ...(moneyKind ? { moneyKind } : {}) });

/** Просрочка оплаты и предоплата без поставки за `prepaymentCloseDays`; закрытое оплатой или поставкой закрывается само. */
export async function checkSupplierDebts(now: Date): Promise<{ overdue: number; prepayments: number }> {
  const settings = await getSettings();
  return withTx(async (tx) => {
    const today = await businessDateOf(tx, now);
    const supplierRows = (await tx.execute(sql`select id, name from suppliers`)) as unknown as { rows: { id: string; name: string }[] };
    const names = new Map(supplierRows.rows.map((r) => [r.id, r.name]));
    let overdue = 0;
    for (const inv of await invoiceStates(tx, sql`true`)) {
      const dedupeKey = `supplier_debt_overdue:${inv.id}`;
      if (inv.remaining > 0 && inv.dueDate !== null && inv.dueDate < today) {
        overdue += 1;
        await raise(tx, { type: 'supplier_debt_overdue', dedupeKey, at: now, locationId: inv.locationId, documentId: inv.documentId, responsibleUserId: inv.createdBy,
          data: { supplier: names.get(inv.supplierId) ?? '', invoiceNumber: inv.invoiceNumber ?? '', dueDate: inv.dueDate, remaining: inv.remaining } });
      } else await autoClose(tx, { dedupeKey, reasonKey: 'debts.alert.paid', at: now });
    }
    let prepayments = 0;
    const limit = now.getTime() - settings.thresholds.prepaymentCloseDays * DAY_MS;
    const all = (await tx.execute(sql`select distinct supplier_id from supplier_debt_entries where kind = 'prepayment'`)) as unknown as { rows: { supplier_id: string }[] };
    for (const { supplier_id: supplierId } of all.rows) {
      const open = (await freeCredits(tx, supplierId)).filter((c) => c.kind === 'prepayment');
      const created = (await tx.execute(sql`select id, created_at from supplier_debt_entries where kind = 'prepayment' and supplier_id = ${supplierId}::uuid`)) as unknown as { rows: { id: string; created_at: string }[] };
      for (const row of created.rows) {
        const free = open.find((c) => c.id === row.id);
        if (free && new Date(row.created_at).getTime() <= limit) {
          prepayments += 1;
          await raise(tx, { type: 'prepayment_open', dedupeKey: `prepayment_open:${row.id}`, at: now, data: { supplier: names.get(supplierId) ?? '', amount: free.free, since: row.created_at.slice(0, 10) } });
        } else if (!free) await autoClose(tx, { dedupeKey: `prepayment_open:${row.id}`, reasonKey: 'debts.alert.prepaymentClosed', at: now });
      }
    }
    return { overdue, prepayments };
  });
}

export function registerDebts(): void {
  registerAlertType({ type: 'prepayment_open', actions: [{ id: 'accepted', labelKey: alertActionLabelKey('accepted') }],
    fields: [field('supplier', 'text'), field('amount', 'money', 'finance'), field('since', 'text')] });
  registerAlertType({ type: 'supplier_debt_overdue', actions: [],     fields: [field('supplier', 'text'), field('invoiceNumber', 'text'), field('dueDate', 'text'), field('remaining', 'money', 'finance')] });
  registerJob('payables.debtDueCheck', DAY_MS, (sys) => checkSupplierDebts(sys.now));
}
