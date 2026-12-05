import type { ReactNode } from 'react';
import { Glow } from './Glow';
import { type NavEntry, NavItemLink } from './NavItemLink';

export type SidebarGroup = { title?: string; items: readonly NavEntry[] };

type SidebarProps = {
  brand: string;
  /** Подпись для диктора: «Основное меню». */
  label: string;
  groups: readonly SidebarGroup[];
  isActive: (href: string) => boolean;
  switcher?: ReactNode;
  /** Низ панели: «Задачи (N)», «Профиль». */
  footer?: readonly NavEntry[];
};

/** Боковая панель D·Nur от 1024 px: `night`, неподвижное свечение, бренд, переключатель места, группы капсом, низ. */
export function Sidebar({ brand, label, groups, isActive, switcher, footer = [] }: SidebarProps) {
  return (
    <aside className="on-dark fixed inset-y-0 left-0 z-30 hidden w-sidebar overflow-hidden bg-night text-on-dark lg:block">
      <Glow variant="panel" />
      <div className="relative flex h-full flex-col gap-5 overflow-y-auto px-2.5 py-4">
        <div className="flex items-center gap-2.5 px-2 text-h2 font-semibold">
          <span aria-hidden="true" className="flex h-5 items-end gap-0.5">
            <span className="h-3 w-1 rounded-bar bg-green" />
            <span className="h-5 w-1 rounded-bar bg-green" />
            <span className="h-4 w-1 rounded-bar bg-green" />
          </span>
          {brand}
        </div>
        {switcher}
        <nav aria-label={label} className="flex flex-1 flex-col gap-4">
          {groups.map((group, index) => (
            <div key={group.title ?? index} className="flex flex-col gap-1">
              {group.title && <p className="px-2.5 pb-1 text-label uppercase text-on-dark-label">{group.title}</p>}
              {group.items.map((item) => (
                <NavItemLink key={item.href} item={item} active={isActive(item.href)} />
              ))}
            </div>
          ))}
        </nav>
        {footer.length > 0 && (
          <div className="flex flex-col gap-1 border-t border-dark-border pt-3">
            {footer.map((item) => (
              <NavItemLink key={item.href} item={item} active={isActive(item.href)} />
            ))}
          </div>
        )}
      </div>
    </aside>
  );
}
