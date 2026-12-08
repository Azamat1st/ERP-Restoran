// Аудит (ops, декабрь 2026): закупка из очереди телефона — отказ внутри транзакции и файлы фото на диске (OPS-2).
// Тесты утверждают ПРАВИЛЬНОЕ поведение; красный тест — находка (см. scratchpad/audit/ops.md).
import { randomBytes, randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { config } from '@/domain/platform/config';
import { makeWorld, resetDb, type World } from '@/testkit';
import { submitPurchaseWithPhotos, type PurchaseInput } from './index';

let w: World;
const T0 = new Date('2026-12-04T07:40:00Z');
const jpeg = () => new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(32), Buffer.from([0xff, 0xd9])]));
const upload = () => [{ n: 0, bytes: jpeg(), mimeType: 'image/jpeg', role: 'receipt' as const, exifTakenAt: T0.toISOString(), fileModifiedAt: null }];
// 2 мешка риса × 40 ₽ = 2 000 ₽, чек приложен.
const payload = (over: Partial<PurchaseInput> = {}): PurchaseInput => ({ idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.marketSeller,
  toLocationId: w.loc.rest1, invoiceNumber: null, noReceipt: false, receiptTotal: 200000, totalMismatchReason: null, deliveryDate: null,
  deliveryNote: null, lines: [{ productId: w.products.rice, qty: 2, unit: 'мешок', pricePerUnit: 4000 }],
  photos: [{ fileId: 'local:0', role: 'receipt' }], clientCreatedAt: T0.toISOString(), ...over });

/** Все файлы каталога загрузок (рекурсивно). */
async function filesOnDisk(): Promise<string[]> {
  const entries = await readdir(config.uploadDir, { recursive: true, withFileTypes: true }).catch(() => []);
  return entries.filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name));
}

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
});

describe('аудит: отказ закупки внутри транзакции и файлы на диске', () => {
  it('OPS-2: закупку отклонили после записи фото (итог чека не сошёлся, причины нет) — файла на диске не остаётся', async () => {
    const before = await filesOnDisk();
    // телефон считал по старому кэшу; сервер требует причину расхождения итога: отказ уже внутри транзакции, после записи фото
    const input = { payload: payload({ receiptTotal: 150000 }), photos: upload() };
    const r = await submitPurchaseWithPhotos(w.ctx.purchaser, input);
    expect(r.ok).toBe(false);
    const leaked = (await filesOnDisk()).filter((f) => !before.includes(f));
    expect(leaked).toEqual([]);
  });
});
