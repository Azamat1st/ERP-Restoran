# 01 — Каркас: проект, база, тест-кит, языки, UI-кит, PWA

**Требования:** R03, R18, R23, R33i, R34i, R34i.1
**Blocked by:** —
**Зона:** корень проекта (`package.json`, `package-lock.json`, конфиги, `.env.example`, `.gitignore`) · `src/domain/platform/` · `src/domain/init.ts` и заглушки `src/domain/*/register.ts` · `src/db/` · `drizzle/` · `scripts/` · `src/testkit/` · `src/i18n/` · `messages/*/common.json`, `messages/*/errors.json` · `src/ui/kit/` и заглушки `src/ui/identity/`, `src/ui/badges/`, `src/ui/feedback/` · `src/app/layout.tsx`, страницы ошибки и «Нет доступа» · `src/middleware.ts` · `src/instrumentation.ts` · `src/app/api/health/` · `public/` · `e2e/support/`, `playwright.config.ts`, `vitest.config.ts`
**Волна:** 1
**Status:** ready

## Что должно заработать

Пустая, но настоящая ERP. Проект ставится, собирается и запускается; скрипт создаёт базы
`erp_dev`, `erp_test`, `erp_e2e` и применяет миграции; в базе все таблицы спецификации вместе
с запретами на правку журнала. Тесты идут против настоящей базы на общем наборе людей, точек и
товаров (`makeWorld`). Интерфейс говорит по-русски и по-узбекски, UI-кит рассчитан на телефон
одной рукой, сайт ставится на экран телефона. После этого таска **ни один следующий не ставит
пакетов и не пишет миграций** — только домен и экраны; раскладка папок, словарей и заглушек
отсюда закрепляет зоны всех остальных тасков (`interfaces.md`, «Раскладка и владение»).

## Из брифа, дословно

> «hozir biz ERP sistema qurishimiz kerak»
> «tovarlar registraciya qilinganida voxti va hamma danniylar yozilinib bazada saqlanishi kerak»
> «Web saytga - har bitta hodim kirsa u joyda hammasi minimalistic usulda tuzilgan bolsin va shunda hodimlar tez organib ketadi.»
> «Два языка с переключателем в профиле: у каждого сотрудника свой. Узбекский — латиницей. Имена товаров остаются такими, как их завели.»

## Разделы спецификации

Истории 80 (запрет правки — часть базы), 91, 96, 97, 98. Решения §1, §2, §3, §5 (cookie `did`,
проверка Origin — каркас), §7 («Неизменяемость», «Номера»), §13 (раскладка, минимализм,
языки, ввод чисел, неверный ввод, сбой, черновики), §16 (значения по умолчанию), §17
(индексы), §18 (тестовая база, `resetDb`, `fileParallelism: false`, `clock`), §19 целиком.
«Границы и швы»: `platform`, «Правила границ» 5–8, «Общие типы», `testkit`, UI-кит.

## Критерии приёмки

- [ ] Одной командой `npm install` поставлен весь список плана, версии зафиксированы в `package.json`: `next`, `react`, `react-dom`, `next-intl`, `drizzle-orm`, `pg`, `zod`, `@node-rs/argon2`, `exceljs`, `exifr`, `idb`, `date-fns`, `@date-fns/tz`, `server-only`; dev: `typescript`, `@types/node`, `@types/react`, `@types/react-dom`, `@types/pg`, `drizzle-kit`, `tailwindcss`, `@tailwindcss/postcss`, `postcss`, `vitest`, `@vitest/coverage-v8`, `@playwright/test`, `eslint`, `eslint-config-next`, `tsx`; плюс `npx playwright install chromium`. Время установки — в отчёте таска
- [ ] Скрипты `dev`, `build`, `start`, `test`, `test:e2e`, `db:setup`, `db:migrate`, `lint`, `typecheck`, `seed:demo` (пустой, наполнит таск 02) есть в `package.json` и вписаны в слот «Команды» файла `interfaces.md`; `lint`, `typecheck`, `test`, `build` зелёные
- [ ] `.env.example` содержит все ключи §2 с комментарием к каждому; `config` разбирает env при старте — без обязательного ключа сервер не стартует и называет ключ (тест)
- [ ] `npm run db:setup` создаёт отсутствующие `erp_dev`, `erp_test`, `erp_e2e` и применяет миграции; повторный запуск ничего не ломает
- [ ] Миграции создают все таблицы §19 с типами §3 (деньги `bigint`, количество `numeric(14,3)`, время `timestamptz`, логин `citext`), уникальные ключи (`idempotency_key`, `dedupe_key`, `name_norm`, `token_hash`, `(type, number)`), последовательность номеров на каждый вид документа и на заявки, индексы §17
- [ ] Триггеры: `UPDATE` и `DELETE` каждой таблицы с ⊘ отклоняются базой; у `documents` меняются только `status`, `current_revision`, `accepted_at`, `cancelled_at`, `DELETE` запрещён — интеграционный тест на каждую такую таблицу (история 80)
- [ ] `platform` выставляет ровно то, что в «Границах»: `withTx`, `clock` (`set` — только в тестах), `config`, `nextNumber` (параллельные вызовы не дают повторов — тест), `ok`/`err`, `logger` (пароль, PIN и токен в лог не попадают — тест), общие типы, `initDomain()`; плюс `registerJob(name, everyMs, fn(sys))` для фоновых проверок — запускаются из `instrumentation.ts` только в сервере, в тестах нет
- [ ] `initDomain()` вызывает `register()` из `src/domain/<модуль>/register.ts` всех одиннадцати модулей (пока пустые); его зовут старт сервера и тесты
- [ ] `testkit`: `resetDb()` (TRUNCATE всех таблиц); `makeWorld()` — ровно форма `World` из «Границ» (9 `Ctx`, 5 точек, грузчик и 3 работника цеха с PIN, 5 товаров с указанными свойствами, 3 поставщика, `setNow`), строка настроек с порогами §16 и часовым поясом, отличным от UTC; `fakePhoto(ctx, opts)` кладёт файл в тестовый `UPLOAD_DIR` и строку в `files`. Vitest: база `erp_test`, миграции перед прогоном, `fileParallelism: false`, отчёт покрытия по `src/domain/`
- [ ] ESLint держит границы: `src/app/` и `src/ui/` не импортируют `drizzle-orm` и `src/db/`; `src/domain/` не импортирует `src/app/` и `src/ui/`; `new Date()` в `src/domain/` запрещён (кроме `clock`). Проверено: файл-нарушитель даёт ошибку `lint`
- [ ] Языки: next-intl без префикса в адресе; до входа язык из cookie `locale` (по умолчанию `ru`); загрузчик сливает `messages/{ru,uz}/<namespace>.json`; `common` содержит виды документов, все статусы §7, роли, типы точек, единицы (кг/kg, л/l, шт/dona), `errors` — тексты для всех `ErrorCode`; тест «наборы ключей `ru` и `uz` совпадают во всех файлах» падает при пропущенном ключе; числа и даты — `Intl` с `ru-RU` и `uz-Latn-UZ`
- [ ] UI-кит `src/ui/kit/` по «Границам»: `Screen` (шапка: заголовок, место колокольчика, место `AdminSendButton` — не у admin; нижнее меню сотрудника «Главная · История · Профиль»; у админа на ≥ 1024 px левое меню из §13, на телефоне «Панель · Тревоги · Журнал · Ещё»), `EmptyState`, `StatusBadge`, `QtyInput` (запятая и точка, единица справа, чип упаковки, у «штуки и вес» — штуки, кг и режим «по одной»), `MoneyInput` (ввод в рублях, наружу копейки), `ProductPicker` (8 частых сверху, поиск по части названия на устройстве), `SupplierPicker`, `PinPad` (крупно «Вы получаете: …», 4–6 цифр, «Не согласен»), `NetworkBanner`, `DraftPrompt` и `drafts` (localStorage, ключ «маршрут + документ»). Кнопки ≥ 48 px, шрифт ≥ 16 px, цвета смысла §13, у чисел `inputmode="decimal"`
- [ ] Помощник отправки форм в ките: при сбое сети — «Нет связи — не отправлено. Повторить», поля не очищаются, повтор идёт с тем же `idempotencyKey` (история 98); ошибка сервера — «Что-то пошло не так (код …)» с id запроса из лога; ошибки полей — под полем и «Проверьте выделенные поля» вверху
- [ ] Заглушки, которые `Screen` уже показывает, рендерят `null`: `src/ui/identity/ActingBanner` (наполнит таск 02), `src/ui/badges/Bell` (04), `src/ui/feedback/AdminSendButton` (06)
- [ ] Страница «Нет доступа» со ссылкой на главную и страница ошибки с кодом; middleware только ставит cookie `did` (HttpOnly, год) и в базу не ходит; `GET /api/health` → `{ ok: true, db: boolean }`
- [ ] PWA: манифест с названием-заготовкой «ERP», нейтральными значками 192/512, `display: standalone`, `start_url: /`; e2e проверяет, что манифест отдаётся с этими полями. Service worker здесь не пишется — таск 08
- [ ] Playwright собирает и запускает прод-сборку на `erp_e2e`, проекты «телефон» (Chromium, профиль Pixel) и «ПК»; дымовой e2e — `/api/health` и манифест
