// Единственная клиентская функция отправки закупки: «Сохранить» зовёт только её. За ней — офлайн-очередь (таск 08, §15):
// закупка всегда сначала ложится в телефон, потом уходит в POST /api/purchases с тем же ключом.
import type { DomainError, Id, Result } from '@/domain/platform/types';
import type { PurchaseInput, SubmitPurchaseResult } from '@/domain/purchasing/types';
import { formDrafts } from '@/offline/form-drafts';
import { type OutboxPhoto, warnOffline } from '@/offline/idb';
import { outbox } from '@/offline/outbox';
import { postPurchase } from '@/offline/post';

export { ServerFailure } from '@/offline/post';
export type PurchasePhoto = OutboxPhoto;
/** sent — сервер принял (номер есть); queued — лежит в телефоне и уйдёт сам; rejected — 422/403/409: «Не отправлено», форма показывает ошибку. */
export type SendOutcome = { state: 'sent'; result: SubmitPurchaseResult } | { state: 'queued' } | { state: 'rejected'; error: DomainError };
type QueueMeta = { userId: Id; form: unknown; draftKey: string | null };

const fromResult = (r: Result<SubmitPurchaseResult>): SendOutcome => (r.ok ? { state: 'sent', result: r.data } : { state: 'rejected', error: r.error });

/** В очередь, черновик удаляется, первая попытка сразу. */
export async function sendPurchase(payload: PurchaseInput, photos: PurchasePhoto[], queue: QueueMeta): Promise<SendOutcome> {
  try {
    await outbox.enqueuePurchase({ idempotencyKey: payload.idempotencyKey, userId: queue.userId, payload, photos, form: queue.form });
  } catch (error) {
    // Единственный путь мимо очереди: IndexedDB недоступна (приватный режим) — одна прямая отправка; бросает TypeError / ServerFailure.
    warnOffline('enqueue', error);
    return fromResult(await postPurchase(payload, photos, queue.userId));
  }
  if (queue.draftKey) await formDrafts.clear(queue.draftKey).catch((error: unknown) => warnOffline('draft clear', error));
  const attempt = await outbox.send(payload.idempotencyKey);
  if (attempt?.kind === 'sent') return { state: 'sent', result: attempt.result };
  if (attempt?.kind === 'failed') return { state: 'rejected', error: attempt.error };
  return { state: 'queued' };
}
