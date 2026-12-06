import { describe, expect, it } from 'vitest';
import { captionIndex, normalizeCaption, targetByCaption } from './autoAnchors';

const ru = { help: { common: { label: { save: 'Сохранить', add: 'Добавить|Создать', reset: 'Убрать фильтр', show: 'Показать *' } }, net_accounts: { label: { save: 'Записать пересчёт' } } } };
const uz = { help: { common: { label: { add: "Qo'shish|Qoʻshish", save: 'Saqlash' } } } };

describe('якоря кнопок по подписи', () => {
  it('находит цель по подписи, варианту и подписи с хвостом после двоеточия', () => {
    const index = captionIndex(ru, null);
    expect(targetByCaption(index, ' Сохранить ')).toBe('save');
    expect(targetByCaption(index, 'создать')).toBe('add');
    expect(targetByCaption(index, 'Убрать фильтр: Период: 2026-12-05')).toBe('reset');
    expect(targetByCaption(index, 'Что-то своё')).toBeUndefined();
    expect(targetByCaption(index, 'Показать 5')).toBe('show');
  });
  it('своя подпись раздела сильнее общей', () => {
    expect(targetByCaption(captionIndex(ru, 'net_accounts'), 'Записать пересчёт')).toBe('save');
    expect(targetByCaption(captionIndex(ru, null), 'Записать пересчёт')).toBeUndefined();
  });
  it('в узбекском апострофы разных видов равны', () => {
    const index = captionIndex(uz, null);
    expect(normalizeCaption('Qoʻshish')).toBe(normalizeCaption("Qo'shish"));
    expect(targetByCaption(index, 'Qo‘shish')).toBe('add');
  });
});
