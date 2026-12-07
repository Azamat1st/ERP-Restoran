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

  // Ключ кадровых файлов (E1, решение 9.1): 32 байта в base64; известный ключ — base64 строки из 32 символов.
  const HR_KEY_TEXT = 'test-hr-files-key-0123456789abcd';
  const HR_KEY = Buffer.from(HR_KEY_TEXT).toString('base64');
  const PROD = { ...FULL, NODE_ENV: 'production', PAYROLL_HASH_KEY: 'prod-payroll-hash-key-0123' };
  const keysOf = (env: Record<string, string | undefined>) => {
    try {
      loadConfig(env);
      return null;
    } catch (e) {
      return (e as { keys?: string[] }).keys ?? null;
    }
  };

  it('HR_FILES_KEY: в production без ключа и с ключом не 32 байта — ConfigError с именем ключа', () => {
    expect(keysOf(PROD)).toEqual(['HR_FILES_KEY']);
    expect(keysOf({ ...PROD, HR_FILES_KEY: Buffer.from('short-key-16byte').toString('base64') })).toEqual(['HR_FILES_KEY']);
    expect(keysOf({ ...FULL, HR_FILES_KEY: 'не base64 вовсе' })).toEqual(['HR_FILES_KEY']);
  });

  it('HR_FILES_KEY: заданный ключ — его 32 байта; вне production без ключа — dev-ключ на 32 байта', () => {
    expect(loadConfig({ ...PROD, HR_FILES_KEY: HR_KEY }).hrFilesKey.toString()).toBe(HR_KEY_TEXT);
    const dev = loadConfig(FULL).hrFilesKey;
    expect(dev.length).toBe(32);
    expect(dev.toString()).not.toBe(HR_KEY_TEXT);
  });
});
