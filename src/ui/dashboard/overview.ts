// «Обзор сети» (U-18, С3): не больше четырёх плиток-итогов. До экрана учредителей (M20) это товарные плитки первого круга;
// остальные семь остаются на «Все показатели» `/a/indicators` и проходят там (R18i).
export const OVERVIEW_TILE_IDS = ['received', 'discrepancies', 'inTransit', 'writtenOff'] as const;
export const OVERVIEW_TILES_MAX = 4;
export type OverviewTileId = (typeof OVERVIEW_TILE_IDS)[number];
