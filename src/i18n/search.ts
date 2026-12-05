// Поиск «по первым буквам» (U-12): регистр, «ё» = «е», узбекские апострофы (ʻ ʼ ’ ‘ `) = обычный ', лишние пробелы.
// Чистый файл: им пользуются и браузерные компоненты.
const APOSTROPHES = /[ʻʼ’‘`´]/g;

export function normalizeSearch(text: string): string {
  return text.toLowerCase().replace(/ё/g, 'е').replace(APOSTROPHES, "'").replace(/\s+/g, ' ').trim();
}

/** Каждое слово запроса — начало слова или часть названия: «вар» находит «Варшавское Шоссе», «шос вар» — тоже. */
export function matchesSearch(query: string, text: string): boolean {
  const words = normalizeSearch(query).split(' ').filter(Boolean);
  if (words.length === 0) return true;
  const haystack = normalizeSearch(text);
  return words.every((word) => haystack.includes(word));
}
