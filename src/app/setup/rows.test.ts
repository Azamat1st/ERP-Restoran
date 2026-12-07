// R55 (решение 10.3): строки «Названий сети» уходят на сервер без метки «временное», заготовки — с ней, пока имя не правили.
import { describe, expect, it } from 'vitest';
import { rowsFrom, toSetupLocations } from './rows';

const PLACEHOLDERS = [{ name: 'Ресторан 1', type: 'restaurant' as const }, { name: 'Мясной цех', type: 'cex' as const, cexKind: 'meat' as const }];
const NETWORK = [{ name: 'Маркет', type: 'market' as const }, { name: 'Производственный цех', type: 'cex' as const, cexKind: 'production' as const }];

describe('строки точек /setup', () => {
  it('заготовка без правки — временное название; после правки — нет', () => {
    const rows = rowsFrom(PLACEHOLDERS, { preset: false });
    expect(toSetupLocations(rows).map((l) => l.isPlaceholderName)).toEqual([true, true]);
    const renamed = rows.map((r, i) => (i === 0 ? { ...r, name: 'Варшавское Шоссе' } : r));
    expect(toSetupLocations(renamed).map((l) => l.isPlaceholderName)).toEqual([false, true]);
  });

  it('«Названия сети»: без метки «временное», даже если имя не правили; вид цеха доходит до сервера', () => {
    expect(toSetupLocations(rowsFrom(NETWORK, { preset: true }))).toEqual([
      { name: 'Маркет', type: 'market', isPlaceholderName: false, cexKind: null },
      { name: 'Производственный цех', type: 'cex', isPlaceholderName: false, cexKind: 'production' },
    ]);
  });

  it('ключи строк новой подстановки не совпадают с прежними', () => {
    const first = rowsFrom(PLACEHOLDERS, { preset: false });
    const next = rowsFrom(NETWORK, { preset: true, firstKey: first.length });
    expect(new Set([...first, ...next].map((r) => r.key)).size).toBe(first.length + next.length);
  });
});
