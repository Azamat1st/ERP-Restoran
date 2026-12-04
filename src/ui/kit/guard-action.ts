import 'server-only';
import { randomBytes } from 'node:crypto';
import { unstable_rethrow } from 'next/navigation';
import { logger } from '@/domain/platform/logger';
import type { Result } from '@/domain/platform/types';
import type { ActionResponse } from './submit';

const REQUEST_ID_BYTES = 3;

/**
 * Обёртка server action: ошибки домена уходят как Result, поломка (исключение) пишется в лог с id
 * и возвращается как { crash: { requestId } } — экран покажет «Что-то пошло не так (код …)».
 */
export async function guardAction<T>(action: string, run: () => Promise<Result<T>>): Promise<ActionResponse<T>> {
  try {
    return await run();
  } catch (error) {
    unstable_rethrow(error);
    const requestId = randomBytes(REQUEST_ID_BYTES).toString('hex').toUpperCase();
    logger.error('action.crash', { requestId, action, error });
    return { ok: false, crash: { requestId } };
  }
}
