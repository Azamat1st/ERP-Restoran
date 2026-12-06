// Лист «?» (U-39): те же объяснения, что в экскурсии раздела, в том же порядке. Цели берёт тот же поиск `sectionTargets`,
// тексты — тот же `sectionStepsFor`, поэтому список и экскурсия не расходятся.
import { resolveText, sectionStepsFor } from './steps';
import { sectionTargets } from './targets';

export type ButtonHelp = { id: string; title: string; text: string };
type Messages = Record<string, unknown>;

/** Чистая часть: кнопки по списку целей. `titleOf` — подпись кнопки на экране, когда у цели нет своего названия. */
export function buttonHelpFor(messages: Messages, sectionId: string, targets: readonly string[], titleOf: (id: string) => string = () => ''): ButtonHelp[] {
  return sectionStepsFor(messages, sectionId, targets).flatMap((step) => {
    const text = resolveText(messages, step.textKeys);
    if (!text) return [];
    const title = (step.titleKey ? resolveText(messages, [step.titleKey]) : undefined) ?? titleOf(step.id);
    return [{ id: step.id, title, text }];
  });
}

const labelOf = (id: string): string => {
  const el = document.querySelector<HTMLElement>(`[data-tour="${id}"]`);
  return el?.getAttribute('aria-label') ?? el?.textContent?.trim() ?? '';
};

/** Кнопки открытого экрана с их объяснениями (клиент). */
export const buttonHelpOnScreen = (messages: Messages, sectionId: string): ButtonHelp[] =>
  buttonHelpFor(messages, sectionId, sectionTargets(), labelOf);
