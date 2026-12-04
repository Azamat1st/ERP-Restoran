import { z } from 'zod';
import { err, type Tx } from '@/domain/platform';
import type { Result } from '@/domain/platform/types';
import { displayName } from './normalize';

export const forbidden = () => err('FORBIDDEN');
export const fieldError = (field: string, messageKey: string): Result<never> => err('VALIDATION', 'errors.validation', { fields: { [field]: messageKey } });
export const uuid = z.uuid('errors.field.invalid');
export const idempotencyKeySchema = z.string().min(1).max(100);
export const nameSchema = (max: number) =>
  z.string().transform(displayName).pipe(z.string().min(1, 'errors.field.required').max(max, 'catalog.nameTooLong'));
export const optionalText = (max: number) =>
  z.string().max(max, 'errors.field.invalid').nullable().optional().transform((v) => (v ? v.trim() || null : (v ?? null)));
export type { Tx };
