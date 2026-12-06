// Реестр «Задач» (U.3.4, С6): одна выдача «ждёт меня» для страницы /tasks, строки «Сегодня» и значка.
// Источник регистрирует владелец дела в своём register.ts; правило одно: `count` = длине `list` (тест на всех ролях мира).
import { ok } from '@/domain/platform';
import type { Ctx, Result } from '@/domain/platform/types';
import type { Workspace } from '@/domain/identity/types';

/** `decide` — решить или проверить, `do` — сделать, `info` — узнать. */
export const TASK_GROUPS = ['decide', 'do', 'info'] as const;
export type TaskGroup = (typeof TASK_GROUPS)[number];

/** Одна строка «Задач». `titleKey` — ключ словаря (`nav.task.*` или свой namespace владельца), `href` — куда ведёт нажатие. */
export type TaskRow = {
  id: string;
  titleKey: string;
  titleValues?: Record<string, string | number>;
  href: string;
  /** ISO-время создания: свежие выше; null — без времени. */
  at: string | null;
  /** Срок дела (ISO): экран рисует таймер «осталось / просрочено на». */
  dueAt?: string;
  /** Срок вышел: строка идёт выше остальных и красная. */
  overdue?: boolean;
  /** Тревога, которую можно решить прямо в строке (карточка рисуется на /tasks). */
  alertId?: string;
  /** Вторая строка карточки: «Рост цены · Почему дороже?» — ключ вида тревоги и текст вопроса. */
  detail?: { typeKey?: string; text?: string };
  /** Группа этой строки вместо группы источника — у источника с `perRowGroup` (тревоги: решает или только знает). */
  group?: TaskGroup;
};

export type TaskItem = TaskRow & { sourceId: string; group: TaskGroup };

export type TaskSource = {
  id: string;
  /** Виды пространств, где источник работает (`Workspace['kind']`). */
  workspaces: readonly Workspace['kind'][];
  group: TaskGroup;
  /** Строки сами называют группу (`TaskRow.group`), `group` источника — запасная. Счёт по группе берётся из строк. */
  perRowGroup?: boolean;
  list: (ctx: Ctx) => Promise<TaskRow[]>;
  count: (ctx: Ctx) => Promise<number>;
};

export type TaskFilter = { source?: string; group?: TaskGroup };

// Реестр на globalThis: Next даёт instrumentation и обработчикам запросов разные копии модуля.
const KEY = Symbol.for('erp.taskSources');
const store = globalThis as unknown as Record<symbol, Map<string, TaskSource> | undefined>;
const sources = (): Map<string, TaskSource> => (store[KEY] ??= new Map());

/** Повторная регистрация того же `id` заменяет источник (горячая перезагрузка, повторный `initDomain` в тестах). */
export function registerTaskSource(source: TaskSource): void {
  sources().set(source.id, source);
}

export function listTaskSources(): TaskSource[] {
  return [...sources().values()];
}

function activeSources(ctx: Ctx, filter: TaskFilter): TaskSource[] {
  const kind = (ctx.workspace ?? { kind: 'network' }).kind;
  return listTaskSources().filter(
    (s) => s.workspaces.includes(kind) && (!filter.source || s.id === filter.source) && (!filter.group || s.perRowGroup || s.group === filter.group),
  );
}

const byUrgency = (a: TaskItem, b: TaskItem) =>
  Number(b.overdue ?? false) - Number(a.overdue ?? false) || (b.at ?? '').localeCompare(a.at ?? '') || a.id.localeCompare(b.id);

/** Строки «ждёт меня» в пространстве ctx: просроченные сверху, дальше свежие. */
export async function listMyTasks(ctx: Ctx, opts: TaskFilter & { limit?: number } = {}): Promise<Result<{ items: TaskItem[]; total: number }>> {
  const lists = await Promise.all(activeSources(ctx, opts).map(async (s) =>
    (await s.list(ctx)).map((row): TaskItem => ({ ...row, sourceId: s.id, group: row.group ?? s.group }))));
  const items = lists.flat().filter((row) => !opts.group || row.group === opts.group).sort(byUrgency);
  return ok({ items: opts.limit ? items.slice(0, opts.limit) : items, total: items.length });
}

/** Число на значке «Задачи»: Σ `count` источников пространства. */
export async function countMyTasks(ctx: Ctx, filter: TaskFilter = {}): Promise<number> {
  const counts = await Promise.all(activeSources(ctx, filter).map(async (s) =>
    filter.group && s.perRowGroup ? (await s.list(ctx)).filter((row) => (row.group ?? s.group) === filter.group).length : s.count(ctx)));
  return counts.reduce((sum, n) => sum + n, 0);
}

/** Источники, у которых в пространстве ctx есть строки: для чипов фильтра на /tasks. */
export async function sourcesWithTasks(ctx: Ctx): Promise<{ id: string; group: TaskGroup; count: number }[]> {
  const rows = await Promise.all(activeSources(ctx, {}).map(async (s) => ({ id: s.id, group: s.group, count: await s.count(ctx) })));
  return rows.filter((r) => r.count > 0);
}

/** Время строки в ISO независимо от того, отдал драйвер Date или строку. */
export const isoAt = (value: Date | string): string => new Date(value).toISOString();
