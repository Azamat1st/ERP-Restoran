import { getSettings, listProducts, STOCK_LOCATION_TYPES } from '@/domain/catalog';
import { getDocument } from '@/domain/ledger';
import { getInventory, getLocationHome } from '@/domain/movement';
import { getReportMeta } from '@/domain/reports';
import { currentCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';
import { toSheetProduct } from '../receive/products';
import { ClosedView } from './ClosedView';
import { InventoryScreen } from './InventoryScreen';

/** Инвентаризация склада, цеха и ревизия Маркета (`shelf_count`): идущая на точке открывается сама (с любого устройства); ?id= — завершённая, для отмены админом. */
export default async function InventoryPage({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const [{ id }, home, settings] = await Promise.all([searchParams, getLocationHome(ctx), getSettings()]);
  if (!home.ok || !STOCK_LOCATION_TYPES.includes(home.data.location.type)) return <NoAccess />;
  // «Сравнить с выручкой» — тому, кому открыт отчёт «Ревизии Маркета» (его `access` в домене), без своего списка ролей.
  const marketId = home.data.location.type === 'market' ? home.data.location.id : null;
  const market = marketId ? { locationId: marketId, canCompare: getReportMeta(ctx, { reportId: 'market_revisions' }).ok } : null;
  const inventoryId = id ?? home.data.openInventoryId;
  const [sheet, doc, products] = await Promise.all([inventoryId ? getInventory(ctx, { inventoryId }) : null,
    inventoryId ? getDocument(ctx, { id: inventoryId }) : null, listProducts(ctx, { activeOnly: true })]);
  if (sheet && !sheet.ok) return <NoAccess />;
  if (!products.ok) throw new Error(`inventory products: ${products.error.code}`);
  const author = doc?.ok ? doc.data.author : null;
  if (sheet && sheet.data.status !== 'counting') return <ClosedView sheet={sheet.data} authorName={author?.name ?? ''} />;
  return <InventoryScreen key={sheet?.data.inventoryId ?? 'start'} open={sheet?.data ?? null} authorUserId={author?.userId ?? null}
    products={products.data.map(toSheetProduct)} currencySymbol={settings.currencySymbol} market={market} />;
}
