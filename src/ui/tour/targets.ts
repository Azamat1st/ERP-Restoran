// Поиск цели шага на экране (клиент). Один якорь `data-tour` может стоять дважды (плитка и пункт панели, вкладки для
// телефона и компьютера): берём видимый и из нужной части экрана.
import type { TourStep } from './steps';

const isVisible = (el: HTMLElement) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';

export function findTarget(step: Pick<TourStep, 'selector' | 'scope'>): HTMLElement | null {
  const found = [...document.querySelectorAll<HTMLElement>(step.selector)].filter(
    (el) => isVisible(el) && !el.closest('[data-tour-layer]') && (step.scope === 'any' || (step.scope === 'main') === Boolean(el.closest('main'))),
  );
  return found[0] ?? null;
}

/** Якоря `data-tour` экрана раздела в порядке документа, один раз каждый; меню и боковая панель — не кнопки раздела. */
export function sectionTargets(): string[] {
  const ids = [...document.querySelectorAll<HTMLElement>('[data-tour]')]
    .filter((el) => isVisible(el) && !el.closest('nav, aside, [data-tour-layer]'))
    .map((el) => el.dataset.tour ?? '');
  return [...new Set(ids.filter(Boolean))];
}

/** Что-то уже перекрывает экран: окно, лист, ПИН-панель. Экскурсия поверх него не стартует. */
export function isScreenBusy(): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  return Boolean(document.querySelector('[role="dialog"]:not([data-tour-layer] *), [role="alertdialog"], [role="alert"]'));
}
