'use server';

import { revalidatePath } from 'next/cache';
import { err } from '@/domain/platform/result';
import { saveRecipe, setRecipeActive } from '@/domain/production';
import type { RecipeInput } from '@/domain/production/types';
import { currentCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';

const PATH = '/a/directory/recipes';

export async function saveRecipeAction(input: RecipeInput) {
  return guardAction('production.recipe.save', async () => {
    const ctx = await currentCtx();
    if (!ctx) return err('UNAUTHENTICATED');
    const r = await saveRecipe(ctx, input);
    if (r.ok) revalidatePath(PATH);
    return r;
  });
}

export async function setRecipeActiveAction(input: { id: string; active: boolean }) {
  return guardAction('production.recipe.active', async () => {
    const ctx = await currentCtx();
    if (!ctx) return err('UNAUTHENTICATED');
    const r = await setRecipeActive(ctx, input);
    if (r.ok) revalidatePath(PATH);
    return r;
  });
}
