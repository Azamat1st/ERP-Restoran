// Типы подотчёта закупщика. Только типы: файл безопасен для браузерного кода.
import type { Id, IsoDateTime, Money } from '@/domain/platform/types';

export type AdvanceStatus = 'issued' | 'received' | 'reported' | 'checked' | 'closed';

/** Куда вернуть остаток: туда, откуда выдали (R34). */
export type AdvanceReturnTo = { kind: 'main_cash' } | { kind: 'bank_account'; name: string };

/**
 * «В подотчёте» закупщика. issued / spent / returned / remaining — сводка по этой выдаче (по связям, решение 6 части C);
 * balance — остаток места «подотчёт» (денежная правда; < 0 — компания должна закупщику); purchases — закупок, привязанных к выдаче.
 */
export type MyAdvance = {
  /** amount — сумма выдачи: до «Получил» по связям ещё ничего не выдано (issued = 0), а закупщику показывают, сколько ему выдают. */
  advanceId: Id; status: AdvanceStatus; amount: Money; issued: Money; spent: Money; returned: Money; remaining: Money; purchases: number; balance: Money; limit: Money;
  returnTo: AdvanceReturnTo;
  /** Срок отчёта: до этого момента закупщик отчитывается, гл. бухгалтер проверяет. Нет, пока не «Получил». */
  dueAt: IsoDateTime | null; asOf: IsoDateTime;
  /** Выдача утверждена, ждёт «Получил»; пока нет — подотчёта на руках нет. */
  awaitingReceive: boolean;
  /** Закупщик вернул деньги, гл. бухгалтер ещё не принял. */
  returnPending: boolean;
};

/** То, что закупщик видит без сети: остаток из bootstrap с меткой времени. */
export type AdvanceSnapshot = { balance: Money; limit: Money; asOf: IsoDateTime } | null;

/** Строка «Оплачено из подотчёта от …» карточки закупки: выдача, к которой привязана закупка, или «Не привязана к выдаче». */
export type PurchaseAdvance = { kind: 'linked'; advanceId: Id; issuedAt: IsoDateTime } | { kind: 'unlinked' };
