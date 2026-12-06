import { beforeEach, describe, expect, it } from 'vitest';
import { getSettings, updateSettings } from '@/domain/catalog';
import { clock, DEFAULT_THRESHOLDS } from '@/domain/platform';
import { makeWorld, resetDb, type World } from '@/testkit';
import { settingsInputFromForm } from './settingsInput';

// Шов M-9: форма одной группы настроек (то, что шлёт saveSettingsAction) → updateSettings.
let w: World;
beforeEach(async () => {
  await resetDb();
  clock.set(new Date('2026-12-05T08:00:00Z'));
  w = await makeWorld();
});

describe('форма группы настроек → команда (M-9)', () => {
  it('денежный порог, введённый в рублях, записан в копейках', async () => {
    const r = await updateSettings(w.ctx.admin, settingsInputFromForm({ 'thresholds.managerCashLimit': '12 345,67' }));
    expect(r.ok).toBe(true);
    expect((await getSettings()).thresholds.managerCashLimit).toBe(1_234_567);
  });

  it('безденежный порог пишется как есть, без перевода в копейки', async () => {
    const r = await updateSettings(w.ctx.admin, settingsInputFromForm({ 'thresholds.managerHandoverDays': '5' }));
    expect(r.ok).toBe(true);
    expect((await getSettings()).thresholds.managerHandoverDays).toBe(5);
  });

  it('сохранение одной группы не меняет значения другой', async () => {
    const before = (await getSettings()).thresholds;
    const r = await updateSettings(w.ctx.admin, settingsInputFromForm({ 'thresholds.managerCashLimit': '777', 'thresholds.managerHandoverDays': '9' }));
    expect(r.ok).toBe(true);
    const after = (await getSettings()).thresholds;
    expect(after.managerCashLimit).toBe(77_700);
    expect(after.managerHandoverDays).toBe(9);
    const changed = Object.keys(DEFAULT_THRESHOLDS).filter((k) => after[k as keyof typeof after] !== before[k as keyof typeof before]);
    expect(changed.sort()).toEqual(['managerCashLimit', 'managerHandoverDays']);
  });

  it('форма порогов не перезаписывает пояс и валюту', async () => {
    await updateSettings(w.ctx.admin, { timezone: 'Asia/Tashkent', currency: 'UZS', currencySymbol: 'сум' });
    const input = settingsInputFromForm({ 'thresholds.managerCashLimit': '100' });
    expect(Object.keys(input)).toEqual(['thresholds']);
    await updateSettings(w.ctx.admin, input);
    const s = await getSettings();
    expect([s.timezone, s.currency, s.currencySymbol]).toEqual(['Asia/Tashkent', 'UZS', 'сум']);
  });

  it('форма «Общее» несёт пояс и валюту', () => {
    const input = settingsInputFromForm({ timezone: ' Asia/Tashkent ', currency: 'UZS', currencySymbol: 'сум' });
    expect(input).toMatchObject({ timezone: 'Asia/Tashkent', currency: 'UZS', currencySymbol: 'сум', thresholds: {} });
  });
});
