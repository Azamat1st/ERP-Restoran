import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { WORKSPACE_KINDS } from '@/domain/identity/types';
import { navFor } from '@/ui/nav/navFor';
import { NAV_ITEMS } from '@/ui/nav/registry';
import { buttonHelpFor } from './sectionHelp';
import { hasSectionTexts, resolveText, sectionStepsFor, tourStepsFor } from './steps';

const ALL = new Set(NAV_ITEMS.map((i) => i.id));
const load = (locale: 'ru' | 'uz') => ({
  help: JSON.parse(readFileSync(`messages/${locale}/help.json`, 'utf8')),
  tour: JSON.parse(readFileSync(`messages/${locale}/tour.json`, 'utf8')),
}) as Record<string, unknown>;

describe('tourStepsFor: шаги главной строятся из navFor', () => {
  it.each(WORKSPACE_KINDS)('%s, телефон: все плитки и все четыре пункта нижнего меню', (kind) => {
    const nav = navFor(kind, ALL);
    const ids = tourStepsFor(nav, 'bottom').map((s) => s.id);
    for (const tile of nav.tiles) expect(ids).toContain(tile.id);
    for (const b of nav.bottom) expect(ids).toContain(`bottom-${b.id}`);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it.each(WORKSPACE_KINDS)('%s, компьютер: все плитки и все пункты боковой панели, «Задачи» и «Профиль»', (kind) => {
    const nav = navFor(kind, ALL);
    const ids = tourStepsFor(nav, 'sidebar').map((s) => s.id);
    for (const item of nav.items) expect(ids).toContain(item.id);
    expect(ids).toContain('bottom-tasks');
    expect(ids).toContain('bottom-profile');
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('пункт панели, уже объяснённый плиткой, второй раз не объясняется', () => {
    const nav = navFor('restaurant', ALL);
    const steps = tourStepsFor(nav, 'sidebar');
    for (const tile of nav.tiles) expect(steps.filter((s) => s.id === tile.id)).toHaveLength(1);
    expect(steps.find((s) => s.id === nav.tiles[0]?.id)?.scope).toBe('main');
  });

  it('порядок: переключатель, главная карточка, строка действия, «Сегодня», затем плитки', () => {
    const ids = tourStepsFor(navFor('warehouse', ALL), 'bottom').map((s) => s.id);
    expect(ids.slice(0, 4)).toEqual(['switcher', 'kpi', 'action', 'today']);
  });

  it.each(['ru', 'uz'] as const)('%s: у каждого шага главной есть текст объяснения и название', (locale) => {
    const messages = load(locale);
    for (const kind of WORKSPACE_KINDS) {
      const nav = navFor(kind, ALL);
      for (const mode of ['bottom', 'sidebar'] as const) {
        for (const step of tourStepsFor(nav, mode)) {
          expect(resolveText(messages, step.textKeys), `${locale} ${kind} ${step.id}`).toBeTruthy();
          if (!step.labelKey) expect(resolveText(messages, [step.titleKey as string]), `${locale} title ${step.id}`).toBeTruthy();
        }
      }
    }
  });
});

describe('экскурсия раздела', () => {
  it('раздел без текстов help.<id>.btn.* её не запускает', () => {
    expect(hasSectionTexts({ help: { net_map: { hint: 'x' } } }, 'net_map')).toBe(false);
    expect(hasSectionTexts({ help: { net_map: { btn: {} } } }, 'net_map')).toBe(false);
    expect(hasSectionTexts({ help: {} }, 'net_map')).toBe(false);
    expect(hasSectionTexts({ help: { net_map: { btn: { primary: 'Нажмите' } } } }, 'net_map')).toBe(true);
  });

  it('шаги раздела — только кнопки с текстом: свой, затем общий; без текста шаг пропускается', () => {
    const messages = { help: { net_map: { btn: { primary: 'Своя' } }, common: { btn: { help: 'Общая' } } } };
    const steps = sectionStepsFor(messages, 'net_map', ['primary', 'filters', 'help']);
    expect(steps.map((s) => s.id)).toEqual(['primary', 'help']);
    expect(steps.map((s) => resolveText(messages, s.textKeys))).toEqual(['Своя', 'Общая']);
  });
});

describe('лист «?»: те же объяснения, что в экскурсии раздела (U-39)', () => {
  const messages = { help: { net_map: { btn: { primary: 'Своя', tabs: 'Вкладка' } }, common: { btn: { help: 'Общая', filters: 'Фильтр' } } } };

  it('ключи и порядок совпадают с шагами экскурсии для тех же целей', () => {
    const targets = ['tabs', 'filters', 'primary', 'help', 'unknown'];
    const tour = sectionStepsFor(messages, 'net_map', targets).map((s) => [s.id, resolveText(messages, s.textKeys)]);
    const sheet = buttonHelpFor(messages, 'net_map', targets).map((b) => [b.id, b.text]);
    expect(sheet).toEqual(tour);
    expect(sheet.map(([id]) => id)).toEqual(['tabs', 'filters', 'primary', 'help']);
  });

  it('подпись кнопки — своё название, иначе с экрана', () => {
    const list = buttonHelpFor({ ...messages, tour: { title: { primary: 'Главная кнопка' } } }, 'net_map', ['primary', 'tabs'], (id) => `подпись ${id}`);
    expect(list.map((b) => b.title)).toEqual(['Главная кнопка', 'подпись tabs']);
  });
});
