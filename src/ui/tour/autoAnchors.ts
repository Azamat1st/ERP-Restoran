// Якоря кнопок «по подписи» (U-47): кнопка экрана без своего `data-tour` получает его по подписи, которая записана в
// `help.<раздел>.label.<цель>` или `help.common.label.<цель>` (варианты через «|»). Так одно объяснение («Сохранить»,
// «Назад») покрывает все экраны, а логика экранов не меняется. Подпись в каждом языке своя — цель одна.
type Messages = Record<string, unknown>;

/** Что считается кнопкой экрана. */
export const ANCHORABLE = 'button, [role="button"], [type="submit"], a[class*="rounded-btn"], a[class*="rounded-full"]';
/** Что кнопкой раздела не считается: меню, слой экскурсии, уже размеченное и строки списка. */
export const NOT_ANCHORABLE = 'nav, aside, [data-tour-layer], [data-tour], tr, li, [role="row"], [role="listitem"]';

const APOSTROPHES = /[ʻʼ‘’`´]/g;
export const normalizeCaption = (s: string): string => s.replace(APOSTROPHES, "'").replace(/\s+/g, ' ').trim().toLowerCase();

const asRecord = (v: unknown): Messages => (v && typeof v === 'object' ? (v as Messages) : {});

/** Подпись → цель. Свои подписи раздела сильнее общих. */
export function captionIndex(messages: Messages, sectionId: string | null): Map<string, string> {
  const help = asRecord(messages.help);
  const index = new Map<string, string>();
  const sources = [sectionId ? asRecord(asRecord(help[sectionId]).label) : {}, asRecord(asRecord(help.common).label)];
  for (const labels of sources) {
    for (const [target, value] of Object.entries(labels)) {
      if (typeof value !== 'string') continue;
      for (const caption of value.split('|')) {
        const key = normalizeCaption(caption);
        if (key && !index.has(key)) index.set(key, target);
      }
    }
  }
  return index;
}

/** Цель кнопки по её подписи; «Убрать фильтр: Период» → по части до двоеточия. */
export function targetByCaption(index: ReadonlyMap<string, string>, caption: string): string | undefined {
  const full = normalizeCaption(caption);
  const exact = index.get(full) ?? index.get(full.split(':')[0].trim());
  if (exact) return exact;
  // Подпись с числом или названием («Показать 5»): в словаре на её месте звёздочка — «Показать *», «* tani koʻrsatish».
  for (const [key, target] of index) {
    const star = key.indexOf('*');
    if (star < 0) continue;
    const [head, tail] = [key.slice(0, star), key.slice(star + 1)];
    if (full.length > head.length + tail.length && full.startsWith(head) && full.endsWith(tail)) return target;
  }
  return undefined;
}

/** Ставит `data-tour` кнопкам без него; возвращает, сколько поставлено. */
export function tagButtons(root: ParentNode, index: ReadonlyMap<string, string>): number {
  let tagged = 0;
  for (const el of root.querySelectorAll<HTMLElement>(ANCHORABLE)) {
    if (el.closest(NOT_ANCHORABLE)) continue;
    const target = targetByCaption(index, el.getAttribute('aria-label') ?? el.textContent ?? '');
    if (!target) continue;
    el.setAttribute('data-tour', target);
    tagged += 1;
  }
  return tagged;
}
