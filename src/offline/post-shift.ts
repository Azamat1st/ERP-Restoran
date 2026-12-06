// HTTP-отправка смены в стабильный маршрут POST /api/shifts (не server action: id действий меняются со сборкой, §15). Тот же заголовок владельца, что у закупки.
import type { SubmitShiftResult } from '@/domain/cash';
import type { ShiftOfflineInput } from '@/domain/cash/offline';
import type { Id, Result } from '@/domain/platform/types';
import type { OutboxPhoto } from './idb';
import { OWNER_HEADER, ServerFailure } from './post';

export const SHIFTS_URL = '/api/shifts';

/** Одна попытка. Бросает TypeError при сбое сети и ServerFailure, если ответ не Result. */
export async function postShift(payload: ShiftOfflineInput, photos: OutboxPhoto[], ownerId: Id): Promise<Result<SubmitShiftResult>> {
  const form = new FormData();
  form.set('payload', JSON.stringify(payload));
  photos.forEach((p, n) => {
    form.set(`photo_${n}`, p.blob, `photo_${n}.jpg`);
    form.set(`photo_${n}_meta`, JSON.stringify({ exifTakenAt: p.exifTakenAt, fileModifiedAt: p.fileModifiedAt, role: p.role }));
  });
  const response = await fetch(SHIFTS_URL, { method: 'POST', body: form, credentials: 'same-origin', headers: { [OWNER_HEADER]: ownerId } });
  const text = await response.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ServerFailure(response.status);
  }
  if (typeof parsed !== 'object' || parsed === null || !('ok' in parsed)) throw new ServerFailure(response.status);
  return parsed as Result<SubmitShiftResult>;
}
