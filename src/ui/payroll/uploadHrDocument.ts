import type { Result } from '@/domain/platform/types';

/** Кадровый файл уходит в route handler, а не в server action: лимит тела server actions остаётся прежним. Ответ маршрута — всегда `Result`. */
export async function uploadHrDocument(employeeId: string, form: FormData): Promise<Result<{ hrDocumentId: string }>> {
  const response = await fetch(`/api/hr/documents?employeeId=${encodeURIComponent(employeeId)}`, { method: 'POST', body: form });
  return (await response.json()) as Result<{ hrDocumentId: string }>;
}
