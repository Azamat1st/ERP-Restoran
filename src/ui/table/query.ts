import type { FilterDef } from '@/domain/reports/types';

// Фильтры отчёта ↔ строка запроса: одна запись и для экрана, и для GET /api/reports/:reportId/export.
// Период кладётся как <id>_from и <id>_to; флаг — '1'; пустое не пишется.
export function filtersToQuery(filters: Record<string, unknown>): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value === null || value === undefined || value === '' || value === false) continue;
    if (typeof value === 'object') {
      const range = value as { from?: string; to?: string };
      if (range.from) params.set(`${key}_from`, range.from);
      if (range.to) params.set(`${key}_to`, range.to);
    } else params.set(key, value === true ? '1' : String(value));
  }
  return params;
}

export function queryToFilters(params: URLSearchParams): Record<string, unknown> {
  const filters: Record<string, unknown> = {};
  for (const [key, value] of params) {
    const range = /^(.+)_(from|to)$/.exec(key);
    if (range) filters[range[1]] = { ...(filters[range[1]] as object | undefined), [range[2]]: value };
    else filters[key] = value;
  }
  return filters;
}

/** «Сбросить» в листе фильтров: умолчания отчёта, но скрытый фильтр (выдача из ссылки «N закупок») остаётся и в адресе, и в запросе. */
export function filtersAfterReset(defs: readonly FilterDef[], defaults: Record<string, unknown>, applied: Record<string, unknown>): Record<string, unknown> {
  const kept = Object.fromEntries(defs.filter((f) => f.hidden && applied[f.id] !== undefined && applied[f.id] !== null).map((f) => [f.id, applied[f.id]]));
  return { ...defaults, ...kept };
}
