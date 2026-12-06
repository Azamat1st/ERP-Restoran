'use server';

import { revalidatePath } from 'next/cache';
import {
  createLocation, createProduct, createSupplier, setLocationActive, setMinStock, setProductActive, setSupplierActive, updateLocation,
  updateProduct, updateSettings, updateSupplier,
} from '@/domain/catalog';
import {
  createUser, createWorker, disableAndTransfer, resetUserPassword, setServedLocations, resetWorkerPin, setUserActive, setWorkerActive, updateUser, updateWorker,
} from '@/domain/identity';
import type { BaseUnit, CexKind, Ctx, Locale, LocationType, Result, Role } from '@/domain/platform/types';
import type { FormValues } from '@/ui/identity/EntityForm';
import { actionCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';
import { parseDecimal } from '@/ui/kit/numbers';
import { settingsInputFromForm } from './settingsInput';

// Server actions справочников и настроек: только переводят форму во вход команды домена и возвращают её Result.
const str = (v: FormValues[string] | undefined) => String(v ?? '').trim();
const orNull = (v: FormValues[string] | undefined) => str(v) || null;
const PACK_SLOTS = [1, 2, 3];
/** Пусто → null; разбор — парсерами кита; не число → NaN, его отклонит zod команды с ошибкой под полем. */
const decimal = (v: FormValues[string] | undefined) => (str(v) === '' ? null : (parseDecimal(str(v)) ?? Number.NaN));

async function run(name: string, fn: (ctx: Ctx) => Promise<Result<unknown>>) {
  return guardAction(name, async () => {
    const ctx = await actionCtx();
    if (!ctx.ok) return ctx;
    const result = await fn(ctx.data);
    if (result.ok) revalidatePath('/a', 'layout');
    return result;
  });
}

export async function saveUserAction(id: string | null, v: FormValues, key: string) {
  const common = { fullName: str(v.fullName), role: str(v.role) as Role, locationId: orNull(v.locationId), locale: str(v.locale) as Locale };
  return run('directory.user', (ctx) => (id ? updateUser(ctx, { userId: id, ...common })
    : createUser(ctx, { idempotencyKey: key, ...common, login: str(v.login), tempPassword: String(v.tempPassword ?? '') })));
}
export async function resetPasswordAction(id: string, v: FormValues) {
  return run('directory.resetPassword', (ctx) => resetUserPassword(ctx, { userId: id, tempPassword: String(v.tempPassword ?? '') }));
}
export async function setUserActiveAction(id: string, active: boolean) {
  return run('directory.userActive', (ctx) => setUserActive(ctx, { userId: id, active }));
}

export async function saveWorkerAction(id: string | null, v: FormValues, key: string) {
  return run('directory.worker', (ctx) => (id ? updateWorker(ctx, { workerId: id, fullName: str(v.fullName), locationId: str(v.locationId) })
    : createWorker(ctx, { idempotencyKey: key, fullName: str(v.fullName), locationId: str(v.locationId), pin: str(v.pin) })));
}
export async function resetPinAction(id: string, v: FormValues) {
  return run('directory.resetPin', (ctx) => resetWorkerPin(ctx, { workerId: id, pin: str(v.pin) }));
}
export async function setWorkerActiveAction(id: string, active: boolean) {
  return run('directory.workerActive', (ctx) => setWorkerActive(ctx, { workerId: id, active }));
}

export async function saveLocationAction(id: string | null, v: FormValues, key: string) {
  const type = str(v.type) as LocationType;
  // Вид цеха виден в форме только у цеха: у другого типа поле скрыто и не уходит в команду.
  const data = { name: str(v.name), type, cexKind: type === 'cex' ? (str(v.cexKind) as CexKind) : undefined };
  return run('directory.location', (ctx) => (id ? updateLocation(ctx, { id, ...data }) : createLocation(ctx, { idempotencyKey: key, ...data })));
}
export async function setLocationActiveAction(id: string, active: boolean) {
  return run('directory.locationActive', (ctx) => setLocationActive(ctx, { id, active }));
}

function productInput(v: FormValues) {
  return {
    name: str(v.name), group: orNull(v.group), baseUnit: str(v.baseUnit) as BaseUnit, isMeat: v.isMeat === true, hasPieces: v.hasPieces === true,
    supplyLocationId: orNull(v.supplyLocationId),
    cutFromProductId: orNull(v.cutFromProductId), yieldPct: decimal(v.yieldPct),
    packUnits: PACK_SLOTS.filter((n) => str(v[`pack${n}Name`]) || str(v[`pack${n}Factor`]))
      .map((n) => ({ name: str(v[`pack${n}Name`]), factor: decimal(v[`pack${n}Factor`]) ?? Number.NaN })),
  };
}
export async function saveProductAction(id: string | null, v: FormValues, key: string) {
  return run('directory.product', (ctx) => (id ? updateProduct(ctx, { id, ...productInput(v) }) : createProduct(ctx, { idempotencyKey: key, ...productInput(v) })));
}
export async function setProductActiveAction(id: string, active: boolean) {
  return run('directory.productActive', (ctx) => setProductActive(ctx, { id, active }));
}

export async function saveSupplierAction(id: string | null, v: FormValues, key: string) {
  const data = { name: str(v.name), phone: orNull(v.phone), note: orNull(v.note) };
  return run('directory.supplier', (ctx) => (id ? updateSupplier(ctx, { id, ...data }) : createSupplier(ctx, { idempotencyKey: key, ...data })));
}
export async function setSupplierActiveAction(id: string, active: boolean) {
  return run('directory.supplierActive', (ctx) => setSupplierActive(ctx, { id, active }));
}

export async function setMinStockAction(v: FormValues) {
  return run('directory.minStock', (ctx) => setMinStock(ctx, { productId: str(v.productId), locationId: str(v.locationId), minQty: decimal(v.minQty) }));
}
export async function clearMinStockAction(productId: string, locationId: string) {
  return run('directory.minStockClear', (ctx) => setMinStock(ctx, { productId, locationId, minQty: null }));
}

/** Форма одной группы настроек; разбор — `settingsInputFromForm`. */
export async function saveSettingsAction(v: FormValues) {
  return run('settings.update', (ctx) => updateSettings(ctx, settingsInputFromForm(v)));
}

/** Точки менеджера кассы; пусто — все. */
export async function setServedLocationsAction(userId: string, locationIds: string[]) {
  return run('directory.servedLocations', (ctx) => setServedLocations(ctx, { userId, locationIds }));
}

/** «Отключить и передать»: ИП, точки и тревоги уходят человеку той же роли. */
export async function disableAndTransferAction(fromUserId: string, toUserId: string) {
  return run('directory.disableAndTransfer', (ctx) => disableAndTransfer(ctx, { fromUserId, toUserId }));
}
