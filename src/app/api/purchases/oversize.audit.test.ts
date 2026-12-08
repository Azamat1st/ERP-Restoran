// Аудит 2026-12 (вторая проверка, ref-cash): воспроизведение OPS-6 на серверной части. Прокси Next отдаёт маршруту не больше
// 10 МБ тела (experimental.proxyClientMaxBodySize, по умолчанию 10 485 760; next/dist/server/body-streams.js обрывает поток на пределе):
// маршрут закупки получает оборванный multipart. Тест утверждает ПРАВИЛЬНОЕ поведение и сейчас красный. См. scratchpad/audit/ref-cash.md.
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getDocument } from '@/domain/ledger';
import { ok } from '@/domain/platform/result';
import type { Result } from '@/domain/platform/types';
import type { PurchaseInput, SubmitPurchaseResult } from '@/domain/purchasing';
import { OWNER_HEADER } from '@/offline/post';
import { makeWorld, resetDb, type World } from '@/testkit';

const session = vi.hoisted(() => ({ access: null as unknown }));
vi.mock('@/app/p/access', () => ({ purchaserAccess: async () => session.access }));

const { POST } = await import('./route');

/** Столько байт тела доходит до обработчика после прокси Next 16 (значение по умолчанию; в next.config не переопределено). */
const PROXY_BODY_LIMIT = 10 * 1024 * 1024;
const T0 = new Date('2026-12-04T07:40:00Z');
let w: World;

/** Фото, которое телефон не смог ужать (браузер не декодирует HEIC — уходит оригинал): заголовок HEIC и `size` байт. */
function heic(size: number, n: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(size).fill(n + 1);
  bytes.set([0, 0, 0, 0x18, ...new TextEncoder().encode('ftypheic')]);
  return bytes;
}

/** Запрос очереди телефона: payload + photo_<n> + photo_<n>_meta; `cutAt` — сколько байт тела пропустил прокси. */
async function queuedPurchase(photoBytes: number, cutAt: number): Promise<{ request: Request; idempotencyKey: string; sent: number }> {
  const idempotencyKey = randomUUID();
  const roles = ['receipt', 'goods', 'goods', 'goods'] as const;
  const payload: PurchaseInput = { idempotencyKey, kind: 'self', supplierId: w.suppliers.marketSeller, toLocationId: w.loc.rest1, invoiceNumber: null, noReceipt: false,
    receiptTotal: 200000, totalMismatchReason: null, deliveryDate: null, deliveryNote: null, lines: [{ productId: w.products.rice, qty: 2, unit: 'мешок', pricePerUnit: 4000 }],
    photos: roles.map((role, n) => ({ fileId: `local:${n}`, role })), clientCreatedAt: T0.toISOString() };
  const form = new FormData();
  form.set('payload', JSON.stringify(payload));
  roles.forEach((role, n) => {
    form.set(`photo_${n}`, new Blob([heic(photoBytes, n)], { type: 'image/heic' }), `photo_${n}.heic`);
    form.set(`photo_${n}_meta`, JSON.stringify({ role, exifTakenAt: T0.toISOString(), fileModifiedAt: null }));
  });
  const encoded = new Response(form);
  const body = new Uint8Array(await encoded.arrayBuffer());
  const request = new Request('http://localhost:3000/api/purchases', { method: 'POST', body: body.slice(0, cutAt),
    headers: { 'content-type': encoded.headers.get('content-type') ?? '', [OWNER_HEADER]: w.ctx.purchaser.actor.userId } });
  return { request, idempotencyKey, sent: body.length };
}

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
  session.access = ok(w.ctx.purchaser);
});

describe('OPS-6: закупка из очереди с фото, которые телефон не ужал', () => {
  it('контроль: четыре фото по 1 МБ (тело 4 МБ) — закупка принята', async () => {
    const { request } = await queuedPurchase(1024 * 1024, PROXY_BODY_LIMIT);
    const response = await POST(request);
    const result = (await response.json()) as Result<SubmitPurchaseResult>;
    expect({ status: response.status, ok: result.ok }).toEqual({ status: 200, ok: true });
    // закупка в базе: домен отдаёт её по id из ответа (веб-слой в базу сам не ходит — правило границ)
    const saved = await getDocument(w.ctx.purchaser, { id: result.ok ? result.data.documentId : '' });
    expect(saved).toMatchObject({ ok: true, data: { type: 'purchase' } });
  });

  it('четыре фото по 3 МБ (тело 12 МБ, каждое фото в пределах 10 МБ): отказ называет причину — фото слишком большие, а не «неверное значение»', async () => {
    const { request, sent } = await queuedPurchase(3 * 1024 * 1024, PROXY_BODY_LIMIT);
    expect(sent).toBeGreaterThan(PROXY_BODY_LIMIT);

    const response = await POST(request);
    const result = (await response.json()) as Result<unknown>;

    // Сейчас: VALIDATION { payload: 'errors.field.invalid' } — на телефоне «Не отправлено · Неверное значение», причина не названа
    expect({ status: response.status, reasons: result.ok ? [] : Object.values(result.error.fields ?? {}) }).toEqual({ status: 422, reasons: ['files.tooLarge'] });
  });
});
