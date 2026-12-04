import { getSettings } from '@/domain/catalog';
import { getDocument } from '@/domain/ledger';
import { getPurchaseBootstrap } from '@/domain/purchasing';
import { NoAccess } from '@/ui/kit/NoAccess';
import { Screen } from '@/ui/kit/Screen';
import { purchaserAccess } from '../access';
import { editSeed, type EditSeed, type Kind } from './model';
import { OfflinePurchase } from './OfflinePurchase';
import { PurchaseFlow } from './PurchaseFlow';
import { SHELL_MARKER } from '@/offline/sw-source';

const MAX_TASKS = 50;
const EDITABLE = ['ordered', 'in_transit'];
type Search = { kind?: string; tasks?: string; supplier?: string; edit?: string };

/** /p/purchase?kind=self|supplier_order&tasks=a,b&supplier=<id> (§13); ?edit=<id> — исправление своей закупки до приёмки. */
export default async function PurchasePage({ searchParams }: { searchParams: Promise<Search> }) {
  const access = await purchaserAccess();
  if (!access.ok) return null;
  const ctx = access.data;
  const sp = await searchParams;
  let edit: EditSeed | null = null;
  if (sp.edit) {
    const doc = await getDocument(ctx, { id: sp.edit });
    if (!doc.ok || doc.data.type !== 'purchase' || doc.data.author.userId !== ctx.actor.userId || !EDITABLE.includes(doc.data.status)) return <NoAccess />;
    edit = editSeed(doc.data);
  }
  const kind: Kind = edit?.kind ?? (sp.kind === 'supplier_order' ? 'supplier_order' : 'self');
  const [boot, settings] = await Promise.all([getPurchaseBootstrap(ctx), getSettings()]);
  if (!boot.ok) throw new Error(`purchase bootstrap: ${boot.error.code}`);
  const taskIds = (sp.tasks ?? '').split(',').filter(Boolean).slice(0, MAX_TASKS);
  const titleKey = edit ? 'purchasing.ui.edit.title' : kind === 'self' ? 'purchasing.ui.purchase.title' : 'purchasing.ui.order.title';
  return (
    <Screen titleKey={titleKey} titleValues={edit ? { number: edit.number } : undefined} backHref={edit ? `/doc/${edit.documentId}` : '/p'}>
      {edit ? <PurchaseFlow bootstrap={boot.data} kind={kind} taskIds={[]} supplierId={null} edit={edit} timeZone={settings.timezone} /> : (
        // Оболочка без сети (§15): service worker кэширует эту страницу, только если в ней есть эта метка.
        <div {...{ [SHELL_MARKER]: '' }}>
          <OfflinePurchase bootstrap={boot.data} kind={kind} taskIds={taskIds} supplierId={sp.supplier ?? null} timeZone={settings.timezone} userId={ctx.actor.userId} />
        </div>
      )}
    </Screen>
  );
}
