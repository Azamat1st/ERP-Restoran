import { Icon } from './Icon';
import { DELTA_ICON, DELTA_TEXT_CLASSES, DELTA_TEXT_CLASSES_ON_DARK, deltaTone } from './tone';

/**
 * «↗ 12% к вчера»: цвет и стрелка всегда вместе (цвет один не читается). `change` — разница (новое − прежнее),
 * `text` — уже готовая подпись («12% к вчера»), формат считает экран. `lowerIsBetter` — для долгов и потерь.
 */
export function Delta({ change, text, lowerIsBetter, onDark = false }: { change: number; text: string; lowerIsBetter?: boolean; onDark?: boolean }) {
  const direction = deltaTone(change, { lowerIsBetter });
  const color = (onDark ? DELTA_TEXT_CLASSES_ON_DARK : DELTA_TEXT_CLASSES)[direction];
  return (
    <span className={`inline-flex items-center gap-0.5 text-small font-semibold ${color}`}>
      <Icon name={DELTA_ICON[change === 0 || !Number.isFinite(change) ? 'flat' : change > 0 ? 'up' : 'down']} size={14} />
      {text}
    </span>
  );
}
