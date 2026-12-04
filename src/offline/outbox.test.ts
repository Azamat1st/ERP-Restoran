import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PurchaseInput } from '@/domain/purchasing/types';

// Очередь телефона (§15) без браузера: IndexedDB подменена памятью, сеть — fetch-заглушкой. Проверяем то, что уходит в POST /api/purchases.
vi.mock('./idb', () => {
  const stores: Record<string, Map<string, unknown>> = { outbox: new Map(), bootstrap: new Map(), drafts: new Map() };
  const db = {
    get: async (store: string, key: string) => stores[store].get(key),
    getAll: async (store: string) => [...stores[store].values()],
    put: async (store: string, value: { idempotencyKey?: string }, key?: string) => { stores[store].set(key ?? value.idempotencyKey ?? '', { ...value }); },
    delete: async (store: string, key: string) => { stores[store].delete(key); },
  };
  return { offlineDb: async () => db, warnOffline: () => undefined };
});

const { outbox, MAX_SERVER_FAILURES } = await import('./outbox');

const CREATED = '2026-12-05T08:20:00.000Z';
const payload = (idempotencyKey: string): PurchaseInput => ({ idempotencyKey, kind: 'self', supplierId: 's1', toLocationId: 'l1', invoiceNumber: null,
  noReceipt: true, receiptTotal: null, totalMismatchReason: null, deliveryDate: null, deliveryNote: null,
  lines: [{ productId: 'p1', qty: 1, pricePerUnit: 4000 }], photos: [], clientCreatedAt: CREATED });
const accepted = () => new Response(JSON.stringify({ ok: true, data: { documentId: 'd1', number: 7, status: 'in_transit', alerts: [] } }), { status: 200 });

type Sent = { body: Record<string, unknown>; owner: string | null };
let sent: Sent[] = [];
function serverAnswers(...answers: (() => Response | never)[]) {
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    sent.push({ body: JSON.parse((init.body as FormData).get('payload') as string), owner: new Headers(init.headers).get('x-outbox-owner') });
    const answer = answers[Math.min(sent.length, answers.length) - 1];
    return answer();
  }));
}
const offline = (): never => { throw new TypeError('Failed to fetch'); };

beforeEach(() => {
  sent = [];
  vi.useFakeTimers({ toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('outbox', () => {
  it('D03: каждая попытка несёт свои часы телефона clientSentAt, а clientCreatedAt остаётся моментом «Сохранить»; владелец — в каждой попытке', async () => {
    serverAnswers(offline, accepted);
    await outbox.enqueuePurchase({ idempotencyKey: 'k-d03', userId: 'u-owner', payload: payload('k-d03'), photos: [] });

    vi.setSystemTime(new Date('2026-12-05T09:00:00.000Z'));
    expect((await outbox.send('k-d03'))?.kind).toBe('retry');
    vi.setSystemTime(new Date('2026-12-05T09:40:00.000Z'));
    expect((await outbox.send('k-d03'))?.kind).toBe('sent');

    expect(sent.map((s) => s.body.clientSentAt)).toEqual(['2026-12-05T09:00:00.000Z', '2026-12-05T09:40:00.000Z']);
    expect(sent.map((s) => s.body.clientCreatedAt)).toEqual([CREATED, CREATED]);
    expect(sent.map((s) => s.owner)).toEqual(['u-owner', 'u-owner']);
    expect(await outbox.list('u-owner')).toEqual([]);
  });

  it('устойчивый сбой сервера (5xx, не JSON) — после MAX_SERVER_FAILURES подряд «Не отправлено» с кодом; «Повторить» отправляет снова', async () => {
    const broken = () => new Response('<html>Bad gateway</html>', { status: 502 });
    serverAnswers(...Array.from({ length: MAX_SERVER_FAILURES }, () => broken), accepted);
    await outbox.enqueuePurchase({ idempotencyKey: 'k-5xx', userId: 'u-5xx', payload: payload('k-5xx'), photos: [] });

    for (let n = 1; n < MAX_SERVER_FAILURES; n += 1) await outbox.send('k-5xx');
    expect((await outbox.list('u-5xx'))[0].state).toBe('pending');
    await outbox.send('k-5xx');
    const [failed] = await outbox.list('u-5xx');
    expect(failed.state).toBe('failed');
    expect(failed.error?.meta?.status).toBe(502);
    expect((await outbox.flush('u-5xx')).sent).toBe(0); // «Не отправлено» само не повторяется

    expect((await outbox.retry('k-5xx'))?.kind).toBe('sent');
    expect(await outbox.list('u-5xx')).toEqual([]);
    expect(sent).toHaveLength(MAX_SERVER_FAILURES + 1);
  });
});
