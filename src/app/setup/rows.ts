import type { CexKind, LocationType } from '@/domain/platform/types';

/** Точка-заготовка или точка сети, как её отдаёт сервер (`DEFAULT_SETUP_LOCATIONS` / `NETWORK_SETUP_LOCATIONS`). */
export type SetupSeed = { name: string; type: LocationType; cexKind?: CexKind };

/** Строка списка точек /setup; `preset` — подставлена кнопкой «Названия сети» (R55, решение 10.3). */
export type SetupRow = { key: number; name: string; type: LocationType; cexKind: CexKind | null; original: string; preset: boolean };

export function rowsFrom(seeds: readonly SetupSeed[], opts: { preset: boolean; firstKey?: number }): SetupRow[] {
  const firstKey = opts.firstKey ?? 0;
  return seeds.map((s, i) => ({ key: firstKey + i, name: s.name, type: s.type, cexKind: s.cexKind ?? null, original: s.name, preset: opts.preset }));
}

/** «Временное название» — только у заготовки, имя которой не правили; названия сети — настоящие. */
export const isPlaceholderRow = (row: SetupRow): boolean => !row.preset && row.name.trim() === row.original;

export const toSetupLocations = (rows: readonly SetupRow[]) =>
  rows.map((r) => ({ name: r.name, type: r.type, isPlaceholderName: isPlaceholderRow(r), cexKind: r.cexKind }));
