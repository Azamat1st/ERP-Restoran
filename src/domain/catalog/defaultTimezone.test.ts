// Круг 3, R54 (решение 10.1): до первого запуска запасной пояс бизнеса — Europe/Moscow, а не UTC.
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { businessTimeZone } from '@/domain/ledger';
import { businessDateOf } from '@/domain/money';
import { DEFAULT_TIMEZONE } from '@/domain/platform';
import { resetDb } from '@/testkit';
import { getSettings } from './index';

// 22:30 по UTC 6 декабря — уже 01:30 7 декабря в Москве (UTC+3): день бизнеса отличается от дня UTC.
const LATE_EVENING_UTC = new Date('2026-12-06T22:30:00Z');

beforeEach(async () => {
  await resetDb(); // строки настроек нет: база до /setup
});

describe('пояс по умолчанию до первого запуска (R54)', () => {
  it('константа — Europe/Moscow', () => {
    expect(DEFAULT_TIMEZONE).toBe('Europe/Moscow');
  });

  it('getSettings() без строки настроек отдаёт Europe/Moscow', async () => {
    expect((await getSettings()).timezone).toBe('Europe/Moscow');
  });

  it('день денежного документа и пояс месяца товара без настроек считаются по Москве', async () => {
    const [date, zone] = await getDb().transaction(async (tx) => [await businessDateOf(tx, LATE_EVENING_UTC), await businessTimeZone(tx)]);
    expect(date).toBe('2026-12-07');
    expect(zone).toBe('Europe/Moscow');
  });
});
