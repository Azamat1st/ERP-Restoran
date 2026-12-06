import { describe, expect, it } from 'vitest';
import { screenTitle } from './screenTitle';

describe('название экрана в предложении (U.3.7, строка 36)', () => {
  it('отдаёт только заголовок, без адреса', () => {
    expect(screenTitle('/l/stock — Остатки точки')).toBe('Остатки точки');
  });
  it('нет заголовка — ничего: сырой адрес админу не показывают', () => {
    expect(screenTitle('/profile')).toBe('');
  });
});
