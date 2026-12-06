import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildCtx } from '@/domain/identity';
import { WORKSPACE_KINDS, type WorkspaceKind } from '@/domain/identity/types';
import { clock } from '@/domain/platform';
import { makeWorld, resetDb, type World } from '@/testkit';
import { NAV_ITEMS, WORKSPACE_LAYOUT } from './registry';
import { navFor } from './navFor';
import { navForCtx } from './server';

const APP_DIR = join(process.cwd(), 'src/app');

/** Есть ли у адреса страница или обработчик: статические папки, затем `[param]`. Общие адреса без пространства — тоже. */
function routeExists(href: string): boolean {
  const path = href.split('?')[0] ?? '';
  const walk = (dir: string, segments: string[]): boolean => {
    if (segments.length === 0) return existsSync(join(dir, 'page.tsx')) || existsSync(join(dir, 'route.ts'));
    const [head, ...rest] = segments as [string, ...string[]];
    const names = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
    return (names.includes(head) && walk(join(dir, head), rest)) || names.filter((n) => /^\[[^\].]+\]$/.test(n)).some((n) => walk(join(dir, n), rest));
  };
  return walk(APP_DIR, path.split('/').filter(Boolean));
}

describe('реестр меню', () => {
  it('пунктов в пустоту нет: у каждого ready-пункта и ready-вкладки есть страница', () => {
    const dead = NAV_ITEMS.filter((r) => r.ready).flatMap((r) => [r.href, ...(r.tabs ?? []).filter((t) => t.ready !== false).map((t) => t.href)])
      .filter((href) => !routeExists(href));
    expect(dead).toEqual([]);
  });

  it('все id раскладок существуют, id пунктов уникальны, а в раскладке нет повторов', () => {
    const ids = NAV_ITEMS.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const kind of WORKSPACE_KINDS) {
      const layout = WORKSPACE_LAYOUT[kind];
      const used = [...layout.groups.flatMap((g) => g.ids), layout.home, ...layout.tiles];
      expect(used.filter((id) => !ids.includes(id)), kind).toEqual([]);
      const inGroups = layout.groups.flatMap((g) => g.ids);
      expect(new Set(inGroups).size, kind).toBe(inGroups.length);
    }
  });

  it('неготовый пункт не показывается, готовый — показывается', () => {
    const all = new Set(NAV_ITEMS.map((r) => r.id));
    const ready = navFor('network', all).items.map((i) => i.id);
    const withHidden = navFor('network', all, { includeNotReady: true }).items.map((i) => i.id);
    const notReady = withHidden.filter((id) => !ready.includes(id)); // неготовые пункты сети — пока они есть, их не показывают; когда все готовы — список пуст
    for (const id of notReady) expect(NAV_ITEMS.find((r) => r.id === id)?.ready).toBe(false);
    expect(ready).toContain('net_control');
    expect(withHidden).toEqual(expect.arrayContaining(ready));
  });
});

describe('navFor: состав пространств равен картинкам клиента', () => {
  let w: World;
  beforeEach(async () => {
    await resetDb();
    clock.set(new Date('2026-12-04T08:00:00Z'));
    w = await makeWorld();
  });

  // [вид, роль мира, значение act_as у учредителя, сколько пунктов]
  const CASES: [WorkspaceKind, keyof World['ctx'], number][] = [
    ['network', 'admin', 18], ['accounting', 'chief', 15], ['ip_bank', 'ipacc', 7], ['cash', 'cashman', 4], ['restaurant', 'rest1', 11],
    ['market', 'market', 11], ['purchasing', 'purchaser', 6], ['warehouse', 'warehouse', 6], ['cex', 'cex', 7],
  ];

  it.each(CASES)('%s у роли %s — %i пунктов', async (kind, key, count) => {
    const ctx = await buildCtx(w.ctx[key].actor, clock.now(), null);
    const nav = navForCtx(ctx, kind === 'restaurant' || kind === 'market' || kind === 'warehouse' || kind === 'cex' ? kind : null);
    expect(nav.kind).toBe(kind);
    expect(navFor(kind, new Set(nav.allowed), { includeNotReady: true }).items).toHaveLength(count);
  });

  it('учредитель видит меню любого места, а чужая роль — пустое меню чужого пространства', async () => {
    for (const [kind, , count] of CASES.filter(([k]) => ['restaurant', 'market', 'warehouse', 'cex', 'purchasing'].includes(k))) {
      const ctx = await buildCtx(w.ctx.admin.actor, clock.now(), null);
      const own = new Set(navForCtx(ctx, null).allowed);
      expect(navFor(kind, own, { includeNotReady: true }).items, kind).toHaveLength(count);
    }
    const rest = await buildCtx(w.ctx.rest1.actor, clock.now(), null);
    expect(navFor('network', new Set(navForCtx(rest, 'restaurant').allowed), { includeNotReady: true }).items).toHaveLength(0);
    const wh = await buildCtx(w.ctx.warehouse.actor, clock.now(), null);
    expect(navFor('cex', new Set(navForCtx(wh, 'warehouse').allowed), { includeNotReady: true }).items.map((i) => i.id)).not.toContain('wh_output');
  });

  it('цех по виду: разделка — только у мясного, выпуск по рецепту и рецепты — у производственного; прежние пункты на обоих', async () => {
    const ctx = await buildCtx(w.ctx.cex.actor, clock.now(), null);
    const idsOf = (cexKind: 'meat' | 'production' | null) => {
      const nav = navForCtx(ctx, 'cex', cexKind);
      return navFor(nav.kind, new Set(nav.allowed), { includeNotReady: true, cexKind: nav.cexKind }).items.map((i) => i.id);
    };
    const meat = idsOf('meat');
    const production = idsOf('production');
    expect(meat).toContain('wh_cutting');
    expect(meat).not.toEqual(expect.arrayContaining(['wh_production']));
    expect(meat).not.toContain('wh_recipes');
    expect(production).toEqual(expect.arrayContaining(['wh_production', 'wh_recipes']));
    expect(production).not.toContain('wh_cutting');
    for (const ids of [meat, production]) expect(ids).toEqual(expect.arrayContaining(['wh_home', 'wh_output', 'wh_day', 'wh_stock', 'wh_requests']));
    expect(idsOf(null)).toHaveLength(7);
    const wh = await buildCtx(w.ctx.warehouse.actor, clock.now(), null);
    expect(navForCtx(wh, 'warehouse', 'meat').allowed).not.toContain('wh_cutting');
  });

  it('строка действия цеха меняется по виду, только когда пункт готов; до того — прежний «Выпуск»', async () => {
    const ctx = await buildCtx(w.ctx.cex.actor, clock.now(), null);
    const meat = navForCtx(ctx, 'cex', 'meat');
    expect(navFor('cex', new Set(meat.allowed), { cexKind: 'meat' }).actionRow?.href).toBe('/l/output');
    expect(navFor('cex', new Set(meat.allowed), { cexKind: 'meat', includeNotReady: true }).actionRow?.href).toBe('/l/cutting');
    const production = navForCtx(ctx, 'cex', 'production');
    expect(navFor('cex', new Set(production.allowed), { cexKind: 'production', includeNotReady: true }).actionRow?.href).toBe('/l/production');
  });

  it('гл. бухгалтер не видит карту проектов, рестораны и доступы — они только у учредителя', async () => {
    const ctx = await buildCtx(w.ctx.chief.actor, clock.now(), null);
    const ids = navFor('network', new Set(navForCtx(ctx, null).allowed), { includeNotReady: true }).items.map((i) => i.id);
    expect(ids).toContain('net_daily');
    for (const closed of ['net_map', 'net_locations', 'net_access']) expect(ids).not.toContain(closed);
  });
});

describe('нижнее меню: четыре пункта, третий выводится из реестра', () => {
  const all = new Set(NAV_ITEMS.map((r) => r.id));
  it.each(WORKSPACE_KINDS.map((k) => [k]))('%s', (kind) => {
    const nav = navFor(kind, all);
    expect(nav.bottom.map((b) => b.id).filter((id) => id === 'home' || id === 'tasks' || id === 'profile')).toEqual(['home', 'tasks', 'profile']);
    expect(nav.bottom).toHaveLength(4);
    expect(nav.bottom[1]?.href).toBe('/tasks');
  });
  it('у закупщика третий — «История» (/p/purchases), у остальных — «Разделы»', () => {
    expect(navFor('purchasing', all).bottom[2]).toMatchObject({ id: 'history', href: '/p/purchases' });
    for (const kind of WORKSPACE_KINDS.filter((k) => k !== 'purchasing')) expect(navFor(kind, all).bottom[2], kind).toMatchObject({ id: 'sections', href: '/sections' });
  });
});

describe('подсветка и заголовок по адресу', () => {
  const nav = navFor('network', new Set(NAV_ITEMS.map((r) => r.id)), { includeNotReady: true });
  const at = (url: string) => { const u = new URL(url, 'http://x'); return nav.activeId(u.pathname, u.searchParams); };
  it('«Справочники» не подсвечиваются целиком: у каждой вкладки свой пункт', () => {
    expect(at('/a/directory/products')).toBe('net_stock');
    expect(at('/a/directory/suppliers')).toBe('net_purchasing');
    expect(at('/a/directory/users')).toBe('net_access');
    expect(at('/a/directory/locations')).toBe('net_locations');
    expect(at('/a/settings')).toBe('net_locations');
  });
  it('главная — только на своём адресе; вложенный отчёт подсвечивает «Руководителям»', () => {
    expect(at('/a')).toBe('net_overview');
    expect(at('/a/reports/pluses_minuses')).toBe('net_reports');
    expect(at('/a/reports/balances')).toBe('net_stock');
    expect(at('/profile')).toBeNull();
    expect(nav.titleFor('/a/alerts')).toBe('nav.control');
  });
  it('две заявки точки различаются параметром to', () => {
    const point = navFor('restaurant', new Set(NAV_ITEMS.map((r) => r.id)), { includeNotReady: true });
    expect(point.activeId('/l/requests', new URLSearchParams('to=cex'))).toBe('pt_requests_cex');
    expect(point.activeId('/l/requests', new URLSearchParams('to=warehouse'))).toBe('pt_requests_wh');
  });
});
