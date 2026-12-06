// Допуск сверки: расхождение вне допуска, если больше доли ожидаемого ИЛИ больше суммы (строгое прочтение ТЗ «0,5% или 500 ₽»).
export type Tolerance = { pct: number; abs: number };

export function isWithinTolerance(diff: number, expectedNet: number, tolerance: Tolerance): boolean {
  const gap = Math.abs(diff);
  return !(gap > tolerance.abs || gap * 100 > tolerance.pct * Math.abs(expectedNet));
}
