// A11: бухгалтер по ИП разносит расход и прочий доход по выписке — список статей формы банка ему не пуст.
// Справочник денег (`money.articles.*`) ему закрыт; статьи для разноса открыты тому же кругу, что работает с банком.
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { setMoneyRefActive, upsertExpenseArticle, upsertIncomeArticle } from '@/domain/money';
import { makeWorld, resetDb, type World } from '@/testkit';
import { MONEY_WORLD_LEGAL_ENTITY_IDS as LE } from '@/testkit/moneyWorld';
import { listBankArticles } from './index';

let w: World;
const must = <T>(r: { ok: boolean; data?: T; error?: { code: string } }): T => { if (!r.ok) throw new Error(`ожидался успех: ${r.error?.code}`); return r.data as T; };
const ids = (list: { id: string }[]) => list.map((a) => a.id);

let ads: string; let oldArt: string; let common: string; let own: string; let foreign: string;
beforeEach(async () => {
  await resetDb(); w = await makeWorld();
  ads = must(await upsertExpenseArticle(w.ctx.chief, { idempotencyKey: randomUUID(), name: 'Реклама' })).id;
  oldArt = must(await upsertExpenseArticle(w.ctx.chief, { idempotencyKey: randomUUID(), name: 'Старая статья' })).id;
  must(await setMoneyRefActive(w.ctx.chief, { kind: 'expense_article', id: oldArt, active: false }));
  common = must(await upsertIncomeArticle(w.ctx.chief, { idempotencyKey: randomUUID(), name: 'Продажа тары' })).id;
  own = must(await upsertIncomeArticle(w.ctx.chief, { idempotencyKey: randomUUID(), name: 'Аренда ИП-1', legalEntityId: LE.ip1, isRent: true, tenant: 'ООО Кафе' })).id;
  foreign = must(await upsertIncomeArticle(w.ctx.chief, { idempotencyKey: randomUUID(), name: 'Аренда ИП-3', legalEntityId: LE.ip3, isRent: true, tenant: 'ООО Чужое' })).id;
});

describe('A11: статьи разноса выписки', () => {
  it('бухгалтер по ИП получает действующие статьи расходов и доходы без статей чужих ИП', async () => {
    const got = must(await listBankArticles(w.ctx.ipacc));
    expect(ids(got.expense)).toContain(ads);
    expect(ids(got.expense)).not.toContain(oldArt);
    expect(got.expense.some((a) => a.systemCode)).toBe(true);
    expect(ids(got.income)).toEqual(expect.arrayContaining([common, own]));
    expect(ids(got.income)).not.toContain(foreign);
    const other = must(await listBankArticles(w.ctx.ipacc2));
    expect(ids(other.income)).toEqual(expect.arrayContaining([common, foreign]));
    expect(ids(other.income)).not.toContain(own);
  });

  it('гл. бухгалтер и учредитель — все действующие статьи, как раньше', async () => {
    for (const ctx of [w.ctx.chief, w.ctx.admin]) {
      const got = must(await listBankArticles(ctx));
      expect(ids(got.expense)).toContain(ads);
      expect(ids(got.expense)).not.toContain(oldArt);
      expect(ids(got.income)).toEqual(expect.arrayContaining([common, own, foreign]));
    }
  });

  it('роли без банка — FORBIDDEN', async () => {
    for (const ctx of [w.ctx.rest1, w.ctx.cashman, w.ctx.purchaser, w.ctx.warehouse]) {
      const res = await listBankArticles(ctx);
      expect(res.ok ? 'OK' : res.error.code).toBe('FORBIDDEN');
    }
  });
});
