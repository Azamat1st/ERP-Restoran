// Внутренние функции catalog для других модулей (правило 3: вызываются в транзакции вызывающего, права не проверяют).
import { eq } from 'drizzle-orm';
import { changeLog, locations, settings } from '@/db/schema';
import { DEFAULT_THRESHOLDS, type Tx } from '@/domain/platform';
import type { CexKind, Id, LocationType } from '@/domain/platform/types';

export type ChangeEntry = {
  at: Date; actorUserId: Id | null; entity: 'user' | 'worker' | 'location' | 'product' | 'supplier' | 'min_stock' | 'settings' | 'revenue_plan' | 'customer' | 'recipe';
  entityId: string; action: string; before: Record<string, unknown> | null; after: Record<string, unknown> | null;
};

/** Вид цеха для записи: у цеха без вида — мясной (прежние вызовы и скрипты), у не-цеха вида нет (null). */
export function cexKindFor(type: LocationType, cexKind: CexKind | null | undefined): CexKind | null {
  return type === 'cex' ? (cexKind ?? 'meat') : null;
}

/** Строка журнала изменений «кто, когда, было, стало» (§6). Пароли, PIN и их хэши сюда не попадают. */
export async function recordChange(tx: Tx, entry: ChangeEntry): Promise<void> {
  await tx.insert(changeLog).values(entry);
}

/** Снимает работника с должности управляющего точек (отключили, сменили роль или точку): `managerUserId` не должен висеть на чужом. */
export async function releaseLocationManager(tx: Tx, args: { userId: Id; now: Date; actorUserId: Id | null }): Promise<void> {
  const released = await tx.update(locations).set({ managerUserId: null }).where(eq(locations.managerUserId, args.userId)).returning({ id: locations.id });
  for (const { id } of released) {
    await recordChange(tx, { at: args.now, actorUserId: args.actorUserId, entity: 'location', entityId: id, action: 'manager_released',
      before: { managerUserId: args.userId }, after: { managerUserId: null } });
  }
}

export function isValidTimezone(value: string): boolean {
  try {
    return Boolean(value) && new Intl.DateTimeFormat('en-US', { timeZone: value }).resolvedOptions().timeZone.length > 0;
  } catch {
    return false; // RangeError — неизвестный пояс
  }
}

/** Символ валюты по коду ISO 4217 (RUB → ₽); неизвестный Intl код остаётся кодом. */
export function currencySymbol(code: string): string {
  try {
    const parts = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: code, currencyDisplay: 'narrowSymbol' }).formatToParts(0);
    return parts.find((p) => p.type === 'currency')?.value ?? code;
  } catch {
    return code; // RangeError — код не из ISO 4217
  }
}

/** Настройки и стартовые точки первого запуска — в транзакции identity.setupFirstRun. */
export async function initCatalogTx(tx: Tx, args: {
  now: Date; actorUserId: Id; timezone: string; currencyCode: string;
  locations: { name: string; type: LocationType; isPlaceholderName: boolean; cexKind?: CexKind | null }[];
}): Promise<void> {
  const row = { id: 1, timezone: args.timezone, currencyCode: args.currencyCode, currencySymbol: currencySymbol(args.currencyCode),
    thresholds: DEFAULT_THRESHOLDS, updatedAt: args.now, updatedBy: args.actorUserId };
  await tx.insert(settings).values(row);
  await recordChange(tx, { at: args.now, actorUserId: args.actorUserId, entity: 'settings', entityId: '1', action: 'create', before: null,
    after: { timezone: row.timezone, currencyCode: row.currencyCode, currencySymbol: row.currencySymbol, thresholds: row.thresholds } });
  const created = await tx.insert(locations)
    .values(args.locations.map((l) => ({ name: l.name, type: l.type, cexKind: cexKindFor(l.type, l.cexKind), isPlaceholderName: l.isPlaceholderName,
      createdAt: args.now })))
    .returning();
  for (const loc of created) {
    await recordChange(tx, { at: args.now, actorUserId: args.actorUserId, entity: 'location', entityId: loc.id, action: 'create', before: null,
      after: { name: loc.name, type: loc.type, cexKind: loc.cexKind, isPlaceholderName: loc.isPlaceholderName } });
  }
}
