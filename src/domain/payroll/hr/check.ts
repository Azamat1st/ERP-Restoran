// Фоновая проверка кадровых сроков (M-87, M-99, M-101): уведомление в МВД, оплата и конец патента, конец договора. Пороги — из настроек.
import { and, asc, eq } from 'drizzle-orm';
import { contractPeriods, employees, hrDocuments } from '@/db/schema';
import { raise } from '@/domain/alerts';
import { getSettings } from '@/domain/catalog';
import type { Tx } from '@/domain/platform';
import { localDateIn } from '@/domain/platform';
import type { SysCtx } from '@/domain/platform/types';
import { isForeignCitizenship } from '../shared';
import { addDays } from './dates';
import { hrAlertKey, mvdAlertKey, type HrDueKind } from './keys';
import { mvdDeadlineOf } from './mvd';

/** Один проход: поднимает недостающие тревоги, возвращает сколько новых. Повтор того же срока дубля не даёт (ключ тревоги). */
export async function runHrDocumentsCheck(tx: Tx, sys: SysCtx): Promise<number> {
  const settings = await getSettings();
  const today = localDateIn(sys.now, settings.timezone);
  const { hrPatentPayDays, hrExpiryDays } = settings.thresholds;
  const people = await tx.select().from(employees).where(eq(employees.status, 'active'));
  let raised = 0;
  const dueSoon = async (e: (typeof people)[number], docId: string, kind: HrDueKind, date: string, daysBefore: number) => {
    if (today < addDays(date, -daysBefore)) return;
    const r = await raise(tx, { type: 'hr_document_due', dedupeKey: hrAlertKey(docId, kind, date), at: sys.now, locationId: null,
      data: { employee: e.fullName, employeeId: e.id, legalEntityId: e.employerLegalEntityId, kind, date } });
    if (r.created) raised += 1;
  };
  for (const e of people) {
    const deadline = await mvdDeadlineOf(e);
    if (deadline && !e.mvdNotifiedOn && today > deadline) {
      const r = await raise(tx, { type: 'mvd_notice_overdue', dedupeKey: mvdAlertKey(e.id), at: sys.now, locationId: null,
        data: { employee: e.fullName, employeeId: e.id, legalEntityId: e.employerLegalEntityId, date: deadline } });
      if (r.created) raised += 1;
    }
    if (isForeignCitizenship(e.citizenship) || e.employment === 'official') {
      const docs = await tx.select().from(hrDocuments).where(eq(hrDocuments.employeeId, e.id));
      for (const d of docs.filter((x) => x.kind === 'patent')) {
        if (d.patentPayDue) await dueSoon(e, d.id, 'patent_pay', d.patentPayDue, hrPatentPayDays);
        if (d.validTo) await dueSoon(e, d.id, 'patent_end', d.validTo, hrExpiryDays);
      }
      for (const d of docs.filter((x) => x.kind === 'contract')) {
        const [last] = (await tx.select().from(contractPeriods).where(and(eq(contractPeriods.hrDocumentId, d.id))).orderBy(asc(contractPeriods.fromDate))).slice(-1);
        if (last?.toDate) await dueSoon(e, d.id, 'contract_end', last.toDate, hrExpiryDays);
      }
    }
  }
  return raised;
}
