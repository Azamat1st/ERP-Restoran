// Типы модуля feedback («Границы» → feedback): предложения по интерфейсу от сотрудников и работников.
import type { Id, IsoDateTime, Role } from '@/domain/platform/types';
import { SUGGESTION_STATUSES } from '@/domain/platform/types';

export { SUGGESTION_STATUSES };
export type SuggestionStatus = (typeof SUGGESTION_STATUSES)[number];

export type SuggestionAuthor =
  | { kind: 'user'; userId: Id; name: string; role: Role; locationName: string | null }
  | { kind: 'worker'; workerId: Id; name: string; locationName: string; recordedBy: { userId: Id; name: string } };

export type SuggestionView = { id: Id; text: string; photoFileId: Id | null; screen: string; status: SuggestionStatus;
  reply: string | null; author: SuggestionAuthor;
  createdAt: IsoDateTime; statusChangedAt: IsoDateTime | null; statusChangedBy: string | null };

export type SuggestionFrom = { kind: 'self' } | { kind: 'worker'; workerId: Id; pin: string };

export type SubmitSuggestionInput = { idempotencyKey: string; text: string; photoFileId: Id | null; screen: string;
  from: SuggestionFrom; clientCreatedAt: IsoDateTime };

/** Длины по §13 и A01. */
export const SUGGESTION_TEXT_MAX = 2000;
export const SUGGESTION_REPLY_MAX = 500;

/** Кто записывает предложение от работника своей точки под его PIN: телефон склада и цеха (§4, матрица). Одно правило для домена и экрана. */
export const SUGGESTION_WORKER_RECORDER_ROLES: readonly Role[] = ['warehouse_receiver', 'cex_receiver'];
