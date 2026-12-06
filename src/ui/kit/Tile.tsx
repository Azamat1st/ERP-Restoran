import Link from 'next/link';
import { Badge } from './Badge';
import { Icon, type IconName } from './Icon';

type TileProps = {
  /** Ссылка; у плитки с листом выбора вместо неё `onClick`. */
  href?: string;
  onClick?: () => void;
  icon: IconName;
  /** 1–2 слова: раздел-существительное («Приёмка», «Списания»). */
  label: string;
  /** Число дел; 0 или не задано — значка нет. */
  count?: number;
  /** id раздела: `data-testid="section-<id>"` и якорь экскурсии `data-tour`. */
  id: string;
};

/** Плитка раздела на главной: белая, ≥ 96 px, иконка 24 и подпись; вся плитка — одна цель. */
export function Tile({ href, onClick, icon, label, count = 0, id }: TileProps) {
  const classes = 'relative flex min-h-24 flex-col justify-between gap-3 rounded-card bg-white p-4 text-left text-ink';
  const body = (
    <>
      <Icon name={icon} />
      <span className="text-body font-semibold">{label}</span>
      {count > 0 && (
        <span className="absolute right-3 top-3">
          <Badge label={String(count)}>{count}</Badge>
        </span>
      )}
    </>
  );
  return href ? (
    <Link href={href} data-testid={`section-${id}`} data-tour={id} className={classes}>
      {body}
    </Link>
  ) : (
    <button type="button" onClick={onClick} data-testid={`section-${id}`} data-tour={id} className={classes}>
      {body}
    </button>
  );
}
