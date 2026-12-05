'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { Id } from '@/domain/platform/types';
import { INPUT, SECONDARY_BUTTON } from './tone';

export type Pickable = { id: Id; name: string };

const TOP_LIMIT = 8;
const RESULT_LIMIT = 50;

const normalize = (text: string) => text.toLocaleLowerCase('ru').replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();

type SearchPickerProps<T extends Pickable> = {
  items: T[];
  topIds?: Id[];
  topLabelKey: string;
  placeholderKey: string;
  onPick: (item: T) => void;
  onCreateNew?: (name: string) => void;
};

/** Выбор из списка на устройстве: сверху до 8 частых, поиск по части названия без запросов к серверу (§17). */
export function SearchPicker<T extends Pickable>({ items, topIds, topLabelKey, placeholderKey, onPick, onCreateNew }: SearchPickerProps<T>) {
  const t = useTranslations('common');
  const [query, setQuery] = useState('');
  const needle = normalize(query);
  const byId = new Map(items.map((item) => [item.id, item]));
  const top = (topIds ?? []).map((id) => byId.get(id)).filter((item): item is T => item !== undefined).slice(0, TOP_LIMIT);
  const shown = needle ? items.filter((item) => normalize(item.name).includes(needle)).slice(0, RESULT_LIMIT) : top;

  return (
    <div className="space-y-2">
      <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t(placeholderKey)} className={INPUT} />
      {!needle && top.length > 0 && <p className="text-small text-ink-muted">{t(topLabelKey)}</p>}
      <ul className="divide-y divide-line-divider">
        {shown.map((item) => (
          <li key={item.id}>
            <button type="button" onClick={() => onPick(item)} className="flex min-h-12 w-full items-center px-2 text-left text-body">
              {item.name}
            </button>
          </li>
        ))}
      </ul>
      {needle && shown.length === 0 && <p className="text-small text-ink-muted">{t('empty.nothingFound')}</p>}
      {needle && onCreateNew && (
        <button type="button" onClick={() => onCreateNew(query.trim())} className={SECONDARY_BUTTON}>
          {t('action.createNew', { name: query.trim() })}
        </button>
      )}
    </div>
  );
}
