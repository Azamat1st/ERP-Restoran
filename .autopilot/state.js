window.STATE =
{
  "slug": "restaurant-erp-round-2",
  "dir": "2026-12-05-restaurant-erp-round-2--wip",
  "title": "ERP ресторанов, второй круг: зарплатный проект, знакомство с платформой, порядок в разделах, новый дизайн под телефон",
  "mode": "semi",
  "depth": "normal",
  "polish": null,
  "tier": "T3",
  "briefFile": "2026-12-05-brief.md",
  "memoryFile": "CLAUDE.md",
  "skillDir": "/Users/azamat/.codex/skills/autopilot",
  "startedAt": "2026-12-05T21:19:45+05:00",
  "updatedAt": "2026-12-06T00:21:57+05:00",
  "finishedAt": null,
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
      "status": "active",
      "startedAt": "2026-12-06T00:21:57+05:00",
      "note": "волна 1 из 13"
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
    "total": 34,
    "done": 0,
    "inTicket": 34,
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
      "status": "in-progress",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0,
      "startedAt": "2026-12-06T00:21:57+05:00"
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
      "status": "in-progress",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0,
      "startedAt": "2026-12-06T00:21:57+05:00"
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
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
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
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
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
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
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
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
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
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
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
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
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
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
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
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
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
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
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
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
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
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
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
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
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
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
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
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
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
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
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
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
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
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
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
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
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
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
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
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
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
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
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
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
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
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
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
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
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
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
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
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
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
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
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
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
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
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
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
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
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
      "status": "pending",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0
    }
  ],
  "singlePass": null,
  "tests": null,
  "debt": {
    "placeholders": [],
    "assumptions": [],
    "emptyEnv": []
  },
  "additions": [],
  "coverage": {
    "findings": 18,
    "missing": 4,
    "half": 6,
    "extra": 8,
    "note": "G2: 4 пропуска (МВД, реестр бух. по ИП, одна ведомость вместо ведомости и сводки, объяснение по нажатию) и 6 «наполовину» (зарплата в самой Панели, колонки на карту/наличными, договор, аванс без точки, каждая кнопка, двухшаговые утверждения) — дописаны историями U-36…U-41, U-47, M-98…M-102; 8 «сверх брифа» — привязаны к родителям (R10/R11, R15, G04/G08, R18i)"
  },
  "concerns": [],
  "reviewers": {
    "manifestSpec": null,
    "craft": null
  },
  "blind": null
}
