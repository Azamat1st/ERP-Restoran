// Сверка пунктов реестра с help.json (U-40, U-47): у каждого раздела есть «Что здесь», объяснение вкладок и общих кнопок,
// у ru и uz одни и те же ключи. Список исключений пуст.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { NAV_ITEMS } from '@/ui/nav/registry';
import { hasSectionTexts } from './steps';

type Tree = Record<string, unknown>;
const load = (locale: 'ru' | 'uz') => JSON.parse(readFileSync(`messages/${locale}/help.json`, 'utf8')) as Tree;
const flat = (node: unknown, prefix = ''): string[] =>
  node && typeof node === 'object' ? Object.entries(node as Tree).flatMap(([k, v]) => flat(v, prefix ? `${prefix}.${k}` : k)) : [prefix];
const text = (tree: Tree, path: string): unknown => path.split('.').reduce<unknown>((n, p) => (n && typeof n === 'object' ? (n as Tree)[p] : undefined), tree);

/** Общие кнопки кита: ставят `data-tour` сами (Screen, FilterSheet, DataTable, OverflowMenu, Tabs, HelpButton). */
const COMMON_BUTTONS = ['primary', 'filters', 'search', 'overflow', 'first-row', 'help', 'tabs-more'];
const READY = NAV_ITEMS.filter((i) => i.ready);

describe.each(['ru', 'uz'] as const)('help.json (%s)', (locale) => {
  const help = load(locale);

  it('общие кнопки кита объяснены', () => {
    for (const id of COMMON_BUTTONS) expect(text(help, `common.btn.${id}`), `common.btn.${id}`).toBeTruthy();
  });

  it.each(READY.map((i) => i.id))('раздел %s: «Что здесь» и подсказка пункта меню', (id) => {
    expect(text(help, `${id}.what`), `${id}.what`).toBeTruthy();
    expect(text(help, `${id}.hint`), `${id}.hint`).toBeTruthy();
  });

  it.each(READY.filter((i) => i.tabs?.length).map((i) => i.id))('раздел %s: каждая вкладка объяснена', (id) => {
    const item = READY.find((i) => i.id === id);
    for (const tab of item?.tabs ?? []) expect(text(help, `${id}.btn.${tab.id}`) ?? text(help, `common.btn.${tab.id}`), `${id}.btn.${tab.id}`).toBeTruthy();
  });

  it.each(READY.map((i) => i.id))('раздел %s: экскурсия раздела запускается', (id) => {
    expect(hasSectionTexts({ help }, id), id).toBe(true);
  });
});

describe('реестр', () => {
  it('вкладки каждого раздела имеют разные id (id вкладки — цель объяснения)', () => {
    for (const item of NAV_ITEMS) {
      const ids = (item.tabs ?? []).map((t) => t.id);
      expect(ids, item.id).toEqual([...new Set(ids)]);
    }
  });
});

describe('help.json: ru и uz', () => {
  it('одни и те же ключи', () => {
    const ru = new Set(flat(load('ru')));
    const uz = new Set(flat(load('uz')));
    expect([...ru].filter((k) => !uz.has(k))).toEqual([]);
    expect([...uz].filter((k) => !ru.has(k))).toEqual([]);
  });
});
