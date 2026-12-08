// АУДИТ B3 (boundary): слепой пересчёт менеджера кассы (CLAUDE.md «Слепота»: «Кассир не видит сумму и книгу до снятия»; спецификация круга 2:
// отчёт `cash_book` менеджеру кассы — «своя касса»). Форма снятия, `point_cash` и `getCashBook({ scope: 'point' })` книгу кассы точки ему не отдают —
// отчёт «Кассовая книга» обязан держать то же правило на экране, в итоге и в выгрузке.
import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import { beforeEach, describe, expect, it } from 'vitest';
import { postOpeningBalance } from '@/domain/money';
import { exportReport, runReport } from '@/domain/reports';
import { makeWorld, resetDb, type World } from '@/testkit';
import { confirmCashTransfer, createCashHandover, createCashPickup, getCashBook, getPickupForm } from './index';

let w: World;
const NOW = new Date('2026-12-05T08:00:00Z');
const BOOK = 123_456; // касса точки по книге
const LEFT = 23_456; // оставлено на размен
const HANDED = 60_000; // сдано в главную кассу
const key = () => randomUUID();
const must = <T>(r: { ok: true; data: T } | { ok: false; error: { code: string; messageKey: string } }): T => {
  if (!r.ok) throw new Error(`${r.error.code} ${r.error.messageKey}`);
  return r.data;
};
const sorted = (values: unknown[]) => values.map(Number).sort((a, b) => a - b);

/** Все ячейки первого листа выгрузки строками. */
async function exportedCells(result: Awaited<ReturnType<typeof exportReport>>): Promise<string[]> {
  const { stream } = must(result);
  const chunks: Uint8Array[] = [];
  const reader = stream.getReader();
  for (let next = await reader.read(); !next.done; next = await reader.read()) chunks.push(next.value);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.concat(chunks) as unknown as ArrayBuffer);
  return wb.worksheets[0]!.getSheetValues().flat().map(String);
}

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(NOW);
  must(await postOpeningBalance(w.ctx.chief, { idempotencyKey: key(), place: { kind: 'point_till', locationId: w.loc.rest1 }, amount: BOOK }));
});

describe('АУДИТ boundary: менеджер кассы до снятия не узнаёт книгу кассы точки', () => {
  it('BOUNDARY-3: «Кассовая книга» (cash_book) не отдаёт менеджеру кассы остаток кассы точки, пока он не записал снятие', async () => {
    // Контроль: форма снятия слепая — ни суммы, ни книги; книга кассы точки командой ему закрыта.
    expect(Object.keys(must(await getPickupForm(w.ctx.cashman2, { locationId: w.loc.rest1 }))).sort()).toEqual(['locationId', 'name']);
    expect(await getCashBook(w.ctx.cashman2, { scope: 'point', locationId: w.loc.rest1 })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    // Ни строка движения, ни итог не должны выдавать, сколько денег лежит в кассе по книге, — с фильтром места и без него.
    for (const filters of [{ place: 'point_till' }, {}]) {
      const page = must(await runReport(w.ctx.cashman2, { reportId: 'cash_book', filters }));
      expect({ rows: page.rows.map((r) => r.amount), total: page.totals?.amount ?? null }).toEqual({ rows: [], total: 0 });
    }
    // Тому, кому книга точки открыта, отчёт её по-прежнему показывает.
    const chief = must(await runReport(w.ctx.chief, { reportId: 'cash_book', filters: { place: 'point_till' } }));
    expect({ rows: chief.rows.map((r) => r.amount), total: chief.totals?.amount ?? null }).toEqual({ rows: [BOOK], total: BOOK });
  });

  it('BOUNDARY-3: после снятия и сдачи менеджер кассы видит в cash_book свою кассу — те же движения и остаток, что в getCashBook, — на экране, в итоге и в выгрузке', async () => {
    const pickup = must(await createCashPickup(w.ctx.cashman2, { idempotencyKey: key(), locationId: w.loc.rest1, counted: BOOK, leftForChange: LEFT }));
    must(await confirmCashTransfer(w.ctx.rest1, { docId: pickup.docId }));
    const handover = must(await createCashHandover(w.ctx.cashman2, { idempotencyKey: key(), amount: HANDED }));
    must(await confirmCashTransfer(w.ctx.chief, { docId: handover.docId, countedByReceiver: HANDED }));

    const own = must(await getCashBook(w.ctx.cashman2, { scope: 'manager' }));
    expect({ rows: sorted(own.rows.map((r) => r.amountDelta)), balance: own.balance }).toEqual({ rows: [-HANDED, BOOK - LEFT], balance: BOOK - LEFT - HANDED });

    // Экран и итог: только место «касса менеджера», ровно движения и остаток своей книги.
    const page = must(await runReport(w.ctx.cashman2, { reportId: 'cash_book', filters: {} }));
    expect({ places: [...new Set(page.rows.map((r) => r.place))], rows: sorted(page.rows.map((r) => r.amount)), total: page.totals?.amount ?? null })
      .toEqual({ places: ['manager_cash'], rows: sorted(own.rows.map((r) => r.amountDelta)), total: own.balance });
    // Выгрузка: ни кассы точки, ни главной кассы.
    const cells = await exportedCells(await exportReport(w.ctx.cashman2, { reportId: 'cash_book', filters: {} }));
    expect({ own: cells.includes('Касса менеджера'), till: cells.includes('Касса точки'), main: cells.includes('Главная касса') }).toEqual({ own: true, till: false, main: false });
    // Чужая «касса менеджера» тоже не его: второй менеджер кассы своей книги не вёл — отчёт пуст.
    expect(must(await runReport(w.ctx.cashman, { reportId: 'cash_book', filters: {} })).rows).toEqual([]);
    // Учредителю отчёт не изменился: все три места.
    const all = must(await runReport(w.ctx.admin, { reportId: 'cash_book', filters: {} }));
    expect([...new Set(all.rows.map((r) => r.place))].sort()).toEqual(['main_cash', 'manager_cash', 'point_till']);
  });
});
