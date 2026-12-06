// Очередь отправки закупок и смен (§15, M.3.14): одна очередь и один механизм, тип записи — `type` (нет — закупка): «Сохранить» всегда кладёт сюда; отправка — при сохранении, по `online`, при открытии и раз в 30 с.
// Повторы — с тем же ключом идемпотентности: на сервере всегда одна закупка.
import { type DomainError, type ErrorCode, HTTP_STATUS_BY_CODE, type Id, type Result } from '@/domain/platform/types';
import type { SubmitShiftResult } from '@/domain/cash';
import type { ShiftOfflineInput } from '@/domain/cash/offline';
import type { PurchaseInput, SubmitPurchaseResult } from '@/domain/purchasing/types';
import { localPhotoKey } from './shift-photos';
import { offlineDb, type OutboxError, type OutboxItem, type OutboxPhoto, type OutboxState, type PurchaseOutboxItem } from './idb';
import { postPurchase, ServerFailure } from './post';
import { postShift } from './post-shift';
import { withoutPin } from './shift-secrets';

export const FLUSH_EVERY_MS = 30_000;
/** Столько ответов-сбоев сервера подряд (5xx, 413, не JSON) — и элемент уходит в «Не отправлено» с кодом и «Повторить». */
export const MAX_SERVER_FAILURES = 5;
export const SERVER_FAILED_KEY = 'offline.serverFailed';
/** Ответы, после которых повтор ничего не изменит: элемент уходит в «Не отправлено» до исправления. */
const REJECTED: ErrorCode[] = ['VALIDATION', 'FORBIDDEN', 'CONFLICT', 'NOT_FOUND', 'PIN_INVALID'];

export type Attempt = { kind: 'sent'; result: SubmitPurchaseResult } | { kind: 'shiftSent'; result: SubmitShiftResult } | { kind: 'retry' } | { kind: 'server'; status: number } | { kind: 'login' }
  | { kind: 'failed'; error: DomainError };
export type OutboxEntry = { idempotencyKey: string; kind: PurchaseInput['kind']; state: OutboxState; error: OutboxError | null; savedAt: string };
export type SentEntry = { idempotencyKey: string; documentId: Id; number: number };
export type ShiftOutboxEntry = { idempotencyKey: string; shiftId: Id; state: OutboxState; error: OutboxError | null; savedAt: string };
export type ShiftSentEntry = { idempotencyKey: string; shiftId: Id };

const listeners = new Set<() => void>();
const inflight = new Map<string, Promise<Attempt | null>>();
const sentLog: SentEntry[] = [];
const shiftSentLog: ShiftSentEntry[] = [];
let flushing: Promise<FlushResult> | null = null;
type FlushResult = { sent: number; failed: number; waitingLogin: number };

const emit = () => listeners.forEach((l) => l());

async function attempt(item: OutboxItem): Promise<Attempt> {
  let r: Result<SubmitPurchaseResult> | Result<SubmitShiftResult>;
  try {
    r = item.type === 'shift' ? await postShift(item.payload, item.photos, item.userId) : await postPurchase(item.payload, item.photos, item.userId);
  } catch (error) {
    return error instanceof ServerFailure ? { kind: 'server', status: error.status } : { kind: 'retry' }; // нет сети — ждать и повторять
  }
  if (r.ok) return item.type === 'shift' ? { kind: 'shiftSent', result: r.data as SubmitShiftResult } : { kind: 'sent', result: r.data as SubmitPurchaseResult };
  if (r.error.code === 'UNAUTHENTICATED') return { kind: 'login' };
  return REJECTED.includes(r.error.code) ? { kind: 'failed', error: r.error } : { kind: 'server', status: HTTP_STATUS_BY_CODE[r.error.code] };
}

/** Что записать в элемент после неудачной попытки: сбои сервера считаются подряд, сеть счётчик не трогает. */
function afterFailure(current: OutboxItem, a: Exclude<Attempt, { kind: 'sent' | 'shiftSent' }>): Pick<OutboxItem, 'state' | 'error' | 'serverFailures'> {
  if (a.kind === 'failed') return { state: 'failed', error: a.error, serverFailures: 0 };
  if (a.kind === 'login') return { state: 'login', error: null, serverFailures: 0 };
  const serverFailures = (current.serverFailures ?? 0) + (a.kind === 'server' ? 1 : 0);
  if (a.kind === 'server' && serverFailures >= MAX_SERVER_FAILURES) {
    return { state: 'failed', error: { code: 'SERVER_FAILURE', messageKey: SERVER_FAILED_KEY, meta: { status: a.status } }, serverFailures };
  }
  return { state: current.state === 'login' ? 'login' : 'pending', error: null, serverFailures };
}

/** Снимки смены, лежавшие в IndexedDB до отправки: ушли — стираем. */
async function forgetLocalPhotos(form: unknown): Promise<void> {
  const ids = (form as { localPhotoIds?: string[] } | null)?.localPhotoIds ?? [];
  const db = await offlineDb();
  await Promise.all(ids.map((id) => db.delete('drafts', localPhotoKey(id))));
}

async function settle(item: OutboxItem, a: Attempt): Promise<void> {
  const db = await offlineDb();
  if (a.kind === 'shiftSent') {
    await db.delete('outbox', item.idempotencyKey);
    shiftSentLog.push({ idempotencyKey: item.idempotencyKey, shiftId: a.result.shiftId });
    await forgetLocalPhotos(item.form);
    return;
  }
  if (a.kind === 'sent') {
    await db.delete('outbox', item.idempotencyKey);
    sentLog.push({ idempotencyKey: item.idempotencyKey, documentId: a.result.documentId, number: a.result.number });
    return;
  }
  const current = await db.get('outbox', item.idempotencyKey);
  if (!current || current.savedAt !== item.savedAt) return; // пока шла попытка, элемент пересохранили из формы
  const next = { ...current, ...afterFailure(current, a), attempts: current.attempts + 1 };
  await db.put('outbox', next.state === 'failed' ? withoutPin(next) : next); // «Не отправлено»: PIN второго подписанта не хранится, повтор — только «Исправить и сдать заново»
}

/** Одна попытка отправить элемент; параллельный вызов с тем же ключом ждёт уже идущую. */
function deliver(idempotencyKey: string): Promise<Attempt | null> {
  const running = inflight.get(idempotencyKey);
  if (running) return running;
  const run = (async () => {
    const item = await (await offlineDb()).get('outbox', idempotencyKey);
    if (!item) return null;
    const a = await attempt(item);
    await settle(item, a);
    emit();
    return a;
  })().finally(() => inflight.delete(idempotencyKey));
  inflight.set(idempotencyKey, run);
  return run;
}

async function flushUser(currentUserId: Id): Promise<FlushResult> {
  const all = await (await offlineDb()).getAll('outbox');
  const mine = all.filter((i) => i.userId === currentUserId && i.state !== 'failed').sort((a, b) => a.savedAt.localeCompare(b.savedAt));
  const result: FlushResult = { sent: 0, failed: 0, waitingLogin: 0 };
  for (const [n, item] of mine.entries()) {
    const a = await deliver(item.idempotencyKey);
    if (a?.kind === 'sent' || a?.kind === 'shiftSent') result.sent += 1;
    if (a?.kind === 'failed') result.failed += 1;
    if (a?.kind === 'login') {
      result.waitingLogin = mine.length - n; // сессия кончилась — остальные ждут входа того же человека
      break;
    }
    if (a?.kind === 'retry' || a?.kind === 'server') break; // связи нет или сервер сбоит — остальные попробуем в следующий раз
  }
  return result;
}

export const outbox = {
  /** Кладёт закупку в очередь (тот же ключ — заменяет прежнюю версию, например после «Открыть и исправить»). */
  async enqueuePurchase(item: { idempotencyKey: string; userId: Id; payload: PurchaseInput; photos: OutboxPhoto[]; form?: unknown }): Promise<void> {
    await (await offlineDb()).put('outbox', { idempotencyKey: item.idempotencyKey, userId: item.userId, payload: item.payload, photos: item.photos,
      form: item.form ?? null, savedAt: new Date().toISOString(), state: 'pending', error: null, attempts: 0 });
    emit();
  },
  /** Кладёт смену в очередь: ключ записи = submitKey (повтор «Сдать» заменяет прежнюю запись, на сервере смена одна). */
  async enqueueShift(item: { userId: Id; payload: ShiftOfflineInput; photos: OutboxPhoto[]; localPhotoIds: string[] }): Promise<void> {
    await (await offlineDb()).put('outbox', { type: 'shift', idempotencyKey: item.payload.submitKey, userId: item.userId, payload: item.payload, photos: item.photos,
      form: { localPhotoIds: item.localPhotoIds }, savedAt: new Date().toISOString(), state: 'pending', error: null, attempts: 0 });
    emit();
  },
  /** Смены владельца в очереди — для экрана смены. */
  async listShifts(userId: Id): Promise<ShiftOutboxEntry[]> {
    const all = await (await offlineDb()).getAll('outbox');
    return all.flatMap((i) => (i.type === 'shift' && i.userId === userId ? [{ idempotencyKey: i.idempotencyKey, shiftId: i.payload.shiftId, state: i.state, error: i.error, savedAt: i.savedAt }] : []))
      .sort((a, b) => a.savedAt.localeCompare(b.savedAt));
  },
  /** Какие смены ушли за время работы страницы. */
  sentShifts(): ShiftSentEntry[] {
    return [...shiftSentLog];
  },
  /** Отправить сейчас один элемент (путь «Сохранить»). */
  send: deliver,
  /** «Повторить» у элемента из «Не отправлено» после сбоев сервера: снова в очередь и сразу попытка. */
  async retry(idempotencyKey: string): Promise<Attempt | null> {
    const db = await offlineDb();
    const item = await db.get('outbox', idempotencyKey);
    if (!item) return null;
    await db.put('outbox', { ...item, state: 'pending', error: null, serverFailures: 0 });
    emit();
    return deliver(idempotencyKey);
  },
  /** Отправляет всё, что ждёт, у текущего пользователя; закупки другого пользователя ждут его входа. */
  flush(currentUserId: Id): Promise<FlushResult> {
    flushing ??= flushUser(currentUserId).finally(() => { flushing = null; });
    return flushing;
  },
  async list(userId: Id): Promise<OutboxEntry[]> {
    const all = await (await offlineDb()).getAll('outbox');
    return all.flatMap((i) => (i.type !== 'shift' && i.userId === userId ? [{ idempotencyKey: i.idempotencyKey, kind: i.payload.kind, state: i.state, error: i.error, savedAt: i.savedAt }] : []))
      .sort((a, b) => a.savedAt.localeCompare(b.savedAt));
  },
  /** Закупка из очереди (для «Открыть и исправить»); смена — не закупка. */
  async get(idempotencyKey: string): Promise<PurchaseOutboxItem | null> {
    const item = await (await offlineDb()).get('outbox', idempotencyKey);
    return item && item.type !== 'shift' ? item : null;
  },
  async remove(idempotencyKey: string): Promise<void> {
    await (await offlineDb()).delete('outbox', idempotencyKey);
    emit();
  },
  /** Что ушло за время работы страницы — чтобы показать номер. */
  sent(): SentEntry[] {
    return [...sentLog];
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
