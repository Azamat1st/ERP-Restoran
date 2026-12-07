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

## Из таска 07 — покупатели и цены

- Модуль `sales` (`src/domain/sales/index.ts`), в `initDomain()`. Справочник — право `sales.customers.manage` (гл. бухгалтер и учредитель):
  `createCustomer(ctx,{idempotencyKey,name,inn?,phone?,note?,paymentDays?=7}) → {id}`, `updateCustomer(ctx,{id,…})`,
  `setCustomerActive(ctx,{id,active})`, `listCustomers(ctx,{activeOnly?}) → Customer[]`, `getCustomer(ctx,{id}) → Customer`.
- Цены — право `sales.prices.manage` (только учредитель): `setCustomerPrices(ctx,{idempotencyKey,customerId,validFrom,lines:{productId,price:Money|null}[]}) → {count}`;
  `getCustomerPrices(ctx,{customerId}) → {customer,today,lines,lastChange,canEdit,products|null}`.
- Внутренняя для 08: `customerPricesAt(tx,{customerId,productIds,date:'YYYY-MM-DD'}) → Map<Id,Money>`; товара без цены или со снятой ценой (`null`) в карте нет = «нет утверждённой цены».
- Схема (миграция `0044`): `customers` (уникальные `name_norm` и `customers_inn_uq` — частичный по ИНН, `payment_days` 0..365, по умолчанию 7),
  `customer_prices` ⊘, `customer_debt_entries` ⊘ (`CUSTOMER_DEBT_KINDS`, `CUSTOMER_DEBT_SOURCES`), `documents.customer_id` (неизменяемая), последовательность `number_sale`.
- Тестовый мир: `addSalesWorld(w) → {customerId, prices:{rice:15000, water:8000}}` (`src/testkit/salesWorld.ts`, цены с 2020-01-01; `SALES_WORLD_CUSTOMER`, `SALES_WORLD_PRICES`).
- Ошибки `sales.err.nameTaken|innInvalid|innTaken|pastPrice|duplicateProduct|productMissing` — тексты в `messages/{ru,uz}/sales.json`; `ChangeEntry.entity` += `'customer'`.
- Экраны: `/a/customers` (список), `/a/customers/new`, `/a/customers/[id]` (реквизиты, «Изменить», «Цены», «Отключить»/«Включить»), `/a/customers/[id]/edit`, `/a/customers/[id]/prices`; действия — `src/app/a/customers/actions.ts`.
  Пункт меню `net_customers` (группа «Проекты», `NETWORK_MONEY`), экскурсия `help.net_customers.*`. `nav.test.ts`: пунктов сети 18, бухгалтерии 15 — кто добавляет пункт, поднимает число.
- 09 дописывает долг в список и карточку и «Поправку долга». Права `sale.*`, `sales.debts.view`, `sales.debt.adjust` добавляют 08 и 09; 08 открывает `listCustomers` для `sale.create`.

## Из таска 01 — вид цеха и основа документов

- `CEX_KINDS = ['meat','production']`, `CexKind`, `PRODUCTION_DOC_TYPES = ['cutting','production']` — `platform/types.ts`; `DOC_TYPES` += `cutting`, `production` (последовательности `number_cutting`, `number_production` — миграция `0042`).
- База: `locations.cex_kind` (CHECK цех ⇔ вид); `products.cut_from_product_id`, `products.yield_pct numeric(5,2)` (CHECK `>0 AND <=100`, «оба заданы или оба пусты»); `document_lines.direction smallint` (−1 или 1).
- `createLocation` / `updateLocation(ctx, {…, cexKind?})`: цех без вида → `'meat'`, вид у не-цеха → VALIDATION `catalog.location.cexKindOnlyCex`. `cexKindFor(type, kind)` — `catalog/internal.ts`; `initCatalogTx` и `setupFirstRun` принимают `locations[].cexKind?`; в `DEFAULT_SETUP_LOCATIONS` «Мясной цех» — `meat`.
- `createProduct` / `updateProduct({…, cutFromProductId?, yieldPct?})`: ошибки полей `catalog.product.cutPair|cutSelf|cutOnlyKg|cutFromInvalid|yieldRange`, `catalog.product.yieldOver100` (`meta.sum`).
- `LineInput.direction?: 1 | -1 | null`, строка карточки отдаёт `direction`; `MOVEMENT_RULE.cutting/production = 'line'`; строка без знака → VALIDATION `ledger.err.lineDirection`.
- Журнал показывает количество со знаком; в `location_daily` строки `direction = 1` — «Выпущено», строки сырья — «Прочее». `receivedUnitPriceSql` — из `@/domain/purchasing/prices`.
- Меню: `NavRecord.cexKind`; пункты `wh_cutting`, `wh_production`, `wh_recipes` — `ready: false`, без `perm` (права `cutting.create`, `production.create`, `recipe.view` и `perm` пунктов ставят 03 и 06, они же включают `ready`); вкладки `net_stock`: `recipes`, `stock_months` — `ready: false` (включают 06 и 05).
- `WorkspaceLayout.actionByCexKind`; `navForCtx(ctx, type, cexKind) → {kind, allowed, cexKind}`; `navFor(…, {cexKind})`; `Viewer.workspace.cexKind`.
- `operationsFor(type, cexKind, {includeNotReady?})`; `homeTiles`, `reachableFromHome`, `homePathOf` с аргументом `cexKind`; лист `produce` появляется, когда у вида цеха есть готовая операция.
  Включая `ready`, 03 и 06 правят `tapTile(page, 'issue')` в `e2e/screens.spec.ts` и `e2e/cex-ops.spec.ts` (плитка «Выдача» цеха станет листом «Производство»).
- Тексты: `common.docType.cutting|production`, `common.cexKind.meat|production`, `nav.cutting|production|recipes`, `nav.action.cutting|production`, `nav.tab.recipes|stockMonths`, `movement.home.tile.produce`, `help.common.btn.produce`. `help.wh_cutting|wh_production|wh_recipes` пишут 03 и 06.

- Формы: в точках «Вид цеха» — только у типа «Цех»; в товарах «Из какого сырья» (товары в кг) и «Норма выхода, %» → `cutFromProductId` / `yieldPct`. `FormField.visibleWhen?: { field, value }` (`src/ui/identity/EntityForm.tsx`) — поле видно, пока другое поле равно значению; скрытое значение обрабатывает action.
- Отчёт `locations` — колонка `cexKind` (enum `common.cexKind`, у не-цеха `null`), подпись `reports.col.cexKind`. Тексты `catalog.location.cexKind|cexKindOnlyCex`, `catalog.product.cutFrom|cutFromNone|yieldPct|yieldHint|cutPair|cutSelf|cutOnlyKg|cutFromInvalid|yieldRange|yieldOver100`.
## Из таска 02 — итог дня Маркета

- `submitDayTotal(ctx, { idempotencyKey, locationId, businessDate, cash, card?, cardByTerminal?: {terminalId, amount}[], clientSubmittedAt? }) → Result<{ shiftId, reportId, reportStatus }>` (`@/domain/cash`).
- `entryModeOf({type, hasCashRegister}): 'full' | 'day_total'`; `ENTRY_MODES`, `EntryMode`, `DayTotal = { cash, card, byTerminal[] }` — `cash/types`.
- `shifts.entry_mode` (`'full' | 'day_total'`, по умолчанию `'full'`; миграция `0043`): пишется при вставке, менять запрещает `erp_shifts_guard`. У итога дня `opened_count`, `closing_count`, `expected_closing`, `diff` — `null`.
- Строки итога — только `revenue_cash` (без ККТ) и `revenue_card`; выручку берёт `revenueSql` без правок.
- `ShiftFormData.entryMode`; `ShiftState.entryMode/dayTotal`; `DailyReportCard.shifts[].entryMode/dayTotal` — опора таска 19 (PDF как Z-отчёт).
- `reviseReport` для `day_total`: без пересчётов; другие строки → VALIDATION `cash.dayTotal.err.onlyTotals`. Ошибки `cash.dayTotal.err.{fullMode, dayTotalMode, noTerminal, byTerminal, onlyTotals}`.
- Экран: `/l/report` → `DayTotalScreen`; карточка отчёта — `<DayTotalBlock cash card />` (`src/ui/money/`); действия `submitDayTotalAction`, `reviseDayTotalAction`; экскурсия `help.common.label|btn.{day-total-fix, day-total-submit, not-worked-day}`.

- После ремонта: правка итога — отдельная команда `reviseDayTotal(ctx, {idempotencyKey, shiftId, reason, cash, card?, cardByTerminal?, closedEditId?}) → Result<ReviseResult>`; у смены не `day_total` → CONFLICT `cash.dayTotal.err.notDayTotal`; ошибки суммы — в `fields.card`.
  Внутренняя `reviseShiftTx(tx, ctx, args, {lines} | {dayTotal})` — `cash/control/revise.ts`; `dayTotalLines`, `dayTotalAmounts` — `cash/dayTotalLines.ts`.
- Режим выбирается по смене, а не по точке: `ShiftFormData.entryMode` — режим дня, `dayEntryMode(point, shifts)` в `cash/shared.ts` (у дня со сменами — режим его смен; полные смены до 0043 идут полным путём).
- `ReportEvent.before.dayTotal: DayTotal | null` (история: «Было: наличные …, карта …»); экран правки `DayTotalRevise` (`src/app/l/report/`) — и на `/l/report`, и в карточке отчёта; ключи `cash.dayTotal.before`, `cash.dayTotal.err.notDayTotal`.
## Из таска 10 — назначение закупщика, «осталось купить», «не докупать»

- Миграция `0045`: `purchase_tasks.assigned_to` (uuid → users), `short_qty` и `waived_qty` (qty, по умолчанию 0).
- Чистые (`purchasing/types`): `taskLeftQty({qty, purchasedQty, shortQty?, waivedQty?})`, `assignedToOther(task, meId)`; у `TaskRow` — `shortQty`, `waivedQty`, `leftQty`, `assignedTo?: {userId, name} | null`.
- `purchaserTaskSql(userIdExpr: SQL, alias = 'purchase_tasks')` (`@/domain/purchasing`) — одно условие «мои задачи» для трёх источников задач и значка.
- `assignTask(ctx, {taskId, purchaserUserId | null}) → {changed}`, `assignRequestTasks(ctx, {requestId, purchaserUserId | null}) → {count}`, `listTasksForAssign(ctx) → {groups: {request | null, tasks}[], purchasers}`; уведомление `task_new` с `payload.assigned = true`.
- `closeTaskRemainder(ctx, {taskId, reason}) → {waived}` («Не докупать»), событие `remainder_closed {qty, reason}`; `takeTask` на задаче, назначенной другому → CONFLICT `purchasing.task.assignedToOther`.
- Ошибки `purchasing.task.{assignedToOther, noneOpen, nothingBought}`, `purchasing.err.notPurchaser` (поле `purchaserUserId`). Права `tasks.assign` (учредитель), `tasks.overview` (учредитель и гл. бухгалтер).
- `queryTasks(statuses, {ids?, meId?, hideAssignedToOthers?})` — назначенные мне первыми; офлайн-справочник закупщика приходит без задач, назначенных другим.
- Экраны: доска `/p/tasks` — блоки «Назначено вам», «Все задачи», свёрнутый «Назначено другим (N)» (`data-testid="assigned-to-others"`), «⋯ → Не докупать» (лист с причиной, `closeTaskRemainderAction`); `/a/purchasing/tasks` — вкладка `purchasing_tasks` в `net_purchasing` (`assignTaskAction`, `assignRequestAction`).
- Для 12: в `requestStatuses` `doneQty` = куплено − `short_qty`; строка с `waived_qty > 0` → `closed`; задача закрывается, когда `taskLeftQty` = 0. Недостачу приёмки в `short_qty` пишет 12. Колонки «нужно к» (`requests.needed_by`) нет — её заводит 13, он же выводит дату на доску и на страницу назначений.
## Условия из ревью таска 07 — для тасков 08 и 09 (входят в их работу)

- **08:** цена отгрузки покупателю пишется в строку документа при создании и при приёмке или исправлении не пересчитывается через `customerPricesAt` — правка цен «сегодняшней» датой не должна переоценить утренние отгрузки и долг.
- **08:** открывая `listCustomers` / `getCustomer` для `sale.create`, не открывай цены: `getCustomerPrices` (`sales/prices.ts:111`) сейчас берёт право у `getCustomer` — дай ему своё (`sales.customers.manage` или `seesMoney`) и тест FORBIDDEN приёмщику склада и управляющему Маркета.
- **08:** в `setCustomerPrices` повтор ключа тем же автором отвечает `replayed` раньше проверок `duplicateProduct` и `pastPrice` (`sales/prices.ts:56-62`); в `createCustomer` нарушение `customers_idempotency_key_unique` при двух одновременных запросах отдаёт прежнего покупателя тому же автору, а не «Что-то пошло не так».
- **08:** `src/testkit/salesWorld.ts` датирует строки часами мира (`w.setNow` / `ctx.now`), а не `new Date()`, и `name_norm` считает доменным `normName`, а не `toLowerCase()`.
- **09:** в `help.net_customers` (ru и uz) свои `label`/`btn.deactivate` — «покупателю больше не отгружают, история остаётся» (сейчас экскурсия берёт общее «человек больше не сможет войти»); в `help.net_customers.hint` точка называется «Маркет», а не «магазин» / «doʻkon».

## Условия из ревью таска 10 — для тасков 12 и 13 (входят в их работу)

- **12:** «покрыто = куплено − недостача» сейчас посчитано тремя выражениями (`purchasing/tasks.ts:147`, `src/app/p/TaskCard.tsx:27`, `movement/requests.ts:178`) — у величины одна чистая функция в `purchasing/types` рядом с `taskLeftQty`, её зовут все три места.
- **13:** снятие назначения (`purchasing/assign.ts:35`) по решению 1 части C сбрасывает задачу, взятую кем угодно, кроме нового назначенного; экскурсия «Снять назначение» говорит правду о поведении.
- **13:** подтверждение «Не докупать» (`src/app/p/CloseRemainderSheet.tsx`) и выбор закупщика (`src/app/a/purchasing/tasks/AssignSheet.tsx`) — на ките (`ConfirmSheet` для необратимого), без своих строк стилей `DANGER_BUTTON` / `SELECTED` в файлах экранов.
- **13:** плитка «Задачи» на `/p` считает тем же условием, что значок и источники задач (`purchaserTaskSql`), — числа совпадают.
- **13:** e2e на `phone`, который называет часть C: учредитель назначает задачу; у назначенного она первой в «Назначено вам», у другого закупщика — в свёрнутом блоке без «Взять». Плюс Vitest: `getPurchaseBootstrap` у `purchaser2` без задачи, назначенной `purchaser`; `submitPurchase` по задаче, назначенной другому уже после выбора, — ok.
- **13:** список закупщиков для назначения (`purchasing/assign.ts:20-23`) — функцией модуля `identity`, а не прямым SELECT из `users`; в uz-текстах закупок заявка — «buyurtma», как во всех словарях до круга (не «buyurtmanoma»).

## Условия из ревью таска 01 — для тасков 03 и 06 (входят в их работу)

- **03:** ledger принимает знак строки уже при `createDocument` и `reviseDocument`, а не только при записи движений: вид с правилом `'line'` — знак обязателен (VALIDATION `ledger.err.lineDirection`), вид без правила `'line'` — знак пуст (отказ); тест на оба отказа и на исправление разделки (обратные движения прежней ревизии + новые со знаком). Текст `ledger.err.lineDirection` — в `messages/{ru,uz}/ledger.json`.
- **03:** `location_daily` (`reports/defs/location_daily.ts:30-31, 157-160`) решает корзину по строке ТОЙ ЖЕ ревизии, что и движение (`ld_dl.revision = sm.revision`): товар, переведённый исправлением из прихода в сырьё, не попадает в «Выпущено».
- **03:** `setProductActive` (`catalog/products.ts:148`) при включении части проходит ту же проверку суммы норм (`yieldOver100`); сумма норм читается под `FOR UPDATE` строки сырья (`catalog/products.ts:300`) — два одновременных сохранения не дают > 100 %. Тест `cexKind.test.ts:49` проверяет код `FORBIDDEN`, а не только `ok: false`.
- **03 и 06:** в `OPERATION_HELP` (`src/ui/nav/navFor.ts:28`) — `['/l/cutting','op_cutting']` (03) и `['/l/production','op_production']` (06) вместе с `help.op_cutting|op_production`.
- **03 и 06:** исправление и отмена существующей разделки / выпуска не зависят от текущего вида цеха (вид могут сменить в справочнике) — проверка вида только при создании.
- Корзины `location_daily` — по знаку СТРОКИ документа, не движения (спецификация 2.8 исправлена).

## Из таска 11 — подотчёт по выдачам

- Миграция `0047`: `advance_links` ⊘ (`advance_id`, `kind` из `'purchase'|'supplier_payment'|'return'`, `ref_id`, `linked_at`, уникальная пара `(kind, ref_id)`), заполнена задним числом по прежнему окну; `ADVANCE_LINK_KINDS`, `AdvanceLinkKind`.
- `advanceTotalsSql(advanceIdExpr)` для `LEFT JOIN LATERAL … t ON true` → `issued`, `spent`, `returned`, `purchases` (алиасы `al_`); `advanceTotalsOf(tx, ids) → Map<Id, {issued, spent, returned, remaining, purchases}>`.
- Связь закупки пишет `recordPurchaseSettlement` (открытая в момент `clientCreatedAt`/`created_at` выдача, иначе открытая сейчас, иначе связи нет), оплаты поставщику — `payables/debts/payDoc.ts`, возврата — `returnAdvanceRemainder`; везде `ON CONFLICT DO NOTHING`. Исправление закупки связь оставляет, отмена обнуляет потраченное.
- Возврат — в место-источник выдачи; `MyAdvance` += `remaining`, `purchases`, `returnTo: {kind:'main_cash'} | {kind:'bank_account', name}`; `balance` — остаток места.
- `getPurchaseAdvance(ctx,{documentId}) → {kind:'linked', advanceId, issuedAt} | {kind:'unlinked'} | null` (FORBIDDEN всем, кроме автора и `advance.check`); экран — `<AdvanceLine ctx doc/>` в `/doc/[id]`.
- Отчёт `advances` += колонка-ссылка `purchases` («N закупок» → `/a/reports/purchases?advance=<id>`, закупщику → `/p/purchases?advance=<id>`); `AdvanceRow.purchases`.
- `FilterDef.hidden?: boolean` (`reports/types.ts`): не рисуется в `DataTableView` и не попадает в лист «Фильтры» xlsx. `ADVANCE_FILTER` в `purchases` / `my_purchases`: `EXISTS advance_links` (алиас `pa_l`) внутри `purchasesBase`, не-uuid → ноль строк. **14 добавляет поиск в тот же `where`.**
- **Для 14:** «Оплачено» у способа `advance` — минус сумма движений `goods_payment` по месту `advance` с источником закупки, та же формула, что внутри `advanceTotalsSql`.
## Из таска 20 — плановые платежи «точка или сеть» и прогноз денег точки

- Миграция `0046`: `planned_payments.location_id` (uuid → locations, пусто — вся сеть; старые записи — вся сеть).
- `createPlannedPayment(ctx, {…, locationId?: Id | null})`: неактивная или несуществующая точка → VALIDATION `founders.err.locationNotFound` (поле `locationId`); право прежнее — `debts.pay`.
- `listPlannedPayments(ctx, { locationId? } = {}) → PlannedCalendar = PlannedBlock & { today, windowEnd, location, point, network }`, `PlannedBlock = {open, settled, outTotal, inTotal}`; без точки `point` и `network` = null, всё как раньше; неизвестная точка → NOT_FOUND. `PlannedPaymentRow` += `locationId: Id | null`, `location: string | null`.
- `getPointForecast(ctx, {locationId, days: ForecastDays}) → PointForecast {today, days, location, start: {till, encashment, accounts: {legalEntityId, legalEntity, balance}[], total}, series: {date, balance, events}[], shortfall: {date, amount, title | null} | null, network}`; `FORECAST_DAYS = [7, 14, 30]`, типы `ForecastDays`, `ForecastStart`, `ForecastShortfall`, `ForecastDay` — `@/domain/money/founders`. Счёт ИП входит, только если точка у ИП единственная; будущей выручки в прогнозе нет.
- Внутренние (`founders/planned.ts`): `activeLocation(tx, id)`, `plannedRows(tx, {today, windowEnd, where?})`, `addDays`.
- Экран `/a/money/flow?tab=planned&location=<id>&days=<7|14|30>`; testid `planned-point`, `planned-network`, `point-forecast`; экскурсия `help.net_money_flow.label|btn.forecast-days`. **21 добавляет свою вкладку рядом в `src/app/a/money/flow/page.tsx`.**

## Условия из ревью таска 20 — для таска 21 (входят в его работу)

- **21:** пилюля-ссылка (`PILL` в `src/app/a/money/flow/PointForecastBlock.tsx:10` и копия в `/a/indicators/page.tsx:32`) живёт в ките `src/ui/kit/` в одном месте, экраны её импортируют.
- **21:** `PointForecastBlock.tsx:15` — при `!forecast.ok` экран показывает понятное сообщение (`EmptyState` или строку статуса), а не пустоту.
- **21:** блок «Общесетевые» под прогнозом показывает `forecast.network` (горизонт прогноза 7 / 14 / 30), а не календарь на 14 дней — либо поле убрано из контракта.
- **21:** `messages/ru/founders.json` `forecast.shortNow` — без повтора «не хватает» (например, «Денег не хватает уже сейчас: {amount}»); uz — так же.

## Из таска 13 — сроки закупок

- Миграция `0048`: `requests.needed_by`, таблица `delivery_delays` ⊘ (только вставка).
- `createRequest({…, neededBy?: LocalDate|null})`; дата в прошлом → VALIDATION `movement.err.neededByPast` (поле `neededBy`). `RequestView.neededBy`, `ToPickItem.neededBy`, `TaskRow.neededBy?` (`queryTasks` заполняет всегда).
- Порядок: лист сборки — срочные → `needed_by` (пустые в конце) → старые; доска — назначено мне → срочные → `needed_by` → старые.
- Тревога `request_overdue` (кнопки `accepted`, `ask_purchaser`; аудитория A и PU, PU — только как ответственный; поля number, location, neededBy (datetime), openLines, assignee; ключ `request_overdue:<requestId>`); фоновая `movement.requestOverdueCheck` (раз в 15 мин) = `runRequestOverdueCheck(tx, sys)`; заявка завершена → закрытие с причиной `movement.alert.requestFinished`.
- `askExplanation(tx, {alertId, type, responsibleUserId, at, actorUserId, question})` (`@/domain/alerts`) — путь кнопки «Спросить».
- `reportDeliveryDelay(ctx, {idempotencyKey, documentId, newPromisedDate: LocalDate|null, reasonCode: DelayReason, reasonText?}) → {delayId}`; ошибки `purchasing.err.delayClosed|delayDate|delayDateRequired`; для `other` текст обязателен. `DELAY_REASONS` (заготовка) — `purchasing/types`, подписи `purchasing.delay.reason.*`.
- **Для 14:** `promisedDateSql(docIdExpr)` и `shiftedDateSql` (`purchasing/delaySql.ts`, алиас `pd_`) — колонка «Обещано» журнала закупок.
- **Для 12:** `notReceivedKey(docId, shiftedTo)`, `closeNotReceived(tx, ctx, docId, reasonKey)` (`receiving/notReceived.ts`); `dueSql` берёт действующую обещанную дату; `confirmReceipt` закрывает тревогу «не принято» по текущему ключу.
- `alerts.test.ts`: счётчик видов — 32 (с `cutting_over_waste` таска 03).
- Передача 2: `getDeliveryDates(ctx, {documentId}) → Result<{promisedDate, overdue, delays: DeliveryDelayRow[], canShift} | null>` (доступ как `canSee`; не заказ поставщику → `null`).
- `PurchaserHome.myTaskCount` — через `purchaserTaskSql` (совпадает со значком); `activeUsersOfRole(role) → {userId, name}[]` (`@/domain/identity`, без проверки прав).
- `AssignGroup.request.neededBy`, `PickList.neededBy`. Кит: `ConfirmSheet` получил `children` (поле причины) и `confirmDisabled`.
- Action `reportDeliveryDelayAction(idempotencyKey, {documentId, newPromisedDate, reasonCode, reasonText})` — `src/app/doc/[id]/deliveryActions.ts`; блок `<DeliveryDatesBlock ctx doc/>` (testid `delivery-dates`, лист — `shift-delivery-sheet`) — строка в `doc/[id]/page.tsx` над `AdvanceLine`.
- Отчёт `requests` += колонка `neededBy` (тип `date`). Ключи: `purchasing.ui.dates.*`, `reports.col.neededBy`, `help.common.label|btn.shiftDelivery`.
- Условия из ревью 10 сделаны все, включая e2e доски с назначением (`e2e/purchase-dates.spec.ts`).

## Условия из ревью таска 11 — для таска 18 (входят в его работу)

- **18:** возврат подотчёта на счёт ИП (`advance_return`, `payables/advances/commands.ts:188`) пишет движение на `bank_account` при подтверждении, потом та же сумма приходит строкой выписки. «Уже учтён в ERP» обязан узнавать живой возврат подотчёта на тот же счёт и сумму, и такая строка без явного решения бухгалтера не проводится. Нужен тест: возврат на счёт → строка выписки на ту же сумму → предложение «Уже учтён», остаток счёта не удваивается.

## Условия из ревью таска 11 — для таска 14 (входят в его работу, зона та же: журнал закупок и фильтр выдачи)

- **14:** `getPurchaseAdvance` (`payables/advances/read.ts:88`) проверяет `documentId` zod-схемой: не-uuid даёт VALIDATION, а не 500 из базы.
- **14:** «N закупок» (`payables/advances/links.ts:72`) и скрытый фильтр `?advance=` (`reports/defs/purchases.ts:217`) считают только живые связи: закупка не отменена и в текущей ревизии способ оплаты `advance`. Так счётчик сходится с «потрачено». Нужен тест: закупку отменили или исправили на «Долг», и её больше нет ни в счётчике, ни в списке.
- **14:** текст «N закупок» строит одна функция и для отчёта `advances` (`defs/advances.ts:152`, сейчас ручной `.replace`), и для экрана `/p/advance` (сейчас ICU).
- **14:** проверка (тест или e2e), что «Сбросить» в `DataTableView` оставляет скрытый фильтр `advance` и в адресе, и в выдаче.

## Из таска 03 — мясной цех

- Модуль `src/domain/production/` (`types`, `alert`, `register`, `batches`, `cutting`, `summary`, `reportSql`, `index`): `listOpenBatches(ctx) → Result<OpenBatch[]>`, `recordCutting(ctx, CuttingInput) → Result<PostedResult>`, `getProductionSummary(ctx, {documentId}) → Result<CuttingSummary>`; `cuttingReportSql(filters, tz)` — SQL отчёта `cutting` (`defs/cutting.ts`, `adminOnly`, строка на разделку).
- Чистые функции `production/types`: `cuttingFigures`, `partUnitCost`, `wasteValueOf`, `factPctOf`.
- Строка документа: у части `direction = 1`, `price_per_unit` — себестоимость за кг; событие `created` хранит `data.cutting` (`CuttingSnapshot`: `rawPrice`, нормы). Ledger: строка без знака у `cutting`/`production` и строка со знаком у остальных видов — VALIDATION `ledger.err.lineDirection`.
- Право `cutting.create`; тревога `cutting_over_waste` (закрывается сама при «Отменить запись», вызов `closeCuttingAlert` в `movement/cancelRecent.ts`); порог `cuttingWasteTolerancePct` = 2.
- **Для 05, 06, 08:** себестоимость цеха — только через `valuationPriceSql` / `getValuationPrice`: они уже берут приход цеха (строки +1 у разделки и выпуска с `price_per_unit`). Второй копии правила не заводить; у 06 — только строки +1 с `price_per_unit`.

## Из таска 04 — остатки и ревизия Маркета

- `STOCK_LOCATION_TYPES = ['warehouse','cex','market']`, `MIN_STOCK_LOCATION_TYPES = ['warehouse','cex']` (`@/domain/catalog`); `Location.tracksStock` у Маркета = true.
- `DOC_KINDS`/`DocKind` += `'shelf_count'`; `InventoryKind = 'opening'|'regular'|'shelf_count'`; `InventoryResult.soldValue: Money|null` (только при `seesMoney`).
- Вид при «Начать»: у Маркета `opening`, пока нет завершённой инвентаризации, дальше `shelf_count`; у склада и цеха — прежнее правило.
- `finishInventory` у `shelf_count`: цена оценки на момент завершения пишется в строки действующей ревизии; расхождения и тревоги нет, в «минус вне допуска» не входит.
- **Для 05:** `cancelInventory` не менялся, `closedEditId` добавляет 05.
- `can('inventory.run')`: `point_manager: 'own'`, тип точки проверяет команда. **Для 08:** доступ `stock` теперь включает Маркет (закупщик видит остатки Маркета).
- Отчёт `market_revisions` (группа goods, админ и гл. бухгалтер, фильтры PERIOD и LOCATION; колонки location, number, finishedAt, periodFrom, periodTo, goneValue, surplusValue, soldValue, noPriceCount, revenue (finance), revenuePct, daysNoReport; алиасы `mr_`).
- `POINT_OPERATIONS.market`: «Получено за период» → `/l/stock?view=received`, плюс STOCK и `{'/l/inventory', 'movement.inventory.marketButton'}`. Плитка `stock` Маркета — лист: «Получено за период», «Остатки», «Ревизия». **Для 08:** «Покупателю» добавляется в лист `ship`.
- `/l/stock` у Маркета: вкладки «Остатки», «Получено» (`?view=received`, прежний отчёт `received`), «Документы». Меню: `mk_stock` (`nav.marketStock`, вкладки `stock`/`received`/`docs`) у Маркета вместо `pt_stock` (`MARKET_GROUPS`, `toMarket`); у ресторана `pt_stock` прежний.
- `/l/inventory` пускает `STOCK_LOCATION_TYPES`; итог ревизии — `<MarketResult>`, ссылка «Сравнить с выручкой» → `/a/reports/market_revisions?location=<id>` (учредитель и гл. бухгалтер).
- Тексты: `movement.inventory.marketButton`, `movement.inventory.ui.market.*`, `help.mk_stock`, `help.common.label|btn.start-revision|compare-revenue`.

### Таск 03, передача 2 и итог

- Тесты домена разделки есть (`production/cutting.test.ts`, 13 тестов), набор зелёный.
- **Для 05, 06, 08:** `valuationPriceSql` / `getValuationPrice` теперь берут и закупки, и приход цеха (строки со знаком +1 у разделки и выпуска, `PRODUCTION_DOC_TYPES`). `lastPurchasePriceSql` — только закупки. Поставка цех → ресторан получает сумму по количеству приёмки.
- `getProductionSummary` отвечает NOT_FOUND и на документ, который роль не видит.
- Тестовый мир: `setMeatParts(w) → {meat, bones}` (нормы 70 и 10 %), `MEAT_PART_YIELDS` — `@/testkit/productionWorld`. **Для 06:** `addProductionCex(w)` не заведён — заводит 06.
- `setProductActive` при включении части проверяет сумму норм (`catalog.product.yieldOver100`); строка сырья блокируется `FOR UPDATE`.
- Тексты `production.cutting.*`, `production.cutting.card.*`; экскурсия `help.wh_cutting` (`cutting-submit`, `cutting-other-batch`).
- Экран `/l/cutting`: шаг 1 — партии, шаг 2 — «Взяли, кг», части, живая сводка (якоря `cutting-batch`, `cutting-totals`, поле `rawQty`); чистые помощники `src/app/l/cutting/model.ts` (`CuttingProduct`, `toCuttingProduct`, `partsOf`, `normYieldsOf`).
- Карточка документа: `<CuttingBlock ctx doc/>` (якорь `cutting-summary`); **для 06:** знак у чисел — `signedNumber` из `@/ui/production/format`.
- `wh_cutting` `ready: true`; у мясного цеха строка действия «Разделка», плитка «Выдача» — лист «Производство»: выдача, выпуск, разделка. **Для 06:** тесты `nav.test.ts` и `homeLayout.test.ts` закрепляют, что производственный цех пока живёт по-прежнему — 06 правит эти утверждения.

## Условия из ревью таска 13 — для таска 12 (входят в его работу: та же зона приёмки, закупок и заявок)

- **12 (риск):** ключ тревоги «не принято» (`receiving/notReceived.ts:9-15`) уникален на каждый перенос (id переноса, не дата), а приёмка и перенос закрывают **все** открытые тревоги «не принято» документа. Тесты: перенос X → Y → X после новой просрочки поднимает тревогу; тревога со старым ключом не остаётся висеть после приёмки.
- **12 (риск):** `reportDeliveryDelay` (`purchasing/delays.ts:42-53`) проверяет повтор того же ключа и автора под блокировкой документа: двойное нажатие даёт `replayed`, а не VALIDATION `delayDate`.
- **12 (риск):** `activeUsersOfRole` (`identity/users.ts:153`) не торчит в публичном `@/domain/identity` без `can()`: либо внутренняя функция (импорт из файла модуля внутри домена), либо принимает `ctx` и проверяет право.
- **12 (spec, решение 4 части C):** ответ закупщика на «Спросить» по `request_overdue:<id>` виден в карточке заявки (`/l/requests`, кто и текст), тест домена видит его у `rest1`.
- **12 (spec):** «автор заказа или учредитель» — одна функция `purchasing`, её зовут `lockOwn` (`purchases.ts:231`), `reportDeliveryDelay` и `getDeliveryDates.canShift`.
- **12 (craft):** `createRequest` (`movement/requests.ts:48-50`) отвечает `replayed` на повтор ключа тем же автором до проверки `neededByPast`.
- **12 (craft):** выборка `movement.requestOverdueCheck` (`requestOverdue.ts:37`) не растёт с историей: завершённая заявка и заявка с уже поднятой тревогой в проход больше не попадают.
- **12 (craft):** `DeliveryDatesBlock.tsx:18` прячет блок только при `ok(null)`; сбой чтения виден.
- **12 (craft):** тесты: перенос у принятого и у отменённого заказа — CONFLICT `purchasing.err.delayClosed`; тревога `request_overdue` без назначенного уходит единственному взявшему; при двух назначенных ответственного нет. Мелочь: один импорт `@/i18n/format` в `AssignBoard.tsx`.

## Условия из ревью таска 04 — для таска 05 (входят в его работу: та же зона инвентаризации и остатков)

- **05 (риск, закон «Слепой подсчёт»):** `/p/stock` (`src/app/p/stock/page.tsx:19-21`, `getBalances`) и отчёт `balances` без фильтра точки (`reports/defs/balances.ts:12`) показывают учёт точки в `counting`. Любое место, показывающее учёт не-админу, скрывает его через `isBookHidden` для каждой точки в `counting`, и в общем списке без фильтра точки тоже. Тест: на Маркете (и на складе) идёт подсчёт → закупщик не видит учёт этой точки ни на `/p/stock`, ни в `balances` без фильтра.
- **05 (spec, решение 2 части A2B):** завершённая ревизия Маркета по `?id=` (`l/inventory/page.tsx:23`, `ClosedView`) показывается словами ревизии, заголовок «Ревизия № N».
- **05 (craft):** `linePrices` (`movement/inventory.ts:103-106`) читает цены листа одним запросом через `valuationPriceSql`; число запросов не зависит от длины листа.
- **05 (craft):** у «ушло» и «продано и потеряно» разные имена: в итоге ревизии `goneValue` (не `soldValue`), в отчёте `market_revisions` `soldValue` = ушло − больше. Тест с излишком, у которого есть цена.
- **05 (craft):** `MarketResult.tsx:17` прячет «Сравнить с выручкой» по признаку из домена (доступ к отчёту `market_revisions`), без своего списка ролей; e2e: админ за Маркет видит ссылку, она открывает отчёт с фильтром точки.

## Из таска 14 — журнал закупок

- `purchasePaymentSql(docIdExpr)` (`LEFT JOIN LATERAL … pp ON true`, алиасы `pp_`) → method, total, paid, remaining, needs_reconcile, invoice_entry_id; `purchasePaymentOf(tx, docId)` — для одной закупки.
- `getPurchasePayment(ctx, {documentId}) → Result<{method, total, paid, remaining, needsReconcile, invoiceEntryId, dueDate, canChangeDue} | null>`: автор, учредитель, гл. бухгалтер; остальным FORBIDDEN; не-uuid → VALIDATION.
- `setInvoiceDueDate(ctx, {idempotencyKey, invoiceEntryId, dueDate}) → {replayed}` — любой записи долга с остатком (накладная, расход «в долг», начальный долг); право `debts.due_date` (учредитель, гл. бухгалтер); ошибки `debts.err.invoicePaid|dueBeforeInvoice`; источник книги `'due_date'`.
- `invoiceAmountSql(alias)` / `invoicePaidSql(alias)` (`debts/ledger.ts`, алиасы `ia_`) — общая арифметика накладной.
- `spentFromAdvanceSql(refIdExpr, flow)`, `livePurchaseSql(docAlias)` (`advances/links.ts`); `purchasesCountText(t, locale, count)` — одна подпись «N закупок».
- Отчёт `purchases`: фильтр `search`; колонки total/paid/remaining (finance, с итогами; `reports.col.payTotal|payPaid|payRemaining`) и `promised`; флаги `needsReconcile`, `deliveryShifted`. `my_purchases` — только `search`.
- **Для 15 и 16:** `settingsReport({…, extraTotals: {ключ: колонка}})`, колонки базы `pay_total`, `pay_paid`, `pay_remaining`; `filtersAfterReset(defs, defaults, applied)` (`ui/table/query.ts`); `PriceRef.lastSupplierName?`.
- Условия ревью 11 — все четыре сделаны с тестами.
- `setInvoiceDueDateAction(idempotencyKey, {invoiceEntryId, dueDate})` — `src/ui/debts/actions.ts`; `<DueDateControl invoiceEntryId invoiceDate? dueDate variant: 'menu' | 'button'/>` (лист — testid `due-date-sheet`). `DebtList` получил проп `canChangeDue?` (строка с остатком — testid `debt-invoice`, «⋯ → Изменить срок»); на `/a/money/debts` — из `can(debts.due_date)`.
- `<PurchasePaymentBlock ctx doc/>` (testid `purchase-payment`) — строка в `doc/[id]/page.tsx` под `AdvanceLine`. Гл. бухгалтер карточку закупки не открывает (`canSee`) — для него блок недостижим, срок он ставит из «Долгов поставщикам».
- **Для 15:** `LineRow` получил проп `priceRef` (из `bootstrap.priceRefs`); строка «в прошлый раз» — testid `last-time-<i>`.
- Ключи: `debts.ui.changeDue|dueDate|save`, `debts.ui.payment.*`, `purchasing.ui.form.lastTime`, `help.common|net_purchasing.label|btn.changeDueDate`.

## Из таска 12 — недостача и причины расхождения (итог)

- `syncReceiptShortfall(tx, ctx, {incomingDocumentId, receivedByProduct})` — `@/domain/purchasing/shortfall`, чистая `shortfallByTask(...)`; события задачи `receipt_shortfall {documentId, qty, delta}`, при новом открытии `reopened` (причина `receipt_shortfall`) и `task_new`. `reconcile` зовёт её последним шагом, только для закупок, и в окне пересчёта тоже (D01). `taskCoveredQty({purchasedQty, shortQty})` (`purchasing/types`) — «покрыто», одна функция.
- `DISCREPANCY_REASONS`, `DiscrepancyReason(s)`, `ReasonLineInput` — `receiving/types`; `setDiscrepancyReasons(ctx, {discrepancyId, lines, comment?})`, событие `reason_set`; `setDiscrepancyReasonsAction` — `ui/receiving/actions.ts`, чипы рисует `ComparisonTable` (только после сравнения). `Comparison.reasons` (null под маской), `Comparison.canSetReasons`. Решение `receipt_discrepancy` без причин → VALIDATION `receiving.err.reasonsMissing` **без `fields`** (карточка тревоги поля не рисует); в окне пересчёта причины не требуются.
- Отчёт `discrepancies`: колонки `reasons` (flags, подписи `receiving.reason.*`) и `reasonComment` (сверх спецификации — пояснение «Другое»).
- Условия ревью 13 — все девять и пункт про `screens.spec`: `notReceivedKey(docId, shiftId)` и `shiftIdSql(docIdExpr)` — `purchasing/delaySql`, `closeNotReceived` закрывает все тревоги шага у документа; `isAuthorOrFounder(actor, authorUserId)` — `purchasing/owner.ts`; `activeUsersOfRole` — только из `identity/users` (из публичного API убран); `RequestView.explanations`, `explanationsByKey(tx, key)` — `@/domain/alerts`; `requestOverdueKey` — `movement/overdueKey.ts`; `runRequestOverdueCheck → {raised, checked}`, выборка ограничена 7 днями после «Нужно к».
- `catchFailure` (`ledger/failure.ts`) узнаёт `DomainFailure` из другой копии модуля (Next даёт обработчикам тревог свою копию): раньше любой `fail()` из `onAction` давал «Что-то пошло не так».

## Условия из ревью таска 03 — для таска 06 (входят в его работу: та же зона `production` и справочника частей)

- **06 (риск):** `partUnitCost` (`production/types.ts:54-56`) округляет цену за кг до копейки, остаток не раскладывается: Σ(цена × вес) частей расходится с ценой взятого сырья. Остаток округления — на последнюю часть, тест «Σ частей = цена сырья до копейки».
- **06 (риск):** «из какого сырья» (`catalog/products.ts:54`) не образует цикл (A → B → A запрещено, не только A → A); части разделки — части этого сырья, а не любой товар в кг. Тест на цикл.
- **06 (craft):** модули импортируют друг друга только через `@/domain/<модуль>`: `production` берёт `pointOf`, `overdraftRefusal`, `afterDecrease`, `replayPosted`, `isBookHidden`, `loadProducts` из внутренних файлов `movement` (`production/cutting.ts:8-9`, `batches.ts:6-8`), а `movement/cancelRecent.ts` — `production/alert`. `movement` отдаёт их через свой `index.ts`; новых циклов на уровне файлов нет.
- **06 (craft):** `production/cutting.ts:56` — `lockDocument(...).catch(() => null)` превращает любой сбой в VALIDATION `production.cutting.err.batch`; так превращается только NOT_FOUND.
- **06 (craft):** допуск отхода пишется в снимок `created` вместе с нормами, карточка (`production/summary.ts:33-35`) сравнивает с ним, а не с сегодняшними настройками.
- **06 (craft):** экран партий (`production/batches.ts:26-38`) читает число строк, не растущее с историей приёмок: разделанные целиком партии отсекаются в SQL.
- **06 (craft):** `CuttingBlock.tsx:17,41` — сбой `getProductionSummary` виден на экране; строка части целиком из `production.cutting.card.*`, без склейки «% · …» в коде.

## Условие из ревью таска 03 — для таска 21 (входит в его работу)

- **21 (деньги, риск вне кода 03):** ОПиУ (`reports/defs/pnl.ts:37-40`, `goodsLines`) считает «Продукты» по приёмкам **всех** точек, включая склад и цех. Поэтому в итоге сети товар, прошедший склад → ресторан (так было до круга) и теперь цех → ресторан (с 03 части стоят денег), считается дважды. Прибыль для распределения (= итог ОПиУ сети, `pnlTotal`) обязана считать товар один раз. Тест на путях цех → ресторан и склад → ресторан. Правило — в одном месте (`pnlTotal` / `goodsLines`), решение записать в отчёт: оно меняет итог существующего отчёта ОПиУ сети, колонки точек не меняются.

## Из таска 05 — закрытый месяц по товару (итог)

- `reviseDocument(tx, ctx, {…, closedEditId?, kind?: 'edit'|'acceptance'})`, `cancelDocument(tx, ctx, {…, closedEditId?})`: закрытый месяц проверяется сам — при отмене документа, уже двигавшего остаток, и при правке `edit`, меняющей движения (сумма по точке и товару). **Для 06 и 08:** своей проверки не писать — передать `closedEditId`; приёмка покупателем — `kind: 'acceptance'` (проверка не срабатывает).
- `assertStockMonthOpen(tx, {doc, closedEditId})`, `stockMonthOf(createdAt, tz)`, `stockMonthStatus`, `stockMonthLockOf(tx, doc) → {month, closed}`, `businessTimeZone(tx)` (`ledger/stockMonth.ts`); отказ — CONFLICT `ledger.err.monthClosed`.
- `@/domain/movement`: `listStockMonths(ctx)`, `closeStockMonth(ctx, {month})`, `requestStockEdit(ctx, {idempotencyKey, documentId, reason})`, `getStockEditState(ctx, {documentId}) → {month, closed, permit, canRequest}`.
- `@/domain/money`: `requestClosedEditInternal(tx, ctx, s)`, `checkClosedEditPermit(tx, id, {kind?, scopeKey, periodKey, documentId?})`; `MONEY_PERIOD_KINDS` += `stock_month` (миграции нет). Права `stock.month.close` (учредитель), `stock.month.request_edit` (сотрудник своей точки).
- `closedEditId` во входе `correctTransfer`, `cancelTransfer`, `correctReceipt`, `cancelRecent`, `cancelInventory`, `CorrectionInput.closedEditId?`; на карточке его подставляет сервер action (`approvedStockEdit` → `getStockEditState`), клиент не носит.
- Экран `/a/stock-months` (вкладка `stock_months` в `net_stock`). Карточка по 6.7: `stockEditView(ctx, documentId) → {state, locked}` (`doc/[id]/stockMonth.ts`) читается страницей один раз; при `locked` нет «Исправить» / «Отменить» отгрузки, «Отменить запись» / «Отменить инвентаризацию», ссылок исправления в `ReceivingBlock` (проп `locked?`); `<StockMonthBlock ctx doc state/>` (testid `stock-month-closed`) — полоса и просьба; учредителю «Открыть для правки». С утверждённой просьбой кнопки возвращаются.
- Ревью 04 — пять условий сделаны: `getValuationPrices(tx, {productIds, at}) → Map` (`@/domain/purchasing/prices`, один запрос); `InventoryResult.soldValue` → `goneValue`; `MarketPoint.canCompare`; `balances` и `/p/stock` скрывают учёт по `isBookHidden` каждой точки; «Ревизия № N».
- e2e `stock-month.spec.ts` (phone): закрыть → кнопок нет → просьба → «Разрешить» → отмена проходит; «Сравнить с выручкой» у админа за Маркет.

## Условия из ревью таска 14 — для таска 16 (входят в его работу: те же колонки и запросы журнала закупок; зона 16 расширяется на `payables/debts/purchasePayment.ts`, `debts/commands.ts`, `ui/debts/PurchasePaymentBlock.tsx`)

- **16 (деньги, риск):** метка «Требуется сверка» (`purchasePayment.ts:27,33-35`) сравнивает итог с итогом на момент *самой ранней* положительной оплаты за всю жизнь закупки. Оплату отменили, закупку исправили, оплатили заново полностью — оплачено = итог, а метка стоит навсегда и не снимается. Сравнивать с итогом на момент оплаты, которая сейчас лежит на накладной (чистая сумма распределений > 0), а не отменённой. Тест: отмена → исправление → новая полная оплата → метки нет.
- **16 (права, риск):** `getPurchasePayment` (`purchasePayment.ts:61-62`) отдаёт NOT_FOUND до проверки права: роль без денег товара по id отличает закупку (FORBIDDEN) от прочего (NOT_FOUND). Такой роли — один ответ на любой id. Тест.
- **16 (деньги, старый код, проверить):** `recordSupplierInvoice` (`debts/internal.ts:53`) кладёт сумму бумажной накладной на накладную последней ревизии, у которой накладная есть, даже если её уже развернули переводом закупки на «Подотчёт»; поправка «бумага − 0» воскрешает долг, журнал показывает подотчёт с остатком 0, книга — открытый долг. Сначала тест: воспроизводится ли (возможно, `receiving/invoice.ts` это отсекает). Воспроизводится — поправка пишется только на накладную текущей ревизии и только у закупки «Долг». Не воспроизводится — одна строка в отчёте: чем отсекается.
- **16 (craft):** ключ повтора в `setInvoiceDueDate` брать функцией, которой его строит `addEntry`, а не собирать руками `correction:due_date:${key}:1`.
- **16 (craft):** `my_purchases` не считает LATERAL `purchasePaymentSql` — денег в его строке нет, а флаг «Требуется сверка» ему не нужен.
- **16 (craft):** `PurchasePaymentBlock` передаёт `invoiceDate` в `DueDateControl` (без неё лист не проверяет «срок раньше накладной» на экране); двойная проверка `!p` убирается.

## Починка таска 12 после ревью (ждёт места; коммит 1a748cf уже в истории, R31 закрывается этой починкой)

- **Причины в окне пересчёта** (оба ревьюера; spec решение 3, строка «Причина обязательна»): `assertReasonsComplete` (`receiving/reasons.ts:61`) пропускает проверку причин в окне для всех, в том числе для учредителя, которому маска не действует; решение через `onAction` тревоги проходит без причин. Пропускать только строки, замаскированные для того, кто решает: у учредителя проверка действует всегда. Тест: учредитель решает в окне без причин → VALIDATION `receiving.err.reasonsMissing`; с причинами — проходит.
- **Комментарий стирается** (`reasons.ts:47`): пустое поле молча возвращает прежний текст, после смены «Другое» на другую причину старый комментарий остаётся в карточке и отчёте. Комментарий берётся из ввода как есть; нет «Другое» среди причин — комментарий пуст. Тест.
- **Выборка недостачи не растёт** (`purchasing/shortfall.ts:15-21`): `previousShortfall` перебирает события `receipt_shortfall` всех задач по полю JSON; ограничить задачами раскладки этого документа. Тест на число строк или план запроса не нужен — достаточно, чтобы чужие задачи в выборку не попадали (тест с двумя документами).
- **Тесты без правки кода** (риск): «куплено 60, принято 58, закупку исправили на 58 → осталось 42, а не 44» (путь `purchases.ts` `recomputeForIncoming` → `reconcile`); «принято больше купленного → `short_qty` = 0, осталось ≥ 0».
- Каждый тест — краснеет без правки (мутация), кроме двух последних (там код верен: сломай шаг — тест краснеет).

## Из таска 15 — «Вставить из таблицы»

- `src/domain/purchasing/paste.ts` — чистый файл (браузер импортирует его, как `purchasing/warnings`; строку в CLAUDE.md «Соглашения кода» допишет приёмка): `parsePaste(text, products, {room, currencySymbol?}) → {rows: PasteRow[], headerSkipped, overflow}`, `pasteLine(row, product) → {qtyText, qty, price, errors}`, `matchProduct(name, products) → PasteMatch` (`found | check` с товаром, `choose` с кандидатами, `notFound`), `PASTE_CANDIDATES = 5`. Деньги — `toKopecks` из `@/domain/bank/parse1c`.
- Экран: `<PasteSheet open onClose products room currencySymbol onAdd(PastedLine[])/>` (`src/app/p/purchase/PasteSheet.tsx`), кнопка только от `lg:`; в `PurchaseFlow` строки добавляет `addPasted` через `newLine`, отправка прежняя — `sendPurchase` (e2e видит один `POST /api/purchases`).
- Тексты `purchasing.ui.paste.*`; экскурсия `help.pur_home|pur_order.label|btn.pasteTable|pasteParse|pasteAdd|pasteSkip|pasteUnskip`.
- Расхождение со spec: файл разбора — в `purchasing/` (так в таске), spec называла `src/app/p/purchase/`.

## Условие из ревью таска 15 — для таска 17 (входит в его работу: разбор денег в браузере)

- **17 (craft):** `purchasing/paste.ts` берёт `toKopecks` из `bank/parse1c.ts` — файла разбора выписки 1С. Чистота держится на том, что в `parse1c.ts` никто не добавит серверный импорт; ни линт, ни тест это не стерегут. Разбор рублей — в чистый общий файл (рядом с `catalog/units` или в `platform`, с тестом); `parse1c.ts`, `paste.ts`, `payroll/official` и новый разбор CSV 17 берут его оттуда. Если в `src/boundaries.test.ts` есть место для правила «чистые файлы браузера не тянут `@/db` / `pg`» — добавить проверку этого файла.

## Починка таска 15 после ревью (сделано, fd7011c: `formPrice(line, previous)` в `paste.ts`, поле `pricePasted` у `PasteLine`/`PastedLine`; ключ `purchasing.ui.paste.headerSkipped`; комментарий причины — только при «Другое»)

- **Деньги (craft, риск):** строка с ошибкой цены (`pasteLine` → `price: null`, например «12,345») в `addPasted` (`PurchaseFlow.tsx`) получает цену из `priceFor` — прошлую цену поставщика; красная строка видна только в листе, в форме у строки правдоподобная чужая цена. Строка с ошибкой цены приходит в форму с пустой ценой (её ловит проверка формы, как неверное количество); подстановка из `priceFor` — только когда цены во вставке не было совсем. Тест (вынести решение «какую цену дать строке» в чистую функцию `paste.ts` и проверить там) — красный без правки.
- **Craft:** первая строка данных с нечисловым количеством и без цены молча считается заголовком (`paste.ts:86`), экран признак `headerSkipped` не показывает. Показывать в листе «Первая строка — заголовок, пропущена» (ключ `purchasing.ui.paste.headerSkipped`, ru/uz).

## Из таска 16 — отчёт за период (итог)

- Отчёт `period_summary` (`REPORT_IDS`, `REPORTS`): группа «Деньги», `adminOnly`, фильтры — обязательный период и точка; строки точек, «Без точки», итог сети из `query.totals`; колонки `moneyIn|moneyOut|turnover|netFlow|reportsSubmitted|reportsPartial|reportsMissing` (итог дня Маркета считается сданным), закупка — в строке склада.
- `ReportDefinition.periodPresets?: true` → `ReportMeta`; `previousWeek(today)` / `previousMonth(today) → {from, to}` — `platform/businessDay.ts`; `<PeriodPresets now filterId/>` (`src/ui/table`, testid `preset-prev-week|preset-prev-month`, `aria-current`); `DataTable` на странице отчёта — `key` по строке фильтров; экскурсия `help.net_reports.label|btn.prev-week|prev-month`.
- **Для 18:** `externalFlowSql(flowExpr): SQL` — `@/domain/money`: настоящий приход или уход денег (без перемещений).
- `purchaseSumSql(alias = 'd')` — `reports/defs/purchases.ts` (алиасы `psum_`); `purchasesBase(args, s, { payment })`; `POINT_TYPES` экспортируется из `@/domain/cash`.
- `entryDedupeKey({kind, sourceKind, sourceId, revision?})` — `payables/debts/ledger.ts` (его зовут `addEntry` и `setInvoiceDueDate`); `PurchasePayment.invoiceDate`.
- Условия ревью 14 — все шесть. №3 **воспроизвелось** на старом коде: развёрнутый долг воскресал (21 000 в тесте) — `recordSupplierInvoice` больше не пишет поправку закупке «Подотчёт» и развёрнутой накладной. В отчёт приёмки: дефект прежнего круга, найден и исправлен.
- e2e `period-summary.spec.ts` (phone, desktop), доказан мутацией.

## Найдено сборкой — для таска 21 (дёшево, входит в его работу; дефект прежнего круга)

- **21 (тексты):** отчёт `pluses_minuses` показывает колонку и фильтр `source` через `enumKey: 'reports.source'`, а в `messages/*/reports.json` у `source` есть только `documents` и `money` (журнал). На экране и в логе — MISSING_MESSAGE (`reports.source.receipt` и другие из `PM_SOURCES`). Добавить ru/uz подписи для всех значений `PM_SOURCES` (лучше отдельным `enumKey`, чтобы не смешивать с источниками журнала); строка в отчёте приёмки: дефект прежнего круга.

## Починка таска 05 после ревью (сделано, 4567169: `closeStockMonth` → CONFLICT `movement.stockMonth.err.recountOpen` при открытом окне — `recountWindowFor` + `isRecountWindowOpen` из `receiving`; «Исправить приёмку» — по месяцу приёмки через `stockEditView(receiptId)`; `kind: 'day'` в `assertClosedEditPermit`)

- **Целостность (риск):** учредитель может закрыть месяц сразу после конца, пока у приёмки последнего дня открыто окно пересчёта; слепой пересчёт получает CONFLICT `ledger.err.monthClosed`, а передать разрешение нечем (`recountSchema` без `closedEditId`) — приёмщик застревает. `closeStockMonth` отказывает (CONFLICT `movement.stockMonth.err.recountOpen`, текст ru/uz), пока у приёмок этого месяца открыто окно пересчёта (`recountWindowFor` / правило окна — функцией владельца, без копии). Тест.
- **Spec 6.7:** `ReceivingBlock` (`doc/[id]/ReceivingBlock.tsx:32`) берёт признак «месяц закрыт» у документа карточки, а не у приёмки, которую правит ссылка «Исправить приёмку»: отгрузка в закрытом октябре, приёмка в открытом ноябре — ссылка спрятана зря; на карточке закупки ссылка видна у приёмки закрытого месяца. Признак — у самой приёмки (`receiptId`, `stockMonthLockOf`).
- **Структурно (риск):** `assertClosedEditPermit` (`money/closedEdit.ts:92`) не передаёт `kind: 'day'` в `checkClosedEditPermit` — сейчас ключи не совпадают, но будущий вид с совпадающими ключами станет взаимозаменяемым. Передать `kind: 'day'`.
- **Craft:** тест `movement/inventory-blind.test.ts:61` называется «админу и закупщику — с цифрами», а ждёт у закупщика пустые ячейки — переименовать.

## Из таска 06 — производство (передача 1, предварительно)

- Миграция `0049` (`recipes`, `recipe_lines`; схема `src/db/schema/production.ts`).
- `@/domain/production`: `listRecipes(ctx, {activeOnly?})`, `getRecipe(ctx, {id})` (право `recipe.view`; `estUnitCost` только при `seesMoney`), `saveRecipe(ctx, RecipeInput) → {id}`, `setRecipeActive(ctx, {id, active})` (право `recipe.manage` — учредитель); `recordProduction(ctx, ProductionInput) → PostedResult` (снимок `production` в событии `created`: рецепт, норма, признак неполной себестоимости); `getProductionSummary` → `CuttingSummary | ProductionRunSummary` (по `kind`); `closeCuttingAlert`.
- Права: `production.create` (приёмщик цеха, своя точка; мясной цех — FORBIDDEN), `recipe.view`, `recipe.manage`. `RECENT_CANCEL_TYPES` += `production`; `ChangeEntry` вид `'recipe'`.
- `@/domain/movement` отдаёт `pointOf`, `pointOfType`, `replayPosted`, `overdraftRefusal`, `afterDecrease`, `activeWorkers`, `loadProducts`, `isBookHidden` (условие ревью 03 №3); `movement` ↔ `production` импортируют друг друга через `index.ts`.
- Тестовый мир: `addProductionCex(w) → {loc, ctx, workerId}` (логин `pcex`) — `src/testkit/productionWorld.ts`.
- Условия ревью 03: №3, №5, №7 сделаны; ревью 01 — проверка вида цеха при создании выпуска сделана.


### Таск 06, передача 2 (предварительно)

- Экраны `/a/directory/recipes` (учредитель), `/l/recipes` (цех смотрит), `/l/production` (норма × выход, факт правится); `<ProductionBlock ctx doc/>` (testid `production-summary`) строкой в `doc/[id]/page.tsx`; пункты меню `wh_production`, `wh_recipes`, вкладка `recipes` готовы; `OPERATION_HELP` `/l/production`, `help.op_production` (условие ревью 01).
- Отчёт `production` (строка на цех, 11 колонок, учредитель и гл. бухгалтер, пустая область — 0 строк): `productionReportSql(filters, tz, plusesMinusesSql)` — `@/domain/production`; `fromLocationSql(alias)` — `ledger/access.ts`; `cuttingReportSql` += колонка `location_id`.
- Третий контекст: условия ревью 03 №1, №2, №4, №6, e2e, полный набор.

## Починка долгов поставщикам после ревью 16 (сделано, 75ef4aa; дефекты прежнего круга — в отчёт)

- **Деньги (риск, старый код):** у заказа поставщику цены не обязательны (`purchasing/schema.ts:31-33`). У заказа «Долг» без цен сумма ревизии 0 → `recordPurchaseDebt` не заводит накладную → на шаге накладной `recordSupplierInvoice` (`debts/internal.ts:29,65`) не находит её (`!head`) или находит только развёрнутую и выходит. Бумажная сумма долга не создаёт — долга поставщику по такому заказу нет никогда. У закупки «Долг» с внесённой бумажной суммой долг = бумажной сумме и при нулевой сумме ревизии: накладная текущей ревизии заводится на бумажную сумму. Тест «заказ Долг без цен + бумажная сумма → долг = бумажной сумме».
- **Деньги (риск, старый код):** учредитель исправляет заказ «Долг» после приёмки с накладной — бумажная сумма теряется: она лежит поправкой (`receipt`) на накладной прошлой ревизии, `reverseBySource` (`debts/ledger.ts:167`) разворачивает её вместе с суммой, новая накладная заводится по сумме строк; переносится только срок (`carriedDueDate`, `internal.ts:34`). Бумажная сумма (последняя поправка `receipt`) переходит на накладную новой ревизии так же, как срок. Тест.
- **Craft (ревью main 16):** `isReversed` (`debts/internal.ts`) вручную повторяет формат `source_id = 'reverse:<id>'` из `reverseBySource`; ключ разворота строит одна функция в `debts/ledger.ts`, её зовут обе стороны.
- **Структурно (риск):** `period_summary.ts:52` берёт статусы отчётов дня прямым `r.status IN (…)` — звать `reportStatusSql('r')` владельца.

## Из таска 08 — отгрузка покупателю (итог)

- `@/domain/sales`: `createSale(ctx, {idempotencyKey, customerId, lines, carrierText?, note?, overdraftConfirmed, clientCreatedAt}) → {documentId, number}`; `acceptSale(ctx, {…, expectedRevision, acceptedOn, lines, photoFileId}) → {revision}` (`reviseDocument` с `kind: 'acceptance'`); `correctSale(ctx, {…, reason, closedEditId?})`; `cancelSale(ctx, {documentId, reason, closedEditId?})`; `getSale(ctx, {documentId}) → SaleView`; `saleSourceOf(ctx)`.
- **Для 09 (долг покупателя):** `recordSaleDebt(tx, ctx, {documentId, revision, customerId, amountDelta, businessDate, dedupeKey?})` — первая запись `shipment` (срок = дата приёмки + срок оплаты покупателя), дальше `correction` без срока, у отмены ключ `sale:<doc>:cancelled`; `saleDebtOf(tx, docId)`, `lockCustomer`, `plusDays`, `saleTotal`.
- Права `sale.create`, `sale.accept` (приёмщик склада и управляющий; тип точки сверяет команда), `sale.correct` и `sales.debts.view` (гл. бухгалтер); `sales.debt.adjust` добавит 09.
- Ledger: `DocumentDraft.customerId`, `MOVEMENT_RULE.sale = -1`, `sale` в `FROM_IS_LOCATION`; `REVISED_SQL` считает ревизию 2 у `sale` приёмкой; `location_daily`: `sale` — в «Отгружено». Миграции нет (`number_sale`, `documents.customer_id` — с таска 07).
- Источник задач `sales.await_acceptance` (пространство `location`); `listCustomers` открыт складу и Маркету (только действующие). `movement/index.ts` += `docLines`.
- Условия ревью 07 для 08 — все четыре сделаны.
- Экраны: `/l/sale` (раздел `op_sale`; покупатель — `<select>` из `listCustomers`, как «Куда» на `/l/ship`), `/l/sale/[id]/accept`; actions `createSaleAction`, `acceptSaleAction`, `cancelSaleAction` (`src/app/l/sale/actions.ts`; при отмене `closedEditId` из `approvedStockEdit`).
- `<SaleBlock ctx doc locked/>` строкой в `doc/[id]/page.tsx` (testid `sale-block`, `sale-debt`); `CancelKind` += `'sale'` («Отменить отгрузку»).
- `POINT_OPERATIONS.warehouse` и `.market` += `SALE` (`sales.op.sale`, последним); плитка `ship` склада — лист «Отгрузка в точку» / «Покупателю»; в листе Маркета «Покупателю» третьим. `OPERATION_HELP` += `['/l/sale','op_sale']`; `help.op_sale` — what, hint, `label|btn` для `accept-sale` и `sale`.
- Нет: экрана «Исправить» отгрузку покупателю (`correctSale` только в домене); печати и xlsx в SaleBlock (решение 20, R23 — таск 09).
- Коммит 6e862f3.

## Условия из ревью таска 08 — для таска 09 (обязательны, тот же модуль `sales`)

1. **Риск, остаток:** `correctSale` (`sales/sale.ts:180-183`) может увеличить принятое (до отгруженного) — это уменьшение остатка источника без предупреждения о перерасходе и без `afterDecrease`. Исправление, которое увеличивает принятое, даёт то же предупреждение о перерасходе, что `createSale` (остаток читается до блокировки, `overdraftRefusal`, подтверждение), и зовёт `afterDecrease`. Тест: принято 6 из 10, остаток продали в ноль, исправление на 10 → предупреждение; с подтверждением — проходит и ставит задачу минимума.
2. **Риск, срок долга:** `sales/debts.ts:32-37` — вид записи выбирается по наличию прежней записи. Приёмка «принято 0» записи не пишет, и первое ненулевое исправление становится `shipment` со сроком от даты исправления. Срок позиции отгрузки — всегда `acceptedOn` + дни оплаты покупателя (решение 16). Тест.
3. **Craft, фото:** `ownedPhoto` (`sale.ts:123-124`) — копия общего правила `photosOwned` (`movement/common.ts:60-64`, проверяет только автора). Брать `photosOwned` через `@/domain/movement`; проверку назначения `invoice` не добавлять — правило одно с приёмкой поставщика, прежнее поведение не меняем (уточнено ревью 06; в concerns: назначение фото не проверяется ни у одной приёмки). Тест: чужой файл → отказ.
4. **Spec, экран «Исправить»:** в `SaleBlock` нет «Исправить», `correctSale` с экрана недостижим. Добавить экран исправления отгрузки покупателю (`/doc/[id]/correct` для `sale` или свой) и открыть гл. бухгалтеру карточку `sale` (`canSee` / `doc/[id]/page.tsx:46` даёт ему NoAccess, хотя `sale.correct` у него есть). Ввод «Принято» — китовый `QtyInput` (в `AcceptForm.tsx:51` сейчас сырой input с `parseDecimal`) — и в приёмке, и в исправлении.
5. **Craft:** `listCustomers` для точки-источника отдаёт полный `Customer` с реквизитами (`customers.ts:67-72`), страница режет до имени — отдавать из домена `SaleCustomerOption` (id и имя).
- В concerns (не условия): покупатель на `/l/sale` выбирается `<select>`, а не `Sheet` (решение 19) — принятое отклонение по образцу «Куда» на `/l/ship`; «принятую отменяет только учредитель» — `role === 'admin'` мимо `can()` (`sale.ts:198`, `saleView.ts:61`), правило совпадает со spec; исключения «автор отгрузки не принимает сам» нет — решения 15 и 18 его не требуют (приёмку за покупателя вносит сотрудник точки-источника).

## Из таска 19 — PDF-вложения (итог, fb81a51)

- `storePhotoInTx(tx, ctx, input, { allowPdf? })` — PDF только по явному флагу вызывающего (и у `hr_document`); закупка флаг не передаёт → `files.badType`. `storePhoto` сам разрешает PDF для `PDF_PHOTO_PURPOSES = ['z_report', 'receipt']` (`files.badTypeOrPdf`).
- Чистый `src/domain/files/types.ts`: `MAX_PHOTO_BYTES`, `PDF_PHOTO_PURPOSES`, `FileKind` — можно в браузер. `fileKindsOf(tx, ids)` — `@/domain/files`. `DailyReportCard.fileKinds`.
- `deleteOrphanPhotos` больше не стирает фото Z и чеков сданных смен (проверка `z_reports`, `shift_lines`, `money_doc_photos`) — дефект прежнего круга, в отчёт.
- `PhotoSlot` (смена `/l/report` и расход `/cash`): «Выбрать PDF», testid `pdf-<purpose>`, `attached-<purpose>`; карточка отчёта дня — `z-pdf`, `receipt-file` (`data-kind`). e2e `shift-pdf.spec.ts` (онлайн и офлайн-очередь).
- **Для 23:** `readPhoto` и путь `hr_document` не менялись. `/api/photos` читает тело `formData()` без `readBodyUpTo` — старое нарушение CLAUDE.md; условие для 23 (платформа файлов), если зона позволяет, иначе — в отчёт.

## Починка таска 06 после ревью (сделано, вошло в b73aa09)

1. **Блокирует (ревью main):** экраны выпуска и рецепта отбрасывают выбранную упаковку — `QtyInput` даёт выбрать «мешок 50 кг», в команду уходит только число: `ProductionForm.tsx:33,68`, `RecipesEditor.tsx:79-80`. В журнал (только на вставку) и в рецепт пишется 1 кг вместо 50. Передавать `unit` и переводить на сервере через `toBaseQty` (как `StockOpForm` → `baseQty`), тест на перевод. У разделки (`CuttingForm.tsx:34,57`, таск 03 — уже в истории) тот же дефект — чинить тем же приёмом, в отчёт как дефект 03.
2. **Риск + Craft:** `run.ts:15-17,29-40,48` — `outputQty` и каждая строка расхода проходят `qtyError(qty, baseUnit)` до записи (шт — целое, не больше 3 знаков); себестоимость — от того же количества, что ляжет в строку. Тест: 2,5 шт выпуска → VALIDATION; `outputQty` 0,0004 → VALIDATION.
3. **Риск + Craft, слепой подсчёт:** `production/reportSql.ts:71`, `defs/production.ts:44` — «Остаток на конец» цеха без `isBookHidden`. У цеха в `counting` `closing_value` пустой на экране, в итоге и в xlsx, как `hiddenLocations` в `balances`. Тест.
4. **Риск:** `recipes.ts:176-178` `activeRecipeOf` — шапку читать `FOR SHARE` (или шапку со строками одним запросом), чтобы снимок в `created` не смешал старый выход с новыми строками.
5. **Риск, тесты:** «правка рецепта после выпуска не меняет карточку выпуска (норма из снимка)» и «чужой автор с тем же ключом — CONFLICT» для `recordProduction`.
6. **Craft:** `run.ts:5` — `catchFailure` из `@/domain/ledger` (index), не из `ledger/failure`.
- Принято, не чинить: правка рецепта — «кто последний, тот и прав», как у прочих справочников (строка R09 в «Решениях за пользователя» spec); кнопка «Добавить сырьё» (решения 9, 10) — общая «+ Товар» из `LinesField`, как у разделки в 03; условие 03 №1 — Σ частей отличается от стоимости сырья не больше чем на 0,5 коп. при самой лёгкой части ≤ 1 кг (цена — целые копейки за кг), закреплено тестом; тест №6 зовёт внутреннюю `openBatchRows`.

## Из таска 09 — долг покупателя (передача 1, предварительно)

- `@/domain/sales`: `addCustomerDebtAdjustment(ctx, {idempotencyKey, customerId, amountDelta≠0, businessDate≤сегодня, reason≥3}) → {id}` (право `sales.debt.adjust` — учредитель); `getCustomerDebt(ctx, {customerId}) → CustomerDebt` (`balance`, `overdue`, `advance`, `positions`, `history`, `canAdjust`); `listCustomerDebtTotals(ctx)`; `listCustomerOptions(ctx) → SaleCustomerOption[]`; `customerDebtsSql({customerId?, today})` (алиасы `cd_`, `CustomerDebtRow`); `acceptedOnOf(tx, docId)`. `listCustomers` — снова только `sales.customers.manage`.
- **Для 17/18 (банк):** `applyCustomerBankPayment(tx, ctx, {lineId, customerId, amount, businessDate})` — запись `payment` с ключом `bank_line:<lineId>`, повтор ничего не пишет; звать при проведении `salom_payment` датой строки выписки (путь банка — во втором контексте 09).
- `recordSaleDebt` требует `acceptedOn` (срок от него). `@/domain/movement` экспортирует `photosOwned`. `sales/customers.ts` берёт `@/domain/bank/access` напрямую (индекс банка дал бы цикл sales ↔ bank).
- Условия ревью 08: №2, №3, №5 сделаны; №1, №4 — во втором контексте; условие ревью 07 для 09 (`help.net_customers` deactivate, «Маркет» в hint) — во втором контексте.

## Из таска 22 — налоги с ФОТ (итог, 1741fef)

- `@/domain/payroll`: `officialTaxAccruedSql(): SQL` — `(legal_entity_id, month, ndfl, contributions)` по строкам действующего файла ИП (алиасы `ot_`); `latestOfficialFileSql(rowAlias)` — единственное правило «действующий файл месяца» (на нём ведомость и реестр `official_pay_register`).
- Отчёт `payroll_taxes` (группа «Зарплата»; учредитель, гл. бухгалтер, бух. по ИП; область `moneyReportScope`): ИП, месяц («11.2026»), НДФЛ, взносы, начислено, уплачено (движения `tax_payroll`, ключ `reports.col.taxPaid`), остаток к уплате нарастающим итогом; фильтр `ip` — id или часть названия.
- Вкладка `taxes` в `OFFICIAL_TABS` (`/ip/payroll`); ключи `payroll.official.tabs.taxes`, `payroll.official.taxes.hint`, `help.ip_payroll.label|btn.taxes`; дополнен `help.net_reports.what`.
- Найдено попутно (дефект прежнего круга): `payroll_fot` суммирует все файлы 1С месяца — после замены файла суммы удваиваются; на ревью.

## Починка таска 19 после ревью (сделано, вошло в fb81a51) + починка 22 (payroll_fot — 8e22431)

1. **Блокирует (риск):** назначение `receipt` общее у чека смены и закупки. PDF, загруженный `POST /api/photos` с `receipt`, по id ложится в закупку (`/api/purchases` фото с настоящим id мимо замены `local:` — `with-photos.ts:31-32`; исправление `/p/actions.ts:97` → `correctPurchase` → `photosOwned` — `purchases.ts:29-35`) и навсегда остаётся в `document_photos`. Закупка принимает только картинки (`files.mime` image/*) — либо у чека смены и расхода своё назначение. Тест: PDF из `/api/photos` с `receipt` → `submitPurchase` и `correctPurchase` с его id → VALIDATION. То же касается приёмок (`movement/common.ts:60-64 photosOwned`, `sales/sale.ts`): где карточка рисует `<img>`, файл по id — только картинка.
2. **Риск, безопасность:** `src/app/api/files/[id]/route.ts:27` — не-кадровый PDF отдаётся без `Content-Disposition` и без песочницы (JS в PDF исполняет просмотрщик на домене приложения). Любой не-картинке — `Content-Disposition: attachment` или вкладка с `Content-Security-Policy: sandbox`; проверить e2e (ссылки «PDF»/«Чек» на карточке по-прежнему открывают файл).
3. **Spec (main):** `photos.ts:101 mayRead` — файл Z и чека смены открывают только учредитель и загрузивший; гл. бухгалтер (`cash.report.check`), менеджер кассы и управляющий получают 403 по «PDF»/«Чек». Пускать к файлам Z и строк смены всех, кому `cash` открывает отчёт дня; правило держит владелец `cash` (как `canSeeRequestFile` у payables). Тест на гл. бухгалтера.
4. **Риск:** `deleteOrphanPhotos` (`photos.ts:164-176`) не считает живыми ссылки из черновиков смен (`shift_drafts.payload`) — файл черновика старше суток стирается, сдача падает `cash.err.photoUnknown`. Ссылки из черновиков — живые (или возраст от `updated_at` черновика). Тест.
5. **Починка 22 (дефект прежнего круга, ba60cef):** `reports/defs/payroll_fot.ts:17-18` суммирует все файлы 1С месяца — после замены файла «на карту», НДФЛ и взносы удваиваются. Фильтр `latestOfficialFileSql`; тест «замена файла не удваивает суммы». Отдельный коммит `fix:`.
- Принято (не чинить): «Уплачено» — только вид `tax_payroll`, расход со статьёй налога не уплата (решение R52 в spec); фильтр `ip` у `payroll_taxes` — id или часть названия; подписи «Фото больше 10 МБ» и «Снимок сохранён в телефоне» и для PDF.
- В отчёт (дефекты прежнего круга): `deleteOrphanPhotos` стирал Z и чеки сданных смен через сутки (починено в 19); карточка денежного документа не показывает фото — PDF чека из `/cash` не виден; `/api/photos` без `readBodyUpTo`.

## Из таска 21 — распределение прибыли (передача 1, предварительно)

- Миграция 0050: `founder_shares` (только на вставку, триггер `erp_append_only` в том же файле), `money_docs.profit_month`. Право `founder.shares.manage` — учредитель.
- `@/domain/money`: `setFounderShares(ctx, {idempotencyKey, fromMonth, shares:{userId,pct}[]})`; внутренняя `founderSharesFor(tx, month)`; чистая `splitProfit(profit, weights)`, `SHARE_BP_TOTAL`; `createFounderPayout` принимает `profitMonth` (без него — прошлый месяц); `MoneyDocDraft.profitMonth`.
- `@/domain/reports`: `getProfitDistribution(ctx, {month})` (прибыль, метка «доли не заданы», с какого месяца доли, строки: доля %, сумма, выплачено, осталось; учредитель и гл. бухгалтер), `monthPeriod(month)`; `pnlTotal(ctx, period)` — итог ОПиУ сети, тот же, что у `pnl` без фильтра точки.
- **Решение (условие ревью 03):** итог сети ОПиУ считает «Продукты» только по приёмкам закупок; приёмки перемещений склад/цех → точка и возвраты — расход точки, но не сети. Строки точек и итог с выбранной точкой не меняются. `pnlTotal` округляет до целых копеек.
- Второй контекст: вкладка «Прибыль», «За месяц» в выплате, экскурсия, e2e; тест «товар один раз» на путях склад → ресторан и цех → ресторан; подписи `reports.source.*`; четыре условия ревью 20.

## Из починки таска 06 (итог, b73aa09)

- `ProductionInput.outputUnit?`, `RecipeInput.outputUnit?`, `RecipeLineInput.unit?` (null, базовая единица или имя упаковки); рецепт хранит количества в базовой единице; перевод — `baseQty` (`@/domain/movement`, toBaseQty + qtyError).
- `productionReportSql(filters, tz, plusesMinuses, hiddenLocationIds = [])` — остаток цеха в `counting` пуст в строке, итоге и xlsx.
- `activeRecipeOf` — шапка `FOR SHARE`. Разделка (03) упаковок не показывает (`toCuttingProduct`) — дефекта у неё нет, закреплено тестом `l/cutting/model.test.ts`.
- Количество с лишними знаками (1,0004 кг) округляется до 3 знаков общим правилом `baseQty`, как у операций точки.

## Из таска 09 — передача 2 (предварительно)

- `correctSale(ctx, {…, overdraftConfirmed?})` — увеличение принятого: `movement.ship.overdraft` + `afterDecrease`.
- **Для 17/18 (банк):** `DecisionLinks.customerId`; `classifyLine`: входящая строка с ИНН действующего покупателя → «Предложено», `salom_payment`, `customerId`; правило `salom_payment` проводит только с покупателем, иначе «Разобрать». `decideBankLine` принимает `links.customerId`; `applyDecision`: `salom_payment` без покупателя → VALIDATION `bank.err.customerRequired`, с покупателем → `applyCustomerBankPayment` датой строки. `@/domain/sales` → `customerIdByInn(tx, inn)`.
- Отчёт `customer_debts`: фильтры `search`, `withClosed` («Показывать погашенные», по умолчанию нет — движок не учитывает `default` у флага), `overdue`; итоги `amount`, `paid`, `remaining`; аванс — строка `debtKind: 'advance'`. Подпись `salom_payment` — «Оплата от покупателя».
- Покупатель на экране разноса — `<select>` (решение 17 говорит `Sheet`), по образцу «Сотрудник».

## Из таска 21 — передача 2 (предварительно)

- Кит: `src/ui/kit/PillLink` — `PillLink({ current?, anchorable?, ...Link props })` (с `anchorable` — `rounded-full`, экскурсия ставит `data-tour`); `PeriodPresetLinks` на нём (условие ревью 20).
- `PointForecastBlock({ ctx, locationId, forecast: Result<PointForecast> })` (прогноз грузит `PlannedTab`), отдельно `ForecastView`; «Общесетевые» (`planned-network`) — по `forecast.network` на 7 / 14 / 30.
- `/a/money/flow?tab=profit&month=YYYY-MM`, `setSharesAction`, «За месяц» (`profitMonth`) в `PayoutForm`.
- `pluses_minuses` — подписи источника из `reports.pmSource` (дефект прежнего круга, в отчёт).
- Итог сети ОПиУ теперь считает товар один раз — меняется число существующего отчёта (в отчёт приёмки).

## Условие из ревью таска 09 — для таска 18 (банк, тот же `decide`)

- Оплата покупателя (`sales/debts.ts:60-66`, вызов `bank/lines.ts:124-127`) пишется ключом `bank_line:<lineId>`, ревизия 1, без разворота. Задвоения сейчас нет: проведённая входящая строка окончательна. Если 18 добавляет путь, который снова открывает проведённую входящую строку (снятие решения, «Уже учтён в ERP» поверх проведённой и т. п.), оплата покупателя обязана разворачиваться обратной записью (как `reverseMoneyMovements` в `writeDecision`) и знать ревизию решения. Если такого пути нет — тест «проведённая входящая строка `salom_payment` снова не открывается».

## Из починки таска 19 (итог, fb81a51)

- `@/domain/files`: `ownImages(tx, ctx, ids, purposes?)` → `{id, purpose}[] | null` — единственное правило «файл по id в документе товара»: свои загрузки и только картинки (его зовут `purchasing.photosOwned`, `movement.photosOwned`, `receiving.ownPhotos`).
- `@/domain/cash`: `canSeeShiftFile(ctx, fileId)` (файлы Z, строк смены и черновиков открывают все, кому открыт отчёт дня), `shiftFileRefSql(fileIdExpr)` (алиасы `sf_`) — `files.mayRead` и `deleteOrphanPhotos` зовут их.
- **Для 23:** `/api/files/[id]` отдаёт всё, кроме картинки, `attachment; filename="<id>.pdf"`; заголовки — `fileHeaders` (`api/files/[id]/headers.ts`). Цикл через индексы вырос: files → cash, receiving → files, movement/common → files.

## Из таска 09 (итог, e324fd0)

- `saleInvoiceXlsx(ctx, {documentId, locale})`, `saleInvoiceColumns(withMoney)` / `SALE_INVOICE_COLUMNS`; `/doc/[id]/print` и `GET /doc/[id]/xlsx` — только `sale`. `SaleQtyLine.unit?` (сервер переводит `baseQty`), `SaleLine.packUnits|hasPieces`.
- `canSee(actor, doc)` требует `doc.type`; `sale` видит и `sale.correct` (гл. бухгалтер). Экшены `correctSaleAction`, `addCustomerDebtAdjustmentAction`.
- В concerns: e2e `customer-debts` только на desktop (решение 22 просит phone); колонка «Позиция» (`debtKind`) сверх решения 22 — строка аванса; `plusDays` — шестая копия «дата + n дней»; `safe()`/`FORMULA_START` скопированы из payroll; новый цикл модулей sales ↔ bank (`sales/customers.ts` → `bank/access`) — вписать в CLAUDE.md; `SaleCorrectForm` берёт компоненты из `@/app/l/_ship` и `l/sale/TakenLine`; защита от формул только в накладной, не в общем экспорте отчётов (ExcelJS пишет строки текстом).

## Починка 19-2 после перепроверки рисков (сделано, 4df1a44)

- **Риск (низкий, новый путь «ссылка даёт право читать»):** `cash/lines.ts:170-183 checkPhotoPurposes` принимает файл Z / строки смены по id с проверкой только назначения (`z_report` / `receipt`), автор не проверяется; после 19 `canSeeShiftFile` (`cash/fileAccess.ts:10-18`) открывает файл смены всем, кому открыт отчёт дня. Сценарий: управляющий вписывает в расход своей смены id фото чека закупки (назначение тоже `receipt`) — после сдачи видит цены закупки. Условие: новые файлы смены, которых не было в прежней ревизии, — только свои загрузки (как `ownImages`, но без требования картинки — PDF Z/чека разрешён). Тест: чужой файл с `receipt` в строке смены → VALIDATION; свой PDF — проходит; повтор сдачи с прежними файлами — проходит.
- В отчёт (до таска 19): денежные документы и заявки на оплату (`cash/transfers/mainCash.ts:61,93`, `payables/debts/payDoc.ts:43`, `payables/requests/commands.ts:59`) берут файл по id без проверки автора и типа; у заявки `canSeeRequestFile` открывает файл всем, кто видит заявку.


## Починка таска 21 после ревью (сделано, вошло в a29a6aa)

Блокирующее (rev-main) и условия rev-risk — одним заходом:

1. **Блок:** `src/app/a/money/flow/ProfitTab.tsx:41` → лист долей получает учредителей из строк распределения (участники прежней установки), а `setFounderShares` (`shares.ts:56`) требует ровно нынешних активных — после смены состава доли с экрана не сохраняются. Лист — по нынешним активным учредителям: проценты из действующей установки, новому учредителю — пусто. Тест: добавили учредителя → установка с экрана проходит.
2. **«Выплачено» — все выплаты месяца** (`reports/founders/profit.ts:43-51`): все `founder_payout` в `done` с этим `profit_month`; выплата человеку вне таблицы (отключённый учредитель, новый после установки) — отдельной строкой «вне долей» с суммой выплаты. Тест.
3. **Задним числом — нельзя по оплаченному месяцу** (`shares.ts:21`, `SharesSheet.tsx:22`): `fromMonth` должен быть позже последнего месяца, по которому есть `founder_payout` в `done`, иначе VALIDATION `founders.err.sharesMonthPaid`; в листе по умолчанию — просматриваемый месяц, если по нему выплат нет, иначе следующий за последним оплаченным. Тест.
4. **Без долей прошлое не переписывается молча:** пока доли не заданы — поровну между нынешними активными учредителями, и это видно на экране подписью (метка «доли не заданы» уже есть — расширить текстом «поровну между учредителями»). Решение записано в spec (R51).
5. **Общие расходы при нулевой выручке** (`defs/pnl.ts:55` + `allocateByRevenue`): итог сети (`pnlTotal`) вычитает общие расходы целиком, независимо от распределения по точкам. Тест: месяц без выручки + общий расход → прибыль сети = −расход.
6. **«Товар один раз» доказать:** тест «закупка на склад → отгрузка в ресторан»: итог сети считает товар один раз, строки точек не меняются; мутация — убрать условие `once && PURCHASE_RECEIPT` (`pnl.ts:38`) → тест краснеет.
7. **Гонка ключа** (`shares.ts:48-63`): `onConflictDoNothing` + повторное чтение → `replayed`, как в `createMoneyDoc`.
8. **Spec:** итог сети ОПиУ (`defs/pnl.ts:101`) ≠ сумме строк точек — подпись к итогу или `help` (ru/uz), объясняющая «товар считается один раз — по закупкам».
9. **Craft:** убрать неиспользуемое `PlannedCalendar.network` (`planned.ts:23,142`) и ключ `founders.ui.networkBlock`; схема месяца и `defaultProfitMonth` — одна копия из `@/domain/money/founders` (`profit.ts:15`, `profitMonth.ts:5`).

В отчёт (структурно): `PillLink anchorable` — механика экскурсии в ките; свой Intl в `profitMonth` / `ProfitTab`; триггер дописан в сгенерированную 0050 (как 0047/0048).

## Из таска 23 — передача 1 (предварительно)

- `HR_FILES_KEY` (32 байта base64; в production обязателен, вне — встроенный dev-ключ; тестовые — `vitest.config.ts`, `playwright.config.ts` вкл. `webServer.env`) → `config.hrFilesKey: Buffer`.
- Миграция **0051**: `files.encrypted boolean NOT NULL DEFAULT false`. Порядок коммитов: 0050 (21) → 0051 (23) → 0052 (17).
- `hr_document` пишется на диск зашифрованным, `readPhoto` расшифровывает; сбой — `NOT_FOUND` + лог `files.decrypt_failed`; старые `encrypted = false` читаются как есть. `encryptPlainHrFiles()` из `@/domain/files`, скрипт `npm run files:encrypt-hr`.
- `DEFAULT_TIMEZONE = 'Europe/Moscow'` в `@/domain/platform` (пока не подключён).
- Осталось второму контексту (план — `handoff-23-1.md`): R54 (пояс по умолчанию на /setup и в настройках), R55 (кнопка «Названия сети», цеха с видом, Маркет без ККТ; текст — `catalog.location.networkNames`, тест — новый `src/domain/identity/setup.test.ts`, т. к. `identity.json` и `auth.test.ts` пользователя), тексты ru/uz и экскурсия, условие `/api/photos` + `readBodyUpTo`.
- `.env.example` закрыт настройками прав — строку `HR_FILES_KEY=` пользователь впишет сам (в отчёт); строка в CLAUDE.md «Окружение» — оркестратор в фазе 8.

## Из починки 19-2 (итог, 4df1a44)

- `@/domain/files`: `ownFiles(tx, ctx, ids, purposes?) → {id, purpose, mime}[] | null` — общее правило «свои загрузки», любой вид файла; `ownImages` стоит на нём (+ только image/*).
- `cash.prepareLines(tx, ctx, args)` — добавлен `ctx`. Новый файл Z/чека, которого нет в строках смены ни в одной ревизии, — только своя загрузка, иначе VALIDATION `lines: cash.err.photoUnknown`; файлы прежних ревизий — без проверки автора.
- В отчёт (решение за пользователя): учредитель, досдающий смену с фото, загруженными управляющим и ещё не лежащими в строках смены, получит отказ — правило строгое, как у `ownImages`.
- Обнаружено прогоном: `vitest.config.ts` жёстко ставит `UPLOAD_DIR=.data/test-uploads`, общий для всех параллельных баз — `files.test.ts` (readPhoto) флакает при одновременных прогонах (повтор зелёный). В CLAUDE.md «Подводные камни» (фаза 8).
- `payroll/hardening.test.ts` красный после 23 (`HR_FILES_KEY` обязателен в production) — условие для второго контекста 23.

## Из таска 17 — банк CSV/TSV (предварительно, на ревью)

- Чистый `@/domain/platform/kopecks` — `toKopecks` (общий разбор рублей: parse1c, parseXlsx, paste, payroll/official, таблицы; `@/domain/bank` реэкспортирует) — условие ревью 15; проверка «чистые файлы не тянут серверные» — в `boundaries.test.ts`.
- Чистый `@/domain/bank/table`: `decodeTable`, `detectDelimiter`, `parseRows`, `findHeaderRow`, `suggestMapping`, `mappingComplete`, `savedMappingFor`, `readTable`, `parseTableRows`, `parseStatementTable(bytes, accountNumber, mapping) → {statement, skipped, meta}`; типы `TableMapping`, `TableMeta`, `SavedTableMapping`.
- `STATEMENT_FORMATS = ['1c','xlsx','table']`; `MAX_STATEMENT_ROWS` в `bank/types`; `uploadStatement(ctx, {…, mapping?})` (схема `TABLE_MAPPING_SCHEMA`); `listTableMappings(ctx)`; `/api/bank/statements` принимает `format=table` и `mapping` (JSON).
- Миграция **0052**: `bank_statements.table_meta jsonb` = `{encoding, delimiter, headers, mapping}` (`TABLE_META_SCHEMA`).
- Решение: чужое ИП по `accountId` (xlsx и таблица) → FORBIDDEN (по CLAUDE.md «чужое — даже по id»), а не `accountUnknown` из spec 2.5; у 1С по номеру счёта — как было.
- Побочно: у `ip_accounts` и `net_accounts` появились `btn` → экскурсия раздела стартует при первом входе.
- Фаза 8: `platform/kopecks` и `bank/table` — в список чистых файлов CLAUDE.md.

## Ревью таска 17 — main (без блокирующих; ждём risk)

- Принято решениями: FORBIDDEN по чужому `accountId` (xlsx и таблица) вместо `accountUnknown`; заголовок — сначала две совпадающие колонки; `btn` у `ip_accounts`/`net_accounts` (при зелёном `tour-coverage` в полном прогоне); `platform/kopecks`, `bank/table` — в чистые файлы CLAUDE.md (фаза 8).
- К починке до коммита (направление денег): `bank/table.ts:155` — в режиме «Сумма со знаком» скобки «(1 234,56)», хвостовой минус «1 234,56-», CR/DR молча срезаются → списание приходит поступлением. Скобки и хвостовой минус читать как минус; ячейка с неизвестными буквами → `bank.err.badRow` с номером строки; тесты на оба вида.
- Пакетом: zod-схемы `TABLE_MAPPING_SCHEMA` / `TABLE_META_SCHEMA` перенести в `table.ts`, тип `TableMapping` выводить из схемы (`read.ts:47` не тянет `upload`); `UUID_RE` → `z.uuid`.

## Починка таска 17 после ревью (сделано, вошло в cbb33de)

Блок rev-risk + условия обоих ревьюеров — одним заходом:

1. **Блок — знак суммы** (`bank/table.ts:152-159 amountOf`): `(350,00)`, `350,00-`, `–350,00` / `—350,00` → минус; буквы при сумме (`DR`, `CR`, прочее) и всё, что может нести знак и не распознано, → `null` = отказ `bank.err.badRow` с номером строки, без молчаливого среза. Тест на каждый вид; мутация.
2. **Раздельные колонки** (`table.ts:180`): минус в колонке прихода (сторно) → отказ с номером строки; в колонке расхода модуль допустим. Тест.
3. **Разряды** (`table.ts:158`): разделители групп — только группами по три цифры (`^\d{1,3}([.,  ]\d{3})+` в целой части), иначе `null` (`05.12.2026` в колонке суммы — отказ, не 5 122 026,00). Тест.
4. **Даты** (`table.ts:141,176`): в ячейке даты есть цифры, но дата не разобралась → отказ с номером строки; пропуск (`skipped`) — только строки без даты («Итого»). Формат месяц/день: если у какой-либо строки второе число > 12 — файл отклоняется понятной ошибкой (не путаем день и месяц молча). Сервер возвращает число пропущенных строк отдельно от дублей (`upload.ts:156`), экран показывает оба. Тесты.
5. **Дубль без ИНН** (`upload.ts:65-66`, `lineHashOf`): у новой строки ИНН пуст → проверка «возможный дубль» по (счёт, дата, сумма, направление) без ИНН. Тест: тот же период из xlsx с ИНН, затем CSV без колонки ИНН → строка помечена возможным дублем.
6. **Верхний предел** (`platform/kopecks.ts:10`): больше `Number.MAX_SAFE_INTEGER` → `null` (отказ с номером строки, не 500). Тест.
7. Пакет rev-main: zod-схемы `TABLE_MAPPING_SCHEMA` / `TABLE_META_SCHEMA` → в `table.ts`, тип `TableMapping` — `z.infer`; `read.ts` не тянет `upload`; `UUID_RE` → `z.uuid()`.

В отчёт (не чиним): тот же файл с исправленным сопоставлением отдаёт `replayed` со строками первого разбора (`upload.ts:157`) — исправление только исключением строк.

## Из таска 21 (итог, a29a6aa)

- `@/domain/money/founders`: `setFounderShares` (VALIDATION `founders.err.sharesMonthPaid` по месяцам с подтверждёнными выплатами; гонка ключа → `replayed`), `activeFounders`, `lastPaidProfitMonth`, `monthSchema`, `isMonth`, `nextMonth`, `defaultProfitMonth(today)`, `openSharesMonth(wanted, lastPaid)`, `founderSharesFor`, `splitProfit`, `SHARE_BP_TOTAL`; `createFounderPayout({…, profitMonth})`; `PlannedCalendar.network` убран.
- `@/domain/reports`: `getProfitDistribution(ctx, {month})` → `ProfitDistribution` (+ `outsideRows`, `sharesEdit {fromMonth, founders[{userId,name,pct|null}]}`); `pnlTotal`; `pnlBase(…, {network})` — итог сети: товар только по приёмкам закупок, общие расходы целиком; итог отчёта `pnl` по сети = `pnlTotal`.
- Кит: `PillLink({ current?, anchorable? })`.
- В отчёт: итог сети ОПиУ ≠ сумме строк точек (объяснено в `help.net_reports.what` и подписью на «Прибыль»); при нулевой выручке строки общего расхода у точек нет; `forecast.test.ts` таска 20 переписан на общий список (имя теста сменилось).

## Из таска 23 — передача 2 (предварительно, на ревью)

- `DEFAULT_TIMEZONE` — запасной пояс в `getSettings`, `money.businessDateOf`, `ledger.businessTimeZone` (было 'UTC'). `/setup` берёт пояс со страницы (`SetupForm({ defaults, network, timezone })`), не из браузера; `/a/settings` — подсказка пояса.
- `NETWORK_SETUP_LOCATIONS` (`@/domain/identity`) — девять точек сети дословно из брифа, цеха с видом, Маркет без ККТ, без метки «временное название»; `src/app/setup/rows.ts` — `rowsFrom`, `isPlaceholderRow`, `toSetupLocations`.
- `/api/photos`: сессия до тела, тело через `readBodyUpTo` с пределом — `readPhotoUpload(request)`, `MAX_PHOTO_BODY_BYTES` (`src/app/api/photos/body.ts`).
- Ключи: `catalog.location.networkNames`, `catalog.settings.hint.timezone`, `help.common.{btn,label}.network-names`.
- `payroll/hardening.test.ts` чинен: ошибка называет ровно `PAYROLL_HASH_KEY`.
- В отчёт: `e2e/payroll.spec.ts` [phone] красный не из-за нас — на `/l/staff/new` (файлы пользователя в работе) у поля «Сумма на руки» нет связанной подписи.

## Ревью таска 23 — main (ждём risk)

- **Блок:** `scripts/encrypt-hr-files.ts:8`, `files/encryptHr.ts:30,37` — вне production без `HR_FILES_KEY` в окружении скрипт молча берёт встроенный dev-ключ, шифрует старые кадровые файлы и удаляет открытые копии → сервер с боевым ключом их не откроет (необратимо, персональные данные). Условие: без явного `HR_FILES_KEY` скрипт отказывается (выход 1, понятный текст); тест.
- `encryptHr.ts:31-37`: падение между UPDATE и удалением старого файла оставляет открытую копию навсегда — при повторе удалять осиротевший открытый путь (или в отчёт как предел).
- Принято: `.env.example` — пользователю в отчёт текстом решения 9.6; CLAUDE.md «Окружение» — фаза 8 текстом 9.7.

## Починка таска 23 после ревью (сделано, вошло в d59f8c5)

1. **Блок (main, risk — то же):** `scripts/encrypt-hr-files.ts` / `encryptPlainHrFiles` отказываются работать без явно заданного `HR_FILES_KEY` при любом `NODE_ENV` (выход 1, понятный текст без значения ключа). Дополнительно: если в базе уже есть зашифрованный файл — до прохода расшифровать один им; не открылся → отказ «ключ не тот». Тесты на оба; мутация.
2. **Сбой посередине** (`encryptHr.ts:31-37`): новый файл сбрасывается на диск (fsync) до UPDATE; старый открытый путь записывается в список «к удалению» до UPDATE (файл-журнал в `UPLOAD_DIR`), повторный запуск сначала добирает этот список (удаляет пути, на которые не ссылается ни одна строка `files`). Тест: «упали после UPDATE» → повтор убирает открытую копию.
3. **sha256 кадровых** (`photos.ts:86`, скрипт): у зашифрованных файлов вместо открытого sha256 хранить HMAC-SHA256 с ключом (`files.sha256` нигде не читается для поиска — проверено grep). Тест: у `hr_document` значение ≠ sha256 содержимого.
4. В отчёт (не чиним): `/api/photos` право на назначение проверяется после чтения тела (предел как у `/api/hr/documents`); в формате шифра нет номера ключа — смена ключа без перешифровки делает старые файлы недоступными (структурно).

## Из починки таска 17 (предварительно)

- `TABLE_MAPPING_SCHEMA` / `TABLE_META_SCHEMA` — в `bank/table.ts`, типы через `z.infer`; `UploadResult.skippedRows` (у 1С и xlsx 0); ключи `bank.err.badDate`, `incomeNegative`, `dateMonthFirst` (с `meta.row`), тексты `bank.upload.<имя>`.
- Знак: скобки, хвостовой минус, тире, U+2212 → минус; буквы (DR/CR), двойной знак → `badRow`; валюта (символ, RUB/руб/сум) допустима. Разряды — только группами по три. «мм/дд» со вторым числом > 12 → отказ файла (с косой чертой; при обоих ≤ 12 порядок не определить — в отчёт).
- Дозаказ тому же исполнителю: футер «Остаток на …» без суммы — пропуск (сначала суммы, потом дата); «возможный дубль» сравнивает ИНН, только если он непуст у обеих строк (обратный порядок CSV без ИНН → xlsx с ИНН).
- В отчёт: тот же файл с исправленным сопоставлением отдаёт `replayed` со строками первого разбора.
- Итог починки 17: футер без суммы — пропуск; «возможный дубль» сравнивает ИНН только при непустом у обеих (в отчёт: у 1С комиссия без ИНН с той же датой и суммой теперь тоже помечается «возможным дублем» — метка, не отказ). 153 теста зелёные, все мутации краснели.

## Из таска 23 (итог, d59f8c5)

- `HR_FILES_KEY` → `config.hrFilesKey`; `explicitHrFilesKey(env)` (`platform/config.ts`); `encryptPlainHrFiles(env)` + `EncryptHrRefused('missingKey'|'wrongKey'|'busy')`; журнал `UPLOAD_DIR/.encrypt-hr-pending`; блокировка `pg_try_advisory_xact_lock(2026120701)`; `files.sha256` у кадровых — HMAC с ключом; `DEFAULT_TIMEZONE`; `NETWORK_SETUP_LOCATIONS`; `readPhotoUpload`, `MAX_PHOTO_BODY_BYTES`.
- В отчёт: первый запуск скрипта без уже зашифрованных файлов не может сверить ключ; блокировка держится транзакцией (`idle_in_transaction_session_timeout` на бою оборвёт её); HMAC и AES одним ключом (HKDF — правильнее); нет номера ключа в формате; `/api/photos` проверяет назначение после чтения тела; пустой `HR_FILES_KEY=` вне production = встроенный dev-ключ; `.env.example` — строку вписывает пользователь.

## Из таска 17 (итог, cbb33de)

- См. «Из таска 17 — предварительно» и «Из починки таска 17». Для 18: `classifyLine` и решения строк не менялись; `UploadResult.skippedRows`; «возможный дубль» сравнивает ИНН только при непустом у обеих.

## Из таска 18 (предварительно, на ревью)

- `decideBankLine(ctx, { lineId, decision: 'recorded', movementId })` / `{ decision: 'reopen' }`; `BankLineView.recorded: RecordedCandidate[]`, `recordedAs`; `RecordedCandidate = { movementId, date, amount, flow, source: doc|payout, text, article }`; `DecisionLinks.recordedCandidateIds` / `recordedMovementId`; заметки `alreadyInErp` / `recordedUndone`; ошибки `bank.err.recordedGone` / `notReopenable`; `RECORDED_MATCH_DAYS`; внутр. `findRecordedCandidates`, `recordedCandidatesByLine`, `describeMovements`; advisory 7007. Без миграции (связи в jsonb).
- Условие 09: пути, открывающего проведённую строку, нет — тест `salom_payment` → `notReopenable` / `alreadyDecided`.
- Решения исполнителя: кнопка «Отметить учтённой» (правило «кнопка ≤ 3 слов»), «Уже учтён в ERP» — подпись исключённой строки; кандидаты включают перемещения через счёт (`transfer`, `advance_issue`, `advance_return`) — иначе не найти возврат подотчёта; «Это другое» не пропускает проверку кандидата (иначе правило проведёт строку с кандидатом).

## Ревью таска 18 — risk (без блокирующих; ждём main)

1. Обращённое занятое движение (`decide.ts:55-59`, `recorded.ts:93-101`): документ отменили/исправили → строка остаётся «Уже учтён в ERP» без движений, деньги выписки пропадают молча (у CSV нет остатков). Условие: `recordedAs` помечает обращённое движение; экран показывает предупреждение «запись в ERP отменена — верните к разбору»; такая строка попадает в задачи банка «к разбору» (существующий источник задач банка, если есть) — или тревога.
2. Пара между своими ИП (`upload.ts:72`) стоит раньше `recordedDraft`: перевод, введённый в ERP вручную, плюс строка выписки → второй перевод (±2X). Условие: живое движение-перевод той же суммы на этом счёте ±3 дня → пара не проводится, строка — «Предложено» с кандидатом. Тест.
3. Текст кандидата (`recorded.ts:37`) раскрывает причину, получателя и автора денежного документа бухгалтеру по ИП (карточку документа он не открывает). Условие: для области не `{all}` — вид, номер, дата, статья, без причины и автора. Тест.
4. Тест гонки двух одновременных `recorded` на одно движение (сейчас последовательный; без `lockRecordedMovement` зелёный) — добавить, если дёшево.

## Починка таска 18 после ревью (сделано, вошло в 7b65a0c)

Блокирующих нет; деньги — поэтому одним заходом:
1. **Обращённое занятое движение** (risk 1, craft main): `recordedAs` несёт признак «движение обращено» (документ отменён/исправлен); экран у такой строки — предупреждение и кнопка «Вернуть к разбору»; строка попадает в задачи банка (существующий источник задач банка, `count` из `list`) — или тревога, если источника нет. `describeMovements` не показывает обращённое как живое. Тест.
2. **Пара своих ИП раньше кандидата** (risk 2, `upload.ts:72`): живое движение-перевод той же суммы на этом счёте ±3 дня → пара не проводится, строка — «Предложено» с кандидатом. Тест; мутация.
3. **Текст кандидата** (risk 3, `recorded.ts:37`): для области не `{all}` — вид, номер, дата, статья, без причины, получателя и автора. Тест.
4. **Тесты-пакет:** гонка двух одновременных `recorded` на одно движение (один OK, второй `recordedGone`; без `lockRecordedMovement` — красный); «Разные» при кандидате → «Предложено», движений нет; e2e — нет пустой кнопки «Подтвердить» у строки «Предложено» из-за кандидата.
5. **Craft-пакет:** список перемещений через счёт — вывести из `MONEY_FLOW_RULE` (`recorded.ts:20`); источник не документ и не выплата (смена и т. п.) — своя подпись, не «выплата —» (`recorded.ts:48`).

## Из таска 18 (итог, 7b65a0c)

- `RecordedCandidate.reversed`, `RecordedSource {kind:'other'}`, `candidateFor(scope, c)`, источник задач `bank.recorded_reversed` (`recordedReversedRows`; ip_bank, accounting, network; group do).
- В отчёт: закрытие недели банка не проверяет строки «учтён, но движение отменено»; гонка «пара своих ИП» — живой перевод той же суммы ±3 дня; у бухгалтера по ИП подсказка без причины и автора.
- Фаза 8 (CLAUDE.md): advisory 7007 (строка → движение → места денег) — в «Порядок блокировок»; новый источник задач банка.
- Хвост в дереве не наш: `src/app/doc/[id]/page.tsx` — перестановка трёх строк импортов/JSX без смысла (остаток исполнителя 06/08) — оставить незакоммиченной, в отчёт.

## Ревью таска 26 — main (один ревьюер)

- Блокирует: п.5 `market_revisions.ts:34` — подрезанный период шёл и в выручку (`mr_rv`), и в «дни без отчёта» (`mr_nr`): две ревизии в один день → выручка дня в итоге дважды. Починка: показ — подрезанный, счёт — по неподрезанному «день после прошлой ревизии … день этой» (вторая ревизия того же дня — выручка 0). Отдано исполнителю дозапросом.
- В пакет той же починки: префикс алиасов `latestDecision.ts` (фрагмент подключает `money/founders/planned.ts`); отход «Производства» не показывается при разных единицах сырья; «−0» — один раз в `formatMoney` вместо `unsigned()`.
- В отчёт: тревоги `request_overdue`, поднятые до таска 26, хранят время в `neededBy` (только dev/демо — круг заказчику не отдан); `settlePlannedPayment` по id примет исключённую строку — исправлена только подсказка; прямой импорт `bank/latestDecision` из `money` — исключение из правила «только index.ts» (цикл money ↔ bank) → в CLAUDE.md.
