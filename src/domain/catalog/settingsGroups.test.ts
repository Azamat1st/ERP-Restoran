import { readFileSync } from 'node:fs';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { changeLog } from '@/db/schema';
import { clock, DEFAULT_THRESHOLDS, MONEY_THRESHOLDS, THRESHOLD_GROUP_KEYS, THRESHOLD_GROUPS, type Thresholds } from '@/domain/platform';
import { makeWorld, resetDb, type World } from '@/testkit';
import { getSettings, updateSettings } from './index';

// Шов M-9: экран настроек раскладывает пороги по группам; правка порога — в журнале, право — только у админа.
let w: World;
beforeEach(async () => {
  await resetDb();
  clock.set(new Date('2026-12-05T08:00:00Z'));
  w = await makeWorld();
});

const settingsLog = () => getDb().select().from(changeLog).where(eq(changeLog.entity, 'settings'));

describe('настройки по группам (M-9)', () => {
  it('каждый порог лежит ровно в одной группе и есть в значениях по умолчанию', () => {
    const all = THRESHOLD_GROUPS.flatMap((g) => THRESHOLD_GROUP_KEYS[g]);
    expect(new Set(all).size).toBe(all.length);
    expect([...all].sort()).toEqual(Object.keys(DEFAULT_THRESHOLDS).sort());
  });

  it('у каждого порога и каждой группы есть подпись в ru и uz', () => {
    for (const locale of ['ru', 'uz']) {
      const dict = JSON.parse(readFileSync(path.resolve(import.meta.dirname, `../../../messages/${locale}/catalog.json`), 'utf8')).settings;
      for (const key of Object.keys(DEFAULT_THRESHOLDS)) expect(dict.threshold[key], `${locale}: ${key}`).toBeTruthy();
      for (const group of ['general', ...THRESHOLD_GROUPS]) expect(dict.group[group], `${locale}: group ${group}`).toBeTruthy();
    }
  });

  it('правка денежного порога из любой группы пишется в журнал: было, стало, кто', async () => {
    for (const group of THRESHOLD_GROUPS) {
      const key = THRESHOLD_GROUP_KEYS[group].find((k) => (MONEY_THRESHOLDS as readonly string[]).includes(k)) as keyof Thresholds | undefined;
      if (!key) continue;
      const before = (await getSettings()).thresholds[key];
      const next = before + 12_300;
      const r = await updateSettings(w.ctx.admin, { thresholds: { [key]: next } });
      expect(r.ok, key).toBe(true);
      const row = (await settingsLog()).at(-1)!;
      expect(row).toMatchObject({ action: 'update', actorUserId: w.ctx.admin.actor.userId });
      expect((row.before as { thresholds: Thresholds }).thresholds[key]).toBe(before);
      expect((row.after as { thresholds: Thresholds }).thresholds[key]).toBe(next);
      expect((await getSettings()).thresholds[key]).toBe(next);
    }
  });

  it('отказ проверки ничего не пишет: порог и журнал прежние', async () => {
    const logged = (await settingsLog()).length;
    const r = await updateSettings(w.ctx.admin, { thresholds: { managerCashLimit: -1, advanceReportHours: 0 } });
    expect(r.ok).toBe(false);
    expect((await settingsLog()).length).toBe(logged);
    expect((await getSettings()).thresholds.managerCashLimit).toBe(DEFAULT_THRESHOLDS.managerCashLimit);
  });

  it('настройки меняет только админ: остальные роли получают FORBIDDEN и журнал не растёт', async () => {
    const others = Object.entries(w.ctx).filter(([name]) => !name.startsWith('admin'));
    expect(others.length).toBeGreaterThanOrEqual(10);
    const logged = (await settingsLog()).length;
    for (const [name, ctx] of others) {
      const r = await updateSettings(ctx, { thresholds: { managerCashLimit: 1 } });
      expect(r.ok ? 'OK' : r.error.code, name).toBe('FORBIDDEN');
    }
    expect((await settingsLog()).length).toBe(logged);
    expect((await updateSettings(w.ctx.admin2, { thresholds: { managerCashLimit: 1 } })).ok).toBe(true);
  });
});
