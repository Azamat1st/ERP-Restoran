// payroll/hr: кадровые документы, трудовой договор по периодам, уведомление в МВД, проверка сроков. Браузерный код — только './types'.
export * from './types';
export { addDays, addWorkDays } from './dates';
export { hrAlertKey, mvdAlertKey } from './keys';
export { getHrAccess, getHrOverview, savePatentDetails, uploadHrDocument, type PatentDetailsInput, type UploadHrDocumentInput } from './documents';
export { addContractPeriod, type ContractPeriodInput } from './contract';
export { applyMvdMark, markMvdNotice, mvdDeadlineOf } from './mvd';
export { runHrDocumentsCheck } from './check';
