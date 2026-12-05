import { getLocale, getTranslations } from 'next-intl/server';
import { getSettings } from '@/domain/catalog';
import { listMySessions } from '@/domain/identity';
import type { Ctx, Id, Locale } from '@/domain/platform/types';
import { formatDateTime } from '@/i18n/format';
import { ListCard } from '@/ui/kit/ListCard';
import { Tag } from '@/ui/kit/Tag';
import { deviceLabel } from './device';
import { LogoutEverywhere } from './LogoutEverywhere';

/** «Входы и устройства» (M-4): активные входы с устройством и временем; «Выйти со всех устройств» отзывает все, кроме текущей. `userId` — учредитель смотрит чужую учётку. */
export async function DevicesSection({ ctx, userId }: { ctx: Ctx; userId?: Id }) {
  const [t, locale, settings, sessions] = await Promise.all([getTranslations('sessions.devices'), getLocale(), getSettings(), listMySessions(ctx, { userId })]);
  const rows = sessions.ok ? sessions.data : [];
  const at = (iso: string) => formatDateTime(iso, { locale: locale as Locale, timeZone: settings.timezone });
  return (
    <section className="space-y-3" data-tour="devices" aria-labelledby="devices-title">
      <h2 id="devices-title" className="text-h2">{t('title')}</h2>
      {rows.length === 0 ? <p className="text-body text-ink-muted">{t('empty')}</p> : (
        <ul className="space-y-2">
          {rows.map((row) => (
            <li key={row.id}>
              <ListCard title={deviceLabel(row.userAgent) ?? t('unknownDevice')}
                meta={`${t('lastSeen', { time: at(row.lastSeenAt) })} · ${t('signedIn', { time: at(row.createdAt) })}`}
                tag={row.isCurrent ? <Tag tone="ok">{t('current')}</Tag> : undefined} />
            </li>
          ))}
        </ul>
      )}
      <LogoutEverywhere userId={userId} />
    </section>
  );
}
