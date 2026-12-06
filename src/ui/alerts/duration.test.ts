import { describe, expect, it } from 'vitest';
import { durationText } from './duration';

// Подписи в тесте — сами ключи с числами, чтобы видеть, какая форма выбрана и с какими числами.
const t = (key: string, v: { days?: number; hours?: number; minutes?: number }) => `${key.split('.').pop()}:${v.days ?? ''}/${v.hours ?? ''}/${v.minutes ?? ''}`;

describe('durationText — сколько тревога открыта', () => {
  it('меньше часа — минуты', () => expect(durationText(45, t)).toBe('durationMinutes://45'));
  it('от часа до суток — часы и минуты', () => expect(durationText(200, t)).toBe('durationHours:/3/20'));
  it('3152 минуты — 2 дня 4 часа, а не «3152 мин»', () => expect(durationText(3152, t)).toBe('durationDays:2/4/'));
  it('отрицательное и дробное не ломают подпись', () => {
    expect(durationText(-5, t)).toBe('durationMinutes://0');
    expect(durationText(59.6, t)).toBe('durationHours:/1/0');
  });
});
