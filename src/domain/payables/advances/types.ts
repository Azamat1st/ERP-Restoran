// Типы подотчёта закупщика. Только типы: файл безопасен для браузерного кода.
import type { Id, IsoDateTime, Money } from '@/domain/platform/types';

export type AdvanceStatus = 'issued' | 'received' | 'reported' | 'checked' | 'closed';

/** «В подотчёте» закупщика: сумма выдачи, закуплено, возвращено и остаток (остаток < 0 — компания должна закупщику). */
export type MyAdvance = {
  advanceId: Id; status: AdvanceStatus; issued: Money; spent: Money; returned: Money; balance: Money; limit: Money;
  /** Срок отчёта: до этого момента закупщик отчитывается, гл. бухгалтер проверяет. Нет, пока не «Получил». */
  dueAt: IsoDateTime | null; asOf: IsoDateTime;
  /** Выдача утверждена, ждёт «Получил»; пока нет — подотчёта на руках нет. */
  awaitingReceive: boolean;
  /** Закупщик вернул деньги, гл. бухгалтер ещё не принял. */
  returnPending: boolean;
};

/** То, что закупщик видит без сети: остаток из bootstrap с меткой времени. */
export type AdvanceSnapshot = { balance: Money; limit: Money; asOf: IsoDateTime } | null;
