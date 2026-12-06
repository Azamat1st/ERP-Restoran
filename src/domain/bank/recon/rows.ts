// Экран «Сверки»: объекты сверки за неделю (терминалы, агрегаторы × ИП, инкассация точек с терминалами) с ожидаемым и последней сверкой.
import { desc, eq, inArray } from 'drizzle-orm';
import { cardReconciliations, deliveryAggregators, legalEntities } from '@/db/schema';
import { canWorkBank } from '../access';
import { listTerminals } from '@/domain/money';
import { err, ok, withTx } from '@/domain/platform';
import type { Ctx, Id, Result } from '@/domain/platform/types';
import { listLocations } from '@/domain/catalog';
import { expectedFor } from './expected';
import { isWeekStart } from './week';
import type { ReconcileSubjectInput } from './reconcile';

export type ReconRow = {
  key: string; kind: 'terminal' | 'aggregator' | 'encashment'; label: string; entity: string; legalEntityId: Id; subject: ReconcileSubjectInput;
  expectedGross: number; commission: number; received: number | null; diff: number | null; withinTolerance: boolean | null; revision: number | null;
};

export async function listReconRows(ctx: Ctx, input: { weekStart: string }): Promise<Result<ReconRow[]>> {
  if (!isWeekStart(input.weekStart)) return err('VALIDATION', 'bank.err.recon.weekStart');
  if (!canWorkBank(ctx.actor)) return err('FORBIDDEN');
  const [terminals, locs] = await Promise.all([listTerminals(ctx, { activeOnly: true }), listLocations(ctx, {})]);
  if (!terminals.ok) return terminals;
  const locName = (id: Id) => (locs.ok ? locs.data.find((l) => l.id === id)?.name : null) ?? '—';
  return withTx(async (tx) => {
    const entities = await tx.select({ id: legalEntities.id, name: legalEntities.name }).from(legalEntities).where(inArray(legalEntities.id, [...new Set(terminals.data.map((t) => t.legalEntityId))]));
    const entityName = (id: Id) => entities.find((e) => e.id === id)?.name ?? '—';
    const aggregators = await tx.select().from(deliveryAggregators).where(eq(deliveryAggregators.isActive, true)).orderBy(deliveryAggregators.name);
    const specs: Omit<ReconRow, 'expectedGross' | 'commission' | 'received' | 'diff' | 'withinTolerance' | 'revision'>[] = [];
    for (const t of terminals.data) specs.push({ key: `terminal:${t.id}`, kind: 'terminal', label: `${locName(t.locationId)} · ${t.reconCode ?? '—'}`, entity: entityName(t.legalEntityId), legalEntityId: t.legalEntityId, subject: { kind: 'terminal', terminalId: t.id } });
    const entityIds = [...new Set(terminals.data.map((t) => t.legalEntityId))];
    for (const a of aggregators) for (const le of entityIds) specs.push({ key: `aggregator:${a.id}:${le}`, kind: 'aggregator', label: a.name, entity: entityName(le), legalEntityId: le, subject: { kind: 'aggregator', aggregatorId: a.id, legalEntityId: le } });
    const seen = new Set<string>();
    for (const t of terminals.data) {
      const k = `encashment:${t.locationId}:${t.legalEntityId}`;
      if (seen.has(k)) continue;
      seen.add(k);
      specs.push({ key: k, kind: 'encashment', label: locName(t.locationId), entity: entityName(t.legalEntityId), legalEntityId: t.legalEntityId, subject: { kind: 'encashment', locationId: t.locationId, legalEntityId: t.legalEntityId } });
    }
    const past = await tx.select().from(cardReconciliations).where(eq(cardReconciliations.weekStart, input.weekStart)).orderBy(desc(cardReconciliations.revision));
    const rows: ReconRow[] = [];
    for (const s of specs) {
      const ref = s.subject.kind === 'terminal' ? { kind: 'terminal' as const, refId: s.subject.terminalId } : s.subject.kind === 'aggregator' ? { kind: 'aggregator' as const, refId: s.subject.aggregatorId }
        : { kind: 'encashment' as const, locationId: s.subject.locationId };
      const exp = await expectedFor(tx, ref, input.weekStart);
      const subjectKey = s.subject.kind === 'terminal' ? `terminal:${s.subject.terminalId}` : s.subject.kind === 'aggregator' ? `aggregator:${s.subject.aggregatorId}` : `encashment:${s.subject.locationId}`;
      const last = past.find((p) => p.subjectKey === subjectKey && p.legalEntityId === s.legalEntityId);
      if (exp.gross === 0 && exp.commission === 0 && !last) continue;
      rows.push({ ...s, expectedGross: exp.gross, commission: exp.commission, received: last?.received ?? null, diff: last?.diff ?? null, withinTolerance: last ? last.withinTolerance === 1 : null, revision: last?.revision ?? null });
    }
    return ok(rows);
  });
}
