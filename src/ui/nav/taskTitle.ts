import { formatDate } from '@/i18n/format';

/** Подстановки в заголовок задачи: календарный день `2026-12-05` показывается как `05.12.2026`, остальное — как есть. */
export function taskTitleValues(values: Record<string, string | number> | undefined): Record<string, string | number> | undefined {
  if (!values) return values;
  return Object.fromEntries(Object.entries(values).map(([key, value]) => [key, typeof value === 'string' ? formatDate(value) : value]));
}
