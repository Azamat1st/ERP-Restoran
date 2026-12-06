import { DOC_STATUSES } from '@/domain/platform/types';
import type { ReportDefinition } from '../types';
import { col, flagsCol, onlyRoles, PERIOD, SEARCH, statusFilter, title } from './common';
import { docLink } from './receipts';
import { ADVANCE_FILTER, purchaseRow, purchasesBase, settingsReport } from './purchases';

/** Мои закупки (история 31): только свои — область «автор = тот, кто смотрит» у любой роли, и у админа (в т. ч. «Работать за: Закупщик»). */
export const my_purchases: ReportDefinition = {
  id: 'my_purchases', titleKey: title('my_purchases'), access: onlyRoles('purchaser', 'admin'), scope: (actor) => ({ authorUserId: actor.userId }),
  // Номер — ссылка на документ (история 31: из списка — к сверке); число остаётся в строке под ключом number.
  columns: [col('date', 'datetime'), col('doc', 'link', { labelKey: 'reports.col.number' }), col('kind', 'status', { enumKey: 'common.docKind' }), col('supplier', 'text'),
    col('to', 'text'), col('lineCount', 'number'), col('sum', 'money'), col('status', 'status', { enumKey: 'common.docStatus' }), flagsCol()],
  filters: [SEARCH, PERIOD, statusFilter(DOC_STATUSES, 'common.docStatus'), ADVANCE_FILTER],
  query: settingsReport({
    // Без области автора отчёт пуст: чужие закупки не уходят ни при каком сбое области.
    // Денег расчётов в строке нет и метка «Требуется сверка» не нужна — оплату закупки (LATERAL) не считаем.
    base: (args, s) => purchasesBase(args.scope?.authorUserId ? args : { ...args, scope: { authorUserId: '00000000-0000-0000-0000-000000000000' } }, s, { payment: false }),
    toRow: (r) => ({ ...purchaseRow('datetime')(r), doc: docLink(r.row_id, r.number) }),
  }),
};
