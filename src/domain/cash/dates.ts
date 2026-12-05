// Календарные помощники смены: сдвиг даты и срок сдачи отчёта по поясу бизнеса. Время берётся только из аргументов.
import { localDateTimeIn } from '@/domain/platform';
import type { LocalDate } from '@/domain/platform/types';

const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 86_400_000;

/** Календарная дата со сдвигом на `days` суток (без пояса: даты бизнеса — строки). */
export function addDays(date: LocalDate, days: number): LocalDate {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * MS_PER_DAY).toISOString().slice(0, 10);
}

/** Крайний срок сдачи отчёта за дату: `deadlineMinutes` от местной полуночи следующего дня (в настройках 600 = 10:00). */
export function reportDeadline(businessDate: LocalDate, timezone: string, deadlineMinutes: number): Date {
  const nextMidnightUtc = Date.parse(`${addDays(businessDate, 1)}T00:00:00Z`);
  // смещение пояса на эту дату: местное «часы:минуты» полуночи UTC минус сама полночь
  const offsetMs = Date.parse(`${localDateTimeIn(new Date(nextMidnightUtc), timezone)}Z`) - nextMidnightUtc;
  return new Date(nextMidnightUtc - offsetMs + deadlineMinutes * MS_PER_MINUTE);
}
