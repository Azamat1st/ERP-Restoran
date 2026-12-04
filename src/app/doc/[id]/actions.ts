'use server';

import { getDocument } from '@/domain/ledger';
import { err } from '@/domain/platform/result';
import { currentCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';
import { correctDocument, type CorrectionInput } from './correction';

// Server action исправления админом: сборка, права, причина, ревизия формы и пересчёт сверки — в домене; документ читается только чтобы выбрать вид.
export async function correctDocumentAction(input: CorrectionInput) {
  return guardAction('doc.correctAfterReceipt', async () => {
    const ctx = await currentCtx();
    if (!ctx) return err('UNAUTHENTICATED');
    const doc = await getDocument(ctx, { id: input.documentId });
    return doc.ok ? correctDocument(ctx, doc.data, input) : doc;
  });
}
