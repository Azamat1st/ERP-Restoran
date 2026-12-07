// Оплата покупателя из банка (таск 09; часть A2B, решение 17, история 20): строка «Оплата от покупателя» с покупателем гасит долг
// датой строки выписки; ИНН подсказывает покупателя; без покупателя — отказ; закрытая неделя банка и чужое ИП — отказ.
// Выписка ниже — ЗАГОТОВКА стандарта 1CClientBankExchange, реквизиты заведомо ненастоящие.
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { bankAccounts, bankLineDecisions, bankLines } from '@/db/schema';
import { decideBankLine, uploadStatement } from '@/domain/bank';
import { closePeriod } from '@/domain/money';
import { withTx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import { MONEY_WORLD_LEGAL_ENTITY_IDS as LE } from '@/testkit/moneyWorld';
import { addSalesWorld, SALES_WORLD_CUSTOMER, type SalesWorld } from '@/testkit/salesWorld';
import { acceptSale, createSale, getCustomerDebt } from './index';

const NOW = new Date('2026-12-07T08:00:00Z');
const LINE_DATE = '2026-12-03';
let w: World;
let s: SalesWorld;
let account: string;
const key = () => randomUUID();
type R = { ok: boolean; error?: { code: string; messageKey?: string } };
const code = (r: R) => (r.ok ? 'OK' : r.error!.messageKey && !r.error!.messageKey.startsWith('errors.') ? `${r.error!.code} ${r.error!.messageKey}` : r.error!.code);
const data = <T>(r: { ok: true; data: T } | { ok: false }) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };

/** Входящий платёж на счёт ИП-1 от плательщика с ИНН `inn`. */
const statement = (inn: string, amount: string) => [
  '1CClientBankExchange', 'ВерсияФормата=1.03', 'Кодировка=UTF-8', 'Отправитель=Заготовка', 'СекцияРасчСчет', 'ДатаНачала=01.12.2026', 'ДатаКонца=07.12.2026',
  `РасчСчет=${account}`, 'НачальныйОстаток=0.00', `ВсегоПоступило=${amount}`, 'ВсегоСписано=0.00', `КонечныйОстаток=${amount}`, 'КонецРасчСчет',
  'СекцияДокумент=Платежное поручение', 'Номер=11', 'Дата=03.12.2026', `Сумма=${amount}`, 'ПлательщикСчет=40702810000000000777', `ПлательщикИНН=${inn}`,
  'Плательщик1=[демо] Покупатель', `ПолучательСчет=${account}`, 'ПолучательИНН=0000000001', 'Получатель1=ИП Заготовка', 'ДатаПоступило=03.12.2026',
  'НазначениеПлатежа=Оплата по накладной', 'КонецДокумента', 'КонецФайла', ''].join('\r\n');

async function upload(inn: string, amount = '1000.00'): Promise<Id> {
  data(await uploadStatement(w.ctx.chief, { bytes: new TextEncoder().encode(statement(inn, amount)), format: '1c' }));
  const [line] = await getDb().select().from(bankLines);
  return line!.id;
}
const lastDecision = async (lineId: Id) => (await getDb().select().from(bankLineDecisions).where(eq(bankLineDecisions.lineId, lineId)).orderBy(bankLineDecisions.id)).at(-1)!;
const balance = async () => data(await getCustomerDebt(w.ctx.admin, { customerId: s.customerId })).balance;
const payments = async () => (await getDb().execute(sql`SELECT amount_delta::bigint AS amount, business_date FROM customer_debt_entries WHERE kind = 'payment'`)).rows
  .map((r) => ({ amount: Number((r as { amount: string }).amount), businessDate: (r as { business_date: string }).business_date }));

/** Долг 1 500 ₽: 10 кг риса по 150 ₽, принято всё. */
async function shipAndAccept(ctx: Ctx = w.ctx.warehouse): Promise<void> {
  const { documentId } = data(await createSale(ctx, { idempotencyKey: key(), customerId: s.customerId, lines: [{ productId: w.products.rice, qty: 10 }],
    carrierText: null, note: null, overdraftConfirmed: true, clientCreatedAt: NOW.toISOString() }));
  data(await acceptSale(ctx, { idempotencyKey: key(), documentId, expectedRevision: 1, acceptedOn: '2026-12-07', lines: [{ productId: w.products.rice, qty: 10 }],
    photoFileId: await fakePhoto(ctx), clientCreatedAt: NOW.toISOString() }));
}

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(NOW);
  s = await addSalesWorld(w);
  const accs = await getDb().select().from(bankAccounts);
  account = accs.find((a) => a.legalEntityId === LE.ip1)!.accountNumber;
  await shipAndAccept();
});

describe('оплата покупателя из банка', () => {
  it('ИНН покупателя — строка «Предложено» с покупателем; подтверждение гасит долг датой строки выписки', async () => {
    const lineId = await upload(SALES_WORLD_CUSTOMER.inn);
    expect(await lastDecision(lineId)).toMatchObject({ status: 'suggested', flow: 'salom_payment', links: { customerId: s.customerId } });
    expect(await balance()).toBe(150_000);
    expect(code(await decideBankLine(w.ctx.ipacc, { lineId, decision: 'confirm' }))).toBe('OK');
    expect(await lastDecision(lineId)).toMatchObject({ status: 'posted', flow: 'salom_payment' });
    expect(await payments()).toEqual([{ amount: -100_000, businessDate: LINE_DATE }]);
    expect(await balance()).toBe(50_000);
  });

  it('незнакомый ИНН — «Разобрать»; «Оплата от покупателя» без покупателя — VALIDATION, с покупателем — долг погашен', async () => {
    const lineId = await upload('7700000999');
    expect((await lastDecision(lineId)).status).toBe('to_sort');
    expect(code(await decideBankLine(w.ctx.ipacc, { lineId, decision: 'post', flow: 'salom_payment' }))).toBe('VALIDATION bank.err.customerRequired');
    expect(await payments()).toEqual([]);
    expect(code(await decideBankLine(w.ctx.ipacc, { lineId, decision: 'post', flow: 'salom_payment', links: { customerId: s.customerId } }))).toBe('OK');
    expect(await payments()).toEqual([{ amount: -100_000, businessDate: LINE_DATE }]);
  });

  it('бухгалтер чужого ИП — FORBIDDEN; закрытая неделя банка — CONFLICT, долг не тронут', async () => {
    const lineId = await upload(SALES_WORLD_CUSTOMER.inn);
    expect(code(await decideBankLine(w.ctx.ipacc2, { lineId, decision: 'confirm' }))).toBe('FORBIDDEN');
    await withTx((tx) => closePeriod(tx, w.ctx.chief, { kind: 'bank_week', scopeKey: 'all', periodKey: '2026-11-30' }));
    expect(code(await decideBankLine(w.ctx.ipacc, { lineId, decision: 'confirm' }))).toBe('CONFLICT money.err.periodClosed');
    expect(await payments()).toEqual([]);
    expect(await balance()).toBe(150_000);
  });

  it('проведённая входящая строка «Оплата от покупателя» снова не открывается: ни «Вернуть к разбору», ни «Уже учтён» (условие ревью 09)', async () => {
    const lineId = await upload(SALES_WORLD_CUSTOMER.inn);
    expect(code(await decideBankLine(w.ctx.ipacc, { lineId, decision: 'confirm' }))).toBe('OK');
    expect(code(await decideBankLine(w.ctx.ipacc, { lineId, decision: 'reopen' }))).toBe('CONFLICT bank.err.notReopenable');
    expect(code(await decideBankLine(w.ctx.chief, { lineId, decision: 'recorded', movementId: 1 }))).toBe('CONFLICT bank.err.alreadyDecided');
    expect(await lastDecision(lineId)).toMatchObject({ status: 'posted', flow: 'salom_payment' });
    expect(await payments()).toEqual([{ amount: -100_000, businessDate: LINE_DATE }]);
    expect(await balance()).toBe(50_000);
  });
});
