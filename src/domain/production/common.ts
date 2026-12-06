// Общее для команд production: схемы полей и отказ VALIDATION. Своё, а не из внутренних файлов movement (границы модулей).
import { z } from 'zod';
import { err, ERROR_MESSAGE_KEYS } from '@/domain/platform';
import type { Result } from '@/domain/platform/types';

export const uuid = z.uuid('errors.field.invalid');
export const isoTime = z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'errors.field.invalid');
/** Количество строки: положительное, не больше 100 000 в базовой единице. */
export const QTY_INPUT_MAX = 100_000;
export const qtySchema = z.number('errors.field.number').finite().positive('errors.field.zero').max(QTY_INPUT_MAX, 'errors.field.tooLarge');
/** Единица ввода: пусто — базовая; иначе базовая или имя упаковки товара (проверяет перевод `baseQty`). */
export const unitSchema = z.string().max(60).nullish().transform((v) => v ?? null);
export const EPS = 0.0005;
export const round3 = (v: number) => Math.round(v * 1000) / 1000;
export const invalid = (fields: Record<string, string>, meta?: Record<string, unknown>): Result<never> =>
  err('VALIDATION', ERROR_MESSAGE_KEYS.VALIDATION, { fields, ...(meta ? { meta } : {}) });
