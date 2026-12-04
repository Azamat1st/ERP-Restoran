import type { ReportDefinition } from '../types';
import { balancesQuery } from '../queries';
import { adminOr, bool, col, LOCATION, ownLocationScope, PRODUCT, qtyCol, SEARCH, title, unitCol } from './common';

/** Остатки склада и цеха (§12, история 79): админ — все, закупщик — склады и цеха, приёмщик — своя точка. */
export const balances: ReportDefinition = {
  id: 'balances', titleKey: title('balances'), access: adminOr('purchaser', 'warehouse_receiver', 'cex_receiver'), scope: ownLocationScope,
  columns: [col('location', 'text'), col('product', 'text'), unitCol(), qtyCol('qty'), col('pieces', 'number'), qtyCol('minQty'), bool('belowMin')],
  filters: [LOCATION, PRODUCT, SEARCH],
  query: balancesQuery,
};
