import { count, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '@/db/client';
import { users } from '@/db/schema';
import { initCatalogTx, isValidTimezone, recordChange } from '@/domain/catalog/internal';
import { normName } from '@/domain/catalog/normalize';
import { clock, err, ok, validationError, withTx } from '@/domain/platform';
import { CEX_KINDS, LOCATION_TYPES, type CexKind, type Id, type Locale, type LocationType, type Result } from '@/domain/platform/types';
import { fullNameSchema, localeSchema, loginSchema, passwordEqualsLogin, passwordSchema } from './rules';
import { hashSecret } from './secrets';
import { createSession } from './sessions';
import type { DeviceInfo } from './types';

// Первый запуск (§5): всё одной транзакцией под advisory-lock; вторая отправка — SETUP_DONE.
const SETUP_LOCK_KEY = 2026120402;
const MAX_SETUP_LOCATIONS = 30;

/** 9 строк-заготовок экрана настройки (история 4): «Ресторан 1»…«Ресторан 6», «Маркет», «Основной склад», «Мясной цех». */
export const DEFAULT_SETUP_LOCATIONS: { name: string; type: LocationType; cexKind?: CexKind }[] = [
  ...[1, 2, 3, 4, 5, 6].map((n) => ({ name: `Ресторан ${n}`, type: 'restaurant' as const })),
  { name: 'Маркет', type: 'market' },
  { name: 'Основной склад', type: 'warehouse' },
  { name: 'Мясной цех', type: 'cex', cexKind: 'meat' },
];

/**
 * Настоящие точки сети для кнопки «Названия сети» на /setup (R55, решение 10.2) — названия дал заказчик в брифе, это факт, не заготовка.
 * `DEFAULT_SETUP_LOCATIONS` не меняется: им пользуются форма по умолчанию и демо-данные.
 */
export const NETWORK_SETUP_LOCATIONS: { name: string; type: LocationType; cexKind?: CexKind }[] = [
  { name: 'Варшавское Шоссе', type: 'restaurant' },
  { name: 'Симферопольское Шоссе', type: 'restaurant' },
  { name: 'Домодедово', type: 'restaurant' },
  { name: 'Ясенки', type: 'restaurant' },
  { name: 'Лобачево', type: 'restaurant' },
  { name: 'Маркет', type: 'market' },
  { name: 'Основной склад', type: 'warehouse' },
  { name: 'Мясной цех', type: 'cex', cexKind: 'meat' },
  { name: 'Производственный цех', type: 'cex', cexKind: 'production' },
];

const setupSchema = z.object({
  admin: z.object({ fullName: fullNameSchema, login: loginSchema, password: passwordSchema, locale: localeSchema }),
  timezone: z.string().refine(isValidTimezone, 'catalog.settings.timezoneInvalid'),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, 'catalog.settings.currencyInvalid'),
  locations: z.array(z.object({
    name: z.string().trim().min(1, 'errors.field.required').max(60, 'errors.field.invalid'),
    type: z.enum(LOCATION_TYPES),
    isPlaceholderName: z.boolean(),
    cexKind: z.enum(CEX_KINDS).nullish(),
  })).min(1, 'identity.setup.noLocations').max(MAX_SETUP_LOCATIONS),
}).superRefine((value, issue) => {
  if (passwordEqualsLogin(value.admin.password, value.admin.login)) {
    issue.addIssue({ code: 'custom', path: ['admin', 'password'], message: 'identity.password.equalsLogin' });
  }
  const seen = new Set<string>();
  value.locations.forEach((loc, index) => {
    const key = normName(loc.name);
    if (seen.has(key)) issue.addIssue({ code: 'custom', path: ['locations', index, 'name'], message: 'catalog.location.nameTaken' });
    seen.add(key);
  });
});

export type SetupInput = {
  admin: { fullName: string; login: string; password: string; locale: Locale };
  timezone: string; currency: string;
  locations: { name: string; type: LocationType; isPlaceholderName: boolean; cexKind?: CexKind | null }[];
  device: DeviceInfo;
};

export async function isSetupDone(): Promise<boolean> {
  const [row] = await getDb().select({ n: count() }).from(users);
  return row.n > 0;
}

export async function setupFirstRun(input: SetupInput): Promise<Result<{ sessionToken: string; userId: Id }>> {
  const parsed = setupSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const data = parsed.data;
  if (await isSetupDone()) return err('SETUP_DONE');
  const passwordHash = await hashSecret(data.admin.password);
  const now = clock.now();

  return withTx(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${SETUP_LOCK_KEY})`);
    const [existing] = await tx.select({ n: count() }).from(users);
    if (existing.n > 0) return err('SETUP_DONE');

    const [admin] = await tx.insert(users).values({
      fullName: data.admin.fullName, login: data.admin.login, passwordHash, role: 'admin', locale: data.admin.locale, createdAt: now,
    }).returning({ id: users.id });
    await initCatalogTx(tx, { now, actorUserId: admin.id, timezone: data.timezone, currencyCode: data.currency, locations: data.locations });
    await recordChange(tx, { at: now, actorUserId: admin.id, entity: 'user', entityId: admin.id, action: 'create', before: null,
      after: { fullName: data.admin.fullName, login: data.admin.login, role: 'admin', locationId: null, locale: data.admin.locale } });
    const sessionToken = await createSession(tx, { userId: admin.id, device: input.device, now });
    return ok({ sessionToken, userId: admin.id });
  });
}
