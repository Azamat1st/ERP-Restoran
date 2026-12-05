// Общее для сборки и отгрузки на телефоне: перевод поля количества в базовую единицу, сводка «Вы берёте: …», разбор ответа ship.
import type { CarrierInput, OverdraftLine, ShipResult } from '@/domain/movement/types';
import type { BaseUnit, DomainError, Result } from '@/domain/platform/types';
import { parseDecimal } from '@/ui/kit/numbers';
import type { QtyInputValue, QtyProduct } from '@/ui/kit/QtyInput';
import type { ActionResponse } from '@/ui/kit/submit';

export const EPS = 0.0005;

/** Количество поля в базовой единице (упаковка × коэффициент); пусто или неразборчиво — 0. */
export function baseQtyOf(product: QtyProduct, value: QtyInputValue): number {
  const n = parseDecimal(value.text) ?? 0;
  const factor = value.unit ? (product.packUnits.find((u) => u.name === value.unit)?.factor ?? 1) : 1;
  return Math.round(n * factor * 1000) / 1000;
}

export type SummaryLine = { name: string; qty: number; unit: BaseUnit };

/** «Рис 10 кг, Вода 12 шт» — то, что работник видит на экране PIN. */
export function linesSummary(lines: SummaryLine[], fmt: (qty: number) => string, unitLabel: (u: BaseUnit) => string): string {
  return lines.filter((l) => l.qty > EPS).map((l) => `${l.name} ${fmt(l.qty)} ${unitLabel(l.unit)}`).join(', ');
}

/** Перерасход из ответа ship: VALIDATION с meta.overdraft. */
export function overdraftOf(error: DomainError): OverdraftLine[] | null {
  const over = error.meta?.overdraft;
  return error.code === 'VALIDATION' && Array.isArray(over) ? (over as OverdraftLine[]) : null;
}

/** Отправка шага «Кто везёт»: перевозчик → ответ server action (ключ повтора держит родитель). */
export type SendShip = (carrier: CarrierInput) => Promise<ActionResponse<ShipResult>>;

/** Ответ action → Result для PinPad; сбой сервера — исключение с кодом, PinPad покажет «Что-то пошло не так (код …)». */
export function toResult<T>(response: ActionResponse<T>): Result<T> {
  if ('crash' in response) throw Object.assign(new Error('crash'), { digest: response.crash.requestId });
  return response;
}
