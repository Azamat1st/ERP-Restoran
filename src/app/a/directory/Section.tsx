import type { ReactNode } from 'react';
import { queryToFilters } from '@/ui/table/query';

/** Свёрнутая форма или карточка справочника — без своего состояния. */
export function Fold({ summary, children, id, open }: { summary: string; children: ReactNode; id?: string; open?: boolean }) {
  return (
    <details id={id} open={open} className="rounded-card bg-white p-4 text-ink">
      <summary className="flex min-h-row cursor-pointer items-center text-body font-semibold">{summary}</summary>
      <div className="pt-3">{children}</div>
    </details>
  );
}

/** Адрес страницы справочника: DataTable добавит к нему применённые фильтры и ?edit=<id> строки. */
export const editHref = (slug: string) => `/a/directory/${slug}`;

export type SearchParams = Record<string, string | string[] | undefined>;

/** Фильтры таблицы из адреса (их туда пишет DataTable), без служебного edit. */
export function filtersFrom(sp: SearchParams): Record<string, unknown> {
  const params = new URLSearchParams(Object.entries(sp).flatMap(([k, v]) => (typeof v === 'string' && k !== 'edit' ? [[k, v]] : [])));
  return queryToFilters(params);
}

/** Панель правки записи, выбранной в строке таблицы: те же формы таска 02. */
export function EditPanel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section id="edit" aria-label={title} className="space-y-3 rounded-card border-2 border-black bg-white p-4 text-ink">
      <h2 className="text-h2 font-semibold">{title}</h2>
      {children}
    </section>
  );
}
