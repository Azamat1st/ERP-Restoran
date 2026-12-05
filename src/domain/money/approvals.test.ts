import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { users } from '@/db/schema';
import { DomainFailure } from '@/domain/ledger/failure';
import { withTx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { makeWorld, resetDb, type World } from '@/testkit';
import { approvalState, recordApproval, requireApproval, type RecordApprovalArgs } from './index';

let w: World;
const FOUNDER_MIN = 1_000_000;
const LOW = 500_000;
const HIGH = 2_000_000;
beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
});

const failure = async (fn: () => Promise<unknown>) => { try { await fn(); } catch (e) { if (e instanceof DomainFailure) return e.error; throw e; } return null; };
const deactivate = (ctx: Ctx) => getDb().update(users).set({ isActive: false }).where(eq(users.id, ctx.actor.userId));
const ask = (author: Ctx, amount: number, subject: 'payment_request' | 'founder_payout' = 'payment_request') => {
  const id = randomUUID();
  return withTx((tx) => requireApproval(tx, author, { subject, subjectId: id, amount, founderMin: FOUNDER_MIN })).then((state) => ({ id, state }));
};
const step = (ctx: Ctx, id: Id, s: RecordApprovalArgs['step'], extra: Partial<RecordApprovalArgs> = {}, subject: RecordApprovalArgs['subject'] = 'payment_request') =>
  withTx((tx) => recordApproval(tx, ctx, { subject, subjectId: id, step: s, decision: 'approved', ...extra }));
const stateOf = (id: Id, subject: RecordApprovalArgs['subject'] = 'payment_request') => withTx((tx) => approvalState(tx, subject, [id])).then((m) => m.get(id));

describe('план шагов', () => {
  it('ниже порога — один шаг проверки, выше — проверка и утверждение', async () => {
    expect((await ask(w.ctx.purchaser, LOW)).state.plan).toEqual(['check']);
    expect((await ask(w.ctx.purchaser, HIGH)).state.plan).toEqual(['check', 'approve']);
    expect((await ask(w.ctx.chief, HIGH, 'founder_payout')).state.plan).toEqual(['approve', 'second_approve']);
  });

  it('предложение гл. бухгалтера уже проверено им: ниже порога готово, выше — ждёт утверждения', async () => {
    const low = await ask(w.ctx.chief, LOW);
    expect(low.state.complete).toBe(true);
    const high = await ask(w.ctx.chief, HIGH);
    expect(high.state).toMatchObject({ complete: false, next: 'approve', done: ['check'] });
  });

  it('повтор предложения тем же автором отдаёт прежнее состояние, чужой автор с тем же ключом — CONFLICT', async () => {
    const { id, state } = await ask(w.ctx.purchaser, HIGH);
    const again = await withTx((tx) => requireApproval(tx, w.ctx.purchaser, { subject: 'payment_request', subjectId: id, amount: HIGH, founderMin: FOUNDER_MIN }));
    expect(again.plan).toEqual(state.plan);
    const other = await failure(() => withTx((tx) => requireApproval(tx, w.ctx.purchaser2, { subject: 'payment_request', subjectId: id, amount: HIGH, founderMin: FOUNDER_MIN })));
    expect(other).toMatchObject({ code: 'CONFLICT', messageKey: 'money.err.approvalKeyTaken' });
  });
});

describe('шаги', () => {
  it('проверка гл. бухгалтера, затем утверждение учредителя завершают предложение', async () => {
    const { id } = await ask(w.ctx.purchaser, HIGH);
    expect((await step(w.ctx.chief, id, 'check')).next).toBe('approve');
    const done = await step(w.ctx.admin, id, 'approve');
    expect(done).toMatchObject({ complete: true, next: null, roleVacant: false });
  });

  it('роль без права на шаг получает FORBIDDEN, шаг вне очереди — CONFLICT', async () => {
    const { id } = await ask(w.ctx.purchaser, HIGH);
    expect(await failure(() => step(w.ctx.cashman, id, 'check'))).toMatchObject({ code: 'FORBIDDEN' });
    expect(await failure(() => step(w.ctx.admin, id, 'approve'))).toMatchObject({ code: 'CONFLICT', messageKey: 'money.err.approvalStepOrder' });
    expect(await failure(() => step(w.ctx.chief, id, 'approve'))).toMatchObject({ code: 'CONFLICT' });
  });

  it('автор не проходит свой шаг, даже учредитель, пока есть другой человек', async () => {
    const { id } = await ask(w.ctx.admin, HIGH);
    expect(await failure(() => step(w.ctx.admin, id, 'check'))).toMatchObject({ code: 'FORBIDDEN', messageKey: 'money.err.noOwnStep' });
    await step(w.ctx.chief, id, 'check');
    expect(await failure(() => step(w.ctx.admin, id, 'approve'))).toMatchObject({ code: 'FORBIDDEN', messageKey: 'money.err.noOwnStep' });
    expect((await step(w.ctx.admin2, id, 'approve')).complete).toBe(true);
  });

  it('после отказа и после завершения шаги не принимаются', async () => {
    const rejected = await ask(w.ctx.purchaser, HIGH);
    expect((await step(w.ctx.chief, rejected.id, 'check', { decision: 'rejected' })).rejected).toBe(true);
    expect(await failure(() => step(w.ctx.admin, rejected.id, 'approve'))).toMatchObject({ code: 'CONFLICT', messageKey: 'money.err.approvalClosed' });
    const finished = await ask(w.ctx.purchaser, LOW);
    await step(w.ctx.chief, finished.id, 'check');
    expect(await failure(() => step(w.ctx.chief, finished.id, 'check'))).toMatchObject({ code: 'CONFLICT', messageKey: 'money.err.approvalClosed' });
  });

  it('предложения нет — NOT_FOUND', async () => {
    expect(await failure(() => step(w.ctx.chief, randomUUID(), 'check'))).toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('пустующая роль гл. бухгалтера (M-2)', () => {
  it('шаги проходит учредитель-не-автор, оба одним человеком, с отметкой «роль пустует»', async () => {
    await deactivate(w.ctx.chief);
    const { id } = await ask(w.ctx.purchaser, HIGH);
    expect((await step(w.ctx.admin, id, 'check')).roleVacant).toBe(true);
    const done = await step(w.ctx.admin, id, 'approve');
    expect(done).toMatchObject({ complete: true, roleVacant: true });
  });

  it('автор-учредитель при двух учредителях не проходит свой шаг — его проходит второй', async () => {
    await deactivate(w.ctx.chief);
    const { id } = await ask(w.ctx.admin, HIGH);
    expect(await failure(() => step(w.ctx.admin, id, 'check'))).toMatchObject({ code: 'FORBIDDEN', messageKey: 'money.err.noOwnStep' });
    await step(w.ctx.admin2, id, 'check');
    expect((await step(w.ctx.admin2, id, 'approve')).complete).toBe(true);
  });

  it('единственный активный учредитель проходит оба шага своего предложения с отметкой', async () => {
    await deactivate(w.ctx.chief);
    await deactivate(w.ctx.admin2);
    const { id } = await ask(w.ctx.admin, HIGH);
    await step(w.ctx.admin, id, 'check');
    const done = await step(w.ctx.admin, id, 'approve');
    expect(done).toMatchObject({ complete: true, roleVacant: true });
  });

  it('при живом гл. бухгалтере один учредитель не проходит оба шага чужого предложения заменой роли', async () => {
    const { id } = await ask(w.ctx.purchaser, HIGH);
    expect(await failure(() => step(w.ctx.admin, id, 'check'))).toBeNull(); // учредитель может проверить сам
    expect((await stateOf(id))?.roleVacant).toBe(false);
    expect(await failure(() => step(w.ctx.admin, id, 'approve'))).toMatchObject({ code: 'FORBIDDEN', messageKey: 'money.err.noOwnStep' });
  });
});

describe('выплата учредителю', () => {
  it('получатель не подтверждает её сам, второй учредитель — да', async () => {
    const { id } = await ask(w.ctx.chief, LOW, 'founder_payout');
    const payeeUserId = w.ctx.admin.actor.userId;
    expect(await failure(() => step(w.ctx.admin, id, 'approve', { payeeUserId }, 'founder_payout'))).toMatchObject({ code: 'FORBIDDEN' });
    expect((await step(w.ctx.admin2, id, 'approve', { payeeUserId }, 'founder_payout')).complete).toBe(true);
  });

  it('единственный учредитель-получатель всё равно не подтверждает собственную выплату', async () => {
    await deactivate(w.ctx.chief);
    await deactivate(w.ctx.admin2);
    const { id } = await ask(w.ctx.admin, LOW, 'founder_payout');
    expect(await failure(() => step(w.ctx.admin, id, 'approve', { payeeUserId: w.ctx.admin.actor.userId }, 'founder_payout'))).toMatchObject({ code: 'FORBIDDEN' });
  });
});
