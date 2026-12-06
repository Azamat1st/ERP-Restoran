window.STATE =
{
  "slug": "restaurant-erp-round-3",
  "dir": "2026-12-06-restaurant-erp-round-3--wip",
  "title": "ERP ресторанов, третий круг: цеха и производство, Маркет, САЛОМ, закупки, отчёт за период — чего не хватает по описанию БАХОР ERP",
  "mode": "semi",
  "depth": "normal",
  "polish": null,
  "tier": "T3",
  "briefFile": "2026-12-06-brief.md",
  "memoryFile": "CLAUDE.md",
  "skillDir": "/Users/azamat/.codex/skills/autopilot",
  "startedAt": "2026-12-06T21:41:54+05:00",
  "updatedAt": "2026-12-06T22:31:46+05:00",
  "finishedAt": null,
  "stages": [
    {
      "id": "preflight",
      "status": "done",
      "startedAt": "2026-12-06T21:41:54+05:00",
      "finishedAt": "2026-12-06T21:42:10+05:00"
    },
    {
      "id": "manifest",
      "status": "done",
      "startedAt": "2026-12-06T21:42:10+05:00",
      "finishedAt": "2026-12-06T21:44:09+05:00"
    },
    {
      "id": "briefing",
      "status": "skipped",
      "finishedAt": "2026-12-06T21:44:09+05:00",
      "note": "вопросов не потребовалось: В1–В10 — умолчания из брифа по указанию пользователя"
    },
    {
      "id": "spec",
      "status": "done",
      "startedAt": "2026-12-06T21:44:09+05:00",
      "note": "спецификация готова, G2 пройдены обе половины",
      "finishedAt": "2026-12-06T22:23:34+05:00"
    },
    {
      "id": "plan",
      "status": "active",
      "startedAt": "2026-12-06T22:23:34+05:00",
      "note": "23 таска, 8 волн по 2–3 параллельно, ярус T3 (обоснование в спецификации)"
    },
    {
      "id": "build",
      "status": "pending"
    },
    {
      "id": "review",
      "status": "pending"
    },
    {
      "id": "final",
      "status": "pending"
    }
  ],
  "requirements": {
    "total": 0,
    "done": 0,
    "inTicket": 66,
    "inSpec": 1,
    "placeholder": 0,
    "deferred": 0,
    "dropped": 0
  },
  "tickets": [
    {
      "id": "01",
      "title": "Цеха: вид цеха и основа документов",
      "requirements": [
        "R01",
        "R02",
        "R73i",
        "R74i"
      ],
      "blockedBy": [],
      "wave": 1,
      "zone": [
        "src/domain/catalog/",
        "src/domain/ledger/",
        "src/domain/platform/types.ts",
        "src/domain/purchasing/prices.ts",
        "src/ui/nav/",
        "src/app/l/homeLayout.ts, operations.ts",
        "src/app/a/directory/",
        "src/domain/reports/defs/journal.ts, location_daily.ts",
        "src/testkit/world.ts",
        "drizzle/"
      ],
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
    },
    {
      "id": "02",
      "title": "Итог дня Маркета",
      "requirements": [
        "R17"
      ],
      "blockedBy": [],
      "wave": 1,
      "zone": [
        "src/domain/cash/",
        "src/app/l/report/",
        "src/app/money/report/[id]/",
        "src/ui/money/",
        "messages/*/cash.json",
        "drizzle/"
      ],
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
    },
    {
      "id": "03",
      "title": "Мясной цех: партии, разделка, отход, отчёт «Разделка»",
      "requirements": [
        "R02",
        "R03",
        "R04",
        "R05",
        "R06",
        "R07",
        "R08",
        "R74i"
      ],
      "blockedBy": [
        "01"
      ],
      "wave": 2,
      "zone": [
        "src/domain/production/",
        "src/domain/init.ts",
        "src/domain/purchasing/prices.ts",
        "src/domain/movement/types.ts",
        "src/domain/alerts/types.ts",
        "src/domain/catalog/",
        "src/app/l/cutting/",
        "src/app/doc/[id]/",
        "src/domain/reports/defs/cutting.ts, registry, types",
        "messages/*/production.json"
      ],
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
    },
    {
      "id": "04",
      "title": "Маркет: остаток, ревизия, отчёт «Ревизии Маркета»",
      "requirements": [
        "R13",
        "R14",
        "R15",
        "R16",
        "R75i"
      ],
      "blockedBy": [
        "01"
      ],
      "wave": 2,
      "zone": [
        "src/domain/movement/",
        "src/domain/platform/types.ts",
        "src/domain/identity/permissions.ts",
        "src/app/l/stock/, src/app/l/inventory/",
        "src/app/l/homeLayout.ts, operations.ts",
        "src/domain/reports/defs/"
      ],
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
    },
    {
      "id": "05",
      "title": "Закрытый месяц по товару",
      "requirements": [
        "R12",
        "R74i"
      ],
      "blockedBy": [
        "01",
        "03",
        "04"
      ],
      "wave": 3,
      "zone": [
        "src/domain/ledger/",
        "src/domain/movement/",
        "src/domain/receiving/recount.ts",
        "src/domain/money/",
        "src/domain/alerts/",
        "src/app/a/stock-months/",
        "src/app/doc/[id]/"
      ],
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
    },
    {
      "id": "06",
      "title": "Производственный цех: рецепты, выпуск, отчёт «Производство»",
      "requirements": [
        "R02",
        "R03",
        "R09",
        "R10",
        "R11",
        "R74i"
      ],
      "blockedBy": [
        "03",
        "05"
      ],
      "wave": 4,
      "zone": [
        "src/domain/production/",
        "src/app/a/directory/recipes/",
        "src/app/l/recipes/, src/app/l/production/",
        "src/app/doc/[id]/",
        "src/domain/reports/defs/production.ts",
        "drizzle/",
        "e2e/production.spec.ts"
      ],
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
    },
    {
      "id": "07",
      "title": "Покупатели: справочник и цены",
      "requirements": [
        "R18",
        "R19",
        "R74i"
      ],
      "blockedBy": [],
      "wave": 1,
      "zone": [
        "src/domain/sales/",
        "src/db/schema/sales.ts",
        "src/domain/init.ts",
        "src/domain/identity/",
        "src/app/a/customers/",
        "src/testkit/salesWorld.ts",
        "messages/*/sales.json",
        "drizzle/"
      ],
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
    },
    {
      "id": "08",
      "title": "Отгрузка покупателю и приёмка по факту",
      "requirements": [
        "R19",
        "R20",
        "R21",
        "R74i"
      ],
      "blockedBy": [
        "07",
        "05",
        "04"
      ],
      "wave": 4,
      "zone": [
        "src/domain/sales/",
        "src/domain/ledger/",
        "src/app/l/sale/",
        "src/app/doc/[id]/",
        "src/app/l/operations.ts, homeLayout.ts",
        "src/domain/reports/tasks"
      ],
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
    },
    {
      "id": "09",
      "title": "Долг покупателя: оплата из банка, «Нам должны», печать и xlsx накладной",
      "requirements": [
        "R21",
        "R22",
        "R23",
        "A01"
      ],
      "blockedBy": [
        "08"
      ],
      "wave": 5,
      "zone": [
        "src/domain/sales/debts.ts",
        "src/domain/bank/",
        "src/domain/reports/defs/customer_debts.ts",
        "src/app/a/customers/",
        "печать накладной на PrintSheet и xlsx"
      ],
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
    },
    {
      "id": "10",
      "title": "Закупки: назначение закупщика, «осталось купить» от принятого, «не докупать»",
      "requirements": [
        "R24",
        "R29",
        "R30"
      ],
      "blockedBy": [],
      "wave": 2,
      "zone": [
        "src/domain/purchasing/",
        "src/domain/movement/requests.ts",
        "src/app/p/",
        "src/app/a/purchasing/tasks/",
        "src/ui/",
        "src/app/api/badges",
        "drizzle/"
      ],
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
    },
    {
      "id": "11",
      "title": "Подотчёт по выдачам",
      "requirements": [
        "R32",
        "R33",
        "R34"
      ],
      "blockedBy": [],
      "wave": 3,
      "zone": [
        "src/domain/payables/advances/",
        "src/domain/purchasing/purchases.ts",
        "src/domain/reports/defs/advances.ts, purchases.ts",
        "src/domain/reports/types.ts",
        "src/app/p/advance/",
        "drizzle/"
      ],
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
    },
    {
      "id": "12",
      "title": "Приёмка: недостача возвращается в «осталось купить», причины расхождения",
      "requirements": [
        "R29",
        "R31"
      ],
      "blockedBy": [
        "10"
      ],
      "wave": 3,
      "zone": [
        "src/domain/receiving/",
        "src/domain/purchasing/allocation.ts",
        "src/ui/receiving/",
        "src/domain/reports/defs/discrepancies.ts"
      ],
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
    },
    {
      "id": "13",
      "title": "Сроки: «нужно к дате», «обещано поставщиком», перенос, тревога просрочки",
      "requirements": [
        "R25",
        "R26",
        "R27",
        "R28"
      ],
      "blockedBy": [
        "10"
      ],
      "wave": 4,
      "zone": [
        "src/domain/movement/",
        "src/domain/purchasing/",
        "src/domain/receiving/",
        "src/domain/alerts/types.ts",
        "src/ui/",
        "src/domain/reports/defs/requests.ts",
        "drizzle/"
      ],
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
    },
    {
      "id": "14",
      "title": "Журнал закупок: поиск, итог / оплачено / остаток, срок оплаты, «в прошлый раз»",
      "requirements": [
        "R35",
        "R36",
        "R37",
        "R38"
      ],
      "blockedBy": [
        "11",
        "13"
      ],
      "wave": 5,
      "zone": [
        "src/domain/reports/defs/purchases.ts",
        "src/domain/payables/debts/",
        "src/ui/"
      ],
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
    },
    {
      "id": "15",
      "title": "«Вставить из таблицы» на экране накладной",
      "requirements": [
        "R39"
      ],
      "blockedBy": [
        "14"
      ],
      "wave": 6,
      "zone": [
        "src/domain/purchasing/paste.ts",
        "src/app/p/purchase/",
        "e2e/"
      ],
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
    },
    {
      "id": "16",
      "title": "Отчёт за период",
      "requirements": [
        "R40",
        "R41",
        "R42",
        "R43",
        "R44",
        "R45"
      ],
      "blockedBy": [
        "14"
      ],
      "wave": 6,
      "zone": [
        "src/domain/reports/",
        "src/domain/money/flow.ts",
        "src/domain/platform/businessDay.ts",
        "src/domain/reports/defs/purchases.ts",
        "src/app/a/reports/[reportId]/"
      ],
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
    },
    {
      "id": "17",
      "title": "Банк: выписки CSV и TSV",
      "requirements": [
        "R46"
      ],
      "blockedBy": [
        "09"
      ],
      "wave": 6,
      "zone": [
        "src/domain/bank/",
        "src/app/api/bank/statements/",
        "src/ui/bank/BankForms.tsx",
        "drizzle/"
      ],
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
    },
    {
      "id": "18",
      "title": "Банк: «Уже учтён в ERP»",
      "requirements": [
        "R47"
      ],
      "blockedBy": [
        "16",
        "17"
      ],
      "wave": 7,
      "zone": [
        "src/domain/bank/",
        "src/ui/bank/"
      ],
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
    },
    {
      "id": "19",
      "title": "PDF как Z-отчёт и чек расхода",
      "requirements": [
        "R48"
      ],
      "blockedBy": [
        "02"
      ],
      "wave": 5,
      "zone": [
        "src/domain/files/photos.ts",
        "src/app/l/report/",
        "src/domain/cash/read.ts",
        "src/app/money/report/[id]/",
        "src/offline/"
      ],
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
    },
    {
      "id": "20",
      "title": "Плановые платежи «точка или сеть» и прогноз денег точки",
      "requirements": [
        "R49",
        "R50"
      ],
      "blockedBy": [],
      "wave": 7,
      "zone": [
        "src/domain/money/founders/",
        "src/app/a/money/flow/",
        "drizzle/"
      ],
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
    },
    {
      "id": "21",
      "title": "Распределение прибыли за месяц",
      "requirements": [
        "R51"
      ],
      "blockedBy": [
        "20"
      ],
      "wave": 8,
      "zone": [
        "src/domain/money/founders/",
        "src/domain/money/docs.ts",
        "src/domain/reports/founders/profit.ts, reports/defs/pnl.ts",
        "src/domain/identity/",
        "src/app/a/money/flow/",
        "drizzle/"
      ],
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
    },
    {
      "id": "22",
      "title": "Налоги и взносы на зарплату",
      "requirements": [
        "R52"
      ],
      "blockedBy": [],
      "wave": 7,
      "zone": [
        "src/domain/payroll/official/",
        "src/domain/reports/defs/payroll_taxes.ts, registry.ts, types.ts",
        "src/ui/payroll/official/OfficialScreen.tsx, src/app/ip/payroll/"
      ],
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
    },
    {
      "id": "23",
      "title": "Платформа: шифрование кадровых файлов, пояс по умолчанию, названия сети на /setup",
      "requirements": [
        "R53",
        "R54",
        "R55"
      ],
      "blockedBy": [
        "19",
        "01"
      ],
      "wave": 8,
      "zone": [
        "src/domain/platform/",
        "src/domain/files/",
        "scripts/encrypt-hr-files.ts, package.json",
        "vitest.config.ts, playwright.config.ts, .env.example",
        "src/domain/catalog/settings.ts, src/domain/money/docs.ts",
        "src/domain/identity/setup.ts, src/app/setup/, src/app/a/settings/",
        "drizzle/"
      ],
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
    }
  ],
  "singlePass": null,
  "tests": {
    "baseline": {
      "passed": 1774,
      "failed": 0,
      "files": 138,
      "at": "2026-12-06T21:50:29+05:00"
    }
  },
  "debt": {
    "placeholders": [
      "R06 — допуск отхода разделки 2 п. п.",
      "R05/R09 — нормы выхода и рецепты (вносит учредитель)",
      "R19 — цены покупателю (вносит учредитель)",
      "R21 — срок оплаты покупателя 7 дней",
      "R23 — реквизиты продавца в накладной",
      "R31 — список причин расхождения",
      "R27 — список причин переноса срока",
      "R51 — доли учредителей (до установки — поровну)",
      "R46 — образцы CSV/TSV банков"
    ],
    "assumptions": [],
    "emptyEnv": [
      "HR_FILES_KEY"
    ]
  },
  "additions": [
    "A01 — поправка долга покупателя учредителем (ради R21)"
  ],
  "coverage": {
    "findings": {
      "missing": 1,
      "half": 12,
      "extra": 30
    },
    "actions": "нет: формула оборота — оставлена по тексту заказчика (kirim + chiqim = приход + уход денег), строка в отчёте; наполовину: дописаны 4 (R27 просьба объяснить сразу, R31 причина обязательна, R66 строгий порядок блоков, R70 форма отчёта), 7 — записанные решения за пользователя (R08, R10, R22, R26, R30, R51, R52), 1 — ошибка проверяющего (R39: экран накладной закупщика и есть /p/purchase, сверка 3.22); сверх брифа: углубления R##.n и записанные решения, добавлено правило «старые кнопки не теряются» (Общее решение 13)"
  },
  "concerns": [],
  "reviewers": {
    "manifestSpec": null,
    "craft": null
  },
  "blind": null
}
