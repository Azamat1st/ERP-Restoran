import { beforeEach, describe, expect, it } from 'vitest';
import { resetDb } from '@/testkit/db';
import { makeWorld, type World } from '@/testkit/world';
import { listSeenTours, markTourSeen, resetTours } from './tours';

let w: World;
beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
});

const finished = (tourKey: string, version = 1) => ({ tourKey, version, outcome: 'finished' as const });

describe('отметки экскурсий', () => {
  it('новая учётка ничего не видела; отметка видна с версией', async () => {
    expect((await listSeenTours(w.ctx.rest1)).ok && (await listSeenTours(w.ctx.rest1))).toMatchObject({ data: {} });
    expect((await markTourSeen(w.ctx.rest1, finished('ws:restaurant'))).ok).toBe(true);
    expect(await listSeenTours(w.ctx.rest1)).toEqual({ ok: true, data: { 'ws:restaurant': 1 } });
  });

  it('повтор безопасен, версия и исход обновляются', async () => {
    await markTourSeen(w.ctx.rest1, finished('ws:restaurant', 1));
    const again = await markTourSeen(w.ctx.rest1, { tourKey: 'ws:restaurant', version: 2, outcome: 'skipped' });
    expect(again.ok).toBe(true);
    expect(await listSeenTours(w.ctx.rest1)).toEqual({ ok: true, data: { 'ws:restaurant': 2 } });
  });

  it('отметки только свои: чужая учётка их не видит и не стирает', async () => {
    await markTourSeen(w.ctx.rest1, finished('ws:restaurant'));
    await markTourSeen(w.ctx.rest2, finished('sec:auto'));
    expect(await listSeenTours(w.ctx.rest2)).toEqual({ ok: true, data: { 'sec:auto': 1 } });
    await resetTours(w.ctx.rest2);
    expect(await listSeenTours(w.ctx.rest1)).toEqual({ ok: true, data: { 'ws:restaurant': 1 } });
  });

  it('«пройти заново» стирает все свои отметки', async () => {
    await markTourSeen(w.ctx.admin, finished('ws:network'));
    await markTourSeen(w.ctx.admin, { tourKey: 'sec:auto', version: 1, outcome: 'skipped' });
    expect((await resetTours(w.ctx.admin)).ok).toBe(true);
    expect(await listSeenTours(w.ctx.admin)).toEqual({ ok: true, data: {} });
  });

  it('чужой ключ, нулевая версия и неизвестный исход отклоняются', async () => {
    for (const bad of [
      { tourKey: 'drop table', version: 1, outcome: 'finished' },
      { tourKey: 'ws:network', version: 0, outcome: 'finished' },
      { tourKey: 'ws:network', version: 1, outcome: 'done' },
    ]) {
      const r = await markTourSeen(w.ctx.admin, bad as never);
      expect(r.ok).toBe(false);
    }
  });
});
