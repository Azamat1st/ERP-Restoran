// Круг 3, условие ревью таска 01 для таска 03: знак строки проверяется уже при записи документа и исправлении,
// а исправление разделки пишет обратные движения прежней ревизии и новые — по знаку новых строк.
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { catchFailure } from '@/domain/ledger/failure';
import { withTx } from '@/domain/platform';
import { clock } from '@/domain/platform/clock';
import type { Ctx, Id } from '@/domain/platform/types';
import { makeWorld, resetDb, type World } from '@/testkit';
import { createDocument, getBalancesTx, postMovements, reviseDocument } from './documents';
import type { LineInput } from './types';

let w: World;
const cexCtx = (): Ctx => ({ ...w.ctx.admin, actingLocationId: w.loc.cex });
const draft = (type: 'cutting' | 'output', lines: LineInput[]) =>
  ({ type, kind: null, status: 'posted' as const, locationId: w.loc.cex, lines, idempotencyKey: randomUUID() });
const refusal = async (fn: () => Promise<unknown>) => {
  const res = await catchFailure(() => withTx(async () => { await fn(); return { ok: true as const, data: null }; }));
  return res.ok ? null : [res.error.code, res.error.messageKey];
};
const balances = () => withTx(async (tx) => {
  const b = await getBalancesTx(tx, { locationId: w.loc.cex });
  return { carcass: b.get(w.products.lambCarcass)?.qty ?? 0, meat: b.get(w.products.lambMeat)?.qty ?? 0 };
});

/** Выпуск туши 10 кг и разделка: −10 туши, +8 баранины. */
async function seedCutting(): Promise<Id> {
  return withTx(async (tx) => {
    const output = await createDocument(tx, cexCtx(), draft('output', [{ productId: w.products.lambCarcass, qty: 10 }]));
    await postMovements(tx, { documentId: output.id });
    const cut = await createDocument(tx, cexCtx(), draft('cutting', [{ productId: w.products.lambCarcass, qty: 10, direction: -1 },
      { productId: w.products.lambMeat, qty: 8, direction: 1 }]));
    await postMovements(tx, { documentId: cut.id });
    return cut.id;
  });
}

beforeEach(async () => {
  await resetDb();
  clock.set(new Date('2026-12-04T08:00:00Z'));
  w = await makeWorld();
});

describe('знак строки при записи документа', () => {
  it('у вида с правилом «по строке» строка без знака — VALIDATION ledger.err.lineDirection, документ не пишется', async () => {
    const res = await refusal(() => withTx((tx) => createDocument(tx, cexCtx(), draft('cutting', [{ productId: w.products.lambMeat, qty: 1 }]))));
    expect(res).toEqual(['VALIDATION', 'ledger.err.lineDirection']);
  });

  it('у вида без правила «по строке» знак строки — отказ', async () => {
    const res = await refusal(() => withTx((tx) => createDocument(tx, cexCtx(), draft('output', [{ productId: w.products.lambMeat, qty: 1, direction: 1 }]))));
    expect(res).toEqual(['VALIDATION', 'ledger.err.lineDirection']);
  });
});

describe('исправление разделки', () => {
  it('строка новой ревизии без знака — отказ до записи', async () => {
    const id = await seedCutting();
    const res = await refusal(() => withTx((tx) => reviseDocument(tx, cexCtx(), { documentId: id, reason: 'ошибка',
      lines: [{ productId: w.products.lambCarcass, qty: 10, direction: -1 }, { productId: w.products.lambMeat, qty: 7 }] })));
    expect(res).toEqual(['VALIDATION', 'ledger.err.lineDirection']);
    expect(await balances()).toEqual({ carcass: 0, meat: 8 });
  });

  it('обратные движения прежней ревизии и новые по знаку новых строк', async () => {
    const id = await seedCutting();
    await withTx((tx) => reviseDocument(tx, cexCtx(), { documentId: id, reason: 'взвесили заново',
      lines: [{ productId: w.products.lambCarcass, qty: 6, direction: -1 }, { productId: w.products.lambMeat, qty: 5, direction: 1 }] }));
    expect(await balances()).toEqual({ carcass: 4, meat: 5 });
  });
});
