// Единственное место в домене, где читается системное время (правило границ 6).
let fixed: Date | null = null;

export const clock = {
  now(): Date {
    return fixed ? new Date(fixed.getTime()) : new Date();
  },
  /** Подменяет время; только в тестах (Vitest). null — вернуть системное время. */
  set(d: Date | null): void {
    if (!process.env.VITEST) throw new Error('clock.set доступен только в тестах');
    fixed = d ? new Date(d.getTime()) : null;
  },
};
