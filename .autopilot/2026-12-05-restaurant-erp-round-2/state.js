window.STATE =
{
  "slug": "restaurant-erp-round-2",
  "dir": "2026-12-05-restaurant-erp-round-2",
  "title": "ERP ресторанов, второй круг: зарплатный проект, знакомство с платформой, порядок в разделах, новый дизайн под телефон",
  "mode": "semi",
  "depth": "normal",
  "polish": null,
  "tier": "T3",
  "briefFile": "2026-12-05-brief.md",
  "memoryFile": "CLAUDE.md",
  "skillDir": "/Users/azamat/.codex/skills/autopilot",
  "startedAt": "2026-12-05T21:19:45+05:00",
  "updatedAt": "2026-12-06T16:43:56+05:00",
  "finishedAt": "2026-12-06T16:43:56+05:00",
  "stages": [
    {
      "id": "preflight",
      "status": "done",
      "startedAt": "2026-12-05T21:19:45+05:00",
      "finishedAt": "2026-12-05T21:20:24+05:00"
    },
    {
      "id": "manifest",
      "status": "done",
      "startedAt": "2026-12-05T21:20:24+05:00",
      "finishedAt": "2026-12-05T21:23:12+05:00"
    },
    {
      "id": "briefing",
      "status": "done",
      "startedAt": "2026-12-05T21:23:12+05:00",
      "finishedAt": "2026-12-05T22:29:36+05:00"
    },
    {
      "id": "spec",
      "status": "done",
      "startedAt": "2026-12-05T22:29:36+05:00",
      "finishedAt": "2026-12-06T00:07:21+05:00"
    },
    {
      "id": "plan",
      "status": "done",
      "startedAt": "2026-12-06T00:07:21+05:00",
      "note": "33 тасков, 13 волн — сверх T3, обоснование в спецификации",
      "finishedAt": "2026-12-06T00:21:57+05:00"
    },
    {
      "id": "build",
      "status": "done",
      "startedAt": "2026-12-06T00:21:57+05:00",
      "note": "33 из 33 тасков готовы",
      "finishedAt": "2026-12-06T14:28:56+05:00"
    },
    {
      "id": "review",
      "status": "done",
      "startedAt": "2026-12-06T00:39:20+05:00",
      "note": "проверено 33 из 33",
      "finishedAt": "2026-12-06T14:28:56+05:00"
    },
    {
      "id": "final",
      "status": "done",
      "startedAt": "2026-12-06T14:28:56+05:00",
      "note": "слепая приёмка готова; память и ADR готовы; исправления — таски 34, 35, 36",
      "finishedAt": "2026-12-06T16:43:56+05:00"
    }
  ],
  "requirements": {
    "total": 34,
    "done": 34,
    "inTicket": 0,
    "inSpec": 0,
    "placeholder": 0,
    "deferred": 0,
    "dropped": 0
  },
  "tickets": [
    {
      "id": "01",
      "title": "Основа дизайна D·Nur",
      "requirements": [
        "R12",
        "R13",
        "R17i"
      ],
      "blockedBy": [],
      "wave": 1,
      "zone": [
        "src/app/globals.css",
        "src/app/layout.tsx",
        "src/ui/kit/ (только Icon и tone)",
        "package.json (одна установка)"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0,
      "startedAt": "2026-12-06T00:21:57+05:00",
      "agent": "t01-design",
      "finishedAt": "2026-12-06T00:41:35+05:00",
      "commit": "8818f20",
      "tests": {
        "passed": 602,
        "failed": 0
      },
      "files": [
        "package.json",
        "package-lock.json",
        "src/app/globals.css",
        "src/app/layout.tsx",
        "src/ui/kit/tone.ts",
        "src/ui/kit/Icon.tsx",
        "src/ui/kit/forbidden-classes.exceptions.ts",
        "src/ui/kit/forbidden-classes.test.ts",
        "src/ui/kit/tone.test.ts"
      ],
      "concerns": [
        "e2e first-run красный из-за переименования роли в таске 02 — передано таску 02"
      ]
    },
    {
      "id": "02",
      "title": "Основа денег и ролей",
      "requirements": [
        "G10",
        "G08",
        "R19i"
      ],
      "blockedBy": [],
      "wave": 1,
      "zone": [
        "src/domain/platform/types.ts",
        "src/domain/identity/ (кроме файлов пользователя)",
        "src/domain/alerts/ (типы, audience)",
        "src/domain/reports/types.ts",
        "src/domain/catalog/ (ключи порогов)",
        "messages/*/common.json (роли)",
        "src/testkit/",
        "e2e/support/ (логины)"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 1,
      "handoffs": 0,
      "startedAt": "2026-12-06T00:21:57+05:00",
      "agent": "t02-money-roles",
      "repairFindings": [
        "risk: деактивированная единственная точка менеджера кассы расширяет область до всех точек — actorScope.ts servedLocationIdsOf"
      ],
      "finishedAt": "2026-12-06T00:49:23+05:00",
      "commit": "07335c3",
      "tests": {
        "passed": 805,
        "failed": 0
      }
    },
    {
      "id": "03",
      "title": "Кит D·Nur: оболочка и компоненты",
      "requirements": [
        "R12",
        "R13",
        "R15",
        "R11",
        "R04",
        "G09",
        "G13"
      ],
      "blockedBy": [
        "01"
      ],
      "wave": 2,
      "zone": [
        "src/ui/kit/",
        "src/ui/table/"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0,
      "startedAt": "2026-12-06T00:41:35+05:00",
      "agent": "t03-kit",
      "finishedAt": "2026-12-06T01:28:07+05:00",
      "commit": "63d23e3",
      "tests": {
        "passed": 809,
        "failed": 0
      },
      "files": [
        "e2e/act-as.spec.ts",
        "e2e/dashboard.spec.ts",
        "e2e/excel.spec.ts",
        "e2e/kit.spec.ts",
        "e2e/language.spec.ts",
        "e2e/network-day.spec.ts",
        "messages/ru/kit.json",
        "messages/uz/kit.json",
        "package.json",
        "src/app/a/kit/page.tsx",
        "src/app/globals.css",
        "src/app/layout.tsx",
        "src/ui/kit/ActionRow.tsx",
        "src/ui/kit/Avatar.tsx",
        "src/ui/kit/Badge.tsx",
        "src/ui/kit/BarChart.tsx",
        "src/ui/kit/BottomNav.tsx",
        "src/ui/kit/Chip.tsx",
        "src/ui/kit/ConfirmSheet.tsx",
        "src/ui/kit/Delta.tsx",
        "src/ui/kit/DraftPrompt.tsx",
        "src/ui/kit/EmptyState.tsx",
        "src/ui/kit/FieldError.tsx",
        "src/ui/kit/FilterSheet.tsx",
        "src/ui/kit/FormStatus.tsx",
        "src/ui/kit/Glow.tsx",
        "src/ui/kit/Help.tsx",
        "src/ui/kit/KitSample.tsx",
        "src/ui/kit/KpiCard.tsx",
        "src/ui/kit/ListCard.tsx",
        "src/ui/kit/MoneyInput.tsx",
        "src/ui/kit/NavItemLink.tsx",
        "src/ui/kit/NetworkBanner.tsx",
        "src/ui/kit/NoAccess.tsx",
        "src/ui/kit/OverflowMenu.tsx",
        "src/ui/kit/Pill.tsx",
        "src/ui/kit/PinPad.tsx",
        "src/ui/kit/Progress.tsx",
        "src/ui/kit/QtyInput.tsx",
        "src/ui/kit/Screen.tsx",
        "src/ui/kit/SearchPicker.tsx",
        "src/ui/kit/Sheet.tsx",
        "src/ui/kit/Sidebar.tsx",
        "src/ui/kit/StatusBadge.tsx",
        "src/ui/kit/Switcher.tsx",
        "src/ui/kit/Tabs.tsx",
        "src/ui/kit/Tag.tsx",
        "src/ui/kit/Tile.tsx",
        "src/ui/kit/TodayList.tsx",
        "src/ui/kit/UndoToast.tsx",
        "src/ui/kit/forbidden-classes.exceptions.ts",
        "src/ui/kit/forbidden-classes.test.ts",
        "src/ui/kit/nav.ts",
        "src/ui/kit/tabSplit.test.ts",
        "src/ui/kit/tabSplit.ts",
        "src/ui/kit/tone.test.ts",
        "src/ui/kit/tone.ts",
        "src/ui/table/DataTable.tsx",
        "src/ui/table/DataTableView.tsx",
        "src/ui/table/cells.tsx"
      ],
      "concerns": [
        "колокольчик и «Отправить админу» в шапке до таска 05",
        "нижнее меню 3 пункта до таска 05",
        "Excel в «⋯», фильтры в листе — правлены 5 e2e первого круга"
      ],
      "review": {
        "verdict": "findings",
        "blocking": 0,
        "by": "rev-main"
      },
      "checklist": "balash-ui «Проверка за 2 минуты»: 60/30/10, рамки (с оговоркой), иконки, одна чёрная карточка, цели ≥44, нет прокрутки вбок — прошли; контраст — по замеру design-rules §A3, не перемерян; 320/360 и ru↔uz не проверены"
    },
    {
      "id": "04",
      "title": "Денежное ядро",
      "requirements": [
        "G04",
        "G08"
      ],
      "blockedBy": [
        "02"
      ],
      "wave": 2,
      "zone": [
        "src/domain/money/",
        "src/db/schema/ (money)",
        "drizzle/ (жетон)"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 2,
      "handoffs": 1,
      "startedAt": "2026-12-06T00:49:23+05:00",
      "agent": "t04b-money-core",
      "repairFindings": [
        "risk (осознанно, без BLOCKING): проводка мимо утверждения, получатель из аргумента, двойное обращение, неидемпотентные источники shift/bank_line/payout, пустая дата обходит закрытый день, гонка разрешения правки, money_places без триггера, 500 вместо CONFLICT",
        "risk повторно: 8 из 8 закрыты; новый тупик единственного учредителя при counterpartyUserId; прямые тесты повтора источников"
      ],
      "finishedAt": "2026-12-06T01:32:01+05:00",
      "commit": "cbb25ec",
      "tests": {
        "passed": 897,
        "failed": 0
      },
      "files": [
        "drizzle/0008_money_core.sql",
        "drizzle/0009_money_core_guards.sql",
        "drizzle/0010_money_core_hardening.sql",
        "drizzle/meta/0008_snapshot.json",
        "drizzle/meta/0009_snapshot.json",
        "drizzle/meta/0010_snapshot.json",
        "drizzle/meta/_journal.json",
        "messages/ru/money.json",
        "messages/uz/money.json",
        "src/db/schema/index.ts",
        "src/db/schema/money.ts",
        "src/domain/money/approvals.test.ts",
        "src/domain/money/approvals.ts",
        "src/domain/money/closedEdit.ts",
        "src/domain/money/docs.ts",
        "src/domain/money/flow.test.ts",
        "src/domain/money/flow.ts",
        "src/domain/money/hardening.test.ts",
        "src/domain/money/index.ts",
        "src/domain/money/movements.test.ts",
        "src/domain/money/movements.ts",
        "src/domain/money/opening.test.ts",
        "src/domain/money/opening.ts",
        "src/domain/money/periods.ts",
        "src/domain/money/places.ts",
        "src/domain/money/types.ts",
        "src/domain/money/where.ts"
      ],
      "review": {
        "verdict": "findings",
        "blocking": 0,
        "by": "rev-main + rev-risk",
        "repairs": "2 дозапроса по рискам ядра (осознанно без BLOCKING), повторное ревью — только первой починки"
      }
    },
    {
      "id": "05",
      "title": "Пространство, навигация и главные новых ролей",
      "requirements": [
        "R16",
        "R09",
        "R10",
        "R11",
        "R15",
        "R04",
        "R14",
        "G10",
        "R18i"
      ],
      "blockedBy": [
        "03",
        "02"
      ],
      "wave": 3,
      "zone": [
        "src/ui/nav/",
        "src/ui/identity/",
        "src/proxy.ts",
        "src/app/tasks/",
        "src/app/ip/ (главная)",
        "src/app/cash/ (главная)",
        "messages/*/nav.json",
        "messages/*/help.json (черновые hint)"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0,
      "startedAt": "2026-12-06T01:32:01+05:00",
      "agent": "t05-nav",
      "finishedAt": "2026-12-06T02:20:49+05:00",
      "commit": "831de3a",
      "tests": {
        "passed": 932,
        "failed": 0
      },
      "files": [
        "src/domain/identity/workspaces.ts",
        "src/domain/identity/workspaces.test.ts",
        "src/domain/reports/tasks.ts",
        "src/domain/reports/tasks.test.ts",
        "src/ui/nav/registry.ts",
        "src/ui/nav/navFor.ts",
        "src/ui/nav/server.ts",
        "src/ui/nav/useNav.ts",
        "src/ui/nav/WorkspaceSwitcher.tsx",
        "src/ui/nav/RoleHome.tsx",
        "src/ui/nav/nav.test.ts",
        "src/app/tasks/page.tsx",
        "src/app/tasks/actions.ts",
        "src/app/sections/page.tsx",
        "src/app/sections/SectionsView.tsx",
        "src/app/notifications/route.ts",
        "src/app/notifications/page.tsx",
        "src/app/notifications/actions.ts",
        "src/app/a/directory/page.tsx",
        "messages/ru/nav.json",
        "messages/uz/nav.json",
        "messages/ru/help.json",
        "messages/uz/help.json",
        "messages/ru/kit.json",
        "messages/uz/kit.json",
        "e2e/workspace-nav.spec.ts",
        "src/domain/identity/types.ts",
        "src/domain/identity/context.ts",
        "src/domain/identity/index.ts",
        "src/domain/platform/types.ts",
        "src/domain/alerts/register.ts",
        "src/domain/alerts/notifications.ts",
        "src/domain/receiving/register.ts",
        "src/domain/movement/register.ts",
        "src/domain/purchasing/register.ts",
        "src/domain/reports/index.ts",
        "src/proxy.ts",
        "src/app/api/badges/route.ts",
        "src/app/ip/page.tsx",
        "src/app/cash/page.tsx",
        "src/ui/identity/server.ts",
        "src/ui/identity/actions.ts",
        "src/ui/badges/store.ts",
        "src/ui/badges/Bell.tsx",
        "src/ui/badges/NavCount.tsx",
        "src/ui/kit/Screen.tsx",
        "src/ui/kit/Help.tsx",
        "src/ui/kit/Icon.tsx",
        "src/ui/kit/Tabs.tsx",
        "src/ui/kit/UndoToast.tsx",
        "src/ui/kit/viewer.tsx",
        "src/ui/kit/forbidden-classes.exceptions.ts",
        "src/ui/kit/nav.ts",
        "e2e/act-as.spec.ts",
        "e2e/dashboard.spec.ts",
        "e2e/excel.spec.ts",
        "e2e/feedback.spec.ts",
        "e2e/kit.spec.ts",
        "e2e/language.spec.ts",
        "e2e/network-day.spec.ts",
        "e2e/purchasing.spec.ts",
        "e2e/receiving.spec.ts",
        "e2e/support/ui.ts"
      ],
      "review": {
        "verdict": "findings",
        "blocking": 0,
        "by": "rev-main + rev-risk"
      },
      "e2e": "полный e2e исполнителя: 162 passed / 3 failed (1 — спек таска 06, 2 — свой, после правки свой спек 14/14); отдельный прогон на чистой сборке не делался — полный e2e гоняют 09 и 10 в общем дереве"
    },
    {
      "id": "06",
      "title": "Справочники денег",
      "requirements": [
        "G06",
        "G02",
        "G03",
        "G01",
        "G07",
        "G08"
      ],
      "blockedBy": [
        "04",
        "03"
      ],
      "wave": 3,
      "zone": [
        "src/domain/money/refs/",
        "src/domain/catalog/ (поля точки и поставщика)",
        "src/db/schema/ (money refs)",
        "drizzle/ (жетон)",
        "src/app/a/money/ (справочные вкладки, flow: «Где деньги», начальные остатки)",
        "src/app/ip/acquiring/",
        "src/app/a/directory/revenue-plan/",
        "src/app/money/doc/[id]/ (каркас)",
        "messages/*/money.json"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 1,
      "handoffs": 1,
      "startedAt": "2026-12-06T01:32:01+05:00",
      "agent": "t06b-money-refs",
      "finishedAt": "2026-12-06T02:25:30+05:00",
      "commit": "f6b9737",
      "tests": {
        "passed": 964,
        "failed": 0
      },
      "files": [
        "messages/ru/money.json",
        "messages/uz/money.json",
        "src/app/a/directory/locations/page.tsx",
        "src/app/a/directory/suppliers/page.tsx",
        "src/db/schema/catalog.ts",
        "src/domain/catalog/importFile.ts",
        "src/domain/catalog/index.ts",
        "src/domain/catalog/locations.ts",
        "src/domain/catalog/suppliers.ts",
        "src/domain/catalog/types.ts",
        "src/domain/identity/actorScope.ts",
        "src/domain/identity/users.ts",
        "src/testkit/moneyWorld.ts",
        "drizzle/0011_free_king_bedlam.sql",
        "drizzle/0012_money_refs_guards.sql",
        "drizzle/meta/0011_snapshot.json",
        "drizzle/meta/0012_snapshot.json",
        "e2e/money-refs.spec.ts",
        "src/app/a/directory/revenue-plan/page.tsx",
        "src/app/a/money/acquiring/page.tsx",
        "src/app/a/money/actions.ts",
        "src/app/a/money/expenses/page.tsx",
        "src/app/a/money/flow/page.tsx",
        "src/app/a/money/import/ImportRefsForm.tsx",
        "src/app/a/money/import/page.tsx",
        "src/app/a/money/import/run/route.ts",
        "src/app/a/money/import/template/route.ts",
        "src/app/a/money/income/page.tsx",
        "src/app/ip/acquiring/page.tsx",
        "src/app/money/doc/[id]/page.tsx",
        "src/db/schema/moneyRefs.ts",
        "src/domain/money/card.ts",
        "src/domain/money/refs/articles.ts",
        "src/domain/money/refs/banking.ts",
        "src/domain/money/refs/common.ts",
        "src/domain/money/refs/import.test.ts",
        "src/domain/money/refs/import.ts",
        "src/domain/money/refs/index.ts",
        "src/domain/money/refs/refs.test.ts",
        "src/domain/money/refs/resolver.ts",
        "src/domain/money/refs/systemArticles.ts",
        "src/domain/money/refs/types.ts",
        "src/domain/money/register.ts",
        "src/ui/money/ImportLink.tsx",
        "src/ui/money/RefBlock.tsx",
        "src/domain/init.ts",
        "src/db/schema/index.ts",
        "drizzle/meta/_journal.json",
        "src/domain/money/index.ts",
        "src/ui/nav/registry.ts"
      ],
      "review": {
        "verdict": "findings",
        "blocking": 0,
        "by": "rev-main + rev-risk",
        "followUp": "дозапрос по рискам (комиссия задним числом, дубли терминалов при импорте, архивный ИП, право до чтения файла, план без следа, managerUserId, предпросмотр = запись) — в очереди на свободный слот"
      },
      "repairCommit": "d573682"
    },
    {
      "id": "07",
      "title": "Зарплатный проект: люди и табель",
      "requirements": [
        "R01",
        "R03",
        "R21i",
        "R19i",
        "R16"
      ],
      "blockedBy": [
        "04",
        "03"
      ],
      "wave": 3,
      "zone": [
        "src/domain/payroll/ (people, timesheet)",
        "src/db/schema/ (payroll)",
        "drizzle/ (жетон)",
        "src/app/a/payroll/ (вкладки «Сотрудники», «Табель»)",
        "src/app/l/staff/",
        "src/app/l/timesheet/",
        "src/app/employee/[id]/",
        "messages/*/payroll.json"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 1,
      "handoffs": 1,
      "startedAt": "2026-12-06T01:32:01+05:00",
      "agent": "t07b-payroll",
      "repairFindings": [
        "risk BLOCKING: recordTimesheet пишет часы чужим сотрудникам (нет проверки назначения на точку)",
        "в тот же заход: HMAC для хэшей карты/паспорта, привязка учётки из заявки, два шага одним учредителем и roleVacant, назначения в карточке, ставка задним числом, долги (гашение и повтор), FK на ИП, код причины dead_soul"
      ],
      "finishedAt": "2026-12-06T02:27:47+05:00",
      "commit": "f1f1662",
      "tests": {
        "passed": 1013,
        "failed": 0
      },
      "files": [
        "drizzle/0013_payroll_people.sql",
        "drizzle/0014_payroll_people_guards.sql",
        "drizzle/0015_payroll_employer_fk.sql",
        "drizzle/meta/0013_snapshot.json",
        "drizzle/meta/0014_snapshot.json",
        "drizzle/meta/0015_snapshot.json",
        "drizzle/meta/_journal.json",
        "e2e/payroll.spec.ts",
        "messages/ru/payroll.json",
        "messages/uz/payroll.json",
        "playwright.config.ts",
        "src/app/a/payroll/import/page.tsx",
        "src/app/a/payroll/import/template/route.ts",
        "src/app/a/payroll/new/page.tsx",
        "src/app/a/payroll/page.tsx",
        "src/app/employee/[id]/page.tsx",
        "src/app/l/staff/new/page.tsx",
        "src/app/l/staff/page.tsx",
        "src/app/l/timesheet/page.tsx",
        "src/db/schema/index.ts",
        "src/db/schema/payroll.ts",
        "src/domain/alerts/alerts.ts",
        "src/domain/alerts/types.ts",
        "src/domain/init.ts",
        "src/domain/money/approvals.ts",
        "src/domain/money/index.ts",
        "src/domain/payroll/deadSouls.ts",
        "src/domain/payroll/debts.ts",
        "src/domain/payroll/debtsView.test.ts",
        "src/domain/payroll/expected.ts",
        "src/domain/payroll/hardening.test.ts",
        "src/domain/payroll/import.test.ts",
        "src/domain/payroll/import.ts",
        "src/domain/payroll/index.ts",
        "src/domain/payroll/people.test.ts",
        "src/domain/payroll/people.ts",
        "src/domain/payroll/register.ts",
        "src/domain/payroll/shared.ts",
        "src/domain/payroll/timesheet.test.ts",
        "src/domain/payroll/timesheet.ts",
        "src/domain/payroll/types.ts",
        "src/domain/payroll/view.ts",
        "src/domain/platform/config.ts",
        "src/testkit/payrollWorld.ts",
        "src/ui/alerts/AlertCard.tsx",
        "src/ui/payroll/EmployeeActions.tsx",
        "src/ui/payroll/EmployeeRows.tsx",
        "src/ui/payroll/HireForm.tsx",
        "src/ui/payroll/ImportForm.tsx",
        "src/ui/payroll/RequestList.tsx",
        "src/ui/payroll/TimesheetPanel.tsx",
        "src/ui/payroll/TimesheetSection.tsx",
        "src/ui/payroll/actions.ts",
        "src/ui/payroll/requests.ts",
        "vitest.config.ts",
        "src/ui/nav/registry.ts"
      ],
      "review": {
        "verdict": "BLOCKING → fixed",
        "blocking": 1,
        "by": "rev-main + rev-risk",
        "repairs": 1
      }
    },
    {
      "id": "08",
      "title": "Смена и ежедневный отчёт точки",
      "requirements": [
        "G01",
        "R03",
        "G08"
      ],
      "blockedBy": [
        "06",
        "07"
      ],
      "wave": 4,
      "zone": [
        "src/domain/cash/ (смена, отчёт)",
        "src/db/schema/ (cash)",
        "drizzle/ (жетон)",
        "src/app/l/report/",
        "src/app/money/report/[id]/",
        "messages/*/cash.json"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 1,
      "handoffs": 1,
      "startedAt": "2026-12-06T02:23:39+05:00",
      "agent": "t08b-shift",
      "finishedAt": "2026-12-06T03:19:45+05:00",
      "commit": "8448458",
      "tests": {
        "passed": 1064,
        "failed": 1
      },
      "files": [
        "src/domain/alerts/audience.test.ts",
        "src/domain/reports/tasks.test.ts",
        "drizzle/0016_cash_shifts.sql",
        "drizzle/0017_cash_guards.sql",
        "drizzle/meta/0016_snapshot.json",
        "drizzle/meta/0017_snapshot.json",
        "e2e/cash-shift.spec.ts",
        "messages/ru/cash.json",
        "messages/uz/cash.json",
        "src/app/l/report/Closing.tsx",
        "src/app/l/report/Extras.tsx",
        "src/app/l/report/OpenShift.tsx",
        "src/app/l/report/ReportScreen.tsx",
        "src/app/l/report/Revenue.tsx",
        "src/app/l/report/ShiftForm.tsx",
        "src/app/l/report/actions.ts",
        "src/app/l/report/fields.tsx",
        "src/app/l/report/model.ts",
        "src/app/l/report/page.tsx",
        "src/app/money/report/[id]/ShortageDecision.tsx",
        "src/app/money/report/[id]/actions.ts",
        "src/app/money/report/[id]/page.tsx",
        "src/db/schema/cash.ts",
        "src/domain/cash/close.ts",
        "src/domain/cash/dates.ts",
        "src/domain/cash/formula.test.ts",
        "src/domain/cash/formula.ts",
        "src/domain/cash/index.ts",
        "src/domain/cash/lines.ts",
        "src/domain/cash/read.ts",
        "src/domain/cash/register.ts",
        "src/domain/cash/shared.ts",
        "src/domain/cash/shift.test.ts",
        "src/domain/cash/shift.ts",
        "src/domain/cash/shortage.ts",
        "src/domain/cash/sql.ts",
        "src/domain/cash/types.ts",
        "src/domain/init.ts",
        "src/db/schema/index.ts",
        "drizzle/meta/_journal.json",
        "src/ui/nav/registry.ts",
        "src/domain/files/photos.ts",
        "src/testkit/world.ts"
      ],
      "review": {
        "main": "blocking M-74 → repaired → clean",
        "risk": "findings, no blocking"
      }
    },
    {
      "id": "09",
      "title": "Сеть: обзор, карта проектов, «Руководителям»",
      "requirements": [
        "R16",
        "G12",
        "R01",
        "R18i"
      ],
      "blockedBy": [
        "05"
      ],
      "wave": 4,
      "zone": [
        "src/app/a/page.tsx",
        "src/app/a/projects/",
        "src/app/a/reports/ («Руководителям»)",
        "src/domain/reports/ (getProjectsMap, locations_compare — товарные части)",
        "вкладки разделов сети",
        "«Справочники» по разделам"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0,
      "startedAt": "2026-12-06T02:20:49+05:00",
      "agent": "t09-network",
      "finishedAt": "2026-12-06T02:58:33+05:00",
      "commit": "86e7097",
      "tests": {
        "passed": 1029,
        "failed": 0
      },
      "files": [
        "src/domain/reports/groups.ts",
        "src/domain/reports/projectsMap.ts",
        "src/domain/reports/network-overview.test.ts",
        "src/domain/reports/defs/locations_compare.ts",
        "src/i18n/search.ts",
        "src/i18n/search.test.ts",
        "src/ui/nav/tabs.ts",
        "src/ui/nav/tabs.test.ts",
        "src/ui/nav/SectionTabs.tsx",
        "src/ui/dashboard/overview.ts",
        "src/ui/dashboard/overview.test.ts",
        "src/ui/dashboard/ProjectTile.tsx",
        "src/ui/dashboard/slots/PayrollSlot.tsx",
        "src/ui/dashboard/slots/FoundersSlot.tsx",
        "src/app/a/panel.ts",
        "src/app/a/indicators/page.tsx",
        "src/app/a/map/page.tsx",
        "src/app/a/compare/page.tsx",
        "messages/ru/overview.json",
        "messages/uz/overview.json",
        "e2e/network-overview.spec.ts",
        "src/domain/reports/engine.ts",
        "src/domain/reports/index.ts",
        "src/domain/reports/registry.ts",
        "src/domain/reports/defs/moneyPending.ts",
        "src/domain/reports/money-foundation.test.ts",
        "src/ui/nav/nav.test.ts",
        "src/ui/kit/Switcher.tsx",
        "src/ui/dashboard/Tiles.tsx",
        "src/ui/dashboard/Chart.tsx",
        "src/ui/dashboard/Tables.tsx",
        "src/ui/dashboard/links.ts",
        "src/app/a/page.tsx",
        "src/app/a/reports/page.tsx",
        "src/app/a/reports/[reportId]/page.tsx",
        "src/app/a/directory/DirectoryShell.tsx",
        "src/app/a/directory/Section.tsx",
        "messages/ru/reports.json",
        "messages/uz/reports.json",
        "messages/ru/dashboard.json",
        "messages/uz/dashboard.json",
        "e2e/dashboard.spec.ts",
        "e2e/excel.spec.ts",
        "e2e/screens.spec.ts",
        "src/ui/nav/registry.ts",
        "src/ui/kit/forbidden-classes.exceptions.ts"
      ],
      "review": {
        "verdict": "findings",
        "blocking": 0,
        "by": "rev-main"
      }
    },
    {
      "id": "10",
      "title": "Закупщик в новом виде",
      "requirements": [
        "R15",
        "R13",
        "R05",
        "R18i"
      ],
      "blockedBy": [
        "05"
      ],
      "wave": 4,
      "zone": [
        "src/app/p/",
        "src/offline/",
        "src/app/sw.js/"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0,
      "startedAt": "2026-12-06T02:20:49+05:00",
      "agent": "t10-purchaser",
      "finishedAt": "2026-12-06T03:12:03+05:00",
      "commit": "de217b3",
      "tests": {
        "passed": 1028,
        "failed": 1
      },
      "files": [
        "e2e/network-day.spec.ts",
        "e2e/offline-purchase.spec.ts",
        "e2e/purchasing.spec.ts",
        "messages/ru/purchasing.json",
        "messages/uz/purchasing.json",
        "src/app/p/TaskBoard.tsx",
        "src/app/p/_doc/PurchaseAct.tsx",
        "src/app/p/_doc/PurchaseControls.tsx",
        "src/app/p/page.tsx",
        "src/app/p/prices/page.tsx",
        "src/app/p/purchase/FormParts.tsx",
        "src/app/p/purchase/LineRow.tsx",
        "src/app/p/purchase/OfflinePurchase.tsx",
        "src/app/p/purchase/PurchaseFlow.tsx",
        "src/app/p/purchase/Queued.tsx",
        "src/app/p/purchase/RestoredPhoto.tsx",
        "src/app/p/purchase/Review.tsx",
        "src/app/p/purchase/Saved.tsx",
        "src/app/p/purchase/model.ts",
        "src/app/p/purchase/page.tsx",
        "src/app/p/stock/MinStockForm.tsx",
        "src/app/p/stock/page.tsx",
        "src/domain/purchasing/register.ts",
        "src/offline/OutboxStatus.tsx",
        "src/offline/sw-source.ts",
        "src/app/p/tasks/page.tsx",
        "src/ui/nav/registry.ts",
        "src/ui/kit/forbidden-classes.exceptions.ts"
      ],
      "review": {
        "main": "findings, no blocking"
      }
    },
    {
      "id": "11",
      "title": "Касса менеджера и главная касса",
      "requirements": [
        "G04",
        "G05",
        "G12"
      ],
      "blockedBy": [
        "08"
      ],
      "wave": 5,
      "zone": [
        "src/domain/cash/transfers/",
        "src/app/cash/",
        "src/app/l/transfers/",
        "src/app/l/cash-book/",
        "src/app/a/money/accounts/ (вкладки «Главная касса», «Передачи»)",
        "src/ui/print/ (каркас печати)"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 1,
      "handoffs": 2,
      "agent": "t11c-cash-final",
      "startedAt": "2026-12-06T04:08:40+05:00",
      "finishedAt": "2026-12-06T04:57:34+05:00",
      "commit": "623644f",
      "tests": {
        "passed": 1098,
        "failed": 0
      },
      "files": [
        "drizzle/0019_smiling_nico_minoru.sql",
        "drizzle/0020_cash_audits_guard.sql",
        "drizzle/meta/0019_snapshot.json",
        "drizzle/meta/0020_snapshot.json",
        "drizzle/meta/_journal.json",
        "e2e/cash-transfer.spec.ts",
        "messages/ru/print.json",
        "messages/ru/transfers.json",
        "messages/uz/print.json",
        "messages/uz/transfers.json",
        "src/app/a/money/accounts/MainCashForms.tsx",
        "src/app/a/money/accounts/page.tsx",
        "src/app/cash/BookList.tsx",
        "src/app/cash/TransferList.tsx",
        "src/app/cash/_forms/ConfirmTransfer.tsx",
        "src/app/cash/_forms/ExpenseForm.tsx",
        "src/app/cash/_forms/HandoverForm.tsx",
        "src/app/cash/_forms/PickupForm.tsx",
        "src/app/cash/actions.ts",
        "src/app/cash/book/page.tsx",
        "src/app/cash/daily/page.tsx",
        "src/app/cash/page.tsx",
        "src/app/cash/transfers/page.tsx",
        "src/app/l/cash-book/page.tsx",
        "src/app/l/transfers/page.tsx",
        "src/app/money/doc/[id]/page.tsx",
        "src/app/money/doc/[id]/print/page.tsx",
        "src/db/schema/cashTransfers.ts",
        "src/db/schema/index.ts",
        "src/domain/alerts/audience.test.ts",
        "src/domain/cash/index.ts",
        "src/domain/cash/register.ts",
        "src/domain/cash/transfers/act.test.ts",
        "src/domain/cash/transfers/act.ts",
        "src/domain/cash/transfers/confirm.ts",
        "src/domain/cash/transfers/create.ts",
        "src/domain/cash/transfers/daily.ts",
        "src/domain/cash/transfers/index.ts",
        "src/domain/cash/transfers/mainCash.ts",
        "src/domain/cash/transfers/read.ts",
        "src/domain/cash/transfers/register.ts",
        "src/domain/cash/transfers/shared.ts",
        "src/domain/cash/transfers/transfers.test.ts",
        "src/domain/reports/defs/point_cash.ts",
        "src/ui/print/PrintButton.tsx",
        "src/ui/print/PrintSheet.tsx",
        "src/ui/print/qr.ts",
        "src/domain/reports/defs/locationScope.ts",
        "messages/uz/reports.json",
        "messages/uz/nav.json",
        "messages/ru/reports.json",
        "messages/ru/nav.json",
        "drizzle/meta/_journal.json",
        "src/ui/nav/registry.ts",
        "src/db/schema/index.ts",
        "src/domain/reports/money-foundation.test.ts",
        "src/domain/reports/registry.ts",
        "src/domain/reports/defs/moneyPending.ts"
      ],
      "review": {
        "main": "findings, no blocking",
        "risk": "2 blocking → repaired → clean"
      }
    },
    {
      "id": "12",
      "title": "Зарплатная ведомость",
      "requirements": [
        "R01",
        "R02",
        "R03",
        "G11",
        "R19i",
        "G10"
      ],
      "blockedBy": [
        "07",
        "08",
        "09"
      ],
      "wave": 5,
      "zone": [
        "src/domain/payroll/sheet/",
        "src/app/a/payroll/ (ведомость, проверка месяца)",
        "src/app/l/staff/ (вкладка «к выдаче»)",
        "src/ui/payroll/",
        "src/app/a/page.tsx (одна строка в слоте таска 09)"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 1,
      "handoffs": 1,
      "agent": "t12b-payroll-screens",
      "startedAt": "2026-12-06T04:45:02+05:00",
      "finishedAt": "2026-12-06T05:21:11+05:00",
      "commit": "13b921e",
      "tests": {
        "passed": 1117,
        "failed": 0
      },
      "files": [
        "drizzle/0021_living_wallop.sql",
        "drizzle/0022_payroll_sheet_guards.sql",
        "drizzle/meta/0021_snapshot.json",
        "drizzle/meta/0022_snapshot.json",
        "drizzle/meta/_journal.json",
        "e2e/network-overview.spec.ts",
        "e2e/payroll-sheet.spec.ts",
        "e2e/payroll.spec.ts",
        "messages/ru/payroll.json",
        "messages/uz/payroll.json",
        "src/app/a/page.tsx",
        "src/app/a/payroll/export/route.ts",
        "src/app/a/payroll/import/page.tsx",
        "src/app/a/payroll/new/page.tsx",
        "src/app/a/payroll/page.tsx",
        "src/app/a/payroll/print/page.tsx",
        "src/app/a/payroll/slip/[employeeId]/page.tsx",
        "src/app/employee/[id]/page.tsx",
        "src/app/l/staff/page.tsx",
        "src/db/schema/index.ts",
        "src/db/schema/payrollSheet.ts",
        "src/domain/payroll/index.ts",
        "src/domain/payroll/register.ts",
        "src/domain/payroll/sheet/adjustments.ts",
        "src/domain/payroll/sheet/calc.ts",
        "src/domain/payroll/sheet/check.ts",
        "src/domain/payroll/sheet/export.ts",
        "src/domain/payroll/sheet/index.ts",
        "src/domain/payroll/sheet/load.ts",
        "src/domain/payroll/sheet/pending.ts",
        "src/domain/payroll/sheet/project.ts",
        "src/domain/payroll/sheet/screen.ts",
        "src/domain/payroll/sheet/sheet.test.ts",
        "src/domain/payroll/sheet/sources.ts",
        "src/domain/payroll/sheet/status.ts",
        "src/domain/payroll/sheet/types.ts",
        "src/ui/dashboard/slots/PayrollSlot.tsx",
        "src/ui/payroll/sheet/AdjustmentDecision.tsx",
        "src/ui/payroll/sheet/AdjustmentForm.tsx",
        "src/ui/payroll/sheet/CheckPanel.tsx",
        "src/ui/payroll/sheet/SheetFilters.tsx",
        "src/ui/payroll/sheet/SheetPanel.tsx",
        "src/ui/payroll/sheet/SheetRows.tsx",
        "src/ui/payroll/sheet/SheetStatusBar.tsx",
        "src/ui/payroll/sheet/SheetTiles.tsx",
        "src/ui/payroll/sheet/columns.tsx",
        "src/ui/payroll/sheet/format.ts",
        "src/ui/payroll/sheetActions.ts",
        "src/ui/nav/registry.ts",
        "messages/ru/nav.json",
        "messages/uz/nav.json"
      ],
      "review": {
        "main": "blocking M-75 → repaired → clean",
        "risk": "findings, no blocking"
      }
    },
    {
      "id": "13",
      "title": "Главные точек, отчёты склада и цеха",
      "requirements": [
        "R15",
        "R05",
        "R11",
        "R13",
        "G12"
      ],
      "blockedBy": [
        "05"
      ],
      "wave": 5,
      "zone": [
        "src/app/l/page.tsx и главные ресторана, Маркета, склада, цеха",
        "src/app/l/day/",
        "src/app/l/suppliers/",
        "src/domain/reports/defs/ (location_daily, supplier_receipts)",
        "листы выбора"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 0,
      "handoffs": 2,
      "agent": "t13c-point-homes",
      "startedAt": "2026-12-06T03:07:28+05:00",
      "finishedAt": "2026-12-06T06:26:19+05:00",
      "commit": "4dd7edb",
      "tests": {
        "passed": 1143,
        "failed": 0
      },
      "files": [
        "src/ui/kit/todayLimit.ts",
        "src/ui/kit/todayLimit.test.ts",
        "src/ui/kit/TodayList.tsx",
        "src/ui/kit/Tile.tsx",
        "src/app/l/homeLayout.ts",
        "src/app/l/homeLayout.test.ts",
        "src/app/l/PointTiles.tsx",
        "src/app/l/page.tsx",
        "src/app/l/day",
        "src/app/l/suppliers",
        "src/app/tasks/page.tsx",
        "src/domain/reports/defs/location_daily.ts",
        "src/domain/reports/defs/supplier_receipts.ts",
        "src/domain/reports/pointReports.test.ts",
        "src/domain/reports/tasks.ts",
        "src/domain/receiving/register.ts",
        "src/domain/alerts/register.ts",
        "src/domain/alerts/notifications.ts",
        "src/domain/alerts/tasksSource.test.ts",
        "src/proxy.ts",
        "src/proxy.test.ts",
        "messages/ru/movement.json",
        "messages/uz/movement.json",
        "e2e/home-viewport.spec.ts",
        "e2e/support/ui.ts",
        "e2e/act-as.spec.ts",
        "e2e/cex-ops.spec.ts",
        "e2e/inventory.spec.ts",
        "e2e/language.spec.ts",
        "e2e/movement.spec.ts",
        "e2e/network-day.spec.ts",
        "e2e/receiving.spec.ts",
        "e2e/screens.spec.ts",
        "src/ui/nav/RoleHome.tsx",
        "messages/uz/reports.json",
        "messages/uz/nav.json",
        "messages/ru/reports.json",
        "src/ui/kit/forbidden-classes.exceptions.ts",
        "src/ui/nav/registry.ts",
        "src/domain/reports/money-foundation.test.ts",
        "src/domain/reports/registry.ts",
        "src/domain/reports/defs/moneyPending.ts"
      ],
      "review": {
        "main": "findings, no blocking → 3 criteria to ticket 33"
      }
    },
    {
      "id": "14",
      "title": "Подотчёт закупщика и оплата в закупке",
      "requirements": [
        "G07",
        "G12",
        "R18i"
      ],
      "blockedBy": [
        "11",
        "10"
      ],
      "wave": 6,
      "zone": [
        "src/domain/payables/advances/",
        "src/domain/purchasing/ (поля оплаты)",
        "src/offline/ (только поля)",
        "src/app/p/purchase/ (поля)",
        "src/app/p/advance/",
        "drizzle/ (жетон + custom-триггер 0005)"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 1,
      "handoffs": 2,
      "agent": "t14c-purchaser-advance",
      "startedAt": "2026-12-06T05:07:51+05:00",
      "review": {
        "main": "blocking menu → repaired → clean",
        "risk": "findings: legacy NULL payment phantom advance → repair sent; 2 to report"
      },
      "finishedAt": "2026-12-06T06:46:14+05:00",
      "commit": "decf9a5",
      "tests": {
        "passed": 1158,
        "failed": 0
      },
      "files": [
        "drizzle/0023_tense_elektra.sql",
        "drizzle/0024_documents_payment_header.sql",
        "drizzle/meta/0023_snapshot.json",
        "drizzle/meta/0024_snapshot.json",
        "src/db/schema/advances.ts",
        "src/db/schema/ledger.ts",
        "src/domain/payables",
        "src/domain/init.ts",
        "src/domain/purchasing/purchases.ts",
        "src/domain/purchasing/schema.ts",
        "src/domain/purchasing/types.ts",
        "src/domain/purchasing/reads.ts",
        "src/domain/purchasing/payment.test.ts",
        "src/domain/purchasing/purchasing.test.ts",
        "src/domain/ledger/documents.ts",
        "src/domain/ledger/types.ts",
        "src/domain/reports/defs/advances.ts",
        "src/domain/reports/network-overview.test.ts",
        "src/app/p/advance",
        "src/app/a/money/advances",
        "src/app/p/page.tsx",
        "src/app/p/purchase/model.ts",
        "src/app/p/purchase/PurchaseFlow.tsx",
        "src/app/p/purchase/FormParts.tsx",
        "messages/ru/advances.json",
        "messages/uz/advances.json",
        "e2e/advance.spec.ts",
        "drizzle/meta/_journal.json",
        "messages/uz/reports.json",
        "messages/uz/nav.json",
        "messages/ru/reports.json",
        "messages/ru/nav.json",
        "src/domain/reports/money-foundation.test.ts",
        "src/domain/reports/registry.ts",
        "src/ui/nav/registry.ts",
        "src/db/schema/index.ts",
        "src/domain/reports/defs/moneyPending.ts"
      ]
    },
    {
      "id": "15",
      "title": "Контроль кассы и журнал отчётов",
      "requirements": [
        "G01",
        "G08",
        "G12"
      ],
      "blockedBy": [
        "08",
        "11"
      ],
      "wave": 6,
      "zone": [
        "src/domain/cash/control/",
        "src/app/a/money/daily/",
        "src/app/a/money/report-log/",
        "src/app/l/report-log/",
        "печать отчёта дня (на каркасе таска 11)"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 1,
      "handoffs": 1,
      "startedAt": "2026-12-06T05:35:14+05:00",
      "agent": "t15b-cash-control",
      "review": {
        "main": "findings: M-29 criterion not delivered → repair sent → repaired (no re-review: non-blocking)",
        "risk": "findings: replay-before-rights, closedEditId check → repair sent"
      },
      "finishedAt": "2026-12-06T06:54:51+05:00",
      "commit": "0f838a7",
      "tests": {
        "passed": 1174,
        "failed": 0
      },
      "files": [
        "drizzle/0025_yielding_juggernaut.sql",
        "drizzle/0026_daily_report_events_guard.sql",
        "drizzle/meta/0025_snapshot.json",
        "drizzle/meta/0026_snapshot.json",
        "src/db/schema/cashControl.ts",
        "src/domain/cash/control",
        "src/domain/cash/index.ts",
        "src/domain/cash/transfers/held.ts",
        "src/domain/cash/transfers/confirm.ts",
        "src/domain/cash/transfers/register.ts",
        "src/domain/money/index.ts",
        "src/domain/reports/defs/daily_reports.ts",
        "messages/ru/cashctl.json",
        "messages/uz/cashctl.json",
        "src/app/money/report",
        "src/app/a/money/daily",
        "src/app/a/money/report-log",
        "src/app/l/report-log",
        "e2e/cash-control.spec.ts",
        "src/ui/nav/nav.test.ts",
        "drizzle/meta/_journal.json",
        "src/ui/nav/registry.ts",
        "src/db/schema/index.ts",
        "src/domain/cash/register.ts",
        "src/domain/cash/close.ts",
        "src/domain/reports/money-foundation.test.ts",
        "src/domain/reports/registry.ts",
        "src/domain/reports/defs/moneyPending.ts"
      ]
    },
    {
      "id": "16",
      "title": "Экраны точки в новом дизайне",
      "requirements": [
        "R10",
        "R11",
        "R13",
        "R18i"
      ],
      "blockedBy": [
        "13"
      ],
      "wave": 6,
      "zone": [
        "экраны операций точки в src/app/l/ (приёмка, сборка, отгрузки, выдача, выпуск, списание, возврат, инвентаризация, заявки)",
        "src/ui/receiving/"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0,
      "startedAt": "2026-12-06T06:28:28+05:00",
      "agent": "t16-point-screens",
      "finishedAt": "2026-12-06T07:01:06+05:00",
      "commit": "585dc3b",
      "tests": {
        "passed": 1174,
        "failed": 0
      },
      "files": [
        "src/app/l/_ship/CarrierStep.tsx",
        "src/app/l/_ship/OverdraftConfirm.tsx",
        "src/app/l/_ship/Shipped.tsx",
        "src/app/l/inventory/CancelPanel.tsx",
        "src/app/l/inventory/Result.tsx",
        "src/app/l/inventory/Sheet.tsx",
        "src/app/l/issue/IssueForm.tsx",
        "src/app/l/issue/Posted.tsx",
        "src/app/l/issue/lines.tsx",
        "src/app/l/pick/[requestId]/PickFlow.tsx",
        "src/app/l/receive/InvoiceForm.tsx",
        "src/app/l/receive/ReceiveError.tsx",
        "src/app/l/receive/ResultView.tsx",
        "src/app/l/receive/lines.tsx",
        "src/app/l/receive/[documentId]/BlindSheetForm.tsx",
        "src/app/l/receive/unplanned/UnplannedForm.tsx",
        "src/app/l/requests/page.tsx",
        "src/app/l/requests/RequestControls.tsx",
        "src/app/l/requests/new/RequestForm.tsx",
        "src/app/l/ship/ShipForm.tsx",
        "src/app/l/stock/page.tsx",
        "src/app/l/write-off/StockOpForm.tsx",
        "src/ui/receiving/ComparisonTable.tsx",
        "src/ui/receiving/PhotoField.tsx",
        "messages/ru/receiving.json",
        "messages/uz/receiving.json",
        "messages/ru/movement.json",
        "messages/uz/movement.json",
        "messages/ru/common.json",
        "messages/uz/common.json",
        "src/ui/kit/forbidden-classes.exceptions.ts"
      ],
      "review": {
        "main": "findings, no blocking → 3 criteria to ticket 33"
      }
    },
    {
      "id": "17",
      "title": "Долги поставщикам",
      "requirements": [
        "G07",
        "R18i"
      ],
      "blockedBy": [
        "14"
      ],
      "wave": 7,
      "zone": [
        "src/domain/payables/debts/",
        "вызовы в receiving / movement / cash (по строке)",
        "src/app/a/money/debts/",
        "src/app/l/debts/",
        "src/app/p/debts/"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 1,
      "handoffs": 2,
      "startedAt": "2026-12-06T06:46:38+05:00",
      "agent": "t17c-debts-repair",
      "review": {
        "main": "BLOCKING: M-32 approval and invoice photo in paySupplierFromMainCash; M-46 payment from advance has no owner → repair (t17c)",
        "risk": "BLOCKING: reviseReport does not resync debt; non-blocking: overdue alert audience → repair (t17c) → re-review: all 3 closed; overdue-alert audience reverted (moved to ticket 20)"
      },
      "finishedAt": "2026-12-06T08:02:31+05:00",
      "commit": "7b4cfe3",
      "tests": {
        "passed": 1229,
        "failed": 0
      },
      "files": [
        "drizzle/0028_bent_tenebrous.sql",
        "drizzle/0029_supplier_debts_append_only.sql",
        "drizzle/meta/0028_snapshot.json",
        "drizzle/meta/0029_snapshot.json",
        "e2e/supplier-debts.spec.ts",
        "e2e/receiving.spec.ts",
        "messages/ru/debts.json",
        "messages/uz/debts.json",
        "src/app/a/money/debts",
        "src/app/l/debts",
        "src/app/p/debts",
        "src/ui/debts",
        "src/db/schema/supplierDebts.ts",
        "src/domain/payables/debts",
        "src/domain/payables/index.ts",
        "src/domain/payables/register.ts",
        "src/domain/payables/settlement.ts",
        "src/domain/receiving/invoice.ts",
        "src/domain/receiving/resolve.ts",
        "src/domain/receiving/receiving.test.ts",
        "src/domain/movement/supplierReturn.ts",
        "src/domain/cash/transfers/mainCash.ts",
        "drizzle/meta/_journal.json",
        "src/db/schema/index.ts",
        "src/domain/cash/close.ts",
        "src/ui/nav/registry.ts",
        "messages/ru/nav.json",
        "messages/uz/nav.json",
        "src/domain/identity/permissions.ts",
        "src/domain/identity/types.ts",
        "src/domain/cash/control/revise.ts"
      ]
    },
    {
      "id": "18",
      "title": "Документ и общие экраны",
      "requirements": [
        "R10",
        "R11",
        "R18i",
        "R04"
      ],
      "blockedBy": [
        "05"
      ],
      "wave": 7,
      "zone": [
        "src/app/doc/[id]/",
        "src/app/history/",
        "src/app/profile/",
        "src/app/login/",
        "src/app/setup/",
        "экраны ошибок",
        "src/ui/feedback/"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 1,
      "handoffs": 0,
      "agent": "t18-doc-common",
      "startedAt": "2026-12-06T03:10:16+05:00",
      "finishedAt": "2026-12-06T04:34:18+05:00",
      "commit": "8481fd9",
      "tests": {
        "passed": 1077,
        "failed": 0
      },
      "files": [
        "src/domain/movement/cancelRecord.test.ts",
        "src/domain/movement/cancelRecent.ts",
        "src/domain/movement/index.ts",
        "src/app/doc/[id]/CancelControl.tsx",
        "src/app/doc/[id]/page.tsx",
        "src/app/doc/[id]/actions.ts",
        "src/app/doc/[id]/TransferControls.tsx",
        "src/app/doc/[id]/ReceivingBlock.tsx",
        "src/app/doc/[id]/correct/CorrectionForm.tsx",
        "src/app/not-found.tsx",
        "src/app/error.tsx",
        "src/app/history/page.tsx",
        "src/app/login/page.tsx",
        "src/app/login/LoginForm.tsx",
        "src/app/setup/page.tsx",
        "src/app/setup/SetupForm.tsx",
        "src/app/profile/page.tsx",
        "src/app/profile/suggestions/page.tsx",
        "src/app/profile/device.ts",
        "src/app/profile/actions.ts",
        "src/app/profile/LogoutEverywhere.tsx",
        "src/app/profile/DevicesSection.tsx",
        "src/app/profile/devices/page.tsx",
        "src/ui/feedback/AdminSendButton.tsx",
        "src/ui/feedback/SuggestionAdminCard.tsx",
        "src/ui/feedback/ListError.tsx",
        "messages/ru/docview.json",
        "messages/uz/docview.json",
        "messages/ru/sessions.json",
        "messages/uz/sessions.json",
        "e2e/doc-common.spec.ts",
        "e2e/movement.spec.ts",
        "e2e/offline-purchase.spec.ts",
        "src/app/doc/[id]/backTarget.ts",
        "src/app/doc/[id]/backTarget.test.ts",
        "src/ui/kit/forbidden-classes.exceptions.ts"
      ],
      "review": {
        "main": "blocking full e2e → repaired (181 passed, 6 red in zone 13)",
        "risk": "findings, no blocking"
      }
    },
    {
      "id": "19",
      "title": "Зарплата: долги сотрудников, выплаты, увольнение",
      "requirements": [
        "R03",
        "G11",
        "G04"
      ],
      "blockedBy": [
        "12",
        "11"
      ],
      "wave": 7,
      "zone": [
        "src/domain/payroll/payouts/",
        "src/app/a/payroll/ (вкладка «Выплаты»)",
        "src/app/employee/[id]/ («Выдать аванс»)"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 1,
      "handoffs": 2,
      "startedAt": "2026-12-06T05:56:01+05:00",
      "agent": "t19c-payroll-payouts",
      "review": {
        "main": "findings: M-102, M-84, tests → repair (t19c) → repaired",
        "risk": "findings: 50% check ignores open proposals, cancel vs offset → repair (t19c) → repaired"
      },
      "finishedAt": "2026-12-06T07:12:22+05:00",
      "commit": "e464984",
      "tests": {
        "passed": 1190,
        "failed": 1,
        "note": "1 — известный флак receiving.test.ts:274 (UUID с «50»)"
      },
      "files": [
        "drizzle/0027_lowly_wendell_rand.sql",
        "drizzle/meta/0027_snapshot.json",
        "src/db/schema/payroll.ts",
        "src/db/schema/payrollSheet.ts",
        "src/db/schema/money.ts",
        "src/domain/payroll/payouts",
        "src/domain/payroll/index.ts",
        "src/domain/payroll/debts.ts",
        "src/domain/payroll/register.ts",
        "src/domain/payroll/sheet/status.ts",
        "src/domain/payroll/sheet/load.ts",
        "src/domain/cash/register.ts",
        "src/domain/cash/lines.ts",
        "src/domain/cash/transfers/mainCash.ts",
        "src/domain/cash/transfers/act.ts",
        "src/domain/money/docs.ts",
        "src/domain/reports/defs/payroll_payouts.ts",
        "src/ui/payroll/payoutActions.ts",
        "src/ui/payroll/PayoutControls.tsx",
        "src/ui/payroll/PayoutsPanel.tsx",
        "src/ui/payroll/EmployeeMoney.tsx",
        "src/ui/payroll/sheet/SheetStatusBar.tsx",
        "src/ui/payroll/sheet/SheetRows.tsx",
        "src/app/employee/[id]/page.tsx",
        "src/app/a/payroll/page.tsx",
        "src/app/money/doc/[id]/print/page.tsx",
        "messages/ru/payroll.json",
        "messages/uz/payroll.json",
        "messages/ru/transfers.json",
        "messages/uz/transfers.json",
        "e2e/payroll-payouts.spec.ts"
      ]
    },
    {
      "id": "20",
      "title": "Заявки на оплату и платёжный календарь",
      "requirements": [
        "G07",
        "G10",
        "G05",
        "G04"
      ],
      "blockedBy": [
        "17"
      ],
      "wave": 8,
      "zone": [
        "src/domain/payables/requests/",
        "src/app/a/money/requests/",
        "src/app/ip/requests/",
        "src/app/l/debts/ (вкладка «Заявки»)",
        "src/app/p/requests/",
        "src/app/a/money/flow/ (календарь)"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 1,
      "handoffs": 2,
      "startedAt": "2026-12-06T08:09:17+05:00",
      "agent": "t20d-form-e2e",
      "commit": "58d612d + f6155c4",
      "review": {
        "main": "no blocking; criterion 33 closed (cancel of paid → reversePaymentBySource)",
        "risk": "no blocking; request invoice photo unreadable by approver → fixed before commit",
        "orchestrator": "M-49 form lacks invoice selection, article, invoice photo, MoneyInput → t20c (separate commit)",
        "form": "re-review: no blocking"
      },
      "finishedAt": "2026-12-06T09:15:42+05:00"
    },
    {
      "id": "21",
      "title": "Знакомство с платформой: механизм и главные",
      "requirements": [
        "R06",
        "R07",
        "R08",
        "R20i",
        "R04",
        "R13"
      ],
      "blockedBy": [
        "05",
        "09",
        "10",
        "13",
        "18"
      ],
      "wave": 8,
      "zone": [
        "src/ui/tour/",
        "messages/*/tour.json",
        "отметки экскурсий в identity (listSeenTours, markTourSeen, resetTours)",
        "drizzle/ (жетон)",
        "src/app/profile/ («Пройти заново»)"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0,
      "startedAt": "2026-12-06T07:06:38+05:00",
      "agent": "t21-tour-engine",
      "review": {
        "main": "no blocking → 4 criteria to ticket 32, 1 to ticket 33"
      },
      "finishedAt": "2026-12-06T08:06:14+05:00",
      "commit": "5b632a1",
      "tests": {
        "passed": 1258,
        "failed": 0
      },
      "files": [
        "src/db/schema/tours.ts",
        "drizzle/0030_light_absorbing_man.sql",
        "drizzle/meta/0030_snapshot.json",
        "src/domain/identity/tours.ts",
        "src/domain/identity/tours.test.ts",
        "src/domain/identity/index.ts",
        "src/ui/tour",
        "src/app/profile/RestartTour.tsx",
        "src/app/profile/page.tsx",
        "messages/ru/tour.json",
        "messages/uz/tour.json",
        "e2e/tour.spec.ts",
        "e2e/support/db.ts",
        "src/ui/kit/viewer.tsx",
        "src/ui/identity/server.ts",
        "src/ui/identity/SessionGate.tsx",
        "src/ui/kit/Screen.tsx",
        "drizzle/meta/_journal.json",
        "src/db/schema/index.ts"
      ]
    },
    {
      "id": "22",
      "title": "Экраны сети в новом дизайне",
      "requirements": [
        "R10",
        "R16",
        "R18i",
        "R13",
        "G08"
      ],
      "blockedBy": [
        "09",
        "06",
        "02",
        "03"
      ],
      "wave": 8,
      "zone": [
        "экраны сети первого круга в src/app/a/ (тревоги, журнал, отчёты, предложения, справочники, настройки, импорт)",
        "src/ui/alerts/ (обёртка, не AlertCard)",
        "src/ui/dashboard/"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 1,
      "handoffs": 1,
      "agent": "t22b-network-screens",
      "startedAt": "2026-12-06T03:16:13+05:00",
      "review": {
        "main": "findings: U.3.7 rows 27, 36, M-9 tests, full e2e not run → t22b queued → repaired (t22b) → re-review: closed, no blocking"
      },
      "finishedAt": "2026-12-06T07:19:59+05:00",
      "commit": "b11c41d",
      "tests": {
        "passed": 1203,
        "failed": 0
      },
      "files": [
        "e2e/feedback.spec.ts",
        "e2e/screens.spec.ts",
        "messages/ru/catalog.json",
        "messages/ru/network.json",
        "messages/uz/catalog.json",
        "messages/uz/network.json",
        "src/app/a/act-as/page.tsx",
        "src/app/a/alerts/page.tsx",
        "src/app/a/directory/actions.ts",
        "src/app/a/directory/min-stock/page.tsx",
        "src/app/a/directory/products/import/ImportForm.tsx",
        "src/app/a/directory/settingsInput.test.ts",
        "src/app/a/directory/settingsInput.ts",
        "src/app/a/directory/users/AccessExtras.tsx",
        "src/app/a/directory/users/page.tsx",
        "src/app/a/journal/page.tsx",
        "src/app/a/settings/page.tsx",
        "src/app/a/suggestions/ExportMenu.tsx",
        "src/app/a/suggestions/page.tsx",
        "src/domain/catalog/settingsGroups.test.ts",
        "src/domain/identity/servedList.ts",
        "src/domain/reports/defs/journal.ts",
        "src/domain/reports/types.ts",
        "src/ui/alerts/AlertFilters.tsx",
        "src/ui/alerts/AlertList.tsx",
        "src/ui/feedback/SuggestionAdminCard.tsx",
        "src/ui/feedback/screenTitle.test.ts",
        "src/ui/feedback/screenTitle.ts",
        "src/ui/identity/EntityForm.tsx",
        "src/ui/table/cells.tsx",
        "messages/uz/nav.json",
        "messages/ru/nav.json",
        "src/ui/kit/forbidden-classes.exceptions.ts",
        "src/ui/nav/registry.ts"
      ]
    },
    {
      "id": "23",
      "title": "Банк: загрузка выписки и разнос",
      "requirements": [
        "G05",
        "G08"
      ],
      "blockedBy": [
        "06",
        "20"
      ],
      "wave": 9,
      "zone": [
        "src/domain/bank/",
        "src/db/schema/ (bank)",
        "drizzle/ (жетон)",
        "src/app/ip/accounts/",
        "src/app/a/money/accounts/ (вкладки «Счета и выписки», «Правила разноса»)",
        "messages/*/bank.json"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 1,
      "handoffs": 1,
      "agent": "t23c-bank-repair",
      "startedAt": "2026-12-06T08:59:24+05:00",
      "review": {
        "main": "BLOCKING: M-57 special flows not on screen; M-54 statuses Разнесено/Исключено not visible → t23c",
        "risk": "BLOCKING: upload route reads body before role check; identical lines in one file collapse silently → t23c",
        "main2": "repair re-review: no blocking",
        "risk2": "repair re-review: no blocking"
      },
      "commit": "e61b66c",
      "finishedAt": "2026-12-06T09:44:15+05:00"
    },
    {
      "id": "24",
      "title": "Кадровые документы, трудовой договор и МВД",
      "requirements": [
        "R03",
        "G11",
        "R19i"
      ],
      "blockedBy": [
        "07",
        "19"
      ],
      "wave": 9,
      "zone": [
        "src/domain/payroll/hr/",
        "src/app/employee/[id]/ (блоки «Документы», «Трудовой договор», «МВД»)"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 1,
      "handoffs": 1,
      "agent": "t24b-hr-hardening",
      "review": {
        "main": "no blocking; MVD button writes today instead of the actual date; bodySizeLimit global → repair (t24b)",
        "risk": "no blocking; PDF inline, upload race, bodySizeLimit for all actions → repair (t24b)",
        "risk2": "repair re-review: no blocking"
      },
      "commit": "62f52ea",
      "finishedAt": "2026-12-06T08:47:01+05:00"
    },
    {
      "id": "25",
      "title": "Доходы и расходы",
      "requirements": [
        "G02",
        "G03"
      ],
      "blockedBy": [
        "08",
        "11",
        "15"
      ],
      "wave": 9,
      "zone": [
        "src/domain/reports/defs/ (incomes, expenses, rent)",
        "src/app/a/money/income/",
        "src/app/a/money/expenses/",
        "src/app/l/expenses/",
        "src/app/ip/income/",
        "src/app/ip/expenses/"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 1,
      "handoffs": 1,
      "startedAt": "2026-12-06T07:17:29+05:00",
      "agent": "t25b-income-repair",
      "review": {
        "main": "no blocking; tolerance constant vs setting, audience test type, daily link params → repair (t25b, queued)",
        "risk": "BLOCKING: income article not checked on server (system / other point) → repair (t25b, queued) → repaired (t25b) → re-review: closed"
      },
      "finishedAt": "2026-12-06T08:23:21+05:00",
      "commit": "20e5d0c",
      "tests": {
        "passed": 1281,
        "failed": 0,
        "note": "e2e после починки — в полном прогоне таска 20"
      },
      "files": [
        "src/domain/reports/defs/incomes.ts",
        "src/domain/reports/defs/expenses.ts",
        "src/domain/reports/defs/rent.ts",
        "src/domain/reports/defs/incomeExpenseSql.ts",
        "src/domain/money/incomeExpense.ts",
        "src/domain/money/incomeExpense.test.ts",
        "src/domain/money/movements.ts",
        "src/domain/money/register.ts",
        "src/domain/money/index.ts",
        "src/domain/cash/lines.ts",
        "src/domain/cash/types.ts",
        "src/domain/cash/read.ts",
        "src/domain/cash/shift.test.ts",
        "src/domain/cash/close.ts",
        "src/domain/cash/control/revise.ts",
        "src/db/schema/cash.ts",
        "drizzle/0031_ordinary_satana.sql",
        "drizzle/meta/0031_snapshot.json",
        "src/app/l/report/model.ts",
        "src/app/l/report/Extras.tsx",
        "src/app/a/money/income/page.tsx",
        "src/app/a/money/expenses/page.tsx",
        "src/app/a/money/expenses/GeneralShares.tsx",
        "src/app/l/expenses",
        "src/app/ip/income",
        "src/app/ip/expenses",
        "src/domain/alerts/audience.test.ts",
        "messages/ru/incomes.json",
        "messages/uz/incomes.json",
        "e2e/income-expenses.spec.ts",
        "drizzle/meta/_journal.json",
        "src/domain/reports/registry.ts",
        "src/domain/reports/defs/moneyPending.ts",
        "src/domain/reports/money-foundation.test.ts",
        "src/ui/nav/registry.ts",
        "messages/ru/reports.json",
        "messages/uz/reports.json",
        "messages/ru/cash.json",
        "messages/uz/cash.json"
      ]
    },
    {
      "id": "26",
      "title": "Сверки эквайринга и неделя банка",
      "requirements": [
        "G06"
      ],
      "blockedBy": [
        "23",
        "15"
      ],
      "wave": 10,
      "zone": [
        "src/domain/bank/recon/",
        "src/app/a/money/acquiring/ (вкладки «Сверки», «Неделя банка»)",
        "src/app/ip/acquiring/ (те же вкладки)"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 1,
      "handoffs": 0,
      "agent": "t26b-recon-repair",
      "startedAt": "2026-12-06T09:44:29+05:00",
      "review": {
        "main": "no blocking; final week close without confirmation",
        "risk": "re-review: no blocking"
      },
      "commit": "10edfe9",
      "finishedAt": "2026-12-06T10:42:58+05:00"
    },
    {
      "id": "27",
      "title": "Выплаты учредителям и плановые платежи",
      "requirements": [
        "G04",
        "G08"
      ],
      "blockedBy": [
        "11",
        "23"
      ],
      "wave": 10,
      "zone": [
        "src/domain/money/founders/",
        "src/app/a/money/flow/ (вкладки «Выплаты учредителям», «Плановые платежи»)"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 1,
      "handoffs": 1,
      "agent": "t27c-founders-repair",
      "startedAt": "2026-12-06T09:44:29+05:00",
      "review": {
        "main": "no blocking; planned payment settled without amount check",
        "risk": "re-review: no blocking"
      },
      "commit": "089408c",
      "finishedAt": "2026-12-06T10:29:11+05:00"
    },
    {
      "id": "28",
      "title": "Официальная часть зарплаты из 1С",
      "requirements": [
        "G11",
        "R19i",
        "R03"
      ],
      "blockedBy": [
        "12",
        "23"
      ],
      "wave": 10,
      "zone": [
        "src/domain/payroll/official/",
        "src/app/ip/payroll/ (с вкладкой «Реестр выплат»)",
        "src/domain/reports/defs/ (official_pay_register)"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 1,
      "handoffs": 0,
      "agent": "t28b-official-repair",
      "startedAt": "2026-12-06T09:44:29+05:00",
      "review": {
        "main": "no blocking; re-upload of an older file is a silent replay",
        "risk": "re-review: no blocking"
      },
      "commit": "10edfe9",
      "finishedAt": "2026-12-06T10:42:58+05:00"
    },
    {
      "id": "29",
      "title": "Экран учредителей",
      "requirements": [
        "R16",
        "G04",
        "G10",
        "R18i"
      ],
      "blockedBy": [
        "09",
        "12",
        "15",
        "17",
        "19",
        "20",
        "25",
        "26",
        "27",
        "28"
      ],
      "wave": 11,
      "zone": [
        "src/domain/reports/founders/",
        "src/app/a/page.tsx (блоки в слоте таска 09)",
        "src/app/a/indicators/"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 0,
      "handoffs": 1,
      "agent": "t29b-founders-screen",
      "startedAt": "2026-12-06T10:43:12+05:00",
      "review": {
        "main": "no blocking; follow-ups done (revenue scope test + mutation, FOT% by entity, dead overview.ts removed)"
      },
      "commit": "ba60cef",
      "finishedAt": "2026-12-06T11:30:47+05:00"
    },
    {
      "id": "30",
      "title": "Денежные отчёты и «Руководителям»",
      "requirements": [
        "G12",
        "G04",
        "R16"
      ],
      "blockedBy": [
        "09",
        "12",
        "15",
        "17",
        "19",
        "20",
        "25",
        "26",
        "27",
        "28"
      ],
      "wave": 11,
      "zone": [
        "src/domain/reports/defs/ (новые файлы)",
        "src/domain/reports/defs/journal.ts",
        "денежные колонки locations_compare",
        "денежные числа getProjectsMap"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 1,
      "handoffs": 2,
      "agent": "t30d-reports-repair",
      "startedAt": "2026-12-06T10:43:12+05:00",
      "review": {
        "main": "re-review: no blocking (M-92 columns complete, plan rule shared in revenuePlan.ts); label FOT% «за месяц» and revenue-equality mini-test → ticket 33",
        "risk": "no blocking; payment_requests access wider than M.3.11 (cash manager) → t30d"
      },
      "commit": "ba60cef",
      "finishedAt": "2026-12-06T11:30:47+05:00"
    },
    {
      "id": "31",
      "title": "Смена без сети",
      "requirements": [
        "G01",
        "G08"
      ],
      "blockedBy": [
        "15",
        "10",
        "14"
      ],
      "wave": 11,
      "zone": [
        "src/offline/ (outbox смены и фото)",
        "src/app/sw.js/",
        "офлайн-ветка src/app/l/report/"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 1,
      "handoffs": 0,
      "startedAt": "2026-12-06T08:18:32+05:00",
      "agent": "t31b-offline-hardening",
      "review": {
        "main": "no blocking",
        "risk": "no blocking; worker PIN stays in IndexedDB after failure and logout, orphan shift photos, no body limit → t31b"
      },
      "commit": "d7fba42",
      "finishedAt": "2026-12-06T09:04:46+05:00"
    },
    {
      "id": "32",
      "title": "Экскурсии разделов и «?»",
      "requirements": [
        "R08",
        "R06",
        "R04",
        "R05",
        "R07"
      ],
      "blockedBy": [
        "06",
        "07",
        "08",
        "11",
        "12",
        "14",
        "15",
        "16",
        "17",
        "18",
        "19",
        "20",
        "21",
        "22",
        "23",
        "24",
        "25",
        "26",
        "27",
        "28",
        "29",
        "30",
        "31"
      ],
      "wave": 12,
      "zone": [
        "messages/*/help.json",
        "шаги экскурсий разделов",
        "лист «?»",
        "обход «каждая кнопка объяснена»"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 1,
      "handoffs": 1,
      "agent": "t32c-tours-repair",
      "startedAt": "2026-12-06T11:30:55+05:00",
      "review": {
        "main": "re-review: no blocking (static caption check + seeded sweep; shared explanations fit all sections)"
      },
      "commit": "3bc5856",
      "finishedAt": "2026-12-06T13:19:39+05:00"
    },
    {
      "id": "33",
      "title": "Тексты одним проходом и финал",
      "requirements": [
        "R14",
        "R17i",
        "R12",
        "R13",
        "R18i",
        "G09",
        "G13"
      ],
      "blockedBy": [
        "32"
      ],
      "wave": 13,
      "zone": [
        "messages/* (все словари)",
        "тест запрещённых классов (пустой список)",
        "src/app/globals.css (выключение старой палитры)"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 0,
      "handoffs": 1,
      "agent": "t33c-final",
      "startedAt": "2026-12-06T13:19:39+05:00",
      "review": {
        "risk": "pass 1 proxy and pass 4 networkCtx: no blocking"
      },
      "commit": "f7f7802 280749b 93dbdf7 5678b15",
      "finishedAt": "2026-12-06T14:24:21+05:00"
    },
    {
      "id": "34",
      "title": "Целостность денег: неизменяемые поля и гонки",
      "requirements": [
        "G04",
        "G08",
        "G11",
        "G07"
      ],
      "blockedBy": [
        "33"
      ],
      "wave": 14,
      "zone": [
        "drizzle/0041_*",
        "src/domain/cash/transfers/*",
        "src/domain/cash/lines.ts",
        "src/domain/payables/debts*"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0,
      "agent": "t34-integrity",
      "startedAt": "2026-12-06T14:31:24+05:00",
      "origin": "приёмка: замечания, повторившиеся в 3+ тасках",
      "commit": "d74f4da",
      "finishedAt": "2026-12-06T14:58:54+05:00",
      "review": {
        "risk": "pass, no blocking"
      }
    },
    {
      "id": "35",
      "title": "Права: одно правило учредителя и области бухгалтера по ИП",
      "requirements": [
        "G04",
        "G05",
        "R03",
        "G11"
      ],
      "blockedBy": [
        "33"
      ],
      "wave": 14,
      "zone": [
        "src/domain/money/approvals.ts",
        "src/domain/payroll/*",
        "src/domain/bank/lines.ts",
        "src/domain/reports/*.test.ts"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0,
      "agent": "t35-rights",
      "startedAt": "2026-12-06T14:31:24+05:00",
      "origin": "приёмка: замечания, повторившиеся в 3+ тасках",
      "commit": "d17b974",
      "finishedAt": "2026-12-06T16:12:11+05:00",
      "review": {
        "main": "pass",
        "risk": "pass after fix (classifyLine)"
      }
    },
    {
      "id": "36",
      "title": "Экраны и тексты по слепой приёмке",
      "requirements": [
        "R14",
        "R03",
        "G12",
        "R04"
      ],
      "blockedBy": [
        "33"
      ],
      "wave": 14,
      "zone": [
        "src/app/**, src/ui/** (места из приёмки)",
        "messages/*",
        "e2e обход — проверка сырых дат"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0,
      "agent": "t36-blind-fixes",
      "startedAt": "2026-12-06T14:44:31+05:00",
      "origin": "слепая приёмка",
      "commit": "ce43bc6",
      "finishedAt": "2026-12-06T16:17:48+05:00",
      "review": {
        "main": "pass, no blocking"
      },
      "extraCommits": [
        "date fix after final e2e"
      ]
    }
  ],
  "singlePass": null,
  "tests": {
    "passed": 1774,
    "failed": 0,
    "e2e": {
      "passed": 364,
      "failed": 0,
      "skipped": 46
    }
  },
  "debt": {
    "placeholders": [],
    "assumptions": [],
    "emptyEnv": [
      {
        "name": "PAYROLL_HASH_KEY",
        "why": "HMAC номеров карт и паспортов в зарплатном проекте (таск 07); без него в проде — отказ",
        "ticket": "07"
      }
    ]
  },
  "additions": [],
  "coverage": {
    "findings": 18,
    "missing": 4,
    "half": 6,
    "extra": 8,
    "note": "G2: 4 пропуска (МВД, реестр бух. по ИП, одна ведомость вместо ведомости и сводки, объяснение по нажатию) и 6 «наполовину» (зарплата в самой Панели, колонки на карту/наличными, договор, аванс без точки, каждая кнопка, двухшаговые утверждения) — дописаны историями U-36…U-41, U-47, M-98…M-102; 8 «сверх брифа» — привязаны к родителям (R10/R11, R15, G04/G08, R18i)"
  },
  "concerns": [
    {
      "ticket": "01",
      "axis": "spec+craft",
      "where": "package.json, src/app/layout.tsx, globals.css, src/ui/kit/tone.ts, forbidden-classes.test.ts",
      "what": "версии новых пакетов с ^; у Manrope нет веса 300 (display/kpi); фокус-кольцо не видно на тёмном; DELTA_ICON не связан с IconName; tone.test не покрывает ON_DARK и кнопки; stripComments режет // в строках; ключи исключений от cwd — передано пакетом в таск 03 (его зона), без отдельного круга правок",
      "at": "2026-12-06T00:41:35+05:00",
      "triage": "report"
    },
    {
      "ticket": "01",
      "axis": "craft",
      "where": "src/ui/kit/Icon.tsx",
      "what": "карта на 80+ иконок без потребителей — принято: спецификация U.3.1 требует карту; растёт по мере экранов",
      "at": "2026-12-06T00:41:35+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "02",
      "axis": "manifest",
      "where": "src/domain/identity/permissions.ts:120",
      "what": "NO_OWN_STEP: учредитель-автор при пустующей роли гл. бухгалтера не может пройти шаг проверки — тупик против M-2; решение передано в таск 04 (утверждения)",
      "at": "2026-12-06T00:47:08+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "02",
      "axis": "spec",
      "where": "src/domain/identity/workers.ts:98",
      "what": "listWorkers открыт управляющему через право cash.shift.work (переиспользование права другого смысла)",
      "at": "2026-12-06T00:47:08+05:00",
      "triage": "report"
    },
    {
      "ticket": "02",
      "axis": "spec",
      "where": "src/domain/platform/types.ts",
      "what": "12 серий номеров выбраны исполнителем — спецификация их не называет; в ADR",
      "at": "2026-12-06T00:47:08+05:00",
      "triage": "report"
    },
    {
      "ticket": "02",
      "axis": "craft",
      "where": "src/domain/alerts/audience.ts:34",
      "what": "N+1: servedLocationIdsOf на каждого менеджера кассы при каждой тревоге",
      "at": "2026-12-06T00:47:08+05:00",
      "triage": "report"
    },
    {
      "ticket": "02",
      "axis": "craft",
      "where": "src/domain/alerts/audience.ts:78",
      "what": "правило области записано дважды (TS inOwnArea и SQL visibleAlertsCondition) без теста на соответствие",
      "at": "2026-12-06T00:47:08+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "02",
      "axis": "craft",
      "where": "src/testkit/world.ts",
      "what": "мир тестов не нейтрален: работник ресторана в общем мире, 5 тестам первого круга добавлен deactivateRestWorker",
      "at": "2026-12-06T00:47:08+05:00",
      "triage": "report"
    },
    {
      "ticket": "02",
      "axis": "risk",
      "where": "src/domain/reports/engine.ts:90",
      "what": "движок не закрыт по умолчанию для scope.locationIds / legalEntityIds — правило передано владельцам денежных отчётов через interfaces.md",
      "at": "2026-12-06T00:47:08+05:00",
      "triage": "fix:35"
    },
    {
      "ticket": "02",
      "axis": "risk",
      "where": "src/domain/identity/staff.ts:72",
      "what": "disableAndTransfer для ip_accountant без резолвера — no-op; и смена роли с ip_accountant не снимает привязку ИП — передано таску 06",
      "at": "2026-12-06T00:47:08+05:00",
      "triage": "report"
    },
    {
      "ticket": "02",
      "axis": "risk",
      "where": "src/domain/reports/defs/alerts.ts:34",
      "what": "отчёт alerts без области отдаёт гл. бухгалтеру тревоги вне его audience",
      "at": "2026-12-06T00:47:08+05:00",
      "triage": "report"
    },
    {
      "ticket": "02",
      "axis": "risk",
      "where": "src/domain/alerts/handover.ts:14",
      "what": "reassignOpenAlerts без события в alert_events и без уведомления новому ответственному",
      "at": "2026-12-06T00:47:08+05:00",
      "triage": "report"
    },
    {
      "ticket": "02",
      "axis": "risk",
      "where": "src/domain/alerts/handover.ts:32",
      "what": "escalateAlerts без уникального индекса — два параллельных запуска задвоят уведомление",
      "at": "2026-12-06T00:47:08+05:00",
      "triage": "report"
    },
    {
      "ticket": "02",
      "axis": "risk",
      "where": "src/domain/alerts/audience.ts:47",
      "what": "canResolveAlert пропускает админа мимо трёх исключений can() — правило «действие тревоги со смыслом „не своё“ идёт через can()» передано владельцам тревог через interfaces.md",
      "at": "2026-12-06T00:47:08+05:00",
      "triage": "report"
    },
    {
      "ticket": "04",
      "axis": "process",
      "where": "ревью таска 04",
      "what": "дозапрос по не-блокирующим находкам оси риска — осознанное отступление от «только BLOCKING»: это инварианты денежного ядра, у которых после таска 04 нет владельца, а на них стоят все денежные таски",
      "at": "2026-12-06T01:18:32+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "04",
      "axis": "risk",
      "where": "src/domain/money/movements.ts:97",
      "what": "обратные строки не проходят checkOverdraft — отмена пополнения может увести кассу в минус; оставлено: запрет мог бы блокировать отмену",
      "at": "2026-12-06T01:18:32+05:00",
      "triage": "report"
    },
    {
      "ticket": "04",
      "axis": "craft",
      "where": "src/domain/money/approvals.ts:77",
      "what": "recordApproval — пять флагов в одной формуле allowed; вынести в чистую функцию с таблицей тестов",
      "at": "2026-12-06T01:18:32+05:00",
      "triage": "report"
    },
    {
      "ticket": "04",
      "axis": "craft",
      "where": "src/domain/money/closedEdit.ts:40",
      "what": "учредитель пишет approvals напрямую в обход recordApproval, comment: 'founder' — магическая строка",
      "at": "2026-12-06T01:18:32+05:00",
      "triage": "report"
    },
    {
      "ticket": "04",
      "axis": "craft",
      "where": "src/domain/money/where.ts:31",
      "what": "SQL области дублирует moneyScope без общего теста на соответствие",
      "at": "2026-12-06T01:18:32+05:00",
      "triage": "fix:35"
    },
    {
      "ticket": "04",
      "axis": "spec",
      "where": "src/domain/money/opening.ts:34",
      "what": "ensurePlace до проверки openingExists; несуществующий ИП или счёт не даёт NOT_FOUND",
      "at": "2026-12-06T01:18:32+05:00",
      "triage": "report"
    },
    {
      "ticket": "03",
      "axis": "manifest",
      "where": "src/ui/kit/Screen.tsx:81",
      "what": "колокольчик и AdminSendButton в шапке — передано таску 05 условием",
      "at": "2026-12-06T01:28:07+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "03",
      "axis": "spec",
      "where": "src/ui/kit/BottomNav.tsx",
      "what": "3 пункта вместо 4; kit.spec toHaveCount(3) — таск 05 переводит на 4",
      "at": "2026-12-06T01:28:07+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "03",
      "axis": "spec",
      "where": "src/ui/kit/Tabs.tsx",
      "what": "вкладки рисуются дважды с одинаковым data-tour — экскурсия (21) берёт только видимый, с тестом",
      "at": "2026-12-06T01:28:07+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "03",
      "axis": "spec",
      "where": "src/ui/kit/Screen.tsx",
      "what": "titleKey обязателен, а U.3.2 даёт заголовок по умолчанию из реестра (N6) — таск 05",
      "at": "2026-12-06T01:28:07+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "03",
      "axis": "craft",
      "where": "e2e/act-as.spec.ts:109",
      "what": "локатор tbody вместо tr ослабил проверку строки — таск 05",
      "at": "2026-12-06T01:28:07+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "03",
      "axis": "craft",
      "where": "src/ui/kit/Tabs.tsx:36",
      "what": "безымянные nav в режиме «Ещё» — таск 05",
      "at": "2026-12-06T01:28:07+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "03",
      "axis": "craft",
      "where": "e2e/*.spec.ts",
      "what": "exportFrom/expandRows скопированы в 5 спеков — вынести в e2e/support/ui.ts (таск 05)",
      "at": "2026-12-06T01:28:07+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "03",
      "axis": "craft",
      "where": "src/ui/kit/UndoToast.tsx",
      "what": "bottom-24 под нижнее меню; при primaryAction может перекрыть кнопку — таск 05",
      "at": "2026-12-06T01:28:07+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "03",
      "axis": "craft",
      "where": "src/ui/table/DataTableView.tsx",
      "what": "384 строки: карточки, фильтры, «Подробнее», колонки в одном файле",
      "at": "2026-12-06T01:28:07+05:00",
      "triage": "report"
    },
    {
      "ticket": "03",
      "axis": "manifest",
      "where": "G09/G13",
      "what": "чек-лист пройден самим исполнителем по скриншотам, без отдельного агента; контраст не перемерян",
      "at": "2026-12-06T01:28:07+05:00",
      "triage": "report: план"
    },
    {
      "ticket": "04",
      "axis": "risk",
      "where": "src/domain/money/approvals.ts",
      "what": "починка 04: counterpartyUserId как получатель выключал soleFounder — второй дозапрос t04b",
      "at": "2026-12-06T01:28:07+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "04",
      "axis": "risk",
      "where": "src/domain/money/hardening.test.ts",
      "what": "нет прямых тестов повтора shift/bank_line/payout — второй дозапрос t04b",
      "at": "2026-12-06T01:28:07+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "07",
      "axis": "spec",
      "where": "src/domain/payroll/people.ts",
      "what": "правило пустующей роли дублирует money/approvals — в дозапросе свести в одну функцию",
      "at": "2026-12-06T01:58:16+05:00",
      "triage": "fix:35"
    },
    {
      "ticket": "07",
      "axis": "risk",
      "where": "src/domain/payroll/people.ts:332",
      "what": "payroll.dismiss.prepare используется для связи с учёткой и отмены перевода — отдельные права не заведены (список закрыт), в отчёт",
      "at": "2026-12-06T01:58:16+05:00",
      "triage": "report"
    },
    {
      "ticket": "07",
      "axis": "manifest",
      "where": "M-69",
      "what": "управляющий оформляет только «неофициально»; официальных — гл. бухгалтер заявкой условий — записать в ADR",
      "at": "2026-12-06T01:58:16+05:00",
      "triage": "report"
    },
    {
      "ticket": "07",
      "axis": "craft",
      "where": "src/domain/payroll/people.ts",
      "what": "473 строки; decideEmployeeRequest > 50 строк — в дозапросе развести ветки",
      "at": "2026-12-06T01:58:16+05:00",
      "triage": "report"
    },
    {
      "ticket": "05",
      "axis": "manifest",
      "where": "U-12",
      "what": "поиск в переключателе не сделан — передан таску 09",
      "at": "2026-12-06T02:20:49+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "05",
      "axis": "manifest",
      "where": "/ip, /cash",
      "what": "заглушка «Ждут вас: N» — заменят таски 20 и 11",
      "at": "2026-12-06T02:20:49+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "05",
      "axis": "spec",
      "where": "src/domain/alerts/register.ts",
      "what": "alerts.open в пространстве точки показывает учредителю все тревоги сети — решение С7 записать явно",
      "at": "2026-12-06T02:20:49+05:00",
      "triage": "report"
    },
    {
      "ticket": "05",
      "axis": "spec",
      "where": "src/domain/identity/types.ts",
      "what": "ctx.workspace необязателен; пропущенный buildCtx молча даёт «сеть»",
      "at": "2026-12-06T02:20:49+05:00",
      "triage": "report"
    },
    {
      "ticket": "05",
      "axis": "craft",
      "where": "src/domain/alerts/register.ts",
      "what": "openAlertRows режет тревоги в памяти на каждый опрос — SQL-условие передано таску 13",
      "at": "2026-12-06T02:20:49+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "05",
      "axis": "risk",
      "where": "src/domain/alerts/register.ts",
      "what": "тревоги без права решать идут группой decide, а не info — передано таску 13",
      "at": "2026-12-06T02:20:49+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "05",
      "axis": "craft",
      "where": "src/ui/kit/Screen.tsx",
      "what": "SIDEBAR_ROLES и CONTROL_ID зашиты в каркас, а не приходят из реестра",
      "at": "2026-12-06T02:20:49+05:00",
      "triage": "report"
    },
    {
      "ticket": "05",
      "axis": "craft",
      "where": "src/proxy.ts",
      "what": "предзагрузка определяется по любому заголовку со словом prefetch; нет теста на isPrefetch и /a/act-as",
      "at": "2026-12-06T02:20:49+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "06",
      "axis": "risk",
      "where": "src/domain/money/refs/banking.ts:166",
      "what": "ставка комиссии с прошлой датой меняет закрытые дни — дозапрос",
      "at": "2026-12-06T02:25:30+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "06",
      "axis": "risk",
      "where": "src/domain/money/refs/import.ts:117",
      "what": "повтор файла другим автором дублирует терминалы — дозапрос",
      "at": "2026-12-06T02:25:30+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "06",
      "axis": "risk",
      "where": "src/app/a/money/import/run/route.ts:27",
      "what": "multipart читается до can() — дозапрос",
      "at": "2026-12-06T02:25:30+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "06",
      "axis": "risk",
      "where": "src/domain/money/refs/articles.ts:129",
      "what": "план выручки переписывается без следа — дозапрос",
      "at": "2026-12-06T02:25:30+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "06",
      "axis": "risk",
      "where": "src/domain/catalog/locations.ts",
      "what": "managerUserId не снимается при отключении/переводе управляющего — дозапрос",
      "at": "2026-12-06T02:25:30+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "06",
      "axis": "spec",
      "where": "src/domain/money/refs/import.ts",
      "what": "предпросмотр не делает всех проверок записи; запись не атомарна — дозапрос",
      "at": "2026-12-06T02:25:30+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "06",
      "axis": "spec",
      "where": "src/app/a/directory/suppliers/page.tsx",
      "what": "экран поставщика только adminCtx, а право у гл. бухгалтера есть",
      "at": "2026-12-06T02:25:30+05:00",
      "triage": "report"
    },
    {
      "ticket": "06",
      "axis": "craft",
      "where": "src/ui/identity/EntityForm.tsx",
      "what": "повторяющиеся id полей на экране с несколькими формами — нужен useId",
      "at": "2026-12-06T02:25:30+05:00",
      "triage": "report"
    },
    {
      "ticket": "06",
      "axis": "craft",
      "where": "src/domain/identity/actorScope.ts",
      "what": "release? необязателен — резолвер без него молча оставит привязку",
      "at": "2026-12-06T02:25:30+05:00",
      "triage": "report"
    },
    {
      "ticket": "09",
      "axis": "manifest",
      "where": "U-12",
      "what": "поиск разделов по слову не сделан — передан таску 33",
      "at": "2026-12-06T02:58:33+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "09",
      "axis": "spec",
      "where": "src/domain/reports/defs/locations_compare.ts",
      "what": "денежные колонки — таск 30 в то же определение",
      "at": "2026-12-06T02:58:33+05:00",
      "triage": "report"
    },
    {
      "ticket": "09",
      "axis": "craft",
      "where": "src/domain/reports/network-overview.test.ts:102",
      "what": "«число = строки» проверено для 2 плиток из 4",
      "at": "2026-12-06T02:58:33+05:00",
      "triage": "report"
    },
    {
      "ticket": "09",
      "axis": "craft",
      "where": "src/domain/reports/defs/common.ts",
      "what": "adminOnly пускает и гл. бухгалтера — имя вводит в заблуждение",
      "at": "2026-12-06T02:58:33+05:00",
      "triage": "report"
    },
    {
      "ticket": "09",
      "axis": "craft",
      "where": "src/ui/dashboard/ProjectTile.tsx",
      "what": "плитка — кнопка с action, нужна подпись для диктора",
      "at": "2026-12-06T02:58:33+05:00",
      "triage": "report"
    },
    {
      "ticket": "09",
      "axis": "craft",
      "where": "src/ui/nav/nav.test.ts",
      "what": "find(...)! упадёт невнятно, когда все пункты сети станут готовыми",
      "at": "2026-12-06T02:58:33+05:00",
      "triage": "report"
    },
    {
      "ticket": "08",
      "axis": "manifest",
      "where": "M-17",
      "what": "второй при закрытии — только PIN работника; вход второго управляющего — в починке, если дёшево",
      "at": "2026-12-06T03:07:28+05:00",
      "triage": "report"
    },
    {
      "ticket": "08",
      "axis": "risk",
      "where": "src/domain/cash/shortage.ts:35",
      "what": "«Удержать»: сотрудник не сверяется с точкой смены (решает гл. бухгалтер)",
      "at": "2026-12-06T03:07:28+05:00",
      "triage": "report"
    },
    {
      "ticket": "08",
      "axis": "risk",
      "where": "drizzle/0017_cash_guards.sql",
      "what": "shifts после сдачи: status/expected_closing/diff не защищены триггером",
      "at": "2026-12-06T03:07:28+05:00",
      "triage": "fix:34"
    },
    {
      "ticket": "08",
      "axis": "risk",
      "where": "src/domain/cash/lines.ts",
      "what": "аванс: выданное читается без блокировки сотрудника (две точки одновременно)",
      "at": "2026-12-06T03:07:28+05:00",
      "triage": "fix:34"
    },
    {
      "ticket": "08",
      "axis": "risk",
      "where": "src/domain/cash/shift.ts:97",
      "what": "PIN подтверждает сотрудника, а не сумму аванса",
      "at": "2026-12-06T03:07:28+05:00",
      "triage": "report"
    },
    {
      "ticket": "08",
      "axis": "craft",
      "where": "src/domain/cash/register.ts:reportDueRows",
      "what": "транзакция и чтение настроек на каждый опрос значка",
      "at": "2026-12-06T03:07:28+05:00",
      "triage": "report"
    },
    {
      "ticket": "10",
      "axis": "manifest",
      "where": "U-14 /p",
      "what": "два разных числа «задач» на одном экране: карточка /p/tasks и «Все задачи» /tasks",
      "at": "2026-12-06T03:07:28+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "10",
      "axis": "manifest",
      "where": "R18i",
      "what": "«Спросили» в «Сегодня» держится на срочности, не на правиле",
      "at": "2026-12-06T03:07:28+05:00",
      "triage": "report"
    },
    {
      "ticket": "10",
      "axis": "spec",
      "where": "src/app/p/purchase/OfflinePurchase.tsx",
      "what": "!ready рисует пустой Screen вместо скелета",
      "at": "2026-12-06T03:07:28+05:00",
      "triage": "report"
    },
    {
      "ticket": "10",
      "axis": "craft",
      "where": "src/app/p/page.tsx",
      "what": "TODAY_COUNT дублирует TODAY_LIMIT — сделать общей после починки RoleHome (13)",
      "at": "2026-12-06T03:07:28+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "10",
      "axis": "craft",
      "where": "src/app/p/purchase/PurchaseFlow.tsx",
      "what": "<Screen primaryAction> повторён в 5 ветках",
      "at": "2026-12-06T03:07:28+05:00",
      "triage": "report"
    },
    {
      "ticket": "10",
      "axis": "craft",
      "where": "src/app/p/page.tsx",
      "what": "нет теста «число карточки = строки по ссылке /p/tasks»",
      "at": "2026-12-06T03:07:28+05:00",
      "triage": "report"
    },
    {
      "ticket": "06",
      "axis": "risk",
      "where": "drizzle/0018_giant_vanisher.sql",
      "what": "UNIQUE NULLS NOT DISTINCT упадёт на живой базе с дублями терминалов — перед выкаткой запрос на дубли (в отчёт)",
      "at": "2026-12-06T03:10:16+05:00",
      "triage": "report"
    },
    {
      "ticket": "06",
      "axis": "risk",
      "where": "src/domain/money/refs/import.ts",
      "what": "строка, совпавшая с архивным терминалом, пропускается молча — нужен пункт «в архиве» в предпросмотре",
      "at": "2026-12-06T03:10:16+05:00",
      "triage": "report"
    },
    {
      "ticket": "06",
      "axis": "risk",
      "where": "src/domain/money/refs/import.ts",
      "what": "импорт пишет построчно без общей транзакции: сбой посреди файла оставляет часть (повтор безопасен)",
      "at": "2026-12-06T03:10:16+05:00",
      "triage": "report"
    },
    {
      "ticket": "06",
      "axis": "risk",
      "where": "src/app/a/money/import/run/route.ts",
      "what": "отказ по строкам после wb.xlsx.load; защищает лимит 5 МБ",
      "at": "2026-12-06T03:10:16+05:00",
      "triage": "report"
    },
    {
      "ticket": "06",
      "axis": "craft",
      "where": "src/ui/kit/EntityForm",
      "what": "useId в EntityForm и доступ гл. бухгалтера к экрану поставщиков — не тронуты",
      "at": "2026-12-06T03:10:16+05:00",
      "triage": "report"
    },
    {
      "ticket": "round-1",
      "axis": "craft",
      "where": "src/domain/receiving/receiving.test.ts:274",
      "what": "not.toContain(\"50\") по JSON строки с UUID товара — падает случайно (~12%); проверять поля, а не строку. Упал в чистой проверке 10",
      "at": "2026-12-06T03:12:03+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "08",
      "axis": "spec",
      "where": "src/domain/cash/close.ts:169",
      "what": "ключ payroll_advance_over_limit по строке, а не <employeeId>:<month>; «Удержать» на двух тревогах списывает превышение дважды → критерий таска 19",
      "at": "2026-12-06T03:19:45+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "08",
      "axis": "craft",
      "where": "src/domain/cash/shift.test.ts",
      "what": "нет теста адресатов тревоги аванса и теста deduct (один раз, повтор, чужая роль) → критерий таска 19",
      "at": "2026-12-06T03:19:45+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "08",
      "axis": "spec",
      "where": "src/domain/cash/register.ts",
      "what": "payroll_advance_over_limit в cash, а не payroll; shift_gap:<смена>:lines и linesChangedAfterCount — сверх spec (записано в interfaces)",
      "at": "2026-12-06T03:19:45+05:00",
      "triage": "report"
    },
    {
      "ticket": "13",
      "axis": "plan",
      "where": "tickets/13",
      "what": "две передачи: дефекты 05 + главные четырёх видов точек + миграция 8 e2e-спеков — нарезка Phase 4 слишком крупная (заметка о плане в отчёт)",
      "at": "2026-12-06T03:47:51+05:00",
      "triage": "report: план"
    },
    {
      "ticket": "18",
      "axis": "risk",
      "where": "src/domain/movement/cancelRecent.ts:53",
      "what": "отмена уже отгруженного выпуска уводит остаток в минус без предупреждения overdraft",
      "at": "2026-12-06T04:08:40+05:00",
      "triage": "report"
    },
    {
      "ticket": "18",
      "axis": "risk",
      "where": "src/domain/identity/deviceSessions.ts:43",
      "what": "отзыв чужих входов учредителем не оставляет следа в change_log; revoked считает и истёкшие",
      "at": "2026-12-06T04:08:40+05:00",
      "triage": "report"
    },
    {
      "ticket": "18",
      "axis": "risk",
      "where": "offline",
      "what": "после удалённого отзыва офлайн-данные закупщика остаются на телефоне до входа/whoami (прежний дизайн)",
      "at": "2026-12-06T04:08:40+05:00",
      "triage": "report"
    },
    {
      "ticket": "18",
      "axis": "manifest",
      "where": "src/app/profile/page.tsx:34",
      "what": "«Пройти знакомство заново» — только место (TOUR-RESTART), заполняет таск 21",
      "at": "2026-12-06T04:08:40+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "18",
      "axis": "craft",
      "where": "e2e/doc-common.spec.ts",
      "what": "отмена учредителем и кнопка отмены инвентаризации без e2e",
      "at": "2026-12-06T04:08:40+05:00",
      "triage": "report"
    },
    {
      "ticket": "11",
      "axis": "spec",
      "where": "src/domain/cash/transfers",
      "what": "«Удержать» по недостаче акта требует карточку сотрудника у менеджера, иначе NOT_FOUND",
      "at": "2026-12-06T04:20:03+05:00",
      "triage": "report"
    },
    {
      "ticket": "11",
      "axis": "spec",
      "where": "src/domain/cash/register.ts",
      "what": "кнопки списать/удержать у cash_discrepancy работают только для недостачи акта приёма, у снятия и пересчёта — пустые",
      "at": "2026-12-06T04:20:03+05:00",
      "triage": "report"
    },
    {
      "ticket": "11",
      "axis": "spec",
      "where": "src/domain/cash/transfers",
      "what": "расход менеджера выше порога идёт утверждением main_cash_issue — список утверждений закрыт таском 02",
      "at": "2026-12-06T04:20:03+05:00",
      "triage": "report"
    },
    {
      "ticket": "11",
      "axis": "plan",
      "where": "tickets/11",
      "what": "две передачи: домен касс + печать A4 + 7 экранов + e2e в одном таске — нарезка слишком крупная (заметка о плане)",
      "at": "2026-12-06T04:32:35+05:00",
      "triage": "report: план"
    },
    {
      "ticket": "11",
      "axis": "craft",
      "where": "src/app/cash/_forms/ExpenseForm.tsx",
      "what": "форма расхода менеджера без e2e (фото чека камерой в Playwright не автоматизировано)",
      "at": "2026-12-06T04:45:02+05:00",
      "triage": "report"
    },
    {
      "ticket": "11",
      "axis": "spec",
      "where": "src/app/money/doc/[id]/page.tsx",
      "what": "ссылка «Печать» на карточке только у сети; автор и управляющий открывают /print по адресу",
      "at": "2026-12-06T04:45:02+05:00",
      "triage": "report"
    },
    {
      "ticket": "11",
      "axis": "spec",
      "where": "src/ui/nav/registry.ts",
      "what": "чипы pt_transfers и pt_cash_book питаются одним источником money.confirm — одно число",
      "at": "2026-12-06T04:45:02+05:00",
      "triage": "report"
    },
    {
      "ticket": "11",
      "axis": "risk",
      "where": "drizzle/0020",
      "what": "у cash_transfers нет триггера на неизменяемые поля (counted_by_sender, expected_book, kind, money_doc_id)",
      "at": "2026-12-06T04:46:27+05:00",
      "triage": "fix:34"
    },
    {
      "ticket": "11",
      "axis": "risk",
      "where": "src/domain/cash/transfers/create.ts",
      "what": "два снятия одной кассы разными ключами подтверждаются независимо и дважды выводят остаток",
      "at": "2026-12-06T04:46:27+05:00",
      "triage": "fix:34"
    },
    {
      "ticket": "11",
      "axis": "manifest",
      "where": "M-16",
      "what": "прочие движения кассы — таск 25; зарплата из главной кассы — таск 19 (критерии добавлены)",
      "at": "2026-12-06T04:46:27+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "11",
      "axis": "plan",
      "where": "src/domain/reports/defs/point_cash.ts",
      "what": "импортирует locationScope.ts таска 13 — файл взят в коммит 11",
      "at": "2026-12-06T04:46:27+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "12",
      "axis": "spec",
      "where": "src/domain/payroll/sheet/load.ts",
      "what": "«на карту» = 0, пока нет официальной части из 1С (таск 28)",
      "at": "2026-12-06T04:54:14+05:00",
      "triage": "report"
    },
    {
      "ticket": "12",
      "axis": "spec",
      "where": "src/domain/payroll/sheet/calc.ts",
      "what": "проценты только от выручки точки; иные базы — incomplete и блокер проверки месяца",
      "at": "2026-12-06T04:54:14+05:00",
      "triage": "report"
    },
    {
      "ticket": "12",
      "axis": "spec",
      "where": "src/domain/payroll/sheet/load.ts",
      "what": "выручка через revenueSql включает submitted отчёты, не только checked/closed",
      "at": "2026-12-06T04:54:14+05:00",
      "triage": "report"
    },
    {
      "ticket": "11",
      "axis": "risk",
      "where": "src/domain/cash/transfers",
      "what": "пробное снятие на 1 копейку открывает книгу кассиру (ловит управляющий отказом); строгий вариант — лимит снятий в сутки",
      "at": "2026-12-06T04:54:36+05:00",
      "triage": "report"
    },
    {
      "ticket": "11",
      "axis": "risk",
      "where": "src/domain/cash/register.ts",
      "what": "тревога по акту приёма с излишком (shortage: false) без действия — закрыть нечем",
      "at": "2026-12-06T04:54:36+05:00",
      "triage": "report"
    },
    {
      "ticket": "11",
      "axis": "risk",
      "where": "src/domain/reports/defs/point_cash.ts",
      "what": "created_at >= submitted_at: свежее снятие открывает closing и старым дням точки",
      "at": "2026-12-06T04:54:36+05:00",
      "triage": "report"
    },
    {
      "ticket": "12",
      "axis": "spec",
      "where": "src/domain/payroll/sheet/export.ts",
      "what": "выгрузка учитывает только месяц и точку; фильтры ИП, оформления и поиск в файл не идут",
      "at": "2026-12-06T05:07:51+05:00",
      "triage": "report"
    },
    {
      "ticket": "12",
      "axis": "spec",
      "where": "src/ui/payroll/sheet",
      "what": "кнопки «Закрыт» нет — закрытие связано с выплатами таска 19",
      "at": "2026-12-06T05:07:51+05:00",
      "triage": "report"
    },
    {
      "ticket": "12",
      "axis": "risk",
      "where": "src/domain/payroll/sheet/status.ts",
      "what": "approved→draft: любая действующая корректировка или гл. бухгалтер с причиной сбрасывает утверждение учредителя без уведомления",
      "at": "2026-12-06T05:08:44+05:00",
      "triage": "report"
    },
    {
      "ticket": "12",
      "axis": "risk",
      "where": "drizzle/0022",
      "what": "нет триггера на неизменяемые поля payroll_adjustments (amount, kind, author, employee, month)",
      "at": "2026-12-06T05:08:44+05:00",
      "triage": "fix:34"
    },
    {
      "ticket": "12",
      "axis": "risk",
      "where": "src/domain/payroll/sheet/adjustments.ts",
      "what": "дробление корректировки ниже порога не ограничено",
      "at": "2026-12-06T05:08:44+05:00",
      "triage": "report"
    },
    {
      "ticket": "12",
      "axis": "craft",
      "where": "src/domain/payroll/sheet/sheet.test.ts",
      "what": "поле за полем сверяется только строка Каримова; итоги собраны набором-наполнителем",
      "at": "2026-12-06T05:08:44+05:00",
      "triage": "report"
    },
    {
      "ticket": "12",
      "axis": "craft",
      "where": "src/domain/payroll/sheet/pending.ts:34",
      "what": "standIn — третья копия правила «учредитель за пустующего гл. бухгалтера» (approvals.ts, payroll/people.ts): свести в один предикат",
      "at": "2026-12-06T05:17:10+05:00",
      "triage": "fix:35"
    },
    {
      "ticket": "12",
      "axis": "craft",
      "where": "src/domain/payroll/sheet/export.ts",
      "what": "нет явного теста «имя с = в csv и xlsx» для neutralizeFormula",
      "at": "2026-12-06T05:17:10+05:00",
      "triage": "report"
    },
    {
      "ticket": "14",
      "axis": "executor",
      "where": "src/domain/ledger/{documents,types}.ts",
      "what": "правки вне зоны таска — нужны для 10 полей шапки; принято",
      "at": "2026-12-06T05:23:19+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "14",
      "axis": "executor",
      "where": "payables.advance",
      "what": "источник не покрыт общим тестом count = list — поручено t14b",
      "at": "2026-12-06T05:23:19+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "14",
      "axis": "executor",
      "where": "/a/money/advances",
      "what": "экрана выдачи подотчёта гл. бухгалтеру не было — поручено t14b",
      "at": "2026-12-06T05:23:19+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "14",
      "axis": "plan",
      "where": "tickets/14",
      "what": "таск потребовал три контекста: грубая нарезка Фазы 4 (сервер подотчёта + форма закупки + два экрана + отчёт + офлайн e2e в одном таске)",
      "at": "2026-12-06T05:29:34+05:00",
      "triage": "report: план"
    },
    {
      "ticket": "15",
      "axis": "executor",
      "where": "cash/control/revise.ts",
      "what": "правка сданного отчёта не меняет недостачу смены (решение исполнителя; отдельная корректировка) — для отчёта",
      "at": "2026-12-06T05:44:57+05:00",
      "triage": "report"
    },
    {
      "ticket": "15",
      "axis": "executor",
      "where": "cash/control/revise.ts",
      "what": "тревоги cash_refund и payroll_advance_over_limit при правке отчёта заново не поднимаются",
      "at": "2026-12-06T05:44:57+05:00",
      "triage": "report"
    },
    {
      "ticket": "15",
      "axis": "executor",
      "where": "M-25",
      "what": "«Ждёт отправки» сервер не знает — показан статус draft",
      "at": "2026-12-06T05:44:57+05:00",
      "triage": "report"
    },
    {
      "ticket": "15",
      "axis": "executor",
      "where": "money-foundation.test.ts",
      "what": "список BUILT правят три таска параллельно (13, 14, 15) — собирать при коммите",
      "at": "2026-12-06T05:44:57+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "19",
      "axis": "executor",
      "where": "src/db/schema/money.ts",
      "what": "таск 19 добавил money_docs.employee_id и payroll_month — правка таблицы денежного ядра; проверить на ревью",
      "at": "2026-12-06T06:15:48+05:00",
      "triage": "report"
    },
    {
      "ticket": "19",
      "axis": "executor",
      "where": "payroll_advance_over_limit",
      "what": "после решения новая тревога за тот же месяц не заводится (ключ занят)",
      "at": "2026-12-06T06:15:48+05:00",
      "triage": "report"
    },
    {
      "ticket": "19",
      "axis": "executor",
      "where": "decideDismissal",
      "what": "«Простить» списывает весь долг, «оставить» ничего не пишет; статус «рассчитан» и отключение учётки не сделаны",
      "at": "2026-12-06T06:15:48+05:00",
      "triage": "report"
    },
    {
      "ticket": "14",
      "axis": "review",
      "where": "payables/settlement.ts",
      "what": "оплата «из подотчёта» не требует открытой выдачи: без выдачи остаток уходит в минус («компания должна»), закрыть можно только через проверку выдачи",
      "at": "2026-12-06T06:30:51+05:00",
      "triage": "report"
    },
    {
      "ticket": "14",
      "axis": "review",
      "where": "checkAdvance",
      "what": "отклонённая компенсация перерасхода оставляет выдачу в checked навсегда — нет пути «предложить заново»",
      "at": "2026-12-06T06:30:51+05:00",
      "triage": "report"
    },
    {
      "ticket": "14",
      "axis": "review",
      "where": "e2e/advance.spec.ts",
      "what": "нет e2e на возврат остатка, «Отчитаться» и экран гл. бухгалтера",
      "at": "2026-12-06T06:30:51+05:00",
      "triage": "report"
    },
    {
      "ticket": "14",
      "axis": "review",
      "where": "M-41",
      "what": "«Долг» в закупке пока только поле шапки; долг поставщику со сроком — таск 17",
      "at": "2026-12-06T06:30:51+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "15",
      "axis": "executor",
      "where": "pt_report_log",
      "what": "источник cash.report_fix стоит только у pt_report — чтобы значок не считался дважды",
      "at": "2026-12-06T06:41:03+05:00",
      "triage": "report"
    },
    {
      "ticket": "15",
      "axis": "executor",
      "where": "ReviseForm",
      "what": "правка отчёта дня меняет только суммы строк; состав строк и фото — нет",
      "at": "2026-12-06T06:41:03+05:00",
      "triage": "report"
    },
    {
      "ticket": "15",
      "axis": "review",
      "where": "M-25",
      "what": "у точки, не начавшей отчёт, нет строки «не начат» в журнале (сервер знает только draft)",
      "at": "2026-12-06T06:42:43+05:00",
      "triage": "report"
    },
    {
      "ticket": "15",
      "axis": "review",
      "where": "revise.ts",
      "what": "lineRow импортируется из close.ts, который правит и таск 19 — общий помощник лучше вынести",
      "at": "2026-12-06T06:42:43+05:00",
      "triage": "report"
    },
    {
      "ticket": "15",
      "axis": "review",
      "where": "runCashCheck",
      "what": "witnessUserId не проверяется на существование — неверный uuid даст 500 по FK",
      "at": "2026-12-06T06:42:43+05:00",
      "triage": "report"
    },
    {
      "ticket": "19",
      "axis": "executor",
      "where": "M-102",
      "what": "PIN сотрудника при зарплатном авансе не сделан — на форме подсказка про подпись на печатной форме (M-102 допускает «PIN или подпись»)",
      "at": "2026-12-06T06:46:14+05:00",
      "triage": "report"
    },
    {
      "ticket": "19",
      "axis": "executor",
      "where": "payroll_payouts",
      "what": "нет теста области отчёта для бухгалтера по ИП (видит только банковские выплаты своих ИП)",
      "at": "2026-12-06T06:46:14+05:00",
      "triage": "fix:35"
    },
    {
      "ticket": "19",
      "axis": "review",
      "where": "payroll_payouts",
      "what": "у таблицы выплат нет триггера на неизменяемые поля (amount, employee_id, channel, money_doc_id); деньги защищены документом кассы",
      "at": "2026-12-06T06:49:12+05:00",
      "triage": "fix:34"
    },
    {
      "ticket": "19",
      "axis": "review",
      "where": "M-82",
      "what": "переучёт банковской выплаты «авансом с карты» передан критерием в таск 28",
      "at": "2026-12-06T06:49:12+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "16",
      "axis": "executor",
      "where": "balash-ui",
      "what": "ревью экранов точки по «Проверке за 2 минуты» сделано выборочно; вложенные рамки и text-base остались — критерий ревью экранов в таске 33",
      "at": "2026-12-06T06:54:25+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "16",
      "axis": "executor",
      "where": "U-28, U-32",
      "what": "новых e2e нет; раскрытие «Ещё» на строке приёмки не проверяется",
      "at": "2026-12-06T06:54:25+05:00",
      "triage": "report"
    },
    {
      "ticket": "17",
      "axis": "executor",
      "where": "receiving/resolve.ts",
      "what": "«Вина закупщика» без карточки сотрудника теперь VALIDATION (M-47) — меняет поведение первого круга",
      "at": "2026-12-06T07:00:42+05:00",
      "triage": "report"
    },
    {
      "ticket": "17",
      "axis": "executor",
      "where": "paySupplierFromMainCash",
      "what": "оплата долга наличными из главной кассы — только гл. бухгалтер, без утверждения учредителя; проверить по spec на ревью",
      "at": "2026-12-06T07:00:42+05:00",
      "triage": "report"
    },
    {
      "ticket": "17",
      "axis": "executor",
      "where": "payables/debts",
      "what": "оплата долга из подотчёта не сделана",
      "at": "2026-12-06T07:00:42+05:00",
      "triage": "report"
    },
    {
      "ticket": "19",
      "axis": "executor",
      "where": "dismiss",
      "what": "«оставить» долг пишет write_off + to_collect на остаток (итог не меняется); так же у dead_soul",
      "at": "2026-12-06T07:06:38+05:00",
      "triage": "report"
    },
    {
      "ticket": "19",
      "axis": "executor",
      "where": "M-102",
      "what": "подтверждение аванса — подпись на печатном акте /money/doc/<id>/print, без PIN",
      "at": "2026-12-06T07:06:38+05:00",
      "triage": "report"
    },
    {
      "ticket": "22",
      "axis": "e2e",
      "where": "e2e/receiving.spec.ts:157",
      "what": "красный в общем дереве из-за незакоммиченной правки resolve.ts таска 17 («Вина закупщика» требует карточку сотрудника); передано t17b — проверить в его полном e2e",
      "at": "2026-12-06T07:19:59+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "22",
      "axis": "test",
      "where": "e2e/screens.spec.ts (360 px)",
      "what": "проверяет ширину страницы и видимость строки групп порогов, но не что вкладок ровно две строки",
      "at": "2026-12-06T07:19:59+05:00",
      "triage": "report"
    },
    {
      "ticket": "17",
      "axis": "risk",
      "where": "payables/debts recordSupplierInvoice",
      "what": "поправка накладной пишется один раз (ключ по receiptId): исправление приёмки с новой суммой её не обновит; при уменьшении ниже распределённого лишнее не возвращается в свободный кредит",
      "at": "2026-12-06T07:27:38+05:00",
      "triage": "fix:34"
    },
    {
      "ticket": "17",
      "axis": "risk",
      "where": "receiving invoiceTotal",
      "what": "сумму накладной вводит приёмщик и она заменяет сумму закупки без проверки гл. бухгалтером",
      "at": "2026-12-06T07:27:38+05:00",
      "triage": "report"
    },
    {
      "ticket": "22",
      "axis": "e2e",
      "where": "e2e/act-as.spec.ts:55 (desktop)",
      "what": "стабильно красный после b11c41d (экран /a/act-as на ките): после выбора точки /l — «Нет доступа»; узкая починка t22c-actas-fix — закрыто: f96bc45",
      "at": "2026-12-06T07:31:32+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "25",
      "axis": "risk",
      "where": "money/incomeExpense checkExpenseDuplicate",
      "what": "без индекса под flow/amount_delta; гонка двух транзакций с разными источниками пару не ловит; одинаковый ежедневный расход шумит тревогой каждый день (по ТЗ)",
      "at": "2026-12-06T07:48:19+05:00",
      "triage": "report"
    },
    {
      "ticket": "25",
      "axis": "risk",
      "where": "drizzle/0031",
      "what": "нет backfill: старые смены с «прочим доходом» без статьи при исправлении упрутся в incomeArticleRequired (до выкатки данных нет)",
      "at": "2026-12-06T07:48:19+05:00",
      "triage": "report"
    },
    {
      "ticket": "22",
      "axis": "spec",
      "where": "src/proxy.ts (починка act-as, t22c)",
      "what": "клиентский переход по ссылке на /a/* больше не сбрасывает act_as (proxy не отличает его от предзагрузки); spec.md:237 «ссылка из Задач» — нужен сброс в макете /a или клиентском компоненте; очередь: мини-починка t22d — закрыто: f96bc45",
      "at": "2026-12-06T07:53:18+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "21",
      "axis": "test",
      "where": "e2e/support/db.ts",
      "what": "старые e2e проходят за счёт триггера erp_e2e, помечающего знакомство просмотренным; слой знакомства в старых сценариях не проверяется (сценарий с enableTourFor — в критериях таска 32)",
      "at": "2026-12-06T08:06:14+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "24",
      "axis": "risk",
      "where": "payroll/hr runHrDocumentsCheck; files storePhoto",
      "what": "N+1 запросов на сотрудника в часовой проверке; файл с паспортом остаётся на диске без строки files, если транзакция упала после writeFile",
      "at": "2026-12-06T08:18:32+05:00",
      "triage": "report"
    },
    {
      "ticket": "25",
      "axis": "i18n",
      "where": "money/incomeExpense secondSource",
      "what": "названия видов источников дубля («Смена», «Документ», «Выписка», «Выплата») зашиты по-русски в данных тревоги",
      "at": "2026-12-06T08:23:21+05:00",
      "triage": "report"
    },
    {
      "ticket": "24",
      "axis": "risk",
      "where": "payroll/register.ts mvd_notice_overdue onAction",
      "what": "без employeeId в строке тревоги или без сотрудника действие молча закрывает тревогу без отметки (для нормальных строк недостижимо)",
      "at": "2026-12-06T08:47:01+05:00",
      "triage": "report"
    },
    {
      "ticket": "24",
      "axis": "ux",
      "where": "alerts mvd_notice_overdue",
      "what": "фактическая дата отправки вводится в комментарий тревоги (ГГГГ-ММ-ДД или ДД.ММ.ГГГГ): у действий тревоги нет ссылки в карточку, AlertCard не правится",
      "at": "2026-12-06T08:47:01+05:00",
      "triage": "report"
    },
    {
      "ticket": "24",
      "axis": "limits",
      "where": "/api/hr/documents, /api/photos",
      "what": "прокси Next режет тело на ~10 МБ: практический предел файла чуть меньше 10 МБ (порог по телу запроса)",
      "at": "2026-12-06T08:47:01+05:00",
      "triage": "report"
    },
    {
      "ticket": "20",
      "axis": "risk",
      "where": "approvals soleFounder (таск 04)",
      "what": "единственный учредитель при пустом гл. бухгалтере проходит оба шага и по своей заявке — шире M-50 «свою не утвердить даже учредителю»; общее правило таска 04",
      "at": "2026-12-06T08:59:13+05:00",
      "triage": "report"
    },
    {
      "ticket": "20",
      "axis": "flow",
      "where": "payables/requests returned",
      "what": "статус «возвращена» — тупик: правки и повторной отправки нет, только отмена (spec для заявки на оплату продолжения не задаёт)",
      "at": "2026-12-06T08:59:13+05:00",
      "triage": "report"
    },
    {
      "ticket": "20",
      "axis": "tests",
      "where": "requests.test.ts cancel",
      "what": "нет теста отмены оплаченной заявки, где платёж шёл за другое ИП или дал предоплату (код откатывает и их)",
      "at": "2026-12-06T08:59:13+05:00",
      "triage": "report"
    },
    {
      "ticket": "20",
      "axis": "ux",
      "where": "/p/requests, /l/debts?tab=requests, /ip",
      "what": "на 360 px глазами не проверены (ширина — только /a/money/requests и календарь)",
      "at": "2026-12-06T08:59:13+05:00",
      "triage": "report"
    },
    {
      "ticket": "31",
      "axis": "limits",
      "where": "/api/shifts",
      "what": "размер обычной смены (Z + 10 чеков) оценён расчётом (3–6 МБ после сжатия) при отсечке прокси ~10 МБ; замера запросом на 11 снимков нет",
      "at": "2026-12-06T09:04:46+05:00",
      "triage": "report"
    },
    {
      "ticket": "31",
      "axis": "flow",
      "where": "M-25 журнал отчётов",
      "what": "смена, сданная без сети, до отправки существует только на телефоне — сервер не знает «ждёт отправки»",
      "at": "2026-12-06T09:04:46+05:00",
      "triage": "report"
    },
    {
      "ticket": "31",
      "axis": "risk",
      "where": "cash/offline checkShiftAccepts",
      "what": "предпроверка смены до фото без блокировки; лишний файл при гонке убирает deleteOrphanPhotos",
      "at": "2026-12-06T09:04:46+05:00",
      "triage": "report"
    },
    {
      "ticket": "20",
      "axis": "risk",
      "where": "payables/requests createPaymentRequest planAllocation",
      "what": "явные накладные в заявке проверяются по поставщику и ИП, но не по области автора: закупщик, угадавший id чужой накладной того же поставщика, может привязать её (сумм не видит, привязка видна утверждающим)",
      "at": "2026-12-06T09:15:42+05:00",
      "triage": "report"
    },
    {
      "ticket": "23",
      "axis": "risk",
      "where": "bank decide transfer links.pairAccountId",
      "what": "ручной перевод проводит парную ногу на счёт другого ИП без проверки прав на ИП пары (для своих ИП допустимо; подтверждение гл. бухгалтером не требуется)",
      "at": "2026-12-06T09:27:28+05:00",
      "triage": "fix:35"
    },
    {
      "ticket": "23",
      "axis": "design",
      "where": "bank rules",
      "what": "правила разноса общие (M-55): любой бух. по ИП правит и отключает правила, автопроводящие строки всех ИП; журнал — change_log",
      "at": "2026-12-06T09:27:28+05:00",
      "triage": "report"
    },
    {
      "ticket": "23",
      "axis": "design",
      "where": "bank uploadStatement",
      "what": "файл выписки не хранится в files — только sha256 в bank_statements.file_sha",
      "at": "2026-12-06T09:27:28+05:00",
      "triage": "report"
    },
    {
      "ticket": "23",
      "axis": "risk",
      "where": "bank parseXlsx declaredUnpackedBytes",
      "what": "предел распаковки xlsx — по заявленным размерам оглавления zip; поддельное оглавление обходит его (вход ограничен 8 МБ)",
      "at": "2026-12-06T09:44:15+05:00",
      "triage": "report"
    },
    {
      "ticket": "23",
      "axis": "flow",
      "where": "bank balance",
      "what": "счёт без начального остатка в ERP всегда даёт account_balance_mismatch; строки «Разобрать» дают тревогу до разноса",
      "at": "2026-12-06T09:44:15+05:00",
      "triage": "report"
    },
    {
      "ticket": "23",
      "axis": "tests",
      "where": "verify-23 (оркестратор)",
      "what": "один прогон полного vitest дал 1 красный без имени (скрипт хранил только хвост вывода), повтор на том же коде — 1358/1358; вероятно флак receiving.test.ts:274",
      "at": "2026-12-06T09:44:15+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "28",
      "axis": "design",
      "where": "payroll/official import",
      "what": "файл 1С не хранится в files — только sha256 по ИП и месяцу; образец — шаблон ERP «[демо]», адаптер под настоящий файл 1С заказчика заменит parse.ts",
      "at": "2026-12-06T10:10:42+05:00",
      "triage": "report"
    },
    {
      "ticket": "26/28",
      "axis": "process",
      "where": "drizzle/0039_white_shaman.sql",
      "what": "одна миграция на таблицы двух тасков (26 сгенерировал, 28 опёрся на неё); снимок 0039 опирается на 0038 таска 27 — коммит по порядку: 27, затем 26 и 28 вместе",
      "at": "2026-12-06T10:10:42+05:00",
      "triage": "report: план"
    },
    {
      "ticket": "28",
      "axis": "risk",
      "where": "src/domain/payroll/official/import.ts",
      "what": "Действующий файл — по created_at desc, id desc; created_at берётся из ctx.now до advisory-блокировки, при равном времени порядок по uuid случаен: действующим может стать не последний загруженный (окно — миллисекунды; тест с фиксированными часами может мигать). Лечится временем после блокировки или монотонным номером.",
      "at": "2026-12-06T10:20:49+05:00",
      "triage": "report"
    },
    {
      "ticket": "28",
      "axis": "risk",
      "where": "src/domain/payroll/official/import.ts (confirmReplace)",
      "what": "Подтверждённая замена, где «на карту» у уже выплаченного упало ниже cardPaid, поднимает «к выдаче» до полного toPay; видно в diff.decreased, но отдельного предупреждения «уже выплачено» нет.",
      "at": "2026-12-06T10:20:49+05:00",
      "triage": "report"
    },
    {
      "ticket": "27",
      "axis": "risk",
      "where": "src/domain/money/founders/payouts.ts",
      "what": "«Подписать некому» проверяется только при создании: если после создания деактивировать учредителя, выплата выше порога застревает — отказ тоже требует подписи, отмены нет. Нужна отмена админом или гл. бухгалтером с записью в журнал.",
      "at": "2026-12-06T10:24:09+05:00",
      "triage": "report"
    },
    {
      "ticket": "27",
      "axis": "risk",
      "where": "src/domain/money/founders/payouts.ts (createFounderPayout)",
      "what": "Проверка состава подписантов стоит до повтора ключа: повтор после смены состава учредителей получает отказ вместо прежнего результата, человек может создать вторую выплату новым ключом (подписи всё равно нужны). Лечится переносом проверки повтора ключа выше unsignableReason.",
      "at": "2026-12-06T10:24:09+05:00",
      "triage": "report"
    },
    {
      "ticket": "27",
      "axis": "main",
      "where": "M.3.4 / выплаты учредителям",
      "what": "Вопрос заказчику: автор-учредитель при пустой роли гл. бухгалтера не может создать выплату выше порога (автор не подписывает свою, а двух других нет) — принять или дать исключение.",
      "at": "2026-12-06T10:24:09+05:00",
      "triage": "report"
    },
    {
      "ticket": "27",
      "axis": "risk",
      "where": "src/domain/money/approvals.ts",
      "what": "Вопрос заказчику: выше порога получатель-учредитель ставит вторую подпись своей выплаты («оба учредителя»), открыть её не может — подтвердить такое прочтение.",
      "at": "2026-12-06T10:24:09+05:00",
      "triage": "report"
    },
    {
      "ticket": "26",
      "axis": "risk",
      "where": "src/domain/money/movements.ts (checkPeriods)",
      "what": "С разрешением учредителя (closedEditId) строки без locationId, но с businessDate не проверяются ни на разрешение, ни на неделю банка; у правок смены таких строк нет, но проверку стоит сделать строгой. Сохранённая сверка недели после такой правки не пересчитывается и тревоги не даёт (видно при пересверке и в журнале разрешений).",
      "at": "2026-12-06T10:38:46+05:00",
      "triage": "report"
    },
    {
      "ticket": "26",
      "axis": "risk",
      "where": "card_recon_mismatch",
      "what": "Тревогу видят гл. бухгалтер и учредитель; бухгалтер по ИП — нет (legalEntityId в data не пишется).",
      "at": "2026-12-06T10:38:46+05:00",
      "triage": "report"
    },
    {
      "ticket": "26",
      "axis": "main",
      "where": "src/domain/bank/recon/recon.test.ts",
      "what": "Запрет записи в закрытую неделю проверен через postMoneyMovements/reverseMoneyMovements с источником shift; сам submitShift за закрытую неделю не прогонялся. Повтор финального закрытия отдаёт reportsClosed: 0 — исходное число нигде не хранится.",
      "at": "2026-12-06T10:38:46+05:00",
      "triage": "report"
    },
    {
      "ticket": "30",
      "axis": "main",
      "where": "src/domain/reports/defs/supplier_debts.ts",
      "what": "Страница строится в памяти поверх getSupplierDebts (видимость — только его visibleTo): на больших объёмах медленно.",
      "at": "2026-12-06T10:49:14+05:00",
      "triage": "report"
    },
    {
      "ticket": "29",
      "axis": "main",
      "where": "src/domain/reports/founders/",
      "what": "План дня — месячный план поровну на дни месяца (нет плана — null, на экране «план не задан»). ФОТ % — начислено за месяц к выручке месяца до вчера.",
      "at": "2026-12-06T10:50:02+05:00",
      "triage": "report"
    },
    {
      "ticket": "29",
      "axis": "main",
      "where": "src/domain/reports/defs/daily_reports.ts",
      "what": "Таск 29 добавил в отчёт таска 15 колонку revenue и totals.revenue — иначе у плитки «Выручка» не было бы итога по ссылке.",
      "at": "2026-12-06T10:50:02+05:00",
      "triage": "report"
    },
    {
      "ticket": "29",
      "axis": "main",
      "where": "плитка долгов",
      "what": "«САЛОМ нам» не подключён: красной плитку долгов делает только наша просрочка.",
      "at": "2026-12-06T10:50:02+05:00",
      "triage": "report"
    },
    {
      "ticket": "30",
      "axis": "main",
      "where": "src/domain/reports/defs/cash_transfers.ts",
      "what": "У не-админа видны только документы перевода с точкой в области; переводы без точки скрыты — консервативное решение исполнителя.",
      "at": "2026-12-06T10:57:12+05:00",
      "triage": "report"
    },
    {
      "ticket": "30",
      "axis": "main",
      "where": "getProjectsMap / плитки",
      "what": "planPct у плиток «Карты проектов» всегда null — плана выручки в системе нет.",
      "at": "2026-12-06T10:57:12+05:00",
      "triage": "report"
    },
    {
      "ticket": "29",
      "axis": "main",
      "where": "плитки ФОТ, «Наличные», «Счета»",
      "what": "Под ФОТ, наличные и счета отчётов нет: ФОТ = итог ведомости по ссылке /a/payroll, наличные и счета сверены тестом с getWhereMoney.",
      "at": "2026-12-06T11:08:20+05:00",
      "triage": "report"
    },
    {
      "ticket": "29",
      "axis": "main",
      "where": "e2e/founders-screen.spec.ts",
      "what": "В e2e выручка не засеяна (смены не засеять — clock.set вне Vitest бросает): плитки проверены на нулях, выручка и план — в Vitest.",
      "at": "2026-12-06T11:08:20+05:00",
      "triage": "report"
    },
    {
      "ticket": "29",
      "axis": "main",
      "where": "src/domain/reports/defs/daily_reports.ts",
      "what": "Управляющий точки теперь видит выручку своей точки в отчёте daily_reports (moneyKind finance; область — его точка).",
      "at": "2026-12-06T11:08:20+05:00",
      "triage": "report"
    },
    {
      "ticket": "30",
      "axis": "main",
      "where": "src/domain/reports/defs/journal.ts",
      "what": "Денежные события в журнале — фильтром «Источник: документы | деньги», а не общим списком (разные колонки, один keyset не ложится); берутся только money_doc_events — события банка, заявок и долгов не попадают; «Метка» в денежном режиме даёт только «отменён».",
      "at": "2026-12-06T11:16:34+05:00",
      "triage": "report"
    },
    {
      "ticket": "30",
      "axis": "risk",
      "where": "payment_requests",
      "what": "«Свои» заявки у управляющего реализованы как заявки его точки, а не как автор — спецификацию можно прочесть и так, и так.",
      "at": "2026-12-06T11:16:34+05:00",
      "triage": "report"
    },
    {
      "ticket": "30",
      "axis": "main",
      "where": "src/domain/reports/defs/locations_compare.ts",
      "what": "ФОТ % в сравнении: числитель — начисление затронутых месяцев, знаменатель — выручка с начала первого месяца по конец периода; для произвольного периода внутри месяца ФОТ переоценивается (то же приближение, что у плитки учредителя). Итога у fotPct нет.",
      "at": "2026-12-06T11:27:05+05:00",
      "triage": "report"
    },
    {
      "ticket": "32",
      "axis": "main",
      "where": "src/ui/tour/autoAnchors.ts",
      "what": "Якоря ставятся в браузере по точной подписи после отрисовки: новая или динамическая подпись кнопки без записи в help.*.label валит обход — правило для будущих правок экранов (записать в CLAUDE.md при доводке памяти).",
      "at": "2026-12-06T12:37:25+05:00",
      "triage": "report"
    },
    {
      "ticket": "32",
      "axis": "main",
      "where": "e2e/tour-coverage.spec.ts",
      "what": "Обход засеян выпиской, заявкой, выплатой на подписи и главной кассой; неделя на сверке не засеяна — «Закрыть неделю…» и «Записать сверку» проверены только статической сверкой. Подписи, собранные на лету, видит только обход.",
      "at": "2026-12-06T13:15:14+05:00",
      "triage": "report"
    },
    {
      "ticket": "32",
      "axis": "main",
      "where": "e2e (полный прогон)",
      "what": "Под полной нагрузкой однажды упал payment-requests.spec.ts:77 (desktop), отдельно 7/7 — возможный флак.",
      "at": "2026-12-06T13:15:14+05:00",
      "triage": "report"
    },
    {
      "ticket": "33",
      "axis": "risk",
      "where": "src/proxy.ts",
      "what": "Старый Safari без Sec-Fetch-Dest: запрос без text/html в Accept считается предзагрузкой — RSC-переход клиентом не снимает act_as (права не меняет: act_as — только контекст точки; уход — кнопкой leaveActingAction). Эвристика в живом старом Safari не проверена.",
      "at": "2026-12-06T13:32:12+05:00",
      "triage": "report"
    },
    {
      "ticket": "33",
      "axis": "main",
      "where": "/p",
      "what": "Карточка «Закупить» (задачи закупщика) и «Все задачи (N)» (все источники) показывают разные числа с разными подписями — критерий «одно число или различающие подписи» выполнен подписями.",
      "at": "2026-12-06T13:32:12+05:00",
      "triage": "drop: закрыто позже или принято"
    },
    {
      "ticket": "33",
      "axis": "main",
      "where": "src/domain/money/incomeExpense.ts:117",
      "what": "Имя статьи попадает в data тревоги other_income_missing строкой без локали: для системной «Аренда (доход)» в карточке тревоги останется русским, пока тревога не получит systemCode в fields.",
      "at": "2026-12-06T13:46:14+05:00",
      "triage": "report"
    },
    {
      "ticket": "33",
      "axis": "main",
      "where": "messages/{ru,uz}/identity.json",
      "what": "Незакоммиченные правки пользователя не тронуты: в ru остались «Работать за точку», «название-заготовка», «работник», в uz — «Ishchi». Тест стоп-слов исключает файл (USER_FILES в src/i18n/texts.test.ts) — убрать исключение, когда пользователь закоммитит свои правки.",
      "at": "2026-12-06T13:59:51+05:00",
      "triage": "report"
    },
    {
      "ticket": "33",
      "axis": "main",
      "where": "src/i18n/texts.test.ts",
      "what": "Плитка ≤ 2 слов проверяется только по tour.title.tile-* и nav.home.card*; *.tile.* других словарей (3–5 слов) не проверены. В uz «Долги поставщикам» — «Yetkazib beruvchi qarzi» в меню и «Yetkazuvchilar hisoboti» в отчёте (предел 24 знака).",
      "at": "2026-12-06T13:59:51+05:00",
      "triage": "report"
    },
    {
      "ticket": "33",
      "axis": "main",
      "where": "U-45 ревью экранов",
      "what": "Снимки по 7 пространствам (ru 360/1280, uz 360), глазами просмотрено 6 из 70, остальные — автоматической проверкой DOM (шрифт < 12 px, цель нажатия < 40 px), находок нет. Отдельный проход balash-ui по вложенным рамкам экранов точки не делался. MEDIUM: у поля суммы знак валюты оторван вправо, поле уже соседних (формы заявок). LOW: пустые состояния отчётов — серый текст, а не EmptyState кита; 16 предупреждений линта.",
      "at": "2026-12-06T14:20:18+05:00",
      "triage": "report"
    },
    {
      "ticket": "33",
      "axis": "main",
      "where": "кит / шрифты",
      "what": "text-base (16 px) заменён на text-body (15 px) в тексте экранов точки; поля ввода и тело страницы — text-input (16 px).",
      "at": "2026-12-06T14:20:18+05:00",
      "triage": "drop: закрыто позже или принято"
    }
  ],
  "reviewers": {
    "manifestSpec": "rev-main",
    "craft": "rev-main",
    "note": "по правилу пользователя — один ревьюер на все три оси; второй (rev-risk, Craft) — только для тасков с правами и деньгами: 02, 04",
    "risk": "rev-risk"
  },
  "blind": {
    "at": "2026-12-06T14:44:31+05:00",
    "verdict": "большинство пунктов брифа работает; частично — тексты (сырые даты, коды в тревогах), «Ежедневный отчёт» склада, понятность кнопок до нажатия; не прогнаны: загрузка файла 1С, выплата ведомости, оплата долга, доходы/расходы с заполнением, uz",
    "drift": [
      "R14 тексты: сырые даты ISO на 7+ экранах и коды в карточках тревог — вопреки критерию таска 33 → таск 36",
      "G12 «Ежедневный отчёт» склада показывает остатки, а не «пришло / отгружено / списано» → таск 36",
      "R03 зарплатный проект: официального сотрудника не сохранить без ИП, ошибка не подсвечивает поле → таск 36",
      "G04 учредитель за пустую роль: проверено только на заявке сотрудника",
      "запуск в проде требует PAYROLL_HASH_KEY — в инструкции запуска нет (в отчёт, CLAUDE.md «Окружение»)"
    ],
    "extraSurfaces": "заявки и плановые платежи, календарь платежей, выплаты учредителям, неделя банка и сверки, ККТ/терминалы/агрегаторы, строки к разбору, внезапная проверка кассы, кадровые документы сотрудника — из ТЗ заказчика (ответ «Да, ТЗ — основа»), не из картинок"
  }
}
