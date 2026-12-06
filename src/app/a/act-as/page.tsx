import { getTranslations } from 'next-intl/server';
import { listLocations } from '@/domain/catalog';
import { adminCtx } from '@/ui/identity/server';
import { Screen } from '@/ui/kit/Screen';
import { ActAsList } from './ActAsList';

/** «Работать за точку» (§4): активные точки и «Закупщик»; отключённых здесь нет. */
export default async function ActAsPage() {
  const ctx = await adminCtx();
  if (!ctx) return null;
  const t = await getTranslations();
  const locs = await listLocations(ctx, { activeOnly: true });
  const options = (locs.ok ? locs.data : []).map((l) => ({ id: l.id, label: `${l.name} · ${t(`common.locationType.${l.type}`)}` }));
  return (
    <Screen titleKey="identity.actAs.title">
      <p className="mb-4 text-body text-ink-muted">{t('identity.actAs.hint')}</p>
      <ActAsList options={[{ id: 'purchaser', label: t('identity.actAs.purchaser') }, ...options]} />
    </Screen>
  );
}
