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
  `pgrep -f "next build|next start|playwright test" > /dev/null && echo busy` (**не** `pgrep -fl` — он
  печатает чужие ключи). Занято — подождать и проверить снова, не запускать параллельно. Не пересобирать
  под работающим `next start`.
- **Пакеты:** ставит только таск 01, одной командой в самом начале волны 1: `lucide-react`, `qrcode`,
  `@types/qrcode`. Больше пакетов в этом круге не ставит никто. Не хватает зависимости — вернуть
  `BLOCKED` с названием пакета, а не ставить. Если в первые минуты волны 1 тест упал на модулях —
  это установка у соседа: подождать минуту и повторить.
- **Миграции — жетон.** Новая миграция — только `npm run db:generate`; триггеры журнала —
  `npm run db:generate -- --custom --name <имя>`. Миграцию писать **последним шагом**, на свежем
  состоянии ветки. Если за время работы чужая миграция уже легла в `drizzle/meta/_journal.json` —
  удалить свою и сгенерировать заново. Руками `_journal.json` не править.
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

*(пусто — заполняется по мере слияния тасков: экспорт, где лежит, чем пользоваться)*
