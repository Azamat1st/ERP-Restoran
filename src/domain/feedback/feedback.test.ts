import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { users } from '@/db/schema';
import { listNotifications } from '@/domain/alerts';
import { runReport } from '@/domain/reports';
import { readPhoto } from '@/domain/files';
import type { Ctx, Id } from '@/domain/platform/types';
import { fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import { listMySuggestions, listSuggestions, setSuggestionStatus, submitSuggestion, type SubmitSuggestionInput } from './index';

let w: World;
const T0 = new Date('2026-12-05T08:00:00Z');

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
});

const input = (extra: Partial<SubmitSuggestionInput> = {}): SubmitSuggestionInput => ({
  idempotencyKey: randomUUID(), text: 'Добавьте кнопку «Повторить заявку»', photoFileId: null, screen: '/l/requests — Заявки',
  from: { kind: 'self' }, clientCreatedAt: T0.toISOString(), ...extra });
const code = (r: { ok: boolean; error?: { code: string } }) => (r.ok ? 'OK' : r.error?.code);
const submit = (ctx: Ctx, extra: Partial<SubmitSuggestionInput> = {}) => submitSuggestion(ctx, input(extra));

describe('submitSuggestion — сотрудник от себя', () => {
  it('сохраняет предложение; экран, роль и точка подставляются, автор видит его в «Мои предложения»', async () => {
    const sent = await submit(w.ctx.rest1);
    expect(sent.ok).toBe(true);
    const mine = await listMySuggestions(w.ctx.rest1);
    expect(mine.ok && mine.data).toEqual([expect.objectContaining({
      text: 'Добавьте кнопку «Повторить заявку»', screen: '/l/requests — Заявки', status: 'new', reply: null,
      author: expect.objectContaining({ kind: 'user', userId: w.ctx.rest1.actor.userId, role: 'point_manager' }),
      createdAt: T0.toISOString() })]);
  });

  it('тот же ключ — то же предложение, без дубля', async () => {
    const key = randomUUID();
    const first = await submit(w.ctx.warehouse, { idempotencyKey: key });
    const again = await submit(w.ctx.warehouse, { idempotencyKey: key });
    expect(first.ok && again.ok && again.data.id).toBe(first.ok && first.data.id);
    expect(again.ok && again.replayed).toBe(true);
    const mine = await listMySuggestions(w.ctx.warehouse);
    expect(mine.ok && mine.data.length).toBe(1);
  });

  it('админ отправить не может — FORBIDDEN', async () => {
    expect(code(await submit(w.ctx.admin))).toBe('FORBIDDEN');
  });

  it('текст 1–2000 символов, иначе ошибка под полем', async () => {
    for (const text of ['', '   ', 'я'.repeat(2001)]) {
      const r = await submit(w.ctx.purchaser, { text });
      expect(r.ok ? null : r.error).toMatchObject({ code: 'VALIDATION', fields: { text: expect.any(String) } });
    }
    expect(code(await submit(w.ctx.purchaser, { text: 'я'.repeat(2000) }))).toBe('OK');
  });
});

const idOf = (r: Awaited<ReturnType<typeof submitSuggestion>>): Id => {
  if (!r.ok) throw new Error(`submit failed: ${r.error.code}`);
  return r.data.id;
};
const kinds = async (ctx: Ctx) => {
  const page = await listNotifications(ctx, {});
  return page.ok ? page.data.items.map((n) => n.kind) : [];
};

describe('submitSuggestion — от работника под его PIN', () => {
  it('автор — работник, «записал» — приёмщик; у приёмщика в «Мои предложения» с пометкой работника', async () => {
    const worker = w.workers.cexWorkers[0];
    const id = idOf(await submit(w.ctx.cex, { from: { kind: 'worker', workerId: worker.id, pin: worker.pin } }));
    const mine = await listMySuggestions(w.ctx.cex);
    expect(mine.ok && mine.data).toEqual([expect.objectContaining({ id,
      author: expect.objectContaining({ kind: 'worker', workerId: worker.id, recordedBy: expect.objectContaining({ userId: w.ctx.cex.actor.userId }) }) })]);
    const all = await listSuggestions(w.ctx.admin, {});
    expect(all.ok && all.data.items[0].author).toMatchObject({ kind: 'worker', workerId: worker.id });
  });

  it('неверный PIN — PIN_INVALID с числом попыток; 5 неудач — RATE_LIMITED', async () => {
    const worker = w.workers.cexWorkers[1];
    const wrong = () => submit(w.ctx.cex, { from: { kind: 'worker', workerId: worker.id, pin: '000000' } });
    expect(await wrong()).toMatchObject({ ok: false, error: { code: 'PIN_INVALID', meta: { attemptsLeft: 4 } } });
    for (let i = 0; i < 3; i += 1) await wrong();
    expect(await wrong()).toMatchObject({ ok: false, error: { code: 'RATE_LIMITED' } });
    expect(code(await submit(w.ctx.cex, { from: { kind: 'worker', workerId: worker.id, pin: worker.pin } }))).toBe('RATE_LIMITED');
  });

  it('работник чужой точки — отказ; менеджер ресторана от работника отправить не может', async () => {
    const loader = w.workers.loader;
    expect(code(await submit(w.ctx.cex, { from: { kind: 'worker', workerId: loader.id, pin: loader.pin } }))).toBe('FORBIDDEN');
    expect(code(await submit(w.ctx.rest1, { from: { kind: 'worker', workerId: loader.id, pin: loader.pin } }))).toBe('FORBIDDEN');
    expect(code(await submit(w.ctx.warehouse, { from: { kind: 'worker', workerId: loader.id, pin: loader.pin } }))).toBe('OK');
  });
});

describe('фото предложения', () => {
  it('открывают админ и автор (у работника — записавший), чужой сотрудник — нет', async () => {
    const own = await fakePhoto(w.ctx.rest1, { purpose: 'suggestion' });
    idOf(await submit(w.ctx.rest1, { photoFileId: own }));
    expect((await readPhoto(w.ctx.admin, { fileId: own })).ok).toBe(true);
    expect((await readPhoto(w.ctx.rest1, { fileId: own })).ok).toBe(true);
    expect(code(await readPhoto(w.ctx.rest2, { fileId: own }))).toBe('FORBIDDEN');
    const loader = w.workers.loader;
    const byWorker = await fakePhoto(w.ctx.warehouse, { purpose: 'suggestion' });
    idOf(await submit(w.ctx.warehouse, { photoFileId: byWorker, from: { kind: 'worker', workerId: loader.id, pin: loader.pin } }));
    expect((await readPhoto(w.ctx.warehouse, { fileId: byWorker })).ok).toBe(true);
    expect(code(await readPhoto(w.ctx.cex, { fileId: byWorker }))).toBe('FORBIDDEN');
  });

  it('чужое фото к своему предложению не приложить', async () => {
    const foreign = await fakePhoto(w.ctx.rest2, { purpose: 'suggestion' });
    expect(code(await submit(w.ctx.rest1, { photoFileId: foreign }))).toBe('FORBIDDEN');
  });
});

describe('админ: список, статус, ответ', () => {
  it('новые сверху, фильтр по статусу; сотруднику список всех — FORBIDDEN', async () => {
    const first = idOf(await submit(w.ctx.rest1));
    w.setNow(new Date(T0.getTime() + 60_000));
    const second = idOf(await submit(w.ctx.purchaser));
    w.setNow(new Date(T0.getTime() + 120_000));
    expect(code(await setSuggestionStatus(w.ctx.admin, { id: second, status: 'accepted' }))).toBe('OK');
    const third = idOf(await submit(w.ctx.cex));
    const all = await listSuggestions(w.ctx.admin, {});
    expect(all.ok && all.data.items.map((s) => s.id)).toEqual([third, first, second]);
    const accepted = await listSuggestions(w.ctx.admin, { status: ['accepted'] });
    expect(accepted.ok && accepted.data.items.map((s) => s.id)).toEqual([second]);
    expect(code(await listSuggestions(w.ctx.rest1, {}))).toBe('FORBIDDEN');
  });

  it('статус и ответ до 500 символов видит автор; кто и когда изменил', async () => {
    const id = idOf(await submit(w.ctx.rest1));
    const later = new Date(T0.getTime() + 3_600_000);
    w.setNow(later);
    expect(code(await setSuggestionStatus(w.ctx.admin, { id, status: 'accepted', reply: 'я'.repeat(501) }))).toBe('VALIDATION');
    expect(code(await setSuggestionStatus(w.ctx.admin, { id, status: 'accepted', reply: 'Сделаем в следующей версии' }))).toBe('OK');
    const mine = await listMySuggestions(w.ctx.rest1);
    expect(mine.ok && mine.data[0]).toMatchObject({ status: 'accepted', reply: 'Сделаем в следующей версии',
      statusChangedAt: later.toISOString(), statusChangedBy: w.ctx.admin.actor.fullName });
  });

  it('сотрудник не меняет статус и не видит чужих предложений', async () => {
    const id = idOf(await submit(w.ctx.rest1));
    expect(code(await setSuggestionStatus(w.ctx.rest1, { id, status: 'accepted' }))).toBe('FORBIDDEN');
    expect(code(await setSuggestionStatus(w.ctx.purchaser, { id, status: 'rejected' }))).toBe('FORBIDDEN');
    const others = await listMySuggestions(w.ctx.rest2);
    expect(others.ok && others.data).toEqual([]);
    expect(code(await listMySuggestions(w.ctx.admin))).toBe('FORBIDDEN');
    expect(code(await setSuggestionStatus(w.ctx.admin, { id: randomUUID(), status: 'accepted' }))).toBe('NOT_FOUND');
  });

  it('уведомления: админам — новое предложение; записавшему — смена статуса или ответа', async () => {
    const worker = w.workers.cexWorkers[0];
    const id = idOf(await submit(w.ctx.cex, { from: { kind: 'worker', workerId: worker.id, pin: worker.pin } }));
    expect(await kinds(w.ctx.admin)).toContain('suggestion_new');
    expect(await kinds(w.ctx.admin2)).toContain('suggestion_new');
    expect(await kinds(w.ctx.cex)).not.toContain('suggestion_status');
    await setSuggestionStatus(w.ctx.admin, { id, status: 'rejected', reply: 'Уже есть в профиле' });
    expect(await kinds(w.ctx.cex)).toContain('suggestion_status');
    expect(await kinds(w.ctx.rest1)).not.toContain('suggestion_status');
  });

  it('ссылки уведомлений: у админа — список предложений, у автора — «Мои предложения»', async () => {
    const hrefs = async (ctx: Ctx, kind: string) => {
      const page = await listNotifications(ctx, {});
      return page.ok ? page.data.items.filter((n) => n.kind === kind).map((n) => n.href) : [];
    };
    const id = idOf(await submit(w.ctx.rest1));
    expect(await hrefs(w.ctx.admin, 'suggestion_new')).toEqual(['/a/suggestions']);
    await setSuggestionStatus(w.ctx.admin, { id, status: 'accepted', reply: 'Сделаем' });
    expect(await hrefs(w.ctx.rest1, 'suggestion_status')).toEqual(['/profile/suggestions']);
  });

  it('курсор с малым limit листает через границу «новые / остальные»: каждый id ровно один раз и по порядку', async () => {
    const ids: Id[] = [];
    for (let i = 0; i < 5; i += 1) {
      w.setNow(new Date(T0.getTime() + i * 60_000));
      ids.push(idOf(await submit(w.ctx.rest1)));
    }
    await setSuggestionStatus(w.ctx.admin, { id: ids[1], status: 'accepted' });
    await setSuggestionStatus(w.ctx.admin, { id: ids[3], status: 'rejected' });
    // Новые (4, 2, 0) от новых к старым, затем остальные (3, 1).
    const expected = [ids[4], ids[2], ids[0], ids[3], ids[1]];
    for (const limit of [1, 2, 3]) {
      const seen: Id[] = [];
      let cursor: string | null = null;
      do {
        const page: Awaited<ReturnType<typeof listSuggestions>> = await listSuggestions(w.ctx.admin, { limit, cursor });
        if (!page.ok) throw new Error(page.error.code);
        seen.push(...page.data.items.map((s) => s.id));
        cursor = page.data.nextCursor;
      } while (cursor);
      expect(seen, `limit ${limit}`).toEqual(expected);
    }
  });

  it('испорченный курсор — VALIDATION, а не первая страница', async () => {
    idOf(await submit(w.ctx.rest1));
    expect(code(await listSuggestions(w.ctx.admin, { cursor: 'не-курсор' }))).toBe('VALIDATION');
  });

  it('карточка и отчёт показывают роль в момент отправки, а не текущую роль учётки', async () => {
    const id = idOf(await submit(w.ctx.rest1));
    await getDb().update(users).set({ role: 'cex_receiver' }).where(eq(users.id, w.ctx.rest1.actor.userId));
    const all = await listSuggestions(w.ctx.admin, {});
    expect(all.ok && all.data.items.find((s) => s.id === id)?.author).toMatchObject({ kind: 'user', role: 'point_manager' });
    const report = await runReport(w.ctx.admin, { reportId: 'suggestions', filters: {} });
    expect(report.ok && report.data.rows.find((r) => r.id === id)).toMatchObject({ role: 'point_manager' });
  });
});

describe('отчёт suggestions (§12)', () => {
  it('все колонки; от работника — автор работник и кто записал; фильтр по статусу; не админу — FORBIDDEN', async () => {
    const loader = w.workers.loader;
    const photo = await fakePhoto(w.ctx.warehouse, { purpose: 'suggestion' });
    const byWorker = idOf(await submit(w.ctx.warehouse, { photoFileId: photo, from: { kind: 'worker', workerId: loader.id, pin: loader.pin } }));
    w.setNow(new Date(T0.getTime() + 60_000));
    const own = idOf(await submit(w.ctx.rest1));
    await setSuggestionStatus(w.ctx.admin, { id: own, status: 'rejected', reply: 'Нет' });
    const report = await runReport(w.ctx.admin, { reportId: 'suggestions', filters: {} });
    if (!report.ok) throw new Error(report.error.code);
    expect(report.data.rows.map((r) => r.id)).toEqual([own, byWorker]);
    expect(report.data.rows[1]).toMatchObject({ author: 'Грузчик 1', recordedBy: w.ctx.warehouse.actor.fullName, role: null,
      screen: '/l/requests — Заявки', status: 'new', photo: { href: `/api/files/${photo}` }, date: T0.toISOString() });
    expect(report.data.rows[0]).toMatchObject({ author: w.ctx.rest1.actor.fullName, recordedBy: null, role: 'point_manager', status: 'rejected',
      reply: 'Нет', changedBy: w.ctx.admin.actor.fullName, photo: null });
    const rejected = await runReport(w.ctx.admin, { reportId: 'suggestions', filters: { status: 'rejected' } });
    expect(rejected.ok && rejected.data.rows.map((r) => r.id)).toEqual([own]);
    expect(code(await runReport(w.ctx.rest1, { reportId: 'suggestions', filters: {} }))).toBe('FORBIDDEN');
  });
});
