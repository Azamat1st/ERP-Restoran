import { describe, expect, it, vi } from 'vitest';
import { IMPORT_MAX_BYTES } from '@/domain/catalog';
import { previewGate } from './gate';

const APP = 'http://localhost:3100';
const req = (over: Partial<{ origin: string | null; contentLength: string | null }> = {}) => ({ origin: APP, contentLength: '20000', ...over });
const admin = async () => 'admin' as const;
const codeOf = async (r: Response | null) => (r ? ((await r.json()) as { error: { code: string } }).error.code : null);

describe('предпросмотр импорта: Origin → роль → размер, до чтения тела', () => {
  it('чужой Origin → 403, сессию не смотрим', async () => {
    const getRole = vi.fn(admin);
    const r = await previewGate(req({ origin: 'http://evil.test' }), APP, getRole);
    expect(r?.status).toBe(403);
    expect(getRole).not.toHaveBeenCalled();
  });

  it('без сессии → 401; не админ → 403 FORBIDDEN, даже с файлом больше 5 МБ', async () => {
    expect((await previewGate(req(), APP, async () => null))?.status).toBe(401);
    const r = await previewGate(req({ contentLength: String(IMPORT_MAX_BYTES * 3) }), APP, async () => 'purchaser');
    expect(r?.status).toBe(403);
    expect(await codeOf(r)).toBe('FORBIDDEN');
  });

  it('админ, Content-Length больше 5 МБ → 413; без Content-Length → 411', async () => {
    const big = await previewGate(req({ contentLength: String(IMPORT_MAX_BYTES * 2) }), APP, admin);
    expect(big?.status).toBe(413);
    expect(((await big!.json()) as { error: { fields: { file: string } } }).error.fields.file).toBe('import.error.tooLarge');
    expect((await previewGate(req({ contentLength: null }), APP, admin))?.status).toBe(411);
  });

  it('админ, свой Origin, размер в пределах → тело можно читать', async () => {
    expect(await previewGate(req(), APP, admin)).toBeNull();
  });
});
