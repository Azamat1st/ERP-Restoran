// Подотчёт по выдачам (таск 11, решение 6 части C): связь закупки, оплаты поставщику и возврата с выдачей, сводка по связям,
// возврат туда, откуда выдали, отчёты со ссылкой «N закупок» и заполнение задним числом из миграции.
import { readdirSync, readFileSync } from 'node:fs';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { advanceLinks, bankAccounts, moneyDocs, moneyPlaces } from '@/db/schema';
import { postOpeningBalance } from '@/domain/money';
import type { Ctx } from '@/domain/platform/types';
import { cancelPurchase, correctPurchase, submitPurchase } from '@/domain/purchasing';
import { runReport } from '@/domain/reports';
import { fakePhoto, makeWorld, MONEY_WORLD_LEGAL_ENTITY_IDS, resetDb, type World } from '@/testkit';
import { advanceTotalsOf, checkAdvance, confirmAdvanceReceived, confirmAdvanceReturn, getMyAdvance, getPurchaseAdvance, issueAdvance,
  paySupplierFromAdvance, returnAdvanceRemainder } from '../index';

let w: World;
const k = () => crypto.randomUUID();
const HOUR = 3_600_000;
const must = <T>(r: { ok: boolean; data?: T; error?: { code: string; messageKey?: string } }): T => {
  if (!r.ok) throw new Error(`ожидался успех: ${r.error?.code} ${r.error?.messageKey}`);
  return r.data as T;
};
const db = () => getDb();
const later = (hours: number) => w.setNow(new Date(w.ctx.purchaser.now.getTime() + hours * HOUR));
const linksOf = async (advanceId: string) => (await db().select().from(advanceLinks).where(eq(advanceLinks.advanceId, advanceId))).map((l) => l.kind).sort();
const totals = async (advanceId: string) => (await db().transaction((tx) => advanceTotalsOf(tx as never, [advanceId]))).get(advanceId);

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  must(await postOpeningBalance(w.ctx.chief, { idempotencyKey: k(), place: { kind: 'main_cash' }, amount: 50_000_000 }));
});

async function received(ctx: Ctx = w.ctx.purchaser, amount = 5_000_000) {
  const adv = must(await issueAdvance(w.ctx.chief, { idempotencyKey: k(), purchaserUserId: ctx.actor.userId, amount, source: 'main_cash' }));
  must(await confirmAdvanceReceived(ctx, { advanceId: adv.advanceId }));
  return adv.advanceId;
}

function purchaseInput(total: number, photo: string, clientCreatedAt: string) {
  return { idempotencyKey: k(), kind: 'self' as const, supplierId: w.suppliers.meatYard, toLocationId: w.loc.warehouse, invoiceNumber: null, noReceipt: false,
    receiptTotal: total, totalMismatchReason: null, deliveryDate: null, deliveryNote: null, paymentMethod: 'advance' as const,
    lines: [{ productId: w.products.rice, qty: 1, pricePerUnit: total, priceConfirmed: true }], photos: [{ fileId: photo, role: 'receipt' as const }], clientCreatedAt };
}

async function purchase(total: number, opts: { ctx?: Ctx; clientCreatedAt?: string } = {}) {
  const ctx = opts.ctx ?? w.ctx.purchaser;
  const photo = await fakePhoto(ctx, { purpose: 'receipt' });
  return must(await submitPurchase(ctx, purchaseInput(total, photo, opts.clientCreatedAt ?? ctx.now.toISOString())));
}

/** Закрыть выдачу: вернуть остаток, принять возврат, проверить. */
async function closeAdvance(advanceId: string) {
  const my = must(await getMyAdvance(w.ctx.purchaser));
  if (my && my.balance > 0) {
    must(await returnAdvanceRemainder(w.ctx.purchaser, { idempotencyKey: k(), advanceId, amount: my.balance }));
    must(await confirmAdvanceReturn(w.ctx.chief, { advanceId }));
  }
  must(await checkAdvance(w.ctx.chief, { advanceId }));
}

describe('связь закупки с выдачей и сводка по связям', () => {
  it('закупка из подотчёта привязана к открытой выдаче; исправление оставляет связь, отмена обнуляет потраченное', async () => {
    const advanceId = await received();
    const p = await purchase(120_000);
    expect(await linksOf(advanceId)).toEqual(['purchase']);
    expect(must(await getMyAdvance(w.ctx.purchaser))).toMatchObject({ issued: 5_000_000, spent: 120_000, returned: 0, remaining: 4_880_000, purchases: 1 });
    const photo = await fakePhoto(w.ctx.purchaser, { purpose: 'receipt' });
    must(await correctPurchase(w.ctx.purchaser, { documentId: p.documentId, purchase: purchaseInput(150_000, photo, w.ctx.purchaser.now.toISOString()), reason: null }));
    expect(await linksOf(advanceId)).toEqual(['purchase']);
    expect(await totals(advanceId)).toMatchObject({ spent: 150_000, remaining: 4_850_000, purchases: 1 });
    must(await cancelPurchase(w.ctx.purchaser, { documentId: p.documentId, reason: 'ошиблись поставщиком' }));
    // Ревью 11: отменённая закупка — не живая связь, в «N закупок» её нет.
    expect(await totals(advanceId)).toMatchObject({ spent: 0, remaining: 5_000_000, purchases: 0 });
  });

  it('офлайн-закупка, пришедшая после новой выдачи, привязана к выдаче, открытой в момент покупки', async () => {
    const first = await received();
    const boughtAt = w.ctx.purchaser.now.toISOString();
    later(2);
    await closeAdvance(first);
    later(1);
    const second = await received();
    later(1);
    await purchase(70_000, { clientCreatedAt: boughtAt });
    expect(await linksOf(first)).toContain('purchase');
    expect(await linksOf(second)).toEqual([]);
    expect(await totals(first)).toMatchObject({ spent: 70_000 });
    expect(must(await getMyAdvance(w.ctx.purchaser))).toMatchObject({ advanceId: second, spent: 0, purchases: 0 });
  });

  it('без выдачи связи нет: карточка — «Не привязана»; видят автор и гл. бухгалтер, управляющий — FORBIDDEN', async () => {
    const p = await purchase(50_000, { ctx: w.ctx.purchaser2 });
    expect((await db().select().from(advanceLinks)).length).toBe(0);
    expect(must(await getPurchaseAdvance(w.ctx.purchaser2, { documentId: p.documentId }))).toEqual({ kind: 'unlinked' });
    expect(must(await getPurchaseAdvance(w.ctx.chief, { documentId: p.documentId }))).toEqual({ kind: 'unlinked' });
    expect(await getPurchaseAdvance(w.ctx.rest1, { documentId: p.documentId })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(await getPurchaseAdvance(w.ctx.purchaser, { documentId: p.documentId })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    const advanceId = await received();
    const linked = await purchase(10_000);
    expect(must(await getPurchaseAdvance(w.ctx.admin, { documentId: linked.documentId }))).toMatchObject({ kind: 'linked', advanceId });
  });

  it('оплата поставщику из подотчёта привязана к открытой выдаче и входит в потраченное', async () => {
    const advanceId = await received();
    must(await paySupplierFromAdvance(w.ctx.chief, { idempotencyKey: k(), purchaserUserId: w.ctx.purchaser.actor.userId, supplierId: w.suppliers.meatYard,
      legalEntityId: MONEY_WORLD_LEGAL_ENTITY_IDS.ip1, amount: 300_000 }));
    expect(await linksOf(advanceId)).toEqual(['supplier_payment']);
    expect(await totals(advanceId)).toMatchObject({ spent: 300_000, remaining: 4_700_000, purchases: 0 });
  });
});

describe('возврат туда, откуда выдали (R34)', () => {
  it('выдача со счёта ИП: возврат идёт на тот же счёт, закупщик видит «на счёт …»; сводка считает принятый возврат', async () => {
    const [acc] = await db().select().from(bankAccounts).where(eq(bankAccounts.legalEntityId, MONEY_WORLD_LEGAL_ENTITY_IDS.ip1)).limit(1);
    must(await postOpeningBalance(w.ctx.chief, { idempotencyKey: k(), place: { kind: 'bank_account', refId: acc.id, legalEntityId: acc.legalEntityId }, amount: 10_000_000 }));
    const adv = must(await issueAdvance(w.ctx.chief, { idempotencyKey: k(), purchaserUserId: w.ctx.purchaser.actor.userId, amount: 1_000_000, source: 'bank_account', bankAccountId: acc.id }));
    must(await confirmAdvanceReceived(w.ctx.purchaser, { advanceId: adv.advanceId }));
    expect(must(await getMyAdvance(w.ctx.purchaser))?.returnTo).toEqual({ kind: 'bank_account', name: `${acc.bank} ${acc.accountNumber}` });
    const back = must(await returnAdvanceRemainder(w.ctx.purchaser, { idempotencyKey: k(), advanceId: adv.advanceId, amount: 400_000 }));
    const [doc] = await db().select({ toPlaceId: moneyDocs.toPlaceId }).from(moneyDocs).where(eq(moneyDocs.id, back.docId as string));
    const [place] = await db().select().from(moneyPlaces).where(eq(moneyPlaces.id, doc.toPlaceId as string));
    expect(place).toMatchObject({ kind: 'bank_account', refId: acc.id });
    expect(await totals(adv.advanceId)).toMatchObject({ returned: 0 }); // ждёт приёма
    must(await confirmAdvanceReturn(w.ctx.chief, { advanceId: adv.advanceId }));
    expect(await totals(adv.advanceId)).toMatchObject({ issued: 1_000_000, returned: 400_000, remaining: 600_000 });
    expect(await linksOf(adv.advanceId)).toEqual(['return']);
  });

  it('выдача из главной кассы: возврат в главную кассу; чужой закупщик — FORBIDDEN даже по id; повтор ключа — тот же документ', async () => {
    const advanceId = await received();
    expect(must(await getMyAdvance(w.ctx.purchaser))?.returnTo).toEqual({ kind: 'main_cash' });
    expect(await returnAdvanceRemainder(w.ctx.purchaser2, { idempotencyKey: k(), advanceId, amount: 100_000 })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    const key = k();
    const back = must(await returnAdvanceRemainder(w.ctx.purchaser, { idempotencyKey: key, advanceId, amount: 100_000 }));
    expect(must(await returnAdvanceRemainder(w.ctx.purchaser, { idempotencyKey: key, advanceId, amount: 100_000 }))).toMatchObject({ docId: back.docId, replayed: true });
    const [doc] = await db().select({ toPlaceId: moneyDocs.toPlaceId }).from(moneyDocs).where(eq(moneyDocs.id, back.docId as string));
    const [place] = await db().select({ kind: moneyPlaces.kind }).from(moneyPlaces).where(eq(moneyPlaces.id, doc.toPlaceId as string));
    expect(place.kind).toBe('main_cash');
  });
});

describe('отчёты: «N закупок» и скрытый фильтр по выдаче', () => {
  const rows = async (ctx: Ctx, reportId: 'advances' | 'purchases' | 'my_purchases', filters: Record<string, unknown> = {}) => {
    const r = await runReport(ctx, { reportId, filters });
    if (!r.ok) throw new Error(`${reportId}: ${r.error.code}`);
    return r.data.rows;
  };

  it('advances считает по связям и ведёт в журнал по выдаче; журнал с фильтром показывает только её закупки', async () => {
    const advanceId = await received();
    const a = await purchase(120_000);
    await purchase(30_000, { ctx: w.ctx.purchaser2 }); // без выдачи
    const [row] = await rows(w.ctx.chief, 'advances');
    expect(row).toMatchObject({ issued: 5_000_000, spent: 120_000, balance: 4_880_000, purchases: { text: '1 закупка', href: `/a/reports/purchases?advance=${advanceId}` } });
    expect((await rows(w.ctx.purchaser, 'advances'))[0]?.purchases).toEqual({ text: '1 закупка', href: `/p/purchases?advance=${advanceId}` });
    expect((await rows(w.ctx.chief, 'purchases', { advance: advanceId })).map((r) => r.documentId)).toEqual([a.documentId]);
    expect(await rows(w.ctx.chief, 'purchases')).toHaveLength(2);
    expect((await rows(w.ctx.purchaser, 'my_purchases', { advance: advanceId })).map((r) => r.documentId)).toEqual([a.documentId]);
    expect(await rows(w.ctx.purchaser2, 'my_purchases', { advance: advanceId })).toHaveLength(0); // чужая выдача
    expect(await rows(w.ctx.chief, 'purchases', { advance: 'not-an-id' })).toHaveLength(0);
  });
});

describe('заполнение задним числом (миграция advance_links)', () => {
  /** Прежняя сводка — окно от выдачи до следующей выдачи того же закупщика (так считал отчёт до таска 11). */
  async function windowTotals(): Promise<Record<string, { spent: number; returned: number }>> {
    const res = await db().execute(sql`SELECT a.id::text AS id,
        coalesce(sum(m.amount_delta) FILTER (WHERE m.flow IN ('goods_payment', 'debt_payment', 'expense')), 0) * -1 AS spent,
        coalesce(sum(m.amount_delta) FILTER (WHERE m.flow = 'advance_return'), 0) * -1 AS returned
      FROM advances a LEFT JOIN money_places mp ON mp.ref_key = 'advance:' || a.purchaser_user_id::text
      LEFT JOIN money_movements m ON m.place_id = mp.id AND m.at >= a.issued_at
        AND m.at < coalesce((SELECT min(n.issued_at) FROM advances n WHERE n.purchaser_user_id = a.purchaser_user_id AND n.issued_at > a.issued_at), 'infinity'::timestamptz)
      GROUP BY a.id`);
    return Object.fromEntries((res.rows as { id: string; spent: string; returned: string }[]).map((r) => [r.id, { spent: Number(r.spent), returned: Number(r.returned) }]));
  }

  function backfillSql(): string {
    const file = readdirSync('drizzle').filter((f) => f.endsWith('.sql')).find((f) => readFileSync(`drizzle/${f}`, 'utf8').includes('CREATE TABLE "advance_links"'));
    const statement = readFileSync(`drizzle/${file}`, 'utf8').split('--> statement-breakpoint').find((s) => s.includes('INSERT INTO advance_links'));
    if (!statement) throw new Error('нет заполнения advance_links в миграции');
    return statement;
  }

  it('после заполнения связи и сводка по старым выдачам совпадают с прежним окном', async () => {
    const first = await received();
    await purchase(120_000);
    must(await paySupplierFromAdvance(w.ctx.chief, { idempotencyKey: k(), purchaserUserId: w.ctx.purchaser.actor.userId, supplierId: w.suppliers.meatYard,
      legalEntityId: MONEY_WORLD_LEGAL_ENTITY_IDS.ip1, amount: 80_000 }));
    later(2);
    await closeAdvance(first);
    later(1);
    const second = await received(w.ctx.purchaser, 2_000_000);
    await purchase(40_000);
    const other = await received(w.ctx.purchaser2, 1_000_000);
    await purchase(25_000, { ctx: w.ctx.purchaser2 });
    const before = (await db().select().from(advanceLinks)).map((l) => `${l.advanceId}:${l.kind}:${l.refId}`).sort();
    const expected = await windowTotals();

    await db().execute(sql.raw('TRUNCATE advance_links'));
    await db().execute(sql.raw(backfillSql()));

    expect((await db().select().from(advanceLinks)).map((l) => `${l.advanceId}:${l.kind}:${l.refId}`).sort()).toEqual(before);
    const sums = await db().transaction((tx) => advanceTotalsOf(tx as never, [first, second, other]));
    for (const id of [first, second, other]) expect({ spent: sums.get(id)?.spent, returned: sums.get(id)?.returned }, id).toEqual(expected[id]);
    expect(expected[first]).toEqual({ spent: 200_000, returned: 4_800_000 });
  });
});
