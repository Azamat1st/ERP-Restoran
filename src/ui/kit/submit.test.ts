import { afterEach, describe, expect, it, vi } from 'vitest';
import { isNetworkFailure, SUBMIT_TIMEOUT_MS, withTimeout } from './submit';

describe('отправка формы: что считается «нет связи» (§13 «Сбой», история 98)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('нет ответа за SUBMIT_TIMEOUT_MS → сетевой сбой (offline, повтор тем же ключом)', async () => {
    vi.useFakeTimers();
    expect(SUBMIT_TIMEOUT_MS).toBeGreaterThan(0);
    const caught = withTimeout(new Promise<never>(() => undefined), SUBMIT_TIMEOUT_MS).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(SUBMIT_TIMEOUT_MS);
    expect(isNetworkFailure(await caught)).toBe(true);
  });

  it('ответ до срока проходит как есть', async () => {
    await expect(withTimeout(Promise.resolve('готово'), SUBMIT_TIMEOUT_MS)).resolves.toBe('готово');
  });

  it('сетевая ошибка fetch — offline; любой другой TypeError и прочие ошибки — поломка с кодом', () => {
    expect(isNetworkFailure(new TypeError('Failed to fetch'))).toBe(true);
    expect(isNetworkFailure(new TypeError('Load failed'))).toBe(true);
    expect(isNetworkFailure(new TypeError('NetworkError when attempting to fetch resource.'))).toBe(true);
    expect(isNetworkFailure(new TypeError("Cannot read properties of undefined (reading 'id')"))).toBe(false);
    expect(isNetworkFailure(new Error('boom'))).toBe(false);
  });
});
