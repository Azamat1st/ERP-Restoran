import { eq } from 'drizzle-orm';
import ExcelJS from 'exceljs';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { changeLog, products } from '@/db/schema';
import { clock } from '@/domain/platform';
import { makeWorld, resetDb, type World } from '@/testkit';
import { importProductsCommit, importProductsPreview, listProducts, productImportTemplate } from './index';

let w: World;
const code = (r: { ok: boolean; error?: { code: string } }) => (r.ok ? 'OK' : r.error!.code);
const HEADER = ['Название*', 'Группа', 'Единица', 'Упаковка', 'Сколько', 'Мясо', 'Штуки и вес', 'Откуда'];

async function xlsx(rows: unknown[][]): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet('Товары');
  [HEADER, ...rows].forEach((r) => sheet.addRow(r));
  return new Uint8Array(await wb.xlsx.writeBuffer());
}
const preview = async (rows: unknown[][], ctx = w.ctx.admin) => importProductsPreview(ctx, { fileName: 'товары.xlsx', bytes: await xlsx(rows) });
const productCount = async () => (await getDb().select().from(products)).length;

beforeEach(async () => {
  await resetDb();
  clock.set(new Date('2026-12-04T08:00:00Z'));
  w = await makeWorld();
});

describe('шаблон импорта (§6)', () => {
  it('8 колонок на языке пользователя', async () => {
    for (const [locale, first] of [['ru', 'Название*'], ['uz', 'Nomi*']] as const) {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(Buffer.from(await productImportTemplate(locale)) as unknown as ArrayBuffer);
      const header = (wb.worksheets[0].getRow(1).values as unknown[]).slice(1);
      expect(header).toHaveLength(8);
      expect(header[0]).toBe(first);
    }
  });
});

describe('импорт товаров: предпросмотр и запись (история 10)', () => {
  it('новые создаются, найденные по нормализованному названию обновляются; одна транзакция с журналом; повтор — без дублей', async () => {
    const rice = (await listProducts(w.ctx.admin, {})).ok ? (await listProducts(w.ctx.admin, {}) as { data: { id: string; name: string }[] }).data.find((p) => p.id === w.products.rice)! : null;
    const rows = [
      ['Кинза', 'Зелень', 'кг', '', '', 'нет', 'нет', ''],
      ['Масло подсолнечное', 'Бакалея', 'л', 'бутылка', '5', 'нет', 'нет', 'Склад'],
      [`  ${rice!.name.toUpperCase()}  `, 'Крупы', 'кг', 'мешок', 25, 'нет', 'нет', 'Склад'],
    ];
    const first = await preview(rows);
    expect(first.ok && first.data).toMatchObject({ toCreate: 2, toUpdate: 1, errors: [] });
    const before = await productCount();
    const done = await importProductsCommit(w.ctx.admin, { previewId: first.ok ? first.data.previewId : '' });
    expect(done.ok && done.data).toEqual({ created: 2, updated: 1 });
    expect(await productCount()).toBe(before + 2);
    const oil = (await getDb().select().from(products).where(eq(products.name, 'Масло подсолнечное')))[0];
    expect(oil).toMatchObject({ baseUnit: 'l', packUnits: [{ name: 'бутылка', factor: 5 }], supplyLocationId: w.loc.warehouse, needsReview: false });
    expect(await getDb().select().from(changeLog).where(eq(changeLog.entityId, oil.id))).toHaveLength(1);
    expect((await getDb().select().from(products).where(eq(products.id, w.products.rice)))[0].groupName).toBe('Крупы');

    const again = await preview(rows);
    expect(again.ok && again.data).toMatchObject({ toCreate: 0, errors: [] });
    const repeat = await importProductsCommit(w.ctx.admin, { previewId: again.ok ? again.data.previewId : '' });
    expect(repeat.ok && repeat.data.created).toBe(0);
    expect(await productCount()).toBe(before + 2);
  });

  it('ошибки по строке и колонке; при любой ошибке «Записать» — CONFLICT и ничего не записано', async () => {
    const result = await preview([
      ['', 'Без названия', 'кг', '', '', '', '', ''],
      ['Соль', '', 'мешок', '', '', '', '', ''],
      ['Сахар', '', 'кг', 'мешок', '', '', '', ''],
      ['Мука', '', 'кг', 'мешок', '0', '', '', ''],
      ['Сок', '', 'л', '', '', 'нет', 'да', ''],
      ['Перец', '', 'кг', '', '', '', '', 'Нет такой точки'],
      ['Лук', '', 'кг', '', '', '', '', 'Ресторан 1'],
      ['Чеснок', '', 'кг', '', '', '', '', ''],
      ['чеснок ', '', 'кг', '', '', '', '', ''],
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.errors).toEqual([
      { row: 2, column: 'name', messageKey: 'import.error.nameRequired' },
      { row: 3, column: 'unit', messageKey: 'import.error.unknownUnit' },
      { row: 4, column: 'packFactor', messageKey: 'import.error.packFactor' },
      { row: 5, column: 'packFactor', messageKey: 'import.error.packFactor' },
      { row: 6, column: 'hasPieces', messageKey: 'import.error.piecesOnlyKg' },
      { row: 7, column: 'supply', messageKey: 'import.error.supply' },
      { row: 8, column: 'supply', messageKey: 'import.error.supply' },
      { row: 10, column: 'name', messageKey: 'import.error.duplicate' },
    ]);
    const before = await productCount();
    expect(code(await importProductsCommit(w.ctx.admin, { previewId: result.data.previewId }))).toBe('CONFLICT');
    expect(await productCount()).toBe(before);
  });

  it('.csv тоже читается; больше 5 000 строк и больше 5 МБ — VALIDATION', async () => {
    const csv = new TextEncoder().encode(`${HEADER.join(';')}\n"Кинза";"Зелень";"кг";;;"нет";"нет";\n`);
    const r = await importProductsPreview(w.ctx.admin, { fileName: 'товары.csv', bytes: csv });
    expect(r.ok && r.data).toMatchObject({ toCreate: 1, errors: [] });
    const many = await preview(Array.from({ length: 5001 }, (_, i) => [`Товар ${i}`, '', 'кг', '', '', '', '', '']));
    expect(code(many)).toBe('VALIDATION');
    const big = await importProductsPreview(w.ctx.admin, { fileName: 'big.csv', bytes: new Uint8Array(5 * 1024 * 1024 + 1) });
    expect(code(big)).toBe('VALIDATION');
  });

  it('предпросмотр живёт час: позже «Записать» — NOT_FOUND', async () => {
    const r = await preview([['Кинза', '', 'кг', '', '', '', '', '']]);
    w.setNow(new Date('2026-12-04T09:01:00Z'));
    expect(code(await importProductsCommit(w.ctx.admin, { previewId: r.ok ? r.data.previewId : '' }))).toBe('NOT_FOUND');
  });

  it('не админ → FORBIDDEN', async () => {
    expect(code(await preview([['Кинза', '', 'кг', '', '', '', '', '']], w.ctx.purchaser))).toBe('FORBIDDEN');
    const r = await preview([['Кинза', '', 'кг', '', '', '', '', '']]);
    expect(code(await importProductsCommit(w.ctx.purchaser, { previewId: r.ok ? r.data.previewId : '' }))).toBe('FORBIDDEN');
  });
});

describe('упаковки при импорте (§6)', () => {
  const NAME = 'Товар-заготовка';
  const row = (pack: string, factor: string) => [[NAME, '', 'кг', pack, factor, 'нет', 'нет', '']];
  async function commit(rows: unknown[][]) {
    const r = await preview(rows);
    if (!r.ok) throw new Error(r.error.code);
    expect(r.data.errors).toEqual([]);
    expect((await importProductsCommit(w.ctx.admin, { previewId: r.data.previewId })).ok).toBe(true);
  }
  const packs = async () => (await getDb().select().from(products).where(eq(products.name, NAME)))[0].packUnits;

  it('новая упаковка встаёт в конец, прежний порядок сохраняется; одноимённая меняется на месте', async () => {
    for (const [pack, factor] of [['Мешок', '25'], ['Пачка', '1'], ['Ящик', '10']]) await commit(row(pack, factor));
    expect(await packs()).toEqual([{ name: 'Мешок', factor: 25 }, { name: 'Пачка', factor: 1 }, { name: 'Ящик', factor: 10 }]);
    await commit(row('Мешок', '50'));
    expect(await packs()).toEqual([{ name: 'Мешок', factor: 50 }, { name: 'Пачка', factor: 1 }, { name: 'Ящик', factor: 10 }]);
  });

  it('упаковок стало бы больше 3 — ошибка в строке и колонке, ничего не меняется', async () => {
    for (const [pack, factor] of [['Мешок', '25'], ['Пачка', '1'], ['Ящик', '10']]) await commit(row(pack, factor));
    const r = await preview(row('Коробка', '6'));
    expect(r.ok ? r.data : r.error).toMatchObject({ toUpdate: 0, errors: [{ row: 2, column: 'packName', messageKey: 'import.error.tooManyPacks' }] });
    expect(await packs()).toHaveLength(3);
  });
});
