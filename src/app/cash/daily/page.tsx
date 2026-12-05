import { getLocale, getTranslations } from 'next-intl/server';
import { listServedDailyReports } from '@/domain/cash';
import { getSettings } from '@/domain/catalog';
import type { Locale } from '@/domain/platform/types';
import { formatDateTime } from '@/i18n/format';
import { currentCtx } from '@/ui/identity/server';
import { ListCard } from '@/ui/kit/ListCard';
import { NoAccess } from '@/ui/kit/NoAccess';
import { Screen } from '@/ui/kit/Screen';
import { Tag } from '@/ui/kit/Tag';
import type { Tone } from '@/ui/kit/tone';

const TONE: Record<string, Tone> = { draft: 'warn', submitted: 'transit', checked: 'ok', closed: 'neutral' };

/** Отчёты дня обслуживаемых точек: кто сдал, кто нет. Снять кассу по сданному отчёту — «Передачи». */
export default async function CashDailyPage() {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const [t, locale, settings, rows] = await Promise.all([getTranslations('transfers.daily'), getLocale(), getSettings(), listServedDailyReports(ctx)]);
  if (!rows.ok) return <NoAccess />;
  return (
    <Screen titleKey="transfers.daily.title">
      <div className="flex flex-col gap-3" data-testid="cash-daily">
        {rows.data.length === 0 && <p className="text-small text-ink-muted">{t('empty')}</p>}
        {rows.data.map((r) => (
          <ListCard key={r.id} title={r.locationName} meta={formatDateTime(`${r.businessDate}T12:00:00Z`, { locale: locale as Locale, timeZone: settings.timezone }).split(',')[0]}
            tag={<Tag tone={TONE[r.status] ?? 'neutral'}>{t(`status.${r.status}`)}</Tag>} href={`/money/report/${r.id}`} />
        ))}
      </div>
    </Screen>
  );
}
