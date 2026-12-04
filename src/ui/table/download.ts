import type { ReportId } from '@/domain/reports/types';
import { filtersToQuery } from './query';

const FALLBACK_KEY = 'reports.table.exportFailed';
const REVOKE_AFTER_MS = 60_000;

function fileNameOf(disposition: string | null, reportId: ReportId): string {
  const encoded = disposition ? /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1] : undefined;
  return encoded ? decodeURIComponent(encoded) : `${reportId}.xlsx`;
}

/**
 * «Выгрузить в Excel»: GET /api/reports/:reportId/export с теми же фильтрами, что на экране; файл сохраняется под именем
 * с сервера. Возвращает ключ текста ошибки (например reports.export.too_many_rows) или null, если файл скачан.
 */
export async function downloadReport(reportId: ReportId, filters: Record<string, unknown>): Promise<string | null> {
  try {
    const response = await fetch(`/api/reports/${reportId}/export?${filtersToQuery(filters).toString()}`, { cache: 'no-store' });
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { error?: { messageKey?: string } } | null;
      const key = body?.error?.messageKey;
      return key && key.startsWith('reports.') ? key : FALLBACK_KEY;
    }
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = fileNameOf(response.headers.get('Content-Disposition'), reportId);
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER_MS);
    return null;
  } catch {
    return FALLBACK_KEY; // нет связи — можно нажать ещё раз
  }
}
