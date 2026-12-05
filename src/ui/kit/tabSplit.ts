export type TabItem = {
  id: string;
  href: string;
  label: string;
  /** Число на вкладке = числу строк под ней. */
  count?: number;
  /** Якорь экскурсии; по умолчанию — id вкладки. */
  tourId?: string;
};

/** На телефоне видно не больше четырёх вкладок (L7). */
export const PHONE_TABS_MAX = 4;

/**
 * Делит вкладки на видимые и «Ещё». Порядок сохраняется; активная вкладка из «Ещё» меняется местами с последней
 * видимой — иначе человек не видел бы, где он.
 */
export function splitTabs(tabs: readonly TabItem[], activeId: string, max = PHONE_TABS_MAX): { visible: TabItem[]; overflow: TabItem[] } {
  if (tabs.length <= max) return { visible: [...tabs], overflow: [] };
  const activeIndex = tabs.findIndex((tab) => tab.id === activeId);
  const head = tabs.slice(0, max);
  if (activeIndex < max) return { visible: head, overflow: tabs.slice(max) };
  const swapped = [...head.slice(0, max - 1), tabs[activeIndex]];
  const overflow = tabs.filter((tab) => !swapped.includes(tab));
  return { visible: swapped, overflow };
}
