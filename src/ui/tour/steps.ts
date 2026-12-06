// Шаги экскурсии (U.3.6): чистые функции без React. Главная строится из `navFor` — новая плитка или пункт меню попадает
// в экскурсию сама; шаги раздела — из кнопок экрана с `data-tour`, у которых есть тексты.
import type { NavView } from '@/ui/nav/navFor';

/** Подъём версии показывает экскурсию заново после заметной переделки. */
export const TOUR_VERSION = 1;
/** Ключ отметки «Не показывать в других разделах». */
export const SECTION_AUTO_KEY = 'sec:auto';
export const wsTourKey = (kind: string) => `ws:${kind}`;
export const secTourKey = (sectionId: string) => `sec:${sectionId}`;

export type TourStep = {
  /** Значение `data-tour` у цели; для пунктов нижнего меню — `bottom-<id>`. */
  id: string;
  selector: string;
  /** `main` — цель в основной части экрана (плитка), `nav` — вне неё (боковая панель), `any` — где найдётся. */
  scope: 'main' | 'nav' | 'any';
  /** Ключи текста объяснения по порядку: первый найденный. */
  textKeys: readonly string[];
  /** Название как на кнопке: ключ подписи пункта меню. */
  labelKey?: string;
  /** Название элемента без своей подписи (карточка, переключатель). */
  titleKey?: string;
  /** Цели нижнего меню — объяснение сверху, чтобы не закрывать цель. */
  placement: 'auto' | 'top';
};

export type TourMode = 'bottom' | 'sidebar';
export type TourOptions = { founder?: boolean };

/** Четыре плитки «Обзора сети» под чёрными карточками. */
const NETWORK_TILES = ['tile-fot', 'tile-cash', 'tile-accounts', 'tile-debts'] as const;

const byAnchor = (id: string) => `[data-tour="${id}"]`;

/** Элемент главной без пункта меню: переключатель, главная карточка, строка действия, «Сегодня». */
function elementStep(kind: string, id: string, selector: string, textKeys?: readonly string[]): TourStep {
  return { id, selector, scope: 'any', textKeys: textKeys ?? [`tour.${kind}.${id}`, `tour.common.${id}`], titleKey: `tour.title.${id}`, placement: 'auto' };
}

const linkStep = (id: string, labelKey: string, scope: 'main' | 'nav'): TourStep => ({
  id, selector: byAnchor(id), scope, textKeys: [`help.${id}.what`, `help.${id}.hint`, `tour.items.${id}`], labelKey, placement: 'auto',
});

/**
 * Шаги главной: переключатель, чёрная карточка, строка действия, «Сегодня», все плитки по порядку, затем все пункты
 * нижнего меню (телефон) или все пункты боковой панели, «Задачи» и «Профиль» (компьютер). Пункт панели, уже объяснённый
 * плиткой, второй раз не объясняется. Шаг без цели на экране слой экскурсии пропускает сам.
 */
export function tourStepsFor(nav: NavView, mode: TourMode, options: TourOptions = {}): TourStep[] {
  const steps: TourStep[] = [
    elementStep(nav.kind, 'switcher', byAnchor('switcher'), options.founder ? ['tour.common.switcherFounder'] : ['tour.common.switcher']),
    elementStep(nav.kind, 'kpi', '[data-kpi="dark"]'),
    elementStep(nav.kind, 'action', byAnchor('action-row')),
    elementStep(nav.kind, 'today', byAnchor('today')),
    ...nav.tiles.map((t) => linkStep(t.id, t.labelKey, 'main')),
  ];
  // Светлые карточки главной — по шагу на каждую: у них своё число и своя ссылка, главная карточка их не объясняет.
  if (nav.kind === 'network') {
    for (const id of NETWORK_TILES) steps.push(elementStep(nav.kind, id, byAnchor(id)));
    steps.push(elementStep(nav.kind, 'indicators', byAnchor('indicators')));
  }
  if (nav.kind === 'cash') steps.push(elementStep(nav.kind, 'in-transit', byAnchor('in-transit')));
  const bottomStep = (id: string, labelKey: string, textId: string): TourStep => ({
    id: `bottom-${id}`, selector: byAnchor(`bottom-${id}`), scope: 'any', textKeys: [`tour.common.${textId}`], labelKey, placement: 'top',
  });
  if (mode === 'bottom') {
    steps.push(...nav.bottom.map((b) => bottomStep(b.id, b.labelKey, b.id)));
  } else {
    const tileIds = new Set(nav.tiles.map((t) => t.id));
    steps.push(...nav.items.filter((i) => !tileIds.has(i.id)).map((i) => linkStep(i.id, i.labelKey, 'nav')));
    const bottom = (id: string) => nav.bottom.find((b) => b.id === id);
    for (const id of ['tasks', 'profile'] as const) {
      const b = bottom(id);
      if (b) steps.push({ ...bottomStep(id, b.labelKey, id), placement: 'auto' });
    }
  }
  return steps;
}

type Messages = Record<string, unknown>;

const walk = (messages: Messages, key: string): unknown => key.split('.').reduce<unknown>((node, part) => (node && typeof node === 'object' ? (node as Messages)[part] : undefined), messages);

/** Первый найденный текст по списку ключей; нет ни одного — undefined. */
export function resolveText(messages: Messages, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = walk(messages, key);
    if (typeof value === 'string' && value !== '') return value;
  }
  return undefined;
}

/** Экскурсия раздела запускается, если у него есть «Что здесь» или свои тексты кнопок; общие кнопки кита объясняет `help.common.btn.*`. */
export function hasSectionTexts(messages: Messages, sectionId: string): boolean {
  if (typeof walk(messages, `help.${sectionId}.what`) === 'string' && walk(messages, `help.${sectionId}.what`) !== '') return true;
  const btn = walk(messages, `help.${sectionId}.btn`);
  return !!btn && typeof btn === 'object' && Object.values(btn).some((v) => typeof v === 'string' && v !== '');
}

/** Шаги раздела: кнопки экрана в порядке документа; текст — свой `help.<id>.btn.<цель>`, иначе общий `help.common.btn.<цель>`; без текста шаг выпадает. */
export function sectionStepsFor(messages: Messages, sectionId: string, targets: readonly string[]): TourStep[] {
  return targets
    .map((target): TourStep => ({
      id: target, selector: byAnchor(target), scope: 'any', placement: 'auto', titleKey: `tour.title.${target}`,
      textKeys: [`help.${sectionId}.btn.${target}`, `help.common.btn.${target}`],
    }))
    .filter((s) => resolveText(messages, s.textKeys) !== undefined);
}
