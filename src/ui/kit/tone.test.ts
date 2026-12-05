import { describe, expect, it } from 'vitest';
import { DELTA_TEXT_CLASSES, DELTA_TEXT_CLASSES_ON_DARK, deltaTone, TONE_CLASSES } from './tone';

describe('tone: рост, падение и красный цвет', () => {
  it('рост — зелёный, падение — красный, ноль и не число — без изменений', () => {
    expect(deltaTone(12)).toBe('up');
    expect(deltaTone(-3)).toBe('down');
    expect(deltaTone(0)).toBe('flat');
    expect(deltaTone(Number.NaN)).toBe('flat');
  });

  it('там, где меньше — лучше (долг, брак), рост красный, а падение зелёное', () => {
    expect(deltaTone(5, { lowerIsBetter: true })).toBe('down');
    expect(deltaTone(-5, { lowerIsBetter: true })).toBe('up');
  });

  it('красный текст только у падения и отказа', () => {
    const redTones = Object.entries(TONE_CLASSES).filter(([, cls]) => cls.includes('red'));
    expect(redTones.map(([tone]) => tone)).toEqual(['bad']);
    const redDeltas = Object.entries(DELTA_TEXT_CLASSES).filter(([, cls]) => cls.includes('red'));
    expect(redDeltas.map(([delta]) => delta)).toEqual(['down']);
    // На тёмной карточке красный тоже только у падения: токен `red`, у «растёт» и «без изменений» его нет.
    const redOnDark = Object.entries(DELTA_TEXT_CLASSES_ON_DARK).filter(([, cls]) => /\bred\b/.test(cls));
    expect(redOnDark.map(([delta]) => delta)).toEqual(['down']);
  });
});
