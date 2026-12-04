import { describe, expect, it } from 'vitest';
import { login } from '@/domain/identity';
import { clock } from '@/domain/platform';
import { makeWorld, resetDb, WORLD_PASSWORD } from '@/testkit';
import { clientIp, safeNext } from './request';

const ORIGIN = 'http://localhost:3000';
const headers = (h: Record<string, string>) => new Headers(h);

describe('safeNext: возврат после входа только на свой адрес', () => {
  it.each(['//evil.example', '/\\evil.example', 'https://evil.example/a', '/%2F%2Fevil.example', 'javascript:alert(1)', '/login?next=/a', '', null])(
    '«%s» → отказ (дальше — главная роли)', (next) => {
      expect(safeNext(next, ORIGIN)).toBeNull();
    });

  it('свой путь с параметрами принимается как есть', () => {
    expect(safeNext('/a/directory/workers?review=1', ORIGIN)).toBe('/a/directory/workers?review=1');
    expect(safeNext(`${ORIGIN}/profile`, ORIGIN)).toBe('/profile');
  });
});

describe('clientIp: крайний правый элемент x-forwarded-for, x-real-ip не доверяем', () => {
  it('поддельные левые элементы и x-real-ip не меняют IP', () => {
    expect(clientIp(headers({ 'x-forwarded-for': '10.0.0.7' }))).toBe('10.0.0.7');
    expect(clientIp(headers({ 'x-forwarded-for': '6.6.6.6, 10.0.0.7' }))).toBe('10.0.0.7');
    expect(clientIp(headers({ 'x-forwarded-for': '1.1.1.1,2.2.2.2 ,  10.0.0.7 ' }))).toBe('10.0.0.7');
    expect(clientIp(headers({ 'x-real-ip': '6.6.6.6', 'x-forwarded-for': '10.0.0.7' }))).toBe('10.0.0.7');
    expect(clientIp(headers({ 'x-real-ip': '6.6.6.6' }))).toBeNull();
    expect(clientIp(headers({}))).toBeNull();
  });

  it('лимит 30 неудач считается по настоящему IP, как бы ни менялись левые элементы', async () => {
    await resetDb();
    clock.set(new Date('2026-12-04T08:00:00Z'));
    await makeWorld();
    for (let i = 0; i < 30; i += 1) {
      const ip = clientIp(headers({ 'x-forwarded-for': `6.6.${i}.${i}, 10.0.0.7` }));
      await login({ login: `nobody${i % 6}`, password: 'wrong-password', device: { deviceId: null, userAgent: null, ip }, now: clock.now() });
    }
    const ip = clientIp(headers({ 'x-forwarded-for': '9.9.9.9, 10.0.0.7', 'x-real-ip': '8.8.8.8' }));
    const r = await login({ login: 'admin', password: WORLD_PASSWORD, device: { deviceId: null, userAgent: null, ip }, now: clock.now() });
    expect(r.ok ? null : r.error.code).toBe('RATE_LIMITED');
  });
});
