import { describe, expect, it } from 'vitest';
import { OVERVIEW_TILE_IDS, OVERVIEW_TILES_MAX } from './overview';

describe('«Обзор сети»: плитки-итоги (U-18)', () => {
  it('не больше четырёх, без повторов; «Зарплатный проект» в их число не входит', () => {
    expect(OVERVIEW_TILE_IDS.length).toBeLessThanOrEqual(OVERVIEW_TILES_MAX);
    expect(new Set(OVERVIEW_TILE_IDS).size).toBe(OVERVIEW_TILE_IDS.length);
    expect(OVERVIEW_TILE_IDS as readonly string[]).not.toContain('payroll');
  });
});
