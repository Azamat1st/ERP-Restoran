import type { Money } from './types';

/** Пороги проверок (§16). Хранятся в settings.thresholds; меняет админ. */
export type Thresholds = {
  priceGrowthGoodsPct: number;
  priceGrowthGoodsWindowDays: number;
  priceGrowthMeatPct: number;
  priceGrowthMeatWindowDays: number;
  priceSanityFactor: number;
  overTaskPct: number;
  duplicateWindowDays: number;
  duplicateNoNumberDays: number;
  receiveDeadlineHours: number;
  toleranceMeatSupplierPct: number;
  toleranceMeatInternalPct: number;
  toleranceWeightedPct: number;
  receiptTotalTolerancePerLine: Money;
  photoTimeWindowMinutes: number;
  ownCancelWindowHours: number;
  clockSkewFlagMinutes: number;
  /** Допуск отхода разделки сверх нормы, п. п. (третий круг, R06). */
  cuttingWasteTolerancePct: number;
  // второй круг (M.3.7): деньги — целые копейки
  cashDiscrepancyCommentMax: Money;
  reportDeadlineMinutes: number;
  receiptPhotoMin: Money;
  discountNormPct: number;
  managerCashLimit: Money;
  managerHandoverDays: number;
  managerExpenseMax: Money;
  mainCashIssueApprovalMin: Money;
  founderPayoutBothMin: Money;
  cardReconTolerancePct: number;
  cardReconToleranceAbs: Money;
  cardReconSearchDays: number;
  statementGraceDays: number;
  statementStaleDays: number;
  otherIncomeTolerancePct: number;
  paymentRequestFounderMin: Money;
  advanceIssueFounderMin: Money;
  advanceDefaultLimit: Money;
  advanceReportHours: number;
  prepaymentCloseDays: number;
  payrollAdvanceWarnPct: number;
  timesheetCloseDay: number;
  payrollAdjustFounderMin: Money;
  officialOffsetMaxPct: number;
  defaultNormDays: number;
  hrPatentPayDays: number;
  hrExpiryDays: number;
  mvdNoticeWorkDays: number;
  revenueBelowPlanPct: number;
  revenueVsWeekPct: number;
  cashShareDevPts: number;
  fotTargetPct: number;
  productsTargetPct: number;
  minReserve: Money;
  alertEscalationHours: number;
};

/** Группы порогов на экране настроек (M.3.7); `goods` — пороги первого круга. */
export const THRESHOLD_GROUPS = ['goods', 'cash', 'bank', 'purchasing_debts', 'payroll', 'founders'] as const;
export type ThresholdGroup = (typeof THRESHOLD_GROUPS)[number];
export const THRESHOLD_GROUP_KEYS: Record<ThresholdGroup, readonly (keyof Thresholds)[]> = {
  goods: ['priceGrowthGoodsPct', 'priceGrowthGoodsWindowDays', 'priceGrowthMeatPct', 'priceGrowthMeatWindowDays', 'priceSanityFactor',
    'overTaskPct', 'duplicateWindowDays', 'duplicateNoNumberDays', 'receiveDeadlineHours', 'toleranceMeatSupplierPct',
    'toleranceMeatInternalPct', 'toleranceWeightedPct', 'receiptTotalTolerancePerLine', 'photoTimeWindowMinutes',
    'ownCancelWindowHours', 'clockSkewFlagMinutes', 'cuttingWasteTolerancePct'],
  cash: ['cashDiscrepancyCommentMax', 'reportDeadlineMinutes', 'receiptPhotoMin', 'discountNormPct', 'managerCashLimit',
    'managerHandoverDays', 'managerExpenseMax', 'mainCashIssueApprovalMin', 'founderPayoutBothMin'],
  bank: ['cardReconTolerancePct', 'cardReconToleranceAbs', 'cardReconSearchDays', 'statementGraceDays', 'statementStaleDays',
    'otherIncomeTolerancePct'],
  purchasing_debts: ['paymentRequestFounderMin', 'advanceIssueFounderMin', 'advanceDefaultLimit', 'advanceReportHours', 'prepaymentCloseDays'],
  payroll: ['payrollAdvanceWarnPct', 'timesheetCloseDay', 'payrollAdjustFounderMin', 'officialOffsetMaxPct', 'defaultNormDays',
    'hrPatentPayDays', 'hrExpiryDays', 'mvdNoticeWorkDays'],
  founders: ['revenueBelowPlanPct', 'revenueVsWeekPct', 'cashShareDevPts', 'fotTargetPct', 'productsTargetPct', 'minReserve',
    'alertEscalationHours'],
};
/** Пороги, заданные в копейках: на экране рубли, наружу копейки. */
export const MONEY_THRESHOLDS: readonly (keyof Thresholds)[] = ['receiptTotalTolerancePerLine', 'cashDiscrepancyCommentMax', 'receiptPhotoMin',
  'managerCashLimit', 'managerExpenseMax', 'mainCashIssueApprovalMin', 'founderPayoutBothMin', 'cardReconToleranceAbs',
  'paymentRequestFounderMin', 'advanceIssueFounderMin', 'advanceDefaultLimit', 'payrollAdjustFounderMin', 'minReserve'];

/** Значения по умолчанию §16 (первый запуск и тесты). */
export const DEFAULT_THRESHOLDS: Thresholds = {
  priceGrowthGoodsPct: 3,
  priceGrowthGoodsWindowDays: 30,
  priceGrowthMeatPct: 1,
  priceGrowthMeatWindowDays: 7,
  priceSanityFactor: 10,
  overTaskPct: 10,
  duplicateWindowDays: 365,
  duplicateNoNumberDays: 1,
  receiveDeadlineHours: 24,
  toleranceMeatSupplierPct: 1,
  toleranceMeatInternalPct: 0.5,
  toleranceWeightedPct: 1,
  receiptTotalTolerancePerLine: 100, // 1 ₽ в копейках
  photoTimeWindowMinutes: 10,
  ownCancelWindowHours: 2,
  clockSkewFlagMinutes: 5,
  cuttingWasteTolerancePct: 2, // заготовка: допуска заказчика нет (спецификация, «Открытые места»)
  cashDiscrepancyCommentMax: 20_000, // 200 ₽
  reportDeadlineMinutes: 600, // 10:00 следующего дня
  receiptPhotoMin: 100_000, // 1 000 ₽
  discountNormPct: 0, // каждая скидка строкой
  managerCashLimit: 70_000_000, // 700 000 ₽
  managerHandoverDays: 7,
  managerExpenseMax: 10_000_000, // 100 000 ₽; 0 — запрет (заглушка до ответа на ТЗ:441)
  mainCashIssueApprovalMin: 10_000_000,
  founderPayoutBothMin: 30_000_000,
  cardReconTolerancePct: 0.5,
  cardReconToleranceAbs: 50_000, // 500 ₽
  cardReconSearchDays: 3,
  statementGraceDays: 2,
  statementStaleDays: 7,
  otherIncomeTolerancePct: 10,
  paymentRequestFounderMin: 10_000_000,
  advanceIssueFounderMin: 10_000_000,
  advanceDefaultLimit: 10_000_000, // заглушка: ТЗ:182 не задаёт
  advanceReportHours: 24,
  prepaymentCloseDays: 3,
  payrollAdvanceWarnPct: 50,
  timesheetCloseDay: 3,
  payrollAdjustFounderMin: 1_000_000, // 10 000 ₽, заглушка
  officialOffsetMaxPct: 20,
  defaultNormDays: 22,
  hrPatentPayDays: 10,
  hrExpiryDays: 30,
  mvdNoticeWorkDays: 3,
  revenueBelowPlanPct: 10,
  revenueVsWeekPct: 5,
  cashShareDevPts: 5,
  fotTargetPct: 28,
  productsTargetPct: 35,
  minReserve: 200_000_000, // 2 000 000 ₽
  alertEscalationHours: 48,
};

/** Пояс бизнеса по умолчанию: поле на /setup и запасной пояс до первого запуска (R54, решение 10.1). */
export const DEFAULT_TIMEZONE = 'Europe/Moscow';

/** Валюта по умолчанию — ₽ с досок клиента; подтверждается при первом запуске (§5). */
export const DEFAULT_CURRENCY = { code: 'RUB', symbol: '₽' } as const;
