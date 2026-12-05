import { describe, expect, it } from 'vitest';
import { backTargetFrom } from './backTarget';

const FALLBACK = '/tasks';
const back = (referer: string | null, host: string | null = 'erp.test') => backTargetFrom(referer, host, 'doc-1', FALLBACK);

describe('адрес «←» на карточке документа', () => {
  it('путь и запрос того же сайта сохраняются', () => {
    expect(back('https://erp.test/tasks?source=receiving.await')).toBe('/tasks?source=receiving.await');
  });

  it('путь с «//» в начале не превращается в адрес другого сайта', () => {
    const target = back('https://erp.test//evil.com/x');
    expect(target.startsWith('//')).toBe(false);
    expect(target).toBe('/evil.com/x');
  });

  it('чужой сайт, сам документ, пустой и битый Referer — запасной адрес', () => {
    expect([back('https://evil.com/tasks'), back('https://erp.test/doc/doc-1?tab=history'), back(null), back('не адрес')]).toEqual([FALLBACK, FALLBACK, FALLBACK, FALLBACK]);
  });
});
