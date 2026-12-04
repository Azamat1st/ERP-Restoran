'use client';

import { useCallback, useState } from 'react';
import type { DomainError, Result } from '@/domain/platform/types';

/** Поломка на сервере (не ошибка домена): код — id записи в логе сервера. */
export type Crash = { ok: false; crash: { requestId: string } };
/** Что возвращает server action, обёрнутый в guardAction. */
export type ActionResponse<T> = Result<T> | Crash;

export type SubmitState<T> =
  | { kind: 'idle' }
  | { kind: 'sending' }
  | { kind: 'done'; data: T; replayed: boolean }
  | { kind: 'offline' }
  | { kind: 'crash'; code: string }
  | { kind: 'invalid'; error: DomainError };

/** Сколько ждать ответа сервера; дольше — «Нет связи — не отправлено», повтор с тем же ключом (§13 «Сбой»). */
export const SUBMIT_TIMEOUT_MS = 20_000;

export class SubmitTimeoutError extends Error {
  constructor() {
    super('Сервер не ответил вовремя');
    this.name = 'SubmitTimeoutError';
  }
}

/** Ответ или SubmitTimeoutError, если его нет за ms. */
export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new SubmitTimeoutError()), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// Сообщения fetch при обрыве сети: Chrome, Safari, Firefox, Node.
const FETCH_NETWORK_ERROR = /failed to fetch|load failed|networkerror when attempting to fetch|network request failed|fetch failed/i;

/** offline — только нет сети по браузеру, сетевая ошибка fetch или нет ответа вовремя; прочие ошибки — поломка с кодом. */
export function isNetworkFailure(error: unknown): boolean {
  if (error instanceof SubmitTimeoutError) return true;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  return error instanceof TypeError && FETCH_NETWORK_ERROR.test(error.message);
}

/**
 * Отправка формы (история 98): ключ идемпотентности создаётся, когда форма открылась, и не меняется при повторе;
 * поля формы хук не трогает. Нет сети → state.offline и retry() с тем же ключом.
 */
export function useSubmit<T>(
  send: (idempotencyKey: string) => Promise<ActionResponse<T>>,
  options: { idempotencyKey?: string; onDone?: (data: T) => void; timeoutMs?: number } = {},
) {
  const { idempotencyKey: givenKey, onDone, timeoutMs = SUBMIT_TIMEOUT_MS } = options;
  const [idempotencyKey] = useState(() => givenKey ?? crypto.randomUUID());
  const [state, setState] = useState<SubmitState<T>>({ kind: 'idle' });

  const submit = useCallback(async () => {
    setState({ kind: 'sending' });
    try {
      const response = await withTimeout(send(idempotencyKey), timeoutMs);
      if ('crash' in response) return setState({ kind: 'crash', code: response.crash.requestId });
      if (!response.ok) return setState({ kind: 'invalid', error: response.error });
      setState({ kind: 'done', data: response.data, replayed: response.replayed === true });
      onDone?.(response.data);
    } catch (error) {
      if (isNetworkFailure(error)) return setState({ kind: 'offline' });
      setState({ kind: 'crash', code: (error as { digest?: string }).digest ?? 'CLIENT' });
    }
  }, [send, idempotencyKey, onDone, timeoutMs]);

  const fieldError = (field: string): string | null =>
    state.kind === 'invalid' ? (state.error.fields?.[field] ?? null) : null;

  return { idempotencyKey, state, submit, retry: submit, fieldError };
}
