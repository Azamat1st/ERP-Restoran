import { afterEach, describe, expect, it, vi } from 'vitest';
import { logger } from './logger';

function captureConsole(): string[] {
  const lines: string[] = [];
  for (const method of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      lines.push(args.map(String).join(' '));
    });
  }
  return lines;
}

describe('logger (§5: пароли, PIN и токены никогда не пишутся в лог)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('пишет событие и обычные поля, но не пароль, PIN, токен и cookie — даже вложенные', () => {
    const lines = captureConsole();

    logger.warn('auth.login_failed', {
      login: 'ivanov',
      password: 'Sekret-Parol-1',
      pin: '4729',
      sessionToken: 'tok_9f8e7d',
      nested: { token: 'zz-top-secret', list: [{ tempPassword: 'Temp-Parol-3' }] },
      headers: { cookie: 'sid=abc123cookie' },
      pinCode: 'PinCode-5511',
      device: { pin_code: 'Pin-Code-6622', API_TOKEN_VALUE: 'Api-Tok-7733', clientSecretKey: 'Cl-Sec-8844' },
    });
    logger.error('action.crash', { error: new Error('boom'), input: { newPassword: 'NewSekret-2' } });

    const out = lines.join('\n');
    expect(out).toContain('auth.login_failed');
    expect(out).toContain('ivanov');
    expect(out).toContain('boom');
    for (const secret of ['Sekret-Parol-1', '"4729"', 'tok_9f8e7d', 'zz-top-secret', 'Temp-Parol-3', 'abc123cookie', 'NewSekret-2', 'PinCode-5511', 'Pin-Code-6622', 'Api-Tok-7733', 'Cl-Sec-8844']) {
      expect(out).not.toContain(secret);
    }
  });
});
