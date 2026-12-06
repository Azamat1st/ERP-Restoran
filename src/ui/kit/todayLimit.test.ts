import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TODAY_LIMIT } from './todayLimit';

describe('«Сегодня»: предел карточек', () => {
  it('число, а не ссылка: константа лежит в файле без `use client`, из него её берёт серверная RoleHome', () => {
    expect(TODAY_LIMIT).toBe(3);
    expect(readFileSync('src/ui/kit/todayLimit.ts', 'utf8')).not.toMatch(/^['"]use client['"]/m);
    expect(readFileSync('src/ui/nav/RoleHome.tsx', 'utf8')).toContain("from '@/ui/kit/todayLimit'");
    expect(readFileSync('src/app/l/page.tsx', 'utf8')).toContain("from '@/ui/kit/todayLimit'");
    expect(readFileSync('src/ui/kit/TodayList.tsx', 'utf8')).not.toMatch(/export const TODAY_LIMIT/);
  });
});
