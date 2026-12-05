// Человеческое имя устройства по User-Agent: «Chrome · Android». Разбор грубый, как и нужно для списка входов; незнакомое — null.
const BROWSERS: ReadonlyArray<readonly [RegExp, string]> = [
  [/edg(?:e|a|ios)?\//i, 'Edge'], [/opr\/|opera/i, 'Opera'], [/yabrowser/i, 'Yandex'], [/samsungbrowser/i, 'Samsung'],
  [/firefox|fxios/i, 'Firefox'], [/chrome|crios/i, 'Chrome'], [/safari/i, 'Safari'],
];
const SYSTEMS: ReadonlyArray<readonly [RegExp, string]> = [
  [/android/i, 'Android'], [/iphone|ipad|ipod/i, 'iOS'], [/windows/i, 'Windows'], [/mac os x|macintosh/i, 'macOS'], [/linux/i, 'Linux'],
];

const firstMatch = (table: ReadonlyArray<readonly [RegExp, string]>, text: string) => table.find(([pattern]) => pattern.test(text))?.[1] ?? null;

export function deviceLabel(userAgent: string | null): string | null {
  if (!userAgent) return null;
  const parts = [firstMatch(BROWSERS, userAgent), firstMatch(SYSTEMS, userAgent)].filter((p): p is string => p !== null);
  return parts.length > 0 ? parts.join(' · ') : null;
}
