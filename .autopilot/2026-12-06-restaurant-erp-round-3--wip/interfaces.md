# Интерфейсы — третий круг

Файл читает каждый исполнитель **до того, как напишет строку**. Первая часть — правила проекта,
которые нельзя вывести из кода. Вторая — границы, решённые в спецификации (копия, не пересказ).
Третья растёт по ходу: что построили готовые таски и чем пользоваться остальным.

Пути к файлам прогона — относительно `.autopilot/2026-12-06-restaurant-erp-round-3--wip/`.

## Правила проекта

- **Стек и законы:** Next.js 16 (App Router) · React 19 · TypeScript strict · PostgreSQL 17 (Homebrew, :5432) · Drizzle ·
  next-intl (ru/uz) · Tailwind 4 · Vitest · Playwright. Node ≥ 22, npm. Законы архитектуры — `CLAUDE.md`
  (домен ↔ веб, `Result`, `withTx`, журнал только на вставку, деньги в копейках, `can()`, `ctx.now`,
  ключ идемпотентности, реестры отчётов, тревог и задач, закрытые периоды, кит D·Nur, экскурсия). Они сильнее любого удобства.
  В Next 16 есть изменения против привычного — при сомнении смотри `node_modules/next/dist/docs/`.
- **Спецификация** — `spec.md`: сначала голова («Общие решения», «Решения, принятые за пользователя»), потом своя часть.
  Общие решения не перерешать. Словарь — `docs/adr/0001-glossary.md`, `0022-glossary-round-2.md`.
- **Команды:** `npm run lint` · `npm run typecheck` · `npm run build` · один файл тестов — `npx vitest run <файл>`.
  Тесты — **только на своей базе**: `createdb erp_t<NN>_test` (один раз; NN — номер таска), затем
  `DATABASE_URL_TEST=postgresql://localhost:5432/erp_t<NN>_test npm test` (весь набор ~3 мин) или
  `DATABASE_URL_TEST=… npx vitest run <файл>`. Общую `erp_test` не трогать — её сбрасывают соседи.
  Исходный набор на старте круга зелёный: 138 файлов, 1774 теста.
- **Машина:** в полёте до трёх исполнителей. Сборка и e2e — по одному на машину: перед ними
  `pgrep -f "[n]ext build|[n]ext start|[p]laywright test" > /dev/null && echo busy` (**не** `pgrep -fl` — печатает чужие ключи;
  скобки обязательны). Занято — подождать и проверить снова, не запускать параллельно. Не пересобирать под работающим `next start`.
  `next dev` на :3000 — сервер пользователя на `erp_dev`: не трогать, не останавливать.
- **e2e:** свой новый спек — `npx playwright test e2e/<файл>.spec.ts` (сборка идёт сама). Таск с новыми кнопками гоняет ещё
  `e2e/tour-coverage.spec.ts` и `e2e/narrow-walk.spec.ts`. Полный `npm run test:e2e` — только где это сказано в таске
  (общие меню, главные, `/setup`, конфиг) и один раз в Приёмке.
- **Пакеты в этом круге не ставим.** Не хватает зависимости — вернуть `BLOCKED` с названием пакета, а не ставить.
- **Миграции — жетон.** Новая миграция — только `npm run db:generate`; триггеры журнала — `npm run db:generate -- --custom --name <имя>`.
  Миграцию писать **последним шагом**, на свежем состоянии дерева. Порядок при соседях со схемой:
  1. Экспорт своего файла схемы в `src/db/schema/index.ts` добавляй в том же шаге, что и первую генерацию. Поменял схему — сразу генерируй:
     схема без миграции не должна лежать дольше минуты (иначе она попадёт в чужую миграцию).
  2. После генерации прочти SQL: там только твои таблицы, колонки и триггеры. Есть чужие — удали свою миграцию, подожди пару минут,
     сгенерируй снова. Повторилось — назови в `CONCERNS`, не правь чужое.
  3. Пересоздавать миграцию можно, только если она **последняя** в журнале: удаляются `.sql`, `meta/NNNN_snapshot.json` и её запись в конце
     `_journal.json` (единственная разрешённая правка журнала руками). Если после твоей легла чужая — правка схемы идёт новой миграцией поверх.
  4. `when` в журнале идут по возрастанию — иначе Drizzle молча пропустит миграцию. Последняя на старте круга — `0041`.
- **Нельзя трогать** (незакоммиченная работа пользователя и чужие файлы): `messages/ru/identity.json`, `messages/uz/identity.json`,
  `src/domain/identity/auth.test.ts`, `src/domain/identity/rules.ts`, `src/app/l/staff/new/page.tsx`, `e2e/payroll.spec.ts`;
  неотслеживаемые `AGENTS.md`, `scripts/demo/`, `image/`, `prompt_2krug.md`, `prompt_3krug.md`, `prompt_3krug/`, `*.png` в корне; `.env`;
  папку `.autopilot/`. Не откатывать, не форматировать, не включать в `FILES`. Без правки этих файлов никак — `BLOCKED` с объяснением.
  (Правка входа пользователя — логин может быть почтой — уже в дереве и в зелёном наборе; на неё можно опираться.)
- **Коммит делает оркестратор**, после ревью и зелёного прогона, по списку `FILES` из отчёта таска — поэтому `FILES` обязан быть полным
  (созданные, изменённые, удалённые, миграции и `_journal.json`, снимки `meta/`). Исполнитель сам не коммитит и не трогает
  `git add` / `git stash` / `git checkout` / `git restore` чужих файлов: в том же дереве работают соседи.
  Красный тест в чужой зоне — не твой: назови его в `CONCERNS`, не чини.
- **Общие файлы** (`messages/{ru,uz}/help.json`, `nav.json`, `common.json`, `reports.json`, `alerts.json`, `ui/nav/registry.ts`,
  `identity/permissions.ts` + `types.ts`, `alerts/types.ts`, `reports/types.ts` + `registry.ts`, `platform/types.ts`, `domain/init.ts`):
  правь точечно (Edit по уникальной строке), ключи по алфавиту, файл перечитывай прямо перед правкой — соседи пишут в тот же файл.
  Никогда не переписывай общий файл целиком.
- **Дизайн:** кит D·Nur (`src/ui/kit/`, образец вживую — `/a/kit`); сырая палитра запрещена (`forbidden-classes.test.ts`).
  Сначала телефон (Pixel 7 в e2e), потом компьютер (1366×900). Навык пользователя `balash-ui` — `.claude/skills/balash-ui/SKILL.md` при сборке экрана.
- **Справочные данные не выдумываются:** чего нет у заказчика — видимая заготовка («[демо] …»), см. «Открытые места» спецификации.
- **Отчёт таска** (последнее сообщение): `STATUS: DONE | DONE_WITH_CONCERNS | BLOCKED | NEEDS_CONTEXT`, `FILES:` (полный список),
  `TESTS:` (команда и числа), `INTERFACES:` (что построено и чем пользоваться соседям — 5–20 строк для этого файла),
  `CONCERNS:` (если есть). Формат и прочее — `prompts/executor.md` навыка.

## Общие решения спецификации (кратко — полностью в голове `spec.md`)

- Новые виды документов товара: `cutting`, `production`, `sale`; ревизия Маркета — `inventory` с `kind = 'shelf_count'`; знак строки — `document_lines.direction`.
- Вид цеха — `locations.cex_kind` (`'meat' | 'production'`, `CEX_KINDS` в `platform/types.ts`); прежние цеха — мясные.
- Цена оценки — одно правило `valuationPriceSql` / `getValuationPrice`, к нему добавлена себестоимость цеха; копий нет.
- Закрытый месяц товара — внутри `ledger` (`assertStockMonthOpen` из `reviseDocument` / `cancelDocument`), CONFLICT `ledger.err.monthClosed`, разрешение — `closedEditId` механизма закрытого дня.
- Маркет входит в `STOCK_LOCATION_TYPES`; минимальные остатки — отдельным списком.
- Итог дня Маркета — та же смена, `shifts.entry_mode = 'day_total'`, деньги теми же функциями.
- Новые модули: `production`, `sales` (оба в `initDomain()`).
- «Уже учтён в ERP» ищет любое живое движение счёта не из выписки; правило авто-разноса строку с кандидатом не проводит.
- Отчёт за период: оборот = приход + уход денег, чистый поток = приход − уход; перемещения не входят.
- Существующие кнопки и меню не теряются: плитка может стать листом, но первым пунктом — прежнее действие с прежней подписью.

## Границы, решённые в спецификации

Копия разделов «Границы и швы» и «Стыки с другими частями» всех частей `spec.md`.

### Часть A1: Цеха, производство, закрытый месяц по товару (пункты 1–4)

#### Границы и швы

| Модуль | Владеет | Выставляет (сигнатуры) | Прячет |
|---|---|---|---|
| catalog | `locations.cex_kind`, `products.cut_from_product_id`, `products.yield_pct` | `Location.cexKind`, `createLocation` / `updateLocation` / `createProduct` / `updateProduct` с новыми полями, `initCatalogTx({ locations[].cexKind })` | проверки норм |
| ledger | `document_lines.direction`, правило `'line'`, проверка закрытого месяца | `reviseDocument(tx, ctx, { …, closedEditId?, kind? })`, `cancelDocument(tx, ctx, { …, closedEditId? })`, `assertStockMonthOpen(tx, { doc, closedEditId })`, `stockMonthOf(createdAt, tz)` | сравнение движений ревизий |
| production (новый) | `recipes`, `recipe_lines`; виды `cutting`, `production`; тревога `cutting_over_waste` | `listOpenBatches`, `recordCutting`, `recordProduction`, `listRecipes`, `getRecipe`, `saveRecipe`, `setRecipeActive`, `getProductionSummary`; SQL-фрагменты `productionReportSql(f, tz)`, `cuttingReportSql(f, tz)` | FIFO-потолок, деление по весу, снимок норм |
| purchasing | правило цены оценки | `valuationPriceSql`, `getValuationPrice`, `lastPurchasePriceSql` (без изменений смысла), `receivedUnitPriceSql` (перенесён) | `productionCostLines` |
| money | `closed_periods`, `approvals` | `MONEY_PERIOD_KINDS` (+`stock_month`), `requestClosedEditInternal(tx, ctx, s)`, `checkClosedEditPermit(tx, id, expect)` (лёгкий файл) | — |
| movement | команды месяца | `listStockMonths`, `closeStockMonth`, `requestStockEdit`, `getStockEditState`; `closedEditId` во входах правок и отмен | — |
| reports | определения `production`, `cutting` | `REPORT_IDS` += 2 | — |

**Швы для тестов** — команды против `erp_test`, мир `makeWorld`. Новый `testkit/productionWorld.ts`:
- `addProductionCex(w)` — производственный цех + `cex_receiver` + ctx; добавлять его в общий мир нельзя, поплывут счётчики чужих тестов;
- `setMeatParts(w)` — части «Туши барана» с нормами.

Тесты по командам:
- **Разделка.** Движения −сырьё / +части. Цена частей по весу. Отход и отклонение в событии. Тревога выше допуска и `autoClose` при отмене. `overBatch`, `partsOverRaw`. Производственный цех — FORBIDDEN, `point_manager` — FORBIDDEN, повтор ключа — `replayed`.
- **Открытые партии.** FIFO-потолок после списания. «Без партии» при начальном остатке. При подсчёте — без чисел остатка. `unitCost` нет у `cex_receiver`.
- **Рецепты.** Учредитель — да, остальные — FORBIDDEN на `saveRecipe`. Второй действующий рецепт на товар — CONFLICT. `listRecipes` у `cex_receiver` — да, у `point_manager` — FORBIDDEN.
- **Выпуск.** Расход по факту, норма в событии, себестоимость; сырьё без цены → `null`. Мясной цех — FORBIDDEN.
- **Цена оценки.** У части туши = себестоимость. Рис — прежний (таблица в `valuation-consumers.test.ts`). `received` ресторана = принято × себестоимость.
- **Закрытый месяц** (часы — `w.setNow`):
  - закрыть прошлый — да; текущий — VALIDATION; не учредитель — FORBIDDEN;
  - `correctTransfer` / `cancelTransfer` / `correctReceipt` / `cancelRecent` / `cancelInventory` закрытого месяца — CONFLICT `ledger.err.monthClosed`;
  - `submitInvoice` с теми же количествами — проходит; правка закупки — проходит; ревизия `kind: 'acceptance'` — проходит;
  - просьба → `decideClosedEdit` → правка проходит, `closedEditId` в событии; разрешение на другой документ — CONFLICT;
  - чужая точка просит — FORBIDDEN; учредитель — разрешено сразу.
- **Отчёты.** `production` и `cutting`: числа на мире, гл. бухгалтер — да, `point_manager` — FORBIDDEN; журнал показывает строку сырья со знаком; `location_daily` сходится.
- **e2e.** `production.spec.ts` (телефон): разделка в мясном цехе, выпуск по рецепту в производственном цехе того же спека, «Отменить запись». Закрытие месяца и просьба — в спеке учредителя.

#### Стыки с другими частями

- **E (`/setup`, R55).** Поле `cexKind` в `locations[]` у `setupFirstRun` / `initCatalogTx`, значения `'meat'` («Мясной цех») и `'production'` («Производственный цех»), константа `CEX_KINDS` в `platform/types.ts`. Пояс бизнеса (R54) задаёт месяц документа.
- **A2B (Маркет, САЛОМ).**
  - Их `sale` и ревизия Маркета (`inventory`, `kind = 'shelf_count'`) сами попадают под проверку закрытого месяца в ledger.
  - Приёмка покупателем — `reviseDocument(..., { kind: 'acceptance' })`.
  - Правки и отмены принимают `closedEditId` и передают в ledger.
  - Цену (себестоимость Маркета, подсказку прайса) берут из `valuationPriceSql` / `getValuationPrice`, уже с себестоимостью цеха.
  - В `location_daily` мои виды: «+» — в «Выпущено», «−» — в «Прочее».
  - Если Маркет входит в `STOCK_LOCATION_TYPES`, на мои экраны это не влияет: разделка и выпуск — только у цеха.
  - Порядок (подтверждён A2B): их таск «отгрузка покупателю» — после моего T4, где появляются `kind` и `closedEditId` у `reviseDocument`. `movement/inventory.ts` правят их T1 (ревизия Маркета) и мой T4 (`closedEditId` в `cancelInventory`) — только последовательно.
- **D (отчёт за период, R40–R45).** Колонка «закупки» — закупки, не себестоимость цеха; пересечений нет. Если D покажет «товар» по точкам — цена та же `valuationPriceSql`.
- **C (закупки).** Партия мясного цеха берёт цену приёмки (`receivedUnitPriceSql`). Если C меняет правило «осталось купить» или накладную, на цену партии это не влияет. Перенос `receivedUnitPriceSql` в `purchasing/prices.ts` — общий файл с C: делать одним коммитом в начале.

### Часть A2+B: остаток и ревизия Маркета, итог дня Маркета, САЛОМ — внешний покупатель (пункты 5–7)

#### Границы и швы

| Модуль | Владеет | Выставляет (сигнатуры) | Прячет |
|---|---|---|---|
| `sales` (новый) | `customers`, `customer_prices`, `customer_debt_entries` | команды: `createCustomer`, `updateCustomer`, `setCustomerActive`, `listCustomers`, `setCustomerPrices`, `getCustomerPrices`, `createSale`, `acceptSale`, `correctSale`, `cancelSale`, `getSale`, `addCustomerDebtAdjustment`, `getCustomer`, `saleInvoiceXlsx`; внутренние: `applyCustomerBankPayment(tx, ctx, {lineId, customerId, amount, businessDate})`, `customerPricesAt(tx, …)`; SQL: `customerDebtsSql(f, tz)` | правило гашения «старые первыми», `lockCustomer`, `recordSaleDebt` |
| `movement` | инвентаризация (вид `shelf_count`) | `finishInventory` → `InventoryResult.soldValue`; экспорт `docLines`, `overdraftRefusal`, `afterDecrease` для `sales` | выбор вида `opening`/`shelf_count` |
| `cash` | `shifts.entry_mode` | `submitDayTotal(ctx, input)`; `entryModeOf(point)`; расширенный `reviseReport` | `effectiveShiftMode` |
| `ledger` | документ `sale` | `DocumentDraft.customerId`; `MOVEMENT_RULE.sale`; `fromLocationOf` с `sale` | — |
| `bank` | разнос `salom_payment` с покупателем | `DecisionLinks.customerId` | поиск покупателя по ИНН |
| `reports` | `market_revisions`, `customer_debts`, правки `balances`, `location_daily`, `REVISED_SQL` | определения | — |
| `catalog` | `STOCK_LOCATION_TYPES`, `MIN_STOCK_LOCATION_TYPES`, `ChangeEntry 'customer'` | константы | — |

Швы для тестов — команды против `erp_test`, мир `makeWorld`. Плюс `testkit/salesWorld.ts`: покупатель-заготовка «Покупатель 1» с ИНН и ценами на два товара; `ensureSystemArticles` — как в денежном мире.
- Маркет:
  - `startInventory` / `finishInventory` от `w.market`: первая — `opening`, вторая — `shelf_count`;
  - нет строк `discrepancies`, нет тревоги `inventory_shortage`;
  - `summarizePlusesMinuses(...).byLocation[market].minusOutOfTolerance = 0`;
  - `soldValue` у учредителя есть, у управляющего `null`;
  - `w.rest1` → `FORBIDDEN`;
  - `isBookHidden` у Маркета во время подсчёта;
  - `getBalances` Маркета: своя роль да, `rest1` нет, закупщик да.
- Отчёт `market_revisions`: выручка = сумма смен периода; управляющему отчёт закрыт `access`.
- Итог дня:
  - `submitDayTotal`: строки и `money_movements` (касса, «в пути»), `revenueSql`, повтор ключа, `rest1` → `FORBIDDEN`;
  - точка ресторана → CONFLICT `fullMode`; `openShift` на Маркете → CONFLICT;
  - нет терминала → VALIDATION; закрытый день → CONFLICT;
  - `reviseReport` у `day_total`.
- Отгрузка покупателю:
  - `createSale`: склад да, Маркет да, цех `FORBIDDEN` по типу, `rest1` `FORBIDDEN`;
  - нет цены → VALIDATION; повтор ключа;
  - `acceptSale`: непринятое вернулось (`getBalance`), запись долга и срок, чужая точка `FORBIDDEN`, больше отгруженного → VALIDATION, старая ревизия → CONFLICT;
  - `correctSale` / `cancelSale`: права и записи долга.
- Цены: учредитель да, гл. бухгалтер `FORBIDDEN`.
- Банк: `decideBankLine` с `salom_payment` + покупатель — долг уменьшен, `business_date` = дата строки; без покупателя → VALIDATION; бухгалтер чужого ИП → `FORBIDDEN` (прежнее правило).
- `customer_debts`:
  - гашение «старые первыми» и `paidOn`, аванс покупателя;
  - роли без доступа не видят;
  - пустой поиск → 0 строк.
- Источник `sales.await_acceptance`: `count` = `list` на всех ролях мира.
- Печать и xlsx: у приёмщика нет колонок цены, у учредителя есть.
- e2e (`phone`): ревизия Маркета; итог дня; отгрузка → приёмка → строка в «Нам должны» → разнос выписки гасит долг. `narrow-walk` и `tour-coverage` подхватят новые разделы сами.

#### Стыки с другими частями

- **A1, закрытый месяц (согласовано с автором A1, часть A1 2.8, 3.1, 6.2, 6.6).**
  - Проверка живёт внутри `ledger`: `reviseDocument` и `cancelDocument` зовут `assertStockMonthOpen` (`ledger/stockMonth.ts`). Срабатывает на отмену документа с движениями и на ревизию, меняющую движения. Месяц — месяц `documents.created_at` в поясе бизнеса. Закрыт → CONFLICT `ledger.err.monthClosed`. Свою проверку `sales` и `movement` не пишут.
  - `createSale` — новый документ текущего месяца, проверки нет.
  - `acceptSale` — `reviseDocument(…, { kind: 'acceptance' })`: новое событие, проверку не зовёт.
  - `correctSale`, `cancelSale` принимают `closedEditId: uuid.nullish()` и передают в ledger; оно ложится в `data` событий `revised` / `cancelled`. Просьба — `movement.requestStockEdit`, состояние для карточки — `getStockEditState`.
  - Ревизия Маркета: `finishInventory` проходит без проверки (движений до завершения нет); `cancelInventory` готовой ревизии закрытого месяца требует `closedEditId` (поле добавляет A1).
  - Тесты A2B: правка и отмена `sale` закрытого месяца без разрешения — CONFLICT, с разрешением — проходит; приёмка отгрузки закрытого месяца — проходит.
- **A1, цена оценки.** `valuationPriceSql` / `getValuationPrice` у A1 берут ещё себестоимость цеха (строки `direction = 1` разделки и выпуска); для товаров, которые цех не выпускал, цена прежняя. Стоимость ревизии Маркета и «Подставить закупочные» берут её сами, своей копии нет. `receivedUnitPriceSql` (переезжает в `purchasing/prices.ts`) A2B не использует.
- **A1, общие списки и файлы.** `DOC_TYPES`, `MOVEMENT_RULE`, `FROM_IS_LOCATION`, корзины `location_daily`, `common.docType`, `POINT_OPERATIONS` / `homeLayout` (виды цеха). В `location_daily` корзины не пересекаются: `sale` — «Отгружено», у A1 `cutting` / `production` «+» — «Выпущено», «−» — «Прочее». Правки одних файлов — порядок задаёт план.
- **D, отчёт за период.**
  - Выручка Маркета приходит через `revenueSql` — итог дня входит сам.
  - Критерий «неполный отчёт» у D не должен метить смены `day_total` за отсутствие Z, фото, пересчётов и подписи.
  - Поступления `salom_payment` входят в «приход денег» по ДДС (`receipts_other`).
  - Долг покупателя в отчёт D не входит.
- **D, банк** (CSV/TSV, «Уже учтён»). Те же файлы `bank/upload.ts`, `decide.ts`, `lines.ts` — задачи не параллелить.
- **E, `/setup`.** «Маркет» заводится типом `market` без ККТ (флаг по умолчанию `false`) → режим `day_total`. «Основной склад» — тип `warehouse`.
- **Глоссарий (ADR круга 3, у оркестратора).**
  - «Точка с остатком — склад, цех и Маркет».
  - «Ревизия Маркета — инвентаризация Маркета; разница — продано и потеряно».
  - «Итог дня — отчёт дня Маркета двумя суммами».
  - «Покупатель», «Отгрузка покупателю», «Нам должны».

### Часть C: Закупки и подотчёт (пункты 8–13)

#### Границы и швы

| Модуль | Владеет | Выставляет (сигнатуры) | Прячет |
|---|---|---|---|
| purchasing | `purchase_tasks.assigned_to/short_qty/waived_qty`, `delivery_delays` | `assignTask`, `assignRequestTasks`, `listTasksForAssign`, `closeTaskRemainder`, `reportDeliveryDelay`; внутренняя `syncReceiptShortfall(tx, ctx, {incomingDocumentId, receivedByProduct})`; чистая `taskLeftQty`; SQL `purchaserTaskSql(userIdExpr, alias)`, `promisedDateSql(docIdExpr)`; `PriceRef.lastSupplierName` | порядок раскладки недостачи, события `receipt_shortfall` |
| movement | `requests.needed_by`, тревога `request_overdue`, задача `requestOverdueCheck` | `createRequest({…, neededBy})`, `RequestView.neededBy`, `requestStatuses` (`doneQty` от принятого) | выбор заявок проверкой |
| receiving | причины (`reason_set`), ключ `not_received` | `setDiscrepancyReasons`, `DISCREPANCY_REASONS`, внутренняя `closeNotReceived(tx, ctx, docId, reasonKey)`; `reconcile` зовёт `syncReceiptShortfall` | формат ключа (`notReceivedKey`) |
| payables | `advance_links`, поправка срока (`sourceKind 'due_date'`) | `setInvoiceDueDate`; `advanceTotalsSql`, `advanceTotalsOf`, `purchasePaymentSql`, `purchasePaymentOf`; `getMyAdvance.returnTo` | правило выбора выдачи |
| reports | — | `purchases` (+search, `total/paid/remaining`, `promised`, флаги, `advance`), `my_purchases` (+search, `advance`), `advances` (по связям, колонка `purchases`), `discrepancies` (+`reasons`), `requests` (+`neededBy`); `FilterDef.hidden`; значок через `purchaserTaskSql` | — |
| веб | — | `/a/purchasing/tasks`; доска `/p/tasks`; `/p/purchase` + `paste.ts`; блоки «Сроки» и «Оплата» в `/doc/[id]`; `/p/advance`; `RequestForm` | — |

**Швы для тестов** (Vitest против `erp_test`, мир `makeWorld`, `moneyWorld` — для подотчёта):
- Назначение:
  - `assignTask`: учредитель — да, `purchaser` / `chief` — FORBIDDEN; ошибка `notPurchaser`; переназначение сбрасывает `taken_by`;
  - `takeTask` чужой назначенной → `assignedToOther`;
  - `list`/`count` трёх источников для всех ролей мира с назначенными задачами (`count` = длина `list`); `/api/badges` совпадает.
- Недостача — через публичный `confirmReceipt`:
  - 100 / 60 / 58 → `leftQty` 42, задача снова открыта;
  - пересчёт вернул 60 → задача снова `done`;
  - заказ поставщику — через шаг накладной;
  - `recountPending` → ничего не записано.
- `closeTaskRemainder`:
  - своя — да; назначенная другому — CONFLICT;
  - `nothingBought`;
  - заявка → `closed`, `doneQty`.
- `setDiscrepancyReasons`:
  - сотрудник точки приёмки — да, чужая точка — FORBIDDEN;
  - строка под маской — VALIDATION; закрытое расхождение — CONFLICT;
  - причины переживают пересчёт.
- Заявка с `neededBy`:
  - `createRequest` с прошедшей датой → VALIDATION;
  - `request_overdue` срабатывает на тестовых данных (`clock.set` + вызов задачи), закрывается сама после завершения;
  - другой закупщик тревогу не видит (`onlyResponsible`).
- `reportDeliveryDelay`:
  - автор — да, другой закупщик — FORBIDDEN;
  - повтор ключа;
  - открытая `not_received` закрыта; после новой даты задача поднимает новую.
- Подотчёт:
  - связь офлайн-закупки по `clientCreatedAt`; оплата поставщику; возврат со счёта уходит на `bank_account`;
  - `advanceTotalsOf`;
  - SQL заполнения задним числом на подготовленном мире совпадает с прежним окном.
- Журнал:
  - `purchases`: поиск по накладной, товару и номеру; `total/paid/remaining`; `needsReconcile`; закупщику отчёт недоступен;
  - фильтр `advance` в `my_purchases` у чужого закупщика даёт ноль строк.
- `setInvoiceDueDate`:
  - `chief` — да, `purchaser` / `point_manager` — FORBIDDEN;
  - повтор ключа; исправление закупки сохраняет срок.
- `priceRefs.lastSupplierName`.
- `paste.ts` (чистые тесты): заголовок, запятая, неразрывный пробел, цена из суммы, целое для «шт», предел строк, статусы сопоставления.
- e2e:
  - доска с назначением (`phone`);
  - назначение учредителем;
  - вставка (`desktop`);
  - перенос срока (`phone`).
  - `tour-coverage` и `narrow-walk` подхватят новые кнопки сами.

#### Стыки с другими частями

- **A (товар, Маркет, цеха).**
  - Часть A может править `receiving/reconcile.ts` и `confirm.ts`: например, приёмку закупок в Маркет или новые виды входящих. Вызов `syncReceiptShortfall` ставится последним шагом `reconcile` и смотрит только на входящие-закупки. Новые виды документов A его не задевают.
  - Если A вводит закрытый месяц товара, перенос срока и причины расхождения товарных движений не пишут и под него не попадают.
- **B (САЛОМ).**
  - Если B добавляет источники в книгу долгов (`SUPPLIER_DEBT_SOURCES`), это тот же список, куда C кладёт `due_date`: правки соединяются, а не перезаписываются.
  - `purchasePaymentSql` касается только счетов с `document_id` закупки.
- **D (деньги и отчёты).**
  - Возврат подотчёта на счёт ИП потом придёт строкой выписки. Чтобы её не провели второй раз, нужна метка «Уже учтён в ERP» (R47): похожим должен считаться и подтверждённый возврат подотчёта (`money_docs` типа `advance_return` с `toPlace = bank_account`).
  - Колонку «закупки» в отчёте за период (R41) D может считать через `purchasePaymentSql` или через суммы `purchases`. C отдаёт фрагмент и не проектирует отчёт D.
- **Общие файлы** (правки вливать, а не перезаписывать): `alerts/types.ts` (`ALERT_TYPES`, `ALERT_ACTIONS`, `ALERT_POLICY`), `identity/permissions.ts` + `identity/types.ts`, `ui/nav/registry.ts`, `messages/*/help.json`, `nav.json`, `reports.json`, `alerts.json`, `src/db/schema/index.ts`, `drizzle/meta/_journal.json`, `reports/types.ts` (`FilterDef.hidden`).

### Часть D+E: деньги и отчёты, платформа (пункты 14–21)

#### Границы и швы

| Модуль | Владеет | Выставляет (сигнатуры) | Прячет |
|---|---|---|---|
| `reports` | `period_summary`, `payroll_taxes`, распределение прибыли (чтение) | `REPORTS.period_summary`, `REPORTS.payroll_taxes`; `getProfitDistribution(ctx, { month }): Result<ProfitDistribution>`; `pnlTotal(ctx, period): Promise<Money>`; `purchaseSumSql(alias?)`; `ReportDefinition.periodPresets` | SQL отчётов, расчёт дней «нет отчёта» |
| `platform` | день и неделя бизнеса, конфиг | `previousWeek(today)`, `previousMonth(today)`; `DEFAULT_TIMEZONE`; `config.hrFilesKey` | dev-ключ |
| `money` | вид движения, плановые, прогноз, доли, месяц выплаты | `externalFlowSql(flowExpr)`; `createPlannedPayment(ctx, {…, locationId?})`; `listPlannedPayments(ctx, { locationId? })`; `getPointForecast(ctx, { locationId, days })`; `setFounderShares(ctx, …)`; `founderSharesFor(tx, month)` (внутр.); `splitProfit(profit, shares)` (чистая); `createFounderPayout(ctx, {…, profitMonth})` | правило «деньги точки», выбор установки долей |
| `bank` | разбор таблиц, сопоставление, «уже учтён» | `parseStatementTable`, `decodeTable`, `detectDelimiter`, `suggestMapping` (чистые, браузер); `uploadStatement(ctx, {…, format: 'table', mapping})`; `listTableMappings(ctx)`; `decideBankLine(ctx, { decision: 'recorded' \| 'reopen', movementId? })`; `BankLineView.recorded / recordedAs` | `findRecordedCandidates`, порядок `classifyLine` |
| `files` | байты на диске, шифр | `storePhotoInTx(tx, ctx, input, { allowPdf? })`; `storePhoto` (PDF для `z_report`, `receipt`); `readPhoto` (расшифровка); `PDF_PHOTO_PURPOSES` | `encryptFile` / `decryptFile`, раскладка файла |
| `payroll` | начисленные налоги из 1С | `officialTaxAccruedSql(): SQL` | выбор действующего файла |
| `cash` | карточка отчёта дня | `getDailyReport` → `fileKinds` | — |
| `identity` | первый запуск | `NETWORK_SETUP_LOCATIONS`; `setupFirstRun` (вид цеха в строке) | — |

**Швы для тестов** (команды и чистые функции против `erp_test`, `makeWorld` и `moneyWorld`):

- **`period_summary`, `query.page` и `totals`.** Смена `rest1` с выручкой и расходом; передача в главную кассу не меняет приход и уход. Взнос учредителя без точки — в строке «Без точки». Закупка на склад — в колонке склада. Один `submitted`, один `draft`, дни без отчёта → 1 / 1 / N. Итог = сумма строк. `getReportMeta` для `ipacc`, `rest1`, `cashman` → FORBIDDEN, для `chief` → ok.
- **Чистые `previousWeek` и `previousMonth`.** Понедельник, воскресенье, январь, февраль високосного 2028. `externalFlowSql` — строка в таблице-тесте `MONEY_FLOW_RULE`.
- **`bank/table.ts`.** UTF-8 с BOM и cp1251, разделители `;` `,` таб, кавычки с `;` внутри, шапка перед заголовком, `split` и `signed`, пропуск итогов, `badRow` с номером. `uploadStatement` `table`: строки записаны, повтор → `replayed`, `table_meta` сохранён, `listTableMappings` отдаёт его. Счёт чужого ИП у `ipacc2` → отказ.
- **«Уже учтён».** Денежный документ со счёта + строка выписки → `suggested` с кандидатом, хотя правило подошло бы. `recorded` → `excluded`, движений с источником строки нет. Вторая строка не забирает то же движение (`bank.err.recordedGone`). `reopen` → `to_sort`. Закрытая неделя банка → `money.err.periodClosed`. `ipacc2` по строке ИП-1 → FORBIDDEN.
- **PDF.** `storePhoto` `z_report` и `receipt` с PDF → ok; `storePhotoInTx` без `allowPdf` → `files.badType`. `submitShiftWithPhotos` с PDF Z → Z записан, `readPhoto` → `application/pdf`. e2e (`phone`): PDF Z на `/l/report` онлайн и без сети.
- **Плановые и прогноз.** Создать с точкой; список с точкой — два блока; чужая или неактивная точка → VALIDATION; `rest1` → FORBIDDEN. Прогноз: касса 10 000 и платёж 15 000 на третий день → нехватка на этот день и 5 000. Счёт ИП одной точки входит, общего ИП — нет. Просроченный платёж — сегодня. `days` не из списка → VALIDATION.
- **Прибыль.** `setFounderShares`: сумма ≠ 100 и не все учредители → VALIDATION; `chief` → FORBIDDEN; повтор ключа. `getProfitDistribution`: `profit` = `pnl.totals` месяца; 60/40; выплата с другим месяцем не считается; доли с более позднего месяца не меняют прошлый; без долей — поровну. `splitProfit` — остаток копеек.
- **`payroll_taxes`.** Файл ноября плюс разнесённая в декабре строка `tax_payroll` → две строки и нарастающий остаток. Несопоставленные строки файла входят. `ipacc2` не видит ИП-1; пустая область → 0 строк.
- **Шифрование.** Сырые байты на диске ≠ входу и не `%PDF`; `readPhoto` отдаёт исходные байты и верный `size`. Чужой ключ → NOT_FOUND и лог. Старая строка `encrypted = false` читается. Некадровые файлы не шифруются. `loadConfig({ NODE_ENV: 'production', … })` без ключа и с ключом не 32 байта → `ConfigError(['HR_FILES_KEY'])`. Скрипт на временной базе: строка стала `encrypted`, файл открывается.
- **`/setup`.** `setupFirstRun` с `NETWORK_SETUP_LOCATIONS` → 9 точек без временного названия, два цеха с видами. `getSettings()` без строки → `Europe/Moscow`. e2e первого запуска — проверить поле пояса.

#### Стыки с другими частями

- **A1 (вид цеха).** `/setup` заводит «Мясной цех» и «Производственный цех» с видами: имя поля и значения даёт A1, у меня — заготовка `cexKind`. Нужны A1: поле в `createLocation` / `initCatalogTx` и умолчание для цеха без вида. Отчёт за период ничего не знает о виде: цеха — разные строки, потому что разные точки (R03 выполняется сам).
- **A2 (итог дня Маркета).** Отчёт за период увидит итог без своего кода, если A2 пишет его в ту же смену, строки `shift_lines` `revenue_cash` / `revenue_card` и ставит статус отчёта дня через `refreshReportStatus`. Тогда выручку берёт `cash.revenueSql`, «сдано / неполные» — `daily_reports.status`, приход — `money_movements`. Если A2 заведёт отдельную таблицу, она обязана расширить `revenueSql` и `daily_reports.status` у себя. Остаток Маркета (A2) появится в колонке «Закупки» Маркета сам, через `toLocationSql`.
- **A (закрытый месяц по товару, R12).** Не пересекается: часть D+E пишет только деньги, банк и файлы.
- **B (САЛОМ).** Вид `salom_payment` уже есть в `MONEY_FLOW_RULE` (ДДС `receipts_other`): оплата САЛОМ войдёт в «Приход денег» сама. Строка, в которой она окажется, зависит от `location_id` движения — его решает B. Если B добавит новый вид денег, отчёт за период подхватит его по `MONEY_FLOW_RULE` без правок. «Уже учтён в ERP» найдёт и оплату САЛОМ, введённую вручную до выписки, если она пишет движение на счёт.
- **C (подотчёт, возврат туда, откуда выдали).** Выдачи и возвраты — перемещения: они не входят в приход и уход. Это проверяет `externalFlowSql` и тест по `MONEY_FLOW_RULE`. Если C заведёт новый вид, ему нужен верный `dds: null`.
- **Общие файлы со всеми:** `messages/{ru,uz}/help.json` (ключи по алфавиту), `reports/types.ts` (`REPORT_IDS`) и `registry.ts`, `identity/permissions.ts` / `types.ts` (новый `founder.shares.manage`), `drizzle/meta/_journal.json`.

## Что построили готовые таски

_(растёт по ходу: оркестратор дописывает после каждого коммита)_
