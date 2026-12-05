'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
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
  if (!viewer || !nav) return null;
  // «История документов»: у сети и бухгалтерии — журнал, у банка ИП и кассы менеджера её нет.
  // Ссылка на `/a/*` из чужого места сбросила бы выбор (proxy снимает act_as), поэтому учредитель за точку идёт в `/history`.
  const inNetwork = viewer.workspace.kind === 'network' || viewer.workspace.kind === 'accounting';
  const history = inNetwork && (viewer.role === 'admin' || viewer.role === 'chief_accountant') ? '/a/journal' : viewer.role === 'ip_accountant' || viewer.role === 'cash_manager' ? null : '/history';
  return (
    <div className="on-dark relative overflow-hidden rounded-panel bg-night p-3 text-on-dark" data-testid="sections">
      <Glow variant="panel" />
      <div className="relative flex flex-col gap-4">
        <WorkspaceSwitcher />
        {nav.groups.map((group, index) => (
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
