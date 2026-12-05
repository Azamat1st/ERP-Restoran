'use client';

import { useTranslations } from 'next-intl';
import { type ReactNode, useState } from 'react';
import { ActionRow } from './ActionRow';
import { Avatar } from './Avatar';
import { Badge } from './Badge';
import { BarChart } from './BarChart';
import { Chip } from './Chip';
import { ConfirmSheet } from './ConfirmSheet';
import { EmptyState } from './EmptyState';
import { FilterSheet } from './FilterSheet';
import { Glow } from './Glow';
import { KpiCard } from './KpiCard';
import { ListCard } from './ListCard';
import { OverflowMenu } from './OverflowMenu';
import { Pill } from './Pill';
import { Progress } from './Progress';
import { Screen } from './Screen';
import { Switcher } from './Switcher';
import { Tabs } from './Tabs';
import { Tag } from './Tag';
import { TodayList } from './TodayList';
import { Tile } from './Tile';
import { INPUT, PRIMARY_BUTTON, SECONDARY_BUTTON } from './tone';
import { UndoToast } from './UndoToast';

// Данные образца — заготовки с пометкой «[демо]»: настоящих названий здесь нет.
const HERE = '/a/kit';
const TABS = ['[демо] Все', '[демо] Новые', '[демо] В работе', '[демо] Готово', '[демо] Архив', '[демо] Отмена'].map((label, i) => ({
  id: `t${i}`,
  href: HERE,
  label,
  count: i === 0 ? 24 : undefined,
}));
const WEEK = [
  { label: 'Пн', value: 40, display: '40', kind: 'past' as const },
  { label: 'Вт', value: 62, display: '62', kind: 'past' as const },
  { label: 'Ср', value: 55, display: '55', kind: 'past' as const },
  { label: 'Чт', value: 80, display: '80', kind: 'now' as const },
  { label: 'Пт', value: 70, display: '70', kind: 'forecast' as const },
  { label: 'Сб', value: 90, display: '90', kind: 'forecast' as const },
];
const PLACES = ['[демо] Вся сеть', '[демо] Ресторан 1', '[демо] Ресторан 2'].map((label, i) => ({ id: `p${i}`, label, detail: i === 0 ? '[демо] 6 точек' : undefined, onSelect: () => undefined }));

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-3">
      <h2 className="text-label uppercase text-ink-muted">{title}</h2>
      {children}
    </section>
  );
}

/** Все компоненты кита на одной странице: образец для экранов и для проверки на 390 и 1280. */
export function KitSample() {
  const t = useTranslations('kit');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [toast, setToast] = useState(false);
  const [state, setState] = useState('idle');
  return (
    <Screen titleKey="kit.sample.title" helpId="kit">
      <div className="flex flex-col gap-8" data-testid="kit-sample">
        <Block title="Switcher">
          <div className="on-dark relative overflow-hidden rounded-card bg-night p-4">
            <Glow />
            <div className="relative">
              <Switcher place="[демо] Вся сеть" detail="[демо] 6 точек" places={PLACES} activeId="p0" />
            </div>
          </div>
        </Block>
        <Block title="KpiCard + Delta">
          <KpiCard variant="dark" label="[демо] Ждут решения" value="12" delta={{ change: 3, text: '3 к вчера' }} href={HERE} testId="kpi-dark" tourId="kpi" />
          <div className="grid grid-cols-2 gap-3">
            <KpiCard label="[демо] Долги" value="1 240" unit="сум" delta={{ change: 8, text: '8% к неделе', lowerIsBetter: true }} />
            <KpiCard variant="mint" label="[демо] Осталось выдать" value="320" unit="сум" />
          </div>
        </Block>
        <Block title="ActionRow, Tile">
          <ActionRow label="[демо] Новая закупка" icon="shopping-cart" href={HERE} tourId="action" />
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Tile id="demo-a" href={HERE} icon="package" label="[демо] Приёмка" count={3} />
            <Tile id="demo-b" href={HERE} icon="trash" label="[демо] Списания" />
            <Tile id="demo-c" href={HERE} icon="boxes" label="[демо] Остатки" />
            <Tile id="demo-d" href={HERE} icon="chart" label="[демо] Отчёты" count={12} />
          </div>
        </Block>
        <Block title="TodayList">
          <TodayList
            total={5}
            allHref={HERE}
            tasks={[
              { id: '1', title: '[демо] Принять товар № 123', source: '[демо] Склад → Ресторан 1', due: 'осталось 3 ч', href: HERE },
              { id: '2', title: '[демо] Ответить на вопрос', source: '[демо] Админ', due: 'просрочено', overdue: true, href: HERE },
            ]}
          />
        </Block>
        <Block title="Tabs, ListCard, Tag">
          <Tabs tabs={TABS} activeId="t1" />
          <ListCard title="[демо] Приёмка № 123" meta="[демо] Склад · сегодня, 14:30" value="12,5 кг" tag={<Tag tone="ok">[демо] Принято</Tag>} href={HERE} tourId="first-row" />
          <ListCard title="[демо] Отгрузка № 124" meta="[демо] Цех · вчера, 09:10" value="3 шт" tag={<Tag tone="bad">[демо] Не хватает</Tag>} />
          <div className="flex flex-wrap gap-2">
            <Tag tone="ok">ok</Tag>
            <Tag tone="warn">warn</Tag>
            <Tag tone="transit">transit</Tag>
            <Tag tone="neutral">neutral</Tag>
            <Tag tone="bad">bad</Tag>
          </div>
        </Block>
        <Block title="FilterSheet, Chip, OverflowMenu">
          <div className="flex flex-wrap items-center gap-2">
            <FilterSheet appliedCount={1} resultCount={24} onApply={() => undefined} onReset={() => undefined}>
              <label className="block text-small font-semibold">
                [демо] Точка
                <select className={INPUT}>
                  <option>[демо] Все точки</option>
                </select>
              </label>
            </FilterSheet>
            <OverflowMenu items={[{ id: 'x', icon: 'download', label: '[демо] Выгрузить в Excel', onSelect: () => setState('exported') }]} />
            <Chip label="[демо] Точка: Ресторан 1" onRemove={() => setState('chip')} />
          </div>
        </Block>
        <Block title="Sheet: ConfirmSheet, UndoToast">
          <div className="flex flex-wrap gap-3">
            <button type="button" className={SECONDARY_BUTTON} onClick={() => setConfirmOpen(true)}>
              [демо] Отменить отгрузку
            </button>
            <button type="button" className={SECONDARY_BUTTON} onClick={() => { setToast(true); setState('taken'); }}>
              [демо] Взять задачу
            </button>
          </div>
          <p data-testid="kit-state" className="text-small text-ink-muted">{state}</p>
          <ConfirmSheet
            open={confirmOpen}
            onClose={() => setConfirmOpen(false)}
            onConfirm={() => { setConfirmOpen(false); setState('cancelled'); }}
            title="[демо] Отменить отгрузку № 123?"
            consequence="[демо] Остаток склада вернётся на 12 кг."
            confirmLabel="[демо] Отменить отгрузку"
            cancelLabel="[демо] Не отменять"
          />
          {toast && <UndoToast message="[демо] Задача взята" onUndo={() => setState('released')} onDone={() => setToast(false)} />}
        </Block>
        <Block title="BarChart, Progress, Pill, Badge, Avatar">
          <div className="rounded-card bg-white p-4">
            <BarChart bars={WEEK} average={60} summary="[демо] Выше среднего на 12%" />
          </div>
          <div className="on-dark rounded-card bg-panel p-4">
            <Progress value={72} label="[демо] Занятость" />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Pill>[демо] Сегодня ▾</Pill>
            <Pill selected>[демо] Выбрано</Pill>
            <Badge label="3">3</Badge>
            <Avatar name="Демо Иванов" />
          </div>
          <EmptyState titleKey="kit.today.empty" />
          <button type="button" className={PRIMARY_BUTTON}>
            [демо] Главная кнопка
          </button>
          <p className="text-small text-ink-muted">{t('close')}</p>
        </Block>
      </div>
    </Screen>
  );
}
