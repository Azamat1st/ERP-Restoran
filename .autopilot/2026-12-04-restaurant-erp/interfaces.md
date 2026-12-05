# Интерфейсы и правила сборки — ERP сети ресторанов

Этот файл каждый таск читает **до того, как писать код**. Здесь — правила, которые нельзя
вывести из кода, и границы модулей, решённые в спецификации. Раздел «Что построили таски»
заполняет оркестратор по мере сборки.

## Правила проекта

### Стек

- Node 22 (уже установлен). Next.js App Router — актуальная стабильная версия на момент
  установки, фиксируется в `package.json`. TypeScript `strict`.
- PostgreSQL **17** — сервер уже работает локально через Homebrew на порту 5432. В
  спецификации (§1) записан 16; здесь работает 17, он совместим. Ничего не ставить, не
  понижать, Docker не использовать.
- Drizzle ORM + drizzle-kit, миграции — SQL-файлы в репозитории. Tailwind CSS, next-intl,
  exceljs, Vitest, Playwright. Пакетный менеджер — npm.
- Базы на локальном сервере: `erp_dev` (разработка) и `erp_test` (Vitest); для e2e по §2
  спецификации — `erp_e2e`. Адреса — `DATABASE_URL`, `DATABASE_URL_TEST`, `DATABASE_URL_E2E`
  в `.env` (он в `.gitignore`). `.env.example` со всеми ключами §2 и комментарием к каждому —
  в репозитории.

### Команды

<!-- slot:commands — заполняет таск 01; до него команд нет -->
| Команда | Что делает |
|---|---|
| `npm run dev` | разработка на http://localhost:3000, база `erp_dev` |
| `npm test` | Vitest на `erp_test`: миграции перед прогоном, `resetDb()` в тестах, файлы по одному; покрытие домена — `npx vitest run --coverage` |
| `npx vitest run src/domain/<модуль>/<файл>.test.ts` | один файл тестов |
| `npm run test:e2e` | Playwright: миграции на `erp_e2e` → `npm run build` → `next start` на :3100; проекты `phone` (Pixel 7) и `desktop`; один файл — `npx playwright test e2e/<файл>.spec.ts`. Не запускать под живым сервером |
| `npm run db:setup` | создаёт отсутствующие `erp_dev`, `erp_test`, `erp_e2e` и применяет миграции; повторный запуск безопасен |
| `npm run db:migrate` | миграции к `DATABASE_URL` (`erp_dev`) |
| `npm run lint` | ESLint, держит правила границ 5 и 6 |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run build` / `npm run start` | прод-сборка / запуск собранного |
| `npm run seed:demo` | демо-данные с пометкой «[демо]» (пока пусто — наполнит таск 02) |
<!-- /slot:commands -->

### Зависимости и схема базы

- Пакеты ставит **только таск 01** — весь список плана одной командой. Любой следующий таск,
  которому нужен новый пакет, останавливается и возвращает `BLOCKED` с именем пакета и
  причиной. Сам никогда не ставит.
- Все таблицы, триггеры, последовательности и индексы (§17, §19) создаёт таск 01 своими
  миграциями. Таск, которому не хватает колонки или индекса, миграцию сам не пишет —
  возвращает `BLOCKED: нужна миграция` с точным DDL; оркестратор применит её между волнами.

### Сборки и e2e — строго по одной

- Перед `npm run build` или Playwright проверить, что никто уже не собирает и не держит
  сервер: `pgrep -fl "next build"` и `pgrep -fl "next (dev|start)"`.
- Никогда не пересобирать под работающим сервером: остановить сервер, собрать, поднять заново.
  e2e идут на собранной версии (§2).

### TDD

- Сначала тест, потом код. Тест идёт через шов спецификации: публичные функции модулей домена
  (команды и чистые функции) с `Ctx` нужной роли против настоящей `erp_test`, через `testkit`
  (`resetDb`, `makeWorld`). Внутренние функции отдельно не тестируются. Что живёт только в
  браузере — Playwright e2e.
- Каждой команде нужен тест «своя роль и точка — да, чужая — `FORBIDDEN`». Каждой команде,
  которая что-то создаёт, нужен тест идемпотентности. Покрытие слоя домена — не меньше 80%.

### Не трогать

- `.autopilot/` целиком. Единственное исключение — слот «Команды» в этом файле: его заполняет
  таск 01.
- `prompt.md`.
- Блок `<!-- autopilot:start -->…<!-- autopilot:end -->` в `CLAUDE.md`.

### Секреты и данные

- Секреты — только через env, никогда в коде и в логах.
- Данные о бизнесе не выдумываются. Названия точек, товаров и людей — только заготовки с
  видимой пометкой: «Ресторан 1», «название-заготовка», «[демо]».

### Коммиты

- Минимум один коммит на таск, в conventional-стиле: `feat: …`, `fix: …`, `test: …`,
  `chore: …`. Без строк соавторства и атрибуции.

### Раскладка и владение (закрепляет таск 01)

Чтобы таски одной волны не писали одни и те же файлы:

- **Домен**: `src/domain/<модуль>/` — по одной папке на `platform`, `identity`, `catalog`,
  `files`, `ledger`, `purchasing`, `receiving`, `movement`, `alerts`, `reports`, `feedback`.
  Схема Drizzle `src/db/schema/` и миграции `drizzle/` — только таск 01.
- **Регистрация при старте**: `initDomain()` вызывает `register()` из
  `src/domain/<модуль>/register.ts` каждого модуля. Таск 01 создаёт их пустыми. Модуль
  регистрирует там свои виды тревог (`alerts.registerAlertType`) и фоновые проверки
  (`registerJob` из `platform`). Владельцы видов тревог:
  - `purchasing` — `price_growth`, `purchase_duplicate`, `receipt_total_mismatch`;
  - `receiving` — `receipt_discrepancy`, `not_received`, `unplanned_delivery`;
  - `movement` — `transfer_without_request`, `inventory_shortage`.

  Подписи всех видов и кнопок лежат в namespace `alerts` (таск 03).
- **Словари**: `messages/ru/<namespace>.json` и `messages/uz/<namespace>.json`, загрузчик
  таска 01 их сливает. Каждый таск пишет только свои namespace — они указаны в его «Зоне».
  Таск 01 пишет `common` (виды документов, статусы, роли, типы точек, единицы) и `errors`
  (тексты кодов `ErrorCode`). Ключи ошибок модуля лежат в namespace модуля.
- **UI-кит**: `src/ui/kit/` — таск 01. Компоненты, которые показывает `Screen`, но наполняют
  другие таски, таск 01 кладёт заглушками (они рендерят `null`):
  - `src/ui/identity/ActingBanner` — таск 02;
  - `src/ui/badges/Bell` — таск 04;
  - `src/ui/feedback/AdminSendButton` — таск 06.

  Остальные компоненты из «Границ»:
  - `PhotoCapture` — `src/ui/files/`, таск 03;
  - `AlertCard` — `src/ui/alerts/`, таск 03;
  - `DataTable` — `src/ui/table/`, таск 04;
  - `ComparisonTable` — `src/ui/receiving/`, таск 07.
- **Отчёты**: таск 04 создаёт реестр `REPORTS` и по файлу на каждый из 25 отчётов —
  `src/domain/reports/defs/<reportId>.ts`. В файле — колонки, фильтры, доступ и область по
  §12. Подписи всех колонок лежат в namespace `reports`. Запрос (`query`) каждого отчёта
  заполняет таск-владелец данных; файл чужого отчёта не трогать. Отчёт без запроса не
  показывается и отвечает `NOT_FOUND`.

| Таск | Запросы отчётов |
|---|---|
| 04 | `users`, `workers`, `locations`, `products`, `suppliers`, `min_stock`, `balances` |
| 05 | `purchases`, `price_history`, `my_purchases` |
| 06 | `suggestions` |
| 07 | `receipts`, `discrepancies`, `received` |
| 09 | `transfers`, `requests`, `my_requests`, `my_history` |
| 10 | `write_offs_returns`, `issues_output`, `inventories` |
| 11 | `journal`, `pluses_minuses`, `alerts`, `purchasers` |

## Границы, решённые в спецификации

> Дословная копия раздела «Границы и швы» из `spec.md` (Phase 3). Не правится здесь: если
> граница не сходится с кодом, это повод для записи `D##` и правки спецификации, а не этого
> файла.


Проект — один Next.js-процесс. Внутри: **слой домена** из десяти модулей (чистый TypeScript,
без React и без знания о HTTP) и **веб-слой**, который только переводит запрос в вызов
домена и результат — в экран. Тикеты Phase 5 строят модули по этим границам.

| Модуль | Владеет | Выставляет | Прячет |
|---|---|---|---|
| `platform` | подключение к БД, транзакции, миграции, конфиг из env, часы, общие типы, лог | `withTx`, `clock`, `config`, `nextNumber`, `ok/err`, `logger`, общие типы | пул, настройку Drizzle, формат лога, разбор env |
| `identity` | `users`, `workers`, `sessions`, `auth_attempts`, матрица прав, первый запуск | настройка, вход/выход, сессия → `Actor`, учётки и работники, проверка PIN, `can` | хэширование, токены, счётчики блокировок, сроки сессий |
| `catalog` | `settings`, `locations`, `products`, `min_stock`, `suppliers`, `import_previews`, `change_log` | справочники, импорт из Excel, настройки, пересчёт единиц | нормализацию названий, разбор Excel, правила единиц |
| `files` | `files`, каталог `UPLOAD_DIR` | сохранить фото, прочитать с проверкой прав, метка времени фото | раскладку на диске, EXIF, проверку типа и размера |
| `ledger` | `documents`, `document_lines`, `document_photos`, `document_events`, `stock_movements`, нумерация | создание, переходы статусов, версии, отмена, блокировка, просмотр (полный и слепой), остатки | правила движения по видам, механику версий, триггеры |
| `purchasing` | закупки (через `ledger`), `purchase_tasks`, проверки цены, дубля и чека, цена оценки | главная закупщика, данные для офлайна, проверка и сохранение закупки, задачи, история цен, текст заказа | формулы проверок, привязку задач к строкам |
| `receiving` | приёмки (через `ledger`), `receipt_invoices`, `receipt_invoice_lines`, `discrepancies`, `discrepancy_lines`, допуски, сроки | «ждут приёмки», слепой лист, подтверждение, накладная, пересчёт, приход без заказа, сравнение, пересчёт сверки, проверка сроков | правила сверки и допуска, расчёт сумм |
| `movement` | `requests`, `request_lines`, `inventory_counts`; отгрузки, возвраты, выдачи, выпуск, списания, инвентаризации (через `ledger`) | главная точки, заявки, сборка, отгрузка, возвраты, выдача, выпуск, списание, инвентаризация | маршрутизацию заявок, недостачу → задачи, минимум → задачи |
| `alerts` | `alerts`, `alert_events`, `notifications`, реестр видов тревог | поднять, закрыть, список, действие, объяснение, уведомить, уведомления | дедупликацию, получателей, переходы статусов |
| `reports` | ничего не пишет; читает все таблицы | панель админов, отчёты по определениям, выгрузка Excel, счётчики | SQL агрегатов, exceljs |
| `feedback` | `suggestions` | отправить, мои, список, статус с ответом | — |
| `web` | страницы, server actions, route handlers, словари `ru`/`uz`, UI-кит, PWA, офлайн-очередь | маршруты (§13), HTTP API, компоненты UI-кита, `outbox` | вёрстку, состояние форм, IndexedDB |

**Правила границ**

1. Модуль пишет только в свои таблицы. Чужие данные — только через функции владельца.
   Исключение — чтение: `reports` читает любые таблицы и никогда не пишет; другие модули могут
   читать чужие таблицы SQL-ом в запросах на чтение, когда соединение в одном запросе дешевле
   вызова функции. Правило, по которому читают (куда идёт документ, цена оценки, последняя цена,
   границы дня в поясе бизнеса), берётся только экспортированной функцией или SQL-фрагментом
   владельца — без копии. Запись и смена статусов — только через владельца. *(D11: сборка
   показала, что ссылки на цены, поиск дубля, цена оценки и сверки соединяют таблицы разных
   модулей; запрет чтения нарушался в пяти тасках, а копии правил расходились.)*
2. Документы, строки и движения пишет только `ledger`. `purchasing`, `receiving` и `movement`
   описывают документ и зовут `ledger` внутри своей транзакции.
3. Две формы функций. **Команда** `(ctx, input) => Promise<Result<T>>`: сама открывает
   транзакцию, первым делом проверяет вход zod-схемой и права через `identity.can`. **Внутренняя**
   функция `(tx, ctx | sys, args)` вызывается другим модулем внутри его транзакции и права не
   проверяет — их проверила вызывающая команда.
4. Тревоги поднимаются только `alerts.raise` в той же транзакции, что и причина.
5. Веб-слой не знает о базе: не импортирует Drizzle и таблицы; только функции модулей и типы
   `platform`. Домен не импортирует ничего из веб-слоя.
6. Время — только `ctx.now` (из `clock.now()`); `new Date()` в домене запрещён — иначе тесты
   сроков невозможны.
7. Все виды тревог регистрируются один раз в `initDomain()` — её вызывают старт сервера и
   тесты.
8. Ошибки домена — `Result` с кодом и ключом перевода; исключения — только для поломок
   (база недоступна), веб-слой показывает их как «Что-то пошло не так (код …)».

**Общие типы и `platform`**

```ts
type Id = string;                  // uuid v4
type Money = number;               // целое, копейки
type Qty = number;                 // в базовой единице товара; кг и л — до 3 знаков, шт — целое
type IsoDateTime = string;         // ISO-8601, UTC
type LocalDate = string;           // 'YYYY-MM-DD' в часовом поясе бизнеса
type Locale = 'ru' | 'uz';
type Role = 'admin' | 'purchaser' | 'point_manager' | 'cex_receiver' | 'warehouse_receiver';
type LocationType = 'warehouse' | 'cex' | 'restaurant' | 'market';
type BaseUnit = 'kg' | 'l' | 'pcs';

type Actor = { userId: Id; fullName: string; role: Role; locationId: Id | null;
               locale: Locale; sessionId: Id; deviceId: string | null };
type Ctx = { actor: Actor; now: Date;
             actingLocationId: Id | null };   // точка, за которую выполняется команда: у сотрудника — точка учётки,
                                              // у админа — выбранная в «Работать за точку» (иначе null)
type SysCtx = { now: Date };       // фоновые проверки, без пользователя
type Tx = unknown;                 // транзакция Drizzle; наружу из домена не выходит

type ErrorCode = 'VALIDATION' | 'FORBIDDEN' | 'NOT_FOUND' | 'CONFLICT' | 'RATE_LIMITED'
  | 'UNAUTHENTICATED' | 'PIN_INVALID' | 'SETUP_REQUIRED' | 'SETUP_DONE';
type DomainError = { code: ErrorCode; messageKey: string;           // ключ next-intl, напр. 'errors.forbidden'
                     fields?: Record<string, string>;               // поле → ключ перевода
                     meta?: Record<string, unknown> };              // attemptsLeft, retryAt, by, at …
type Result<T> = { ok: true; data: T; replayed?: boolean } | { ok: false; error: DomainError };
type PageReq = { cursor?: string | null; limit?: number };          // limit: по умолчанию 50, максимум 200
type Page<T> = { items: T[]; nextCursor: string | null };
// HTTP-коды для route handlers: VALIDATION 422, FORBIDDEN 403, NOT_FOUND 404, CONFLICT 409,
// RATE_LIMITED 429, UNAUTHENTICATED 401, PIN_INVALID 422; тело всегда Result.

withTx<T>(fn: (tx: Tx) => Promise<T>): Promise<T>
clock: { now(): Date; set(d: Date | null): void }   // set — только в тестах
config: { databaseUrl: string; uploadDir: string; appUrl: string; cookieSecure: boolean; logLevel: string }
nextNumber(tx: Tx, series: DocType | 'request'): Promise<number>
recordEntityEvent(tx: Tx, ctx: Ctx | SysCtx, ev: { entity: 'request' | 'task' | 'discrepancy' | 'suggestion' | 'inventory_draft'; entityId: Id; kind: string; fromStatus?: string | null; toStatus?: string | null; reason?: string | null; workerId?: Id | null; data?: object }): Promise<void>   // D02: единственный способ записать событие рабочей сущности
ok<T>(data: T): Result<T>
err(code: ErrorCode, messageKey: string, extra?: { fields?: Record<string, string>; meta?: Record<string, unknown> }): Result<never>
logger: { info(event: string, data?: object): void; warn(...): void; error(...): void }  // без паролей, PIN, токенов
initDomain(): void                                   // регистрирует виды тревог
```

**`identity`**

```ts
type DeviceInfo = { deviceId: string | null; userAgent: string | null; ip: string | null };
type Permission =
  | 'purchase.create' | 'receipt.confirm' | 'request.create' | 'request.pick' | 'transfer.create'
  | 'supplier_return.create' | 'issue.create' | 'output.create' | 'write_off.create'
  | 'inventory.run' | 'balances.view' | 'tasks.work' | 'tasks.cancel' | 'min_stock.set'
  | 'catalog.manage' | 'catalog.quick_add' | 'users.manage' | 'settings.manage'
  | 'alerts.resolve' | 'alerts.explain' | 'document.admin_fix' | 'journal.view_all'
  | 'reports.view' | 'feedback.submit' | 'feedback.manage';
type UserRow = { id: Id; fullName: string; login: string; role: Role; locationId: Id | null;
                 locale: Locale; isActive: boolean; mustChangePassword: boolean; createdAt: IsoDateTime };
type WorkerRow = { id: Id; fullName: string; locationId: Id; isActive: boolean; pinLockedUntil: IsoDateTime | null };

isSetupDone(): Promise<boolean>
setupFirstRun(input: { admin: { fullName: string; login: string; password: string; locale: Locale };
  timezone: string; currency: string; locations: { name: string; type: LocationType; isPlaceholderName: boolean }[];
  device: DeviceInfo }): Promise<Result<{ sessionToken: string; userId: Id }>>      // SETUP_DONE
login(input: { login: string; password: string; device: DeviceInfo; now: Date }):
  Promise<Result<{ sessionToken: string; mustChangePassword: boolean; locale: Locale; role: Role }>>  // RATE_LIMITED {retryAt}
logout(sessionToken: string): Promise<void>
resolveSession(sessionToken: string, now: Date): Promise<Actor | null>
buildCtx(actor: Actor, now: Date, requestedActingLocationId: Id | null): Promise<Ctx>
  // сотрудник: actingLocationId = actor.locationId (запрос игнорируется); админ: проверенная активная точка или null
changeOwnPassword(ctx: Ctx, input: { currentPassword: string; newPassword: string }): Promise<Result<void>>
setOwnLocale(ctx: Ctx, input: { locale: Locale }): Promise<Result<void>>
createUser(ctx: Ctx, input: { idempotencyKey: string; fullName: string; login: string; role: Role;
  locationId: Id | null; locale: Locale; tempPassword: string }): Promise<Result<{ userId: Id }>>
updateUser(ctx: Ctx, input: { userId: Id; fullName?: string; role?: Role; locationId?: Id | null; locale?: Locale }): Promise<Result<void>>
resetUserPassword(ctx: Ctx, input: { userId: Id; tempPassword: string }): Promise<Result<void>>
setUserActive(ctx: Ctx, input: { userId: Id; active: boolean }): Promise<Result<void>>
listUsers(ctx: Ctx, input: { role?: Role; locationId?: Id; active?: boolean }): Promise<Result<UserRow[]>>
createWorker(ctx: Ctx, input: { idempotencyKey: string; fullName: string; locationId: Id; pin: string }): Promise<Result<{ workerId: Id }>>
updateWorker(ctx: Ctx, input: { workerId: Id; fullName?: string; locationId?: Id }): Promise<Result<void>>
resetWorkerPin(ctx: Ctx, input: { workerId: Id; pin: string }): Promise<Result<void>>
setWorkerActive(ctx: Ctx, input: { workerId: Id; active: boolean }): Promise<Result<void>>
listWorkers(ctx: Ctx, input: { locationId?: Id; active?: boolean }): Promise<Result<WorkerRow[]>>   // приёмщику — только своей точки
// внутренняя:
verifyWorkerPin(tx: Tx, ctx: Ctx, args: { workerId: Id; pin: string; locationId: Id }):
  Promise<Result<{ workerId: Id; fullName: string }>>   // PIN_INVALID {attemptsLeft} | RATE_LIMITED {retryAt}
can(actor: Actor, perm: Permission, scope?: { locationId?: Id | null; authorUserId?: Id | null }): boolean
  // админ проходит любую проверку, кроме «автор входящего не принимает его»;
  // для операций точки нужна ctx.actingLocationId — это проверяет команда
activeAdminCount(tx: Tx): Promise<number>   // createUser/updateUser/setUserActive держат ≤ 2 активных и ≥ 1
```

**`catalog`**

```ts
type PackUnit = { name: string; factor: Qty };
type Location = { id: Id; name: string; type: LocationType; isActive: boolean; isPlaceholderName: boolean;
                  tracksStock: boolean; canBeSource: boolean };              // оба вычисляются из типа (§4)
type Product = { id: Id; name: string; group: string | null; baseUnit: BaseUnit; packUnits: PackUnit[];
                 isMeat: boolean; hasPieces: boolean; supplyLocationId: Id | null; isActive: boolean; needsReview: boolean };
type ProductInput = Omit<Product, 'id' | 'isActive' | 'needsReview'>;
type Supplier = { id: Id; name: string; phone: string | null; note: string | null; isActive: boolean; needsReview: boolean };
type Thresholds = { priceGrowthGoodsPct: number; priceGrowthGoodsWindowDays: number; priceGrowthMeatPct: number;
  priceGrowthMeatWindowDays: number; priceSanityFactor: number; overTaskPct: number; duplicateWindowDays: number;
  duplicateNoNumberDays: number; receiveDeadlineHours: number; toleranceMeatSupplierPct: number;
  toleranceMeatInternalPct: number; toleranceWeightedPct: number; receiptTotalTolerancePerLine: Money;
  photoTimeWindowMinutes: number; ownCancelWindowHours: number; clockSkewFlagMinutes: number };
type Settings = { timezone: string; currency: string; currencySymbol: string; thresholds: Thresholds };

listLocations(ctx: Ctx, input: { activeOnly?: boolean; types?: LocationType[] }): Promise<Result<Location[]>>
createLocation(ctx: Ctx, input: { idempotencyKey: string; name: string; type: LocationType }): Promise<Result<{ id: Id }>>
updateLocation(ctx: Ctx, input: { id: Id; name?: string; type?: LocationType }): Promise<Result<void>>   // type — CONFLICT после первой операции
setLocationActive(ctx: Ctx, input: { id: Id; active: boolean }): Promise<Result<void>>              // CONFLICT {inTransit: number}
listProducts(ctx: Ctx, input: { activeOnly?: boolean }): Promise<Result<Product[]>>                 // весь список
createProduct(ctx: Ctx, input: ProductInput & { idempotencyKey: string }): Promise<Result<{ id: Id }>>  // закупщик → needsReview
updateProduct(ctx: Ctx, input: { id: Id } & Partial<ProductInput>): Promise<Result<void>>
setProductActive(ctx: Ctx, input: { id: Id; active: boolean }): Promise<Result<void>>
setMinStock(ctx: Ctx, input: { productId: Id; locationId: Id; minQty: Qty | null }): Promise<Result<void>>
listMinStock(ctx: Ctx, input: { locationId?: Id }): Promise<Result<{ productId: Id; locationId: Id; minQty: Qty }[]>>
importProductsPreview(ctx: Ctx, input: { fileName: string; bytes: Uint8Array }): Promise<Result<{
  previewId: Id; toCreate: number; toUpdate: number; errors: { row: number; column: string; messageKey: string }[] }>>
importProductsCommit(ctx: Ctx, input: { previewId: Id }): Promise<Result<{ created: number; updated: number }>>  // CONFLICT при ошибках
productImportTemplate(locale: Locale): Promise<Uint8Array>
listSuppliers(ctx: Ctx, input: { activeOnly?: boolean }): Promise<Result<Supplier[]>>
createSupplier(ctx: Ctx, input: { idempotencyKey: string; name: string; phone?: string | null; note?: string | null }): Promise<Result<{ id: Id }>>
updateSupplier(ctx: Ctx, input: { id: Id; name?: string; phone?: string | null; note?: string | null }): Promise<Result<void>>
setSupplierActive(ctx: Ctx, input: { id: Id; active: boolean }): Promise<Result<void>>
getSettings(): Promise<Settings>
updateSettings(ctx: Ctx, input: Partial<Omit<Settings, 'thresholds'>> & { thresholds?: Partial<Thresholds> }): Promise<Result<Settings>>
// чистые (работают и в браузере):
toBaseQty(product: Product, input: { qty: number; unit: string | null }): Qty          // unit: null | BaseUnit | имя упаковки
parseQty(text: string, unit: BaseUnit): { ok: true; value: number } | { ok: false; messageKey: string }
```

**`files`**

```ts
type PhotoPurpose = 'receipt' | 'invoice' | 'goods' | 'scale' | 'damage' | 'suggestion';
storePhoto(ctx: Ctx, input: { idempotencyKey: string; bytes: Uint8Array; mimeType: string; purpose: PhotoPurpose;
  exifTakenAt: IsoDateTime | null; fileModifiedAt: IsoDateTime | null }):
  Promise<Result<{ fileId: Id; takenAt: IsoDateTime | null; takenAtSource: 'exif' | 'file' | 'unknown' }>>
readPhoto(ctx: Ctx, input: { fileId: Id }): Promise<Result<{ stream: ReadableStream; mimeType: string; size: number }>>
// внутренние:
storePhotoInTx(tx: Tx, ctx: Ctx, input: /* как storePhoto */): Promise<{ fileId: Id; takenAt: IsoDateTime | null; takenAtSource: string }>
photoTimeFlag(tx: Tx, args: { fileIds: Id[]; operationAt: Date }): Promise<'ok' | 'far' | 'unknown'>
deleteOrphanPhotos(sys: SysCtx): Promise<{ deleted: number }>
```

**`ledger`**

```ts
type DocType = 'purchase' | 'receipt' | 'transfer' | 'supplier_return' | 'issue' | 'output' | 'write_off' | 'inventory';
type DocKind = 'self' | 'supplier_order' | 'unplanned'          // purchase
  | 'by_request' | 'without_request' | 'return'                 // transfer
  | 'opening' | 'regular' | null;                               // inventory; остальные null
type DocStatus = 'ordered' | 'in_transit' | 'received' | 'received_with_discrepancy'
  | 'awaiting_invoice' | 'done' | 'posted' | 'counting' | 'finished' | 'cancelled';
type PhotoRole = 'receipt' | 'invoice' | 'goods' | 'scale' | 'damage';

type LineInput = { productId: Id; qty: Qty; pieces?: number | null; pieceWeights?: Qty[] | null;
  enteredQty?: number | null; enteredUnit?: string | null; pricePerUnit?: Money | null; orderedQty?: Qty | null;
  taskIds?: Id[] | null; requestLineId?: Id | null; workerId?: Id | null; overTaskReason?: string | null;
  priceConfirmed?: boolean; notReceived?: boolean; note?: string | null };

type DocumentDraft = { type: DocType; kind: DocKind; status: DocStatus;
  locationId: Id; fromLocationId?: Id | null; toLocationId?: Id | null; supplierId?: Id | null;
  sourceDocumentId?: Id | null; requestId?: Id | null; workerId?: Id | null;
  carrier?: { workerId: Id } | { text: string } | { unsignedReason: string } | null;
  invoiceNumber?: string | null; receiptTotal?: Money | null; noReceipt?: boolean; totalMismatchReason?: string | null;
  reasonCode?: string | null; reasonText?: string | null; deliveryDate?: LocalDate | null; deliveryNote?: string | null;
  dueAt?: Date | null; withoutTask?: boolean; photos?: { fileId: Id; role: PhotoRole }[];
  lines: LineInput[]; idempotencyKey: string; clientCreatedAt?: IsoDateTime | null;
  clientSentAt?: IsoDateTime | null };   // D03: часы телефона в момент отправки; нет — равно clientCreatedAt

type DocumentLineView = LineInput & { id: Id; productName: string; unit: BaseUnit };
type DocumentEvent = { at: IsoDateTime; kind: string; actorName: string | null; workerName: string | null;
                       fromStatus: DocStatus | null; toStatus: DocStatus | null; reason: string | null };
type DocumentView = { id: Id; type: DocType; kind: DocKind; number: number; status: DocStatus; revision: number;
  location: { id: Id; name: string }; from: { kind: 'location' | 'supplier'; id: Id; name: string } | null;
  to: { kind: 'location' | 'supplier'; id: Id; name: string } | null;
  author: { userId: Id; name: string }; worker: { id: Id; name: string } | null;
  carrier: { workerName: string; confirmedAt: IsoDateTime } | { text: string } | { unsignedReason: string } | null;
  performedByAdmin: boolean; isBlind: boolean | null;     // isBlind — у receipt
  invoiceNumber: string | null; receiptTotal: Money | null; noReceipt: boolean; reasonCode: string | null; reasonText: string | null;
  createdAt: IsoDateTime; clientCreatedAt: IsoDateTime | null; clockSkewMinutes: number | null; offline: boolean;
  photoFlag: 'ok' | 'far' | 'unknown' | null; photos: { fileId: Id; role: PhotoRole }[];
  lines: DocumentLineView[];              // view 'blind': qty, pieces, цены, ordered — null
  revisions: { revision: number; at: IsoDateTime; by: string; reason: string | null; lines: DocumentLineView[] }[];
  events: DocumentEvent[]; blind: boolean };
type BalanceRow = { productId: Id; productName: string; unit: BaseUnit; qty: Qty; pieces: number | null;
                    minQty: Qty | null; belowMin: boolean; negative: boolean };

// внутренние (в транзакции вызывающего модуля):
createDocument(tx: Tx, ctx: Ctx, draft: DocumentDraft): Promise<{ id: Id; number: number; replayed: boolean }>
lockDocument(tx: Tx, documentId: Id): Promise<DocumentView>                         // SELECT … FOR UPDATE, полный вид
transition(tx: Tx, ctx: Ctx | SysCtx, args: { documentId: Id; from: DocStatus[]; to: DocStatus;
  event: string; reason?: string | null; data?: object }): Promise<void>            // CONFLICT {status, by, at}
postMovements(tx: Tx, args: { documentId: Id }): Promise<void>                      // движения текущей версии по правилу вида (§7)
reviseDocument(tx: Tx, ctx: Ctx, args: { documentId: Id; lines: LineInput[]; reason: string | null;
  patch?: Partial<Pick<DocumentDraft, 'supplierId' | 'toLocationId' | 'invoiceNumber' | 'receiptTotal' | 'noReceipt'
  | 'totalMismatchReason' | 'deliveryDate' | 'deliveryNote' | 'photos'>> }): Promise<{ revision: number }>  // + обратные и новые движения
cancelDocument(tx: Tx, ctx: Ctx, args: { documentId: Id; reason: string }): Promise<void>   // обратные движения + cancelled
setPhotoFlag(tx: Tx, args: { documentId: Id; flag: 'ok' | 'far' | 'unknown' }): Promise<void>
getBalance(tx: Tx, args: { locationId: Id; productId: Id }): Promise<{ qty: Qty; pieces: number }>
getBalancesTx(tx: Tx, args: { locationId: Id; productIds?: Id[] }): Promise<Map<Id, { qty: Qty; pieces: number }>>
hasMovements(tx: Tx, args: { locationId: Id }): Promise<boolean>
// команды:
getDocument(ctx: Ctx, input: { id: Id }): Promise<Result<DocumentView>>   // сам выбирает слепой вид, если ctx — принимающий непринятого
getBalances(ctx: Ctx, input: { locationId: Id; search?: string; onlyNonZero?: boolean }): Promise<Result<BalanceRow[]>>
```

**`purchasing`**

```ts
type PurchaseLineInput = { productId: Id; taskIds?: Id[]; qty: number; unit?: string | null; pieces?: number | null;
  pricePerUnit: Money | null; priceConfirmed?: boolean; overTaskReason?: string | null };
type PurchaseInput = { idempotencyKey: string; kind: 'self' | 'supplier_order'; supplierId: Id; toLocationId: Id;
  invoiceNumber: string | null;
  noReceipt: boolean;                    // self: «Без чека» → акт закупки, нужно фото товара на весах
  receiptTotal: Money | null;            // self и !noReceipt — обязательно
  totalMismatchReason: string | null;
  deliveryDate: LocalDate | null; deliveryNote: string | null;   // supplier_order — дата обязательна
  lines: PurchaseLineInput[];            // 1..50; self — цена обязательна
  photos: { fileId: Id; role: 'receipt' | 'invoice' | 'goods' }[];  // self — минимум одно
  clientCreatedAt: IsoDateTime };
type PriceRef = { lastPrice: Money | null; lastDate: LocalDate | null; avgPrice: Money | null };  // avg — по окну товара
type TaskRow = { id: Id; productId: Id; productName: string; qty: Qty; purchasedQty: Qty; toLocationId: Id;
  toLocationName: string; origin: 'request' | 'shortage' | 'min_stock'; requestNumber: number | null;
  urgent: boolean; urgentReason: string | null; status: 'open' | 'in_progress' | 'done' | 'cancelled';
  takenBy: { userId: Id; name: string } | null; createdAt: IsoDateTime };
type PurchaseWarnings = {
  lines: { index: number;
    priceGrowth?: { lastPrice: Money | null; lastDate: LocalDate | null; avgPrice: Money | null; pct: number };
    priceSanity?: { usualPrice: Money };                       // нужна priceConfirmed
    overTask?: { taskQty: Qty; pct: number } }[];              // нужна overTaskReason
  total?: { linesSum: Money; receiptTotal: Money; diff: Money; matches: boolean };
  duplicate?: { documentId: Id; number: number; date: LocalDate } | null;     // только на сервере
  blocking: string[] };                                        // ключи перевода того, что мешает сохранить
type PurchaseBootstrap = { generatedAt: IsoDateTime; products: Product[]; suppliers: Supplier[];
  locations: Location[]; openTasks: TaskRow[]; priceRefs: Record<Id, PriceRef>; frequentProductIds: Id[];
  lastBySupplier: Record<Id, PurchaseLineInput[]>; thresholds: Thresholds; currencySymbol: string };
type PurchaserHome = { explanationsRequested: AlertView[]; tasks: TaskRow[]; inTransitCount: number;
  recent: { documentId: Id; number: number; status: DocStatus; supplierName: string; createdAt: IsoDateTime }[] };

// чистая, работает и в браузере:
computePurchaseWarnings(input: PurchaseInput, ref: { priceRefs: Record<Id, PriceRef>; products: Record<Id, Product>;
  tasks: Record<Id, TaskRow>; thresholds: Thresholds }): PurchaseWarnings
// команды:
getPurchaserHome(ctx: Ctx): Promise<Result<PurchaserHome>>
getPurchaseBootstrap(ctx: Ctx): Promise<Result<PurchaseBootstrap>>
checkPurchase(ctx: Ctx, input: PurchaseInput): Promise<Result<PurchaseWarnings>>          // ничего не пишет
submitPurchase(ctx: Ctx, input: PurchaseInput): Promise<Result<{ documentId: Id; number: number; status: DocStatus; alerts: AlertType[] }>>
correctPurchase(ctx: Ctx, input: { documentId: Id; purchase: PurchaseInput; reason: string | null }): Promise<Result<{ revision: number }>>
cancelPurchase(ctx: Ctx, input: { documentId: Id; reason: string }): Promise<Result<void>>
listTasks(ctx: Ctx, input: { status?: TaskRow['status'][] }): Promise<Result<TaskRow[]>>
takeTask(ctx: Ctx, input: { taskId: Id }): Promise<Result<void>>
releaseTask(ctx: Ctx, input: { taskId: Id }): Promise<Result<void>>
cancelTask(ctx: Ctx, input: { taskId: Id; reason: string }): Promise<Result<void>>        // админ
getPriceHistory(ctx: Ctx, input: { productId: Id; supplierId?: Id; from?: LocalDate; to?: LocalDate }):
  Promise<Result<{ date: LocalDate; supplierName: string; price: Money; documentId: Id; number: number }[]>>
shareText(ctx: Ctx, input: { documentId: Id }): Promise<Result<{ text: string }>>
// внутренние:
createTasks(tx: Tx, ctx: Ctx | SysCtx, drafts: { productId: Id; qty: Qty; toLocationId: Id;
  origin: 'request' | 'shortage' | 'min_stock'; requestLineId?: Id | null; urgent?: boolean; urgentReason?: string | null }[]): Promise<Id[]>
ensureMinStockTask(tx: Tx, sys: SysCtx, args: { productId: Id; locationId: Id }): Promise<void>
getValuationPrice(tx: Tx, args: { productId: Id; at: Date }): Promise<Money | null>
getLinePrice(tx: Tx, args: { incomingDocumentId: Id; productId: Id }): Promise<Money | null>   // цена закупки для сверки
```

**`receiving`**

```ts
type ReceiptLineInput = { lineId: Id | null;            // null — товар сверх списка
  productId: Id; qty: number; unit?: string | null; pieces?: number | null; pieceWeights?: Qty[] | null;
  notReceived?: boolean; note?: string | null; photoIds?: Id[] };
type AwaitingItem = { documentId: Id; type: 'purchase' | 'transfer'; kind: DocKind; number: number;
  from: { kind: 'supplier' | 'location'; name: string }; sentAt: IsoDateTime; dueAt: IsoDateTime; overdue: boolean;
  lineCount: number; stage: 'count' | 'invoice'; receiptId: Id | null };
type BlindSheet = { documentId: Id; number: number; from: { kind: 'supplier' | 'location'; name: string };
  lines: { lineId: Id; productId: Id; productName: string; unit: BaseUnit; hasPieces: boolean; packUnits: PackUnit[] }[] };
type ComparisonLine = { productId: Id; productName: string; unit: BaseUnit; ordered: Qty | null; expected: Qty; received: Qty;
  diff: Qty; expectedPieces: number | null; receivedPieces: number | null; diffPieces: number | null;
  withinTolerance: boolean; value: Money | null };      // value — только админу и закупщику, иначе null
type Comparison = { receiptId: Id; incomingDocumentId: Id; status: 'match' | 'within_tolerance' | 'discrepancy';
  lines: ComparisonLine[]; shortageValue: Money | null; surplusValue: Money | null; canRecount: boolean;
  discrepancyId: Id | null; isBlind: boolean };          // false — приёмку выполнил админ

listAwaitingReceipt(ctx: Ctx): Promise<Result<AwaitingItem[]>>                        // для точки ctx
getBlindSheet(ctx: Ctx, input: { documentId: Id }): Promise<Result<BlindSheet>>
confirmReceipt(ctx: Ctx, input: { idempotencyKey: string; documentId: Id; lines: ReceiptLineInput[];
  photoIds: Id[]; clientCreatedAt: IsoDateTime }):
  Promise<Result<{ receiptId: Id; next: 'invoice' | 'result'; comparison: Comparison | null }>>   // CONFLICT {by, at}; FORBIDDEN автору
receiveUnplanned(ctx: Ctx, input: { idempotencyKey: string; supplierId: Id; lines: ReceiptLineInput[];
  photoIds: Id[]; clientCreatedAt: IsoDateTime }): Promise<Result<{ receiptId: Id; purchaseId: Id; next: 'invoice' }>>
submitInvoice(ctx: Ctx, input: { receiptId: Id; invoiceNumber: string; photoIds: Id[];
  lines: { productId: Id; incomingLineId: Id | null; invoiceQty: Qty; invoicePrice: Money | null }[];
  invoiceTotal: Money | null }): Promise<Result<{ comparison: Comparison }>>
recount(ctx: Ctx, input: { idempotencyKey: string; receiptId: Id;
  lines: { productId: Id; qty: number; unit?: string | null; pieces?: number | null; pieceWeights?: Qty[] | null }[] }):
  Promise<Result<{ comparison: Comparison }>>                                         // один раз, тот же день, только строки вне допуска
getComparison(ctx: Ctx, input: { receiptId: Id }): Promise<Result<Comparison>>
correctReceipt(ctx: Ctx, input: { receiptId: Id; lines: ReceiptLineInput[]; reason: string }): Promise<Result<{ comparison: Comparison }>>  // админ
// внутренние:
recomputeForIncoming(tx: Tx, ctx: Ctx, args: { incomingDocumentId: Id }): Promise<void>   // после исправления закупки или отгрузки
recordInventoryDifferences(tx: Tx, ctx: Ctx, args: { inventoryId: Id; locationId: Id;
  lines: { productId: Id; expectedQty: Qty; countedQty: Qty; diffPieces: number | null; pricePerUnit: Money | null }[] }): Promise<{ discrepancyId: Id | null }>
runOverdueCheck(tx: Tx, sys: SysCtx): Promise<{ raised: number }>
resolveDiscrepancy(tx: Tx, ctx: Ctx, args: { discrepancyId: Id; resolution: 'supplier_claim' | 'employee_fault' | 'write_off' | 'accept_surplus' | 'accepted';
  employeeUserId: Id | null; comment: string | null }): Promise<void>                  // зовётся из обработчика тревоги
```

**`movement`**

```ts
type QtyLine = { productId: Id; qty: number; unit?: string | null; pieces?: number | null; pieceWeights?: Qty[] | null };
type RequestView = { id: Id; number: number; status: 'submitted' | 'in_progress' | 'done' | 'closed' | 'cancelled';
  locationName: string; urgent: boolean; urgentReason: string | null; note: string | null; createdAt: IsoDateTime;
  lines: { id: Id; productName: string; unit: BaseUnit; qty: Qty; shippedQty: Qty;
    source: { kind: 'location'; name: string } | { kind: 'purchaser' };
    state: 'waiting' | 'picking' | 'in_transit' | 'received' | 'at_purchaser' | 'purchased' | 'closed' }[] };
type PickList = { requestId: Id; number: number; toLocation: { id: Id; name: string }; urgent: boolean;
  lines: { requestLineId: Id; productId: Id; productName: string; unit: BaseUnit; hasPieces: boolean;
    requested: Qty; shipped: Qty; remaining: Qty; bookBalance: Qty | null }[];
  workers: { id: Id; fullName: string }[] };
type LocationHome = { location: Location; awaiting: AwaitingItem[]; toPick: { requestId: Id; number: number;
  fromName: string; urgent: boolean; lineCount: number; createdAt: IsoDateTime }[];
  myRequests: { requestId: Id; number: number; status: RequestView['status']; updatedAt: IsoDateTime }[];
  explanationsRequested: AlertView[]; openInventoryId: Id | null };
type InventorySheet = { inventoryId: Id; kind: 'opening' | 'regular'; startedAt: IsoDateTime;
  lines: { productId: Id; productName: string; unit: BaseUnit; hasPieces: boolean; qty: Qty | null; pieces: number | null }[] };
type InventoryResult = { inventoryId: Id; kind: 'opening' | 'regular'; movementsDuringCount: number;
  lines: { productId: Id; productName: string; expected: Qty; counted: Qty; diff: Qty; value: Money | null }[];
  shortageValue: Money | null; surplusValue: Money | null };

getLocationHome(ctx: Ctx): Promise<Result<LocationHome>>
createRequest(ctx: Ctx, input: { idempotencyKey: string; lines: { productId: Id; qty: number; unit?: string | null }[];
  urgent: boolean; urgentReason: string | null; note: string | null }):
  Promise<Result<{ requestId: Id; number: number; routes: { source: { kind: 'location'; id: Id; name: string } | { kind: 'purchaser' }; lineCount: number }[] }>>
getRequest(ctx: Ctx, input: { requestId: Id }): Promise<Result<RequestView>>
cancelRequest(ctx: Ctx, input: { requestId: Id; reason: string | null }): Promise<Result<void>>
closeRequestRemainder(ctx: Ctx, input: { requestId: Id; reason: string }): Promise<Result<void>>
getPickList(ctx: Ctx, input: { requestId: Id }): Promise<Result<PickList>>
ship(ctx: Ctx, input: { idempotencyKey: string; kind: 'by_request' | 'without_request' | 'return'; requestId: Id | null;
  toLocationId: Id; lines: (QtyLine & { requestLineId?: Id | null })[];
  reasonCode: 'spoiled' | 'defect' | 'excess' | 'other' | null; reasonText: string | null; photoIds: Id[];
  carrier: { workerId: Id; pin: string }        // у точки есть активные работники
         | { unsignedReason: string }           // «Грузчика нет» — только там же, с причиной
         | { text: string };                    // у точки работников нет
  overdraftConfirmed: boolean; clientCreatedAt: IsoDateTime }):
  Promise<Result<{ documentId: Id; number: number; tasksCreated: number }>>
  // PIN_INVALID {attemptsLeft} | RATE_LIMITED {retryAt} | VALIDATION {meta.overdraft: {productId, book, shipping}[]}
correctTransfer(ctx: Ctx, input: { documentId: Id; lines: QtyLine[]; reason: string | null }): Promise<Result<{ revision: number }>>
cancelTransfer(ctx: Ctx, input: { documentId: Id; reason: string }): Promise<Result<void>>
returnToSupplier(ctx: Ctx, input: { idempotencyKey: string; supplierId: Id; purchaseDocumentId: Id | null; lines: QtyLine[];
  reasonCode: 'defect' | 'spoiled' | 'wrong_item' | 'other'; reasonText: string | null; photoIds: Id[];
  overdraftConfirmed: boolean; clientCreatedAt: IsoDateTime }): Promise<Result<{ documentId: Id; number: number }>>
issueToWorker(ctx: Ctx, input: { idempotencyKey: string; workerId: Id; pin: string; lines: QtyLine[];
  overdraftConfirmed: boolean; clientCreatedAt: IsoDateTime }): Promise<Result<{ documentId: Id; number: number }>>   // PIN_INVALID | RATE_LIMITED
recordOutput(ctx: Ctx, input: { idempotencyKey: string; lines: (QtyLine & { workerId?: Id | null })[];
  clientCreatedAt: IsoDateTime }): Promise<Result<{ documentId: Id; number: number }>>
writeOff(ctx: Ctx, input: { idempotencyKey: string; lines: QtyLine[]; reasonCode: 'spoiled' | 'broken' | 'expired' | 'waste' | 'other';
  reasonText: string | null; photoIds: Id[]; overdraftConfirmed: boolean; clientCreatedAt: IsoDateTime }):
  Promise<Result<{ documentId: Id; number: number }>>
cancelRecent(ctx: Ctx, input: { documentId: Id; reason: string }): Promise<Result<void>>   // автор ≤ 2 ч: output, write_off, supplier_return; админ — они и issue
startInventory(ctx: Ctx, input: { idempotencyKey: string }): Promise<Result<InventorySheet>>   // CONFLICT, если уже идёт
getInventory(ctx: Ctx, input: { inventoryId: Id }): Promise<Result<InventorySheet>>
saveInventoryCounts(ctx: Ctx, input: { inventoryId: Id; counts: { productId: Id; qty: number | null; unit?: string | null; pieces?: number | null }[] }):
  Promise<Result<{ savedAt: IsoDateTime }>>
finishInventory(ctx: Ctx, input: { inventoryId: Id; blanks: 'block' | 'keep_book' }): Promise<Result<InventoryResult>>
cancelInventory(ctx: Ctx, input: { inventoryId: Id; reason: string }): Promise<Result<void>>
```

**`alerts`**

```ts
type AlertType = 'receipt_discrepancy' | 'price_growth' | 'purchase_duplicate' | 'receipt_total_mismatch'
  | 'not_received' | 'transfer_without_request' | 'unplanned_delivery' | 'inventory_shortage';
type AlertStatus = 'open' | 'waiting_explanation' | 'resolved' | 'auto_closed';
type AlertActionDef = { id: string; labelKey: string; needsComment?: boolean; needsEmployee?: boolean;
  isAsk?: boolean;                                   // «Спросить …» — не закрывает, ждёт объяснения
  availableWhen?: (alert: AlertView) => boolean };
type AlertView = { id: Id; type: AlertType; status: AlertStatus; createdAt: IsoDateTime; openMinutes: number;
  location: { id: Id; name: string } | null; document: { id: Id; type: DocType; number: number } | null;
  product: { id: Id; name: string } | null; responsible: { userId: Id; name: string } | null;
  data: Record<string, unknown>;                     // цены, проценты, суммы — по виду
  actions: { id: string; labelKey: string; needsComment: boolean; needsEmployee: boolean }[];   // уже отфильтрованы
  explanation: { text: string; at: IsoDateTime; by: string } | null;
  resolution: { actionId: string; comment: string | null; employeeName: string | null; by: string; at: IsoDateTime } | null };
type NotificationKind = 'alert_new' | 'explanation_requested' | 'explanation_given' | 'task_new' | 'incoming'
  | 'receipt_overdue' | 'discrepancy_on_mine' | 'short_delivery' | 'request_progress' | 'suggestion_new' | 'suggestion_status';

// при старте (initDomain):
registerAlertType(def: { type: AlertType; actions: AlertActionDef[];
  onAction?: (tx: Tx, ctx: Ctx, alert: AlertView, actionId: string,
              input: { comment: string | null; employeeUserId: Id | null }) => Promise<void> }): void
// внутренние:
raise(tx: Tx, args: { type: AlertType; dedupeKey: string; at: Date; locationId?: Id | null; documentId?: Id | null;
  productId?: Id | null; responsibleUserId?: Id | null; data: Record<string, unknown> }): Promise<{ alertId: Id; created: boolean }>
autoClose(tx: Tx, args: { dedupeKey: string; reasonKey: string; at: Date }): Promise<void>
notify(tx: Tx, args: { to: { userIds?: Id[]; roles?: Role[]; locationId?: Id }; kind: NotificationKind;
  payload: Record<string, unknown>; at: Date }): Promise<void>
// команды:
listAlerts(ctx: Ctx, input: PageReq & { status?: AlertStatus[]; type?: AlertType[]; locationId?: Id; from?: LocalDate; to?: LocalDate }):
  Promise<Result<Page<AlertView>>>
getAlert(ctx: Ctx, input: { alertId: Id }): Promise<Result<AlertView>>
act(ctx: Ctx, input: { alertId: Id; actionId: string; comment?: string | null; employeeUserId?: Id | null }): Promise<Result<AlertView>>
explain(ctx: Ctx, input: { alertId: Id; text: string }): Promise<Result<AlertView>>        // только ответственный
listMyExplanationRequests(ctx: Ctx): Promise<Result<AlertView[]>>
listNotifications(ctx: Ctx, input: PageReq): Promise<Result<Page<{ id: Id; kind: NotificationKind; payload: Record<string, unknown>;
  createdAt: IsoDateTime; read: boolean; href: string | null }>>>
markNotificationsRead(ctx: Ctx, input: { ids: Id[] | 'all' }): Promise<Result<void>>
```

Обработчики действий регистрируют владельцы причин: `receiving` — `receipt_discrepancy`
(зовёт `resolveDiscrepancy`), `movement` — `inventory_shortage` (тоже зовёт
`receiving.resolveDiscrepancy`; «Принято» → `accepted`), `purchasing` —
`purchase_duplicate` («Дубль» отменяет закупку в пути); остальные виды — только метка.

**`reports`**

```ts
type ColumnType = 'text' | 'number' | 'qty' | 'money' | 'percent' | 'datetime' | 'date' | 'status' | 'link' | 'flags';
type ColumnDef = { id: string; labelKey: string; type: ColumnType; unitColumn?: string; totals?: boolean };
type FilterDef = { id: string; labelKey: string;
  type: 'period' | 'location' | 'product' | 'supplier' | 'person' | 'status' | 'docType' | 'flag' | 'text' | 'datetimeRange';
  required?: boolean; default?: unknown };
type ReportId = 'journal' | 'balances' | 'received' | 'pluses_minuses' | 'purchases' | 'price_history' | 'purchasers'
  | 'receipts' | 'discrepancies' | 'transfers' | 'requests' | 'write_offs_returns' | 'issues_output' | 'inventories'
  | 'alerts' | 'suggestions' | 'users' | 'workers' | 'locations' | 'products' | 'suppliers' | 'min_stock'
  | 'my_history' | 'my_purchases' | 'my_requests';
type ReportDefinition = { id: ReportId; titleKey: string; columns: ColumnDef[]; filters: FilterDef[];
  access: (actor: Actor) => boolean; scope: (actor: Actor) => { locationId?: Id; authorUserId?: Id } | null };
type Dashboard = {
  tiles: { receivedValue: Money; receiptsCount: number; shortageValue: Money; surplusValue: Money;
    priceGrowthCount: number; priceGrowthMaxPct: number | null; openAlerts: number; oldestOpenMinutes: number | null;
    inTransit: number; overdue: number; writtenOffValue: Money; withoutTask: number; withoutReceipt: number; photoFlagged: number;
    unsignedShipments: number; byAdmin: number };
  pending: AlertView[];                                                                  // «Ждут вашего решения»
  byLocation: { locationId: Id; name: string; receivedValue: Money; shippedValue: Money; shortageValue: Money;
    surplusValue: Money; writtenOffValue: Money; overdue: number; openAlerts: number; red: boolean }[];
  byProduct: { productId: Id; name: string; unit: BaseUnit; receivedQty: Qty; receivedValue: Money; shortageQty: Qty;
    shortageValue: Money; surplusValue: Money; priceGrowthMaxPct: number | null; lastPrice: Money | null }[];  // 10 с наибольшим минусом
  daily: { date: LocalDate; receivedValue: Money; shortageValue: Money }[] };              // 30 дней до конца периода
type Badges = { notifications: number; openAlerts: number; tasks: number; explanations: number;
  awaitingReceipt: number; toPick: number; newSuggestions: number };

REPORTS: Record<ReportId, ReportDefinition>
getAdminDashboard(ctx: Ctx, input: { from: LocalDate; to: LocalDate; locationId: Id | null; productId: Id | null }): Promise<Result<Dashboard>>
runReport(ctx: Ctx, input: { reportId: ReportId; filters: Record<string, unknown>; page?: PageReq }):
  Promise<Result<{ columns: ColumnDef[]; rows: Record<string, unknown>[]; totals: Record<string, unknown> | null; nextCursor: string | null }>>
exportReport(ctx: Ctx, input: { reportId: ReportId; filters: Record<string, unknown> }):
  Promise<Result<{ fileName: string; stream: ReadableStream<Uint8Array> }>>              // VALIDATION 'export.too_many_rows'
getBadges(ctx: Ctx): Promise<Result<Badges>>
```

**`feedback`**

```ts
type SuggestionView = { id: Id; text: string; photoFileId: Id | null; screen: string; status: 'new' | 'accepted' | 'rejected';
  reply: string | null;
  author: { kind: 'user'; userId: Id; name: string; role: Role; locationName: string | null }
        | { kind: 'worker'; workerId: Id; name: string; locationName: string; recordedBy: { userId: Id; name: string } };
  createdAt: IsoDateTime; statusChangedAt: IsoDateTime | null; statusChangedBy: string | null };
submitSuggestion(ctx: Ctx, input: { idempotencyKey: string; text: string; photoFileId: Id | null; screen: string;
  from: { kind: 'self' } | { kind: 'worker'; workerId: Id; pin: string };   // worker — только склад и цех, работник своей точки
  clientCreatedAt: IsoDateTime }): Promise<Result<{ id: Id }>>             // PIN_INVALID {attemptsLeft} | RATE_LIMITED {retryAt}
listMySuggestions(ctx: Ctx): Promise<Result<SuggestionView[]>>             // свои и записанные мной от работников
listSuggestions(ctx: Ctx, input: PageReq & { status?: SuggestionView['status'][] }): Promise<Result<Page<SuggestionView>>>
setSuggestionStatus(ctx: Ctx, input: { id: Id; status: SuggestionView['status']; reply?: string | null }): Promise<Result<void>>
```

**`web`: HTTP API** (стабильные маршруты; всё остальное — server actions, которые только
зовут команды домена и возвращают их `Result`)

```
POST /api/purchases                 multipart: payload = JSON PurchaseInput (photos[].fileId = "local:<n>"),
                                    photo_<n> = файл, photo_<n>_meta = {exifTakenAt, fileModifiedAt, role}
                                    → Result<{ documentId, number, status }>; фото + документ одной транзакцией;
                                    идемпотентно по payload.idempotencyKey (и фото — по "<key>:<n>")
GET  /api/purchaser/bootstrap       → Result<PurchaseBootstrap>
POST /api/photos                    multipart: file, meta = {idempotencyKey, purpose, exifTakenAt, fileModifiedAt}
                                    → Result<{ fileId, takenAt, takenAtSource }>
GET  /api/files/:id                 → изображение (права — files.readPhoto); Cache-Control: private
GET  /api/reports/:reportId/export  ?<фильтры> → .xlsx потоком
GET  /api/badges                    → Result<Badges>
GET  /api/health                    → { ok: true, db: boolean }
```

**`web`: UI-кит** — общие компоненты; тикеты экранов берут их, а не пишут свои.

```tsx
<Screen titleKey backHref? primaryAction?>        // шапка: заголовок, колокольчик, AdminSendButton (не у admin); нижнее меню роли
<AdminSendButton />                                // форма предложения; сама подставляет экран и время; на складе и в цехе — «От кого: я / работник» + PinPad
<ActingBanner />                                   // «Вы работаете за: <точка> (админ)» и «Выйти»; виден только админу с выбранной точкой
<QtyInput product value onChange />                // запятая и точка, единица, выбор упаковки; у hasPieces — штуки, кг, режим «по одной»
<MoneyInput value onChange />                      // ввод в рублях, наружу — копейки
<ProductPicker products frequentIds? onPick onCreateNew? />
<SupplierPicker suppliers recentIds? onPick onCreateNew? />
<PhotoCapture purpose mode="camera" | "any" onCaptured={(p: { blob: Blob; exifTakenAt: string | null; fileModifiedAt: string | null }) => void} />
<PinPad workerName linesSummary onSubmit={(pin: string) => Promise<Result<unknown>>} onReject />
<DataTable reportId initialFilters? />             // колонки и фильтры из REPORTS, подгрузка, карточки на телефоне, «Выгрузить в Excel»
<AlertCard alert onActed />                        // кнопки из alert.actions, комментарий и выбор сотрудника по требованию
<ComparisonTable comparison />                     // заказано / ожидалось / пришло / разница, цвета
<EmptyState titleKey actionHref? actionLabelKey? />
<StatusBadge status />
<NetworkBanner />                                  // нет связи; «ждут отправки: N»; «данные от …»
<DraftPrompt draftKey onRestore onDiscard />
```

**`web`: офлайн-клиент** (только браузер)

```ts
outbox.enqueuePurchase(item: { idempotencyKey: string; userId: Id; payload: PurchaseInput;
  photos: { blob: Blob; exifTakenAt: string | null; fileModifiedAt: string | null; role: 'receipt' | 'invoice' | 'goods' }[] }): Promise<void>
outbox.flush(currentUserId: Id): Promise<{ sent: number; failed: number; waitingLogin: number }>
outbox.list(userId: Id): Promise<{ idempotencyKey: string; state: 'pending' | 'failed'; error: DomainError | null; savedAt: string }[]>
outbox.remove(idempotencyKey: string): Promise<void>
outbox.subscribe(listener: () => void): () => void
bootstrapCache.get(): Promise<PurchaseBootstrap | null>;  bootstrapCache.set(b: PurchaseBootstrap): Promise<void>
drafts.save(key: string, value: unknown): void;  drafts.load<T>(key: string): T | null;  drafts.clear(key: string): void
```

**`testkit`** (только тесты; все тикеты пишут тесты на нём)

```ts
resetDb(): Promise<void>
makeWorld(): Promise<World>
type World = {
  ctx: { admin: Ctx; admin2: Ctx; purchaser: Ctx; purchaser2: Ctx; warehouse: Ctx; cex: Ctx; rest1: Ctx; rest2: Ctx; market: Ctx };
  loc: { warehouse: Id; cex: Id; rest1: Id; rest2: Id; market: Id };
  workers: { loader: { id: Id; pin: string }; cexWorkers: { id: Id; pin: string }[] };      // 1 грузчик, 3 работника цеха
  products: { rice: Id;         // кг, упаковка «мешок» 25 кг, отпускает склад
              water: Id;        // шт, упаковка 6 шт, отпускает склад
              lambCarcass: Id;  // мясо, штуки и вес, без источника (закупщик)
              lambMeat: Id;     // мясо, кг, отпускает цех
              milk: Id };       // л, без источника
  suppliers: { meatYard: Id; dairy: Id; marketSeller: Id };
  setNow(d: Date): void };       // двигает clock для всех ctx
fakePhoto(ctx: Ctx, opts?: { takenAt?: Date | null; purpose?: PhotoPurpose }): Promise<Id>
```

**Швы для тестов.** Шов один — **публичные функции слоя домена** (команды и чистые функции
`computePurchaseWarnings`, `toBaseQty`, `parseQty`) с `Ctx` нужной роли против настоящей
базы `erp_test`, через `testkit`. Внутренние функции отдельно не тестируются — их поведение
видно через команды. Всё, чего в домене нет (офлайн-очередь, PIN-клавиатура в руках
работника, камера, число экранов, языки), проверяют e2e из §18 — через браузер, а не новым
швом.


## Что построили таски

<!-- заполняет оркестратор после каждого таска -->

## Из таска 01 — каркас

- Версии: next 16.5, react 19.3, TypeScript 6.0, zod 4.6, vitest 5.1, eslint 9.39. В Next 16 `middleware.ts` устарел — проверка Origin и `did` живут в `src/proxy.ts`.
- `@/domain/platform` — всё из «Границ» плюс: `registerJob(name, everyMs, fn(sys))`, `startJobs()`, `pingDb()`, `validationError(zodError)`, `ERROR_MESSAGE_KEYS`, `HTTP_STATUS_BY_CODE`, `DEFAULT_THRESHOLDS` / `Thresholds`, `DEFAULT_CURRENCY`, массивы `ROLES`, `DOC_TYPES`, `DOC_STATUSES`, `REQUEST_STATUSES`, `TASK_STATUSES` и др. — бери оттуда, не объявляй свои. `Tx` — настоящий тип транзакции Drizzle. Браузерный код импортирует только `platform/types` и `platform/result`.
- Коды `SETUP_REQUIRED` и `SETUP_DONE` → HTTP 409.
- `@/db/client`: `getDb()`, `closeDb()`; `@/db/schema` — все таблицы §19. У временных колонок нет DEFAULT в базе: домен всегда пишет `ctx.now`. `files.path` — относительно `UPLOAD_DIR`.
- Миграции: `drizzle/0000_schema.sql`, `0001_number_sequences.sql`, `0002_append_only_guards.sql` (+ поправки D01/D02). Владелец всех миграций — таск 01; новая потребность в схеме → `BLOCKED` с точным DDL.
- testkit: `resetDb`, `makeWorld`, `fakePhoto`, тип `World`, `WORLD_PASSWORD` (логин каждого = его ключ в ctx).
- i18n: cookie `locale`, action `setLocaleCookie`, `formatMoney` / `formatQty` / `formatDateTime(…, { timeZone })` — экраны передают `settings.timezone` сами (у next-intl по умолчанию UTC).
- UI-кит `src/ui/kit/`: Screen, EmptyState, StatusBadge, QtyInput, MoneyInput, ProductPicker, SupplierPicker, SearchPicker, PinPad, NetworkBanner, DraftPrompt, FormStatus, FieldError, NoAccess, nav, tone; `useSubmit(send(key))` + `FormStatus`/`FieldError`; `guardAction(name, fn)` → `ActionResponse = Result | { crash: { requestId } }`; `drafts` / `draftKey(route, docId)`; `ViewerProvider` / `useViewer`.
- Заглушки для следующих тасков: `SessionGate` (`src/ui/identity/`) — сюда таск 02 вешает проверку сессии, не трогая layout; `ActingBanner`; `Bell` (`src/ui/badges/`); `AdminSendButton` (`src/ui/feedback/`); `src/app/page.tsx`; страница `/no-access`.
- D01/D02 (миграции `0003_entity_events.sql`, `0004_d01_d02_guards.sql`): `recordEntityEvent(tx, ctx | sys, ev: EntityEventInput)` из `@/domain/platform` — время `ctx.now`, автор `ctx.actor.userId` или `null` у `SysCtx`; `EVENT_ENTITIES` / `EventEntity`; таблица `entity_events` (Drizzle `entityEvents` в `src/db/schema/platform.ts`) — только вставка. У `documents`: `photo_flag` один раз из `null`; 8 полей шапки — только в том `UPDATE`, где `current_revision` +1. **Запись старой шапки в `document_events` (`revised`, `data.before`) триггер не проверяет — это обязанность `reviseDocument` и тест таска журнала.** Писать в `entity_events` мимо `recordEntityEvent` нельзя — соглашение, линтом не закреплено.
- После ревью: `<PinPad … timeZone />` — **обязательный** проп `timeZone` (передавай `settings.timezone`), время блокировки идёт через `formatDateTime`. `useSubmit(send, { idempotencyKey?, onDone?, timeoutMs? })`; `SUBMIT_TIMEOUT_MS` (20 с) → `offline` с тем же ключом; `withTimeout`, `SubmitTimeoutError`, `isNetworkFailure`. Списки `DOC_KINDS`, `ALERT_STATUSES`, `DISCREPANCY_STATUSES`, `SUGGESTION_STATUSES` в `platform/types`; подписи — `common.docKind`, `common.alertStatus`, `common.discrepancyStatus`, `common.suggestionStatus`. Миграция `0005_revision_step.sql`: `current_revision` только +1.
- **`StatusBadge` пока принимает статусы только документов, заявок и задач.** Расширить его на статусы тревог, расхождений и предложений (все три сразу, цвет по смыслу из `tone`) разрешено таску 03 — файл `src/ui/kit/StatusBadge.tsx` добавлен в его зону; остальной кит по-прежнему только у таска 01.


## Из таска 02 — вход, люди, точки, товары

- `@/domain/identity` — всё из «Границ» плюс `getSession(token, now) → { actor, mustChangePassword } | null`, `isPerformedByAdmin(ctx)` (= `actor.role === 'admin'` — для `performed_by_admin` в журнале), `DEFAULT_SETUP_LOCATIONS`, `ROLE_LOCATION_TYPES`, `WORKER_LOCATION_TYPES`. Область `can()` принимает ещё `locationType?` и `responsibleUserId?`.
- **`verifyWorkerPin`: при неверном PIN вызывающий возвращает `Result`, а не бросает** — иначе откатится и запись о неудачной попытке (блокировка перестанет считать).
- `@/domain/catalog` — всё из «Границ», кроме импорта, плюс `qtyError(value, unit)`, `STOCK_LOCATION_TYPES`, `SOURCE_LOCATION_TYPES`, `normName`. Браузер импортирует только `catalog/units` и `catalog/types`. `recordChange(tx, entry)` — внутренний, в `catalog/internal`. `setLocationActive` для таска 09: `CONFLICT` с ключом `catalog.location.inTransit`, `meta { inTransit }`.
- `@/ui/identity/server`: `getSessionState()`, `currentCtx()`, `adminCtx()`, `actionCtx(): Result<Ctx>` (обновляет `sid`), `homeFor(role)`. Cookies: `sid`, `act_as` (`'purchaser'` или id точки). `@/ui/identity/EntityForm`: `EntityForm`, `ActionButton`, `toNumber`.
- Охрана маршрутов: редиректы (первый запуск, вход с адресом возврата, временный пароль) делает клиентский `GateRedirect` в `SessionGate`. **Каждый защищённый layout сам:** `currentCtx()` → `null` — ничего не рисует; чужая роль/точка — `<NoAccess />`. `/no-access` освобождён от охраны.
- `/` — это `src/app/route.ts` (HTTP 307 на `homeFor(role)`), **`src/app/page.tsx` удалён** — не создавать заново. Пока нет `/a`, админ после настройки попадает на `/a/directory/users`; таск 11 меняет `homeFor('admin')` на панель.
- Справочники без колонки ключа идемпотентности: id новой строки выводится из (сущность, автор, ключ); повтор упирается в первичный ключ и возвращает `replayed: true`.
- `seed:demo` требует пройденной настройки; пароли и PIN демо случайные и не печатаются — админ сбрасывает их сам.
- `idempotentId(...)` и `uniqueViolation(...)` пока живут в `@/domain/identity/idempotency` — **бери оттуда, не пиши свои** (перенос в `platform` — в долге).
- После ревью: `safeNext(next, origin)` и `clientIp(headers)` — в `src/ui/identity/request.ts` (адрес возврата только своего origin; IP — крайний правый элемент `x-forwarded-for`). `pinLocks(db, { workerIds, now })` в `identity/attempts.ts` — блокировки PIN списком, одним запросом. `seed:demo` кладёт всё только на свои точки «[демо] …».
- **Для владельцев отчётов (таски 05, 06, 09, 10, 11):** движок `reports` перекрывает областью сервера только фильтр «Точка». Если отчёт ограничен автором (`scope.authorUserId` — например, закупщик видит только свои), **запрос обязан фильтровать по нему сам**, и нужен тест «тот же отчёт от чужого сотрудника не показывает чужих строк».

## Из таска 03 — журнал, фото, тревоги

- `@/domain/ledger` — всё из «Границ» плюс `postMovements(tx, { documentId, at? })`, `lockDocument`, `hasMovements`, `DomainFailure` / `fail()` / `catchFailure()` (внутренние функции бросают `DomainFailure`, команды превращают его в `Result`). `DocumentDraft.clientSentAt?` (D03, хранится в событии `created`). `DocumentView`: `marks { clockSkew, offline, photoNotFromCamera, performedByAdmin, notBlind, cancelled, revised }`, `clockSkewMinutes`, `offline`, `recordedOfflineAt`, `clientSentAt`, `revisions[].header`, `refNames`. `OFFLINE_DELAY_MINUTES = 5`.
- `ledger/access.ts`: `toLocationOf(doc)` (= `toLocationId ?? locationId`), `fromLocationOf(doc)`, `isBlindFor(ctx, doc)` — **единственное определение «куда» и слепоты**; приёмка, счётчики и файлы берут их, своих не пишут.
- **Порядок блокировок (во избежание взаимной блокировки):** сначала строки документов `FOR UPDATE` (`lockDocument`), потом все затронутые точки **одним** вызовом в отсортированном порядке (`pg_advisory_xact_lock(7001, hashtext(locationId))` — его ставит запись движений сама). Команда, проводящая документы двух точек в одной транзакции, соблюдает этот порядок. Повтора при `40P01` в `withTx` нет.
- `createDocument` — внутренняя: `clientCreatedAt` / `clientSentAt` проверяет как ISO-время **бизнес-команда** (zod) до вызова.
- `@/domain/files`: `storePhoto` / `storePhotoInTx`, `readPhoto` (отказывает принимающей стороне непринятого входящего — D04), `photoTimeFlag`, `PHOTO_PURPOSES`, `MAX_PHOTO_BYTES`, задача `files.deleteOrphanPhotos` (24 ч). HTTP: `POST /api/photos` → `Result<{ fileId, takenAt, takenAtSource }>`, `GET /api/files/:id`.
- `@/ui/files`: `<PhotoCapture purpose mode="camera"|"any" onCaptured onRemoved? />`, `preparePhoto(file)`. Первый экран-хозяин (таск 05) пишет e2e на съёмку.
- `@/domain/alerts`: `registerAlertType({ …, fields })`, `raise`, `autoClose`, `act`, `explain`, `listAlerts`, `getAlert`, `listMyExplanationRequests`, `notify`, `listNotifications`, `markNotificationsRead`, `ALERT_TYPES`, `ALERT_ACTIONS`, `NOTIFICATION_KINDS`. **Каждое поле `data` тревоги объявляй в `fields` с форматом** (`text | number | qty | money | percent | datetime`): поля `money` вырезаются у ролей без денег (§9), а необъявленный ключ уходит всем как есть. Карточка рисует `details` сама — `AlertCard` не правь.
- `@/ui/alerts`: `<AlertCard alert timeZone currencySymbol employees? onActed? />`, actions `actAlertAction`, `explainAlertAction`; `markAllReadAction`. Маршруты: `/doc/[id]` (`?tab=history`), `/notifications`, `/a/alerts?status&type&location&from&to&cursor` (карточка с якорем `#<alertId>`). Ссылки уведомлений `explanation_requested` ведут на `/p` или `/l` — их хозяева (05, 07) показывают там карточку «Объяснение».
- e2e: данные готовятся доменными функциями в процессе Playwright (`DATABASE_URL` = база e2e, `resetE2eDb`) — образец в `e2e/journal-alerts.spec.ts`.

## Из таска 04 — Excel, таблицы, колокольчик

- `@/domain/reports`: `REPORTS`, `REPORT_IDS`, `runReport`, `exportReport`, `getBadges`, `listReports(ctx)`, `getReportMeta(ctx, { reportId })`. **Определение отчёта:** `ReportDefinition.query?: ReportQuery = { page({ …args, after, limit }) → { rows, keys }, count(args), totals?(args) }`; помощник `sqlReport({ base, toRow, enrich? })` в `reports/queries/sql` (база обязана отдавать текстовые `sort_key` и `row_id`). Таски-владельцы данных дописывают `query` в готовые `defs/<id>.ts` — колонки, фильтры, доступ уже объявлены. `ColumnDef.enumKey / emptyKey`, `FilterDef.options / enumKey`; подписи `reports.col.<id>`, `reports.filter.<id>`, `reports.title.<id>`. Итоги в файле и на экране — из одного `query.totals`.
- **«Ждут приёмки»:** `awaitingReceiptWhere(locationId)` в `reports/awaiting.ts` — «заказано» и «в пути», «куда» = `to_location_id`, иначе своя точка документа (то же правило, что `toLocationOf`, переписанное на SQL). **Список «Ждут приёмки» таска 07 берёт это условие, своего не пишет.**
- `@/domain/catalog`: `importProductsPreview`, `importProductsCommit`, `productImportTemplate`, `IMPORT_COLUMNS`, `ImportError`; `translator(locale)` в `catalog/translate.ts` — единственная функция перевода по словарю для файлов (выгрузка, шаблон).
- `@/ui/table`: `<DataTable reportId initialFilters? />` (серверный), `loadReportPageAction(reportId, filters, cursor)` — **только читает сессию** (обновление cookie в action заставляет Next перерисовать страницу и сбрасывает таблицу), `filtersToQuery` / `queryToFilters` (период — `period_from` / `period_to`, флаг — `'1'`); применённые фильтры живут в адресе страницы. Ниже 640 px — карточки.
- `@/ui/badges`: `<Bell />`, `<NavCount href />`, `useBadges(enabled)` — один опрос `/api/badges` раз в 60 с. `Screen` из кита принимает счётчик у пункта меню.
- Справочники `/a/directory/*`: один список — `DataTable`; правка — `?edit=<id>` с текущими фильтрами в адресе, формы таска 02 в панели. Импорт: `/a/directory/products/import` (предпросмотр — `POST …/import/preview`, multipart `file`; шаблон — `GET …/import/template`).
- HTTP: `GET /api/reports/:reportId/export` → `.xlsx` (отказ > 100 000 строк — ключ `reports.export.too_many_rows`), `GET /api/badges` → `Result<Badges>`.

## Из таска 06 — «Adminga jo'natish» и предложения

- `@/domain/feedback`: `submitSuggestion(ctx, { idempotencyKey, text, photoFileId, screen, from: { kind: 'self' } | { kind: 'worker', workerId, pin }, clientCreatedAt })`, `listMySuggestions(ctx)`, `listSuggestions(ctx, { status?, cursor? })` (испорченный курсор → `VALIDATION`), `setSuggestionStatus(ctx, { id, status, reply? })`; `SuggestionView`, `SuggestionStatus`, `SUGGESTION_TEXT_MAX`, `SUGGESTION_REPLY_MAX`, `SUGGESTION_WORKER_RECORDER_ROLES`. События — `entity_events` `suggestion`: `created`, `status_changed`.
- `AdminSendButton` рисует `Screen` в шапке у всех ролей, кроме админа; панель — в `document.body` (иначе нижнее меню телефона закрывает «Отправить»). Черновик привязан к `userId`; ключ — по отправителю и тексту, живёт до успеха.
- `<PinPad … prompt? />` — необязательный свой вопрос вместо «Вы получаете: …» (либо `linesSummary`, либо `prompt`).
- `hrefFor`: `suggestion_new` → `/a/suggestions`, `suggestion_status` → `/profile/suggestions`. `<ListError />` в `@/ui/feedback` — ошибка списка вместо пустого состояния.
- `messages/*.json` — **плоские**: имя файла = пространство имён, обёртка `{ "feedback": … }` внутри файла ломает подписи (экран показывает сырые ключи).
- **Проверка занятости машины: `pgrep -f "<шаблон>" > /dev/null && echo busy || echo free`, а не `pgrep -fl`** — `-l` печатает командные строки чужих процессов вместе с ключами из окружения.

## Из таска 05 — закупка с телефона (до ревью-правки; дополнится после)

- **Правки вне зоны, одобренные после ревью:** `ledger`: `DocumentDraft.eventData?` и `reviseDocument({ …, eventData? })` — добавочные данные в событие `created` / `revised` (служебные ключи не перезаписываются); так D05 хранит `data.taskAllocation`. `alerts/registry.ts` и `domain/init.ts`: реестр тревог и флаг `initDomain` живут на `globalThis` — **Next даёт instrumentation и обработчикам запросов разные копии модулей**, и без этого реестр в маршрутах пуст (закупка с тревогой падала с 500). Цена: в dev при горячей перезагрузке обработчики тревог остаются старыми до перезапуска сервера.
- `@/domain/purchasing`: `submitPurchaseWithPhotos(ctx, { payload: PurchaseInput, photos: PurchasePhotoUpload[] })`, `checkPurchase`, `submitPurchase`, `correctPurchase`, `cancelPurchase`, `createTasks(tx, ctx | sys, drafts)`, `listTasks`, `takeTask` (`CONFLICT purchasing.task.takenByOther`), `releaseTask`, `cancelTask`, `getPurchaserHome`, `getPurchaseBootstrap`, `getPriceHistory`, `shareText`, `computePurchaseWarnings` (чистая, работает и в браузере). Ключи дедупликации тревог — `<type>:<documentId>`. События задач: `purchased`, `returned`, `reopened` с `{ documentId, qty }`.
- HTTP: `POST /api/purchases` (multipart `payload`, `photo_<n>`, `photo_<n>_meta { role, exifTakenAt, fileModifiedAt }`) → `Result<{ documentId, number, status, alerts }>`; админ без «Работать за: Закупщик» — 403 `purchasing.err.actAsPurchaser`. `GET /api/purchaser/bootstrap` → `Result<PurchaseBootstrap>`.
- Веб: `purchaserAccess(): Result<Ctx>` (`src/app/p/access.ts`); **`sendPurchase(payload, photos)` в `src/app/p/purchase/send.ts` — единственная функция отправки, таск 08 ставит очередь за ней**. `<PurchaseFlow bootstrap kind taskIds timeZone />`. Маршруты `/p`, `/p/purchase`, `/p/purchases`, `/p/stock`, `/p/prices`.
- После ревью таска 05: на `/doc/[id]` (зона таска 03, правка одобрена) у закупки — `PurchaseAct` (закупка без чека показывается и печатается как «Акт закупки»), причины «сверх задачи» и разницы с чеком, и `PurchaseControls` («Исправить» → `/p/purchase?edit=<id>`, «Отменить» с причиной; автор — в статусах «Заказано» / «В пути», админ — только «Отменить»). Компоненты лежат в `src/app/p/_doc/`. Фото закупки — только свои загрузки (`purchasing.err.photoNotYours`). `priceRefs(excludeDocumentId)` — исправляемая закупка не участвует в сравнении цен. `sendPurchase` различает обрыв связи и `ServerFailure(status)`. Маршрут формы: `/p/purchase?kind=self|supplier_order&tasks=…&supplier=…`.

## Из таска 08 — закупка без сети

- **Отправка.** `sendPurchase(payload, photos, queue?: { userId, form, draftKey })` в `src/app/p/purchase/send.ts` → `{ state: 'sent', result } | { state: 'queued' } | { state: 'rejected', error }`. Новая закупка всегда идёт через очередь; прямая отправка — только запасной путь, когда IndexedDB недоступна. Исправление закупки по-прежнему — `correctPurchaseAction`.
- **Очередь** `src/offline/outbox.ts`: `enqueuePurchase`, `send(key)`, `flush(userId)`, `list(userId)` (состояния `pending | login | failed`), `get`, `remove`, `sent()`, `subscribe`. `FLUSH_EVERY_MS` = 30 000; после `MAX_SERVER_FAILURES` = 5 сбоев сервера подряд — «Не отправлено» с кодом и «Повторить»; сетевые ошибки в счёт не идут. Ключ записи — ключ повтора: три отправки → один документ.
- **Время (D03).** `clientCreatedAt` — первое «Сохранить», переживает «Открыть и исправить»; `clientSentAt` — свежий на каждой попытке.
- **Владелец.** Каждая попытка несёт заголовок `X-Outbox-Owner`; `POST /api/purchases` при несовпадении с сессией (и при пустом заголовке) отвечает как 401 — запись ждёт входа своего владельца. Владельца устройства назначает только `/p` онлайн (SW её не кэширует) или `GET /offline/whoami` (закупщик или админ «Работать за: Закупщик»; без входа 401, другим ролям 403). Форма из кэша для чужого владельца закрыта.
- **Выход и вход.** `forgetOfflineUser()` из `src/offline/reset.ts` стирает справочник с ценами, кэш `/p/purchase` и `/offline` и владельца устройства; очередь остаётся (§15). Кнопка выхода — `<LogoutForm>` из `src/offline/` (вызывает стирание до `logoutAction`, само стирание не бросает). **Любой новый путь входа или выхода обязан звать `forgetOfflineUser()`.**
- **Service worker.** `GET /sw.js` — маршрут `src/app/sw.js/route.ts` (кэш `erp-shell-<BUILD_ID>`; в продакшене без `.next/BUILD_ID` — явная ошибка). Кэширует только `/p/purchase` и `/offline`; регистрируется с `/p` и `/p/purchase`; без кэша — встроенная нейтральная страница «Нет связи · Aloqa yoʻq». API, RSC и POST не трогает.
- **Хранилище.** IndexedDB `erp-offline` (`outbox`, `bootstrap`, `drafts`). Черновик закупки с фото — `formDrafts.save/load/clear` и `purchaseDraftKey(kind, userId)`, не `drafts` кита (Blob не помещается в localStorage); «Продолжить черновик?» — свой компонент. `bootstrapCache.get/set`, `newestBootstrap`; `useOutboxRunner(userId)`, `useOutboxView(userId)`; `<PurchaserOffline userId timeZone/>`, `<OutboxStatus/>`.
- **e2e.** Офлайн-сценарии — только в проекте «телефон»; `context.setOffline(true)` в Chromium режет и запросы SW. Отказ сервера 403 имитируется `route.fulfill` с настоящей формой `Result`.
- *После ревью:* серверный маршрут `/api/purchases` импортирует константу заголовка из клиентского `@/offline/post` — работает, но константу лучше вынести в общий модуль без браузерного кода. Черновики и очередь прежнего пользователя остаются в IndexedDB (в интерфейсе не видны: ключ с userId и проверка владельца).

## Из таска 07 — приёмка вслепую и сверка

- **Команды receiving:** `listAwaitingReceipt(ctx)`, `getBlindSheet`, `confirmReceipt`, `receiveUnplanned`, `getInvoiceSheet(ctx, { receiptId })`, `submitInvoice`, `recount`, `getComparison`, `getIncomingComparison(ctx, { documentId }) → Result<Comparison | null>` (последняя действующая приёмка по `sourceDocumentId`; `null` до приёмки и пока ждёт накладную), `correctReceipt(ctx, { idempotencyKey, expectedRevision, … })`. Внутренние: `recomputeForIncoming(tx, ctx, { incomingDocumentId })`, `runOverdueCheck(tx, sys)`, `resolveDiscrepancy(tx, ctx, { … })`; чистые `isWithinTolerance(…)`, `tolerancePct`.
- **purchasing (внутренние):** `getLinePrice(tx, { incomingDocumentId, productId })`, `getValuationPrice(tx, { productId, at })`. Исправление после приёмки — только `correctPurchaseAfterReceipt(ctx, { idempotencyKey, documentId, expectedRevision, lines, reason })` (админ; импорт из `@/domain/purchasing/purchases` — в `index.ts` не вынесен); `correctPurchase` после приёмки отказывает всем. Устаревшая версия → CONFLICT `receiving.err.staleRevision`; повтор того же ключа → `replayed`, чужой ключ → CONFLICT `ledger.idempotencyKeyTaken`. Строки закупки пишут `orderedQty` из раскладки по задачам.
- **`Comparison`:** + `incomingNumber`, `recounted`, `masked`; `ComparisonLine.expected` и `.diff` — `Qty | null`; полная форма — `ComparisonLineFull`.
- **D06 — окно пересчёта.** `receiving/window.ts`: `isRecountWindowOpen(state)`, `recountWindowFor(tx, incoming, now)`. `isBlindFor(actor, doc, recountWindow?)` — пока окно открыто, принимающая сторона получает входящий документ слепым (без количеств, фото, ревизий; в событиях только вид, статус, причина); админ, автор и отправитель видят всё. **Каждый новый вызов `isBlindFor` обязан передавать окно**: по умолчанию `null` = «не слепой» после приёмки. `files/photos.ts` окно не передаёт — id фото в слепом виде недоступны.
- **D07 — деньги.** В `received` менеджер видит свои строки без суммы; пустой заголовок «Сумма» убирает таск 11 (движок отчётов).
- **Тревоги:** ключи `receipt_discrepancy:<discrepancyId>`, `not_received:<incomingId>`, `not_received:invoice:<receiptId>`; действия `purchaser_fault` / `sender_fault` с выбором сотрудника — по умолчанию `alert.responsible`; уведомления `short_delivery`, `discrepancy_on_mine`, `receipt_overdue`. `not_received` после отмены документа закрывается на следующей проверке (до 5 мин). `AlertCard` показывает логические поля как «да / нет» («ha / yo'q») — пишите настоящие `true`.
- **Маршруты:** `/l` (таск 09 добавляет свои блоки в `src/app/l/page.tsx`), `/l/receive/[documentId]` (`?receipt=<id>` → накладная или результат), `/l/receive/unplanned`; на `/doc/[id]` — `ReceivingBlock` (сверка у принятой закупки или отгрузки) и кнопки админа → `/doc/[id]/correct` (только админ) с `correctDocumentAction({ idempotencyKey, documentId, expectedRevision, lines, reason })`.
- **UI:** `<ComparisonTable comparison currencySymbol/>`, `lineTone(line)`, `<DueTimer dueAt now/>`, `<PhotoField purpose label onUploaded onRemoved/>`, `uploadReceivingPhoto(photo, purpose, key)`. В «Мои закупки» номер — колонка-ссылка `doc`.
- **e2e:** спеки, поднимающие тревоги в своём процессе, регистрируют только недостающие виды (другие спеки регистрируют `price_growth` вручную); `initDomain` защищён флагом на `globalThis`.
- **Известная связность:** purchasing ↔ receiving импортируют друг друга; `prices.ts` читает таблицы накладных receiving; `queries.ts` — таблицу `files`; `ledger/access.ts` зависит от `receiving/window` (читает базу), хотя шапка файла говорит «чистые функции».
- **Передано:** `recordInventoryDifferences` (таблица receiving) строит таск 10 — зона выдана.

## Из таска 09 — заявки, сборка, отгрузки

- **`@/domain/movement`:** `createRequest`, `getRequest` (`RequestView` + `canCancel`, `canClose`, `closedReason`, `authorName`; `lines[].shippedQty: Qty | null` — точке-заказчику `null`, пока отгрузка по строке слепа для неё: `isBlindFor` + `recountWindowFor`), `cancelRequest`, `closeRequestRemainder` (источник закрывает только свои открытые строки и свои задачи нехватки; точка автора — весь остаток; причина обязательна; закрытие источником — событие заявки `lines_closed`), `getPickList` (`urgentReason`, `packUnits`), `ship`, `correctTransfer(ctx, { idempotencyKey, documentId, expectedRevision, lines, reason })`, `cancelTransfer` (после приёмки — CONFLICT, админ исправляет), `getLocationHome` (`workers`). Типы: `RequestLineState`, `ShipInput`, `ShipResult`, `OverdraftLine`, `RETURN_REASONS`, `PHOTO_REQUIRED_REASONS`, `REASON_MIN`.
- **Отгрузка:** перерасход → VALIDATION `movement.ship.overdraft` с `meta.overdraft[]` (проверяется сервером до PIN; попытка не идёт в блокировку); повтор ключа проверяется до PIN; неверный PIN фиксируется (`withTx` коммитит возвращённую ошибку). Порядок блокировок: заявка → документ → все точки одним вызовом; исправление и отмена: документ → заявка.
- **Статус заявки** считается по строкам при чтении — `requestStatuses(tx, ids)` (то же правило, что `getRequest`); колонка `requests.status` верна только для `closed` и `cancelled`. Плитки панели (таск 11) берут `requestStatuses`.
- **Уведомления:** `notifyRequestPurchased(tx, ctx, { taskIds, documentId, documentNumber })` → `request_progress` с `progress: 'purchased'`; закупка зовёт его после проверки повтора и только на прирост раскладки (`grownTasks(before, after)`).
- **purchasing:** `ensureMinStockTask(tx, ctx | sys, { productId, locationId })` — **таск 10 зовёт после каждой записи, уменьшающей остаток**; `cancelTasksForRequestLines(tx, ctx, { requestId, lineIds?, reason })` → число снятых (купленные не трогает).
- **catalog:** смена типа точки после первой операции → CONFLICT `movement.err.locationTypeLocked`; отключение точки с документами «в пути» → CONFLICT `catalog.location.inTransit { inTransit }`.
- **Отчёты:** `transfers` (номер — ссылка; фильтр `unsigned` «без подписи грузчика»; точка — откуда или куда), `requests` (строка на строку заявки; `shipped` = отгружено или куплено; пустой `source` = закупщик; только админ), `my_requests` (`progress` «готово / всего»; пока по автору — D09 переводит на точку в таске 11), `my_history` (`doc`, `route`, `flags`, поле `blind`; точка — где/откуда/куда; закупщик — свои).
- **Маршруты:** `/l/requests/new`, `/l/requests` (таблица `my_requests`; карточка по `?id=` или `?edit=`), `/l/pick/[requestId]`, `/l/ship?kind=without_request|return`, `/l/stock`, `/history` (админу пока «Нет доступа» — D08, таск 11). `/doc/[id]/correct` открыт и для отгрузок и возвратов на склад: до приёмки — сторона отправителя (автор, любой работник точки-отправителя, админ), причина необязательна; после — только админ, причина обязательна, сверка пересчитывается. Кнопки — `TransferControls` по `transferRights(ctx, doc)` (копия `isSenderSide` — таск 11 сводит в один предикат); `cancelTransferAction({ documentId, reason })`.
- **Кнопки точки:** `POINT_OPERATIONS: Record<LocationType, PointOperation[]>` в `src/app/l/operations.ts` — **таск 10 добавляет туда `/l/issue`, `/l/output`, `/l/write-off`, `/l/supplier-return`, `/l/inventory`**. Компоненты `src/app/l/_ship/`: `<CarrierStep workers summary timeZone send onDone onRefused onBack/>`, `<Shipped result/>`, `<OverdraftConfirm lines confirmed onChange/>`, помощники `baseQtyOf`, `linesSummary`, `overdraftOf`, `toResult`. Действия: `createRequestAction`, `cancelRequestAction`, `closeRequestRemainderAction`, `shipAction`.
- **Решения:** «автор» отгрузки в §7 = сторона отправителя (смена склада); «Закрыть остаток» — по источнику (история 64). Известно по спецификации: статус «Выполнена» и «строк отгружено / всего» говорят заказчику, ушла ли строка целиком, пока она в пути.
- **Известная связность:** movement читает `purchase_tasks`, `workers`, `files`, `products`, `locations` напрямую; purchasing ↔ movement импортируют друг друга; catalog возвращает ключ `movement.err.*`. Перерасход читается до блокировки точки — две параллельные отгрузки обе пройдут предупреждение.

## Из таска 10 — выдача, выпуск, списания, возвраты, инвентаризация

- **Операции `@/domain/movement`:** `issueToWorker(ctx, IssueInput)`, `recordOutput(ctx, OutputInput)`, `writeOff(ctx, WriteOffInput)`, `returnToSupplier(ctx, SupplierReturnInput)` → `Result<PostedResult = { documentId, number }>`. Выдача: до PIN на сервере ничего нет; повтор ключа и перерасход проверяются до PIN; неверный PIN фиксируется (блокировка 5 → 15 мин); у документа `worker_id` и событие `{ worker: { workerId, workerName, pinAt } }`; строки выпуска несут `workerId`. Возврат поставщику: ссылка на закупку — того же поставщика, в эту точку, не отменённую; `listSupplierPurchases(ctx, { supplierId })` → `SupplierPurchaseRef { documentId, number, createdAt }` (60 дней, до 20, только склад и цех).
- **Отмена:** `cancelRecent(ctx, { documentId, reason? })` — автор выпуска, списания, возврата поставщику в течение 2 часов без обязательной причины; дальше и для выдачи — админ с причиной. Без причины пишется `''` (`ledger.cancelDocument` требует строку).
- **Перерасход** — одна проверка в `stockOps` для сборки, отгрузки, выдачи, списания и возврата: VALIDATION `movement.ship.overdraft` с `meta.overdraft[]`; во время подсчёта у не-админа — `movement.ship.overdraftHidden`, у строк `book: null, shipping: null`. `overdraftRefusal(ctx, …)`. Остаток читается до блокировки точки (предупреждение, не запрет).
- **Слепой подсчёт (D10):** `isBookHidden(tx, ctx, locationId)` в `movement/pointStock.ts` — **единственное правило** «учёт скрыт» (не-админ, на точке идёт подсчёт). Его соблюдают `getPointStock(ctx, { locationId, search? })` (`/l/stock`), лист сборки (`bookBalance: null`), отчёт `balances` (пустые количества у своих работников точки) и перерасход. Новые места, где показывается учёт точки, обязаны звать его. Известно: по появлению предупреждения о перерасходе учёт можно сузить подбором, не видя числа.
- **Инвентаризация:** `startInventory`, `getInventory`, `saveInventoryCounts`, `finishInventory`, `cancelInventory`. `InventorySheet` + `number`, `status`, `movementsDuringCount`, `packUnits`; `InventoryResult` + `blanksKept`, `unit`, `diffPieces`. Пустые строки без выбора `keep_book` → VALIDATION. Первая на точке — `opening`. Посчитанные строки пишутся при завершении ревизией 2 через `reviseDocument` (таск 11 не считает это «исправлен»).
- **receiving:** `recordInventoryDifferences`, `findOpenInventoryDiscrepancy`, `supersedeInventoryDifferences`; `SURPLUS_ACCEPTED` — расхождение «только излишек» создаётся сразу `resolved` без тревоги; отмена завершённой инвентаризации → расхождение `superseded` из любого статуса (прежнее решение — в событии); выбор расхождения `FOR UPDATE` после документа. Тревога `inventory_shortage:<discrepancyId>`: «Списать», «Вина сотрудника» (выбор, по умолчанию ответственный), «Принято» → `resolveDiscrepancy`.
- **Отчёты (только админ):** `write_offs_returns` — строка на строку: дата, документ (ссылка «Номер»), вид `write_off | return_warehouse | return_supplier`, откуда, куда, товар, единица, количество, причина, ссылка на фото, автор, метка «отменено»; фильтры период, точка, товар, вид. `issues_output` — время, точка, `issue | output`, документ, товар, единица, количество, штуки, работник, кто записал, метки `byAdmin | cancelled`. `inventories` — минус и плюс из расхождений не в `superseded`.
- **Маршруты и кнопки:** `/l/issue`, `/l/output`, `/l/write-off`, `/l/supplier-return`, `/l/inventory` (`?id=` — завершённая, админ отменяет с причиной). В `POINT_OPERATIONS`: склад и цех — выдача, возврат поставщику, списание, инвентаризация; цех — ещё выпуск; ресторан и Маркет — списание. Компоненты: `LinesField`, `toQtyLine`, `Posted`, `StockOpForm(kind: output | writeOff | supplierReturn)`; фото из черновика показывается через `/api/files/{id}` с «Убрать фото». `OverdraftConfirm` умеет скрытую ветку («Идёт инвентаризация — учёт скрыт. Продолжить?»).
- **Телефон:** ячейка значения `AlertCard` переносит длинные слова (карточка была шире 412 px и сдвигала страницу под касанием). e2e `inventory.spec.ts` нажимает каждую кнопку `POINT_OPERATIONS` на телефоне у склада, цеха, ресторана и Маркета и проверяет, что страница не шире экрана — **новые кнопки точки попадают в эту проверку сами**.


## Из таска 11 — панель учредителей, журнал, плюсы и минусы

- **Панель `/a`:** `getAdminDashboard(ctx, { from?, to?, locationId?, productId? }) → Result<Dashboard>` в `src/domain/reports/dashboard.ts` (SQL — `dashboardSql.ts`, типы — `dashboardTypes.ts`, без функций — `presetPeriod`, `localDateIn`, `DASHBOARD_PRESETS`). Только админ: права проверяются **до** ввода. Адрес панели `/a?preset|from&to&location&product`. Компоненты — `src/ui/dashboard/` (плитки, таблицы «Точки» и «Товары», свой SVG-график, фильтр товара). У каждой плитки ссылка на отфильтрованный отчёт; число на плитке считается тем же условием, что и строки по ссылке.
- **Плюсы и минусы — один источник:** `summarizePlusesMinuses(ctx, { from, to, locationId?, productId? })` в `src/domain/reports/plusesMinuses.ts` → `{ total: { plus, minus, writtenOff }, byLocation: [{ locationId, plus, minus, minusOutOfTolerance, writtenOff }], byProduct: [{ productId, productName, unit, minus, minusQty, plus }], byDay: [{ date, minus }] }`. Его SQL (`plusesMinusesSql`, `PM_SOURCES`, `PM_RESOLUTIONS`) общий для отчёта `pluses_minuses` и панели. Источники по типу точки — по §12; «Начальные остатки» и `superseded` исключены. **«Минус вне допуска»** (красное на панели) — только строки приёмки вне допуска и недостачи инвентаризации; списания точку красной не делают. Новые места с плюсами и минусами берут этот источник, а не свой SQL.
- **Цена оценки — одно правило:** `valuationPriceSql(productIdExpr: SQL, atExpr: SQL)` из `@/domain/purchasing/prices` (строка с колонкой `price`, без округления, `null` — закупок не было; подключать `LEFT JOIN LATERAL (…) vp ON true`). На нём `getValuationPrice`, списания и возвраты в «Плюсах и минусах», «отгружено ₽» и «принято ₽» на панели, отгрузки между точками в отчёте `received` (§9: «для отгрузок и инвентаризации»).
- **Журнал `/a/journal`:** отчёт `journal`. Фильтры: `interval` (`datetimeRange`), `location`, `product`, `person`, `docType`, `flag`. **Время:** значение без смещения — местное время пояса бизнеса, со смещением — как есть; правило одно — `src/domain/reports/zonedTime.ts`, им же проверяется «с ≤ по»; «по 11:40» включает всю минуту. На экране и в выгрузке — секунды (`ColumnDef.seconds`). Страницы — по ключу (время, документ, строка) по индексу `created_at`; тест на объёме года (`journal-volume.test.ts`) проверяет план запроса по каждому фильтру.
- **«Показать в журнале»:** `journalHref(locationId, at, timeZone)` и `<ShowInJournal locationId at timeZone />` → `/a/journal?location=…&interval_from=YYYY-MM-DDTHH:mm&interval_to=…` (±15 минут, местное время бизнеса). Есть в документе и в карточке тревоги, только у админа.
- **Метка «исправлен»** — только для ревизий после проведения: `REVISED_SQL` в `defs/common.ts` (`current_revision > (type = 'inventory' ? 2 : 1)`) и `marks.revised` в `ledger/view.ts`. Новые отчёты с меткой берут `REVISED_SQL`.
- **Движок отчётов:** колонки и значения `money` вырезаются у ролей без денег в `runReport`, `getReportMeta`/`listReports`, выгрузке и итогах (`visibleColumns`); если видимых колонок с итогами нет, итоги не считаются и строки «Итого» в xlsx нет.
- **Отчёты:** `requests` — статус по строкам (`requestStatuses`); `my_requests` — заявки своей точки, в списке отчётов админа его нет (виден через «Работать за точку»); `discrepancies` — колонка «Выполнил админ»; `alerts`, `purchasers` (отменённые закупки не считаются; строка — только у того, кто закупал в периоде). Все 18 отчётов админа и панель отказывают каждой роли сотрудника (`forbidden.test.ts`).
- **`isSenderSide`** (`@/domain/movement`) — единственное правило прав на исправление и отмену отгрузки; `transferRights` в `src/app/doc/[id]/correction.ts` зовёт его.
- **`/history` у админа** ведёт на `/a/journal` (`src/app/history/layout.tsx`).
- **Сквозные e2e:** `network-day.spec.ts` (день сети до `.xlsx`), `act-as.spec.ts` (метки «выполнил админ» и «не вслепую» в журнале и «Расхождениях»), `language.spec.ts` (узбекский интерфейс и выгрузка), `screens.spec.ts` («Нет доступа», ≤ 3 экранов на операцию §13), `dashboard.spec.ts`. Общие шаги, чтение xlsx и счётчик экранов — `e2e/support/ui.ts`. Спек регистрирует только недостающие виды тревог.
