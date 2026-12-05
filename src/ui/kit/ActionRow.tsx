import Link from 'next/link';
import { Icon, type IconName } from './Icon';

type ActionRowProps = {
  /** «Новая закупка», «Заявка на склад»: глагол с объектом. */
  label: string;
  icon?: IconName;
  href?: string;
  onClick?: () => void;
  tourId?: string;
};

/** Строка действия «как Where to?»: 56 px, иконка, текст и чёрный круг со стрелкой. Одна на главной. */
export function ActionRow({ label, icon = 'search', href, onClick, tourId }: ActionRowProps) {
  const inner = (
    <>
      <Icon name={icon} className="shrink-0 text-ink-muted" />
      <span className="min-w-0 flex-1 truncate text-body font-semibold">{label}</span>
      <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-full bg-black text-white">
        <Icon name="arrow-right" size={18} />
      </span>
    </>
  );
  const classes = 'flex min-h-row w-full items-center gap-3 rounded-card bg-white py-2 pl-4 pr-3 text-left text-ink';
  return href ? (
    <Link href={href} className={classes} data-tour={tourId}>
      {inner}
    </Link>
  ) : (
    <button type="button" onClick={onClick} className={classes} data-tour={tourId}>
      {inner}
    </button>
  );
}
