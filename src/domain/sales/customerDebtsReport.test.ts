// Отчёт «Нам должны» (таск 09; часть A2B, решение 22, история 19): позиции долга покупателей — сумма, оплачено, остаток, срок,
// «Оплачено» (дата), просрочка; аванс покупателя — отдельной строкой; доступ — учредитель и гл. бухгалтер.
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Ctx } from '@/domain/platform/types';
import { runReport } from '@/domain/reports';
import { fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import { addSalesWorld, SALES_WORLD_CUSTOMER, type SalesWorld } from '@/testkit/salesWorld';
import { acceptSale, addCustomerDebtAdjustment, createSale } from './index';

const NOW = new Date('2026-12-10T07:00:00Z'); // «сегодня» 2026-12-10 в поясе мира
let w: World;
let s: SalesWorld;
const key = () => randomUUID();
const data = <T>(r: { ok: true; data: T } | { ok: false }) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };

/** Отгрузка риса (150 ₽/кг), принятая целиком в день `on`. */
async function sold(qty: number, on: string): Promise<string> {
  w.setNow(new Date(`${on}T07:00:00Z`));
  const ctx: Ctx = w.ctx.warehouse;
  const { documentId } = data(await createSale(ctx, { idempotencyKey: key(), customerId: s.customerId, lines: [{ productId: w.products.rice, qty }],
    carrierText: null, note: null, overdraftConfirmed: true, clientCreatedAt: ctx.now.toISOString() }));
  data(await acceptSale(ctx, { idempotencyKey: key(), documentId, expectedRevision: 1, acceptedOn: on, lines: [{ productId: w.products.rice, qty }],
    photoFileId: await fakePhoto(ctx), clientCreatedAt: ctx.now.toISOString() }));
  w.setNow(NOW);
  return documentId;
}
const adjust = async (amountDelta: number, businessDate: string) => data(await addCustomerDebtAdjustment(w.ctx.admin, {
  idempotencyKey: key(), customerId: s.customerId, amountDelta, businessDate, reason: 'сверка с покупателем' }));
const report = async (ctx: Ctx, filters: Record<string, unknown> = {}) => runReport(ctx, { reportId: 'customer_debts', filters });

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(NOW);
  s = await addSalesWorld(w);
});

describe('отчёт customer_debts', () => {
  it('гашение «старые первыми»: остаток, срок, просрочка; по умолчанию только с остатком; итоги; фильтр «просроченные»', async () => {
    const first = await sold(10, '2026-12-01'); // 1 500 ₽, срок 08.12
    const second = await sold(2, '2026-12-10'); // 300 ₽, срок 17.12
    await adjust(-100_000, '2026-12-09');
    const page = data(await report(w.ctx.chief));
    expect(page.rows).toMatchObject([
      { customer: SALES_WORLD_CUSTOMER.name, debtKind: 'sale', document: { href: `/doc/${first}` }, acceptedOn: '2026-12-01', dueDate: '2026-12-08',
        amount: 150_000, paid: 100_000, remaining: 50_000, paidOn: null, overdueDays: 2, overdue: true },
      { debtKind: 'sale', document: { href: `/doc/${second}` }, dueDate: '2026-12-17', amount: 30_000, paid: 0, remaining: 30_000, overdueDays: 0, overdue: false },
    ]);
    expect(page.totals).toMatchObject({ amount: 180_000, paid: 100_000, remaining: 80_000 });
    expect(data(await report(w.ctx.chief, { overdue: true })).rows.map((r) => r.remaining)).toEqual([50_000]);
    expect(data(await report(w.ctx.chief, { search: 'нет такого' })).rows).toEqual([]);
  });

  it('погашенная позиция: «Оплачено» — дата гашения, просрочка до неё; переплата — строка «Аванс покупателя»', async () => {
    await sold(10, '2026-12-01');
    await adjust(-170_000, '2026-12-09');
    expect(data(await report(w.ctx.admin)).rows).toMatchObject([{ debtKind: 'advance', document: null, remaining: -20_000 }]);
    expect(data(await report(w.ctx.admin, { withClosed: true })).rows).toMatchObject([
      { debtKind: 'sale', amount: 150_000, paid: 150_000, remaining: 0, paidOn: '2026-12-09', overdueDays: 1 },
      { debtKind: 'advance', remaining: -20_000 },
    ]);
  });

  it('склад, Маркет, бухгалтер ИП и менеджер кассы — FORBIDDEN', async () => {
    await sold(1, '2026-12-10');
    for (const ctx of [w.ctx.warehouse, w.ctx.market, w.ctx.ipacc, w.ctx.cashman, w.ctx.purchaser]) {
      const r = await report(ctx);
      expect(r.ok ? 'OK' : r.error.code).toBe('FORBIDDEN');
    }
  });
});
