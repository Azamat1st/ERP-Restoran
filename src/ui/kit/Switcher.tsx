'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { matchesSearch } from '@/i18n/search';
import { Icon, type IconName } from './Icon';
import { Sheet } from './Sheet';

export type Place = { id: string; label: string; detail?: string; href?: string; onSelect?: () => void };

/** Больше стольких мест — в листе появляется поиск. */
export const PLACES_SEARCH_FROM = 8;

type SwitcherProps = {
  /** Где я работаю сейчас: «Вся сеть», «Ресторан 1». */
  place: string;
  /** Уточнение: «6 ресторанов». */
  detail?: string;
  icon?: IconName;
  /** Места для выбора. Меньше двух — стрелки и листа нет, это просто подпись. */
  places?: readonly Place[];
  activeId?: string;
};

/** «Место · уточнение» вверху панели и главной. Нажатие — лист мест; выбор перестраивает меню и главную (решает экран). */
export function Switcher({ place, detail, icon = 'store', places = [], activeId }: SwitcherProps) {
  const t = useTranslations('kit.switcher');
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const interactive = places.length > 1;
  const shown = places.filter((p) => matchesSearch(query, `${p.label} ${p.detail ?? ''}`));
  const face = (
    <>
      <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-pill bg-green text-night">
        <Icon name={icon} size={18} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col text-left">
        <span className="truncate text-body font-semibold">{place}</span>
        {detail && <span className="truncate text-small text-on-dark-muted">{detail}</span>}
      </span>
      {interactive && <Icon name="chevron-down" size={18} className="shrink-0 text-on-dark-muted" />}
    </>
  );
  const classes = 'flex min-h-15 w-full items-center gap-3 rounded-control border border-dark-border bg-dark-fill px-3 text-on-dark on-dark';
  if (!interactive) {
    return (
      <div className={classes} data-tour="switcher">
        {face}
      </div>
    );
  }
  return (
    <>
      <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)} className={classes} data-tour="switcher">
        {face}
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title={t('label')}>
        {places.length > PLACES_SEARCH_FROM && (
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('search')}
            aria-label={t('search')}
            className="mb-3 min-h-control w-full rounded-control border border-line-input bg-white px-3 text-input outline-none focus:border-black"
          />
        )}
        <ul className="flex flex-col gap-2">
          {shown.map((p) => {
            const row = `flex min-h-row w-full items-center justify-between gap-3 rounded-control px-4 text-left text-body font-semibold ${p.id === activeId ? 'bg-black text-white' : 'bg-surface text-ink'}`;
            const body = (
              <>
                <span className="min-w-0 truncate">{p.label}</span>
                {p.detail && <span className={`shrink-0 text-small ${p.id === activeId ? 'text-on-dark-muted' : 'text-ink-muted'}`}>{p.detail}</span>}
              </>
            );
            return (
              <li key={p.id}>
                {p.href ? (
                  <Link href={p.href} aria-current={p.id === activeId ? 'true' : undefined} onClick={() => setOpen(false)} className={row}>
                    {body}
                  </Link>
                ) : (
                  <button
                    type="button"
                    aria-current={p.id === activeId ? 'true' : undefined}
                    onClick={() => {
                      setOpen(false);
                      p.onSelect?.();
                    }}
                    className={row}
                  >
                    {body}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      </Sheet>
    </>
  );
}
