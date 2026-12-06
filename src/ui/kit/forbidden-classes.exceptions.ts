// Файлы, где ещё остались классы сырой палитры Tailwind. Список только сокращается: таск, переносящий экран
// на токены D·Nur, удаляет его файлы отсюда (тест `forbidden-classes.test.ts` сам покраснеет, если файл уже
// чист, а запись осталась). Когда список пуст — включается `--color-*: initial` в globals.css (U.3.1).
export const FORBIDDEN_CLASS_EXCEPTIONS: readonly string[] = [
  'src/app/a/act-as/page.tsx',
  'src/app/a/alerts/page.tsx',
  'src/app/a/directory/min-stock/page.tsx',
  'src/app/a/directory/products/import/ImportForm.tsx',
  'src/app/offline/page.tsx',
  'src/app/password/page.tsx',
  'src/ui/alerts/AlertCard.tsx',
  'src/ui/files/PhotoCapture.tsx',
  'src/ui/identity/ActingBanner.tsx',
  'src/ui/identity/EntityForm.tsx',
  'src/ui/identity/LocaleSwitch.tsx',
];
