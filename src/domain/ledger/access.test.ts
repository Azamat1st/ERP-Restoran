import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { type Actor, DOC_TYPES, type DocType } from '@/domain/platform/types';
import type { RecountWindowState } from '@/domain/receiving/window';
import { isBlindFor, toLocationOf, toLocationSql } from './access';

// Слепота (§4, §9 D06): окно пересчёта — обязательный параметр isBlindFor; вызов без него не компилируется.
const WAREHOUSE = 'loc-warehouse';
const receiver: Actor = {
  userId: 'u-receiver', fullName: 'Приёмщик', role: 'warehouse_receiver', locationId: WAREHOUSE, locale: 'ru', sessionId: 's1', deviceId: null,
};
const accepted = {
  type: 'purchase' as const, status: 'received_with_discrepancy' as const, toLocationId: WAREHOUSE, locationId: 'loc-purchaser',
  authorUserId: 'u-purchaser',
};
const NOW = new Date('2026-12-04T10:00:00Z');
const openWindow: RecountWindowState = {
  receipt: { createdAt: new Date('2026-12-04T08:00:00Z'), status: 'done' }, discrepancy: true, recounted: false, now: NOW, timeZone: 'Asia/Tashkent',
};

describe('isBlindFor — окно пересчёта обязательно', () => {
  it('принимающая сторона слепа, пока окно пересчёта открыто', () => {
    expect(isBlindFor(receiver, accepted, openWindow)).toBe(true);
  });

  it('после пересчёта или без окна у принятого документа — не слепа', () => {
    expect(isBlindFor(receiver, accepted, { ...openWindow, recounted: true })).toBe(false);
    expect(isBlindFor(receiver, accepted, null)).toBe(false);
  });

  it('вызов без окна не компилируется', () => {
    // @ts-expect-error — окно пересчёта обязательно: без него принятый документ открыл бы числа принимающему
    const call = () => isBlindFor(receiver, accepted);
    expect(typeof call).toBe('function');
  });
});

describe('«Куда идёт документ» — одно правило в TS и в SQL (D11)', () => {
  const OWN = '00000000-0000-4000-8000-000000000001';
  const TO = '00000000-0000-4000-8000-000000000002';
  // Приходные виды без явного «куда» идут в свою точку (interfaces: «у приходных видов — сама точка документа»).
  const OWN_IS_TO: DocType[] = ['purchase', 'receipt', 'output'];
  const cases = DOC_TYPES.flatMap((type) => [{ type, toLocationId: TO, locationId: OWN }, { type, toLocationId: null, locationId: OWN }]);
  const expected = cases.map((c) => c.toLocationId ?? (OWN_IS_TO.includes(c.type) ? OWN : null));

  it('toLocationOf — по правилу для каждого вида документа', () => {
    expect(cases.map((c) => toLocationOf(c))).toEqual(expected);
  });

  it.each([['d'], [undefined]])('SQL-фрагмент (алиас %s) даёт то же, что toLocationOf, для каждого вида документа', async (alias) => {
    const rows = sql.join(cases.map((c, n) => sql`(${n}::int, ${c.type}::text, ${c.toLocationId}::uuid, ${c.locationId}::uuid)`), sql`, `);
    const result = await getDb().execute(sql`SELECT ${toLocationSql(alias)}::text AS dest
      FROM (VALUES ${rows}) AS ${sql.identifier(alias ?? 'documents')}(n, type, to_location_id, location_id) ORDER BY n`);
    const fromSql = result.rows.map((r) => (r.dest as string | null) ?? null);
    expect(fromSql).toEqual(expected);
    expect(fromSql).toEqual(cases.map((c) => toLocationOf(c)));
  });

  it('алиас — только имя: подстановка SQL отвергается', () => {
    expect(() => toLocationSql('d; DROP TABLE documents')).toThrow();
  });
});
