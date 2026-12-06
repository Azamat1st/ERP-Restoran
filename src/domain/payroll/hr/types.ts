// Кадровые документы: типы для веба. Браузерный код импортирует только этот файл.
export const HR_DOC_KINDS = ['passport', 'patent', 'migration_card', 'contract'] as const;
export type HrDocKind = (typeof HR_DOC_KINDS)[number];
export const CONTRACT_PERIOD_KINDS = ['start', 'extension'] as const;
export type ContractPeriodKind = (typeof CONTRACT_PERIOD_KINDS)[number];

/** Что человеку можно в кадровом блоке карточки: управляющий только загружает, бухгалтеры видят и ведут даты. */
export type HrAccess = { canUpload: boolean; canView: boolean; canEdit: boolean; isForeign: boolean };

export type HrDocumentRow = { id: string; kind: HrDocKind; fileId: string | null; mimeType: string | null; consentGiven: boolean; validTo: string | null;
  patentPayDue: string | null; patentRegion: string | null; createdAt: Date };
export type ContractPeriodRow = { id: string; kind: ContractPeriodKind; fromDate: string; toDate: string | null; createdAt: Date };
export type HrOverview = { documents: HrDocumentRow[]; contractId: string | null; periods: ContractPeriodRow[]; mvdNotifiedOn: string | null; mvdDeadline: string | null };
