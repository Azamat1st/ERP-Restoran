import { describe, expect, it } from 'vitest';
import { loadConfig } from './config';

const FULL = { DATABASE_URL: 'postgresql://localhost:5432/erp_x', APP_URL: 'http://localhost:3000' };

describe('config (§2)', () => {
  it('без обязательного ключа не стартует и называет ключ', () => {
    expect(() => loadConfig({ APP_URL: FULL.APP_URL })).toThrow(/DATABASE_URL/);
    expect(() => loadConfig({ DATABASE_URL: FULL.DATABASE_URL })).toThrow(/APP_URL/);
  });

  it('берёт значения по умолчанию: COOKIE_SECURE=false, LOG_LEVEL=info, UPLOAD_DIR в .data', () => {
    const config = loadConfig(FULL);
    expect(config.databaseUrl).toBe(FULL.DATABASE_URL);
    expect(config.appUrl).toBe('http://localhost:3000');
    expect(config.cookieSecure).toBe(false);
    expect(config.logLevel).toBe('info');
    expect(config.uploadDir).toMatch(/\.data[/\\]uploads$/);
  });

  it('читает COOKIE_SECURE=true и отвергает неверный LOG_LEVEL, называя ключ', () => {
    expect(loadConfig({ ...FULL, COOKIE_SECURE: 'true' }).cookieSecure).toBe(true);
    expect(() => loadConfig({ ...FULL, LOG_LEVEL: 'loud' })).toThrow(/LOG_LEVEL/);
  });
});
