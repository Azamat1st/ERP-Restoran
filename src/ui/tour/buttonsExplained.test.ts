// U-47 «каждая кнопка объяснена»: подпись любой кнопки экрана (по коду, на ru и uz) записана в `help.<раздел|common>.label.<цель>`,
// а у цели есть текст `btn` (раздела или общий). Новая кнопка без объяснения валит тест.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { normalizeCaption } from './autoAnchors';
import { collectButtonCaptions, messageAt } from './buttonCaptions';

type Tree = Record<string, unknown>;
const LOCALES = ['ru', 'uz'] as const;

/** Исключения: подписи, которые не кнопки действий. Каждая — с причиной; список короткий. */
const EXCEPTIONS: Record<string, string> = {
  'purchasing.ui.share.copied': 'не кнопка, а состояние после «Скопировать текст»',
};

const asTree = (v: unknown): Tree => (v && typeof v === 'object' ? (v as Tree) : {});
const help = (locale: string): Tree => asTree(JSON.parse(readFileSync(`messages/${locale}/help.json`, 'utf8')));

/** Подпись → [раздел, цель] по всем разделам и common. */
function labelIndex(locale: string): Map<string, Array<{ section: string; target: string }>> {
  const index = new Map<string, Array<{ section: string; target: string }>>();
  for (const [section, node] of Object.entries(help(locale))) {
    for (const [target, value] of Object.entries(asTree(asTree(node).label))) {
      if (typeof value !== 'string') continue;
      for (const caption of value.split('|')) {
        const key = normalizeCaption(caption);
        index.set(key, [...(index.get(key) ?? []), { section, target }]);
      }
    }
  }
  return index;
}

const hasBtn = (locale: string, section: string, target: string): boolean => {
  const tree = help(locale);
  const own = asTree(asTree(tree[section]).btn)[target];
  const common = asTree(asTree(tree.common).btn)[target];
  return (typeof own === 'string' && own !== '') || (typeof common === 'string' && common !== '');
};

const captions = collectButtonCaptions(['src/app', 'src/ui'], ['src/ui/tour']).filter((c) => !EXCEPTIONS[c.fullKey]);
/** Один ключ может разрешиться в нескольких пространствах (`t` разных функций файла): берём те, где текст есть. */
const resolvable = captions.filter((c) => messageAt('ru', c.fullKey) !== undefined);

describe('каждая кнопка экрана объяснена (U-47)', () => {
  it('сканер находит кнопки', () => {
    expect(resolvable.length).toBeGreaterThan(100);
  });

  it.each(LOCALES)('подписи кнопок (%s): есть в label и у цели есть btn', (locale) => {
    const index = labelIndex(locale);
    const missing = new Set<string>();
    for (const c of resolvable) {
      const text = messageAt(locale, c.fullKey);
      if (!text) { missing.add(`${c.fullKey} — нет перевода`); continue; }
      // Подпись с числом или названием в тексте («Показать {count}») записана со звёздочкой на его месте.
      const key = normalizeCaption(text.replace(/\{[^}]*\}/g, '*'));
      const hits = index.get(key) ?? index.get(key.split(':')[0].trim()) ?? [];
      if (!hits.some((h) => hasBtn(locale, h.section, h.target))) missing.add(`${c.fullKey} = «${text}»`);
    }
    expect([...missing].sort()).toEqual([]);
  });

  it('список исключений короткий', () => {
    expect(Object.keys(EXCEPTIONS).length).toBeLessThanOrEqual(5);
  });
});
