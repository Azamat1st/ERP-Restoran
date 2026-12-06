# Интерфейсы

Файл читает каждый исполнитель **до того, как напишет строку**. Первая часть — правила проекта,
которые нельзя вывести из кода. Вторая — границы, решённые в спецификации (копия, не пересказ).
Третья растёт по ходу: что построили готовые таски и чем пользоваться остальным.

## Правила проекта

- **Стек:** Next.js 16 (App Router) · React 19 · TypeScript strict · PostgreSQL 17 (Homebrew, :5432) · Drizzle ·
  next-intl (ru/uz) · Tailwind 4 · Vitest · Playwright. Node ≥ 22, npm. Законы архитектуры — `CLAUDE.md`
  (домен ↔ веб, `Result`, `withTx`, журнал только на вставку, деньги в копейках, `can()`, `ctx.now`,
  ключ идемпотентности, реестр отчётов и тревог). Они сильнее любого удобства.
- **Команды:** `npm run lint` · `npm run typecheck` · `npm run build` · один файл тестов —
  `npx vitest run <файл>`. Тесты — **только на своей базе**: `createdb erp_<таск>_test` (один раз),
  затем `DATABASE_URL_TEST=postgresql://localhost:5432/erp_<таск>_test npm test`. Общую `erp_test`
  не трогать — её сбрасывают соседи.
- **Машина:** в полёте до трёх исполнителей. Сборка и e2e — по одному на машину: перед ними
  `pgrep -f "[n]ext build|[n]ext start|[p]laywright test" > /dev/null && echo busy` (**не** `pgrep -fl` — он
  печатает чужие ключи; скобки обязательны — без них проверка внутри `bash -c` находит саму себя и всегда говорит «занято»). Занято — подождать и проверить снова, не запускать параллельно. Не пересобирать
  под работающим `next start`.
- **Пакеты:** ставит только таск 01, одной командой в самом начале волны 1: `lucide-react`, `qrcode`,
  `@types/qrcode`. Больше пакетов в этом круге не ставит никто. Не хватает зависимости — вернуть
  `BLOCKED` с названием пакета, а не ставить. Если в первые минуты волны 1 тест упал на модулях —
  это установка у соседа: подождать минуту и повторить.
- **Миграции — жетон.** Новая миграция — только `npm run db:generate`; триггеры журнала —
  `npm run db:generate -- --custom --name <имя>`. Миграцию писать **последним шагом**, на свежем
  состоянии ветки. Если за время работы чужая миграция уже легла в `drizzle/meta/_journal.json` —
  удалить свою и сгенерировать заново. Руками `_journal.json` не править.
- **Параллельные миграции (с волны 3: в полёте бывает два таска со схемой).** `db:generate` сравнивает всю
  `src/db/schema/index.ts` с последним снимком, поэтому чужая схема без миграции попадает в твою миграцию. Порядок:
  1. Экспорт своего файла схемы в `index.ts` добавляй в том же шаге, что и первую генерацию. Поменял свою схему —
     сразу генерируй: схема без миграции не должна лежать дольше минуты.
  2. После генерации прочти SQL. Там должны быть только твои таблицы, колонки и триггеры. Если есть чужие — удали свою
     миграцию, подожди пару минут и сгенерируй снова. Повторилось — назови в `CONCERNS`, не правь чужое.
  3. Пересоздавать миграцию можно, только если она **последняя** в журнале. Удаляются три вещи: `.sql`, `meta/NNNN_snapshot.json`
     и её запись в конце `_journal.json` (единственная разрешённая правка журнала руками).
     Если после твоей уже легла чужая — правка схемы идёт **новой миграцией поверх**. Несколько миграций на таск — нормально.
- **Нельзя трогать** (незакоммиченная работа пользователя и чужие файлы): `messages/ru/identity.json`,
  `messages/uz/identity.json`, `src/domain/identity/auth.test.ts`, `src/domain/identity/rules.ts`;
  неотслеживаемые `AGENTS.md`, `scripts/demo/`, `image/`, `prompt_2krug.md`, `*.png` в корне; `.env`;
  папку `.autopilot/`. Не откатывать, не форматировать, не включать в коммит. Новые тексты модуля
  `identity` — в новом namespace (например, `messages/<locale>/sessions.json`), новые тесты — в новых
  файлах. Без правки этих файлов никак — `BLOCKED` с объяснением.
- **Коммит делает оркестратор**, после ревью и зелёного прогона, по списку `FILES` из отчёта таска — поэтому
  `FILES` обязан быть полным (созданные, изменённые, удалённые, миграции и `_journal.json`). Исполнитель сам
  не коммитит и не трогает `git add` / `git stash` / `git checkout` чужих файлов: в том же дереве работают соседи.
  Красный тест в чужой зоне — не твой: назови его в `CONCERNS`, не чини.
- **Дизайн:** токены D·Nur — `materials/design-system/` этой папки (`components.html` — живой образец),
  свод правил — `materials/design-rules.md`, навык пользователя `balash-ui` —
  `.claude/skills/balash-ui/SKILL.md` (группы 1–6 при сборке экрана). Старшинство:
  D·Nur → эталон (`reference.md`) → свод → `balash-ui`. Сначала телефон (Pixel 7 в e2e).
- **Справочные данные не выдумываются:** чего нет у заказчика — видимая заготовка («[демо]», «Ресторан 1»).
- Пути к материалам ниже — относительно папки прогона `.autopilot/2026-12-05-restaurant-erp-round-2--wip/`.

## Границы, решённые в спецификации

### Часть U — интерфейс (spec.md, U.4)


| Модуль | Владеет | Выставляет | Прячет |
|---|---|---|---|
| Кит и каркас (веб) | токены, шрифты, `Icon`, оболочка, компоненты U.3.2 | `Screen` (`titleKey`, `titleValues`, `backHref?`, `primaryAction?`, `helpId?`, `tabs?`) и компоненты U.3.2 | классы, брейкпоинты, высоты панелей; экраны своих аналогов не пишут |
| Навигация (модуль кита `nav`) | реестр разделов, раскладки 9 пространств, плитки, листы, строки действия | `navFor(workspace, allowed)` → `{ switcher, groups, home, tiles, actionRow, bottom, titleFor, helpFor }`; `isActive`; серверная `navForCtx(ctx)` (считает `allowed` через `can()`, кладёт в `viewer`) | порядок, иконки, группы. Зовут: панель, нижнее меню, «Разделы», главная, шапка, «?», экскурсия, e2e-обход |
| Пространство (домен identity) | тип `Workspace`, правило выбора | `ctx.workspace` из `buildCtx` (и `actingLocationId`, как раньше), `listWorkspaces(ctx)`; веб: `chooseWorkspace`, `homeOf` (`homeFor` новых ролей: `/a`, `/ip`, `/cash`), охрана `/a`, `/ip`, `/cash`, снятие `act_as` на `/a/*` в `proxy` | формат cookie, проверку точки |
| Экскурсия (identity + веб) | таблица отметок | `listSeenTours`, `markTourSeen`, `resetTours` — только свои; веб (`src/ui/tour/`): `Tour` — подсветка, призыв, объяснение без перехода; `tourStepsFor(nav, viewport)` — шаги главной из `navFor`; шаги раздела — `[data-tour]` экрана по порядку; пространства имён `tour` и `help` | версии и хранение, перехват нажатия |
| Задачи (домен reports, только чтение) | список «ждёт меня» и его счётчик | `registerTaskSource({ id, workspaces, group, list, count })` из `register.ts` владельца; `listMyTasks(ctx, { source?, group?, limit? })`, `countMyTasks(ctx, { source?, group? })` | правило «число = строки». Тревоги и уведомления — источник `alerts.open` (U-T3); денежные источники — M.3.16 |
| Тексты | `nav`, `tour`, `help`; правило апострофа | нормализация поиска в i18n | — |

**Тестовые швы.**
- **Vitest:**
  - `navFor`: состав и порядок пространств = картинкам; все `href` существуют среди маршрутов; пункт виден ⇔ `can()`; правило нижнего меню; длины по uz;
  - `buildCtx` и `listWorkspaces`: сотрудник не переключается; неактивная или чужая точка → сеть;
  - экскурсии: свой и чужой пользователь, повтор, сброс только своих; `tourStepsFor` = все плитки и пункты меню `navFor` у 9 пространств (телефон и компьютер);
  - задачи: `countMyTasks` = длине `listMyTasks` у всех ролей мира тестов;
  - словари: ключи ru = uz, апострофы, стоп-слова;
  - запрещённые классы.
- **e2e:**
  - обход пространств на телефоне;
  - экскурсия: первый вход → нажатие на подсвеченную плитку открывает объяснение, адрес не меняется → «Пропустить экскурсию» → перезагрузка → второй контекст браузера → Профиль → заново; Enter и Esc с клавиатуры; первый вход в раздел — экскурсия раздела;
  - обход «каждая кнопка объяснена» (U-47);
  - переключатель вместо `act-as.spec`;
  - `screens.spec`, офлайн-спеки и спеки тревог — без ослабления.


### Часть M — деньги и зарплата (spec.md, M.4)


**Команда** — `(ctx, input) => Promise<Result<T>>`: сама открывает `withTx`, первым делом zod и `can()`; создающая
принимает `idempotencyKey`, исправляющая — `expectedRevision`. **Внутренняя** — `(tx, ctx | sys, args)`: в чужой
транзакции, прав не проверяет, отказ — `fail()`. Ниже у команд аргументы опущены, где они очевидны из истории.

| Модуль | Владеет | Выставляет | Прячет |
|---|---|---|---|
| `money` | справочники денег, места, `money_docs`, движения, `approvals`, `closed_periods`, планы, плановые платежи | команды: `upsertLegalEntity`, `upsertBankAccount`, `upsertCashRegister`, `upsertTerminal`, `upsertAggregator`, `setCommissionRate`, `upsertExpenseArticle`, `upsertIncomeArticle`, `upsertExpenseTemplate`, `setRevenuePlan`, `postOpeningBalance`, `createFounderPayout`, `decideFounderPayout`, `requestClosedEdit`, `decideClosedEdit`, `addPlannedPayment`, `getWhereMoney(ctx, { asOf })`, `listLegalEntities(ctx)` (режет по области); внутренние: `ensurePlace(tx, ref) => Promise<Id>`, `createMoneyDoc(tx, ctx, args)`, `confirmMoneyDoc(tx, ctx, { docId })`, `postMoneyMovements(tx, sys, { source, revision, lines })`, `reverseMoneyMovements(tx, sys, { source, revision })`, `requireApproval(tx, ctx, { subject, subjectId, amount, founderMin })`, `recordApproval(tx, ctx, args)`, `approvalState(tx, subject, ids)`, `assertPeriodOpen(tx, kind, scopeKey, periodKey)`, `closePeriod(tx, ctx, args)`, `moneyScope(tx, actor)`, `checkExpenseDuplicate(tx, sys, { movementIds })`; SQL: `moneyBalanceSql(placeIdExpr, atExpr)`, `flowPnlSql(flowExpr)`, `ddsSectionSql(flowExpr)`, `revenueShareSql(monthExpr)`; чистые: `MONEY_FLOW_RULE`, `commissionOf(gross, pct)` | блокировки мест, обратные движения, алиасы SQL (`mv_`) |
| `cash` | отчёты дня, смены, черновики, строки, Z, передачи, проверки | `openShift`, `saveShiftDraft`, `countShiftClose(ctx, { shiftId, closingCount, signer })` (пишет счёт, потом отдаёт ожидаемую и разницу), `submitShift`, `markShiftNotWorked`, `reviseShift`, `checkDailyReport`, `createCashTransfer(ctx, { kind, from, to, amount, countedBlind })`, `confirmCashTransfer`, `rejectCashTransfer`, `issueFromMainCash(ctx, { purpose, amount, … })`, `decideMainCashIssue`, `recordCashAudit`, `recordManagerExpense`, `getShiftForm(ctx, { locationId, businessDate })`, `getDailyReport`; внутренние: `closeDailyReports(tx, sys, { weekStart, legalEntityIds })`; SQL: `revenueSql(alias?)` (с условием статуса отчёта), `reportStatusSql` | формула ожидаемого остатка, порядок слепого пересчёта |
| `bank` | выписки, строки, решения, правила, сверки, недели | `uploadStatement(ctx, { fileId, format }) => Result<{ statementId, added, skipped, gaps }>`, `decideBankLine(ctx, { lineId, decision, flow, articleId, locationId, links, saveRule })`, `applyRules`, `upsertBankRule`, `reconcileWeek(ctx, { weekStart, terminalId \| aggregatorId })`, `closeBankWeek`, `reopenBankWeek`, `getAccountBalances`; чистые: `parse1CStatement(bytes) => Result<ParsedStatement>`, `parseStatementXlsx`, `matchRule(line, rules)` | хэш строки, порядок правил |
| `payables` | долги поставщикам и распределения, внутренние долги ИП, заявки на оплату, подотчёты | `issueAdvance`, `confirmAdvanceReceived`, `returnAdvanceRemainder`, `checkAdvance`, `setAdvanceLimit`, `createPaymentRequest`, `decidePaymentRequest(ctx, { requestId, step, decision, comment })`, `markPaymentRequestSent`, `cancelPaymentRequest`, `paySupplierFromMainCash`, `getMyAdvance`, `getSupplierDebts`; внутренние: `recordPurchaseSettlement(tx, ctx, { documentId, revision, supplierId, legalEntityId, method, amount, locationId })`, `recordSupplierInvoice(tx, sys, { receiptId, invoiceTotal, dueDate })`, `recordExpenseOnCredit(tx, ctx, { shiftLineId, supplierId, amount, articleId, locationId, legalEntityId })`, `recordSupplierClaim(tx, ctx, { discrepancyId, supplierId, amount })`, `recordSupplierReturn(tx, ctx, { documentId, amount })`, `applyBankPayment(tx, ctx, { lineId, allocations, paymentRequestId })`, `suggestForBankLine(tx, line)`; SQL: `supplierDebtSql`, `advanceBalanceSql` | распределение оплат (старые накладные первыми), сроки |
| `payroll` | все таблицы payroll | `submitEmployee`, `decideEmployeeRequest`, `requestEmployeeChange`, `transferEmployee`, `cancelTransfer`, `previewEmployeesImport` / `commitEmployeesImport`, `recordTimesheet(ctx, { locationId, workDate, entries })`, `closeTimesheet`, `addAdjustment`, `decideAdjustment`, `addEmployeeDebt`, `setSheetStatus(ctx, { sheetId, to, expectedRevision })`, `payCash(ctx, { sheetId, employeeIds })`, `markSignatureReceived`, `cancelPayout`, `reclassifyAsCardAdvance`, `importOfficialPay(ctx, { fileId, legalEntityId, month })`, `resolveOfficialRow`, `dismissEmployee`, `uploadHrDocument`, `addContractPeriod`, `setPatentTerms` (оплачен по, регион), `markMvdNotified(ctx, { employeeId, date })`, `setNormDays`, `getPayrollScreen(ctx, { locationId, month, tab, filters, search })`, `payrollHomeTile(ctx) => Result<{ month, remaining, carryOver } \| null>`, `getEmployee` (пишет `view_log`), `exportPayrollSheet`; внутренние: `sheetLocationOf(tx, { employeeId, month })` (лист зарплатного аванса из главной кассы), `addEmployeeDebtInternal(tx, ctx, { employeeId \| userId, kind, amount, source })`, `expectedSalary(tx, { employeeId, month })`, `timesheetDayStatus(tx, { locationId, date })`, `suggestSalaryRegister(tx, line)`; SQL: `fotSql(locationExpr, monthExpr)`; чистые: `calcPayrollLine(input)`, `projectPayrollRow(row, view)` | хэши карты и паспорта, порядок зачёта, снимки ведомости |
| `identity` + | роли, `user_locations` | `setServedLocations`, `disableAndTransfer(ctx, { fromUserId, toUserId })`, `listMySessions`, `revokeAllSessions`; `can()` с доступами `le` (ИП, где actor — бухгалтер), `served` (точки менеджера кассы) и исключением «автор не решает своё» | — |
| `alerts` + | — | `registerAlertType({ …, audience, resolvers })`; `raise` уведомляет `audience` и ответственного; `resolve` пускает `resolvers`; поле `moneyKind` | — |
| `reports` + | — | определения M.3.11, `getFoundersDashboard(ctx, { period, locationId, legalEntityId })`, `getProjectsMap(ctx)` | — |

**Кто кого зовёт** (внутренние функции в транзакции вызывающего; все стрелки к `money` — обычные):
- `cash` → `payables.recordExpenseOnCredit` (расход «в долг»), `payroll.addEmployeeDebtInternal` («Удержать»),
  `payroll.expectedSalary` (50%), `payroll.timesheetDayStatus` («Что осталось заполнить»), `payroll.sheetLocationOf`
  (зарплатный аванс из главной кассы, M-102).
- `payroll` → `money.createMoneyDoc` (выплата наличными из главной кассы), `cash.revenueSql` (база процентных ставок).
  Взаимный импорт `cash ↔ payroll` дописать в известные в `CLAUDE.md`.
- `purchasing` → `payables.recordPurchaseSettlement` (в транзакции закупки и её ревизии); `receiving` →
  `payables.recordSupplierInvoice`, `payables.recordSupplierClaim`, `payroll.addEmployeeDebtInternal`; `movement` →
  `payables.recordSupplierReturn`, `payroll.addEmployeeDebtInternal`.
- `bank` → `money.postMoneyMovements` (каждое решение строки), `payables.applyBankPayment` / `suggestForBankLine`,
  `payroll.suggestSalaryRegister`, `cash.closeDailyReports` (закрытие недели).
- `reports` → только SQL-фрагменты и чистые правила владельцев, включая `valuationPriceSql`; ничего не пишет.
- Порядок блокировок: документ-источник `FOR UPDATE` → точки товара (advisory 7001, если есть) → места денег (advisory
  7002, по возрастанию). Повтора при `40P01` нет, как сейчас.

**Тестовые швы.** Публичные команды против `erp_test`. Мир дописывается в отдельных файлах (`testkit/moneyWorld.ts` — M01
и M03, `testkit/payrollWorld.ts` — M14), `world.ts` правит только M01 (крючки), иначе параллельные таски сталкиваются.
`makeWorld()` получает `chief`, `ipacc` (ИП-1 и ИП-2), `ipacc2`
(ИП-3), `cashman` (все точки), `cashman2` (только `rest1`), три ИП со счетами, ККТ и терминалы у ресторанов, агрегатор,
системные статьи, двух сотрудников `rest1` (официальный и нет) и работника с PIN в `rest1`. Обязательные тесты сверх
принятых: таблица `MONEY_FLOW_RULE` (перемещения не попадают в расходы и ОПиУ, ТЗ:430); контрольный пример смены (M.7);
числа образца зарплаты (M-68); разбор 1С на синтетическом файле; проекция зарплаты для каждой роли, включая выгрузку;
каждая новая тревога срабатывает на тестовых данных (ТЗ:434); «чужая точка / чужое ИП / чужой подотчёт — FORBIDDEN даже по
id». E2E: смена на `phone`, зарплата на `desktop` и `phone`, выписка и разнос, экран учредителей, полный прогон первого
круга.


### Стыки частей U и M (spec.md, часть S)


| № | Вопрос | Решение | Где поправлено |
|---|---|---|---|
| С1 | Адреса денежных пунктов: у U «M» или рабочие `/ip`, `/cash`, у M — только `app/l/report`, `app/a/payroll`, `app/a` | Один список — «Единая карта маршрутов» ниже. Префикс = пространство: сеть и бухгалтерия `/a`, точка `/l`, закупки `/p`, банк ИП `/ip`, касса менеджера `/cash` (окончательные). Денежные разделы сети — `/a/money/*`, зарплата — `/a/payroll`. Раздел, который есть в нескольких пространствах, — один компонент экрана (`src/ui/money/…`) на разных адресах, данные режет `moneyScope`. Карточки — общие адреса без префикса, как `/doc/[id]`: `/money/doc/[id]`, `/money/report/[id]`, `/employee/[id]`; печать — `<карточка>/print` | U.3.3, U.3.4, U.6; M.3.13, M.8 |
| С2 | Охрана `/a` и рабочие места новых ролей | `homeFor`: гл. бухгалтер → `/a` (пространство `accounting`), бух. по ИП → `/ip`, менеджер кассы → `/cash`. `/a` пускает учредителя и гл. бухгалтера; только учредителю — `/a/map`, «Рестораны и настройки», «Доступы», `/a/act-as`; остальное решает `can()` по M.5. `/ip` и `/cash` — только своей роли: учредитель делает их дела из разделов сети (M-2). Охрана и `homeFor` — U-T3, роли — M01 | U.3.3, U.4, U.7; M.5 |
| С3 | Чёрная карточка и плитки «Обзора сети»: U-18 — ≤ 4 плитки и один график; M-88 — 6 плиток и серая «Фудкост», M-90 — ещё 6 блоков | После M20 первый экран `/a`: чёрная «Выручка вчера» (`Delta` к плану и к тому же дню прошлой недели) → `/a/money/daily`; плитки ФОТ % · Наличные · Деньги на счетах · Долги — верхняя строка ТЗ:331–336 без выключенного фудкоста; «Ждут решения» — в «Сегодня»; один график — выручка за 30 дней с планом. «Продукты к выручке», серая «Фудкост», «Точки за вчера», план-факт, календарь, выплаты, «Где деньги» и товарная панель первого круга (`tile-*`, `daily-chart`) — на «Все показатели» `/a/indicators`. До M20 `/a` — товарный вариант U-T4c. Считает `getFoundersDashboard` (M20) из фрагментов отчётов по ссылкам плиток. До и после M20 под итогами — плитка «Зарплатный проект» «Осталось выдать … за <месяц>» (M-98, ставит M16; в 4 итога не входит) и ссылка «Все показатели» | U-18, U.3.5, U.3.6; M-88, M-90, M-98, M.8 |
| С4 | Что видит роль без денег на главных и на «Карте проектов» | `/a` открыт только учредителю и гл. бухгалтеру, оба видят деньги; у гл. бухгалтера на `/a` своя главная («Ждут проверки», плитки-разделы). Главные точки, склада и цеха денежных чисел не несут: у ресторана карточка «Ждут приёмки», денежные дела — строками «Сегодня». «Карта проектов» — только учредителю, у склада и цеха на ней товарные числа | U-19, U.3.5; M-91 |
| С5 | «Карта проектов»: M-91 добавляет «Главную кассу» и вход через «Работать за точку»; у U-19 9 мест, кто считает — не сказано | Плитки: 6 ресторанов и Маркет (выручка вчера, к плану, статус отчёта дня), склад и цех (товар без денег), «Главная касса» (остаток → «Где деньги», без входа). Вход — `chooseWorkspace`. Одна функция `reports.getProjectsMap(ctx)`: экран и товарные числа — U-T4c, денежные — M21 | U-19, U.3.4; M-91, M.8 |
| С6 | «Задачи»: U убрала колокольчик, M-94, M-95 и M.3.15 опирались на колокольчик и «Мои задачи на сегодня», источников не перечисляли | Колокольчика нет; «Сегодня» на главной (≤ 3) и `/tasks` — одна выдача. Источников много, правило счёта одно: `registerTaskSource({ id, workspaces, group, list, count })`, значок = Σ `count` источников пространства, тест — `count` = длине `list`. Группы `decide` / `do` / `info`; «Ждут решения» и «Ждут проверки» — `decide`. 14 денежных источников с владельцем и таском — M.3.16; тревоги — источник `alerts.open` (U-T3) | U.3.4, U.4; M-75, M-89, M-94, M-95, M.3.15, M.3.16 |
| С7 | Одно дело дважды на значке: тревога `report_overdue` и задача «Сдать отчёт дня» у управляющего; так же касса менеджера, подотчёт, выписка, табель | Тревога приходит ролям из `audience`; если у роли есть задача на то же дело — не приходит, просрочка видна на задаче красным. `audience` пяти видов поправлены. Учредитель решает любую видимую тревогу, но в его «Задачах» она только из `audience` или после эскалации | M.3.9 |
| С8 | «Ждут вашего решения» (M) против словаря U.3.8 | «Ждут решения» везде | M-75, M-89 |
| С9 | Группы «Руководителям»: у U 5, у M 4 | 6 групп `REPORT_GROUPS`: Деньги · Долги · Зарплата · Товар и склад · Закупки · Контроль. Поле `group` и список объявляет M01; товарные отчёты раскладывает U-T4c, денежные — их таски (список в M.3.11) | U-20; M-92, M.3.11, M.8 |
| С10 | «Ежедневный отчёт» и «Отчёт поставщиков» склада (G12): у U «содержание — у части с отчётами», у M определений нет, цех U исключила | Два товарных определения модуля `reports`, без денег, область — своя точка: `location_daily` (сводка дня по видам `MOVEMENT_RULE`, учёт прячет `isBookHidden`) и `supplier_receipts` (приёмки по поставщикам на базе `receipts`). Адреса `/l/day`, `/l/suppliers` — у склада и у цеха: определение одно на любую точку. Новая история U-46, таск U-T4e (S) | U.3.4, U.6, U-46, U.7 |
| С11 | Пространство (`ctx.workspace`, `act_as`) против `moneyScope` и списка точек менеджера кассы | Это разные понятия, а не два варианта одного. Пространство — «где я»: меню, главная, `actingLocationId`. Область — «что можно видеть». Экран `/l` передаёт `ctx.actingLocationId` фильтром, `moneyScope` его проверяет; пространство прав не расширяет. Список точек менеджера кассы один — `actor.servedLocationIds`; подписи «N точек», «N ИП» дописывает веб-слой (`servedLocationIds`, `listLegalEntities`), identity не импортирует money. `ownLocationScope` первого круга для новых ролей не годится: без `locationId` он вернёт «без ограничения» | U.3.3; M.3.8, M.4 |
| С12 | Менеджер кассы: у U «Ежедневный отчёт» и «Журнал отчётов», а M.5 и доступ `daily_reports` выручку и расходы ему не открывают | Новый отчёт `point_cash` (наличные точек за день, M06) — его «Ежедневный отчёт» `/cash/daily`. «Журнала отчётов» нет. Карточку отчёта дня он видит в проекции «только наличные» (`moneyScope`). Плиток — 3 | U.3.4, U.3.5; M.3.11, M.5 |
| С13 | Бух. по ИП: у U пункты «Доходы» и «Эквайринг и ИП», в M.3.11 нет доступа к `incomes` и `card_reconciliation` | Доступ расширен в пределах «банк своих ИП» (ТЗ:37): `incomes` — поступления на счета своих ИП, `card_reconciliation` — терминалы своих ИП, только смотреть | M.3.11 |
| С14 | Правило нижнего меню U давало банку ИП и кассе «Историю», которой у них нет | «История» — только у пространства со своим адресом истории (`historyHref`, сейчас — закупки). У банка ИП и кассы — «Разделы»; их история — «Счета и переводы» и «Движение денег»; `/history` в подвале «Разделов» у них нет, у гл. бухгалтера — `/a/journal` | U.3.4 |
| С15 | Табель склада и цеха ведёт приёмщик (M-73, M.5), а в меню склада и цеха пункта нет | Пункт «Табель» `/l/timesheet` у склада и цеха; у ресторана табель — вкладка «Сотрудников и авансов» по тому же адресу. Отступление от photo-3 — в «Открытых местах» | U.3.4, U-22, U.6; M.5 |
| С16 | Роли, подписи, работники с PIN в ресторане и Маркете | Подписи ролей, включая «Управляющий», пишет M01 в `common` (из U-T3 убрано). PIN-коды ресторанов и Маркета: домен и поле формы — M01, перекраска — U-T5b. Без входа нет навигации и экскурсии (U.3.6), PIN нужен для аванса и второй подписи на телефоне управляющего (M-15, M-17). Подписи на экранах части M — по словарю U.3.8: «Сотрудник», «Доступ: логин / PIN-код», не «работник» | U.7; M.8 |
| С17 | Экскурсия и «?» для новых ролей и денежных разделов | Шаги бухгалтерии, банка ИП и кассы есть в U.3.6. Шаг `kpi` сети переписан под «Выручку вчера», добавлен шаг `today` («Ждут решения»). Экскурсия раздела при первом входе — во всех разделах, денежных тоже (U-40), а не только в `/l/report` и `/a/payroll?tab=sheet`. `help.<id>.hint` всех пунктов (с денежными) черновиком пишет U-T3, `tour.*` главных — U-T6a, полные `what` и `btn` — U-T6b после M21. id разделов — в карте маршрутов | U.3.6, U.7 |
| С18 | Нумерация `A##` совпадала (U: A01, A02, A04; M: A01–A04) | U без изменений. M: A01 → A05 (M-4), A02 → A06 (M-15), A03 → A07 (M-26), A04 → A08 (M-66). Ссылка M.3.2 «(identity, A03)» вела не туда; теперь — «нужно для M-15 (A06) и M-17». После проверки покрытия A02 (U-40) стала проработкой R08.2 — экскурсия каждого раздела теперь буквальное требование брифа. Пропорция: 6 `A` на 33 строки `R` + `G`, у каждой метка-родитель: A01 → R10, R11; A04 → R15; A05 → G08; A06 → G08; A07 → G01; A08 → G04, G08 | M.2, M.3.2 |
| С19 | Каркас печати «в ките» (M.3.13, M05) против заморозки кита после U-T2 | Печать — `src/ui/print/`, свои компоненты денежных экранов — `src/ui/money/`, `src/ui/payroll/`. Кит и реестр меняют только их владельцы (U-T2, U-T3); денежный таск правит в реестре только флаг `ready` своих пунктов | M.3.13, M.8 |
| С20 | Сервис-воркер: «только в U-T4b», но M22 тоже его правит | Сначала U-T4b, потом M22; кэш оболочки дополняется `/l/report` | U.3.9, U.7; M.3.14, M.8 |
| С21 | Форма закупки: U-T4b переносит `/p/purchase`, M08 добавляет «Подотчёт / Долг» и ИП; остаток подотчёта без сети | M08 после U-T4b. «В подотчёте останется» и карточка «В подотчёте» без сети берут остаток из `bootstrap` с пометкой времени | U.3.5; M-42, M.8 |
| С22 | Счётчик экранов: в M-11 «≤ 4 экранов от главной», в §13 «≤ 3 после главной» | Одно правило §13: ≤ 3 после главной (смена → пересчёт закрытия → «Сдано»), листы не считаются, «Сдать смену» закреплена внизу | M-11 |
| С23 | Гл. бухгалтер «видит всё, кроме настроек» (ТЗ:36), а отчёты первого круга — `adminOnly`; разделы товара в меню бухгалтерии есть | `adminOnly` в определениях первого круга → учредитель и гл. бухгалтер, кроме `users` и `workers` (M01). Действия с товаром — по-прежнему учредителю, «Предложения» — только учредителю | U.3.3, U.3.4; M.5, M.8 |
| С24 | Слепота: управляющий в «Долгах поставщикам» видел бы сумму закупки «в долг» с доставкой в свою точку ещё до приёмки | Строка долга по поставке в точку видна управляющему только после приёмки и вне окна пересчёта (`isBlindFor`) | M.3.11 |
| С25 | Порядок внутри M: касса (M04–M05) зовёт `addEmployeeDebtInternal`, `expectedSalary`, `timesheetDayStatus`, `recordExpenseOnCredit`, а их строили M17, M15, M09 — позже | `employee_debt_entries`, `addEmployeeDebtInternal`, `expectedSalary` — в M14, до M04. M04 сливается после M15 (`timesheetDayStatus`). Строку «в долг» M04 пишет с поставщиком, вызов `recordExpenseOnCredit` добавляет M09; данных до выкатки нет, переносить нечего | M.8 |
| С26 | Сотрудники без точки (закупщики, бухгалтеры, менеджер кассы), а ведомость — «по точке» | Ведомость «Офис» (`location_id` = null), табель ведёт гл. бухгалтер, ФОТ офиса — общий расход долей выручки. Решено по умолчанию | M.3.4, M.7 |
| С27 | U-6 «19 пунктов» у сети; на chap-panel-2 и в таблице U.3.4 — 17 | 17 | U-6 |
| С28 | Денежные источники журнала `/a/journal` дописывали бы несколько тасков в один файл | Владельцы отдают фрагменты в своих тасках, `journal.ts` правит только M21 | M.3.6, M.8 |
| С29 | Общие файлы параллельных полос: мир тестов, словарь `reports` | `world.ts` правит только M01 (крючки); денежный и зарплатный мир — `testkit/moneyWorld.ts`, `testkit/payrollWorld.ts`. Ключи в общих словарях — по алфавиту, не в конец | M.4, M.3.11 |
| С30 | Справочники денег: у U — в «Ресторанах и настройках», куда гл. бухгалтеру нельзя, хотя статьи, арендаторов и начальные остатки ведёт он (M-6, M-8) | Справочники — вкладками своих разделов: ИП, счета, ККТ, терминалы, агрегаторы — «Эквайринг и ИП»; статьи и шаблоны расходов — «Расходы»; статьи доходов и арендаторы — «Доходы»; начальные остатки — «Движение денег»; денежные поля поставщика — «Закупки и заявки → Поставщики». У учредителя в «Ресторанах и настройках» остаются поля точки и «План выручки» | U.3.4; M.8 |
| С31 | «Ежедневный отчёт» и «Журнал отчётов» сети — один и тот же список? | Одно определение `daily_reports`, два входа, как на картинке: «Ежедневный отчёт» — день (по умолчанию вчера) с итогом сети и «Проверить»; «Журнал отчётов» — архив с фильтрами периода и статуса | U.3.4; M.8 |


### Общие файлы — у одного владельца (spec.md, «Единый порядок сборки»)

Номера тасков спецификации (U-T*, M**) → номера тасков плана: см. таблицу соответствия ниже.

**Общие файлы — у одного владельца.** Остальные только используют; правка общего файла не своим таском — через владельца.

| Файл, место | Владелец | Правило для остальных |
|---|---|---|
| `package.json` | одна установка до W1: `lucide-react`, `qrcode` (+ типы) | время объявить; потом пакеты не ставить |
| `src/ui/kit/*` | U-T2 | только использовать; своё — `src/ui/money/`, `src/ui/payroll/`, `src/ui/print/` |
| реестр `nav`, раскладки, `messages/*/nav.json` | U-T3 | флаг `ready` своих пунктов — одной строкой |
| `platform/types.ts` (`ROLES` и все списки), `identity/permissions.ts`, `alerts/types`, `reports/types` (`REPORT_GROUPS`, `moneyKind`, области), пороги `catalog` | M01 | после M01 не трогает никто |
| `src/db/schema/index.ts`, `drizzle/*`, `drizzle/meta/_journal.json` | «жетон миграции» | см. ниже |
| `messages/*/common.json` | M01 (роли), U-T7 (финальная правка) | ключи по алфавиту |
| `messages/*/reports.json`, `errors.json` | каждый таск — свои ключи | по алфавиту, не в конец; конфликт решает тот, кто сливается вторым |
| `messages/*/help.json`, `tour.json` | U-T3 (черновые `hint`), U-T6a (`tour`), U-T6b (`help` начисто) | — |
| якоря `data-tour` | кит ставит сам (U-T2); свои кнопки экрана — таск экрана, U и M | тексты к ним пишет только U-T6b; без текста раздел экскурсию не запускает |
| словари `money`, `cash`, `bank`, `payables`, `payroll` | их модули | — |
| `src/app/sw.js/route.ts`, `src/offline/*`, `/p/purchase` | U-T4b → M08 (поля outbox и формы) → M22 | строго по очереди |
| `/a/page.tsx` | U-T4c → M16 (одна строка: плитка «Зарплатный проект») → M20 | — |
| `getProjectsMap`, `locations_compare` | U-T4c → M21 | — |
| `reports/defs/journal.ts` | M21 | владельцы отдают фрагменты |
| `testkit/world.ts` | M01 | `moneyWorld.ts` (M01, M03), `payrollWorld.ts` (M14) |
| формы `/a/directory/*` | M01, M03, M14 добавляют поля → U-T5b переносит | — |
| `/profile` | M01 → U-T5c → U-T6a | — |
| `CLAUDE.md` | каждый таск — свои строки в конце | взаимный импорт `cash ↔ payroll` дописывает M04 |

**Жетон миграции.** Новая миграция — только `npm run db:generate`, триггеры журнала — `npm run db:generate -- --custom --name <имя>` (как 0002, 0004, 0005). Таск с миграцией пишет её последним шагом на свежем `main`. Сливаются такие таски по одному; второй после слияния первого удаляет свою миграцию и генерирует заново — иначе `_journal.json` расходится и `db:setup` падает у всех.

**Машина.** В полёте ≤ 3 исполнителя. Сборка и e2e — по одному на машину, перед сборкой `pgrep -f "next build|next start|playwright test" > /dev/null && echo busy`; сервер не пересобирать под работающим стендом. У каждого слота своя база `erp_<слот>_test`. Полный e2e — после правки общих файлов (CLAUDE.md): U-T2, U-T3, M01, M08, U-T6a (слой экскурсии на каждом экране); итоговый — один раз в U-T8.

**Волны.** Волна — не барьер: слот берёт следующий таск, как только готовы его зависимости. `→` — цепочка внутри слота. Метка: U / M, размер S · M · L.

**Поправка плана к таблице выше:** каркас печати `src/ui/print/` строит таск 11 (M06), а не M05 — касса менеджера в плане идёт раньше контроля кассы.

### Соответствие номеров

| Таск плана | Таски спецификации | | Таск плана | Таски спецификации |
|---|---|---|---|---|
| 01 | U-T1 | | 18 | U-T5c |
| 02 | M01 | | 19 | M17 |
| 03 | U-T2 | | 20 | M10 |
| 04 | M02 | | 21 | U-T6a |
| 05 | U-T3 + U-T4d | | 22 | U-T5b |
| 06 | M03 | | 23 | M11 |
| 07 | M14 + M15 | | 24 | M19 |
| 08 | M04 | | 25 | M07 |
| 09 | U-T4c | | 26 | M12 |
| 10 | U-T4b | | 27 | M13 |
| 11 | M06 | | 28 | M18 |
| 12 | M16 | | 29 | M20 |
| 13 | U-T4a + U-T4e | | 30 | M21 |
| 14 | M08 | | 31 | M22 |
| 15 | M05 | | 32 | U-T6b |
| 16 | U-T5a | | 33 | U-T7 + U-T8 |
| 17 | M09 | | | |

## Что построили готовые таски

### Из таска 01 — основа дизайна D·Nur

- **Пакеты** стоят: `lucide-react` ^1.88, `qrcode` ^1.5.4, `@types/qrcode` (00:22, 2026-12-06). Больше никто не ставит.
- **Токены** (`@theme` в `src/app/globals.css`, имена из `tailwind.config.js` D·Nur): цвета `night`, `panel[-pill|-bar-off]`,
  `on-dark[-soft|-muted|-label]`, `dark-fill|hover|border`, `surface`, `black` (#0E1511), `ink[-muted]`,
  `line[-divider|-grid|-input]`, `green[-text|-on-dark]`, `mint`, `peach`, `grey-tag` (+ `-text`), `red[-text]`, `bar-forecast|off`.
  Радиусы `panel|card|control|pill|tag|bar`. Размеры: `control` 46, `nav-item` 50, `icon-chip` 34, `sidebar` 248,
  `row` 56, `tap` 44 (`h-control`, `min-h-row`, `w-sidebar`). Шрифтовые роли `text-display|kpi|h1|h2|body|small|label|input`.
  Тени `shadow-soft|progress`. `font-sans` = Jakarta → Manrope → системные. Глобально: `:focus-visible` (контур 2 px), reduced-motion.
- **`src/ui/kit/tone.ts`**: старые экспорты целы (`TONE_CLASSES`, `PRIMARY_BUTTON`, `SECONDARY_BUTTON`, `INPUT`);
  `Tone` = bad | warn | ok | transit | neutral. Новое: `Delta` = up | down | flat; `deltaTone(change, { lowerIsBetter? })`;
  `DELTA_TEXT_CLASSES`, `DELTA_TEXT_CLASSES_ON_DARK`, `DELTA_ICON`.
- **`src/ui/kit/Icon.tsx`**: `<Icon name size? className? label? />`, `IconName`, `ICONS` (карта имя → lucide), `ICON_SIZES`
  {menu: 18, tile: 24}. Нужна иконка — добавить имя в `ICONS`; lucide напрямую не импортировать.
- **Тест запрещённых классов** — `src/ui/kit/forbidden-classes.test.ts`; исключения — `FORBIDDEN_CLASS_EXCEPTIONS` в
  `src/ui/kit/forbidden-classes.exceptions.ts` (89 файлов). Тест краснеет и на новом нарушителе, и на записи, чей файл
  уже чист: **таск, переносящий экран на кит, сам вычёркивает свои файлы из списка.** `--color-*: initial` — в таске 33.

### Из таска 02 — основа денег и ролей

- **Роли:** `chief_accountant`, `ip_accountant`, `cash_manager`; `point_manager` подписан «Управляющий». `homeFor`:
  гл. бухгалтер → `/a`, бух. по ИП → `/ip`, менеджер кассы → `/cash` (у `/ip`, `/cash` охрана по роли и главная-заготовка).
- **Общие списки объявлены заранее и закрыты** (`platform/types.ts`, `permissions.ts`, `alerts/types.ts`, `reports/types.ts`,
  `catalog/settings.ts`): +50 прав (`cash.*`, `approval.check|final`, `bank.*`, `payroll.*`, `hr.*`, `money.*`…), `ALERT_TYPES` (30),
  `REPORT_IDS` (+24), `REPORT_GROUPS`, `MONEY_NUMBER_SERIES` (12), `EVENT_ENTITIES` (+7), пороги +35 ключей
  (`THRESHOLD_GROUP_KEYS`, `MONEY_THRESHOLDS`). Не хватает значения — `BLOCKED`, а не правка этих файлов.
- **Миграции:** `0006_user_locations` (таблица `user_locations`), `0007_money_number_series`. Следующая — `0008`.
- **`Actor`:** `servedLocationIds?`, `legalEntityIds?` (читать через `?? []`). **`can()`**: доступы `le`, `served`, `self`;
  админ проходит всё, кроме трёх исключений — автор входящего, автор своего утверждения (`approval.*`), получатель своей
  выплаты учредителю. `PermissionScope` + `legalEntityId`, `payeeUserId`.
- **Деньги:** `seesMoney` = админ, закупщик, гл. бухгалтер. `moneyKind` у `ColumnDef` и `AlertFieldDef` (`goods` по умолчанию,
  `finance` не режется). `moneyScope(actor)` из `@/domain/money` → `{all}` | `{locationIds, cashOnly?}` |
  `{legalEntityIds, officialOnly}` | `{ownAdvance}` | `null`; `scopeCoversLocation`, `scopeCoversLegalEntity`.
- **Отчёты:** `ReportScope` + `locationIds`, `legalEntityIds`; `ReportDefinition.group`. Заготовки 24 новых отчётов —
  `reports/defs/moneyPending.ts` (доступ, область, группа, без `query`, скрыты). **Таск-владелец отчёта кладёт свой
  `defs/<id>.ts` в `registry.ts` и убирает id из заготовок.**
- **Тревоги:** `ALERT_POLICY` (audience / resolvers по M.3.9), `alertPolicyOf`, `canSeeAlert`, `canResolveAlert`,
  `escalateAlerts`, `reassignOpenAlerts`; `raise` уведомляет `audience` и ответственного; `AlertView.escalatedAt`;
  фоновая задача `alerts.escalate` (час).
- **Identity:** `setServedLocations`, `disableAndTransfer`, `listMySessions`, `revokeAllSessions` (экран — таск 18).
  `registerAccountantResolver({ legalEntityIdsOf, accountantsOf, reassign })` — регистрирует таск 06 (ИП).
  Тексты identity второго круга — namespace `sessions`.
- **Мир тестов** (логин = ключ `w.ctx`): `chief`; `ipacc` (ИП-1, ИП-2); `ipacc2` (ИП-3); `cashman` (все точки);
  `cashman2` (только `rest1`); `w.workers.rest1Worker` с `REST_WORKER_PIN`. Id трёх ИП — `MONEY_WORLD_LEGAL_ENTITY_IDS`;
  таск 06 создаёт `legal_entities` с этими id в `extendMoneyWorld` (`src/testkit/moneyWorld.ts`). Тест первого круга,
  которому мешает работник ресторана, зовёт `deactivateRestWorker(w)`.
- **e2e:** `createMoneyRoleUsers`, `MONEY_ROLE_LOGINS` в `e2e/support/roles.ts`.
- **Правила по ревью таска 02 (для всех следующих):**
  - Отчёт с областью `scope.locationIds` / `legalEntityIds` фильтрует по ней сам в своём `query`; **пустой список = ноль строк**,
    не «всё» (движок подставляет только `scope.locationId`). Первый денежный отчёт каждого таска — тест «пустая область → ноль строк».
  - Действие тревоги со смыслом «не своё» (`founder_payout`, тревоги утверждений, выплаты) в своём `onAction` зовёт
    `can(..., { authorUserId / payeeUserId })` — `canResolveAlert` пропускает админа мимо исключений. Тест в таске-владельце.
  - **Утверждения (таск 04):** при пустующей роли гл. бухгалтера шаг «проверил» делает учредитель, который не автор;
    если активный учредитель один — он проходит оба шага с отметкой «роль пустует». Иначе `NO_OWN_STEP` ставит тупик (M-2).
  - **Резолвер ИП (таск 06):** `registerAccountantResolver` зовётся из `register()` денежного модуля; тест «после initDomain
    резолвер не заглушка»; `disableAndTransfer` бух. по ИП и смена роли с `ip_accountant` переносят / снимают привязку ИП.

### Из таска 03 — кит D·Nur: оболочка и компоненты

- Всё — из `src/ui/kit/` (табличное — `src/ui/table/`). Образец живьём: `/a/kit` (только админ), e2e `e2e/kit.spec.ts`.
- **Каркас:** `Screen({ titleKey, titleValues?, backHref?, primaryAction?, helpId?, tabs?: { items: TabItem[]; activeId }, children })`.
  Есть `primaryAction` — внизу только кнопка, нижнего меню нет; на компьютере кнопка уходит в шапку. Меню рисует любой список
  `NavItem { href, labelKey, icon, tourId? }` — сейчас из переходного `nav.ts`, таск 05 подставляет `navFor`.
- **Главные и списки:** `Tile({ href, icon, label, count?, id })`, `KpiCard({ variant?, label, value, unit?, delta?, href?, aside?, testId?, tourId? })`
  (dark → `data-kpi="dark"`), `Delta`, `ActionRow({ label, icon?, href? | onClick?, tourId? })`, `TodayList({ tasks, total, allHref })` + `TaskCard`,
  `Tabs({ tabs, activeId })` (≤ 4 на телефоне, остальные под «Ещё»), `ListCard({ title, meta, value?, tag?, href?, tourId? })`.
- **Листы и подтверждения:** `Sheet({ open, onClose, title, footer? })`,
  `ConfirmSheet({ open, onClose, onConfirm, title, consequence?, confirmLabel, cancelLabel?, busy? })` — необратимое,
  `UndoToast({ message, onUndo, onDone, durationMs? })` (8 с) — обратимое, `FilterSheet({ appliedCount, onApply, onReset, resultCount?, busy? })`,
  `OverflowMenu({ items })` (Excel и редкие действия — сюда), `Chip({ label, onRemove })`.
- **Навигация и справка:** `Sidebar`, `NavItemLink`, `BottomNav`, `Switcher({ place, detail?, places?, activeId? })`,
  `HelpButton({ title, helpId?, onShowTips? })`. **Элементы:** `Tag`, `Pill({ variant?, selected? })`, `Badge`, `Avatar`, `Progress`,
  `BarChart`, `Glow`; `StatusBadge` рисует `Tag`.
- **DataTable на телефоне:** карточки вместо таблицы; фильтры — в листе `FilterSheet`, Excel — в «⋯»; колонки сверх карточки
  (или сверх семи) — под «Подробнее». e2e, которые жмут фильтр или Excel, открывают сначала лист или «⋯».
- **Якоря `data-tour` (для слоя экскурсии, таск 21):** `Tile` — `id`; пункты `NavItemLink` и `BottomNav` — `tourId ?? href`;
  `Tabs` — `tab.tourId ?? tab.id` и `tabs-more`; главная кнопка — `primary`; `?` — `help`; `Switcher` — `switcher`;
  `FilterSheet` — `filters`; `OverflowMenu` — `overflow`; поиск DataTable — `search`; первая строка списка — `first-row`;
  `TodayList` — `today`; «Ещё» в нижнем меню — `nav-more`. Вкладки рисуются дважды (телефон и компьютер) — экскурсия берёт только видимый якорь.
- **Переходное (закрывает таск 05):** колокольчик и «Отправить админу» ещё в шапке (на них стоят e2e `feedback`, `receiving`, `excel`);
  в нижнем меню 3 пункта без «Задач»; счётчики пунктов админа считает `Screen`. `NavCount`, `Bell`, `AdminSendButton`, `ActingBanner`
  — старые классы, в списке исключений `forbidden-classes`.
- Пакеты закреплены точными версиями; кириллица в `--text-display` / `--text-kpi` — вес 300; `--color-*: initial` — таск 33.

### Из таска 04 — денежное ядро

- Всё — из `@/domain/money`. **Команды:** `postOpeningBalance(ctx, { idempotencyKey, place: PlaceRef, amount, businessDate? })`,
  `getWhereMoney(ctx, { asOf? })`, `requestClosedEdit(ctx, { idempotencyKey, kind, scopeKey, periodKey, reason })`,
  `decideClosedEdit(ctx, { requestId, decision, comment? })`.
- **Внутренние:** `ensurePlace(tx, ref, now)`, `createMoneyDoc(tx, ctx, draft)`,
  `transitionMoneyDoc(tx, ctx, { docId, to, reason?, allowOverdraft?, closedEditId? })`, `confirmMoneyDoc(tx, ctx, { docId, byWorkerPin? })`,
  `postMoneyMovements(tx, sys, { source: { kind: doc | shift | bank_line | payout, id }, revision, lines, at?, allowOverdraft?, closedEditId? })`,
  `reverseMoneyMovements(tx, sys, { source, revision, closedEditId? })`,
  `requireApproval(tx, ctx, { subject, subjectId, amount, founderMin, steps?, data? })`,
  `recordApproval(tx, ctx, { subject, subjectId, step, decision, comment?, payeeUserId? })`, `approvalState(tx, subject, ids)`,
  `assertPeriodOpen(tx, kind, scopeKey, periodKey)`, `closePeriod(tx, ctx, { kind, scopeKey, periodKey })`.
- **SQL и чистые:** `moneyBalanceSql`, `flowPnlSql(flowExpr, section?)`, `ddsSectionSql`, `MONEY_FLOW_RULE`, `MONEY_FLOWS` (25 видов),
  `commissionOf`. Перемещения (`transfer`, `advance_issue`, `advance_return`) в сумме ноль; у `expense` статья обязательна.
- **Таблицы:** `money_places`, `money_docs`, `money_doc_events`, `money_doc_photos`, `money_movements`, `approvals`, `closed_periods`
  (миграции 0008, 0009; следующая — 0010). Только вставка, кроме `money_docs`: меняются `status`, `current_revision` (+1),
  `confirmed_at`, `cancelled_at`.
- **Места:** `point_till`, `manager_cash`, `main_cash`, `advance`, `bank_account`, `transit_terminal`, `transit_aggregator`,
  `transit_encashment`; `ensurePlace` идемпотентен по `ref_key`.
- **Документ:** `draft` → `awaiting_counterparty` / `awaiting_approval` → `approved` → `done`; `rejected`, `cancelled`.
  `done` пишет движения, `cancelled` из `done` — обратные. **Другой модуль пишет деньги так:** `createMoneyDoc` →
  `transitionMoneyDoc(to: done)`, либо `postMoneyMovements` с источником `shift` / `bank_line` / `payout`.
- **Утверждения:** план шагов в строке `request`; пустующая роль гл. бухгалтера — шаг проходит учредитель с отметкой,
  единственный учредитель — и свои; иначе `FORBIDDEN money.err.noOwnStep`.
- **Периоды:** закрытый (`scopeKey` = id точки) → `CONFLICT money.err.periodClosed`; правка — по разрешению `closed_period_edit`.
- **По ревью таска 04:** ядро проверяет закрытие только вида `day` (точка + дата). Остальные периоды — неделя банка (таск 26),
  табель (07), месяц зарплаты (12) — владельцы закрывают `closePeriod` и проверяют `assertPeriodOpen` на своих путях записи сами.
  Ввод начальных остатков мест — право `money.articles.manage` (отдельного права нет, список закрыт); остатки долгов —
  таски 17 (поставщики) и 19 (сотрудники). Тревогу `closed_period_edit` поднимает таск 27.
- **По починке таска 04 (миграция 0010; следующая — 0011):** переход документа в `approved` / `done` требует завершённых
  утверждений, если запрос есть (`money.err.approvalIncomplete`). Получатель выплаты для `NO_OWN_STEP` — из `data.payeeUserId`
  запроса, затем `counterpartyUserId` документа: **вызывающий выплаты кладёт получателя туда**, аргумент — запасной.
  Обращение движений — один раз (`UNIQUE(reverses_id)` + замок источника). Повтор (источник, ревизия) у `shift` / `bank_line` /
  `payout` молча ничего не пишет — правка только новой ревизией. **Строка с `locationId` обязана нести `businessDate`**
  (кроме `opening`), иначе VALIDATION `money.err.businessDateRequired`. Одно разрешение правки закрытого — один источник (замок).
  `money_places` неизменны (триггер). Гонка шагов утверждения → CONFLICT, не 500.
  Единственный учредитель при пустующем гл. бухгалтере проходит оба шага, если получатель — не он сам (подотчёт закупщику — да;
  выплата себе — `noOwnStep`).


### Из таска 05 — пространство, навигация, «Задачи»

- **Реестр меню:** `src/ui/nav/registry.ts` — `NAV_ITEMS` (`id`, `labelKey`, `icon`, `href`, `match`, `ready`, `roles`, `perm?`, `tabs?`,
  `taskSource?`) и `WORKSPACE_LAYOUT` 9 пространств.
  - Чтобы включить пункт, ставят `ready: true` в его записи. `nav.test.ts` проверяет, что страница есть и пунктов в пустоту нет.
  - Новый экран, которого нет в реестре, добавляют записью туда же, а не своим меню.
- **`navFor(kind, allowedIds, { includeNotReady? })`** (`src/ui/nav/navFor.ts`) → `{ kind, switcherKey, groups, items, home, tiles, actionRow,
  bottom (ровно 4), historyHref, activeId, titleFor, helpFor }`.
  - `navForCtx(ctx, locationType)` → `{ kind, allowed }` (`src/ui/nav/server.ts`).
  - В `Viewer` лежат `workspace`, `allowedNav`, `places`.
- **Пространство:** в `@/domain/identity` — `Workspace`, `WorkspaceKind`, `homeOf`, `fixedWorkspaceOf`, `listWorkspaces(ctx)`;
  `ctx.workspace?` (тип необязателен, `buildCtx` заполняет всегда).
  - Веб: `chooseWorkspace(value)`, cookie `act_as` = `network | purchaser | <id точки>`.
  - Не-админ не переключается (FORBIDDEN). У новых ролей `actingLocationId = null`, `/l` им закрыт. GET `/a/*` (кроме `/a/act-as`
    и предзагрузки) снимает `act_as` в `proxy`.
- **«Задачи»:** `registerTaskSource({ id, workspaces: WorkspaceKind[], group: decide | do | info, list(ctx), count(ctx) })` из `register()`
  владельца; `listMyTasks`, `countMyTasks`, `sourcesWithTasks` — `@/domain/reports` (`reports/tasks.ts`).
  - Страница `/tasks?source=…&group=…`; `/api/badges` отдаёт `taskCount`.
  - Тексты строки — в своём namespace; для групп `decide` / `do` нужен ключ `nav.tasksPage.source.<id, точки заменены на _>`.
  - **Правило счёта:** `count` = длине `list`. Нет дешёвого отдельного запроса — `count` выводится из `list`, а не пишется вторым условием.
    Тест «count = длине list на всех ролях мира» — у каждого источника.
  - Готовые источники: `alerts.open`, `notifications.unread`, `receiving.await`, `movement.pick`, `request`, `min_stock`, `shortage`.
- **Редиректы:** `/notifications` → 307 `/tasks`; `/a/directory` → 307 `/a/directory/users`.
- **`Screen`:**
  - `titleKey` необязателен: по умолчанию заголовок — подпись пункта реестра, `helpId` — id активного пункта.
  - В шапке только «←», заголовок и «?». «Написать админу» — в листе «?» (`HelpButton extra`).
  - Колокольчика нет; `Bell`, `NavCount` и `ui/kit/nav.ts` удалены.
  - Нижнее меню — 4 пункта; боковая панель — у `admin`, `chief_accountant`, `ip_accountant`.
- **Заглушки:** главные `/ip` и `/cash` показывают карточку «Ждут вас: N». Её **заменяют** таск 20 (`/ip`) и таск 11 (`/cash`),
  вторую чёрную карточку не добавляют.
- **Не сделано (в тасках дальше):**
  - поиск в переключателе (U-12) — таск 09;
  - `/a/map`, `/a/indicators`, `/a/compare` — `ready: false`;
  - вкладки `?tab=` у `/a/money/*` в реестр не внесены.

### Из таска 06 — справочники денег

- Всё — из `@/domain/money` (`src/domain/money/refs/`).
- **Таблицы:** `legal_entities`, `bank_accounts`, `cash_registers`, `card_terminals`, `delivery_aggregators`, `commission_rates` (только вставка),
  `location_legal_entities`, `expense_articles`, `income_articles`, `expense_templates`, `revenue_plans` (миграции 0011, 0012).
- **Команды** `(ctx, input)` → `Result<{ id }>`, с ключом идемпотентности; есть `id` — правка, нет — создание.
  - Только учредитель (`money.refs.manage`): `upsertLegalEntity`, `upsertBankAccount`, `upsertCashRegister`, `upsertTerminal`,
    `upsertAggregator`, `setCommissionRate({ terminalId | aggregatorId, pct, effectiveFrom })`, `setLocationLegalEntities`, `setRevenuePlan`,
    `setLocationMoneyFields`.
  - Учредитель и гл. бухгалтер (`money.articles.manage`): `upsertExpenseArticle`, `upsertIncomeArticle`, `upsertExpenseTemplate`,
    `setSupplierMoneyFields`.
  - `setMoneyRefActive({ kind, id, active })` — права по виду записи.
- **Чтение:** `listLegalEntities`, `listBankAccounts`, `listCashRegisters`, `listTerminals`, `listAggregators` — бухгалтер по ИП видит только
  свои ИП (`legalEntityIds`), агрегаторы общие.
  - Ещё: `listExpenseArticles`, `listIncomeArticles`, `listExpenseTemplates`, `listRevenuePlans`.
  - `commissionPctAt(db, { terminalId } | { aggregatorId }, date)` — ставка на дату или `null`.
  - `systemArticleId(tx, code)`, `ensureSystemArticles(tx, now)` — системные статьи. Тесты их стирают (TRUNCATE): e2e-спек зовёт сам,
    `extendMoneyWorld` — тоже.
- **Поля точки:** `shiftMode` (`single` | `day_night`), `hasCashRegister`, `managerUserId`; ИП точки — `setLocationLegalEntities`.
- **Поля поставщика:** `inn`, `kind` (`regular` | `market` | `service`), `debtLimit` (копейки), `paymentDelayDays`, `defaultLegalEntityId`.
  В типах `Location` и `Supplier` поля необязательны — читать с `??`.
- **Резолвер ИП:** регистрирует `register()` денежного модуля. `AccountantResolver.release?` снимает привязку при смене роли
  с `ip_accountant`.
- **Импорт:** `/a/money/import?kind=legal_entity|bank_account|terminal|expense_article|income_article`; `POST /a/money/import/run`
  (multipart, `commit=1` — запись); шаблон `GET /a/money/import/template?kind=`.
  - Домен: `importMoneyRefs(ctx, { kind, fileName, bytes, dryRun })`.
  - `readImportFile` (catalog) принимает число колонок третьим параметром.
- **Экраны:** `/a/money/acquiring?tab=entities|equipment`, `/a/money/income`, `/a/money/expenses`, `/a/money/flow?tab=where|opening`,
  `/ip/acquiring`, `/a/directory/revenue-plan?month=`, каркас карточки `/money/doc/[id]` (`getMoneyDocCard`).
  - Формы первого круга: точка (`/a/directory/locations?edit=`), поставщик (`/a/directory/suppliers?edit=`) — обе только `adminCtx`.
  - Ввод начальных остатков — право `money.articles.manage`.

### Из таска 07 — зарплатный проект: люди и табель

- Модуль `@/domain/payroll`.
- **Таблицы:** `employees`, `employee_assignments`, `employee_rates`, `employee_requests`, `timesheet_entries`,
  `employee_debt_entries`, `view_log` (миграции 0013, 0014). Только вставка (триггеры) — все, кроме `employees` и `employee_requests`.
- **Команды `(ctx, input)`:**
  - заявки: `submitEmployee`, `decideEmployeeRequest`, `resubmitEmployeeRequest`, `requestEmployeeChange`;
  - переводы и учётки: `transferEmployee`, `cancelTransfer`, `linkEmployeeAccount`, `listUnlinkedAccounts`;
  - чтение: `listEmployees`, `getEmployee`, `listEmployeeRequests`, `listRateArchive`;
  - импорт: `previewEmployeesImport`, `commitEmployeesImport`;
  - табель: `recordTimesheet`, `closeTimesheet`, `getTimesheetDay`, `listClosedTimesheetEdits`;
  - долги: `addEmployeeDebt`.
- **Внутренние:**
  - `timesheetDayStatus(tx, { locationId | null, date })` → `{ status: not_required | empty | partial | filled, total, marked, monthClosed }` — для смены (08);
  - `addEmployeeDebtInternal(tx, ctx | sys, { employeeId | userId, kind, amount, source?: { shiftId | discrepancyId | sheetId }, comment? })` →
    `{ entryId, created, employeeId }` — для смены (08), приёмки (17), выплат (19);
  - `expectedSalary(tx, { employeeId, month })` → копейки | `null` (процентные ставки и нет истории — `null`);
  - `employeeDebtBalance(tx, employeeId)`;
  - `detectDeadSouls`;
  - `raiseNoShiftsPayout(tx, ctx, { employeeId, month })` — зовёт таск 19.
- **Видимость `payrollView(actor, { employment, employerLegalEntityId, locationId })`:**
  - `full` — учредитель и гл. бухгалтер;
  - `official` — бухгалтер по ИП: официальные сотрудники своих ИП, без ставок;
  - `to_pay` — управляющий: своя точка, без ставок, ИП и условий;
  - `null` — FORBIDDEN.
  - Хэши карты и паспорта наружу не выходят.
- **Тревога `dead_soul`:** ключ `dead_soul:<id>:<phone|card|passport>:<otherId>` (или `no_shifts:<month>`). Решает учредитель:
  «Отключить сотрудника» → `dismissed`.
- **Табель:**
  - закрытие — `closePeriod('timesheet_month')`, область — id точки или `office`; закрыть можно после конца месяца;
  - после закрытия правит только гл. бухгалтер с причиной;
  - тревогу `timesheet_not_closed` поднимает задача `payroll.timesheetCheck` (раз в час, после 3-го числа).
- **Экраны:**
  - `/a/payroll` (вкладки «Сотрудники», «Табель»: `?tab=timesheet&place=office|<id>&date=`), `/a/payroll/new`;
  - импорт: `/a/payroll/import`, шаблон CSV — `/a/payroll/import/template`;
  - `/l/staff`, `/l/staff/new`, `/l/timesheet`, `/employee/[id]`;
  - общий код — `src/ui/payroll/`.
  - Пункты меню `net_payroll`, `pt_staff`, `wh_timesheet` — `ready: true`. `/ip/payroll` — таск 19.
- **Оговорки:**
  - ИП-работодатель хранится uuid без внешнего ключа на `legal_entities`;
  - связь с учёткой и отмена перевода идут по праву `payroll.dismiss.prepare`;
  - управляющий оформляет только «неофициально».
- **По починке таска 07 (миграция 0015 — FK на `legal_entities`):**
  - `recordTimesheet` пишет только назначенным на точку на месяц записи;
  - карта и паспорт хэшируются HMAC с ключом `PAYROLL_HASH_KEY` (в production обязателен);
  - ставка или перевод не раньше 1-го числа текущего месяца;
  - гашение долга не больше долга; без источника нужен `idempotencyKey`.
  - **Правило пустующей роли — одна функция `approvalVacancy` из `@/domain/money`**: второй копии не писать.
  - Тревоги получили `valueKeyPrefix` у поля (подпись значения-кода из словаря) — единственная правка `AlertCard` в этом круге.

### Из таска 09 — сеть: обзор, карта проектов, «Руководителям»

- **«Обзор сети» `/a`:**
  - одна чёрная карточка «Ждут решения»;
  - ≤ 4 плиток `OVERVIEW_TILE_IDS` (`tile-received`, `tile-discrepancies`, `tile-inTransit`, `tile-writtenOff`) — число по тому же условию,
    что строки отчёта по ссылке;
  - один график и «Все показатели» → `/a/indicators` (там 11 плиток первого круга, точки, товары, фильтры).
- **Слоты — только заменой тела файла, не вставкой в `/a/page.tsx`:**
  - `src/ui/dashboard/slots/PayrollSlot.tsx` — таск 12;
  - `src/ui/dashboard/slots/FoundersSlot.tsx` — таски 29 и 30.
  - Оба — async-компоненты `({ ctx })`, сейчас `null`; страница оборачивает их в `data-slot`.
  - «Выручку вчера» в чёрную карточку таск 29 ставит одной строкой в `/a/page.tsx`.
- **`getProjectsMap(ctx)`** (только учредитель) → `{ date, tiles }`:
  - плитка — `locationId, name, type, isPlaceholderName`, `goods { receivedCount, shippedCount, awaiting, overdue, openAlerts,
    receivedValue | null, shortageValue | null, red }`, `money | null`;
  - `money` и «Главную кассу» добавляет таск 30;
  - экран `/a/map`, вход в точку — `chooseWorkspace`.
- **«Руководителям»:** `listReportGroups(ctx)`, `groupOf(def)`, `FIRST_ROUND_GROUP` (`@/domain/reports`); `/a/reports?group=<группа>`.
  Тексты групп — `overview.groups.*`.
  - Новый отчёт получает группу в своём определении.
  - `locations_compare` (`/a/compare`) — группа `money`, пока с товарными колонками; денежные дописывает таск 30 в то же определение.
- **Вкладки разделов:** `SectionTabs` берёт вкладки из реестра (`tabs` у пункта), стоят в `/a/reports*` и `DirectoryShell`.
- **Поиск:** `matchesSearch` / `normalizeSearch` — `src/i18n/search.ts` (регистр, е/ё, узбекские апострофы, слова в любом порядке).
  В `Switcher` поиск появляется при > 8 местах.
- `defs/common.ts` `adminOnly` пускает учредителя **и гл. бухгалтера** (имя вводит в заблуждение).


## Из таска 10 (закупщик в новом виде, коммит de217b3)

- Главная `/p`, сверху вниз:
  1. переключатель;
  2. `PurchaserOffline` — офлайн-плашка и очередь «Не отправлено»;
  3. чёрная карточка «Закупить: N» → `/p/tasks`; N равно числу строк списка там;
  4. `ActionRow` «Новая закупка» → `/p/purchase?kind=self`;
  5. `TodayList`: до трёх дел, ссылка «Все задачи (N)» → `/tasks`;
  6. плитки из реестра — `pur_order`, склады, запасы, заявки склада, отчёт поставщиков, подотчёт (`ready: false` до таска 14).
- Таск 14 ставит карточку «В подотчёте» (`KpiCard mint`) в `src/app/p/page.tsx` под чёрной.
- `/p/tasks` — прежний `TaskBoard`. Строки задач закупщика в `purchasing/register.ts` ведут на `/p/tasks`. «Спросили» теперь только на `/tasks`.
- `/p/purchase`: `Screen` рисуют `PurchaseFlow` и `OfflinePurchase`, а не `page.tsx`.
  - Главная кнопка закреплена через `primaryAction`: «Дальше» → «Сохранить» → «На главную».
  - Формат записи outbox и ключи не менялись.
  - Подотчёт таск 14 встраивает в `FormParts.tsx` (секция рядом с `ReceiptSection`) и в `PurchaseFlow.tsx` (`buildInput`, `snapshot`). Остаток без сети он берёт из `bootstrap`.
- Service worker:
  - кэш `erp-shell-<BUILD_ID>` и `SHELL_PAGES` прежние;
  - `keepAsset` кладёт шрифты из `static/media/*.woff2`, на которые ссылаются закэшированные CSS;
  - `/l/report` в `SHELL_PAGES` добавляет таск отчёта дня (M22).
- Реестр:
  - `pur_order` — новый пункт, `ready: true`, вне групп меню, только плитка;
  - `pur_home.match` дополнен `/p/tasks`;
  - подсказка `help.pur_order.hint` — за таском 21.
- `TODAY_COUNT = 3` в `src/app/p/page.tsx` — временная копия `TODAY_LIMIT`, пока таск 13 не починит `RoleHome`. Свести в одну константу — критерий таска 33.

## Из таска 08 (смена и ежедневный отчёт точки)

- Таблицы:
  - `daily_reports`, `shifts`, `shift_drafts`, `cash_shortages`;
  - только на вставку: `shift_lines`, `z_reports`, `shift_pin_confirmations`.
  - Триггеры 0017 на `shifts` защищают счёт открытия, пересчёт закрытия и ключи; ревизия растёт ровно на +1. Поля `status`, `expected_closing`, `diff`, `submitted_at` после сдачи триггером не защищены — их меняет только `submitShift` под `lockShift`.
- Команды:
  - `openShift(ctx, { idempotencyKey, locationId, kind, businessDate?, openedCount })` → `{ shiftId, reportId, handedOver, diff }`;
  - `saveShiftDraft`, `confirmAdvancePin(ctx, { shiftId, employeeId, pin })`;
  - `countShiftClose(ctx, { shiftId, closingCount, lines, signer: { workerId, pin } })`;
  - `submitShift(ctx, { shiftId, submitKey, lines, diffComment?, clientSubmittedAt? })` → `{ expected, diff, reportStatus, shortageId }`;
  - `markShiftNotWorked`;
  - `decideShortage(ctx, { shiftId, decision: write_off | deduct, employeeId?, comment? })` и внутренняя `decideShortageInternal`;
  - `getShiftForm`, `getDailyReport(ctx, { id })`;
  - SQL: `revenueSql(alias)` (`cash, card, delivery, refunds, revenue` по `location_id` и `business_date`), `reportStatusSql`.
- Деньги:
  - источник `shift`; движения пишутся один раз при сдаче через `postMoneyMovements`;
  - строки несут `locationId` и `businessDate`; инкассация — `flow: transfer`, не расход;
  - расход «в долг» денег не двигает: строка `shift_lines` с `paid_by = 'debt'` и `supplier_id` — вход таска 17;
  - «Списать» недостачу — отдельный источник `shift` с id недостачи.
- Автомат: смена `open` → `submitted` | `not_worked`; отчёт `draft` → `submitted`, когда сданы все смены точки по `shiftMode`.
- Тревоги в `cash/register.ts`: `shift_gap`, `cash_refund`, `cash_discrepancy` («Удержать» / «Списать»), `payroll_advance_over_limit` («Согласовано» / «Удержать»).
  - Отклонение 1: `payroll_advance_over_limit` по таблице spec принадлежит payroll, а зарегистрирован в cash — аванс пишет смена.
  - Отклонение 2: ключ тревоги `payroll_advance_over_limit:<id строки>`, а в spec — `<employeeId>:<month>`. Два аванса одному сотруднику за месяц дают две тревоги, и «Удержать» на обеих спишет превышение дважды. Чинит таск 19 (критерий там).
  - Дополнение сверх spec: строки смены, изменённые после пересчёта закрытия, поднимают `shift_gap` с ключом `shift_gap:<смена>:lines`, а `cash_discrepancy` несёт поле `linesChangedAfterCount`. Расходом после пересчёта недостачу не спрятать.
- Источник «Задач» `cash.report_due`: вчера и сегодня точки, красным после срока, `count` = длине `list`, `workspaces: ['location']`.
- Фото:
  - Z — назначение `z_report` (добавлено в `PHOTO_PURPOSES`, колонка text, без миграции); чек — `receipt`;
  - проверка в `prepareLines`; M-23 (сверка Z) отличает их по назначению.
- Экраны:
  - `/l/report?date=` — форма смены на телефоне: `OpenShift`, `ShiftForm`, `Revenue`, `Extras`, `Closing`; e2e `cash-shift.spec` на phone и desktop;
  - `/money/report/[id]` — карточка отчёта;
  - пункт реестра `pt_report` готов, `match` включает `/money/report`.
- M-17 «второй — PIN или вход»: второй подтверждает только PIN работника. В identity нет проверки пароля без открытия сессии. Точке без PIN-работника нужно завести работника с PIN (`/a/directory`).
- Входы следующих тасков:
  - 11 — книга `point_till` и `getDailyReport`;
  - 15 — `revenueSql` и `getDailyReport`;
  - 17 — долговые строки смены;
  - 31 — `submitShift` с `submitKey` и `clientSubmittedAt` как ключом очереди.
- Миграции 0016, 0017. 0018 — починка таска 06; следующая свободная — 0019.
- Коммит 8448458.

### По починке таска 06 (коммит d573682)

- Ставка комиссии: `effectiveFrom` не раньше «сегодня» по поясу бизнеса. Повтор по `id` даёт `replayed`, а не ошибку.
- Терминалы: уникальный индекс `card_terminals_site_code_unique` по (точка, ИП, код сверки), `NULLS NOT DISTINCT`, миграция 0018.
  - Индекс охватывает и архивные терминалы.
  - Перед выкаткой на живую базу нужен запрос на дубли — в отчёт.
- Импорт справочников:
  - вид — в адресе `/a/money/import/run?kind=`; право проверяется до `formData()`;
  - предпросмотр проверяет теми же схемами, что и запись;
  - запись по-прежнему построчная, повтор идемпотентен.
- `defaultLegalEntityId` поставщика — только активный ИП.
- `setRevenuePlan` пишет `change_log` с сущностью `revenue_plan`.
- Внутренняя `releaseLocationManager(tx, { userId, now, actorUserId })` в `catalog/internal.ts` снимает `managerUserId` точек. Её зовут отключение, смена роли или точки управляющего и `disableAndTransfer`.

## Из таска 11, передача 1 (домен касс, ещё не закоммичен)

- Таблицы: `cash_transfers`, `cash_audits` (миграция 0019); триггер «только вставка» у `cash_audits` (0020). **Следующая свободная миграция — 0021.**
- Команды `@/domain/cash`:
  - `createCashPickup`, `createCashHandover`, `recordCashAudit`;
  - `confirmCashTransfer`, `rejectCashTransfer`;
  - `issueFromMainCash`, `decideMainCashIssue`;
  - `recordManagerExpense`;
  - `decideTransferShortage`, внутренняя `decideTransferShortageInternal`.
- Чтение: `getPickupForm`, `listTransfers`, `getCashSummary`, `listManagerCash`, `getMainCash`, `getCashBook`, `handoverStateOf`.
- Статусы:
  - передача: `awaiting_counterparty` («в пути», видна обеим сторонам) → `done` | `rejected`;
  - выдача: `awaiting_approval` → `approved` → `done`.
  - Двойное подтверждение отсекает статус в `transitionMoneyDoc`.
- Тревоги: `manager_cash_held` (задача `cash.managerCashCheck`, раз в час); расхождения идут как `cash_discrepancy` с `data.transferId`.
- Источники задач: `money.confirm`, `money.approvals`, `cash.pickup_due`, `cash.handover_due`.
- Отчёт `point_cash`: денежные колонки `finance`, область — `moneyReportScope`.
- Выдача из главной кассы сейчас умеет инкассацию, расход и выплату учредителю. Аванс, подотчёт и поставщик — за тасками 14 и 17.
- Расход менеджера выше порога идёт утверждением `subject: main_cash_issue`: список утверждений закрыт.

## Из таска 11, передача 2 (экраны и каркас печати)
- Передача 3: `getExpenseForm(ctx)` (`@/domain/cash`) — активные статьи и порог `managerExpenseMax` для формы «Расход менеджера» (`/cash/transfers`, `src/app/cash/_forms/ExpenseForm.tsx`, `expenseAction`); выше порога экран пишет «ушёл на проверку гл. бухгалтеру». Карточка `/money/doc/[id]` даёт ссылку «Печать» для видов cash_pickup / cash_handover / main_cash_recount / main_cash_issue / manager_expense. `taskSource` у `cash_book` — `cash.handover_due` (у `money.confirm` нет рабочего пространства «cash»).

- Каркас печати A4 — `src/ui/print/`:
  - `PrintSheet` (серверный): `{ title, numberLabel, dateLabel, meta?: {label,value}[], table?: { columns: {key,label,align?}[], rows, footer? }, children?, signatures: {label,name?}[], qrUrl, backHref? }`. Тексты приходят уже переведёнными; свои подписи («Печать», «Назад», «подпись», alt QR) — словарь `print` (ru/uz).
  - `PrintButton` (клиентский, скрыт при печати), `qrDataUrl(url)` (пакет `qrcode`, PNG data-адрес). `@page` A4, поля 12 мм, шапка/меню на печати скрыты.
  - Страница печати пишется как `<карточка>/print` без `Screen`: `currentCtx` → чтение с проверкой доступа → `<PrintSheet>`; `qrUrl` = `config.appUrl` + путь карточки. Образец — `src/app/money/doc/[id]/print/page.tsx` (акты приёма, снятия, пересчёта, выдачи).
- Домен: `getTransferAct(ctx, { docId })` (сеть — любой; автор — свой; управляющий — снятие у своей точки; книга и разница скрыты от подтверждающего), `listServedDailyReports(ctx)`.
- Экраны и адреса: `/cash` (чёрная карточка «У меня наличных» → `/cash/book`, «В пути», «Сдать в главную кассу»), `/cash/transfers?location=` (слепое снятие, сдача, список), `/cash/daily`, `/cash/book`, `/l/transfers`, `/l/cash-book`, `/a/money/accounts?tab=main|transfers` (остаток главной кассы, деньги у менеджеров, пересчёт, выдача, утверждения, недостачи).
- Общие части: `src/app/cash/{TransferList,BookList}.tsx`, `src/app/cash/actions.ts` (server actions на команды домена), формы — `src/app/cash/_forms/`, `src/app/a/money/accounts/MainCashForms.tsx`.
- Реестр: `ready: true` и `taskSource` у `cash_transfers` (cash.pickup_due), `cash_daily` (cash.report_due), `cash_book`, `pt_transfers`, `pt_cash_book` (money.confirm), `net_accounts` (money.approvals).
- Владельцы недоделанного:
  - выдача зарплаты из главной кассы — таск 19;
  - подотчёт — таск 14;
  - оплата поставщику — таск 17;
  - прочие движения кассы M-16 (размен, прочий доход, возврат подотчёта, блок «Аренда (доход)» в книге) — таск 25;
  - тесты `manager_cash_held` (лимит, 7 дней без сдачи, закрытие после сдачи) — таск 15.
- Печать: ссылка «Печать» на карточке не скрыта по ролям — решает страница `/print` (`getTransferAct`). Ведомость (12) и отчёт дня (15) пишут свою страницу `/print`, а не расширяют `signaturesOf` в акте.
- `money.confirm` питает два пункта точки (`pt_transfers`, `pt_cash_book`): значок раздела не должен считать его дважды.

## Из таска 18 (документ и общие экраны, коммит 8481fd9)

- «Отменить запись»:
  - правило — `movement/cancelRecent.ts` (`cancelRecent`, `RECENT_CANCEL_TYPES`, `isAuthorInWindow`): автор в окне `ownCancelWindowHours` (по умолчанию 2 ч); учредитель — всегда, с причиной не короче `REASON_MIN`;
  - выдачу отменяет только учредитель;
  - окно считается от `ctx.now − doc.createdAt` под `lockDocument`;
  - обратные движения — через `cancelDocument`; повтор — CONFLICT.
  - Экран прячет кнопку через `cancelRecordRights(ctx, doc, windowHours)` → `{ canCancel, reasonRequired }`; решает домен.
- Отмена инвентаризации — прежний `cancelInventory`. Кнопка учредителя на карточке документа при статусе `finished`.
- Карточка документа:
  - «←» — `backTargetFrom(referer, host, documentId, fallback)` (`src/app/doc/[id]/backTarget.ts`): только свой хост, один ведущий `/`, запасной путь `/tasks`;
  - вкладки — через `Screen tabs`;
  - отмена — один `CancelControl` с `ConfirmSheet`.
- Профиль:
  - «Входы и устройства» (`DevicesSection`, `data-tour="devices"`);
  - «Выйти со всех устройств» отзывает все сессии, кроме текущей (cookie не меняется, `currentCtx`);
  - `/profile/devices?user=<id>` — для `users.manage`;
  - место под «Пройти знакомство заново» — комментарий `TOUR-RESTART` в `src/app/profile/page.tsx`, заполняет таск 21;
  - «Написать админу» у не-админов — в Профиле.
- Выход — `LogoutForm` с `forgetOfflineUser()`.
- `error.tsx` выводит только `error.digest` (код обращения) и две кнопки; есть `not-found.tsx`.
- Тексты:
  - namespace `docview` (кнопки отмены `docview.cancel.<вид>`);
  - в `sessions` добавлены `devices.*`, `profile.*`.
- Не сделано, в отчёт:
  - при отмене уже отгруженного выпуска нет предупреждения о перерасходе;
  - отзыв чужих сессий учредителем не пишется в `change_log`.

## Из таска 12, передача 1 (домен ведомости, ещё не закоммичен)

- Таблицы: `payroll_sheets`, `payroll_sheet_lines`, `payroll_adjustments`, `payroll_payouts` (миграции 0021, 0022). **Следующая свободная миграция — 0023.**
  - `payroll_payouts` создал 12, потому что ведомость читает «выплачено»; пишет её таск 19.
- Триггеры: снимки строк — только на вставку. У ведомости меняются статус, ревизия (+1), причина и отметки проверки и утверждения.
- Команды:
  - `getPayrollScreen(ctx, { month, place?, filter?, search?, ip?, employment? })` — открытие пишется в `view_log` (`payroll_sheet`);
  - `payrollHomeTile(ctx, month?)` — `null` всем, кроме учредителя и гл. бухгалтера;
  - `setSheetStatus(ctx, { locationId | null, month, to, expectedRevision, reason? })` — ведомость создаётся лениво;
  - `addAdjustment`, `decideAdjustment`, `getMonthCheck`, `exportPayrollSheet` (csv/xlsx), `getPayslip`, `defaultPayrollMonth`;
  - чистые: `calcPayrollLine`, `projectSheetRow`, `buildTiles`.
- Статусы: `draft → checked` (гл. бухгалтер или учредитель за пустующую роль) `→ approved` (учредитель) `→ paid → closed`.
  - Возврат в `draft` — с причиной.
  - Корректировка после проверки возвращает в `draft` с ревизией +1.
- Проекции (ключа нет ни в ответе, ни в выгрузке):
  - `full` — учредитель и гл. бухгалтер;
  - `official` — бухгалтер по ИП: официальные сотрудники своих ИП, отработано, на карту, авансы с карты;
  - `to_pay` — управляющий: своя точка, авансы, долги, к выдаче.
- Источник «Задач» `payroll.sheet` (группа `decide`).
- Известно:
  - «на карту» = 0 до таска 28 (1С);
  - проценты — только от выручки точки (`location_revenue`), остальные базы дают `incomplete`;
  - выручка берёт и `submitted` отчёты дня.

### Таск 11 закоммичен (623644f) — что изменила починка ревью рисков

- Тревога расхождения снятия `cash_discrepancy` поднимается в транзакции подтверждения или отказа, а не при создании: до подтверждения её не видит никто.
- Подтверждать и отклонять пересчёт главной кассы может только `cash.handover.accept` (гл. бухгалтер, учредитель). Кассир получает FORBIDDEN.
- «Списать» и «Удержать» доступны только у тревоги с `transferId` и `data.shortage: true` или у тревог смен. Иначе действие скрыто, а принудительный вызов даёт VALIDATION или CONFLICT, и тревога не закрывается.
- Слепота кассира:
  - `point_cash` показывает `closing` и `toPick` пустыми для `cash_manager`, пока нет снятия (`awaiting_counterparty|done`, создано не раньше сдачи отчёта дня);
  - строка `cash.pickup_due` — без суммы.
- `src/domain/reports/defs/locationScope.ts` (`pointReportAccess`, `pointReportScope`, `locationConditions`) создан таском 13, закоммичен вместе с 11.

### Таск 12 закоммичен (13b921e) — экраны, печать, плитка

- Экраны: `/a/payroll` (вкладка ведомости по умолчанию; фильтры в адресе `month`, `place`, `filter`, `ip`, `employment`, `q`), `?tab=check`, `?tab=employees`, `?tab=timesheet`. Ссылки «назад» из `new`, `import`, `/employee/[id]` ведут на `?tab=employees`.
- Выгрузка: `GET /a/payroll/export?month=&place=&filter=&ip=&employment=&q=&format=csv|xlsx`. Колонки — по проекции. `neutralizeFormula` ставит `'` перед `= + - @ tab CR`.
- Печать на `<PrintSheet>`: `/a/payroll/print?month=&place=` (вид `full`) и `/a/payroll/slip/<employeeId>?month=`.
- Плитка `PayrollSlot` (`data-testid="tile-payroll"`) → `/a/payroll?month=`.
  - Стоит на `/a` у учредителя и на главной гл. бухгалтера.
  - Число — «Осталось выдать» из `payrollHomeTile`, теми же функциями, что итог экрана.
  - В 4 итога «Обзора» не входит.
- Вкладка «К выдаче»: `/l/staff?tab=to_pay` (проекция `to_pay`).
- Корректировки выше порога:
  - `listPendingAdjustments(ctx, month?)`, `decideAdjustmentAction`;
  - блок «Корректировки ждут решения» на `?tab=check`;
  - строки `payroll.sheet:adjustment:<id>:<step>` в «Задачах».
- Server actions: `setSheetStatusAction`, `addAdjustmentAction`, `decideAdjustmentAction` (`src/ui/payroll/sheetActions.ts`).
- Таск 19: кнопка «Закрыт» и статусы `paid → closed` завязаны на выплаты; `payroll_payouts` пишет таск 19.

### Из таска 14, передача 1 (сервер подотчёта; экраны — во второй передаче)

- Миграции: 0023 (`advances`, `advance_limits`, `documents.payment_method`, `documents.payment_legal_entity_id`), 0024 custom (триггер `documents`: шапка 10 полей, новые меняются только с `current_revision` +1). **Следующая свободная — 0025.**
- `@/domain/payables`: `issueAdvance`, `decideAdvanceIssue`, `confirmAdvanceReceived`, `returnAdvanceRemainder` (сумма 0 = «Отчитаться» при остатке ≤ 0), `confirmAdvanceReturn`, `checkAdvance` (перерасход → выдача advance_issue «компания должна закупщику», `compensationDocId`), `setAdvanceLimit`; чтение `getMyAdvance`, `advanceSnapshotIn`, `advanceBalanceOf`, `advanceLimitOf`.
- Внутренние для закупки: `recordPurchaseSettlement` (подотчёт → `goods_payment` на месте «подотчёт»; для `debt` пока ничего — **долг поставщику заводит таск 17 в этой же функции**), `reversePurchaseSettlement` (правка и отмена закупки).
- Закупка: `paymentMethod?: 'advance' | 'debt'`, `legalEntityId?`; умолчания — своя закупка = подотчёт, заказ = долг, ИП от поставщика (`defaultLegalEntityId`). Формат записи outbox не менялся.
- Bootstrap: необязательные `advance: { balance, limit, asOf } | null`, `legalEntities`.
- Источник задач `payables.advance`, тревога `advance_overdue`, задача `payables.advanceOverdueCheck`; модуль `payables` подключён в `init.ts`.
- Окно сумм подотчёта — по `issuedAt` следующей выдачи (не по `receivedAt`).
- Выдача подотчёта — своя команда; касса таска 11 не тронута.

### Из таска 14, передача 2 (экраны подотчёта; проверка — в третьем контексте)

- Экраны: `/p/advance` («Ежедневный отчёт» закупщика), `/a/money/advances` (гл. бухгалтер и учредитель), карточка «В подотчёте» (`data-testid="advance-card"`) на `/p`.
- Actions: `p/advance/actions.ts` — `receiveAdvanceAction`, `returnAdvanceAction` (0 = «Отчитаться»); `a/money/advances/actions.ts` — `issueAdvanceAction`, `decideAdvanceAction`, `acceptReturnAction`, `checkAdvanceAction`, `setLimitAction`.
- Домен: `listAdvances(ctx)`, `listPurchasers(ctx)`, `MyAdvance.returnPending`.
- Отчёт `advances` (группа debts; учредитель, гл. бухгалтер, закупщик; у закупщика область `authorUserId`); заготовка `advances` из `defs/moneyPending.ts` убрана.
- Меню: `pur_advance` — `ready: true`, источник `payables.advance`; новый пункт `net_advances` в «Финансах».
- Форма закупки: секция «Оплата» (`PaymentSection`); `Header.paymentMethod`, `Header.legalEntityId`; старый снимок черновика — через `withPayment`.

### Из таска 15, передача 1 (домен контроля кассы; экраны — во второй передаче)

- Миграции: 0025 (`daily_report_events`), 0026 custom (триггер «только вставка»). **Следующая свободная — 0027.** Коммит строго после таска 14 (0023/0024).
- `@/domain/cash`:
  - команды `checkDailyReport(ctx, { reportId })`, `requestReportFix(ctx, { reportId, comment })`, `requestReportEdit(ctx, { idempotencyKey, reportId, reason }) → { requestId }`, `decideClosedEdit`, `reviseReport(ctx, { idempotencyKey, shiftId, reason, lines, diffComment?, closedEditId? })`, `runCashCheck(ctx, { idempotencyKey, target: { kind: 'point', locationId } | { kind: 'manager', userId }, counted, witnessUserId? })`;
  - чтение `listReportEvents(ctx, { reportId })`, `currentLinesAsInput(tx, shiftId, revision)`;
  - внутренние `reportOverdueCheck(sys)`, `scanZGaps(tx, sys, shiftId)`, `registerControl()`.
- «Попросить правку» — событие `fix_requested` (checked → submitted), нового статуса нет. Ревизия закрытого возвращает отчёт в `submitted`. Правка не меняет недостачу смены (`cashctl.err.changesShortage`).
- Отчёт `daily_reports` («Журнал отчётов»): учредитель, гл. бухгалтер, управляющий (своя точка); заготовка из `moneyPending.ts` убрана.
- Тревоги `report_overdue`, `z_report_gap`; `cash_discrepancy` получила `auditId` (у проверки нет кнопок «Списать/Удержать»). Задача `cash.reportOverdueCheck` (5 мин). Источники задач `cash.report_check` (гл. бухгалтер), `cash.report_fix` (управляющий).

### Из таска 19, передача 1 (домен выплат и увольнения; экраны — во второй передаче)

- Миграция 0027: `employee_dismissals`; колонки `payroll_payouts`, `employee_debt_entries.effective_month`, `money_docs.employee_id`, `money_docs.payroll_month`. **Следующая свободная — 0028.** Коммит после тасков 14 (0023/0024) и 15 (0025/0026).
- `@/domain/payroll`: `payCash(ctx, { idempotencyKey, locationId | null, month, employeeIds? })`, `cancelPayout(ctx, { payoutId, reason })`, `markSignatureReceived(ctx, { payoutId })`, `listPayouts(ctx, { month?, employeeId?, limit? })`, `prepareDismissal`, `decideDismissal`.
- `issueFromMainCash` (таск 11) принимает `purpose: 'salary_advance'` с `employeeId`, `month`, `acknowledged?`.
- Внутренние: `dismissEmployeeInternal(tx, ctx, { employeeId, reason, comment, idempotencyKey, date })` (её зовёт действие тревоги `dead_soul`), `applyDismissal`, `checkSalaryAdvance`, `raiseAdvanceOverLimit`, `deductAdvanceOverLimit`, `moveSheet(tx, ctx, sheetId, to, reason)` в `sheet/status.ts`.
- `addEmployeeDebtInternal` — необязательный `effectiveMonth`; остальная сигнатура прежняя (её зовёт таск 17).
- Выплата зарплаты наличными — документ `main_cash_issue` с flow `salary_payout` на каждого сотрудника, без доп. утверждения (ведомость утверждена). Зачёт `offset` пишется при переходе ведомости в `paid`.
- Ведомость: `approved → paid → closed`; `approved → closed` больше нельзя; отмена выплаты возвращает `paid → approved`.
- Тревога `payroll_advance_over_limit`: ключ `payroll_advance_over_limit:<employeeId>:<month>`.
- Починка по ревью (контекст 3): `monthAdvanceTotal` считает и открытые предложения аванса (`draft|awaiting_counterparty|awaiting_approval|approved`), его же зовёт проверка авансов смены. `recordSheetOffsets(tx, ctx, sheet, rows, round)` — `round` = ревизия перехода; `reverseSheetOffsets(tx, ctx, sheet, round)` пишет обратную запись зачёта при `paid → approved`. `AddDebtArgs.round?`, `AddDebtArgs.reversal?` (гасящий вид с обратным знаком). «Оставить» долг при увольнении = `write_off` + `to_collect` на остаток (итог долга не меняется). `TransferAct.employeeName/payrollMonth`; печать `/money/doc/<id>/print` у `salary_advance` — подпись сотрудника вместо PIN.

### Таск 13 закоммичен (4dd7edb) — главные точек

- Главная точки `src/app/l/page.tsx`: переключатель, чёрная карточка (ресторан/Маркет «Ждут приёмки: N» → `/tasks?source=receiving.await`; склад/цех «Собрать заявок: N» → `/tasks?source=movement.pick`), строка действия, «Сегодня» ≤ `TODAY_LIMIT`, до 8 плиток (`homeLayout.ts`, `PointTiles.tsx`), листы выбора на `Sheet`. Меню — `navForCtx(ctx, location.type)`.
- `TODAY_LIMIT` — `src/ui/kit/todayLimit.ts` (не клиентский файл; серверные страницы берут его отсюда).
- `<Tile>` принимает `href?` или `onClick?` (плитка-кнопка).
- `receiving.await` строится из `listAwaitingReceipt`: ссылка, `dueAt`, `overdue`, этап; `TaskRow.dueAt`; `/tasks` рисует `DueTimer`.
- Отчёты `location_daily` («Ежедневный отчёт» склада и цеха) и `supplier_receipts` («Отчёт поставщиков»), без денег; страницы `/l/day`, `/l/suppliers`; пункты `wh_day`, `wh_suppliers` готовы.
- «Задачи» тревог: отбор — SQL `visibleAlertsCondition`; строки с `group` по `canResolveAlert` (`perRowGroup`); у админа вне сети адрес остаётся в `/tasks`. `inNetworkWorkspace(ctx)` в `alerts/notifications.ts`.
- `isPrefetchRequest(request)` в `src/proxy.ts`.
- e2e-помощники: `tapTile`, `tapAction`, `awaitingRow` в `e2e/support/ui.ts`.

### Таск 14 закоммичен (decf9a5) — подотчёт закупщика

- Меню: отдельного пункта подотчёта в «Финансах» нет (меню сети — по картинкам клиента). `/a/money/advances` — вкладка «Подотчёт» (`nav.tab.advances`) у `net_purchasing` «Закупки и заявки»; там же `match` и `taskSource: 'payables.advance'`. Счётчики меню: admin 17, chief 14.
- Способ оплаты при правке закупки: поле не прислано → способ и ИП текущей ревизии; у старых закупок (до 0023) способ `NULL` = «не списывать подотчёт» и остаётся `NULL`. Умолчание по виду (своя — подотчёт, заказ — долг) — только у новой закупки. **Таск 17**: долг поставщику по закупке со способом `NULL` — решить явно.
- `issueAdvance` с ключом, занятым компенсацией перерасхода (`advance-owed:<id>`), → CONFLICT `ledger.idempotencyKeyTaken`.
- Тревога `advance_overdue` — только срок 24 часа (тревоги «выше лимита» нет; лимит — предупреждение в форме).

### Таск 15 закоммичен (0f838a7) — контроль кассы

- Экраны: `/money/report/[id]` (кнопки «Проверен», «Попросить правку», «Исправить», «Разрешить» / «Отказать» у закрытого, фото Z, история, «Печать»), `/money/report/[id]/print` (A4 на `<PrintSheet>`), `/money/report?edit=<id>` (редирект на карточку), `/a/money/daily` (по умолчанию вчера, «Внезапная проверка»), `/a/money/report-log`, `/l/report-log` (`<DataTable reportId="daily_reports">`).
- Actions: `src/app/money/report/[id]/actions.ts` — `checkReportAction`, `requestFixAction`, `requestEditAction`, `decideEditAction`, `reviseAction`; `src/app/a/money/daily/actions.ts` — `spotCheckAction`.
- `@/domain/cash`: `linesAsInput(lines, zs)`, `getClosedEditRequest(ctx, { reportId })`; `assertClosedEditPermit` экспортирован из `@/domain/money`.
- Тревога `manager_cash_held` закрывается актом приёма в той же транзакции: `closeHeldIfCleared(tx, userId, now)` (`cash/transfers/held.ts`); её же зовёт часовая `managerCashCheck`.
- Повтор `reviseReport` по ключу: сначала права по точке и автор, потом ответ повтора.
- Меню: `net_daily` (ready, `taskSource: 'cash.report_check'`), `net_report_log`, `pt_report_log` (ready), `pt_report` (`taskSource: 'cash.report_fix'`). В сети не осталось неготовых пунктов — `nav.test.ts` это допускает.
- Миграции 0025, 0026 закоммичены; следующая свободная после таска 19 (0027) — 0028.

### Из таска 17, передача 1 (домен долгов поставщикам; экраны — во второй передаче)

- Миграции 0028 (`supplier_debt_entries`, `debt_allocations`, `inter_entity_debts`), 0029 custom (только вставка). **Следующая свободная — 0030.** Коммит после таска 19 (0027).
- Команды `@/domain/payables`: `paySupplierFromMainCash(ctx, { idempotencyKey, supplierId, legalEntityId, amount, allocations? })`, `postOpeningSupplierDebt(ctx, { idempotencyKey, supplierId, legalEntityId?, amount, invoiceNumber?, dueDate?, businessDate? })`, `getSupplierDebts(ctx, { supplierId? })`.
- Внутренние: `applyBankPayment(tx, ctx, { lineId, supplierId, legalEntityId, amount, allocations? })` (её зовёт импорт выписки — таск 23/26), `recordPurchaseDebt`, `reversePurchaseDebt`, `recordSupplierInvoice(tx, sys, { receiptId, invoiceTotal, invoiceNumber? })`, `recordExpenseOnCredit`, `syncShiftExpensesOnCredit` (одна строка в `cash/close.ts`), `recordSupplierClaim`, `recordSupplierReturn(tx, ctx, { documentId, amount? })`, `checkSupplierDebts(now)`.
- Правило: долг по накладной = запись + поправки − распределения; платёж больше долга → отдельная предоплата; претензия и возврат — свободный кредит (гасит накладные этой закупки первыми); оплаты распределяются «старые первыми» (M.3.5). Закупка со способом `NULL` долга не заводит.
- Тревоги `prepayment_open`, `supplier_debt_overdue` (через `alerts.open`, отдельного источника задач нет); задача `payables.debtDueCheck` (сутки). Права `debts.view`, `debts.pay`, `debts.opening`.
- «Вина закупщика» в тревоге приёмки без карточки сотрудника у закупщика → VALIDATION `debts.err.createEmployeeCard` (M-47).

### Таск 16 закоммичен (585dc3b) — экраны операций точки

- Экраны точки (приёмка, сборка, отгрузки, выдача, выпуск, списание, возврат, инвентаризация, заявки, остатки) — на классах D·Nur, вне списка исключений теста классов. Адреса и команды не менялись.
- Приёмка: в `LineEditor` заметка и фото — под кнопкой «Ещё» (`receiving.ui.sheet.more`), открыты сами, если уже заполнены. Инвентаризация: отмена — `Sheet` с причиной, завершение — `ConfirmSheet`.
- Переименования: `movement.{output,writeOff,supplierReturn}.submit` — «Записать выпуск / списание / возврат»; `movement.home.op.shipToPoint` — «Отгрузка без заявки»; `common.docKind.opening` — «Начальные остатки»; `receiving.ui.sheet.confirm` — «Подтвердить подсчёт». e2e ищут кнопки по этим текстам.

## Таск 19 закоммичен (e464984)

- Выплаты зарплаты — `src/domain/payroll/payouts/`: выдача наличными, отмена выдачи с разворотом зачётов (`reverseSheetOffsets`), аванс с проверкой 50 % (учитывает и открытые предложения — `monthAdvanceTotal`), увольнение с суммой «к взысканию», печатный акт аванса (`/money/doc/[id]/print`).
- Отчёт `payroll_payouts` в реестре (из `moneyPending` убран). Миграция 0027; следующая свободная после 17 — 0030.
- Чистая проверка: tsc 0, vitest 1190/1191 — единственный красный `receiving.test.ts:274`, известный флак (UUID содержит «50»), к 19 не относится.

### Таск 22 закоммичен (b11c41d) — экраны сети

- Экраны сети первого круга (тревоги, журнал, предложения, справочники, настройки, импорт) — на ките D·Nur; их файлы убраны из списка исключений запрещённых классов.
- `ColumnDef.shortCode?: boolean` (src/domain/reports/types.ts) — на экране «…7F3A», в xlsx полное значение; `shortCode(id)` в src/ui/table/cells.tsx. Колонка `device` журнала — с `shortCode`.
- `settingsInputFromForm(v): SettingsInput` (src/app/a/directory/settingsInput.ts) — `saveSettingsAction` только зовёт её; пороги в рублях → копейки, группа порогов не трогает другие группы и пояс/валюту.
- `screenTitle(stored)` (src/ui/feedback/screenTitle.ts) — админу в карточке предложения название экрана без адреса; без названия строка «Экран» скрыта.
- «Отключить» пользователя — через `ConfirmSheet` (`DeactivateUser` в users/AccessExtras.tsx), ключи network.users.deactivate{Ask,Consequence,Back}.
- Вкладки `net_locations` в меню: tab.locations / plan / settings (messages/*/nav.json).

### Таск 17 закоммичен (7b4cfe3) — долги поставщикам

- Книга долгов — `src/domain/payables/debts/` (миграции 0028, 0029 «только вставка»): долг по накладной = запись + поправки − распределения; переплата → отдельная предоплата (тревога `prepayment_open`); претензия и возврат — свободный кредит; просрочка — `supplier_debt_overdue` (аудитория CH и PU — сузить до ответственного должен таск 20).
- Оплата: `paySupplierFromMainCash(ctx, { idempotencyKey, supplierId, legalEntityId, amount, allocations?, invoiceFileId })` — через утверждение выдачи из главной кассы (`requireApproval` / `decideMainCashIssue`; выше `mainCashIssueApprovalMin` гл. бухгалтер → учредитель, до утверждения ни движения, ни распределения; без фото накладной — VALIDATION); применение после утверждения — `applyDebtPaymentOfDoc(tx, ctx, docId)`, `settleMainCashIssue` экспортирован из cash/transfers/mainCash.ts. `paySupplierFromAdvance(ctx, { idempotencyKey, purchaserUserId, supplierId, legalEntityId, amount, invoiceIds?, allocations? })` — документ `manager_expense`, движение `debt_payment`. `applyBankPayment` — для тасков 23 и 26. `postOpeningSupplierDebt` — начальный долг.
- Хуки: закупка «Долг» (`recordPurchaseDebt`), накладная приёмки (`recordSupplierInvoice` — поправкой, один раз), «Вина закупщика» требует карточку сотрудника (VALIDATION `debts.err.createEmployeeCard`), расход смены «в долг» — `syncShiftExpensesOnCredit` в `submitShift` и `reviseReport`.
- Права `debts.view` (CH, PU — свои накладные, PM — своя точка после приёмки по С24), `debts.pay`, `debts.opening` (CH).
- Экраны: `/a/money/debts` (вкладка «Долги поставщикам» у net_purchasing), `/l/debts` (pt_debts), `/p/debts` (вкладка у pur_suppliers). Общий `DebtList({ view, showCredit })` из `@/ui/debts/DebtList`.
- Взаимный импорт: cash/transfers/mainCash.ts ↔ payables/debts/payDoc.ts.

### Таск 21 закоммичен (5b632a1) — знакомство с платформой

- Домен: `listSeenTours(ctx)`, `markTourSeen(ctx, { tourKey, version, outcome })`, `resetTours(ctx)` из `@/domain/identity`; таблица `user_tours (user_id, tour_key, version, outcome, at)`, ключ `(user_id, tour_key)`, миграция 0030. Ключи: `ws:<вид места>`, `sec:<id раздела>`, `sec:auto`. Отметки приходят в `Viewer.seenTours`.
- Механизм: `src/ui/tour/` — `tourStepsFor(nav, 'bottom' | 'sidebar', { founder? })`, `sectionStepsFor`, `hasSectionTexts`, `resolveText`, `TOUR_VERSION = 1`; `<TourLayer/>` в `SessionGate`; действия `markTourAction`, `resetToursAction`; «Пройти знакомство заново» в профиле.
- Тексты шага: `help.<id>.what` → `help.<id>.hint` → `tour.items.<id>`. Экскурсия раздела запускается, только если есть `help.<id>.btn.*` — тексты пишет таск 32.
- Не стартует при открытом диалоге, `[role=alert]` или без сети (`targets.ts:isScreenBusy`).
- e2e: в `erp_e2e` триггер помечает знакомство просмотренным каждой новой учётке (`resetE2eDb`); спек знакомства включает его явно `enableTourFor(login)`. Новые спеки, где нужно знакомство, зовут `enableTourFor`.

### Починка «Работать за точку» (f96bc45) — после таска 22

- Next вырезает заголовки `rsc` и `next-router-prefetch` до proxy, поэтому RSC-предзагрузки /a/* из боковой панели desktop сносили cookie `act_as`. Теперь `src/proxy.ts` считает предзагрузкой запрос с `Sec-Fetch-Dest: empty` и cookie не трогает; полная загрузка /a/* (`Sec-Fetch-Dest: document`) снимает act_as, как раньше.
- Клиентский переход на /a/* снимает act_as в `NetworkReturn` (src/ui/identity/NetworkReturn.tsx, в макете /a) через `leaveActingAction` (src/ui/identity/actions.ts); на /a/act-as не снимает. Снятие act_as — два места: proxy (полная загрузка) и NetworkReturn (клиентский переход).

### Таск 25 закоммичен (20e5d0c) — доходы и расходы

- Отчёты `incomes`, `expenses`, `rent` в реестре (moneyKind 'finance'; управляющий — своя точка, бухгалтер по ИП — свои ИП; у ИП в доходах только безнал). Общий SQL — `defs/incomeExpenseSql.ts`; «расход ≠ перемещение» — по виду движения (`flowPnlSql`).
- Домен (`@/domain/money`): `allocateByRevenue(total, revenues): Share[]` (остаток копеек — точке с наибольшей выручкой), `getGeneralExpenseShares(ctx, { month })`, `checkExpenseDuplicate(tx, sys, { movementIds })` — зовётся из `postMoneyMovements`, `checkOtherIncome(tx, sys, { month? })`.
- Тревоги (владелец money): `expense_duplicate` («Это дубль» отменяет второй денежный документ; для смены, выписки и выплаты — отказ с подсказкой исправить у владельца), `other_income_missing` (допуск — настройка `otherIncomeTolerancePct`; статья, заведённая после месяца, тревоги не даёт); задача `money.otherIncomeCheck` раз в час.
- Касса M-16: `cash_move.incomeArticleId` (колонка `shift_lines.income_article_id`, миграция 0031) обязателен у «прочего дохода»; сервер отклоняет системные статьи, статьи чужой точки и «Аренду (доход)» (`cash.err.rentNotInCash`, `incomeArticleNotAllowed`) — и при сдаче, и при исправлении смены.
- Экраны: `/a/money/income` (Отчёт, Аренда, Статьи), `/a/money/expenses` (Отчёт, Общие по точкам, Статьи и шаблоны), `/l/expenses`, `/ip/income`, `/ip/expenses`. Ссылка источника смены — `/a/money/daily?location=&period_from=&period_to=`.

## Таск 24 закоммичен (62f52ea)

- Таблицы `hr_documents` (паспорт, патент, договор, регистрация; согласие, файл) и `contract_periods` (0033 — только вставка). Миграции 0032, 0033.
- Домен `@/domain/payroll` (через `hr/index.ts`): `uploadHrDocument`, `addContractPeriod` (FOR UPDATE сотрудника, повтор ключа под блокировкой → `replayed`), `openHrFile` (право на сотрудника + журнал просмотров), `applyMvdMark`, `parseMvdDateInput`, `runHrDocumentsCheck`.
- `POST /api/hr/documents?employeeId=…` — multipart `idempotencyKey`, `kind`, `consent`, `file`; 401 / 403 до чтения тела / 422 `files.tooLarge` (~10 МБ − 64 КиБ); тело — `Result`. Новый стабильный HTTP-маршрут — в список route handlers CLAUDE.md при доводке памяти.
- `files`: назначение `hr_document`; `storePhoto` с ним — FORBIDDEN (кладёт только payroll/hr); `sniffPdf` — PDF только для кадровых; `readPhoto` отдаёт `isSensitive`; `/api/files/:id` — кадровый PDF `attachment`, `private, no-store`; сирот кадровых файлов `deleteOrphanPhotos` не трогает.
- Тревоги `hr_document_due` (done), `mvd_notice_overdue` (mark_sent, needsComment: дата в комментарии; employeeId читается из строки тревоги — у ролей без денег `alert.data` урезан). Задача `payroll.hrDocumentsCheck` (час).
- Экран: блок `HrSection` в `/employee/[id]`.

### Таск 20 закоммичен (58d612d) — заявки на оплату (форма M-49 доделывается отдельным коммитом)

- Таблица `payment_requests` (0034). Статусы: `submitted` → (`checked`, выше `thresholds.paymentRequestFounderMin`) → `approved` | `rejected` | `returned` → `sent` → `paid`; `cancelled` из любого до `paid`, оплаченную отменяет только `debts.pay`.
- `@/domain/payables`: `createPaymentRequest(ctx,{idempotencyKey,supplierId?,payeeName?,amount,legalEntityId,locationId?,articleId?,purpose,dueDate,invoiceFileId?,allocations?})`, `decidePaymentRequest`, `markRequestSent` (только `approved`, бух. по ИП своего ИП), `cancelPaymentRequest` (оплаченная → `reversePaymentBySource`), `settleRequestByBankLine` (без сверки суммы/получателя/ИНН — её делает разнос таска 23), `listPaymentRequests`, `getPaymentCalendar` (14 дней, просроченные сверху), `listRequestEntities` (id и name ИП для формы), `canSeeRequestFile` (фото счёта видит всякий, кто видит заявку; ветка в `files/photos.ts` mayRead), `reversePaymentBySource`.
- Книга долгов: `reconcileAllocations` — устаревший план между шагами урезается до остатка, добирается старыми накладными того же ИП, остаток — в предоплату; решение утверждения не откатывается.
- Тревоги: флаг `onlyResponsible` в `ALERT_POLICY` / `registerAlertType` — роль из audience видит тревогу только как ответственная (`canSeeAlert`, `visibleAlertsCondition`, рассылка в `raise`); `supplier_debt_overdue` — закупщик только свою.
- Источник «Задач» `payables.pay` (decide). Экраны: `/a/money/requests`, `/ip/requests`, `/p/requests`, `/l/debts?tab=requests`, `/a/money/flow?tab=calendar`, карточка «К оплате» на `/ip` (`RoleHome` принимает `card`). `EntityForm` — вид поля `date`.
- Для таска 23: связь строки выписки с заявкой — через `settleRequestByBankLine` после своей сверки; отмена оплаченной заявки откатывает долг, но не банк — связь строки снимает 23.

### Таск 31 закоммичен (d7fba42) — смена без сети

- `POST /api/shifts` — multipart `payload` (ShiftOfflineInput), `photo_<n>`, `photo_<n>_meta`; сессия, `X-Outbox-Owner` = сессия (иначе 401), предел тела до чтения (422 `files.tooLarge`), тело — `Result`. Новый стабильный HTTP-маршрут — в список route handlers CLAUDE.md при доводке памяти; там же `src/app/api/read-body.ts` (`readBodyUpTo`, общий с `/api/hr/documents`).
- Домен `@/domain/cash`: `submitShiftWithPhotos(ctx,{payload,photos})` — `checkShiftAccepts` до записи фото, затем фото (ключ `<submitKey>:<n>`), пересчёт закрытия, `submitShift`; три идемпотентных шага, повтор того же ключа отдаёт прежний итог.
- Офлайн: `outbox.enqueueShift`, `listShifts(userId)`, `sentShifts()`; записи `type: 'shift'`, `outbox.list/get` — только закупки; `localPhotos` (`shift-photo:local:<uuid>` в `drafts`); `forgetShiftSecrets()` из `forgetOfflineUser()` — стирает PIN подписанта у всех смен и снимки без записи; PIN стирается и при `failed`.
- Service worker: `/l/report` в `SHELL_PAGES`/`MARKER_PAGES`. `GET /offline/whoami` отвечает любому вошедшему (`{ userId }`, no-store).
- Экран `/l/report`: `useShiftQueue`, `<QueuedShift>` — «ждёт отправки» вместо формы, пока смена в очереди.

### Таск 20 — форма заявки доделана (f6155c4)

- Форма M-49: накладные поставщика и ИП флажками (источник — `getSupplierDebts(ctx)`, область по роли), сумма подставляется в `<MoneyInput>`, `allocateAmount` (src/ui/payRequests/allocate.ts) — не больше остатка накладной; статья — `listRequestArticles(ctx)` (id, name; роли, создающие заявки); снимок счёта — PhotoCapture → `/api/photos` (invoice) → `invoiceFileId`. `PaymentRequestRow.allocations` несёт `invoiceNumber`, `businessDate`.

### Таск 23 закоммичен (e61b66c) — банк: выписки и разнос

- Таблицы `bank_statements`, `bank_lines`, `bank_line_decisions` (только вставка, 0036), `bank_rules`; `income_article_id` у решений и правил (0037). Статус строки = последнее решение.
- `@/domain/bank`: `uploadStatement(ctx,{bytes,format:'1c'|'xlsx',fileName?,accountId?})` (ИП и счёт по номеру; повтор файла — `replayed`; хеш строки `lineHashOf(account,line,ordinal)` — пересечения не задваивают, одинаковые в файле различает порядковый номер), `decideBankLine(ctx,{lineId,decision:'post'|'confirm'|'exclude'|'same'|'different',flow?,articleId?,incomeArticleId?,locationId?,links?,saveRule?})`, `applyRules`, `upsertBankRule`, `listBankRules`, `listBankLines`, `countBankLines`, `listStatements`, `listStatementGaps`, `canWorkBank`, `MAX_XLSX_ROWS`; чистые `parse1CStatement(s)`, `parseStatementXlsx`, `matchRule`; внутренняя `releaseBankLine` (зовётся из `cancelPaymentRequest`).
- Виды строк: `OUT_FLOWS` / `IN_FLOWS` / `RULE_FLOWS` (выплата учредителю, комиссия, налог с ФОТ / прочий, снятие → transfer в главную кассу, зарплата по ведомости, аванс с карты `salary_advance` — только официальному своего ИП, взнос учредителя, оплата от САЛОМа, расход, прочий доход); `NO_REQUEST_FLOWS` — без тревоги «без заявки». Банк проводит с `allowOverdraft`.
- Классификация: пара своих ИП / свой ИНН → «Исключено»; живая заявка раньше правила (`candidateRequestIds`, сверка `verifyRequestForLine` → `settleRequestByBankLine`); поставщик → «Предложено»; дубль → «Тот же / Разные».
- Тревоги: `payment_without_request`, `account_balance_mismatch` (шапка и остаток ERP: `erpBalance`, `erpDiff`), `statement_missing` (`statement_missing:<accountId>:<weekStart>`, задача `bank.statementMissingCheck` час). Источник «Задач» `bank.statement_due` (ip_bank, do).
- `POST /api/bank/statements` (multipart; право до чтения тела) — в список route handlers CLAUDE.md при доводке памяти. Экраны `/ip/accounts` и `/a/money/accounts?tab=statements|lines|rules&status=…`.
- Книга долгов (`payables/debts/pay.ts`): повтор источника после обращённого платежа пишет новую ревизию (иначе после отмены оплаченной заявки и повторного разноса долг не закрывался); обычный повтор — прежний платёж.

### Таск 27 закоммичен (089408c) — учредители: выплаты и плановые платежи

- Таблица `planned_payments` (0038, схема `src/db/schema/founders.ts`). Выплата учредителю — денежный документ с утверждением `founder_payout`.
- `@/domain/money/founders`: `createFounderPayout` (отказ до создания документа: `founders.err.soleFounder`, `founders.err.noSigners`), `decideFounderPayout` / `decideFounderPayoutInternal`, `founderAlertKey`; `createPlannedPayment`, `cancelPlannedPayment`, `listPlannedPayments`, `listSettleCandidates`, `settlePlannedPayment(ctx,{id,bankLineId,confirmDifference?})` (расхождение суммы — VALIDATION `founders.err.amountDiffers`, `meta {planned,line}`); `getFounderOverview`; чистые `splitOf`, `takeableOf`.
- Утверждения (`money/approvals.ts`): для `founder_payout` не действуют `chiefVacant` и `soleFounder`; получатель не открывает свою выплату (`approve`), но выше порога ставит вторую подпись (`second_approve`). Окно календаря — `CALENDAR_DAYS` из `@/domain/payables`, своей константы нет.
- Тревога `closed_period_edit` (M-65) — `founders/closedEditAlert.ts` (`raiseClosedPeriodEdit`, `closeClosedPeriodEditAlert`); точка подключения одна — `requestClosedEdit`; решение кнопкой — `decideClosedEditInternal` (экспорт `@/domain/money`).
- Отчёт `founder_payouts` (снят с заготовок). Экраны: `/a/money/flow?tab=founders|planned`, блок плановых платежей в календаре.

### Таски 26 и 28 закоммичены (10edfe9) — сверки эквайринга, неделя банка, официальная зарплата

- Миграция 0039 общая: `card_reconciliations`, `bank_week_closures` (26) и `official_pay_files`, `official_pay_rows` (28); 0040 — только вставка у `card_reconciliations` и `bank_week_closures` (`erp_append_only`).
- `@/domain/bank` (recon): `reconcileWeek`, `listReconCandidates`, `closeBankWeek` (по своим ИП, затем финальное; повтор финального — `final: true, replayed`), `getWeekStatus` / `readWeekStatus`, `listReconRows`, `expectedFor`, `isWithinTolerance`, чистые `weekStartOf`, `weekEndOf`, `isWeekStart`; источник «Задач» `bank.week_close` (ip_bank, accounting; do); тревога `card_recon_mismatch` (гл. бухгалтер и учредитель; бух. по ИП не видит). Строки сверки закрываются решениями `cardRecon:*` («Исключено» ревизии 0 + перенос «в пути → счёт» ревизией 1) — повторно не разносятся.
- **Закрытая неделя банка** — период `bank_week` (`assertPeriodOpen(tx,'bank_week','all',weekStart)`): проверяется в `checkPeriods` общего пути `postMoneyMovements` / `reverseMoneyMovements` для каждой строки с `businessDate` (касса, отчёт дня, смены, точки без ИП) и в `writeDecision` банка по дате строки; отказ CONFLICT `money.err.periodClosed`. Разрешение учредителя (`closedEditId`) неделю не проверяет. `@/domain/cash`: `closeDailyReports` (закрытие отчётов дня недели при финальном закрытии).
- `@/domain/payroll` (official): `importOfficialPay(ctx,{legalEntityId,month,bytes,fileName?,confirmReplace?})` (месяц с активной выплатой или утверждённой ведомостью — бух. по ИП CONFLICT `payroll.official.err.locked`, гл. бухгалтер/админ — `confirmRequired` + `diff`, затем `confirmReplace`; старый файл повторно — `olderFile`; ручные сопоставления переносятся), `resolveOfficialRow` (только строки действующего файла, иначе `rowStale`), `getOfficialMonth`, `reclassifyAsCardAdvance`, внутренняя `cardPlannedByEmployee(tx,month,ids)` — «на карту» в ведомости (`sheet/load.ts`); чистые `matchOfficialLine`, парсер файла 1С.
- Отчёты `card_reconciliation`, `official_pay_register` (сняты с заготовок, в BUILT). Экраны: `/a/money/acquiring` и `/ip/acquiring` (вкладки «Сверки», «Неделя банка», `CloseWeekButton` → ConfirmSheet), `/ip/payroll` (загрузка, сопоставление, реестр; шаблон — `GET /ip/payroll/template`, route handler — в список CLAUDE.md при доводке памяти). Пункт меню `ip_payroll` — ready.

### Таски 29 и 30 закоммичены (ba60cef) — экран учредителей и денежные отчёты

- `@/domain/reports`: `getFoundersDashboard(ctx,{date?,locationId?,legalEntityId?})` (выручка вчера к плану и прошлой неделе, плитки `fot|cash|accounts|debts`, точки за вчера, 30 дней с планом, план-факт) и `getPendingDecisions(ctx)` (источники группы decide); доступ — `can(actor,'founder.payout.create')`. Общее правило плана и ФОТ — src/domain/reports/revenuePlan.ts (`monthPlans`, `dayPlan`, `periodPlan`, `monthsOfPeriod`, `percentOfPlan`, `fotPercent`, `fotAccrued`): план месяца из `revenue_plans` поровну на дни; нет плана — null. `@/domain/payroll` экспортирует `visibleRows` (чтение ведомости без view_log).
- Экраны: `/a` — чёрная «Выручка» (`home-card` → `/a/money/daily`), «Ждут решения» (`pending-decisions`), плитки `tile-fot|cash|accounts|debts` (`FOUNDERS_TILE_LINKS`), «Зарплатный проект»; `/a/indicators?legal=` — блоки учредителя (`RevenueChart` — SVG с aria и скрытой таблицей) над товарной панелью первого круга (`Tiles`, `DailyChart` переехали сюда). `src/ui/dashboard/overview.ts` удалён. Словарь `foundersBoard`.
- Денежные отчёты построены, заготовок `MONEY_PENDING_REPORTS` не осталось: `money_flow` (ДДС; сходится с «Где деньги»), `pnl` (ОПиУ: продукты — `valuationPriceSql`, общие расходы — `allocateByRevenue`; экспорт `pnlBase`, `sharedShares`), `supplier_debts` (поверх `getSupplierDebts`, видимость — его `visibleTo`), `bank_lines`, `payment_requests`, `inter_entity_debts`, `employee_debts`, `payroll_fot`, `cash_transfers`, `cash_discrepancies`, `cash_book`; помощники `moneyQuery`, `entityAuthorConditions` (defs/moneySimple.ts). Все денежные колонки — `moneyKind: 'finance'` (режут access и область, M.3.8). `daily_reports` получил `revenue` (управляющий видит свою точку).
- `locations_compare` — колонки M-92 (`revenue`, `expenses`, `planPct`, `checksCount`, `averageCheck`, `cashShare`, `fotPct`, `goodsPct`, `profit`, `cashDiff`; нет данных — пусто). `getProjectsMap`: `money` у плиток (выручка вчера, статус отчёта дня, `planPct` по плану дня) и `mainCash`; плитка «Главная касса» на `/a/map`. Журнал `/a/journal`: фильтр `source=documents|money` (`money_doc_events`, свой курсор (время, id), колонка `amount`).

### Таск 32 закоммичен (3bc5856) — экскурсии разделов и «?»

- Объяснения: `help.<id>.what` / `hint` у всех пунктов реестра и экранов операций (`OPERATION_HELP` в src/ui/nav/navFor.ts: op_receive, op_ship, op_issue, op_output, op_write_off, op_supplier_return, op_inventory, op_request; `Screen` берёт id справки из `nav.helpFor`). Кнопки: `help.common.label.<цель>` / `help.<раздел>.label.<цель>` — подписи кнопки на языке (варианты через «|», `*` вместо числа или названия), текст — `help.common.btn.<цель>` / `help.<раздел>.btn.<цель>`; раздел перекрывает общее.
- **Правило для новых кнопок:** `TourLayer` ставит `data-tour` по точной подписи (src/ui/tour/autoAnchors.ts: `captionIndex`, `targetByCaption`, `tagButtons`); новая кнопка или новая подпись без записи в `label` и `btn` (ru и uz) валит статическую сверку src/ui/tour/buttonsExplained.test.ts (сканер `collectButtonCaptions` в buttonCaptions.ts: `t('ключ')`, `labelKey`, `submitLabelKey`, `confirmLabel`, `cancelLabel`) и обход e2e/tour-coverage.spec.ts (9 ролей × ru/uz × phone/desktop, засеянный мир).
- Лист «?» (`HelpSheet` с `buttons`, `buttonHelpFor` / `buttonHelpOnScreen` в sectionHelp.ts) — те же тексты, что экскурсия, и «Пройти экскурсию раздела» (`requestSectionTour()` / `RESTART_SECTION_TOUR_EVENT`, src/ui/tour/restart.ts). Опрос старта — `pollForTour` (poll.ts): не стартует при диалоге или `[role=alert]`, постоянный alert не гасит его навсегда.
- Вкладка «Заявки на оплату» в net_purchasing — id `payment_requests` (id вкладок раздела уникальны — тест).
