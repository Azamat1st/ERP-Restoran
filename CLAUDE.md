<!-- autopilot:start -->
# ERP для сети ресторанов

Веб-система учёта движения товаров для сети из 6 ресторанов и 1 маркета: закупщик, менеджеры точек, приёмщики цеха и склада, два администратора с отчётами.

## Команды

Стек: Next.js 16 (App Router) · React 19 · TypeScript · PostgreSQL 17 (локально Homebrew, :5432) · Drizzle · next-intl (ru/uz) · Vitest · Playwright.

| Команда | Что делает |
|---|---|
| `npm install && npm run db:setup` | зависимости; создаёт `erp_dev`, `erp_test`, `erp_e2e` и применяет миграции (повторно — безопасно) |
| `npm run dev` | http://localhost:3000 на `erp_dev` |
| `npm test` | Vitest на `erp_test`, файлы по одному |
| `npx vitest run <путь>.test.ts` | один файл тестов |
| `npm run test:e2e` | Playwright: сборка + `next start` на :3100, база `erp_e2e` |
| `npm run lint` / `npm run typecheck` / `npm run build` | ESLint (держит границы модулей) / `tsc --noEmit` / прод-сборка |

## Подводные камни

- Два прогона `npm test` одновременно ломают друг друга: оба сбрасывают одну базу `erp_test`. Для параллельной работы — своя база: `createdb erp_<имя>_test`, затем `DATABASE_URL_TEST=postgresql://localhost:5432/erp_<имя>_test npm test` (переменная окружения сильнее `.env`; `resetDb` чистит только базы `*_test` / `*_e2e`).
- `npm run build` под запущенным `next start`/e2e затирает его вывод — сначала остановить сервер.
- Проверять занятость машины `pgrep -f "next build|next start|playwright test" > /dev/null && echo busy`, **не `pgrep -fl`**: `-l` печатает командные строки чужих процессов (MCP-серверы) вместе с ключами API.
- `messages/<ns>.json` — плоские: имя файла и есть пространство имён; обёртка `{ "<ns>": … }` внутри файла выводит на экран сырые ключи.
- В Next 16 `middleware.ts` устарел: проверка Origin и cookie `did` живут в `src/proxy.ts`.
- Журнал (`documents`, строки, события, движения, `entity_events`) защищён триггерами: UPDATE/DELETE запрещены, кроме перечисленного в `drizzle/0002`, `0004`, `0005` (шапка — только с `current_revision` +1). Исправление — новой записью.
- У колонок времени нет DEFAULT в базе: домен всегда пишет `ctx.now`.

## Как здесь работает Autopilot

Сборка ведётся навыком `/autopilot`. Требования, спецификация и таски — в `.autopilot/`.
Прогресс — `.autopilot/dashboard.html`. Правило: требование из `manifest.md`
может снять только пользователь.

Если работа продолжается — скажи «продолжи автопилот»: состояние поднимется
из `.autopilot/state.js`, переспрашивать ничего не нужно.
<!-- autopilot:end -->
