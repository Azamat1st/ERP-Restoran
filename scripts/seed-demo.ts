// npm run seed:demo — демо-данные с видимой пометкой «[демо]» (§2). Первый запуск ничего демонстрационного не создаёт:
// скрипт работает только после настройки, от имени первого активного админа, и заводит СВОИ точки «[демо] …» —
// демо-люди, работники и товары ложатся только на них; реальные точки после /setup не трогаются.
// Повторный запуск ничего не дублирует (ключи идемпотентности постоянные). Пароли и PIN не печатаются: админ задаёт их сбросом.
import { randomBytes } from 'node:crypto';
import { and, asc, eq } from 'drizzle-orm';
import { closeDb, getDb } from '@/db/client';
import { users } from '@/db/schema';
import { createLocation, createProduct, createSupplier, listLocations } from '@/domain/catalog';
import { createUser, createWorker } from '@/domain/identity';
import { clock } from '@/domain/platform';
import type { Ctx, Id, LocationType, Result } from '@/domain/platform/types';

const TAG = '[демо]';
const SEED_SESSION = '00000000-0000-4000-8000-000000000000';
const randomSecret = () => randomBytes(12).toString('base64url');
const randomPin = () => String(100000 + (randomBytes(3).readUIntBE(0, 3) % 900000));
const DEMO_LOCATIONS: { type: LocationType; name: string }[] = [
  { type: 'warehouse', name: `${TAG} Склад` }, { type: 'cex', name: `${TAG} Цех` },
  { type: 'restaurant', name: `${TAG} Ресторан` }, { type: 'market', name: `${TAG} Маркет` },
];

const TAKEN = 'taken' as const;
/** Пропускается только «уже занято» у названного поля (повторный запуск); любая другая ошибка роняет скрипт. */
function check<T>(label: string, result: Result<T>, taken: { field: string; messageKey: string }): T | typeof TAKEN {
  if (result.ok) return result.data;
  const { code, messageKey, fields } = result.error;
  if (code === 'VALIDATION' && fields?.[taken.field] === taken.messageKey && Object.keys(fields).length === 1) return TAKEN;
  throw new Error(`${label}: ${code} ${messageKey}${fields ? ` ${JSON.stringify(fields)}` : ''}`);
}

async function adminCtx(): Promise<Ctx> {
  const [admin] = await getDb().select().from(users).where(and(eq(users.role, 'admin'), eq(users.isActive, true))).orderBy(asc(users.createdAt)).limit(1);
  if (!admin) throw new Error('Сначала выполните первую настройку (/setup): демо-данные создаются от имени админа');
  return { actor: { userId: admin.id, fullName: admin.fullName, role: 'admin', locationId: null, locale: admin.locale, sessionId: SEED_SESSION, deviceId: null },
    now: clock.now(), actingLocationId: null };
}

/** Своя демо-точка: создаётся по постоянному ключу; если название уже занято — берётся точка с этим названием. */
async function demoLocation(ctx: Ctx, loc: { type: LocationType; name: string }): Promise<Id> {
  const created = check(`location ${loc.type}`, await createLocation(ctx, { idempotencyKey: `demo:location:${loc.type}`, ...loc }),
    { field: 'name', messageKey: 'catalog.location.nameTaken' });
  if (created !== TAKEN) return created.id;
  const all = await listLocations(ctx, {});
  const existing = all.ok ? all.data.find((l) => l.name === loc.name && l.type === loc.type) : undefined;
  if (!existing) throw new Error(`Название «${loc.name}» занято точкой другого типа`);
  return existing.id;
}

async function main(): Promise<void> {
  const ctx = await adminCtx();
  // Маркет создаётся для полноты набора типов; людей на него сид не ставит.
  const [warehouse, cex, restaurant] = await Promise.all(DEMO_LOCATIONS.map((l) => demoLocation(ctx, l)));
  const productTaken = { field: 'name', messageKey: 'catalog.product.nameTaken' };
  const products = [
    { key: 'rice', name: `${TAG} Рис`, baseUnit: 'kg', packUnits: [{ name: 'мешок', factor: 25 }], isMeat: false, hasPieces: false, supplyLocationId: warehouse },
    { key: 'water', name: `${TAG} Вода`, baseUnit: 'pcs', packUnits: [{ name: 'упаковка', factor: 6 }], isMeat: false, hasPieces: false, supplyLocationId: warehouse },
    { key: 'carcass', name: `${TAG} Туша барана`, baseUnit: 'kg', packUnits: [], isMeat: true, hasPieces: true, supplyLocationId: null },
    { key: 'lamb', name: `${TAG} Баранина`, baseUnit: 'kg', packUnits: [], isMeat: true, hasPieces: false, supplyLocationId: cex },
    { key: 'milk', name: `${TAG} Молоко`, baseUnit: 'l', packUnits: [], isMeat: false, hasPieces: false, supplyLocationId: null },
  ] as const;
  for (const { key, ...p } of products) {
    check(`product ${key}`, await createProduct(ctx, { idempotencyKey: `demo:product:${key}`, ...p, group: TAG, packUnits: [...p.packUnits] }), productTaken);
  }
  for (const [key, name] of [['meat', 'Мясной двор'], ['dairy', 'Молочная ферма']] as const) {
    check(`supplier ${key}`, await createSupplier(ctx, { idempotencyKey: `demo:supplier:${key}`, name: `${TAG} ${name}`, note: TAG }),
      { field: 'name', messageKey: 'catalog.supplier.nameTaken' });
  }
  const people = [
    { login: 'demo.purchaser', fullName: `${TAG} Закупщик`, role: 'purchaser', locationId: null },
    { login: 'demo.warehouse', fullName: `${TAG} Приёмщик склада`, role: 'warehouse_receiver', locationId: warehouse },
    { login: 'demo.cex', fullName: `${TAG} Приёмщик цеха`, role: 'cex_receiver', locationId: cex },
    { login: 'demo.manager', fullName: `${TAG} Менеджер ресторана`, role: 'point_manager', locationId: restaurant },
  ] as const;
  for (const u of people) {
    check(`user ${u.login}`, await createUser(ctx, { idempotencyKey: `demo:user:${u.login}`, ...u, locale: 'ru', tempPassword: randomSecret() }),
      { field: 'login', messageKey: 'identity.login.taken' });
  }
  const noTaken = { field: '-', messageKey: '-' };
  check('worker loader', await createWorker(ctx, { idempotencyKey: 'demo:worker:loader', fullName: `${TAG} Грузчик`, locationId: warehouse, pin: randomPin() }), noTaken);
  check('worker cex', await createWorker(ctx, { idempotencyKey: 'demo:worker:cex', fullName: `${TAG} Работник цеха`, locationId: cex, pin: randomPin() }), noTaken);
  console.log('seed:demo: готово — точки «[демо] …» и на них сотрудники, работники и товары. Пароли и PIN задайте сбросом в справочнике.');
}

main()
  .catch((error: unknown) => {
    console.error('seed:demo:', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
