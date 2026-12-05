import Link from 'next/link';
import { Badge } from './Badge';
import { Icon, ICON_SIZES, type IconName } from './Icon';

export type NavEntry = {
  href: string;
  label: string;
  icon: IconName;
  /** Число дел; 0 — значка нет. */
  count?: number;
  tourId?: string;
};

/**
 * Пункт боковой панели (`.nav-item`): иконка в круге 34, подпись, значок. Активный — светлая плашка, белый круг,
 * зелёная точка справа и `aria-current` (в том числе на вложенных адресах — решает вызывающий).
 */
export function NavItemLink({ item, active }: { item: NavEntry; active: boolean }) {
  return (
    <Link
      href={item.href}
      aria-current={active ? 'page' : undefined}
      data-tour={item.tourId ?? item.href}
      className={`flex min-h-nav-item items-center gap-3 rounded-control px-2.5 text-body font-medium hover:bg-dark-fill ${active ? 'bg-dark-hover text-on-dark' : 'text-on-dark-soft'}`}
    >
      <span className={`flex size-icon-chip shrink-0 items-center justify-center rounded-full ${active ? 'bg-white text-black' : 'bg-dark-fill'}`}>
        <Icon name={item.icon} size={ICON_SIZES.menu} />
      </span>
      <span className="min-w-0 flex-1 truncate">{item.label}</span>
      {item.count !== undefined && item.count > 0 && <Badge label={String(item.count)}>{item.count}</Badge>}
      {active && <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-green" />}
    </Link>
  );
}
