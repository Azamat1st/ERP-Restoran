// Фото приёмки — через POST /api/photos сразу после снимка: в черновик листа и в команду идёт только id файла.
import type { Result } from '@/domain/platform/types';
import type { CapturedPhoto } from '@/ui/files/PhotoCapture';
import type { ActionResponse } from '@/ui/kit/submit';

export type ReceivingPhotoPurpose = 'scale' | 'damage' | 'invoice' | 'goods';

export async function uploadReceivingPhoto(photo: CapturedPhoto, purpose: ReceivingPhotoPurpose, idempotencyKey: string):
  Promise<ActionResponse<{ fileId: string }>> {
  const body = new FormData();
  body.append('file', photo.blob, `${purpose}.jpg`);
  body.append('meta', JSON.stringify({ idempotencyKey, purpose, exifTakenAt: photo.exifTakenAt, fileModifiedAt: photo.fileModifiedAt }));
  const response = await fetch('/api/photos', { method: 'POST', body });
  const json: unknown = await response.json().catch(() => null);
  if (json && typeof json === 'object' && 'ok' in json) return json as Result<{ fileId: string }>;
  return { ok: false, crash: { requestId: response.headers.get('x-request-id') ?? `HTTP${response.status}` } };
}
