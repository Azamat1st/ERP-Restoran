'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Sheet } from '@/ui/kit/Sheet';
import { Tile } from '@/ui/kit/Tile';
import type { HomeTile } from './homeLayout';

const SHEET_ENTRY = 'flex min-h-row items-center justify-between gap-3 rounded-card bg-white px-4 py-3 text-body font-semibold text-ink';

/** Плитки главной точки: прямая ссылка или лист выбора первого шага (адрес не меняется, экраном не считается). */
export function PointTiles({ tiles, awaiting, extra }: { tiles: HomeTile[]; awaiting: number; extra: { id: string; href: string; icon: HomeTile['icon']; label: string }[] }) {
  const t = useTranslations();
  const [openId, setOpenId] = useState<string | null>(null);
  const opened = tiles.find((tile) => tile.id === openId && tile.sheet);
  return (
    <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map((tile) => (
          <Tile key={tile.id} id={tile.id} icon={tile.icon} label={t(tile.labelKey)} count={tile.count === 'awaiting' ? awaiting : 0}
            href={tile.href} onClick={tile.sheet ? () => setOpenId(tile.id) : undefined} />
        ))}
        {extra.map((tile) => <Tile key={tile.id} id={tile.id} href={tile.href} icon={tile.icon} label={tile.label} />)}
      </div>
      <Sheet open={Boolean(opened)} onClose={() => setOpenId(null)} title={opened ? t(opened.labelKey) : ''}>
        <ul className="flex flex-col gap-2">
          {opened?.sheet?.map((entry) => (
            <li key={entry.href}>
              <Link href={entry.href} className={SHEET_ENTRY} onClick={() => setOpenId(null)}>
                <span>{t(entry.labelKey)}{entry.count === 'awaiting' ? ` (${awaiting})` : ''}</span>
              </Link>
            </li>
          ))}
        </ul>
      </Sheet>
    </>
  );
}
