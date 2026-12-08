// «Долги поставщикам» (M.3.11): накладные с оплачено / осталось / срок / просрочено поверх книги долгов таска 17. Кто что видит
// решает `getSupplierDebts` (`visibleTo`: закупщик — свои закупки, управляющий — свою точку после приёмки, С24); правила здесь нет.
import { getDb } from '@/db/client';
import { getSupplierDebts } from '@/domain/payables';
import { legalEntities } from '@/db/schema';
import { str } from '../queries/sql';
import type { QueryArgs, ReportDefinition, ReportQuery, Row } from '../types';
import { bool, col, filter, SUPPLIER, title } from './common';
import { moneyReportScope } from './moneyPending';

type Keyed = { key: [string, string]; row: Row };

async function allRows(args: QueryArgs): Promise<Keyed[]> {
  const debts = await getSupplierDebts(args.ctx, { supplierId: str(args.filters.supplier) ?? undefined });
  if (!debts.ok) return [];
  const names = new Map((await getDb().select({ id: legalEntities.id, name: legalEntities.name }).from(legalEntities)).map((e) => [e.id, e.name]));
  const overdueOnly = args.filters.overdue === true;
  const invoices = debts.data.suppliers.flatMap((s) => s.invoices).filter((i) => !overdueOnly || i.overdue).map((i): Keyed => ({
    key: [`${i.supplierName}:${i.dueDate ?? '9999-12-31'}`, i.entryId],
    row: { id: i.entryId, supplier: i.supplierName, legalEntity: i.legalEntityId ? (names.get(i.legalEntityId) ?? null) : null, invoiceNumber: i.invoiceNumber ?? null,
      businessDate: i.businessDate ?? null, dueDate: i.dueDate ?? null, amount: i.amount, paid: i.paid, remaining: i.remaining, credit: null, overdue: i.overdue },
  }));
  // Свободная предоплата поставщика («поставщик должен нам») — своей строкой после его накладных: в долг и в «осталось» она не входит.
  const credits = overdueOnly ? [] : debts.data.suppliers.filter((s) => s.credit > 0).map((s): Keyed => ({
    key: [`${s.supplierName}:credit`, s.supplierId],
    row: { id: `credit:${s.supplierId}`, supplier: s.supplierName, legalEntity: null, invoiceNumber: null, businessDate: null, dueDate: null, amount: null, paid: null,
      remaining: null, credit: s.credit, overdue: null },
  }));
  return [...invoices, ...credits].sort((a, b) => (a.key[0] === b.key[0] ? a.key[1].localeCompare(b.key[1]) : a.key[0] < b.key[0] ? -1 : 1));
}

const query: ReportQuery = {
  async page({ after, limit, ...args }) {
    const rest = (await allRows(args)).filter((k) => !after || k.key[0] > after[0] || (k.key[0] === after[0] && k.key[1] > after[1])).slice(0, limit);
    return { rows: rest.map((k) => k.row), keys: rest.map((k) => k.key) };
  },
  count: async (args) => (await allRows(args)).length,
  totals: async (args) => {
    const rows = (await allRows(args)).map((k) => k.row);
    const sum = (field: string) => rows.reduce((t, r) => t + Number(r[field] ?? 0), 0);
    return { amount: sum('amount'), paid: sum('paid'), remaining: sum('remaining'), credit: sum('credit') };
  },
};

const money = (id: string, totals = false) => col(id, 'money', { moneyKind: 'finance', ...(totals ? { totals: true } : {}) });

export const supplier_debts: ReportDefinition = {
  id: 'supplier_debts', titleKey: title('supplier_debts'), group: 'debts',
  access: (actor) => ['admin', 'chief_accountant', 'purchaser', 'point_manager'].includes(actor.role), scope: moneyReportScope,
  columns: [col('supplier', 'text'), col('legalEntity', 'text', { emptyKey: 'reports.noEntity' }), col('invoiceNumber', 'text', { emptyKey: 'reports.noNumber' }),
    col('businessDate', 'date'), col('dueDate', 'date'), money('amount', true), money('paid', true), money('remaining', true), money('credit', true), bool('overdue')],
  filters: [SUPPLIER, filter('overdue', 'flag')],
  query,
};
