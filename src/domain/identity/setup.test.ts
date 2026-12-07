// Круг 3, R55 (решения 10.2–10.4): настоящие названия сети на первом запуске.
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { locations } from '@/db/schema';
import { resetDb } from '@/testkit';
import { NETWORK_SETUP_LOCATIONS, setupFirstRun } from './index';

// Названия — дословно из брифа заказчика (таск 23, «Из брифа»), с типами из таблицы решения 10.2.
const BRIEF_NETWORK = [
  { name: 'Варшавское Шоссе', type: 'restaurant', cexKind: null },
  { name: 'Симферопольское Шоссе', type: 'restaurant', cexKind: null },
  { name: 'Домодедово', type: 'restaurant', cexKind: null },
  { name: 'Ясенки', type: 'restaurant', cexKind: null },
  { name: 'Лобачево', type: 'restaurant', cexKind: null },
  { name: 'Маркет', type: 'market', cexKind: null },
  { name: 'Основной склад', type: 'warehouse', cexKind: null },
  { name: 'Мясной цех', type: 'cex', cexKind: 'meat' },
  { name: 'Производственный цех', type: 'cex', cexKind: 'production' },
];

const device = { deviceId: 'dev-setup', userAgent: 'vitest', ip: '10.0.0.2' };

beforeEach(async () => {
  await resetDb();
});

describe('«Названия сети» на /setup (R55)', () => {
  it('девять точек сети из брифа в порядке экрана, цеха со своими видами', () => {
    expect(NETWORK_SETUP_LOCATIONS.map((l) => ({ name: l.name, type: l.type, cexKind: l.cexKind ?? null }))).toEqual(BRIEF_NETWORK);
  });

  it('настройка с названиями сети: 9 точек без метки «временное», цеха мясной и производственный, у Маркета нет ККТ', async () => {
    const result = await setupFirstRun({
      admin: { fullName: 'Первый Админ', login: 'boss', password: 'secret-pass-1', locale: 'ru' },
      timezone: 'Europe/Moscow', currency: 'RUB', device,
      locations: NETWORK_SETUP_LOCATIONS.map((l) => ({ ...l, isPlaceholderName: false })),
    });
    expect(result.ok).toBe(true);
    const rows = await getDb().select().from(locations);
    expect(rows.map((l) => ({ name: l.name, type: l.type, cexKind: l.cexKind })).sort((a, b) => a.name.localeCompare(b.name)))
      .toEqual([...BRIEF_NETWORK].sort((a, b) => a.name.localeCompare(b.name)));
    expect(rows.some((l) => l.isPlaceholderName)).toBe(false);
    expect(rows.find((l) => l.name === 'Маркет')?.hasCashRegister).toBe(false);
  });
});
