import { describe, expect, it } from 'vitest';
import { fileHeaders } from './headers';

const ID = '7d3f0a52-8a7e-4f0e-9a51-3c2b1d0e9f11';
const served = (mimeType: string, isSensitive = false) => fileHeaders({ fileId: ID, mimeType, size: 42, isSensitive });

describe('GET /api/files/:id — заголовки', () => {
  it('PDF Z-отчёта и чека смены — только скачивание (JS внутри PDF не исполняется на домене приложения), кэш как у фото', () => {
    expect(served('application/pdf')).toEqual({ 'Content-Type': 'application/pdf', 'Content-Length': '42', 'Cache-Control': 'private, max-age=86400',
      'X-Content-Type-Options': 'nosniff', 'Content-Disposition': `attachment; filename="${ID}.pdf"` });
  });

  it('кадровый PDF — скачивание без кэша; картинки — во вкладке, кадровая — без кэша', () => {
    expect(served('application/pdf', true)).toMatchObject({ 'Cache-Control': 'private, no-store', 'Content-Disposition': `attachment; filename="${ID}.pdf"` });
    for (const mime of ['image/jpeg', 'image/heic']) expect(served(mime)).not.toHaveProperty('Content-Disposition');
    expect(served('image/png', true)).toMatchObject({ 'Cache-Control': 'private, no-store', 'Content-Type': 'image/png' });
    expect(served('image/png', true)).not.toHaveProperty('Content-Disposition');
  });
});
