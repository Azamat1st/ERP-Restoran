// Починка 22 (дефект прежнего круга): «ФОТ» берёт официальную часть только из действующего файла 1С месяца ИП — замена файла не удваивает суммы.
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { officialPayFiles, officialPayRows } from '@/db/schema';
import type { Id } from '@/domain/platform/types';
import { makeWorld, resetDb, type World } from '@/testkit';
import { MONEY_WORLD_LEGAL_ENTITY_IDS as LE } from '@/testkit/moneyWorld';
import { runReport } from './index';

let w: World;
const must = <T>(r: { ok: true; data: T } | { ok: false; error: { code: string; messageKey: string } }): T => { if (!r.ok) throw new Error(`${r.error.code} ${r.error.messageKey}`); return r.data; };

/** Файл 1С ИП за месяц напрямую в таблицы: строки `[на карту, НДФЛ, взносы]`; время загрузки задаёт «действующий» файл. */
async function file(le: Id, month: string, rows: [number, number, number][], at: string): Promise<void> {
  const db = getDb();
  const [f] = await db.insert(officialPayFiles).values({ legalEntityId: le, month, sha256: randomUUID(), rowsTotal: rows.length, authorUserId: w.ctx.chief.actor.userId,
    createdAt: new Date(at) }).returning({ id: officialPayFiles.id });
  await db.insert(officialPayRows).values(rows.map(([cardAmount, ndfl, contributions], i) => ({ fileId: f.id, legalEntityId: le, month, rowNo: i + 2,
    fullName: `Строка ${i + 2}`, cardAmount, ndfl, contributions, employeeId: null, createdAt: new Date(at) })));
}

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(new Date('2026-12-20T07:00:00Z'));
});

describe('отчёт payroll_fot', () => {
  it('замена файла 1С за месяц не удваивает «на карту», НДФЛ и взносы: считается только действующий (последний) файл', async () => {
    await file(LE.ip1, '2026-11', [[50_000_00, 6_500_00, 15_000_00]], '2026-12-01T07:00:00Z'); // прежний файл ноября — заменён
    await file(LE.ip1, '2026-11', [[40_000_00, 5_200_00, 12_000_00], [10_000_00, 1_300_00, 3_000_00]], '2026-12-02T07:00:00Z');
    await file(LE.ip3, '2026-11', [[7_000_00, 910_00, 2_100_00]], '2026-12-02T07:00:00Z');

    const page = must(await runReport(w.ctx.chief, { reportId: 'payroll_fot', filters: {} }));
    const rows = page.rows.map((r) => [r.month, r.legalEntity, r.card, r.ndfl, r.contributions, r.paid]).sort((a, b) => String(a[1]).localeCompare(String(b[1])));
    expect(rows).toEqual([
      ['2026-11', '[демо] ИП-1', 50_000_00, 6_500_00, 15_000_00, 0],
      ['2026-11', '[демо] ИП-3', 7_000_00, 910_00, 2_100_00, 0],
    ]);
    expect(page.totals).toEqual({ card: 57_000_00, ndfl: 7_410_00, contributions: 17_100_00, paid: 0 });
  });
});
