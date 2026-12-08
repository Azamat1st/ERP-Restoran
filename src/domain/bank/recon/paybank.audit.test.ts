// Аудит 2026-12 (paybank): находки по сверке эквайринга. Тесты утверждают правильное поведение.
// Запуск: DATABASE_URL_TEST=postgresql://localhost:5432/erp_audpay_test npx vitest run src/domain/bank/recon/paybank.audit.test.ts
// Выручка «в пути» заведена так же, как в соседнем recon.test.ts: движениями смены (смены — чужой участок аудита).
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { bankAccounts, bankLines, cardTerminals } from '@/db/schema';
import { ensurePlace, postMoneyMovements, upsertBankAccount } from '@/domain/money';
import { withTx } from '@/domain/platform';
import type { Id } from '@/domain/platform/types';
import { makeWorld, resetDb, type World } from '@/testkit';
import { MONEY_WORLD_LEGAL_ENTITY_IDS as LE } from '@/testkit/moneyWorld';
import { uploadStatement } from '../index';
import { reconcileWeek } from './index';

const NOW = new Date('2026-12-07T08:00:00Z');
const WEEK = '2026-11-30';
let w: World;
let acc1: { id: Id; number: string };
const k = () => randomUUID();
const must = <T>(r: { ok: boolean; data?: T; error?: { code: string; messageKey?: string } }): T => { if (!r.ok) throw new Error(JSON.stringify(r.error)); return r.data as T; };

/** Выписка 1С с одним зачислением на счёт `account`. */
const incoming = (account: string, n: string, amount: string, payer: string): Uint8Array => new TextEncoder().encode([
  '1CClientBankExchange', 'ВерсияФормата=1.03', 'Кодировка=UTF-8', 'СекцияРасчСчет', 'ДатаНачала=01.12.2026', 'ДатаКонца=07.12.2026', `РасчСчет=${account}`, 'КонецРасчСчет',
  'СекцияДокумент=Платежное поручение', `Номер=${n}`, 'Дата=03.12.2026', `Сумма=${amount}`, 'ПлательщикСчет=40702810000000000009', 'ПлательщикИНН=7700000099', `Плательщик1=${payer}`,
  `ПолучательСчет=${account}`, 'ПолучательИНН=0000000001', 'Получатель1=ИП Заготовка', 'ДатаПоступило=03.12.2026', `НазначениеПлатежа=Зачисление ${payer}`, 'КонецДокумента', 'КонецФайла', ''].join('\r\n'));
/** Остаток счёта по журналу: сумма `money_movements` места счёта. */
const balanceOf = async (accountId: Id, legalEntityId: Id): Promise<number> => {
  const placeId = await withTx((tx) => ensurePlace(tx, { kind: 'bank_account', refId: accountId, legalEntityId }, NOW));
  return Number((await getDb().execute(sql`select coalesce(sum(amount_delta), 0)::bigint as b from money_movements where place_id = ${placeId}`)).rows[0].b);
};

beforeEach(async () => {
  await resetDb(); w = await makeWorld(); w.setNow(NOW);
  const accs = await getDb().select().from(bankAccounts);
  const a1 = accs.find((a) => a.legalEntityId === LE.ip1)!;
  acc1 = { id: a1.id, number: a1.accountNumber };
});

describe('аудит: сверка эквайринга', () => {
  it('PAYBANK-2 зачисление терминала пришло на второй счёт ИП: сверка проводит приход на тот счёт, где строка выписки', async () => {
    const second = must(await upsertBankAccount(w.ctx.admin, { idempotencyKey: k(), legalEntityId: LE.ip1, bank: '[демо] Банк 2', accountNumber: '40802810000000000011' }));
    const [terminal] = await getDb().select().from(cardTerminals).where(eq(cardTerminals.reconCode, 'DEMO-T1'));
    await withTx(async (tx) => {
      const place = await ensurePlace(tx, { kind: 'transit_terminal', refId: terminal.id }, NOW);
      await postMoneyMovements(tx, { now: NOW }, { source: { kind: 'shift', id: k() }, revision: 1, lines: [
        { placeId: place, amountDelta: 1_000_000, flow: 'revenue_card', locationId: w.loc.rest1, legalEntityId: LE.ip1, businessDate: '2026-12-02' },
        { placeId: place, amountDelta: -15_000, flow: 'commission', locationId: w.loc.rest1, legalEntityId: LE.ip1, businessDate: '2026-12-02' }] });
    });
    must(await uploadStatement(w.ctx.chief, { format: '1c', bytes: incoming('40802810000000000011', '1', '9850.00', 'DEMO-T1') }));
    const [line] = await getDb().select().from(bankLines);

    must(await reconcileWeek(w.ctx.chief, { idempotencyKey: k(), weekStart: WEEK, subject: { kind: 'terminal', terminalId: terminal.id }, lineIds: [line.id] }));

    expect({ lineAccount: await balanceOf(second.id, LE.ip1), terminalAccount: await balanceOf(acc1.id, LE.ip1) }).toEqual({ lineAccount: 985_000, terminalAccount: 0 });
  });
});
