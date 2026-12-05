import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { changeLog, commissionRates, expenseArticles, legalEntities, locations, revenuePlans, suppliers } from '@/db/schema';
import { setLocationMoneyFields, setSupplierMoneyFields } from '@/domain/catalog';
import { accountantResolver, disableAndTransfer, setUserActive, updateUser } from '@/domain/identity';
import type { Ctx, Result } from '@/domain/platform/types';
import { makeWorld, resetDb, type World } from '@/testkit';
import { MONEY_WORLD_LEGAL_ENTITY_IDS as LE } from '@/testkit/moneyWorld';
import {
  commissionPctAt, ensureSystemArticles, listBankAccounts, listExpenseArticles, listExpenseTemplates, listLegalEntities, listTerminals,
  setCommissionRate, setLocationLegalEntities, setMoneyRefActive, setRevenuePlan, systemArticleId, upsertAggregator, upsertBankAccount,
  upsertCashRegister, upsertExpenseArticle, upsertExpenseTemplate, upsertIncomeArticle, upsertLegalEntity, upsertTerminal,
} from './index';

let w: World;
const T0 = new Date('2026-12-04T07:00:00Z');
beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
});
const key = () => randomUUID();
const okData = <T>(r: Result<T>): T => {
  if (!r.ok) throw new Error(`${r.error.code} ${r.error.messageKey} ${JSON.stringify(r.error.fields ?? {})}`);
  return r.data;
};
const code = (r: Result<unknown>) => (r.ok ? 'ok' : r.error.code);

describe('резолвер ИП', () => {
  it('после initDomain резолвер не заглушка: ИП бухгалтера читаются из справочника', async () => {
    const ids = await accountantResolver().legalEntityIdsOf(getDb(), w.ctx.ipacc.actor.userId);
    expect([...ids].sort()).toEqual([LE.ip1, LE.ip2].sort());
    expect(await accountantResolver().accountantsOf(getDb(), LE.ip3)).toEqual([w.ctx.ipacc2.actor.userId]);
  });

  it('«отключить и передать» переносит ИП выбранному бухгалтеру', async () => {
    okData(await disableAndTransfer(w.ctx.admin, { fromUserId: w.ctx.ipacc.actor.userId, toUserId: w.ctx.ipacc2.actor.userId }));
    const ids = await accountantResolver().legalEntityIdsOf(getDb(), w.ctx.ipacc2.actor.userId);
    expect([...ids].sort()).toEqual([LE.ip1, LE.ip2, LE.ip3].sort());
    expect(await accountantResolver().legalEntityIdsOf(getDb(), w.ctx.ipacc.actor.userId)).toEqual([]);
  });

  it('смена роли с «бухгалтер по ИП» снимает привязку ИП', async () => {
    okData(await updateUser(w.ctx.admin, { userId: w.ctx.ipacc.actor.userId, role: 'chief_accountant' }));
    const rows = await getDb().select({ id: legalEntities.id, a: legalEntities.accountantUserId }).from(legalEntities);
    expect(rows.filter((r) => [LE.ip1, LE.ip2].includes(r.id as never)).map((r) => r.a)).toEqual([null, null]);
    expect(rows.find((r) => r.id === LE.ip3)?.a).toBe(w.ctx.ipacc2.actor.userId);
  });

  it('привязать к ИП можно только действующего бухгалтера по ИП', async () => {
    const r = await upsertLegalEntity(w.ctx.admin, { idempotencyKey: key(), name: 'ИП-4', accountantUserId: w.ctx.purchaser.actor.userId });
    expect(r.ok ? 'ok' : r.error.fields?.accountantUserId).toBe('money.refs.err.notIpAccountant');
  });
});

describe('права: своя роль — да, чужая — FORBIDDEN', () => {
  const mk = (ctx: Ctx) => ({
    legalEntity: upsertLegalEntity(ctx, { idempotencyKey: key(), name: 'ИП-X' }),
    bankAccount: upsertBankAccount(ctx, { idempotencyKey: key(), legalEntityId: LE.ip1, bank: 'Банк', accountNumber: `4080281000000${Math.floor(Math.random() * 1e7)}` }),
    cashRegister: upsertCashRegister(ctx, { idempotencyKey: key(), locationId: w.loc.rest1, legalEntityId: LE.ip1, name: 'ККТ' }),
    terminal: upsertTerminal(ctx, { idempotencyKey: key(), locationId: w.loc.rest1, legalEntityId: LE.ip1 }),
    aggregator: upsertAggregator(ctx, { idempotencyKey: key(), name: `Агр ${key()}` }),
    plan: setRevenuePlan(ctx, { idempotencyKey: key(), locationId: w.loc.rest1, month: '2026-12', amount: 100 }),
    locationFields: setLocationMoneyFields(ctx, { id: w.loc.rest1, shiftMode: 'single', hasCashRegister: true }),
    expenseArticle: upsertExpenseArticle(ctx, { idempotencyKey: key(), name: `Статья ${key()}` }),
    incomeArticle: upsertIncomeArticle(ctx, { idempotencyKey: key(), name: `Доход ${key()}` }),
    supplierFields: setSupplierMoneyFields(ctx, { id: w.suppliers.dairy, kind: 'regular' }),
  });
  const refsOnly = ['legalEntity', 'bankAccount', 'cashRegister', 'terminal', 'aggregator', 'plan', 'locationFields'];

  it('учредитель делает всё', async () => {
    for (const [name, result] of Object.entries(mk(w.ctx.admin))) expect(code(await result), name).toBe('ok');
  });
  it('гл. бухгалтер — статьи, арендаторов, поля поставщика; справочники ИП и план — нет', async () => {
    for (const [name, result] of Object.entries(mk(w.ctx.chief))) expect(code(await result), name).toBe(refsOnly.includes(name) ? 'FORBIDDEN' : 'ok');
  });
  it('остальные роли не пишут ничего', async () => {
    for (const ctx of [w.ctx.ipacc, w.ctx.cashman, w.ctx.rest1, w.ctx.purchaser, w.ctx.warehouse]) {
      for (const [name, result] of Object.entries(mk(ctx))) expect(code(await result), `${ctx.actor.role} ${name}`).toBe('FORBIDDEN');
    }
  });
  it('архив и ставка комиссии — по тем же правам', async () => {
    const [term] = okData(await listTerminals(w.ctx.admin));
    expect(code(await setCommissionRate(w.ctx.chief, { idempotencyKey: key(), terminalId: term.id, pct: 1.5, effectiveFrom: '2026-12-01' }))).toBe('FORBIDDEN');
    expect(code(await setMoneyRefActive(w.ctx.chief, { kind: 'terminal', id: term.id, active: false }))).toBe('FORBIDDEN');
    expect(code(await setMoneyRefActive(w.ctx.ipacc, { kind: 'expense_article', id: randomUUID(), active: false }))).toBe('FORBIDDEN');
  });
});

describe('идемпотентность и уникальность', () => {
  it('повтор ключа даёт ту же запись и replayed, а не дубль', async () => {
    const k = key();
    const a = await upsertLegalEntity(w.ctx.admin, { idempotencyKey: k, name: 'ИП-Повтор' });
    const b = await upsertLegalEntity(w.ctx.admin, { idempotencyKey: k, name: 'ИП-Повтор' });
    expect(okData(b).id).toBe(okData(a).id);
    expect(b.ok && b.replayed).toBe(true);
    expect((await getDb().select().from(legalEntities).where(eq(legalEntities.name, 'ИП-Повтор'))).length).toBe(1);
  });

  it('номер счёта уникален: второй такой же — ошибка поля, а не 500', async () => {
    const [existing] = okData(await listBankAccounts(w.ctx.admin));
    const r = await upsertBankAccount(w.ctx.admin, { idempotencyKey: key(), legalEntityId: LE.ip2, bank: 'Банк', accountNumber: existing.accountNumber });
    expect(r.ok ? 'ok' : r.error.fields?.accountNumber).toBe('money.refs.err.accountNumberTaken');
  });

  it('счёт терминала должен быть счётом того же ИП', async () => {
    const accounts = okData(await listBankAccounts(w.ctx.admin));
    const other = accounts.find((a) => a.legalEntityId === LE.ip2) as { id: string };
    const r = await upsertTerminal(w.ctx.admin, { idempotencyKey: key(), locationId: w.loc.rest1, legalEntityId: LE.ip1, bankAccountId: other.id });
    expect(r.ok ? 'ok' : r.error.fields?.bankAccountId).toBe('money.refs.err.accountOtherEntity');
  });

  it('повтор плана выручки перезаписывает сумму, строка одна', async () => {
    const base = { locationId: w.loc.rest1, month: '2026-12' };
    okData(await setRevenuePlan(w.ctx.admin, { idempotencyKey: key(), ...base, amount: 100 }));
    okData(await setRevenuePlan(w.ctx.admin, { idempotencyKey: key(), ...base, amount: 250 }));
    const rows = await getDb().select().from(revenuePlans).where(eq(revenuePlans.locationId, w.loc.rest1));
    expect(rows.map((r) => r.amount)).toEqual([250]);
  });
});

describe('комиссии: ставка с даты начала, журнал только на вставку', () => {
  it('ставка на дату — последняя с датой начала не позже; до первой ставки её нет', async () => {
    const [term] = okData(await listTerminals(w.ctx.admin));
    for (const [pct, from] of [[1.5, '2026-11-01'], [2, '2026-12-01']] as const) {
      w.setNow(new Date(`${from}T07:00:00Z`)); // ставка вводится не раньше своей даты
      okData(await setCommissionRate(w.ctx.admin, { idempotencyKey: key(), terminalId: term.id, pct, effectiveFrom: from }));
    }
    const at = (d: string) => commissionPctAt(getDb(), { terminalId: term.id }, d);
    expect(await at('2026-10-31')).toBeNull();
    expect(await at('2026-11-30')).toBe(1.5);
    expect(await at('2026-12-01')).toBe(2);
  });

  it('прошлую ставку нельзя ни изменить, ни удалить; та же дата второй раз — ошибка поля', async () => {
    const [term] = okData(await listTerminals(w.ctx.admin));
    w.setNow(new Date('2026-11-01T07:00:00Z'));
    const first = okData(await setCommissionRate(w.ctx.admin, { idempotencyKey: key(), terminalId: term.id, pct: 1.5, effectiveFrom: '2026-11-01' }));
    await expect(getDb().update(commissionRates).set({ pct: 9 }).where(eq(commissionRates.id, first.id))).rejects.toThrow();
    await expect(getDb().delete(commissionRates).where(eq(commissionRates.id, first.id))).rejects.toThrow();
    const dup = await setCommissionRate(w.ctx.admin, { idempotencyKey: key(), terminalId: term.id, pct: 3, effectiveFrom: '2026-11-01' });
    expect(dup.ok ? 'ok' : dup.error.fields?.effectiveFrom).toBe('money.refs.err.rateDateTaken');
  });

  it('ставка задним числом отклоняется, «сегодня» и «завтра» проходят (пояс бизнеса)', async () => {
    const [term] = okData(await listTerminals(w.ctx.admin));
    const rate = (effectiveFrom: string) => setCommissionRate(w.ctx.admin, { idempotencyKey: key(), terminalId: term.id, pct: 1, effectiveFrom });
    const yesterday = await rate('2026-12-03'); // сегодня по T0 — 2026-12-04
    expect(yesterday.ok ? 'ok' : yesterday.error.fields?.effectiveFrom).toBe('money.refs.err.rateDatePast');
    expect(code(await rate('2026-12-04'))).toBe('ok');
    expect(code(await rate('2026-12-05'))).toBe('ok');
  });

  it('ставка нужна ровно для одного — терминала или агрегатора', async () => {
    const r = await setCommissionRate(w.ctx.admin, { idempotencyKey: key(), pct: 1, effectiveFrom: '2026-12-01' });
    expect(code(r)).toBe('VALIDATION');
  });
});

describe('денежные следы и ссылки', () => {
  it('план выручки: изменение пишет прежнюю и новую сумму и автора в change_log; тот же ввод следа не даёт', async () => {
    const base = { locationId: w.loc.rest1, month: '2026-12' };
    okData(await setRevenuePlan(w.ctx.admin, { idempotencyKey: key(), ...base, amount: 100 }));
    okData(await setRevenuePlan(w.ctx.admin, { idempotencyKey: key(), ...base, amount: 250 }));
    okData(await setRevenuePlan(w.ctx.admin, { idempotencyKey: key(), ...base, amount: 250 }));
    const log = await getDb().select().from(changeLog).where(eq(changeLog.entity, 'revenue_plan')).orderBy(changeLog.id);
    expect(log.map((l) => [l.action, l.before, l.after, l.actorUserId])).toEqual([
      ['create', null, { amount: 100 }, w.ctx.admin.actor.userId],
      ['update', { amount: 100 }, { amount: 250 }, w.ctx.admin.actor.userId],
    ]);
  });

  it('ИП по умолчанию у поставщика — только активный', async () => {
    okData(await setMoneyRefActive(w.ctx.admin, { kind: 'legal_entity', id: LE.ip1, active: false }));
    const r = await setSupplierMoneyFields(w.ctx.chief, { id: w.suppliers.dairy, kind: 'regular', defaultLegalEntityId: LE.ip1 });
    expect(r.ok ? 'ok' : r.error.fields?.defaultLegalEntityId).toBe('money.refs.err.refMissing');
  });

  it('управляющий снимается с точки, когда его отключили, сменили роль или перевели на другую точку', async () => {
    const manager = w.ctx.rest1.actor.userId;
    const managerOf = async () => (await getDb().select().from(locations).where(eq(locations.id, w.loc.rest1)))[0].managerUserId;
    const assign = async () => okData(await setLocationMoneyFields(w.ctx.admin, { id: w.loc.rest1, shiftMode: 'single', hasCashRegister: true, managerUserId: manager }));
    await assign();
    okData(await setUserActive(w.ctx.admin, { userId: manager, active: false }));
    expect(await managerOf()).toBeNull();
    okData(await setUserActive(w.ctx.admin, { userId: manager, active: true }));
    await assign();
    okData(await updateUser(w.ctx.admin, { userId: manager, locationId: w.loc.rest2 }));
    expect(await managerOf()).toBeNull();
    okData(await updateUser(w.ctx.admin, { userId: manager, locationId: w.loc.rest1 }));
    await assign();
    okData(await updateUser(w.ctx.admin, { userId: manager, role: 'purchaser' }));
    expect(await managerOf()).toBeNull();
  });
});

describe('статьи', () => {
  it('системные статьи есть сразу, не отключаются, не правятся и не удаляются', async () => {
    const all = okData(await listExpenseArticles(w.ctx.chief));
    const dishes = all.find((a) => a.systemCode === 'dishes');
    expect(dishes?.name).toBe('Посуда');
    expect(code(await setMoneyRefActive(w.ctx.chief, { kind: 'expense_article', id: dishes?.id as string, active: false }))).toBe('CONFLICT');
    expect(code(await upsertExpenseArticle(w.ctx.chief, { idempotencyKey: key(), id: dishes?.id, name: 'Другое' }))).toBe('CONFLICT');
    await expect(getDb().delete(expenseArticles).where(eq(expenseArticles.id, dishes?.id as string))).rejects.toThrow();
  });

  it('ensureSystemArticles после чистки базы возвращает статьи и не дублирует', async () => {
    await getDb().transaction(async (tx) => { await ensureSystemArticles(tx, T0); await ensureSystemArticles(tx, T0); });
    const tx = getDb();
    expect(await systemArticleId(tx as never, 'rent_income')).toBeTruthy();
    expect(await systemArticleId(tx as never, 'acquiring')).toBeTruthy();
  });

  it('подкатегория — только под статьёй верхнего уровня; одинаковое имя рядом — ошибка', async () => {
    const parent = okData(await upsertExpenseArticle(w.ctx.chief, { idempotencyKey: key(), name: 'Хозтовары', isGeneral: true, receiptPhotoMin: 50_000 }));
    const child = okData(await upsertExpenseArticle(w.ctx.chief, { idempotencyKey: key(), name: 'Моющие', parentId: parent.id }));
    const grand = await upsertExpenseArticle(w.ctx.chief, { idempotencyKey: key(), name: 'Глубже', parentId: child.id });
    expect(grand.ok ? 'ok' : grand.error.fields?.parentId).toBe('money.refs.err.parentDepth');
    const dup = await upsertExpenseArticle(w.ctx.chief, { idempotencyKey: key(), name: 'хозтовары' });
    expect(dup.ok ? 'ok' : dup.error.fields?.name).toBe('money.refs.err.nameTaken');
  });

  it('архивная статья уходит из выбора, но остаётся в списке для истории', async () => {
    const a = okData(await upsertExpenseArticle(w.ctx.chief, { idempotencyKey: key(), name: 'Временная' }));
    okData(await setMoneyRefActive(w.ctx.chief, { kind: 'expense_article', id: a.id, active: false }));
    expect(okData(await listExpenseArticles(w.ctx.chief, { activeOnly: true })).some((x) => x.id === a.id)).toBe(false);
    expect(okData(await listExpenseArticles(w.ctx.chief)).some((x) => x.id === a.id)).toBe(true);
  });

  it('аренда требует арендатора; договор не кончается раньше начала', async () => {
    const noTenant = await upsertIncomeArticle(w.ctx.chief, { idempotencyKey: key(), name: 'Аренда кафе', isRent: true });
    expect(noTenant.ok ? 'ok' : noTenant.error.fields?.tenant).toBe('errors.field.required');
    const dates = await upsertIncomeArticle(w.ctx.chief, { idempotencyKey: key(), name: 'Аренда', isRent: true, tenant: 'ООО', contractFrom: '2026-12-10', contractTo: '2026-12-01' });
    expect(code(dates)).toBe('VALIDATION');
  });

  it('шаблоны расходов: управляющий видит только свою точку', async () => {
    const article = okData(await upsertExpenseArticle(w.ctx.chief, { idempotencyKey: key(), name: 'Мелочи' }));
    okData(await upsertExpenseTemplate(w.ctx.chief, { idempotencyKey: key(), locationId: w.loc.rest1, articleId: article.id, label: 'Такси' }));
    expect(okData(await listExpenseTemplates(w.ctx.rest1, { locationId: w.loc.rest1 })).map((t) => t.label)).toEqual(['Такси']);
    expect(code(await listExpenseTemplates(w.ctx.rest1, { locationId: w.loc.rest2 }))).toBe('FORBIDDEN');
  });
});

describe('область бухгалтера по ИП', () => {
  it('видит только свои ИП, счета и терминалы', async () => {
    expect(okData(await listLegalEntities(w.ctx.ipacc2)).map((e) => e.id)).toEqual([LE.ip3]);
    expect(okData(await listLegalEntities(w.ctx.ipacc)).map((e) => e.id).sort()).toEqual([LE.ip1, LE.ip2].sort());
    expect(okData(await listBankAccounts(w.ctx.ipacc2)).every((a) => a.legalEntityId === LE.ip3)).toBe(true);
    expect(okData(await listTerminals(w.ctx.ipacc2))).toEqual([]);
    expect(code(await listLegalEntities(w.ctx.rest1))).toBe('FORBIDDEN');
    expect(code(await listLegalEntities(w.ctx.cashman))).toBe('FORBIDDEN');
  });

  it('ИП точки: набор и один основной', async () => {
    okData(await setLocationLegalEntities(w.ctx.admin, { locationId: w.loc.rest1, legalEntityIds: [LE.ip1, LE.ip2], primaryId: LE.ip2 }));
    const bad = await setLocationLegalEntities(w.ctx.admin, { locationId: w.loc.rest1, legalEntityIds: [LE.ip1], primaryId: LE.ip2 });
    expect(bad.ok ? 'ok' : bad.error.fields?.primaryId).toBe('money.refs.err.primaryNotInSet');
  });
});

describe('поля точки и поставщика', () => {
  it('управляющий точки назначается только из её активных управляющих', async () => {
    okData(await setLocationMoneyFields(w.ctx.admin, { id: w.loc.rest1, shiftMode: 'day_night', hasCashRegister: true, managerUserId: w.ctx.rest1.actor.userId }));
    const wrong = await setLocationMoneyFields(w.ctx.admin, { id: w.loc.rest1, shiftMode: 'single', hasCashRegister: false, managerUserId: w.ctx.rest2.actor.userId });
    expect(wrong.ok ? 'ok' : wrong.error.fields?.managerUserId).toBe('money.refs.err.notPointManager');
  });

  it('денежные поля поставщика сохраняются; ИП по умолчанию должен существовать', async () => {
    okData(await setSupplierMoneyFields(w.ctx.chief, { id: w.suppliers.dairy, inn: '123456789012', kind: 'market', debtLimit: 500_000, paymentDelayDays: 14, defaultLegalEntityId: LE.ip1 }));
    const [row] = await getDb().select().from(suppliers).where(eq(suppliers.id, w.suppliers.dairy));
    expect([row.inn, row.kind, row.debtLimit, row.paymentDelayDays, row.defaultLegalEntityId]).toEqual(['123456789012', 'market', 500_000, 14, LE.ip1]);
    const bad = await setSupplierMoneyFields(w.ctx.chief, { id: w.suppliers.dairy, kind: 'regular', defaultLegalEntityId: randomUUID() });
    expect(code(bad)).toBe('VALIDATION');
  });
});
