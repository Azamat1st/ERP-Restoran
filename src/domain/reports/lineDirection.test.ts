// Круг 3, часть A1 (решения 2.7 и 2.8): строки со знаком у разделки и выпуска по рецепту — в журнале и в «товаре за день».
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { cancelDocument, createDocument, postMovements, reviseDocument } from '@/domain/ledger';
import { withTx } from '@/domain/platform';
import { clock } from '@/domain/platform/clock';
import type { Id } from '@/domain/platform/types';
import { makeWorld, resetDb, type World } from '@/testkit';
import { runReport } from './engine';

let w: World;
const DAY = { from: '2026-12-04', to: '2026-12-04' };

const cexCtx = () => ({ ...w.ctx.admin, actingLocationId: w.loc.cex });

/** Выпуск туши 10 кг, затем разделка: −10 кг туши, +8 кг баранины. */
async function seedCutting(): Promise<Id> {
  return withTx(async (tx) => {
    const output = await createDocument(tx, cexCtx(), { type: 'output', kind: null, status: 'posted', locationId: w.loc.cex,
      lines: [{ productId: w.products.lambCarcass, qty: 10 }], idempotencyKey: randomUUID() });
    await postMovements(tx, { documentId: output.id });
    const cutting = await createDocument(tx, cexCtx(), { type: 'cutting', kind: null, status: 'posted', locationId: w.loc.cex,
      lines: [{ productId: w.products.lambCarcass, qty: 10, direction: -1 }, { productId: w.products.lambMeat, qty: 8, direction: 1 }],
      idempotencyKey: randomUUID() });
    await postMovements(tx, { documentId: cutting.id });
    return cutting.id;
  });
}

const daily = async () => {
  const res = await runReport(w.ctx.admin, { reportId: 'location_daily', filters: { period: DAY, location: w.loc.cex } });
  if (!res.ok) throw new Error(res.error.code);
  const pick = (product: string) => res.data.rows.find((r) => r.product === product);
  return { carcass: pick('Туша барана'), meat: pick('Баранина') };
};

beforeEach(async () => {
  await resetDb();
  clock.set(new Date('2026-12-04T08:00:00Z'));
  w = await makeWorld();
});

describe('журнал: количество строки со знаком', () => {
  it('у разделки сырьё идёт с минусом, часть — с плюсом; у прежних видов знак прежний', async () => {
    await seedCutting();
    const res = await runReport(w.ctx.admin, { reportId: 'journal', filters: { location: w.loc.cex } });
    if (!res.ok) throw new Error(res.error.code);
    const lines = res.data.rows.map((r) => [r.docType, r.product, r.qty]);
    expect(lines).toEqual(expect.arrayContaining([['cutting', 'Туша барана', -10], ['cutting', 'Баранина', 8], ['output', 'Туша барана', 10]]));
  });
});

describe('location_daily: корзины разделки и выпуска по рецепту', () => {
  it('приход частей — в «Выпущено», расход сырья — в «Прочее» со знаком; равенство остатков держится', async () => {
    await seedCutting();
    const { carcass, meat } = await daily();
    expect(carcass).toMatchObject({ beginQty: 0, outputQty: 10, otherQty: -10, endQty: 0 });
    expect(meat).toMatchObject({ beginQty: 0, outputQty: 8, otherQty: 0, endQty: 8 });
  });

  it('отмена разделки обнуляет каждую корзину, а не перекладывает количество между ними', async () => {
    const cuttingId = await seedCutting();
    await withTx((tx) => cancelDocument(tx, cexCtx(), { documentId: cuttingId, reason: 'ошибка' }));
    const { carcass, meat } = await daily();
    expect(carcass).toMatchObject({ outputQty: 10, otherQty: 0, endQty: 10 });
    expect(meat).toMatchObject({ outputQty: 0, otherQty: 0, endQty: 0 });
  });

  it('корзину решает строка той же ревизии: товар, переведённый исправлением из частей в сырьё, не попадает в «Выпущено»', async () => {
    const cuttingId = await seedCutting();
    await withTx((tx) => reviseDocument(tx, cexCtx(), { documentId: cuttingId, reason: 'перепутали строки',
      lines: [{ productId: w.products.lambMeat, qty: 5, direction: -1 }, { productId: w.products.lambCarcass, qty: 4, direction: 1 }] }));
    const { meat } = await daily();
    expect(meat).toMatchObject({ outputQty: 0, otherQty: -5, endQty: -5 });
  });
});
