'use server';

import { revalidatePath } from 'next/cache';
import { err } from '@/domain/platform/result';
import type { Id } from '@/domain/platform/types';
import { assignRequestTasks, assignTask } from '@/domain/purchasing';
import { currentCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';

// Назначение закупщика учредителем (R24): сессия → команда домена → `Result`. Права проверяет домен.

export async function assignTaskAction(input: { taskId: Id; purchaserUserId: Id | null }) {
  return guardAction('purchasing.assignTask', async () => {
    const ctx = await currentCtx();
    if (!ctx) return err('UNAUTHENTICATED');
    const result = await assignTask(ctx, input);
    if (result.ok) revalidatePath('/a/purchasing/tasks');
    return result;
  });
}

export async function assignRequestAction(input: { requestId: Id; purchaserUserId: Id | null }) {
  return guardAction('purchasing.assignRequest', async () => {
    const ctx = await currentCtx();
    if (!ctx) return err('UNAUTHENTICATED');
    const result = await assignRequestTasks(ctx, input);
    if (result.ok) revalidatePath('/a/purchasing/tasks');
    return result;
  });
}
