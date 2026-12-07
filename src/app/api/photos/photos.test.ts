// POST /api/photos (CLAUDE.md, «Route handlers»): сессия проверяется до чтения тела, тело читается потоком с пределом.
import { describe, expect, it, vi } from 'vitest';
import { MAX_PHOTO_BYTES } from '@/domain/files/types';

const session = vi.hoisted(() => ({ ctx: null as unknown }));
vi.mock('@/ui/identity/server', () => ({ currentCtx: async () => session.ctx }));

const { POST } = await import('./route');
const { readPhotoUpload } = await import('./body');

const CHUNK = 64 * 1024;
const BOUNDARY = 'erp-test-boundary';

/** Тело из одинаковых кусков по 64 КБ; считает, сколько кусков сервер реально вытянул из потока. */
function streamedRequest(totalBytes: number) {
  let pulled = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (pulled * CHUNK >= totalBytes) return controller.close();
      pulled += 1;
      controller.enqueue(new Uint8Array(CHUNK));
    },
  }, { highWaterMark: 0 });
  const request = new Request('http://localhost:3000/api/photos', {
    method: 'POST', body, duplex: 'half', headers: { 'content-type': `multipart/form-data; boundary=${BOUNDARY}` },
  } as RequestInit);
  return { request, pulled: () => pulled };
}

// 3 × 10 МБ: втрое больше любого допустимого тела.
const HUGE = 3 * MAX_PHOTO_BYTES;
const HUGE_CHUNKS = HUGE / CHUNK;
// Предел тела — файл 10 МБ плюс поля формы (256 КБ): дальше этого чтение должно оборваться.
const LIMIT_CHUNKS = (MAX_PHOTO_BYTES + 256 * 1024) / CHUNK;

describe('POST /api/photos', () => {
  it('без сессии — 401, и ни одного куска тела не прочитано', async () => {
    session.ctx = null;
    const { request, pulled } = streamedRequest(HUGE);
    const response = await POST(request);
    expect(response.status).toBe(401);
    expect((await response.json()).error.code).toBe('UNAUTHENTICATED');
    expect(pulled()).toBe(0);
  });

  it('тело больше предела — VALIDATION files.tooLarge, чтение обрывается на пределе, а не дочитывает 30 МБ', async () => {
    session.ctx = { actor: { userId: 'u-1' } };
    const { request, pulled } = streamedRequest(HUGE);
    const response = await POST(request);
    expect(response.status).toBe(422);
    expect((await response.json()).error.fields).toEqual({ file: 'files.tooLarge' });
    expect(pulled()).toBeLessThanOrEqual(LIMIT_CHUNKS + 2);
    expect(pulled()).toBeLessThan(HUGE_CHUNKS);
  });
});

describe('readPhotoUpload', () => {
  it('обычная форма: байты файла, тип и meta', async () => {
    const form = new FormData();
    form.set('file', new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], { type: 'image/jpeg' }), 'p.jpg');
    form.set('meta', JSON.stringify({ idempotencyKey: 'k-1', purpose: 'purchase', exifTakenAt: null }));
    const result = await readPhotoUpload(new Request('http://localhost:3000/api/photos', { method: 'POST', body: form }));
    expect(result.ok && { ...result.data, bytes: [...result.data.bytes] }).toEqual({
      bytes: [0xff, 0xd8, 0xff, 0xe0], mimeType: 'image/jpeg',
      meta: { idempotencyKey: 'k-1', purpose: 'purchase', exifTakenAt: null, fileModifiedAt: null },
    });
  });

  it('пустой файл и форма без meta — VALIDATION с ключом поля file', async () => {
    const empty = new FormData();
    empty.set('file', new Blob([], { type: 'image/jpeg' }), 'p.jpg');
    empty.set('meta', JSON.stringify({ idempotencyKey: 'k-2', purpose: 'purchase' }));
    const r1 = await readPhotoUpload(new Request('http://localhost:3000/api/photos', { method: 'POST', body: empty }));
    expect(!r1.ok && r1.error.fields).toEqual({ file: 'files.empty' });
    const noMeta = new FormData();
    noMeta.set('file', new Blob([new Uint8Array([1])], { type: 'image/jpeg' }), 'p.jpg');
    const r2 = await readPhotoUpload(new Request('http://localhost:3000/api/photos', { method: 'POST', body: noMeta }));
    expect(!r2.ok && r2.error.fields).toEqual({ file: 'errors.field.invalid' });
  });
});
