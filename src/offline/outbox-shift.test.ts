import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShiftOfflineInput } from '@/domain/cash/offline';

// Очередь смены (M.3.14) без браузера: IndexedDB — память, сеть — fetch-заглушка. Проверяем то, что уходит в POST /api/shifts.
vi.mock('./idb', () => {
  const stores: Record<string, Map<string, unknown>> = { outbox: new Map(), bootstrap: new Map(), drafts: new Map() };
  const db = {
    get: async (store: string, key: string) => stores[store].get(key),
    getAll: async (store: string) => [...stores[store].values()],
    getAllKeys: async (store: string) => [...stores[store].keys()],
    clear: async (store: string) => { stores[store].clear(); },
    put: async (store: string, value: { idempotencyKey?: string }, key?: string) => { stores[store].set(key ?? value.idempotencyKey ?? '', { ...value }); },
    delete: async (store: string, key: string) => { stores[store].delete(key); },
  };
  return { offlineDb: async () => db, warnOffline: () => undefined, __stores: stores };
});

const { outbox } = await import('./outbox');
const { forgetOfflineUser } = await import('./reset');
const idb = (await import('./idb')) as unknown as { __stores: Record<string, Map<string, unknown>> };

const payload = (submitKey: string): ShiftOfflineInput => ({ shiftId: 's1', submitKey, lines: [{ kind: 'revenue_cash', photoFileId: 'local:0' }],
  clientSubmittedAt: '2026-12-05T08:20:00.000Z', close: { closingCount: 100, signer: { workerId: 'w1', pin: '1234' } } });
const photo = () => ({ blob: new Blob(['z']), exifTakenAt: null, fileModifiedAt: null, role: 'z_report' as const });
const accepted = () => new Response(JSON.stringify({ ok: true, data: { shiftId: 's1', expected: 100, diff: 0, reportStatus: 'submitted', shortageId: null } }), { status: 200 });
const login = () => new Response(JSON.stringify({ ok: false, error: { code: 'UNAUTHENTICATED', messageKey: 'errors.unauthenticated' } }), { status: 401 });
const offline = (): never => { throw new TypeError('Failed to fetch'); };

type Sent = { url: string; payload: Record<string, unknown>; photos: number; owner: string | null };
let sent: Sent[] = [];
function serverAnswers(...answers: (() => Response | never)[]) {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    const form = init.body as FormData;
    sent.push({ url, payload: JSON.parse(form.get('payload') as string), photos: [...form.keys()].filter((k) => /^photo_\d+$/.test(k)).length, owner: new Headers(init.headers).get('x-outbox-owner') });
    return answers[Math.min(sent.length, answers.length) - 1]();
  }));
}

beforeEach(() => { sent = []; });
afterEach(() => { vi.unstubAllGlobals(); });

describe('outbox: смена', () => {
  it('без сети смена ждёт; со связью уходит в /api/shifts с фото, ключом и владельцем, один раз, и не попадает в список закупок', async () => {
    serverAnswers(offline, accepted);
    await outbox.enqueueShift({ userId: 'u-mgr', payload: payload('k-shift'), photos: [photo()], localPhotoIds: ['local:abc'] });
    idb.__stores.drafts.set('shift-photo:local:abc', { value: 'blob' });

    expect((await outbox.send('k-shift'))?.kind).toBe('retry');
    expect((await outbox.listShifts('u-mgr')).map((s) => s.state)).toEqual(['pending']);
    expect(await outbox.list('u-mgr')).toEqual([]);

    expect((await outbox.flush('u-mgr')).sent).toBe(1);
    expect((await outbox.flush('u-mgr')).sent).toBe(0);
    expect(sent.map((s) => [s.url, s.payload.submitKey, s.photos, s.owner])).toEqual(Array(2).fill(['/api/shifts', 'k-shift', 1, 'u-mgr']));
    expect(await outbox.listShifts('u-mgr')).toEqual([]);
    expect(outbox.sentShifts()).toEqual([{ idempotencyKey: 'k-shift', shiftId: 's1' }]);
    expect(idb.__stores.drafts.has('shift-photo:local:abc')).toBe(false); // снимок ушёл — стёрт с телефона
  });

  it('чужая сессия (401): смена ждёт входа владельца и чужим flush не отправляется', async () => {
    serverAnswers(login, accepted);
    await outbox.enqueueShift({ userId: 'u-owner', payload: payload('k-login'), photos: [], localPhotoIds: [] });

    expect((await outbox.flush('u-owner')).waitingLogin).toBe(1);
    expect((await outbox.listShifts('u-owner'))[0].state).toBe('login');
    expect((await outbox.flush('u-other')).sent).toBe(0);
    expect(sent).toHaveLength(1);
  });

  it('отказ сервера (неверный PIN) — «Не отправлено», само не повторяется', async () => {
    const rejected = () => new Response(JSON.stringify({ ok: false, error: { code: 'PIN_INVALID', messageKey: 'identity.pin.invalid' } }), { status: 403 });
    serverAnswers(rejected, accepted);
    await outbox.enqueueShift({ userId: 'u-pin', payload: payload('k-pin'), photos: [], localPhotoIds: [] });
    await outbox.flush('u-pin');
    expect((await outbox.listShifts('u-pin'))[0]).toMatchObject({ state: 'failed', error: { code: 'PIN_INVALID' } });
    expect((await outbox.flush('u-pin')).sent).toBe(0);
    expect(sent).toHaveLength(1);
  });

  const pinOf = (key: string) => ((idb.__stores.outbox.get(key) as { payload: ShiftOfflineInput }).payload.close?.signer as { pin?: string }).pin;

  it('PIN второго подписанта стирается из очереди при отказе PIN_INVALID, но запись остаётся', async () => {
    const rejected = () => new Response(JSON.stringify({ ok: false, error: { code: 'PIN_INVALID', messageKey: 'identity.pin.invalid' } }), { status: 403 });
    serverAnswers(rejected);
    await outbox.enqueueShift({ userId: 'u-pin2', payload: payload('k-pin2'), photos: [], localPhotoIds: [] });
    expect(pinOf('k-pin2')).toBe('1234');
    await outbox.flush('u-pin2');
    expect(pinOf('k-pin2')).toBeUndefined();
    expect((await outbox.listShifts('u-pin2'))[0].state).toBe('failed');
  });

  it('PIN стирается при уходе в «Не отправлено» после сбоев сервера', async () => {
    const broken = () => new Response('oops', { status: 502 });
    serverAnswers(broken);
    await outbox.enqueueShift({ userId: 'u-srv', payload: payload('k-srv'), photos: [], localPhotoIds: [] });
    for (let n = 0; n < 5; n += 1) await outbox.send('k-srv');
    expect((await outbox.listShifts('u-srv'))[0].state).toBe('failed');
    expect(pinOf('k-srv')).toBeUndefined();
  });

  it('выход и вход другого: PIN стёрт у всех смен, записи остались ждать владельца', async () => {
    await outbox.enqueueShift({ userId: 'u-a', payload: payload('k-forget-1'), photos: [], localPhotoIds: [] });
    await outbox.enqueueShift({ userId: 'u-b', payload: payload('k-forget-2'), photos: [], localPhotoIds: [] });
    await forgetOfflineUser();
    expect([pinOf('k-forget-1'), pinOf('k-forget-2')]).toEqual([undefined, undefined]);
    expect(idb.__stores.outbox.has('k-forget-1') && idb.__stores.outbox.has('k-forget-2')).toBe(true);
  });

  it('forgetOfflineUser стирает снимки смены, на которые не ссылается ни одна запись; снимки живой записи остаются', async () => {
    await outbox.enqueueShift({ userId: 'u-ph', payload: payload('k-ph'), photos: [], localPhotoIds: ['local:kept'] });
    idb.__stores.drafts.set('shift-photo:local:kept', { value: 'blob' });
    idb.__stores.drafts.set('shift-photo:local:orphan', { value: 'blob' });
    idb.__stores.drafts.set('purchase-form', { value: 'x' });
    await forgetOfflineUser();
    expect([...idb.__stores.drafts.keys()].sort()).toEqual(['purchase-form', 'shift-photo:local:kept']);
  });
});
