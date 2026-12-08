// Чтение долгов поставщикам: по накладным (оплачено / осталось / срок), области ролей и слепота точки (С24).
import { eq, sql } from 'drizzle-orm';
import { documents, suppliers } from '@/db/schema';
import { can } from '@/domain/identity/permissions';
import { isBlindFor } from '@/domain/ledger/access';
import { catchFailure } from '@/domain/ledger/failure';
import { businessDateOf } from '@/domain/money';
import { err, ok, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, Result } from '@/domain/platform/types';
import { recountWindowFor } from '@/domain/receiving/window';
import { freeCredits, invoiceStates, type InvoiceState } from './ledger';
import type { DebtInvoiceRow, SupplierDebtSummary, SupplierDebtsView } from './types';

const WEEK_DAYS = 6;

/** Строка, которую закупщик и точка не должны видеть: чужая закупка / чужая точка / поставка до приёмки и в окне пересчёта. */
async function visibleTo(tx: Tx, ctx: Ctx, inv: InvoiceState, cache: Map<Id, boolean>): Promise<boolean> {
  const role = ctx.actor.role;
  if (role === 'admin' || role === 'chief_accountant') return true;
  if (role === 'purchaser') return inv.createdBy === ctx.actor.userId;
  if (role !== 'point_manager' || !ctx.actor.locationId || inv.locationId !== ctx.actor.locationId) return false;
  if (!inv.documentId) return true;
  const hit = cache.get(inv.documentId);
  if (hit !== undefined) return hit;
  const [doc] = await tx.select().from(documents).where(eq(documents.id, inv.documentId));
  const blind = doc ? isBlindFor(ctx.actor, doc, await recountWindowFor(tx, doc, ctx.now)) : false;
  cache.set(inv.documentId, !blind);
  return !blind;
}

/** Поставщики, у которых в книге долгов есть хоть одна запись (накладная, оплата, предоплата, претензия, возврат). */
async function suppliersInBook(tx: Tx, supplierId?: Id): Promise<Id[]> {
  const res = (await tx.execute(sql`select distinct e.supplier_id from supplier_debt_entries e where ${supplierId ? sql`e.supplier_id = ${supplierId}::uuid` : sql`true`}`)) as unknown as { rows: { supplier_id: Id }[] };
  return res.rows.map((r) => r.supplier_id);
}

/** Долги поставщикам: по поставщику и накладным; «к оплате на этой неделе» и «просрочено» считаются по сроку накладной. */
export async function getSupplierDebts(ctx: Ctx, input: { supplierId?: Id } = {}): Promise<Result<SupplierDebtsView>> {
  if (!can(ctx.actor, 'debts.view', { locationId: ctx.actor.locationId ?? undefined })) return err('FORBIDDEN');
  return catchFailure(() => withTx(async (tx) => {
    const today = await businessDateOf(tx, ctx.now);
    const weekEnd = ((await tx.execute(sql`select (${today}::date + ${WEEK_DAYS}::int)::text as d`)) as unknown as { rows: { d: string }[] }).rows[0].d;
    const states = await invoiceStates(tx, input.supplierId ? sql`e.supplier_id = ${input.supplierId}::uuid` : sql`true`);
    const names = new Map((await tx.select({ id: suppliers.id, name: suppliers.name }).from(suppliers)).map((s) => [s.id, s.name]));
    const cache = new Map<Id, boolean>();
    const bySupplier = new Map<Id, SupplierDebtSummary>();
    const scoped = ctx.actor.role === 'purchaser' || ctx.actor.role === 'point_manager';
    for (const inv of states) {
      if (inv.remaining <= 0 || !(await visibleTo(tx, ctx, inv, cache))) continue;
      const overdue = inv.dueDate !== null && inv.dueDate < today;
      const dueThisWeek = inv.dueDate !== null && inv.dueDate >= today && inv.dueDate <= weekEnd;
      const row: DebtInvoiceRow = { entryId: inv.id, supplierId: inv.supplierId, supplierName: names.get(inv.supplierId) ?? '', kind: inv.kind as DebtInvoiceRow['kind'],
        legalEntityId: inv.legalEntityId, locationId: inv.locationId, invoiceNumber: inv.invoiceNumber, businessDate: inv.businessDate, dueDate: inv.dueDate,
        amount: inv.amount, paid: inv.paid, remaining: inv.remaining, overdue, dueThisWeek };
      const s = bySupplier.get(inv.supplierId) ?? { supplierId: inv.supplierId, supplierName: row.supplierName, debt: 0, overdue: 0, dueThisWeek: 0, credit: 0, invoices: [] };
      bySupplier.set(inv.supplierId, { ...s, debt: s.debt + inv.remaining, overdue: s.overdue + (overdue ? inv.remaining : 0), dueThisWeek: s.dueThisWeek + (dueThisWeek ? inv.remaining : 0),
        invoices: [...s.invoices, row] });
    }
    // Свободная предоплата — у каждого поставщика с записями в книге: и без открытой накладной (переплата, оплата вперёд) он остаётся в списке.
    if (!scoped) for (const id of await suppliersInBook(tx, input.supplierId)) {
      const credit = (await freeCredits(tx, id)).reduce((sum, c) => sum + c.free, 0);
      const s = bySupplier.get(id) ?? (credit > 0 ? { supplierId: id, supplierName: names.get(id) ?? '', debt: 0, overdue: 0, dueThisWeek: 0, credit: 0, invoices: [] } : null);
      if (s) bySupplier.set(id, { ...s, credit });
    }
    const list = [...bySupplier.values()].sort((a, b) => b.debt - a.debt);
    const sum = (f: (s: SupplierDebtSummary) => number) => list.reduce((t, s) => t + f(s), 0);
    return ok({ suppliers: list, totals: { debt: sum((s) => s.debt), overdue: sum((s) => s.overdue), dueThisWeek: sum((s) => s.dueThisWeek), credit: sum((s) => s.credit) } });
  }));
}
