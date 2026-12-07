// Типы банка. Только типы и константы: безопасно для браузерного кода.
import type { BankDirection } from '@/db/schema/bank';
import type { MoneyFlow } from '@/domain/money/types';

export type ParsedLine = {
  date: string; docNumber: string | null; direction: BankDirection; amount: number;
  name: string | null; inn: string | null; account: string | null; purpose: string | null;
};
export type ParsedStatement = {
  accountNumber: string; periodFrom: string; periodTo: string;
  opening: number | null; totalIn: number | null; totalOut: number | null; closing: number | null;
  lines: ParsedLine[];
};
export const STATEMENT_FORMATS = ['1c', 'xlsx', 'table'] as const;
/** Предел строк выписки xlsx и таблицы CSV/TSV. */
export const MAX_STATEMENT_ROWS = 20_000;
export type StatementFormat = (typeof STATEMENT_FORMATS)[number];

/** Виды, которыми бухгалтер разносит строку: что уходит со счёта и что приходит. */
export const OUT_FLOWS = ['expense', 'debt_payment', 'salary_advance', 'salary_payout', 'founder_payout', 'tax_payroll', 'tax_other', 'bank_fee', 'transfer'] as const satisfies readonly MoneyFlow[];
export const IN_FLOWS = ['other_income', 'founder_deposit', 'salom_payment'] as const satisfies readonly MoneyFlow[];
/** Виды, которые правило может провести само: им не нужны связи с заявкой, поставщиком или сотрудником. */
export const RULE_FLOWS = ['expense', 'tax_payroll', 'tax_other', 'bank_fee', 'other_income', 'founder_payout', 'founder_deposit', 'salom_payment'] as const satisfies readonly MoneyFlow[];
/** Платёж без заявки не тревожит (M-58): налоги, зарплатный реестр, аванс с карты, переводы, комиссии. */
export const NO_REQUEST_FLOWS: readonly MoneyFlow[] = ['tax_payroll', 'tax_other', 'salary_payout', 'salary_advance', 'transfer', 'bank_fee', 'salom_payment', 'founder_deposit', 'other_income'];
export type { BankLineStatus } from '@/db/schema';
