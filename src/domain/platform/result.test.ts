import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { err, ok, validationError } from './result';

describe('Result: ok / err / validationError', () => {
  it('ok и err дают форму Result из «Границ»; ключ по умолчанию — errors.<код>', () => {
    expect(ok(5)).toEqual({ ok: true, data: 5 });
    expect(err('CONFLICT', 'errors.conflict', { meta: { by: 'Админ 1' } })).toEqual({
      ok: false, error: { code: 'CONFLICT', messageKey: 'errors.conflict', meta: { by: 'Админ 1' } },
    });
    expect(err('FORBIDDEN')).toEqual({ ok: false, error: { code: 'FORBIDDEN', messageKey: 'errors.forbidden' } });
  });

  it('validationError: путь поля → ключ перевода; сообщение не-ключ → errors.field.invalid', () => {
    const schema = z.object({
      qty: z.number({ error: 'errors.field.number' }),
      lines: z.array(z.object({ name: z.string().min(1, 'errors.field.required') })),
      note: z.string(),
    });
    const parsed = schema.safeParse({ qty: 'x', lines: [{ name: '' }], note: 5 });
    expect(parsed.success).toBe(false);
    expect(validationError(parsed.error!)).toEqual({
      ok: false,
      error: {
        code: 'VALIDATION', messageKey: 'errors.validation',
        fields: { qty: 'errors.field.number', 'lines.0.name': 'errors.field.required', note: 'errors.field.invalid' },
      },
    });
  });
});
