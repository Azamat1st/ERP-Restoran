// Единственная клиентская функция отправки закупки: «Сохранить» зовёт только её. Таск 08 поставит за неё
// офлайн-очередь (outbox.enqueuePurchase), не меняя форму.
import type { Result } from '@/domain/platform/types';
import type { PurchaseInput, SubmitPurchaseResult } from '@/domain/purchasing/types';

export type PurchasePhoto = { blob: Blob; exifTakenAt: string | null; fileModifiedAt: string | null; role: 'receipt' | 'invoice' | 'goods' };

/** Сервер ответил не Result (5xx, страница ошибки): это сбой с кодом, а не «нет связи». */
export class ServerFailure extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
  }
}

/** POST /api/purchases. Бросает TypeError при сбое сети и ServerFailure, если ответ не JSON-Result. */
export async function sendPurchase(payload: PurchaseInput, photos: PurchasePhoto[]): Promise<Result<SubmitPurchaseResult>> {
  const form = new FormData();
  const body = { ...payload, clientSentAt: new Date().toISOString(), photos: photos.map((p, n) => ({ fileId: `local:${n}`, role: p.role })) };
  form.set('payload', JSON.stringify(body));
  photos.forEach((p, n) => {
    form.set(`photo_${n}`, p.blob, `photo_${n}.jpg`);
    form.set(`photo_${n}_meta`, JSON.stringify({ exifTakenAt: p.exifTakenAt, fileModifiedAt: p.fileModifiedAt, role: p.role }));
  });
  const response = await fetch('/api/purchases', { method: 'POST', body: form, credentials: 'same-origin' });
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
