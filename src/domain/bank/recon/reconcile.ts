// Сверка недели (M-60): карта − комиссия = зачислено. Зачислено — выбранные строки выписки; они закрываются и
// переносят деньги «в пути» на счёт, так что остаток «в пути» после сверки — только расхождение.
import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { bankAccounts, bankLines, cardReconciliations, cardTerminals, deliveryAggregators, legalEntities, locations } from '@/db/schema';
import { autoClose, raise } from '@/domain/alerts';
import { getSettings } from '@/domain/catalog';
import { can } from '@/domain/identity/permissions';
import { catchFailure, fail } from '@/domain/ledger/failure';
import { assertPeriodOpen, ensurePlace, postMoneyMovements, type PlaceRef } from '@/domain/money';
import { err, ok, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, Result } from '@/domain/platform/types';
import { canWorkBank } from '../access';
import { recheckAccountBalances } from '../balance';
import { lastDecision, loadLine, writeDecision } from '../lines';
import { expectedFor, type ReconSubject } from './expected';
import { isWithinTolerance } from './tolerance';
import { isWeekStart, weekEndOf } from './week';

const OPEN_STATUSES = ['suggested', 'to_sort', 'possible_duplicate'];
const MAX_LINES = 200;
const uuid = z.uuid('errors.field.invalid');
const weekStart = z.string().refine(isWeekStart, 'bank.err.recon.weekStart');
const subjectSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('terminal'), terminalId: uuid }),
  z.object({ kind: z.literal('aggregator'), aggregatorId: uuid, legalEntityId: uuid }),
  z.object({ kind: z.literal('encashment'), locationId: uuid, legalEntityId: uuid }),
]);
const reconcileSchema = z.object({ idempotencyKey: z.string().min(1).max(100), weekStart, subject: subjectSchema, lineIds: z.array(uuid).max(MAX_LINES).default([]) });
export type ReconcileInput = z.input<typeof reconcileSchema>;
export type ReconcileSubjectInput = z.input<typeof subjectSchema>;
export type ReconcileResult = { id: Id; revision: number; expectedGross: number; commission: number; received: number; diff: number; withinTolerance: boolean; replayed: boolean };

type Resolved = { key: string; ref: ReconSubject; legalEntityId: Id; locationId: Id | null; label: string; accountId: Id | null; matchWords: string[]; place: PlaceRef };

/** Объект сверки по вводу: терминал, агрегатор или инкассация точки; ИП и счёт зачисления. */
async function resolveSubject(tx: Tx, s: z.output<typeof subjectSchema>): Promise<Resolved> {
  if (s.kind === 'terminal') {
    const [t] = await tx.select({ t: cardTerminals, loc: locations.name }).from(cardTerminals).innerJoin(locations, eq(locations.id, cardTerminals.locationId)).where(eq(cardTerminals.id, s.terminalId));
    if (!t) return fail('NOT_FOUND');
    return { key: `terminal:${t.t.id}`, ref: { kind: 'terminal', refId: t.t.id }, legalEntityId: t.t.legalEntityId, locationId: t.t.locationId, label: `${t.loc} · ${t.t.reconCode ?? ''}`.trim(),
      accountId: t.t.bankAccountId, matchWords: t.t.reconCode ? [t.t.reconCode] : [], place: { kind: 'transit_terminal', refId: t.t.id } };
  }
  const [le] = await tx.select({ id: legalEntities.id }).from(legalEntities).where(eq(legalEntities.id, s.legalEntityId));
  if (!le) return fail('NOT_FOUND');
  if (s.kind === 'aggregator') {
    const [a] = await tx.select().from(deliveryAggregators).where(eq(deliveryAggregators.id, s.aggregatorId));
    if (!a) return fail('NOT_FOUND');
    return { key: `aggregator:${a.id}`, ref: { kind: 'aggregator', refId: a.id }, legalEntityId: le.id, locationId: null, label: a.name, accountId: null,
      matchWords: [a.payeeMatch ?? a.name], place: { kind: 'transit_aggregator', refId: a.id } };
  }
  const [loc] = await tx.select({ id: locations.id, name: locations.name }).from(locations).where(eq(locations.id, s.locationId));
  if (!loc) return fail('NOT_FOUND');
  return { key: `encashment:${loc.id}`, ref: { kind: 'encashment', locationId: loc.id }, legalEntityId: le.id, locationId: loc.id, label: loc.name, accountId: null,
    matchWords: ['инкасс'], place: { kind: 'transit_encashment', locationId: loc.id } };
}

async function accountFor(tx: Tx, r: Resolved): Promise<Id> {
  if (r.accountId) return r.accountId;
  const [a] = await tx.select({ id: bankAccounts.id }).from(bankAccounts).where(and(eq(bankAccounts.legalEntityId, r.legalEntityId), eq(bankAccounts.isActive, true))).orderBy(bankAccounts.createdAt).limit(1);
  return a ? a.id : fail('VALIDATION', 'bank.err.recon.noAccount');
}

const lastReconSql = (key: string, week: string) => and(eq(cardReconciliations.subjectKey, key), eq(cardReconciliations.weekStart, week));
async function lastRevision(tx: Tx, key: string, week: string) {
  const [row] = await tx.select().from(cardReconciliations).where(lastReconSql(key, week)).orderBy(desc(cardReconciliations.revision)).limit(1);
  return row ?? null;
}

export type ReconCandidate = { id: Id; date: string; amount: number; counterparty: string | null; purpose: string | null; suggested: boolean };

/** Входящие строки ИП за неделю и несколько дней после неё, ещё не разобранные: кандидаты «зачислено». Совпадение с кодом терминала / названием агрегатора — предложено. */
export async function listReconCandidates(ctx: Ctx, input: { weekStart: string; subject: ReconcileSubjectInput }): Promise<Result<ReconCandidate[]>> {
  const parsed = z.object({ weekStart, subject: subjectSchema }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  return catchFailure(() => withTx(async (tx) => {
    const r = await resolveSubject(tx, parsed.data.subject);
    if (!can(ctx.actor, 'bank.recon.view', { legalEntityId: r.legalEntityId }) || !canWorkBank(ctx.actor, r.legalEntityId)) return err('FORBIDDEN');
    const search = (await getSettings()).thresholds.cardReconSearchDays;
    const to = new Date(`${weekEndOf(parsed.data.weekStart)}T00:00:00Z`); to.setUTCDate(to.getUTCDate() + search);
    const rows = await tx.select().from(bankLines).where(and(eq(bankLines.legalEntityId, r.legalEntityId), eq(bankLines.direction, 'in'),
      sql`${bankLines.date} >= ${parsed.data.weekStart} and ${bankLines.date} <= ${to.toISOString().slice(0, 10)}`,
      sql`(select d.status from bank_line_decisions d where d.line_id = ${bankLines.id} order by d.id desc limit 1) in ('suggested', 'to_sort', 'possible_duplicate')`)).orderBy(bankLines.date, bankLines.id);
    const hit = (text: string | null) => r.matchWords.some((w) => w && (text ?? '').toLowerCase().includes(w.toLowerCase()));
    return ok(rows.map((l) => ({ id: l.id, date: l.date, amount: l.amount, counterparty: l.counterpartyName, purpose: l.purpose, suggested: hit(l.purpose) || hit(l.counterpartyName) })));
  }));
}

/** Команда: сверка объекта за неделю (только гл. бухгалтер и учредитель). Повтор ключа — тот же результат; пересверка — новая ревизия, прежние строки остаются. */
export async function reconcileWeek(ctx: Ctx, input: ReconcileInput): Promise<Result<ReconcileResult>> {
  const parsed = reconcileSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const a = parsed.data;
  if (!can(ctx.actor, 'bank.recon.run')) return err('FORBIDDEN');
  return catchFailure(() => withTx(async (tx) => {
    const [again] = await tx.select().from(cardReconciliations).where(and(eq(cardReconciliations.createdBy, ctx.actor.userId), eq(cardReconciliations.idempotencyKey, a.idempotencyKey)));
    if (again) return ok<ReconcileResult>({ id: again.id, revision: again.revision, expectedGross: again.expectedGross, commission: again.commission, received: again.received, diff: again.diff, withinTolerance: again.withinTolerance === 1, replayed: true });
    const r = await resolveSubject(tx, a.subject);
    await assertPeriodOpen(tx, 'bank_week', 'all', a.weekStart);
    const prev = await lastRevision(tx, r.key, a.weekStart);
    const accountId = await accountFor(tx, r);
    const settings = await getSettings();
    const searchTo = new Date(`${weekEndOf(a.weekStart)}T00:00:00Z`); searchTo.setUTCDate(searchTo.getUTCDate() + settings.thresholds.cardReconSearchDays);
    const placeId = await ensurePlace(tx, r.place, ctx.now);
    const bankPlace = await ensurePlace(tx, { kind: 'bank_account', refId: accountId, legalEntityId: r.legalEntityId }, ctx.now);
    let added = 0;
    const touched = new Set<Id>();
    for (const lineId of new Set(a.lineIds)) {
      const line = await loadLine(tx, lineId);
      const last = line ? await lastDecision(tx, line.id) : null;
      if (!line || line.legalEntityId !== r.legalEntityId || line.direction !== 'in' || line.date < a.weekStart || line.date > searchTo.toISOString().slice(0, 10)
        || !last || !OPEN_STATUSES.includes(last.status)) return err('VALIDATION', 'bank.err.recon.line', { meta: { lineId } });
      await writeDecision(tx, ctx, line, { status: 'excluded', links: { noPost: true }, note: `cardRecon:${r.key}:${a.weekStart}` });
      await postMoneyMovements(tx, { now: ctx.now }, { source: { kind: 'bank_line', id: line.id }, revision: 1, allowOverdraft: true, lines: [
        { placeId, amountDelta: -line.amount, flow: 'transfer', legalEntityId: r.legalEntityId }, { placeId: bankPlace, amountDelta: line.amount, flow: 'transfer', legalEntityId: r.legalEntityId }] });
      added += line.amount; touched.add(line.bankAccountId);
    }
    const expected = await expectedFor(tx, r.ref, a.weekStart);
    const received = (prev?.received ?? 0) + added;
    const diff = received - (expected.gross - expected.commission);
    const within = isWithinTolerance(diff, expected.gross - expected.commission, { pct: settings.thresholds.cardReconTolerancePct, abs: settings.thresholds.cardReconToleranceAbs });
    const revision = (prev?.revision ?? 0) + 1;
    const [row] = await tx.insert(cardReconciliations).values({ subjectKey: r.key, kind: a.subject.kind, legalEntityId: r.legalEntityId, locationId: r.locationId, weekStart: a.weekStart, revision,
      expectedGross: expected.gross, commission: expected.commission, received, diff, withinTolerance: within ? 1 : 0, lineIds: [...(prev?.lineIds ?? []), ...new Set(a.lineIds)],
      idempotencyKey: a.idempotencyKey, createdBy: ctx.actor.userId, createdAt: ctx.now }).returning({ id: cardReconciliations.id });
    const dedupeKey = `card_recon_mismatch:${r.key.split(':')[1]}:${a.weekStart}`;
    if (within) await autoClose(tx, { dedupeKey, reasonKey: 'bank.alert.reconWithin', at: ctx.now });
    else await raise(tx, { type: 'card_recon_mismatch', dedupeKey, at: ctx.now, locationId: r.locationId,
      data: { subject: r.label, week: `${a.weekStart} — ${weekEndOf(a.weekStart)}`, expected: expected.gross - expected.commission, received, diff } });
    for (const id of touched) await recheckAccountBalances(tx, ctx, id);
    return ok<ReconcileResult>({ id: row.id, revision, expectedGross: expected.gross, commission: expected.commission, received, diff, withinTolerance: within, replayed: false });
  }));
}
