// §18 «права каждой команды»: каждый отчёт, который §12 даёт только админу, отказывает каждой роли сотрудника.
import { beforeEach, describe, expect, it } from 'vitest';
import type { Ctx } from '@/domain/platform/types';
import { makeWorld, resetDb, type World } from '@/testkit';
import { runReport, type ReportId } from './index';

let w: World;

/** Колонка «Кому» таблицы §12 — ровно «админ». */
const ADMIN_REPORTS: ReportId[] = ['journal', 'pluses_minuses', 'purchases', 'purchasers', 'receipts', 'discrepancies', 'transfers', 'requests',
  'write_offs_returns', 'issues_output', 'inventories', 'alerts', 'suggestions', 'users', 'workers', 'locations', 'products', 'suppliers'];
const STAFF = ['purchaser', 'warehouse', 'cex', 'rest1'] as const;

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
});

describe('отчёты админа — FORBIDDEN для сотрудников', () => {
  it.each(STAFF)('%s получает FORBIDDEN в каждом отчёте админа', async (who) => {
    const ctx: Ctx = w.ctx[who];
    const got: string[] = [];
    for (const reportId of ADMIN_REPORTS) {
      const r = await runReport(ctx, { reportId, filters: {} });
      got.push(`${reportId} ${r.ok ? 'ok' : r.error.code}`);
    }
    expect(got).toEqual(ADMIN_REPORTS.map((id) => `${id} FORBIDDEN`));
  });
});
