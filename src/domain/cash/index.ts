// cash: смена и ежедневный отчёт точки — слепой пересчёт, выручка по ККТ, терминалам и агрегаторам, расходы, авансы, движения кассы,
// излишек и недостача, «Что осталось заполнить». Браузерный код импортирует только './types'.
export * from './types';
export { closingDiff, computeGaps, expectedClosing, type GapInput } from './formula';
export { confirmAdvancePin, markShiftNotWorked, openShift, saveShiftDraft, type OpenShiftResult } from './shift';
export { countShiftClose, submitShift, type CloseCountResult, type SubmitShiftResult } from './close';
export { reviseDayTotal, submitDayTotal, type DayTotalResult } from './dayTotal';
export { entryModeOf, POINT_TYPES } from './shared';
export { submitShiftWithPhotos, type ShiftOfflineInput, type ShiftPhotoUpload } from './offline';
export { decideShortage, decideShortageInternal, type ShortageDecision } from './shortage';
export { getDailyReport, getShiftForm, type DailyReportCard, type ShiftFormData, type ShiftState } from './read';
export { addDays, reportDeadline } from './dates';
export { reportDueRows } from './register';
export { revenueSql, reportStatusSql } from './sql';
export * from './transfers';
export * from './control';
export { closeDailyReports } from './closeWeek';
export { canSeeShiftFile, shiftFileRefSql } from './fileAccess';
