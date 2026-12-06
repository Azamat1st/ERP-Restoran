// Ожидание старта экскурсии (U-41). Пока экран занят (окно, ошибка, нет сети), ждём без ограничения и попытки не тратим:
// постоянный `[role=alert]` не гасит экскурсию навсегда, она стартует, когда экран освободится. Попытки считаются только
// на отрисовку целей на свободном экране.
export type PollOptions<T> = {
  isBusy: () => boolean;
  /** Собрать шаги; пусто — цели ещё не нарисованы. */
  build: () => readonly T[];
  onReady: (steps: readonly T[]) => void;
  intervalMs: number;
  /** Сколько раз проверить цели на свободном экране. */
  maxTries: number;
};

/** Возвращает функцию отмены. */
export function pollForTour<T>({ isBusy, build, onReady, intervalMs, maxTries }: PollOptions<T>): () => void {
  let tries = 0;
  const timer = setInterval(() => {
    if (isBusy()) return;
    tries += 1;
    const steps = build();
    if (steps.length > 0) {
      clearInterval(timer);
      onReady(steps);
    } else if (tries >= maxTries) clearInterval(timer);
  }, intervalMs);
  return () => clearInterval(timer);
}
