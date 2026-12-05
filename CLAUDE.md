<!-- autopilot:start -->
# ERP для сети ресторанов

Веб-система учёта движения товаров для сети из 6 ресторанов, 1 маркета, склада и цеха. Пользователи: закупщик (с телефона, в том числе без сети), менеджеры точек, приёмщики цеха и склада, два администратора с панелью, журналом и отчётами.

## Команды

Стек: Next.js 16 (App Router) · React 19 · TypeScript strict · PostgreSQL 17 (локально Homebrew, :5432) · Drizzle · next-intl (ru/uz) · Tailwind 4 · Vitest · Playwright. Node ≥ 22, npm.

| Команда | Что делает |
|---|---|
| `npm install && npm run db:setup` | зависимости; создаёт `erp_dev`, `erp_test`, `erp_e2e` и применяет миграции (повторно — безопасно) |
| `npm run dev` | http://localhost:3000 на `erp_dev`; пустая база уводит на `/setup` (первый админ и точки) |
| `npm test` | Vitest на `erp_test`: миграции перед прогоном, файлы по одному |
| `npx vitest run src/domain/<модуль>/<файл>.test.ts` | один файл тестов |
| `npx vitest run --coverage` | покрытие слоя домена (`src/domain/**`), html — в `coverage/` |
| `npm run test:e2e` | Playwright: миграции `erp_e2e` → `npm run build` → `next start` на :3100; проекты `phone` (Pixel 7) и `desktop` |
| `npx playwright test e2e/<файл>.spec.ts` | один спек (сборка всё равно идёт) |
| `npm run lint` / `npm run typecheck` / `npm run build` | ESLint (границы веб ↔ база ↔ домен) / `tsc --noEmit` / прод-сборка |
| `npm run db:migrate` | миграции из `drizzle/` к `DATABASE_URL` |
| `npm run db:generate` | drizzle-kit: новая миграция по `src/db/schema/` |

## Структура

```
drizzle/              SQL-миграции и meta/_journal.json; триггеры журнала — 0002, 0004, 0005
e2e/                  Playwright-спеки; support/ — сброс erp_e2e (db.ts), вход, PIN, чтение xlsx, счётчик экранов (ui.ts)
messages/{ru,uz}/     словари next-intl: <namespace>.json, у ru и uz одни и те же файлы и ключи
scripts/              db-setup, db-migrate, seed-demo (точки «[демо] …» после /setup), make-icons
src/
  app/                маршруты: a/ админ, p/ закупщик, l/ точка, doc/[id], history, notifications, profile, login, setup, api/, sw.js
  ui/                 веб-компоненты: kit/ общий кит, identity/ сессия и act_as, table/ DataTable, alerts/, dashboard/, receiving/, files/, badges/, feedback/
  domain/             слой домена: папка на модуль, index.ts — публичное API, register.ts — тревоги и фоновые задачи
  db/                 client.ts (пул на globalThis), schema/ (Drizzle, по файлу на модуль), migrate.ts
  i18n/               next-intl: request.ts, слияние словарей (messages.ts), cookie locale, format.ts
  offline/            закупка без сети: outbox, IndexedDB, service worker, forgetOfflineUser
  testkit/            resetDb, makeWorld, fakePhoto; global-setup и setup Vitest
  proxy.ts            cookie did и проверка Origin (бывший middleware)
  instrumentation.ts  старт сервера: assertConfig → initDomain → startJobs
```

## Ключевые файлы

- `src/domain/platform/index.ts` — `Result`/`ok`/`err`/`validationError`, `withTx`, `clock`, `config`, `nextNumber`, `recordEntityEvent`, `registerJob`, списки `ROLES`, `DOC_TYPES`, `DOC_STATUSES`… — брать отсюда, своих не объявлять; типы `Ctx`, `Actor`, `Money`, `Qty` — `platform/types.ts`.
- `src/domain/init.ts` — `initDomain()`: зовёт `register()` всех модулей; флаг на `globalThis`.
- `src/domain/identity/permissions.ts` — матрица прав `can()`, единственное место «можно ли»; экран только прячет кнопки.
- `src/domain/ledger/documents.ts` — `createDocument`, `transition`, `postMovements`, `reviseDocument`, `cancelDocument`, правило движений `MOVEMENT_RULE`, блокировка остатка.
- `src/domain/ledger/access.ts` — `toLocationOf`, `fromLocationOf`, `isBlindFor`, `canSee`, `seesMoney`; `ledger/view.ts` — `getDocument`, `lockDocument`, метки документа.
- `src/domain/receiving/window.ts` — окно пересчёта (`recountWindowFor`, `isRecountWindowOpen`); `src/domain/movement/pointStock.ts` — `isBookHidden`.
- `src/domain/movement/stockOps.ts` — общая проверка перерасхода и задача минимума после списаний остатка.
- `src/domain/purchasing/prices.ts` — `valuationPriceSql`, `getValuationPrice`, `getLinePrice`.
- `src/domain/reports/registry.ts` + `defs/<reportId>.ts` + `queries/sql.ts` (`sqlReport`) + `engine.ts` + `export.ts`; `defs/common.ts` — доступы, области, `REVISED_SQL`.
- `src/domain/reports/plusesMinuses.ts`, `zonedTime.ts`, `awaiting.ts`, `dashboard.ts`/`dashboardSql.ts` — общие правила отчётов и панели.
- `src/domain/alerts/registry.ts`, `alerts.ts`, `notifications.ts`; `src/db/schema/index.ts` — все таблицы.
- `src/ui/identity/server.ts` — `currentCtx`, `adminCtx`, `actionCtx`, `homeFor`, cookies `sid` и `act_as`.
- `src/ui/kit/guard-action.ts` (`guardAction`), `src/ui/kit/submit.ts` (`useSubmit`), `src/ui/kit/Screen.tsx` — каркас любого экрана и формы.
- `src/app/p/access.ts` (`purchaserAccess`), `src/app/p/purchase/send.ts` (`sendPurchase`), `src/app/l/operations.ts` (`POINT_OPERATIONS` — кнопки точки по типу), `src/app/doc/[id]/correction.ts` (`transferRights`).
- `src/offline/outbox.ts`, `src/offline/reset.ts`, `src/app/sw.js/route.ts` — офлайн-закупка.
- `src/testkit/world.ts` — общий мир тестов; `eslint.config.mjs` + `src/boundaries.test.ts` — границы.

## Архитектура

- Один Next-процесс. **Домен** (`src/domain/`) — чистый TS без React, Next и HTTP. **Веб** (`src/app`, `src/ui`, `src/i18n`, `src/proxy.ts`) переводит запрос в вызов домена, а `Result` — в экран.
- Модули: `platform` (БД, транзакции, конфиг, часы, номера, `entity_events`, фоновые задачи) · `identity` (учётки, работники с PIN, сессии, права, первый запуск) · `catalog` (точки, товары, поставщики, минимумы, настройки и пороги, импорт Excel) · `files` (фото в `UPLOAD_DIR`) · `ledger` (документы, строки, фото, события, движения) · `purchasing` (закупки, задачи закупщика, проверки цены, дубля и чека, цены) · `receiving` (приёмки, накладные, расхождения, допуски, сроки) · `movement` (заявки, сборка, отгрузки, выдача, выпуск, списания, возвраты, инвентаризация) · `alerts` (тревоги, уведомления) · `reports` (панель, отчёты, выгрузка, счётчики; ничего не пишет) · `feedback` (предложения).
- Модуль пишет только в свои таблицы; запись и смена статусов — только через функции владельца (документы, строки, движения пишет только `ledger`). Читать чужие таблицы SQL-ом в запросах на чтение можно (у `reports` это основной режим), но правило чтения — куда идёт документ, цена оценки, последняя цена, границы дня в поясе бизнеса — берётся экспортированной функцией или SQL-фрагментом владельца, без копии (пример — `valuationPriceSql`).
- ESLint держит границы импортов: веб не импортирует `drizzle-orm`, `pg`, `@/db`; домен не импортирует `@/app`, `@/ui`, React, Next и не зовёт `new Date()`/`Date.now()` (кроме `platform/clock.ts`). `src/offline`, `src/testkit`, `scripts` под правила не попадают; между модулями домена линта нет — известные взаимные импорты: purchasing ↔ receiving, purchasing ↔ movement, `ledger/access.ts` → `receiving/window`.
- Две формы функций: **команда** `(ctx, input) => Promise<Result<T>>` сама открывает `withTx`, первым делом zod-схема и `can()`; **внутренняя** `(tx, ctx | sys, args)` зовётся внутри чужой транзакции и прав не проверяет; при отказе бросает `DomainFailure` (`fail()`), команда превращает его в `Result` через `catchFailure`.
- Поток записи: форма (`useSubmit`) → server action (`'use server'`, `guardAction(name, fn)`, ctx из `src/ui/identity/server.ts`) → команда → внутренние функции других модулей → `ledger.createDocument` / `postMovements` → `alerts.raise` в той же транзакции. Чтение: серверная страница → `currentCtx()`/`adminCtx()` → команда.
- Route handlers — только стабильный HTTP: `/api/purchases`, `/api/purchaser/bootstrap`, `/api/photos`, `/api/files/[id]`, `/api/reports/[reportId]/export`, `/api/badges`, `/api/health`, `/offline/whoami`, `/sw.js`, импорт товаров `/a/directory/products/import/{preview,template}`. Всё остальное — server actions. `/` — `src/app/route.ts` (307 на главную роли).
- **Журнал только на вставку.** Триггеры запрещают UPDATE/DELETE у `document_lines`, `document_photos`, `document_events`, `stock_movements`, `entity_events`, `receipt_invoices`, `receipt_invoice_lines`, `discrepancy_lines`, `alert_events`, `auth_attempts`, `change_log`. У `documents` меняются только `status`, `accepted_at`, `cancelled_at`, `photo_flag` (один раз из `null`) и `current_revision` (ровно +1); 8 полей шапки — только в том же UPDATE, где ревизия +1.
- Исправление — `reviseDocument`: строки новой ревизии, обратные и новые движения, событие `revised` со старой шапкой в `data.before` (её триггер не проверяет — обязанность функции). Отмена — `cancelDocument`: обратные движения и `cancelled`. Метка «исправлен» — `REVISED_SQL` (у инвентаризации ревизия 2 пишется при завершении и исправлением не считается).
- События рабочих сущностей (заявка, задача, расхождение, предложение, черновик инвентаризации) — только `recordEntityEvent` из `platform`.
- **Остаток = сумма `stock_movements`.** Правило по виду (`MOVEMENT_RULE`): приёмка и выпуск +1, отгрузка, возврат поставщику, выдача, списание −1, инвентаризация — разница «насчитано − учёт», закупка 0 (товар приходит приёмкой). Остатки показываются у складов и цехов (`STOCK_LOCATION_TYPES`).
- Каждая запись, уменьшающая остаток, зовёт `purchasing.ensureMinStockTask`. Перерасход — предупреждение, а не запрет: VALIDATION `movement.ship.overdraft` с `meta.overdraft[]`, остаток читается до блокировки точки (две параллельные отгрузки обе пройдут предупреждение).
- **Порядок блокировок:** сначала документы `FOR UPDATE` (`lockDocument`), потом точки — `pg_advisory_xact_lock(7001, hashtext(locationId))` в отсортированном порядке (ставит сама запись движений). Отгрузка: заявка → документ → точки; исправление и отмена отгрузки: документ → заявка; расхождение инвентаризации `FOR UPDATE` — после документа. Повтора при `40P01` в `withTx` нет.
- **Слепота.** Принимающая сторона входящего (закупка, отгрузка) видит его без количеств, цен и фото до приёмки и пока открыто окно пересчёта — `isBlindFor(actor, doc, recountWindow)`; админ, автор и отправитель видят всё. «Куда» — только `toLocationOf` / `fromLocationOf`, в SQL — фрагмент `toLocationSql(alias?)` рядом с ними (его берут `reports/awaiting.ts`, просрочки и отчёты).
- **Слепой подсчёт.** Пока на точке инвентаризация в `counting`, учёт скрыт от не-админа — единственное правило `isBookHidden(tx, ctx, locationId)`; его зовут `/l/stock`, лист сборки, перерасход и отчёт `balances`. Новое место, показывающее учёт точки, обязано звать его же.
- Статус заявки считается по строкам при чтении — `requestStatuses(tx, ids)`; колонка `requests.status` верна только для `closed` и `cancelled`. Права на исправление и отмену отгрузки — только `isSenderSide` (`@/domain/movement`).
- **Деньги** — целые копейки (`Money`); видят только админ и закупщик (`seesMoney`). Движок отчётов вырезает колонки и итоги `money` у остальных (`visibleColumns`); тревоги ролям без денег отдают только объявленные неденежные поля `data` (`visibleData`, список разрешённых). Символ валюты — значение настроек, «₽» в коде не пишется.
- **Цена оценки** — одно правило `valuationPriceSql(productIdExpr, atExpr)` (`LEFT JOIN LATERAL (…) vp ON true`, `null` — закупок не было): списания и возвраты в плюсах и минусах, «отгружено/принято ₽» на панели, отгрузки в отчёте `received`; «последняя цена» — `lastPurchasePriceSql` там же. Внутренние алиасы таких фрагментов — с префиксом `vp_`: фрагмент подключается в чужой запрос, и короткие `d`/`dl` молча перекрывают внешние выражения.
- **Отчёты — определения.** `REPORTS` в `src/domain/reports/registry.ts`, по файлу `defs/<reportId>.ts`: колонки, фильтры, `access`, `scope`, `query`. Один `query` питает экран (`<DataTable reportId>` из `@/ui/table`) и выгрузку (`GET /api/reports/:reportId/export`, `.xlsx` потоком, > 100 000 строк — VALIDATION); итоги — из одного `query.totals`. Отчёт без `query` отвечает `NOT_FOUND`.
- `sqlReport({ base, toRow, enrich? })`: база обязана отдавать текстовые `sort_key` и `row_id`, страницы — по ключу. Подписи — `reports.title.<id>`, `reports.col.<id>`, `reports.filter.<id>`; фильтры живут в адресе страницы (`filtersToQuery` / `queryToFilters`).
- Панель `/a` — `getAdminDashboard`; число на плитке считается тем же условием, что строки отчёта по её ссылке. Плюсы и минусы — один источник `summarizePlusesMinuses` / `plusesMinusesSql` для отчёта `pluses_minuses` и панели; «минус вне допуска» — только строки приёмки вне допуска и недостачи инвентаризации.
- Журнал `/a/journal` — отчёт `journal`: время без смещения — местное время пояса бизнеса (`reports/zonedTime.ts` поверх общих правил дня); «Показать в журнале» — `journalHref` / `<ShowInJournal>` из `src/ui/dashboard/`. `/history` у админа уводит на `/a/journal`.
- **Тревоги.** 8 видов регистрирует владелец причины в своём `register.ts`: `purchasing` — `price_growth`, `purchase_duplicate`, `receipt_total_mismatch`; `receiving` — `receipt_discrepancy`, `not_received`, `unplanned_delivery`; `movement` — `transfer_without_request`, `inventory_shortage`.
- `alerts.raise(tx, { type, dedupeKey, … })` — в транзакции причины, ключ `<type>:<id>`; `autoClose`, `notify`. Действие с `onAction` обрабатывает владелец причины; `isAsk` («Спросить …») ждёт `explain` от ответственного. Каждое поле `data` объявляется в `fields` с форматом: необъявленный ключ уходит всем ролям как есть. Карточку рисует `AlertCard` (`@/ui/alerts`) по `fields` — её не правят.
- Фоновые задачи — `registerJob` в `register.ts`: `receiving.overdueCheck` (5 мин), `files.deleteOrphanPhotos` (сутки); запускает только сервер (`startJobs`), в тестах — нет.
- **Вход и роли.** `admin` (активных ≤ 2 и ≥ 1), `purchaser`, `point_manager`, `cex_receiver`, `warehouse_receiver`; главные `/a`, `/p`, `/l` (`homeFor`). Работники без учётки подтверждают выдачу, перевозку и предложения PIN-ом (`verifyWorkerPin`); лимиты попыток — `src/domain/identity/attempts.ts`.
- Сессия — cookie `sid` (HttpOnly, 30 дней, продлевает `actionCtx`), устройство — cookie `did` из `src/proxy.ts`; он же отвечает 403 на POST в `/api/*` с cookie и чужим Origin. Редиректы (setup, вход с `next`, временный пароль) делает клиентский `GateRedirect`; каждый защищённый layout сам: нет ctx — ничего не рисует, чужая роль — `<NoAccess />`.
- **«Работать за точку».** Админ выбирает на `/a/act-as` точку или «Закупщик» → cookie `act_as` (id точки или `purchaser`); `buildCtx` кладёт проверенную активную точку в `ctx.actingLocationId` (у сотрудника — всегда точка учётки). `/l` требует `actingLocationId`, `/p` — закупщика или админа с `act_as=purchaser`. Такие документы несут «выполнил админ» и «не вслепую»; `can()` пропускает админа всюду, кроме «автор входящего не принимает его».
- **Офлайн-закупка.** Новая закупка всегда идёт через очередь: `sendPurchase` → `outbox` (IndexedDB `erp-offline`: `outbox`, `bootstrap`, `drafts`) → `POST /api/purchases` (multipart, фото и документ одной транзакцией). Ключ записи = ключ идемпотентности; `clientCreatedAt` — первое «Сохранить», `clientSentAt` — каждая попытка.
- Попытка несёт `X-Outbox-Owner`; несовпадение с сессией — 401, запись ждёт входа владельца. Владельца устройства назначают только `/p` онлайн или `GET /offline/whoami`. Service worker (`src/app/sw.js/route.ts`, кэш `erp-shell-<BUILD_ID>`) кэширует только `/p/purchase` и `/offline`. Справочник с ценами для офлайна — `GET /api/purchaser/bootstrap` (`bootstrapCache`).

## Соглашения кода

- Ошибки домена — `Result` с `ErrorCode` и ключом перевода (`err(code, messageKey, { fields, meta })`); исключения — только поломки: `guardAction` пишет их в лог и отдаёт `{ crash: { requestId } }` → «Что-то пошло не так (код …)». HTTP-коды — `HTTP_STATUS_BY_CODE`, тело ответа — всегда `Result`.
- `withTx` коммитит, если `fn` вернул `err(...)`, и откатывает, если бросил (`fail()`). Отказ, который должен сохранить запись (неверный PIN), возвращают, а не бросают.
- Время в домене — только `ctx.now` (у фоновых — `SysCtx.now`); тесты двигают часы `clock.set` / `w.setNow` (`clock.set` вне Vitest бросает).
- Каждая создающая команда принимает `idempotencyKey`: повтор того же автора → тот же результат с `replayed: true`, чужой автор с тем же ключом → CONFLICT `ledger.idempotencyKeyTaken`. Справочники без колонки ключа выводят id из (сущность, автор, ключ) — `idempotentId` / `uniqueViolation` из `@/domain/identity/idempotency`.
- Исправления после приёмки несут `expectedRevision`; устаревшая → CONFLICT `receiving.err.staleRevision`.
- `Qty` — в базовой единице товара (кг и л до 3 знаков, шт целое); перевод из упаковок — `toBaseQty` / `parseQty` в `catalog/units.ts`.
- Браузерный код импортирует из домена только чистые файлы: `<модуль>/types`, `platform/result`, `catalog/units`, `purchasing/warnings`; остальное тянет `pg`.
- Переводы: `messages/<locale>/<ns>.json`, ключ экрана — `<ns>.<ключ>`; модуль пишет свои namespace, ключи ошибок модуля — в его namespace, общие подписи (виды документов, статусы, роли, единицы) — `common`, тексты `ErrorCode` — `errors`. В файлах (xlsx, шаблон импорта) — `translator(locale)` из `catalog/translate.ts`.
- Даты на экране — `formatDateTime(…, { locale, timeZone: settings.timezone })` из `src/i18n/format.ts`; деньги — `formatMoney`, количества — `formatQty`; ввод денег — `<MoneyInput>` (рубли на экране, копейки наружу).
- Экраны собираются из кита `src/ui/kit/` (`Screen`, `QtyInput`, `MoneyInput`, `ProductPicker`, `PinPad`, `EmptyState`, `StatusBadge`, `FormStatus`, `FieldError`, `DraftPrompt`); свои аналоги не пишут.
- Справочные данные не выдумываются: названия-заготовки с видимой пометкой («Ресторан 1», «[демо]»). Коммиты — conventional (`feat:`, `fix:`, `test:`, `chore:`).

## Окружение

Читается из `.env` (скрипты — `--env-file-if-exists`, Vitest и Playwright — `process.loadEnvFile`); переменная окружения сильнее файла. Без `DATABASE_URL` или `APP_URL` сервер не стартует (`assertConfig`).

- `DATABASE_URL` — база приложения (`erp_dev`), цель `db:migrate` и drizzle-kit.
- `DATABASE_URL_TEST` — база Vitest (`erp_test`); Vitest подставляет её в `DATABASE_URL`.
- `DATABASE_URL_E2E` — база Playwright (`erp_e2e`); без неё `playwright.config.ts` падает сразу.
- `APP_URL` — адрес приложения (URL); по нему `src/proxy.ts` сверяет Origin.
- `UPLOAD_DIR` — каталог фото (по умолчанию `.data/uploads`; Vitest и e2e берут свои подкаталоги `.data/`, их задают `vitest.config.ts` и `playwright.config.ts`).
- `COOKIE_SECURE` — `true`/`false`, флаг Secure у cookies `sid`, `did`, `act_as` (e2e — `false`).
- `LOG_LEVEL` — `debug | info | warn | error` (по умолчанию `info`; тесты и e2e — `warn`).

## Тесты

- Vitest: `src/**/*.test.ts` рядом с кодом, среда node, файлы строго по одному; `src/testkit/global-setup.ts` применяет миграции, `src/testkit/setup.ts` зовёт `initDomain()`.
- Шов — публичные команды и чистые функции домена против настоящей `erp_test`: `resetDb()` в `beforeEach`, `makeWorld()` даёт `ctx` всех ролей (`admin`, `admin2`, `purchaser`, `purchaser2`, `warehouse`, `cex`, `rest1`, `rest2`, `market`), точки, работников с PIN, товары, поставщиков; `fakePhoto(ctx)`. Логин каждого = ключ в `ctx`, пароль — `WORLD_PASSWORD`.
- Принято: у каждой команды тест «своя роль и точка — да, чужая — `FORBIDDEN`»; у создающей — тест повтора ключа. Внутренние функции отдельно не тестируются. Отчёт с областью автора — тест, что чужой сотрудник не видит чужих строк.
- Своя база для параллельной работы: `createdb erp_<имя>_test`, затем `DATABASE_URL_TEST=postgresql://localhost:5432/erp_<имя>_test npm test` (`resetDb` чистит только `*_test` / `*_e2e`).
- e2e: `e2e/*.spec.ts`, один воркер, сервер — прод-сборка на :3100 с `erp_e2e` (`COOKIE_SECURE=false`). Данные готовятся доменными функциями в процессе Playwright: в начале спека `process.env.DATABASE_URL = process.env.DATABASE_URL_E2E` и `UPLOAD_DIR`, импорт `../src/...`, `resetE2eDb()` из `e2e/support/db.ts`; образец — `e2e/journal-alerts.spec.ts`.
- Спек регистрирует только недостающие виды тревог: `if (!alertTypeDef('<вид>')) registerAlertType(...)` (`alertTypeDef` — из `src/domain/alerts/registry.ts`).
- Офлайн-сценарии — только в проекте `phone`; `context.setOffline(true)` в Chromium режет и запросы service worker. Отказ сервера имитируется `route.fulfill` с настоящей формой `Result`.
- `e2e/inventory.spec.ts` нажимает каждую кнопку `POINT_OPERATIONS` на телефоне и проверяет, что страница не шире экрана — новые кнопки точки попадают в проверку сами.

## Подводные камни

- Два прогона `npm test` одновременно ломают друг друга: оба сбрасывают одну базу `erp_test`. Для параллельной работы — своя база: `createdb erp_<имя>_test`, затем `DATABASE_URL_TEST=postgresql://localhost:5432/erp_<имя>_test npm test` (переменная окружения сильнее `.env`; `resetDb` чистит только базы `*_test` / `*_e2e`).
- `npm run build` под запущенным `next start`/e2e затирает его вывод — сначала остановить сервер.
- Проверять занятость машины `pgrep -f "next build|next start|playwright test" > /dev/null && echo busy`, **не `pgrep -fl`**: `-l` печатает командные строки чужих процессов (MCP-серверы) вместе с ключами API.
- `messages/<ns>.json` — плоские: имя файла и есть пространство имён; обёртка `{ "<ns>": … }` внутри файла выводит на экран сырые ключи.
- В Next 16 `middleware.ts` устарел: проверка Origin и cookie `did` живут в `src/proxy.ts`.
- Журнал (`documents`, строки, события, движения, `entity_events`) защищён триггерами: UPDATE/DELETE запрещены, кроме перечисленного в `drizzle/0002`, `0004`, `0005` (шапка — только с `current_revision` +1). Исправление — новой записью.
- У колонок времени нет DEFAULT в базе: домен всегда пишет `ctx.now`.
- `next build` проверяет типы и в тестовых файлах: недописанный `*.test.ts` валит сборку и e2e всем, кто работает параллельно. Держать тесты компилируемыми всё время.
- Полный `npm run test:e2e` гоняет спеки в общих воркерах: регистрировать в спеке только недостающие виды тревог (другие спеки уже регистрируют `price_growth`), иначе «вид тревоги уже зарегистрирован». После правки общих файлов (вход, макеты, кит) гонять полный e2e, а не только свой спек.
- Любой новый путь входа или выхода обязан звать `forgetOfflineUser()` из `src/offline/reset.ts` — иначе цены и черновики прежнего закупщика остаются на общем телефоне. На входе стирать до запроса: асинхронное стирание после ответа проигрывает перезагрузке `/login` и теряет `next`.
- `isBlindFor(actor, doc, recountWindow)` — окно пересчёта обязательный параметр (`recountWindowFor`); без него вызов не компилируется. Фото входящего в окне пересчёта приёмщику тоже не отдаются.
- Пояс бизнеса — только `src/domain/platform/businessDay.ts` и `businessDaySql.ts` («сегодня», границы суток, день в SQL, период ссылки 00:00–23:59); своих `AT TIME ZONE` и `toLocaleDateString` не писать: сессия базы может быть в UTC.
- `db:setup` и `db:migrate` падают до касания базы, если `drizzle/meta/_journal.json` не совпадает с файлами `drizzle/*.sql`: новая миграция — только через `npm run db:generate`.
- Next даёт instrumentation и обработчикам запросов разные копии модулей: общее на процесс (реестр тревог, флаг `initDomain`, пул БД) живёт на `globalThis`, иначе маршрут видит пустой реестр и `raise` падает 500. В dev обработчики тревог после горячей перезагрузки старые до перезапуска сервера.
- `actionCtx()` продлевает cookie `sid`, а смена cookie в action перерисовывает страницу: многошаговые формы и подгрузка `DataTable` сбрасываются. В таких actions — `currentCtx()`.
- `verifyWorkerPin`: при неверном PIN вызывающий возвращает `Result`, а не бросает — иначе откат сотрёт попытку и блокировка перестанет считать.
- `src/app/page.tsx` удалён: `/` обслуживает `src/app/route.ts`; страницу не создавать — конфликт маршрутов.
- Движок отчётов подставляет область сервера только в фильтр «Точка»: отчёт с `scope.authorUserId` обязан фильтровать по автору в своём `query` сам.
- next-intl настроен на UTC: экраны передают `settings.timezone` явно — в `formatDateTime` и в обязательный проп `<PinPad timeZone>`.
- Логические поля тревоги пишутся настоящими `true`/`false` — карточка показывает их как «да / нет».

## Как здесь работает Autopilot

Сборка ведётся навыком `/autopilot`. Требования, спецификация и таски — в `.autopilot/`.
Прогресс — `.autopilot/dashboard.html`. Правило: требование из `manifest.md`
может снять только пользователь.

Если работа продолжается — скажи «продолжи автопилот»: состояние поднимется
из `.autopilot/state.js`, переспрашивать ничего не нужно.
<!-- autopilot:end -->
