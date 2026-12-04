'use server';

import { revalidatePath } from 'next/cache';
import { getSettings } from '@/domain/catalog';
import { setSuggestionStatus, SUGGESTION_WORKER_RECORDER_ROLES, submitSuggestion, type SubmitSuggestionInput, type SuggestionStatus } from '@/domain/feedback';
import { listWorkers } from '@/domain/identity';
import { err, ok } from '@/domain/platform';
import type { Id } from '@/domain/platform/types';
import { actionCtx, currentCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';

// Server actions «Adminga jo'natish» и списка предложений: только зовут команды feedback и возвращают их Result.

/** Данные панели: активные работники своей точки (если можно записать от работника) и часовой пояс для PinPad. Только читает сессию. */
export async function loadSuggestionFormAction() {
  return guardAction('feedback.form', async () => {
    const ctx = await currentCtx();
    if (!ctx) return err('UNAUTHENTICATED');
    const { timezone } = await getSettings();
    if (!SUGGESTION_WORKER_RECORDER_ROLES.includes(ctx.actor.role) || !ctx.actingLocationId) return ok({ workers: [], timeZone: timezone });
    const list = await listWorkers(ctx, { locationId: ctx.actingLocationId, active: true });
    if (!list.ok) return list;
    return ok({ workers: list.data.map((w) => ({ id: w.id, fullName: w.fullName })), timeZone: timezone });
  });
}

export async function submitSuggestionAction(input: SubmitSuggestionInput) {
  return guardAction('feedback.submit', async () => {
    const ctx = await actionCtx();
    if (!ctx.ok) return ctx;
    return submitSuggestion(ctx.data, input);
  });
}

export async function setSuggestionStatusAction(input: { id: Id; status: SuggestionStatus; reply: string | null }) {
  return guardAction('feedback.status', async () => {
    const ctx = await actionCtx();
    if (!ctx.ok) return ctx;
    const result = await setSuggestionStatus(ctx.data, input);
    if (result.ok) revalidatePath('/a/suggestions');
    return result;
  });
}
