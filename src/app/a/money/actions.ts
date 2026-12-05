'use server';

import { revalidatePath } from 'next/cache';
import { setLocationMoneyFields, setSupplierMoneyFields } from '@/domain/catalog';
import {
  listLocationLegalEntities, postOpeningBalance, setLocationLegalEntities, setCommissionRate, setMoneyRefActive, setRevenuePlan, upsertAggregator, upsertBankAccount, upsertCashRegister,
  upsertExpenseArticle, upsertExpenseTemplate, upsertIncomeArticle, upsertLegalEntity, upsertTerminal, type PlaceRef, type RefKind,
} from '@/domain/money';
import type { Ctx, Result } from '@/domain/platform/types';
import type { FormValues } from '@/ui/identity/EntityForm';
import { actionCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';
import { parseDecimal, parseMoney } from '@/ui/kit/numbers';

// Server actions справочников денег: форма → вход команды домена → Result. Права и проверки — в командах.
const str = (v: FormValues[string] | undefined) => String(v ?? '').trim();
const orNull = (v: FormValues[string] | undefined) => str(v) || null;
const rubles = (v: FormValues[string] | undefined) => (str(v) === '' ? null : (parseMoney(str(v)) ?? Number.NaN));
const number = (v: FormValues[string] | undefined) => (str(v) === '' ? null : (parseDecimal(str(v)) ?? Number.NaN));
const flag = (v: FormValues[string] | undefined) => v === true || v === 'true';

async function run(name: string, fn: (ctx: Ctx) => Promise<Result<unknown>>) {
  return guardAction(name, async () => {
    const ctx = await actionCtx();
    if (!ctx.ok) return ctx;
    const result = await fn(ctx.data);
    if (result.ok) revalidatePath('/a', 'layout');
    return result;
  });
}
const withId = (id: string | null) => (id ? { id } : {});

export const saveLegalEntityAction = async (id: string | null, v: FormValues, key: string) =>
  run('money.legalEntity', (ctx) => upsertLegalEntity(ctx, { idempotencyKey: key, ...withId(id), name: str(v.name), inn: orNull(v.inn), taxRegime: orNull(v.taxRegime), accountantUserId: orNull(v.accountantUserId) }));

export const saveBankAccountAction = async (id: string | null, v: FormValues, key: string) =>
  run('money.bankAccount', (ctx) => upsertBankAccount(ctx, { idempotencyKey: key, ...withId(id), legalEntityId: str(v.legalEntityId), bank: str(v.bank), accountNumber: str(v.accountNumber) }));

export const saveCashRegisterAction = async (id: string | null, v: FormValues, key: string) =>
  run('money.cashRegister', (ctx) => upsertCashRegister(ctx, { idempotencyKey: key, ...withId(id), locationId: str(v.locationId), legalEntityId: str(v.legalEntityId), name: str(v.name), hasCumulativeTotal: flag(v.hasCumulativeTotal) }));

export const saveTerminalAction = async (id: string | null, v: FormValues, key: string) =>
  run('money.terminal', (ctx) => upsertTerminal(ctx, { idempotencyKey: key, ...withId(id), locationId: str(v.locationId), legalEntityId: str(v.legalEntityId), bankAccountId: orNull(v.bankAccountId), reconCode: orNull(v.reconCode) }));

export const saveAggregatorAction = async (id: string | null, v: FormValues, key: string) =>
  run('money.aggregator', (ctx) => upsertAggregator(ctx, { idempotencyKey: key, ...withId(id), name: str(v.name), payeeMatch: orNull(v.payeeMatch) }));

/** Ставка: поле `target` — «terminal:<id>» или «aggregator:<id>». */
export const saveRateAction = async (v: FormValues, key: string) => {
  const [kind, targetId] = str(v.target).split(':');
  return run('money.rate', (ctx) => setCommissionRate(ctx, {
    idempotencyKey: key, terminalId: kind === 'terminal' ? targetId : null, aggregatorId: kind === 'aggregator' ? targetId : null,
    pct: number(v.pct) ?? Number.NaN, effectiveFrom: str(v.effectiveFrom),
  }));
};

export const saveExpenseArticleAction = async (id: string | null, v: FormValues, key: string) =>
  run('money.expenseArticle', (ctx) => upsertExpenseArticle(ctx, { idempotencyKey: key, ...withId(id), name: str(v.name), parentId: orNull(v.parentId), isGeneral: flag(v.isGeneral), receiptPhotoMin: rubles(v.receiptPhotoMin) }));

export const saveIncomeArticleAction = async (id: string | null, v: FormValues, key: string) =>
  run('money.incomeArticle', (ctx) => upsertIncomeArticle(ctx, {
    idempotencyKey: key, ...withId(id), name: str(v.name), locationId: orNull(v.locationId), legalEntityId: orNull(v.legalEntityId),
    recurrence: str(v.recurrence) === 'monthly' ? 'monthly' : 'none', expectedAmount: rubles(v.expectedAmount), dayOfMonth: number(v.dayOfMonth),
    isRent: flag(v.isRent), tenant: orNull(v.tenant), premises: orNull(v.premises), contractFrom: orNull(v.contractFrom), contractTo: orNull(v.contractTo),
  }));

export const saveTemplateAction = async (id: string | null, v: FormValues, key: string) =>
  run('money.template', (ctx) => upsertExpenseTemplate(ctx, { idempotencyKey: key, ...withId(id), locationId: str(v.locationId), articleId: str(v.articleId), label: str(v.label) }));

export const setRefActiveAction = async (kind: RefKind, id: string, active: boolean) =>
  run('money.refActive', (ctx) => setMoneyRefActive(ctx, { kind, id, active }));

export const savePlanAction = async (locationId: string, month: string, v: FormValues, key: string) =>
  run('money.plan', (ctx) => setRevenuePlan(ctx, { idempotencyKey: key, locationId, month, amount: rubles(v.amount) ?? Number.NaN }));

/** Денежные поля точки и её основной ИП: ИП меняется, только если поле пришло; остальные ИП точки остаются. */
export const saveLocationFieldsAction = async (id: string, v: FormValues) =>
  run('money.locationFields', async (ctx) => {
    const saved = await setLocationMoneyFields(ctx, {
      id, shiftMode: str(v.shiftMode) === 'day_night' ? 'day_night' : 'single', hasCashRegister: flag(v.hasCashRegister), managerUserId: orNull(v.managerUserId),
    });
    if (!saved.ok || v.legalEntityId === undefined) return saved;
    const current = await listLocationLegalEntities(ctx);
    if (!current.ok) return current;
    const primaryId = orNull(v.legalEntityId);
    const others = current.data.filter((r) => r.locationId === id && r.legalEntityId !== primaryId).map((r) => r.legalEntityId);
    return setLocationLegalEntities(ctx, { locationId: id, legalEntityIds: primaryId ? [primaryId, ...others] : [], primaryId });
  });

export const saveSupplierFieldsAction = async (id: string, v: FormValues) =>
  run('money.supplierFields', (ctx) => setSupplierMoneyFields(ctx, {
    id, inn: orNull(v.inn), kind: str(v.kind) === 'market' ? 'market' : str(v.kind) === 'service' ? 'service' : 'regular', debtLimit: rubles(v.debtLimit),
    paymentDelayDays: number(v.paymentDelayDays), defaultLegalEntityId: orNull(v.defaultLegalEntityId),
  }));

/** Начальный остаток: поле `place` — «main_cash», «point_till:<id>» или «bank_account:<id>:<ИП>». */
export const saveOpeningAction = async (v: FormValues, key: string) => {
  const [kind, refId, legalEntityId] = str(v.place).split(':');
  const place: PlaceRef = kind === 'point_till' ? { kind, locationId: refId } : kind === 'bank_account' ? { kind, refId, legalEntityId } : { kind: 'main_cash' };
  return run('money.opening', (ctx) => postOpeningBalance(ctx, { idempotencyKey: key, place, amount: rubles(v.amount) ?? Number.NaN }));
};
