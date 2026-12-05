import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { locations } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { makeWorld, type World } from '@/testkit/world';
import { resetDb } from '@/testkit/db';
import { buildCtx, listWorkspaces } from './index';
import { clock } from '@/domain/platform';
import { homeOf, WORKSPACE_PURCHASER } from './types';

let w: World;
beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
});

describe('buildCtx: пространство', () => {
  it('сотрудник всегда в пространстве своей роли, запрос игнорируется', async () => {
    const now = clock.now();
    expect((await buildCtx(w.ctx.rest1.actor, now, w.loc.rest2)).workspace).toEqual({ kind: 'location', locationId: w.loc.rest1 });
    expect((await buildCtx(w.ctx.purchaser.actor, now, w.loc.rest2)).workspace).toEqual({ kind: 'purchasing' });
    expect((await buildCtx(w.ctx.chief.actor, now, null)).workspace).toEqual({ kind: 'accounting' });
    expect((await buildCtx(w.ctx.ipacc.actor, now, null)).workspace).toEqual({ kind: 'ip_bank' });
    expect((await buildCtx(w.ctx.cashman.actor, now, null)).workspace).toEqual({ kind: 'cash' });
    expect((await buildCtx(w.ctx.rest1.actor, now, w.loc.rest2)).actingLocationId).toBe(w.loc.rest1);
  });

  it('учредитель: точка, закупки, сеть; неактивная или чужая точка → сеть', async () => {
    const now = clock.now();
    const admin = w.ctx.admin.actor;
    const inRest = await buildCtx(admin, now, w.loc.rest1);
    expect(inRest.workspace).toEqual({ kind: 'location', locationId: w.loc.rest1 });
    expect(inRest.actingLocationId).toBe(w.loc.rest1);
    const buying = await buildCtx(admin, now, WORKSPACE_PURCHASER);
    expect(buying.workspace).toEqual({ kind: 'purchasing' });
    expect(buying.actingLocationId).toBeNull();
    for (const value of [null, 'network', 'не-uuid', '00000000-0000-4000-8000-000000000999'] as const) {
      const ctx = await buildCtx(admin, now, value);
      expect(ctx.workspace).toEqual({ kind: 'network' });
      expect(ctx.actingLocationId).toBeNull();
    }
    await getDb().update(locations).set({ isActive: false }).where(eq(locations.id, w.loc.rest2));
    expect((await buildCtx(admin, now, w.loc.rest2)).workspace).toEqual({ kind: 'network' });
  });
});

describe('listWorkspaces', () => {
  it('учредителю — сеть, активные точки и закупки; отключённой точки нет', async () => {
    await getDb().update(locations).set({ isActive: false }).where(eq(locations.id, w.loc.market));
    const list = await listWorkspaces(await buildCtx(w.ctx.admin.actor, clock.now(), null));
    expect(list[0]?.kind).toBe('network');
    expect(list.at(-1)?.kind).toBe('purchasing');
    const places = list.filter((o) => o.workspace.kind === 'location');
    expect(places.map((o) => o.value).sort()).toEqual([w.loc.warehouse, w.loc.cex, w.loc.rest1, w.loc.rest2].sort());
    expect(places.find((o) => o.value === w.loc.cex)?.kind).toBe('cex');
    expect(places.find((o) => o.value === w.loc.warehouse)?.kind).toBe('warehouse');
  });

  it('сотрудник получает одно место, выбора нет', async () => {
    for (const [key, kind] of [['rest1', 'restaurant'], ['purchaser', 'purchasing'], ['chief', 'accounting'], ['ipacc', 'ip_bank'], ['cashman', 'cash'], ['warehouse', 'warehouse']] as const) {
      const ctx = await buildCtx(w.ctx[key].actor, clock.now(), w.loc.rest2);
      const list = await listWorkspaces(ctx);
      expect(list, key).toHaveLength(1);
      expect(list[0]?.kind, key).toBe(kind);
    }
  });
});

describe('homeOf', () => {
  it('главная каждого пространства', () => {
    expect(homeOf({ kind: 'network' })).toBe('/a');
    expect(homeOf({ kind: 'accounting' })).toBe('/a');
    expect(homeOf({ kind: 'location', locationId: 'x' })).toBe('/l');
    expect(homeOf({ kind: 'purchasing' })).toBe('/p');
    expect(homeOf({ kind: 'ip_bank' })).toBe('/ip');
    expect(homeOf({ kind: 'cash' })).toBe('/cash');
  });
});
