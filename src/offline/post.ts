// HTTP-отправка закупки в стабильный маршрут POST /api/purchases (не server action: id действий меняются со сборкой, §15).
import type { Id, Result } from '@/domain/platform/types';
import type { PurchaseInput, SubmitPurchaseResult } from '@/domain/purchasing/types';
import type { OutboxPhoto } from './idb';

export const PURCHASES_URL = '/api/purchases';
/** Чья это закупка: сервер отправляет её только под сессией владельца, иначе отвечает как 401 (§15). */
export const OWNER_HEADER = 'X-Outbox-Owner';

/** Сервер ответил не Result (5xx, страница ошибки): это сбой с кодом, а не «нет связи». */
export class ServerFailure extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
  }
}

/** Одна попытка. clientSentAt — часы телефона в момент именно этой попытки (D03). Бросает TypeError при сбое сети и ServerFailure, если ответ не Result. */
export async function postPurchase(payload: PurchaseInput, photos: OutboxPhoto[], ownerId: Id): Promise<Result<SubmitPurchaseResult>> {
  const form = new FormData();
  const body = { ...payload, clientSentAt: new Date().toISOString(), photos: photos.map((p, n) => ({ fileId: `local:${n}`, role: p.role })) };
  form.set('payload', JSON.stringify(body));
  photos.forEach((p, n) => {
    form.set(`photo_${n}`, p.blob, `photo_${n}.jpg`);
    form.set(`photo_${n}_meta`, JSON.stringify({ exifTakenAt: p.exifTakenAt, fileModifiedAt: p.fileModifiedAt, role: p.role }));
  });
  const response = await fetch(PURCHASES_URL, { method: 'POST', body: form, credentials: 'same-origin', headers: { [OWNER_HEADER]: ownerId } });
  const text = await response.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ServerFailure(response.status);
  }
  if (typeof parsed !== 'object' || parsed === null || !('ok' in parsed)) throw new ServerFailure(response.status);
  return parsed as Result<SubmitPurchaseResult>;
}
