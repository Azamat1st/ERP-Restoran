import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { hash } from '@node-rs/argon2';
import { getDb } from '@/db/client';
import { files, locations, products, sessions, settings, suppliers, userLocations, users, workers } from '@/db/schema';
import { clock } from '@/domain/platform/clock';
import { config } from '@/domain/platform/config';
import { DEFAULT_CURRENCY, DEFAULT_THRESHOLDS } from '@/domain/platform/defaults';
import type { Actor, Ctx, Id, LocationType, Role } from '@/domain/platform/types';
import { extendMoneyWorld, MONEY_WORLD_LEGAL_ENTITIES_BY_ACCOUNTANT, REST_WORKER_PIN } from './moneyWorld';

export type PhotoPurpose = 'receipt' | 'invoice' | 'goods' | 'scale' | 'damage' | 'suggestion' | 'z_report';

export type World = {
  ctx: {
    admin: Ctx; admin2: Ctx; purchaser: Ctx; purchaser2: Ctx; warehouse: Ctx; cex: Ctx; rest1: Ctx; rest2: Ctx; market: Ctx;
    /** Второй круг: гл. бухгалтер, бух. по ИП (ИП-1 и ИП-2; ipacc2 — ИП-3), менеджеры кассы (cashman — все точки, cashman2 — только rest1). */
    chief: Ctx; ipacc: Ctx; ipacc2: Ctx; cashman: Ctx; cashman2: Ctx;
  };
  loc: { warehouse: Id; cex: Id; rest1: Id; rest2: Id; market: Id };
  workers: { loader: { id: Id; pin: string }; cexWorkers: { id: Id; pin: string }[]; rest1Worker: { id: Id; pin: string } };
  products: { rice: Id; water: Id; lambCarcass: Id; lambMeat: Id; milk: Id };
  suppliers: { meatYard: Id; dairy: Id; marketSeller: Id };
  setNow(d: Date): void;
};

type LocKey = keyof World['loc'];
type CtxKey = keyof World['ctx'];

/** Пароль всех учёток мира (логин = ключ ctx: admin, purchaser, warehouse …). */
export const WORLD_PASSWORD = 'world-password-1';
/** Часовой пояс мира — нарочно не UTC, чтобы ловить ошибки границ дня. */
export const WORLD_TIMEZONE = 'Asia/Tashkent';
const LOADER_PIN = '1357';
const CEX_PINS = ['2468', '3579', '4680'];
const SERVED_BY_CASHMAN2: LocKey[] = ['rest1'];

const LOCATIONS: { key: LocKey; name: string; type: LocationType }[] = [
  { key: 'warehouse', name: 'Склад', type: 'warehouse' },
  { key: 'cex', name: 'Цех', type: 'cex' },
  { key: 'rest1', name: 'Ресторан 1', type: 'restaurant' },
  { key: 'rest2', name: 'Ресторан 2', type: 'restaurant' },
  { key: 'market', name: 'Маркет', type: 'market' },
];

const USERS: { key: CtxKey; fullName: string; role: Role; loc: LocKey | null }[] = [
  { key: 'admin', fullName: 'Админ 1', role: 'admin', loc: null },
  { key: 'admin2', fullName: 'Админ 2', role: 'admin', loc: null },
  { key: 'purchaser', fullName: 'Закупщик 1', role: 'purchaser', loc: null },
  { key: 'purchaser2', fullName: 'Закупщик 2', role: 'purchaser', loc: null },
  { key: 'warehouse', fullName: 'Приёмщик склада', role: 'warehouse_receiver', loc: 'warehouse' },
  { key: 'cex', fullName: 'Приёмщик цеха', role: 'cex_receiver', loc: 'cex' },
  { key: 'rest1', fullName: 'Менеджер ресторана 1', role: 'point_manager', loc: 'rest1' },
  { key: 'rest2', fullName: 'Менеджер ресторана 2', role: 'point_manager', loc: 'rest2' },
  { key: 'market', fullName: 'Менеджер маркета', role: 'point_manager', loc: 'market' },
  { key: 'chief', fullName: 'Главный бухгалтер', role: 'chief_accountant', loc: null },
  { key: 'ipacc', fullName: 'Бухгалтер по ИП 1', role: 'ip_accountant', loc: null },
  { key: 'ipacc2', fullName: 'Бухгалтер по ИП 2', role: 'ip_accountant', loc: null },
  { key: 'cashman', fullName: 'Менеджер кассы (все точки)', role: 'cash_manager', loc: null },
  { key: 'cashman2', fullName: 'Менеджер кассы (Ресторан 1)', role: 'cash_manager', loc: null },
];

// argon2 медленный нарочно; хэши считаются один раз на процесс.
const hashCache = new Map<string, Promise<string>>();
function cachedHash(secret: string): Promise<string> {
  let value = hashCache.get(secret);
  if (!value) {
    value = hash(secret);
    hashCache.set(secret, value);
  }
  return value;
}

function makeCtx(actor: Actor, actingLocationId: Id | null): Ctx {
  // now — геттер: setNow двигает время всех ctx сразу.
  return Object.defineProperty({ actor, actingLocationId }, 'now', { get: () => clock.now(), enumerable: true }) as Ctx;
}

const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');

/** Общий набор людей, точек и товаров (§18). Вызывать после resetDb(). */
export async function makeWorld(): Promise<World> {
  const now = clock.now();
  const [passwordHash, loaderPinHash, restPinHash, ...cexPinHashes] = await Promise.all([
    cachedHash(WORLD_PASSWORD), cachedHash(LOADER_PIN), cachedHash(REST_WORKER_PIN), ...CEX_PINS.map(cachedHash),
  ]);

  return getDb().transaction(async (tx) => {
    await tx.insert(settings).values({
      id: 1, timezone: WORLD_TIMEZONE, currencyCode: DEFAULT_CURRENCY.code, currencySymbol: DEFAULT_CURRENCY.symbol,
      thresholds: DEFAULT_THRESHOLDS, updatedAt: now,
    });

    const locRows = await tx.insert(locations)
      .values(LOCATIONS.map((l) => ({ name: l.name, type: l.type, cexKind: l.type === 'cex' ? ('meat' as const) : null, isPlaceholderName: true, createdAt: now })))
      .returning({ id: locations.id });
    const loc = Object.fromEntries(LOCATIONS.map((l, i) => [l.key, locRows[i].id])) as World['loc'];

    const userRows = await tx.insert(users)
      .values(USERS.map((u) => ({
        fullName: u.fullName, login: u.key, passwordHash, role: u.role, locationId: u.loc ? loc[u.loc] : null,
        locale: 'ru' as const, createdAt: now,
      })))
      .returning({ id: users.id });
    const sessionRows = await tx.insert(sessions)
      .values(userRows.map((u) => ({
        tokenHash: sha256(randomUUID()), userId: u.id, deviceId: 'test-device', userAgent: 'vitest', ip: '127.0.0.1',
        createdAt: now, lastSeenAt: now, expiresAt: new Date(now.getTime() + 30 * 24 * 3600 * 1000),
      })))
      .returning({ id: sessions.id });
    const cashmanKey = USERS.findIndex((u) => u.key === 'cashman2');
    await tx.insert(userLocations).values(SERVED_BY_CASHMAN2.map((l) => ({ userId: userRows[cashmanKey].id, locationId: loc[l] })));
    const everyCashPoint = [loc.rest1, loc.rest2, loc.market];
    const ctx = Object.fromEntries(USERS.map((u, i) => {
      const locationId = u.loc ? loc[u.loc] : null;
      const actor: Actor = {
        userId: userRows[i].id, fullName: u.fullName, role: u.role, locationId, locale: 'ru',
        sessionId: sessionRows[i].id, deviceId: 'test-device',
        servedLocationIds: u.key === 'cashman' ? everyCashPoint : u.key === 'cashman2' ? SERVED_BY_CASHMAN2.map((l) => loc[l]) : [],
        legalEntityIds: u.key === 'ipacc' || u.key === 'ipacc2' ? [...MONEY_WORLD_LEGAL_ENTITIES_BY_ACCOUNTANT[u.key]] : [],
      };
      return [u.key, makeCtx(actor, locationId)];
    })) as World['ctx'];

    const workerRows = await tx.insert(workers)
      .values([
        { fullName: 'Грузчик 1', locationId: loc.warehouse, pinHash: loaderPinHash, createdAt: now },
        { fullName: 'Работник ресторана 1', locationId: loc.rest1, pinHash: restPinHash, createdAt: now },
        ...cexPinHashes.map((pinHash, i) => ({ fullName: `Работник цеха ${i + 1}`, locationId: loc.cex, pinHash, createdAt: now })),
      ])
      .returning({ id: workers.id });

    const productSeed = [
      { key: 'rice', name: 'Рис', baseUnit: 'kg', packUnits: [{ name: 'мешок', factor: 25 }], isMeat: false, hasPieces: false, supply: loc.warehouse },
      { key: 'water', name: 'Вода', baseUnit: 'pcs', packUnits: [{ name: 'упаковка', factor: 6 }], isMeat: false, hasPieces: false, supply: loc.warehouse },
      { key: 'lambCarcass', name: 'Туша барана', baseUnit: 'kg', packUnits: [], isMeat: true, hasPieces: true, supply: null },
      { key: 'lambMeat', name: 'Баранина', baseUnit: 'kg', packUnits: [], isMeat: true, hasPieces: false, supply: loc.cex },
      { key: 'milk', name: 'Молоко', baseUnit: 'l', packUnits: [], isMeat: false, hasPieces: false, supply: null },
    ] as const;
    const productRows = await tx.insert(products)
      .values(productSeed.map((p) => ({
        name: p.name, nameNorm: p.name.toLowerCase(), baseUnit: p.baseUnit, packUnits: [...p.packUnits], isMeat: p.isMeat,
        hasPieces: p.hasPieces, supplyLocationId: p.supply, createdAt: now,
      })))
      .returning({ id: products.id });

    const supplierSeed = [
      { key: 'meatYard', name: 'Мясной двор' },
      { key: 'dairy', name: 'Молочная ферма' },
      { key: 'marketSeller', name: 'Продавец с рынка' },
    ];
    const supplierRows = await tx.insert(suppliers)
      .values(supplierSeed.map((s) => ({ name: s.name, nameNorm: s.name.toLowerCase(), createdAt: now })))
      .returning({ id: suppliers.id });

    await extendMoneyWorld(tx, { loc });

    return {
      ctx,
      loc,
      workers: {
        loader: { id: workerRows[0].id, pin: LOADER_PIN },
        cexWorkers: CEX_PINS.map((pin, i) => ({ id: workerRows[i + 2].id, pin })),
        rest1Worker: { id: workerRows[1].id, pin: REST_WORKER_PIN },
      },
      products: Object.fromEntries(productSeed.map((p, i) => [p.key, productRows[i].id])) as World['products'],
      suppliers: Object.fromEntries(supplierSeed.map((s, i) => [s.key, supplierRows[i].id])) as World['suppliers'],
      setNow: (d: Date) => clock.set(d),
    };
  });
}

/** Кладёт маленький JPEG в тестовый UPLOAD_DIR и строку в files. takenAt: null — время снимка неизвестно. */
export async function fakePhoto(ctx: Ctx, opts: { takenAt?: Date | null; purpose?: PhotoPurpose } = {}): Promise<Id> {
  const id = randomUUID();
  const relPath = path.join('test', `${id}.jpg`);
  const bytes = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(32), Buffer.from([0xff, 0xd9])]);
  await mkdir(path.join(config.uploadDir, 'test'), { recursive: true });
  await writeFile(path.join(config.uploadDir, relPath), bytes);
  const takenAt = opts.takenAt === undefined ? ctx.now : opts.takenAt;
  await getDb().insert(files).values({
    id, path: relPath, mime: 'image/jpeg', size: bytes.length, sha256: sha256(bytes), purpose: opts.purpose ?? 'goods',
    uploadedBy: ctx.actor.userId, uploadedAt: ctx.now, exifTakenAt: takenAt, clientTakenAt: null,
    takenAtSource: takenAt ? 'exif' : 'unknown', idempotencyKey: randomUUID(),
  });
  return id;
}
