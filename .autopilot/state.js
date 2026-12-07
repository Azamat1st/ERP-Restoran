window.STATE =
{
  "slug": "restaurant-erp-round-3",
  "dir": "2026-12-06-restaurant-erp-round-3",
  "title": "ERP ресторанов, третий круг: цеха и производство, Маркет, САЛОМ, закупки, отчёт за период — чего не хватает по описанию БАХОР ERP",
  "mode": "semi",
  "depth": "normal",
  "polish": null,
  "tier": "T3",
  "briefFile": "2026-12-06-brief.md",
  "memoryFile": "CLAUDE.md",
  "skillDir": "/Users/azamat/.codex/skills/autopilot",
  "startedAt": "2026-12-06T21:41:54+05:00",
  "updatedAt": "2026-12-07T08:11:18+05:00",
  "finishedAt": "2026-12-07T08:11:18+05:00",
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
      "status": "done",
      "startedAt": "2026-12-06T22:23:34+05:00",
      "note": "23 таска, 8 волн по 2–3 параллельно, ярус T3 (обоснование в спецификации)",
      "finishedAt": "2026-12-06T22:34:10+05:00"
    },
    {
      "id": "build",
      "status": "done",
      "startedAt": "2026-12-06T22:34:10+05:00",
      "note": "готово 5 из 23; в работе 03, 04, 13 (третий контекст); 11 на ревью",
      "finishedAt": "2026-12-07T06:15:57+05:00"
    },
    {
      "id": "review",
      "status": "done",
      "startedAt": "2026-12-06T22:56:49+05:00",
      "note": "ревью 11",
      "finishedAt": "2026-12-07T06:15:57+05:00"
    },
    {
      "id": "final",
      "status": "done",
      "finishedAt": "2026-12-07T08:11:18+05:00"
    }
  ],
  "requirements": {
    "total": 76,
    "done": 69,
    "inTicket": 0,
    "inSpec": 0,
    "placeholder": 0,
    "deferred": 7,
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
      "status": "done",
      "retries": 0,
      "repairs": 0,
      "handoffs": 2,
      "startedAt": "2026-12-06T22:34:10+05:00",
      "finishedAt": "2026-12-07T00:10:40+05:00",
      "commit": "1be6ab4",
      "tests": {
        "passed": 1830,
        "failed": 15,
        "files": 145,
        "note": "красные — незаконченная работа 03, 11, 13 в общем дереве (nav, homeLayout, helpTexts, alerts, export) и флаки files/feedback; тесты таска зелёные отдельно"
      }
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
      "status": "done",
      "retries": 0,
      "repairs": 1,
      "handoffs": 0,
      "startedAt": "2026-12-06T22:34:10+05:00",
      "finishedAt": "2026-12-06T23:51:30+05:00",
      "commit": "bebe91d",
      "tests": {
        "passed": 1828,
        "failed": 2,
        "files": 143,
        "note": "2 красных — files.test (D06) и money/opening.test под нагрузкой соседей, отдельно зелёные"
      }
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
      "status": "done",
      "retries": 0,
      "repairs": 0,
      "handoffs": 2,
      "startedAt": "2026-12-07T00:01:01+05:00",
      "finishedAt": "2026-12-07T01:18:11+05:00",
      "commit": "0d04086",
      "tests": "свои 11 файлов 130/130 отдельно; у исполнителя полный прогон 1891/1892 (красное — незаконченный 14); e2e production 3/3, cex-ops 3/3, screens (выдача/выпуск) 4/4, tour-coverage 36/36, narrow-walk 9/9",
      "notes": "Три контекста. Ревью без блокирующих; 7 условий — в таск 06, ОПиУ сети без двойного счёта — в таск 21. Коммит возвращает HEAD в согласованное состояние (wh_cutting из 1be6ab4 получил право и страницу)."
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
      "status": "done",
      "retries": 0,
      "repairs": 0,
      "handoffs": 1,
      "startedAt": "2026-12-07T00:19:53+05:00",
      "finishedAt": "2026-12-07T01:03:24+05:00",
      "commit": "9296eb0",
      "tests": "inventory + market-inventory 20/20 отдельно, catalog/homeLayout/permissions/reports 9 файлов зелёные; у исполнителя полный прогон 1890/1891 (nav.test — 03 посреди правки); e2e market-revision, inventory, narrow-walk, tour-coverage зелёные",
      "notes": "Два контекста. Ревью без блокирующих; 5 условий — в таск 05."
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
      "status": "done",
      "retries": 0,
      "repairs": 0,
      "handoffs": 2,
      "startedAt": "2026-12-07T01:11:48+05:00",
      "agent": "t05-repair",
      "concerns": [
        "второй контекст оставил кнопки правки видимыми вопреки 6.7 — третий прячет их",
        "закрытие месяца при открытом окне пересчёта запирало приёмщика — починка",
        "признак закрытого месяца у ReceivingBlock брался у карточки, а не у приёмки — починка",
        "денежная проверка разрешения без kind day — починка (структурно)",
        "разрешение закрытого месяца бессрочно, как у дня — записано решением за пользователя",
        "отказ закрытия при открытом окне — защита на будущее: при нынешнем правиле окно живёт только в день приёмки"
      ],
      "commit": "7fcefcd, 4567169",
      "finishedAt": "2026-12-07T02:40:16+05:00"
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
      "status": "done",
      "retries": 0,
      "repairs": 0,
      "handoffs": 2,
      "startedAt": "2026-12-07T02:06:03+05:00",
      "agent": "t06-repair",
      "commit": "b73aa09",
      "finishedAt": "2026-12-07T03:43:17+05:00"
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
      "status": "done",
      "retries": 0,
      "repairs": 0,
      "handoffs": 1,
      "startedAt": "2026-12-06T22:34:10+05:00",
      "finishedAt": "2026-12-06T23:18:58+05:00",
      "commit": "949d588",
      "tests": {
        "passed": 1826,
        "failed": 4,
        "files": 143,
        "note": "4 красных — новые тесты ремонта 02 (TDD, в работе), зона 07 зелёная"
      }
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
      "status": "done",
      "retries": 0,
      "repairs": 0,
      "handoffs": 1,
      "startedAt": "2026-12-07T02:09:04+05:00",
      "agent": "t08-sale-2",
      "commit": "6e862f3",
      "finishedAt": "2026-12-07T03:03:33+05:00"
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
      "status": "done",
      "retries": 0,
      "repairs": 0,
      "handoffs": 2,
      "agent": "t09-debts-3",
      "startedAt": "2026-12-07T03:03:33+05:00",
      "commit": "e324fd0",
      "finishedAt": "2026-12-07T04:18:48+05:00"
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
      "status": "done",
      "retries": 0,
      "repairs": 0,
      "handoffs": 1,
      "startedAt": "2026-12-06T22:56:49+05:00",
      "finishedAt": "2026-12-06T23:51:30+05:00",
      "commit": "2db5a9c",
      "tests": {
        "passed": 1828,
        "failed": 2,
        "files": 143,
        "note": "2 красных — files.test (D06) и money/opening.test под нагрузкой соседей, отдельно зелёные"
      }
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
      "status": "done",
      "retries": 0,
      "repairs": 0,
      "handoffs": 1,
      "startedAt": "2026-12-06T23:37:33+05:00",
      "finishedAt": "2026-12-07T00:37:28+05:00",
      "commit": "8c4a9b8",
      "tests": "payables + export: 70/70 отдельно; полный прогон 1863/1865, 2 красных у соседей (04 право inventory.run, 03/04 список отчётов)",
      "notes": "Ревью: rev-main и rev-risk без блокирующих; craft-замечания — условия в 14, условие для 18 (возврат на счёт ИП не удваивается)."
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
      "status": "done",
      "retries": 0,
      "repairs": 0,
      "handoffs": 1,
      "startedAt": "2026-12-07T00:55:30+05:00",
      "commit": "1a748cf, fe3c218",
      "concerns": [
        "причины не требовались в окне пересчёта даже от учредителя — починка",
        "комментарий к причине не стирался — починка",
        "заявка выпадает из проверки просрочки через 7 дней после «Нужно к» — записано в spec",
        "поле комментария показано и без «Другое» — правка вместе с починкой 15"
      ],
      "agent": "t12-repair",
      "finishedAt": "2026-12-07T02:03:49+05:00"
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
      "status": "done",
      "retries": 0,
      "repairs": 0,
      "handoffs": 2,
      "startedAt": "2026-12-06T23:54:14+05:00",
      "finishedAt": "2026-12-07T00:58:39+05:00",
      "commit": "b58644c",
      "tests": "свои 15 файлов 152/152 отдельно; у исполнителя полный прогон 150 файлов / 1886 зелёный; e2e purchase-dates 2/2, tour-coverage+narrow-walk 45 ok",
      "notes": "Три контекста. Ревью без блокирующих; 9 замечаний (тревога «не принято» по id переноса, повтор под блокировкой, activeUsersOfRole, ответ в карточке заявки и др.) — условиями в таск 12."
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
      "status": "done",
      "retries": 0,
      "repairs": 0,
      "handoffs": 1,
      "startedAt": "2026-12-07T00:48:11+05:00",
      "concerns": [
        "e2e purchase-journal не доказан мутацией (ревью main)",
        "старый код: recordSupplierInvoice может воскресить долг развёрнутой накладной — проверка условием в 16",
        "метка «Требуется сверка» после отмены и повторной оплаты — условием в 16"
      ],
      "commit": "2832ebb",
      "finishedAt": "2026-12-07T01:34:29+05:00"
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
      "status": "done",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0,
      "startedAt": "2026-12-07T01:23:35+05:00",
      "commit": "1b65fc5, fd7011c",
      "concerns": [
        "строка с ошибкой цены получала прошлую цену поставщика — починка",
        "toKopecks из bank/parse1c в браузерном коде — условием в 17"
      ],
      "agent": "t12-repair",
      "finishedAt": "2026-12-07T02:09:04+05:00"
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
      "status": "done",
      "retries": 0,
      "repairs": 0,
      "handoffs": 2,
      "startedAt": "2026-12-07T01:40:36+05:00",
      "agent": "t16-period-3",
      "concerns": [
        "ревью 14 №3 воспроизвелось: развёрнутый долг воскресал — исправлено в 16 (дефект прежнего круга, в отчёт)",
        "debts/internal.ts isReversed вручную повторяет формат reverse:<id> из reverseBySource — ключ одной функцией (craft, в отчёт)",
        "кнопки периода rounded-full вместо rounded-pill: экскурсия не узнаёт rounded-pill (craft, в отчёт)",
        "старые углы долгов поставщикам (заказ Долг без цен; бумажная сумма при исправлении) — отдельная починка в очереди"
      ],
      "commit": "aec3986",
      "finishedAt": "2026-12-07T02:32:15+05:00"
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
      "status": "done",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0,
      "agent": "t17-bank-csv",
      "startedAt": "2026-12-07T04:19:13+05:00",
      "note": "починка готова; коммит после 23 (порядок миграций 0051 → 0052)",
      "commit": "cbb33de",
      "finishedAt": "2026-12-07T05:18:56+05:00"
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
      "status": "done",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0,
      "startedAt": "2026-12-07T05:18:56+05:00",
      "note": "починка: обращённое движение, пара своих ИП, текст кандидата",
      "commit": "7b65a0c",
      "finishedAt": "2026-12-07T06:14:31+05:00"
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
      "status": "done",
      "retries": 0,
      "repairs": 0,
      "handoffs": 1,
      "agent": "t19-repair",
      "startedAt": "2026-12-07T02:55:56+05:00",
      "commit": "fb81a51",
      "finishedAt": "2026-12-07T04:18:48+05:00",
      "note": "починка 19-2 закоммичена: новый файл смены — только своя загрузка"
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
      "status": "done",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0,
      "startedAt": "2026-12-06T23:37:33+05:00",
      "finishedAt": "2026-12-07T00:10:40+05:00",
      "commit": "ee06c39",
      "tests": {
        "passed": 1830,
        "failed": 15,
        "files": 145,
        "note": "forecast/founders 41/41 отдельно; полный прогон — как у 01"
      }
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
      "status": "done",
      "retries": 0,
      "repairs": 0,
      "handoffs": 2,
      "agent": "t21-profit-3",
      "startedAt": "2026-12-07T03:29:01+05:00",
      "note": "распределение прибыли по долям",
      "commit": "a29a6aa",
      "finishedAt": "2026-12-07T04:52:19+05:00"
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
      "status": "done",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0,
      "agent": "t22-taxes",
      "startedAt": "2026-12-07T02:55:56+05:00",
      "commit": "1741fef",
      "finishedAt": "2026-12-07T03:33:38+05:00"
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
      "status": "done",
      "retries": 0,
      "repairs": 0,
      "handoffs": 1,
      "agent": "t23-platform",
      "startedAt": "2026-12-07T04:19:13+05:00",
      "note": "починка: скрипт шифрования без ключа отказывается, сбой посередине, HMAC",
      "commit": "d59f8c5",
      "finishedAt": "2026-12-07T05:18:56+05:00"
    },
    {
      "id": "24",
      "title": "Хвосты приёмки",
      "status": "done",
      "startedAt": "2026-12-07T06:15:57+05:00",
      "handoffs": 0,
      "note": "9 хвостов закрыты, 2142 теста зелёные — на ревью",
      "commit": "11834cc",
      "finishedAt": "2026-12-07T06:31:06+05:00"
    },
    {
      "id": "25",
      "title": "Красные e2e приёмки",
      "status": "done",
      "startedAt": "2026-12-07T06:43:39+05:00",
      "handoffs": 0,
      "note": "дефекта экрана нет: e2e не знали о причинах расхождения (12) и подписи PDF (24)",
      "commit": "b3902cf",
      "finishedAt": "2026-12-07T06:47:27+05:00"
    },
    {
      "id": "26",
      "title": "Видимые дефекты слепой приёмки",
      "status": "done",
      "startedAt": "2026-12-07T07:37:05+05:00",
      "handoffs": 0,
      "note": "9 видимых мелочей: ISO-даты, склейки, единицы, «Переплата» при убытке, срок в тревоге",
      "commit": "7f11a3f",
      "finishedAt": "2026-12-07T08:06:37+05:00"
    }
  ],
  "singlePass": null,
  "tests": {
    "baseline": {
      "passed": 1774,
      "failed": 0,
      "files": 138,
      "at": "2026-12-06T21:50:29+05:00"
    },
    "final": {
      "passed": 2151,
      "failed": 0,
      "files": 183,
      "at": "2026-12-07T08:11:18+05:00"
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
  "concerns": [
    {
      "text": "02 · src/app/l/report/DayTotalScreen.tsx:128-136 · шапка «точка · дата · вчера/сегодня» скопирована из ReportScreen.tsx:28-34 — один компонент на оба экрана",
      "triage": "fixed:11834cc"
    },
    {
      "text": "02 · messages/*/help.json · экскурсия итога дня в help.common.*.day-total-* вместо help.pt_report.* (решение 24 спецификации) — отклонение принято, ключи записаны в interfaces.md",
      "triage": "report"
    },
    {
      "text": "01, 02, 07 · drizzle/0042, 0043, 0044 · ручной SQL (триггеры, UPDATE, последовательности) дописан в конец сгенерированных миграций вместо отдельной --custom; имена файлов ничего не говорят",
      "triage": "report"
    },
    {
      "text": "общее · feedback.test.ts и files.test.ts изредка падают при параллельных прогонах (вероятно, общий каталог загрузок .data/) — при повторе зелёные",
      "triage": "fixed:11834cc"
    },
    {
      "text": "07 · src/domain/sales/sales.test.ts:135 · закупочная для «Подставить закупочные» проверяется только по именам товаров — нужен тест на purchasePrice и null без закупок",
      "triage": "fixed:11834cc"
    },
    {
      "text": "07 · уникальный ИНН покупателя (customers_inn_uq) сверх спецификации — принято как решение за пользователя: один ИНН — один покупатель (в отчёт)",
      "triage": "report"
    },
    {
      "text": "07 · ревью: остальные находки (права экрана цен, порядок повтора ключа, часы мира, тексты экскурсии) переданы условиями в 08 и 09 — interfaces.md",
      "triage": "drop:переданы условиями и закрыты в 08/09"
    },
    {
      "text": "02 · Маркет «день + ночь» с открытой до выкатки дневной полной сменой: ночь не открыть, отчёт не станет «сдан» — решён только случай одной смены",
      "triage": "report"
    },
    {
      "text": "02 · reviseDayTotal без теста FORBIDDEN на чужую точку и теста закрытого отчёта с closedEditId и без — соглашение проекта требует тест у команды",
      "triage": "fixed:11834cc"
    },
    {
      "text": "02 · src/domain/cash/control/revise.ts:132-140 · reviseShiftTx ищет повтор ключа до lockShift — второе «Сохранить правку» даёт «Что-то пошло не так» вместо replayed",
      "triage": "fixed:11834cc"
    },
    {
      "text": "02 · src/app/money/report/[id]/page.tsx · DayTotalRevise импортируется из маршрута @/app/l/report/ (место — src/ui/money/), терминалы берутся тяжёлым getShiftForm",
      "triage": "report"
    },
    {
      "text": "02 · src/domain/cash/dayTotal.ts:73-74 · CONFLICT чужого ключа под блокировкой возвращается, а не бросается — withTx фиксирует пустой отчёт дня (только в гонке)",
      "triage": "fixed:11834cc"
    },
    {
      "text": "02 · src/domain/cash/shared.ts:205-206 · комментарий effectiveShiftMode оторвался и стоит над dayEntryMode",
      "triage": "fixed:11834cc"
    },
    {
      "text": "10 · находки ревью (снятие назначения, ConfirmSheet, плитка /p, e2e доски, тесты решения 1, список закупщиков через identity, uz «buyurtma», одна функция «покрыто») переданы условиями в 12 и 13 — interfaces.md",
      "triage": "drop:переданы условиями и закрыты в 12/13"
    },
    {
      "text": "общее · money/opening.test.ts «тот же ключ от другого автора» один раз упал в полном прогоне под нагрузкой, отдельно зелёный",
      "triage": "report"
    },
    {
      "text": "01 · полный e2e: payroll.spec:69 [phone] красный — экран /l/staff/new (незакоммиченная правка пользователя, подпись «Сумма на руки» не связана с полем); tour.spec:107 [desktop] — флак, при повторе зелёный",
      "triage": "report"
    },
    {
      "text": "01 · находки ревью (знак строки при создании и исправлении, ревизия в location_daily, сумма норм под FOR UPDATE и при включении части, ledger.err.lineDirection, OPERATION_HELP, независимость от текущего вида цеха) переданы условиями в 03 и 06 — interfaces.md",
      "triage": "drop:переданы условиями и закрыты в 03/06"
    },
    {
      "text": "20 · находки ревью (пилюля в ките, ошибка прогноза, горизонт «Общесетевых», текст shortNow) переданы условиями в 21 — interfaces.md",
      "triage": "drop:закрыты в 21"
    },
    {
      "text": "общее · в общем дереве коммит таска несёт незаконченные правки соседей в общих файлах; полный прогон на момент коммита красный в зонах тасков в работе — тесты коммитимого таска проверялись отдельно",
      "triage": "report"
    },
    {
      "text": "01 · таск прошёл три контекста (две передачи) — нарезка в плане была крупной",
      "triage": "report"
    },
    {
      "ticket": "11",
      "text": "Поздняя привязка закупки к уже закрытой выдаче идёт без блокировки выдачи (links.ts:38-43): гонка с закрытием выдачи возможна, последствие — связь с закрытой выдачей, деньги не задваиваются (rev-risk, не блокирует).",
      "triage": "report"
    },
    {
      "ticket": "11",
      "text": "Заполнение advance_links задним числом в 0047: при равном issued_at двух выдач выбор неоднозначен (нужен порядок issued_at, id). Миграция уже применена; на живых данных равные метки маловероятны (rev-risk).",
      "triage": "report"
    },
    {
      "ticket": "11",
      "text": "Craft-замечания rev-main (zod у getPurchaseAdvance, счётчик «N закупок» по живым связям, один построитель текста, тест «Сбросить» со скрытым фильтром) переданы условиями в таск 14.",
      "triage": "drop:закрыты в 14"
    },
    {
      "ticket": "13",
      "text": "e2e сроков не проверен мутацией; tour-coverage не открывает /doc/[id] — объяснение «Перенести срок» держит только Vitest buttonsExplained.",
      "triage": "report"
    },
    {
      "ticket": "13",
      "text": "В uz тревога называется то «signal» (alerts.json, тексты закупок), то «ogohlantirish» (help.json) — разнобой был до круга.",
      "triage": "report"
    },
    {
      "ticket": "01",
      "text": "Коммит 1be6ab4 (01) унёс из общего дерева кусок 03: пункт меню wh_cutting с ready: true и perm cutting.create. Права cutting.create и страницы /l/cutting в HEAD нет, поэтому коммиты от 1be6ab4 до коммита 03 не проходят tsc и nav.test. Историю не переписываем: восстановится коммитом 03.",
      "triage": "report"
    },
    {
      "ticket": "04",
      "text": "Ревью 04 без блокирующих; 5 условий (слепой подсчёт на /p/stock и в balances без фильтра — закон проекта, заголовок «Ревизия № N», цены листа одним запросом, goneValue/soldValue, ссылка по признаку домена + e2e) переданы в таск 05.",
      "triage": "drop:закрыты в 05"
    },
    {
      "ticket": "03",
      "text": "ОПиУ сети (pnl.ts goodsLines) считает «Продукты» по приёмкам всех точек: товар через склад/цех в итоге сети считается дважды — было до круга, с 03 и для цеха. Передано условием в таск 21 (прибыль для распределения); итог существующего ОПиУ сети меняется — строка в отчёт.",
      "triage": "report"
    },
    {
      "ticket": "03",
      "text": "e2e screens.spec «заказ поставщику» сломан коммитом 13 (подпись «Дата доставки» → «Обещано поставщиком») — передано в таск 12.",
      "triage": "drop:закрыто в 12"
    },
    {
      "ticket": "16",
      "text": "Починка долгов (75ef4aa): internal.ts читает receipt_invoices напрямую; номер бумажной накладной теперь тоже переносится в новую ревизию; переключение advance→debt при исправлении тестом не покрыто",
      "triage": "fixed:11834cc"
    },
    {
      "ticket": "08",
      "text": "Покупатель на /l/sale — <select>, а не Sheet (решение 19), принятое отклонение по образцу /l/ship; «принятую отменяет только учредитель» — role===admin мимо can(); исключения «автор отгрузки не принимает сам» нет — решения 15 и 18 его не требуют; печать/xlsx — в 09",
      "triage": "report"
    },
    {
      "ticket": "19",
      "text": "Подписи «Фото больше 10 МБ» и «Снимок сохранён в телефоне» показываются и для PDF; карточка денежного документа фото не показывает (было и до таска) — PDF чека из /cash не виден на карточке; /api/photos без readBodyUpTo — старое нарушение",
      "triage": "fixed:11834cc"
    },
    {
      "ticket": "06",
      "text": "Количество с лишними знаками округляется до 3 знаков (общее правило baseQty); кнопка «Добавить сырьё» — общая «+ Товар»; Σ частей разделки ≠ сырью до 0,5 коп.; тест №6 зовёт внутреннюю openBatchRows; e2e-шаг упаковки мутацией не проверен",
      "triage": "report"
    },
    {
      "ticket": "09",
      "text": "e2e customer-debts только desktop; колонка debtKind сверх решения 22; plusDays — шестая копия; safe() из payroll скопирован; SaleCorrectForm берёт @/app/l/_ship и TakenLine; защиты от формул в общем экспорте нет; оплата покупателя без разворота — условие для 18",
      "triage": "report"
    },
    {
      "ticket": "21",
      "text": "Итог сети ОПиУ меняется (товар один раз — только приёмки закупок) — в отчёт; подписи pluses_minuses — дефект прежнего круга, исправлен; ошибка прогноза проверена рендер-тестом; ключ founders.ui.networkBlock не используется",
      "triage": "report"
    },
    {
      "ticket": "24",
      "text": "Ревью 24 (в отчёт): тест гонки правки смены через Promise.all ловит регресс только при реальном перекрытии; «Снимок потерян — переснимите» по-прежнему и для PDF; ключ ожидаемой ошибки п.4 — cashctl.err.closedNeedsPermit (тикет ошибся)",
      "triage": "report"
    },
    {
      "ticket": "26",
      "triage": "report",
      "text": "Ревью 26 (в отчёт): тревоги request_overdue до 7f11a3f хранят время в neededBy (только dev/демо); settlePlannedPayment по id примет исключённую строку — исправлена подсказка; −0 в xlsx числом не проверен в Excel; разные единицы сырья цеха возможны только после смены единицы товара"
    }
  ],
  "reviewers": {
    "manifestSpec": "rev-main (все три оси)",
    "craft": "rev-main",
    "risk": "rev-risk (только деньги и права)"
  },
  "blind": {
    "at": "2026-12-07T07:36:51+05:00",
    "launched": true,
    "items": 21,
    "implemented": 21,
    "partial": 0,
    "missing": 0,
    "drift": [],
    "notes": [
      "п.4 проверено на отгрузке; п.5 сравнение с выручкой при ревизиях в один день — период перевёрнут",
      "п.10 причины — на карточке документа после приёмки",
      "п.14 оборот = приход + уход (решение, бриф: приход + расход)",
      "п.17 деление долей не проверено (один учредитель)",
      "п.18 начисление из 1С не прогонялось",
      "п.19 отказ старта без ключа не проверялся"
    ],
    "notDone": "все 7 пунктов «не делать» не сделаны — верно",
    "visibleDefects": [
      "«Вам выдают 0 ₽» до подтверждения выдачи",
      "склейка «Варшавское Шоссек 07.12.2026» в задачах закупки",
      "ISO-даты: строки банка, период выписки, переводы сотрудника «с 2026-12»",
      "«Новый работник» — identity.json (файл пользователя)",
      "подсказка плановых платежей предлагает строки «учтён в ERP»",
      "ревизии Маркета в один день: период «с 08.12 по 07.12»",
      "«Производство»: единица кг у цеха со штучным выпуском, «-0 ₽»",
      "убыток и ноль выплат → «Переплата»",
      "тревога просрочки «Нужно к 05.12» показывает «06.12 00:00»",
      "карточка тревоги расхождения: kg/pcs вместо кг/шт"
    ]
  },
  "phase8Notes": [
    "CLAUDE.md: purchasing/paste.ts — в списке чистых файлов для браузера",
    "CLAUDE.md: files/types.ts — чистый файл для браузера (MAX_PHOTO_BYTES, PDF_PHOTO_PURPOSES, FileKind)",
    "ADR: итог сети ОПиУ считает «Продукты» только по приёмкам закупок (условие ревью 03, таск 21); pnlTotal",
    "CLAUDE.md: кит += PillLink (ссылка-пилюля, anchorable для экскурсии)",
    "CLAUDE.md: в Route handlers добавить /doc/[id]/xlsx (накладная отгрузки покупателю, sales.saleInvoiceXlsx) — правка 09 лежит в дереве незакоммиченной, взять в финальный проход памяти",
    "CLAUDE.md: цикл модулей sales ↔ bank (sales/customers.ts → bank/access) и files ↔ cash (files.mayRead → cash.canSeeShiftFile) — вписать в список циклов",
    "CLAUDE.md: прямой импорт bank/latestDecision.ts из money/founders/planned.ts — исключение из «только index.ts» (цикл money ↔ bank)"
  ],
  "queue": []
}
