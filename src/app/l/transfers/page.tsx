import { getTranslations } from 'next-intl/server';
import { listTransfers } from '@/domain/cash';
import { currentCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';
import { Screen } from '@/ui/kit/Screen';
import { TransferList } from '@/app/cash/TransferList';

/** Передачи точки: менеджер кассы снял деньги — управляющий подтверждает здесь своим входом. Сумму книги и разницу отправителя он не видит. */
export default async function PointTransfersPage() {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const [t, rows] = await Promise.all([getTranslations('transfers.ui'), listTransfers(ctx, {})]);
  if (!rows.ok) return <NoAccess />;
  return (
    <Screen titleKey="transfers.ui.pickupsTitle">
      <div className="flex flex-col gap-4">
        {rows.data.length === 0 && <p className="text-small text-ink-muted">{t('noPickups')}</p>}
        <TransferList rows={rows.data} role={ctx.actor.role} />
      </div>
    </Screen>
  );
}
