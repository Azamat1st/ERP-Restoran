import Link from 'next/link';
import type { ReactNode } from 'react';

type ListCardProps = {
  /** Вид и номер: «Приёмка № 123». */
  title: ReactNode;
  /** Откуда и когда: «Склад · сегодня, 14:30». */
  meta: ReactNode;
  /** Главное число справа, уже отформатированное. */
  value?: ReactNode;
  tag?: ReactNode;
  /** Строка целиком — одна цель; без адреса карточка не нажимается. */
  href?: string;
  /** Якорь экскурсии: ставится на первую строку списка. */
  tourId?: string;
};

/** Строка таблицы на телефоне: ≤ 4 строк, ≥ 56 px, нажимается целиком. */
export function ListCard({ title, meta, value, tag, href, tourId }: ListCardProps) {
  const inner = (
    <>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-body font-semibold">{title}</span>
        <span className="text-small text-ink-muted">{meta}</span>
        {tag && <span className="mt-1">{tag}</span>}
      </span>
      {value !== undefined && value !== null && <span className="shrink-0 text-body font-semibold tabular-nums">{value}</span>}
    </>
  );
  const classes = 'flex min-h-row items-center gap-3 rounded-card bg-white p-4 text-ink';
  return href ? (
    <Link href={href} className={classes} data-tour={tourId}>
      {inner}
    </Link>
  ) : (
    <div className={classes} data-tour={tourId}>
      {inner}
    </div>
  );
}
