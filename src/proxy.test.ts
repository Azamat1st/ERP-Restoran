import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { isPrefetchRequest, proxy } from './proxy';

const get = (path: string, headers: Record<string, string> = {}, cookie = 'did=d; act_as=purchaser') =>
  proxy(new NextRequest(`http://localhost:3000${path}`, { headers: { cookie, ...headers } }));
const dropsActAs = (res: Response) => (res.headers.get('set-cookie') ?? '').includes('act_as=;');

describe('proxy: act_as на адресах сети', () => {
  it('переход на /a/* снимает act_as', () => {
    expect(dropsActAs(get('/a/alerts'))).toBe(true);
  });

  it.each([
    ['next-router-prefetch', { 'next-router-prefetch': '1' }],
    ['purpose', { purpose: 'prefetch' }],
    ['sec-purpose', { 'sec-purpose': 'prefetch;prerender' }],
    ['next-router-segment-prefetch', { 'next-router-segment-prefetch': '/_tree' }],
    ['нет sec-fetch-dest (старый Safari) и Accept без text/html', { accept: '*/*' }],
    ['sec-fetch-dest (RSC-запрос без заголовков Next: их вырезает сам Next)', { 'sec-fetch-dest': 'empty' }],
  ])('предзагрузка (%s) cookie не трогает', (_name, headers) => {
    expect(isPrefetchRequest(new NextRequest('http://localhost:3000/a/alerts', { headers }))).toBe(true);
    expect(dropsActAs(get('/a/alerts', headers))).toBe(false);
  });

  it('обычный переход не считается предзагрузкой', () => {
    expect(isPrefetchRequest(new NextRequest('http://localhost:3000/a', { headers: { 'x-nextjs-data': '1' } }))).toBe(false);
  });

  it('загрузка страницы (sec-fetch-dest: document) снимает act_as', () => {
    expect(dropsActAs(get('/a/journal', { 'sec-fetch-dest': 'document' }))).toBe(true);
  });

  it('старый Safari: загрузка страницы (Accept с text/html, без sec-fetch-dest) снимает act_as', () => {
    expect(dropsActAs(get('/a/journal', { accept: 'text/html,application/xhtml+xml' }))).toBe(true);
  });

  it('вне сети act_as остаётся', () => {
    expect(dropsActAs(get('/tasks'))).toBe(false);
  });
});
