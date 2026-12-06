// navFor: из реестра, вида пространства и набора разрешённых пунктов строит всё меню (U.3.4). Чистая функция,
// без React и базы: ей пользуются панель, нижнее меню, «Разделы», плитки, заголовок, «?» и экскурсия.
import type { WorkspaceKind } from '@/domain/identity/types';
import type { CexKind } from '@/domain/platform/types';
import type { IconName } from '@/ui/kit/Icon';
import { type ActionRowDef, NAV_BY_ID, type NavRecord, type NavTab, WORKSPACE_LAYOUT } from './registry';

export const TASKS_HREF = '/tasks';
export const SECTIONS_HREF = '/sections';
export const PROFILE_HREF = '/profile';

export type NavLink = {
  id: string;
  href: string;
  labelKey: string;
  hintKey: string;
  icon: IconName;
  /** Якорь экскурсии. */
  tourId: string;
  tabs: readonly NavTab[];
  taskSource?: string;
};

export type NavGroup = { titleKey?: string; items: readonly NavLink[] };
export type BottomLink = { id: 'home' | 'tasks' | 'history' | 'sections' | 'profile'; href: string; labelKey: string; icon: IconName };

/** Экраны операций точки не пункты меню, но у них свои объяснения: `help.<id>.what` и `help.<id>.btn.*`. */
export const OPERATION_HELP: readonly (readonly [string, string])[] = [
  ['/l/receive', 'op_receive'], ['/l/ship', 'op_ship'], ['/l/issue', 'op_issue'], ['/l/output', 'op_output'], ['/l/write-off', 'op_write_off'],
  ['/l/supplier-return', 'op_supplier_return'], ['/l/inventory', 'op_inventory'], ['/l/requests/new', 'op_request'], ['/l/cutting', 'op_cutting'], ['/l/sale', 'op_sale'], ['/l/production', 'op_production'],
];
const operationHelpId = (pathname: string): string | null =>
  OPERATION_HELP.find(([prefix]) => pathname === prefix || pathname.startsWith(`${prefix}/`))?.[1] ?? null;

export type NavView = {
  kind: WorkspaceKind;
  switcherKey: string;
  groups: readonly NavGroup[];
  /** Все видимые пункты по порядку групп. */
  items: readonly NavLink[];
  home: NavLink | null;
  tiles: readonly NavLink[];
  actionRow: ActionRowDef | null;
  /** Ровно четыре пункта: Главная · Задачи · История или Разделы · Профиль. */
  bottom: readonly BottomLink[];
  historyHref: string | null;
  /** Пункт, подсвеченный на адресе; null — адрес вне меню (Профиль, «Задачи»). */
  activeId: (pathname: string, query?: URLSearchParams) => string | null;
  titleFor: (pathname: string, query?: URLSearchParams) => string | null;
  helpFor: (pathname: string, query?: URLSearchParams) => string | null;
};

type Options = {
  /** Показать и неготовые пункты: для проверки состава по картинкам клиента. */
  includeNotReady?: boolean;
  /** Вид цеха места: строка действия берётся из `actionByCexKind`, если её пункт виден. */
  cexKind?: CexKind | null;
};

const toLink = (record: NavRecord, labelKey: string): NavLink => ({
  id: record.id, href: record.href, labelKey, hintKey: `help.${record.id}.hint`, icon: record.icon,
  tourId: record.id, tabs: (record.tabs ?? []).filter((t) => t.ready !== false), ...(record.taskSource ? { taskSource: record.taskSource } : {}),
});

/** Оценка совпадения адреса с записью `match`: 0 — нет, больше — точнее. «/a?» — только сам адрес, «/x?p=v» — адрес и параметр. */
function matchScore(pathname: string, query: URLSearchParams, pattern: string): number {
  const [path = '', param] = pattern.split('?');
  if (param === '') return pathname === path ? path.length + 1 : 0;
  if (param !== undefined) {
    const [name = '', value = ''] = param.split('=');
    return (pathname === path || pathname.startsWith(`${path}/`)) && query.get(name) === value ? path.length + param.length + 2 : 0;
  }
  return pathname === path || pathname.startsWith(`${path}/`) ? path.length : 0;
}

export function navFor(kind: WorkspaceKind, allowed: ReadonlySet<string>, options: Options = {}): NavView {
  const layout = WORKSPACE_LAYOUT[kind];
  const visible = (id: string): NavRecord | null => {
    const record = NAV_BY_ID.get(id);
    return record && allowed.has(id) && (record.ready || options.includeNotReady) ? record : null;
  };
  const linkOf = (id: string): NavLink | null => {
    const record = visible(id);
    return record ? toLink(record, layout.labels?.[id] ?? record.labelKey) : null;
  };
  const groups = layout.groups
    .map((g): NavGroup => ({ ...(g.titleKey ? { titleKey: g.titleKey } : {}), items: g.ids.map(linkOf).filter((l): l is NavLink => l !== null) }))
    .filter((g) => g.items.length > 0);
  const items = groups.flatMap((g) => g.items);
  const home = linkOf(layout.home);
  const tiles = layout.tiles.map(linkOf).filter((l): l is NavLink => l !== null);

  const byKind = options.cexKind ? layout.actionByCexKind?.[options.cexKind] : undefined;
  const actionRow = byKind && visible(byKind.navId) ? { labelKey: byKind.labelKey, href: byKind.href, icon: byKind.icon } : layout.action;

  const tileIds = new Set(tiles.map((t) => t.id));
  const othersAreTiles = items.every((i) => i.id === layout.home || tileIds.has(i.id));
  const third: BottomLink = layout.historyHref && othersAreTiles
    ? { id: 'history', href: layout.historyHref, labelKey: 'common.nav.history', icon: 'history' }
    : { id: 'sections', href: SECTIONS_HREF, labelKey: 'nav.sections', icon: 'menu' };
  const bottom: BottomLink[] = [
    { id: 'home', href: home?.href ?? '/', labelKey: 'common.nav.home', icon: 'home' },
    { id: 'tasks', href: TASKS_HREF, labelKey: 'nav.tasks', icon: 'list-checks' },
    third,
    { id: 'profile', href: PROFILE_HREF, labelKey: 'common.nav.profile', icon: 'user' },
  ];

  const activeId = (pathname: string, query: URLSearchParams = new URLSearchParams()): string | null => {
    let best: { id: string; score: number } | null = null;
    for (const item of items) {
      const record = NAV_BY_ID.get(item.id);
      const score = Math.max(0, ...(record?.match ?? []).map((m) => matchScore(pathname, query, m)));
      if (score > 0 && (!best || score > best.score)) best = { id: item.id, score };
    }
    return best?.id ?? null;
  };
  const titleFor = (pathname: string, query?: URLSearchParams) => items.find((i) => i.id === activeId(pathname, query))?.labelKey ?? null;
  const helpFor = (pathname: string, query?: URLSearchParams) => activeId(pathname, query) ?? operationHelpId(pathname);

  return { kind, switcherKey: layout.switcherKey, groups, items, home, tiles, actionRow, bottom, historyHref: layout.historyHref ?? null,
    activeId, titleFor, helpFor };
}
