// Типы справочников денег (M.3.2). Только константы и типы: файл безопасно импортировать из браузерного кода.

export const SHIFT_MODES = ['single', 'day_night'] as const;
export type ShiftMode = (typeof SHIFT_MODES)[number];

export const SUPPLIER_KINDS = ['regular', 'market', 'service'] as const;
export type SupplierKind = (typeof SUPPLIER_KINDS)[number];

export const INCOME_RECURRENCES = ['none', 'monthly'] as const;
export type IncomeRecurrence = (typeof INCOME_RECURRENCES)[number];

/** Виды справочников, которые можно отключить («Не работает»). */
export const REF_KINDS = [
  'legal_entity', 'bank_account', 'cash_register', 'terminal', 'aggregator', 'expense_article', 'income_article', 'expense_template',
] as const;
export type RefKind = (typeof REF_KINDS)[number];

/** Системные статьи (M-6): есть сразу, не отключаются, не переименовываются. Названия — данные заказчика (ТЗ), подписи на uz — в словаре. */
export const SYSTEM_EXPENSE_ARTICLES = [
  { code: 'dishes', name: 'Посуда' },
  { code: 'dish_breakage', name: 'Бой посуды' },
  { code: 'cash_shortage', name: 'Недостача кассы' },
  { code: 'acquiring', name: 'Эквайринг' },
  { code: 'aggregator_commission', name: 'Комиссия агрегаторов' },
  { code: 'bank_fees', name: 'Банковские комиссии' },
  { code: 'tax_payroll', name: 'Налоги ИП: с ФОТ' },
  { code: 'tax_other', name: 'Налоги ИП: прочие' },
] as const;
export const SYSTEM_INCOME_ARTICLES = [
  { code: 'cash_surplus', name: 'Излишки кассы', isRent: false, recurrence: 'none' },
  { code: 'rent_income', name: 'Аренда (доход)', isRent: true, recurrence: 'monthly' },
] as const;
export type SystemArticleCode = (typeof SYSTEM_EXPENSE_ARTICLES)[number]['code'] | (typeof SYSTEM_INCOME_ARTICLES)[number]['code'];
