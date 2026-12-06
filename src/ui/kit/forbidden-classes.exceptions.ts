// Файлы, где ещё остались классы сырой палитры Tailwind. Список только сокращается: таск, переносящий экран
// на токены D·Nur, удаляет его файлы отсюда (тест `forbidden-classes.test.ts` сам покраснеет, если файл уже
// чист, а запись осталась). Когда список пуст — включается `--color-*: initial` в globals.css (U.3.1).
export const FORBIDDEN_CLASS_EXCEPTIONS: readonly string[] = [];
