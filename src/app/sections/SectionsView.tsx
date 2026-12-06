'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { matchesSearch } from '@/i18n/search';
import { chooseWorkspace } from '@/ui/identity/actions';
import { Glow } from '@/ui/kit/Glow';
import { Icon } from '@/ui/kit/Icon';
import { useViewer } from '@/ui/kit/viewer';
import { PROFILE_HREF } from '@/ui/nav/navFor';
import { useNav } from '@/ui/nav/useNav';
import { WorkspaceSwitcher } from '@/ui/nav/WorkspaceSwitcher';

const ROW = 'flex min-h-row items-center gap-3 rounded-control px-3 text-on-dark hover:bg-dark-fill';

/** «Разделы» (N3): тёмный экран со свечением — переключатель, группы реестра с подсказками и подвал. То же меню, что слева на компьютере. */
export function SectionsView() {
  const t = useTranslations();
  const viewer = useViewer();
  const nav = useNav();
  const router = useRouter();
  const [, start] = useTransition();
  const [query, setQuery] = useState('');
  if (!viewer || !nav) return null;
  // Поиск по первым буквам (U-12): места и разделы, регистр, «ё» и апострофы — `matchesSearch`.
  const searching = query.trim() !== '';
  const places = searching ? viewer.places.filter((p) => p.value !== viewer.workspace.value && matchesSearch(query, `${p.label} ${p.detail ?? ''}`)) : [];
  const groups = nav.groups
    .map((group) => ({ ...group, items: group.items.filter((i) => !searching || matchesSearch(query, `${t(i.labelKey)} ${t.has(i.hintKey) ? t(i.hintKey) : ''}`)) }))
    .filter((group) => group.items.length > 0);
  // Вкладки разделов («Долги поставщикам» — вкладка «Движения денег») ищутся тем же поиском и ведут на свой адрес.
  const tabHits = searching
    ? nav.groups.flatMap((group) => group.items.flatMap((item) => item.tabs.filter((tab) => matchesSearch(query, t(tab.labelKey))).map((tab) => ({ tab, item }))))
    : [];
  const choose = (value: string) =>
    start(async () => {
      const result = await chooseWorkspace(value);
      if (result.ok) router.push(result.data.redirectTo);
    });
  // «История документов»: у сети и бухгалтерии — журнал, у банка ИП и кассы менеджера её нет.
  // Ссылка на `/a/*` из чужого места сбросила бы выбор (proxy снимает act_as), поэтому учредитель за точку идёт в `/history`.
  const inNetwork = viewer.workspace.kind === 'network' || viewer.workspace.kind === 'accounting';
  const history = inNetwork && (viewer.role === 'admin' || viewer.role === 'chief_accountant') ? '/a/journal' : viewer.role === 'ip_accountant' || viewer.role === 'cash_manager' ? null : '/history';
  return (
    <div className="on-dark relative overflow-hidden rounded-panel bg-night p-3 text-on-dark" data-testid="sections">
      <Glow variant="panel" />
      <div className="relative flex flex-col gap-4">
        <WorkspaceSwitcher />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('nav.action.find')}
          aria-label={t('nav.action.find')}
          data-testid="sections-search"
          className="min-h-control w-full rounded-control border border-dark-border bg-dark-fill px-3 text-input text-on-dark outline-none focus:border-on-dark"
        />
        {places.length > 0 && (
          <section aria-label={t('kit.switcher.label')} className="flex flex-col gap-1" data-testid="sections-places">
            {places.map((p) => (
              <button key={p.value} type="button" onClick={() => choose(p.value)} data-testid={`place-${p.value}`} className={`${ROW} text-left`}>
                <span className="flex size-icon-chip shrink-0 items-center justify-center rounded-full bg-dark-fill"><Icon name="store" size={18} /></span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-body font-semibold">{p.label}</span>
                  {p.detail && <span className="truncate text-small text-on-dark-muted">{p.detail}</span>}
                </span>
              </button>
            ))}
          </section>
        )}
        {tabHits.length > 0 && (
          <section aria-label={t('nav.sectionsPage.tabs')} className="flex flex-col gap-1" data-testid="sections-tabs">
            {tabHits.map(({ tab, item }) => (
              <Link key={`${item.id}:${tab.id}`} href={tab.href} data-testid={`tab-${item.id}-${tab.id}`} className={ROW}>
                <span className="flex size-icon-chip shrink-0 items-center justify-center rounded-full bg-dark-fill"><Icon name={item.icon} size={18} /></span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-body font-semibold">{t(tab.labelKey)}</span>
                  <span className="truncate text-small text-on-dark-muted">{t(item.labelKey)}</span>
                </span>
              </Link>
            ))}
          </section>
        )}
        {searching && places.length === 0 && tabHits.length === 0 && groups.length === 0 && <p className="px-3 text-small text-on-dark-muted">{t('nav.sectionsPage.noMatches')}</p>}
        {groups.map((group, index) => (
          <section key={group.titleKey ?? index} aria-label={group.titleKey ? t(group.titleKey) : t('nav.sections')} className="flex flex-col gap-1">
            {group.titleKey && <h2 className="px-3 text-label uppercase text-on-dark-label">{t(group.titleKey)}</h2>}
            {group.items.map((item) => (
              <Link key={item.id} href={item.href} data-testid={`section-${item.id}`} className={ROW}>
                <span className="flex size-icon-chip shrink-0 items-center justify-center rounded-full bg-dark-fill"><Icon name={item.icon} size={18} /></span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-body font-semibold">{t(item.labelKey)}</span>
                  {t.has(item.hintKey) && <span className="truncate text-small text-on-dark-muted">{t(item.hintKey)}</span>}
                </span>
              </Link>
            ))}
          </section>
        ))}
        <div className="flex flex-col gap-1 border-t border-dark-border pt-3">
          {history && <Link href={history} className={ROW}><Icon name="history" size={18} /><span className="text-body">{t('nav.sectionsPage.history')}</span></Link>}
          <Link href={PROFILE_HREF} className={ROW}><Icon name="user" size={18} /><span className="text-body">{t('nav.sectionsPage.profile')}</span></Link>
        </div>
      </div>
    </div>
  );
}
