// Ключи тревог кадровых сроков. Ключ несёт дату срока: новая дата («оплачен по», продление) — новый ключ, и тревога поднимется снова,
// а прежняя закрывается сама (повтор уже закрытого ключа новой тревоги не создаёт).
import type { Id } from '@/domain/platform/types';

export type HrDueKind = 'patent_pay' | 'patent_end' | 'contract_end';
export const hrAlertKey = (hrDocumentId: Id, kind: HrDueKind, date: string): string => `hr_document_due:${hrDocumentId}:${kind}:${date}`;
export const mvdAlertKey = (employeeId: Id): string => `mvd_notice_overdue:${employeeId}`;
