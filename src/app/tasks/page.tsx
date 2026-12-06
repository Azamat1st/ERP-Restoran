import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { listMyExplanationRequests } from '@/domain/alerts';
import { getSettings } from '@/domain/catalog';
import type { Locale } from '@/domain/platform/types';
import { listMyTasks, sourcesWithTasks, TASK_GROUPS, type TaskGroup } from '@/domain/reports';
import { formatDateTime } from '@/i18n/format';
import { AlertCard } from '@/ui/alerts/AlertCard';
import { ActionButton } from '@/ui/identity/EntityForm';
import { currentCtx } from '@/ui/identity/server';
import { EmptyState } from '@/ui/kit/EmptyState';
import { ListCard } from '@/ui/kit/ListCard';
import { Screen } from '@/ui/kit/Screen';
import { DueTimer } from '@/ui/receiving/DueTimer';
import { markAllReadAction } from './actions';
import { taskTitleValues } from '@/ui/nav/taskTitle';

const CHIP = 'inline-flex min-h-tap shrink-0 items-center gap-1.5 whitespace-nowrap rounded-pill px-4 text-body font-semibold';
/** Ключ словаря без точек: `alerts.open` → `alerts_open`. */
const slug = (id: string) => id.replaceAll('.', '_');
const isGroup = (value: string | undefined): value is TaskGroup => TASK_GROUPS.includes(value as TaskGroup);
const href = (params: { source?: string; group?: string }) => {
  const query = new URLSearchParams(Object.entries(params).filter((e): e is [string, string] => Boolean(e[1])));
  return query.size > 0 ? `/tasks?${query}` : '/tasks';
};

/**
 * «Задачи» (U.3.4): всё, что ждёт человека в его пространстве, одним списком. Число на значке равно числу строк:
 * и значок, и строки идут из реестра источников `registerTaskSource`. Сверху — чипы по источнику и по группе.
 */
export default async function TasksPage({ searchParams }: { searchParams: Promise<{ source?: string; group?: string }> }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const params = await searchParams;
  const group = isGroup(params.group) ? params.group : undefined;
  const source = params.source || undefined;
  const [t, tr, locale, settings, tasks, chips, asked] = await Promise.all([
    getTranslations('nav.tasksPage'), getTranslations(), getLocale(), getSettings(), listMyTasks(ctx, { source, group }), sourcesWithTasks(ctx), listMyExplanationRequests(ctx),
  ]);
  const items = tasks.ok ? tasks.data.items : [];
  const total = chips.reduce((sum, c) => sum + c.count, 0);
  const cards = asked.ok ? asked.data : [];
  const cardIds = new Set(cards.map((a) => `alert:${a.id}`));
  // «Спросили» отвечают прямо на карточке; остальные строки — ссылки на дело.
  const rows = items.filter((row) => !cardIds.has(row.id));
  const at = (iso: string | null) => (iso ? formatDateTime(iso, { locale: locale as Locale, timeZone: settings.timezone }) : '');
  const active = (on: boolean) => `${CHIP} ${on ? 'bg-black text-white' : 'bg-white text-ink'}`;
  const showCards = cards.length > 0 && (!source || source === 'alerts.open') && (!group || group === 'decide');

  return (
    <Screen titleKey="nav.tasksPage.title">
      <nav aria-label={t('filters')} className="mb-4 flex flex-wrap gap-2">
        <Link href="/tasks" aria-current={!source && !group ? 'page' : undefined} className={active(!source && !group)}>{t('all')} <span className="tabular-nums">{total}</span></Link>
        {TASK_GROUPS.filter((g) => chips.some((c) => c.group === g)).map((g) => (
          <Link key={g} href={href({ group: g })} aria-current={group === g ? 'page' : undefined} className={active(group === g)}>{t(`group.${g}`)}</Link>
        ))}
        {chips.map((c) => (
          <Link key={c.id} href={href({ source: c.id })} aria-current={source === c.id ? 'page' : undefined} className={active(source === c.id)}>
            {t.has(`source.${slug(c.id)}`) ? t(`source.${slug(c.id)}`) : c.id} <span className="tabular-nums">{c.count}</span>
          </Link>
        ))}
      </nav>
      {showCards && (
        <section aria-labelledby="asked" className="mb-4 space-y-3">
          <h2 id="asked" className="sr-only">{t('source.alerts_open')}</h2>
          {cards.map((alert) => <AlertCard key={alert.id} alert={alert} timeZone={settings.timezone} currencySymbol={settings.currencySymbol} />)}
        </section>
      )}
      {rows.length === 0 && !showCards ? <EmptyState titleKey="nav.tasksPage.empty" /> : (
        <>
          {(!source || source === 'notifications.unread') && rows.some((r) => r.id.startsWith('notification:')) && (
            <div className="mb-3"><ActionButton labelKey="nav.tasksPage.markAllRead" action={markAllReadAction} /></div>
          )}
          <ul className="flex flex-col gap-2" aria-label={t('title')}>
            {rows.map((row) => (
              <li key={row.id}>
                <ListCard title={tr(row.titleKey, taskTitleValues(row.titleValues))} meta={<>{row.dueAt && <span className="block"><DueTimer dueAt={row.dueAt} now={ctx.now.toISOString()} /></span>}{row.detail && <span className="block">{[row.detail.typeKey && tr(row.detail.typeKey), row.detail.text].filter(Boolean).join(' · ')}</span>}<span className="block">{at(row.at)}</span></>} href={row.href}
                  tag={row.overdue ? <span className="text-small font-semibold text-red-text">{t('overdue')}</span> : undefined} />
              </li>
            ))}
          </ul>
        </>
      )}
    </Screen>
  );
}
