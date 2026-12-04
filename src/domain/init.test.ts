import { describe, expect, it, vi } from 'vitest';
import { registerAlertType } from '@/domain/alerts';
import { initDomain } from './init';

// setup.ts уже вызвал initDomain() — как instrumentation на сервере; ниже — повторы из других мест того же процесса.
describe('initDomain: один раз на процесс', () => {
  it('повторный вызов ничего не делает и не падает', () => {
    expect(() => {
      initDomain();
      initDomain();
    }).not.toThrow();
  });

  it('копия модуля (как у бандлов Next и воркера Playwright) видит тот же флаг на globalThis', async () => {
    vi.resetModules();
    const fresh = await import('./init');
    expect(fresh.initDomain).not.toBe(initDomain);
    expect(() => fresh.initDomain()).not.toThrow();
  });

  it('registerAlertType по-прежнему отказывает настоящему повтору вида', () => {
    expect(() => registerAlertType({ type: 'price_growth', actions: [] })).toThrow(/уже зарегистрирован/);
  });
});
