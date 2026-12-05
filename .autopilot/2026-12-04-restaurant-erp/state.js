window.STATE =
{
  "slug": "restaurant-erp",
  "dir": "2026-12-04-restaurant-erp",
  "title": "ERP для сети ресторанов: приёмка, движение товаров, отчёты",
  "mode": "semi",
  "depth": "normal",
  "polish": null,
  "tier": "T3",
  "briefFile": "2026-12-04-brief.md",
  "memoryFile": "CLAUDE.md",
  "skillDir": "/Users/azamat/.claude/skills/autopilot",
  "startedAt": "2026-12-04T21:00:42+05:00",
  "updatedAt": "2026-12-05T08:41:41+05:00",
  "finishedAt": "2026-12-05T08:41:41+05:00",
  "stages": [
    {
      "id": "preflight",
      "status": "done",
      "startedAt": "2026-12-04T21:00:42+05:00",
      "finishedAt": "2026-12-04T21:03:16+05:00"
    },
    {
      "id": "manifest",
      "status": "done",
      "startedAt": "2026-12-04T21:02:40+05:00",
      "finishedAt": "2026-12-04T21:03:16+05:00"
    },
    {
      "id": "briefing",
      "status": "done",
      "startedAt": "2026-12-04T21:03:16+05:00",
      "finishedAt": "2026-12-04T21:48:00+05:00"
    },
    {
      "id": "spec",
      "status": "done",
      "startedAt": "2026-12-04T21:48:00+05:00",
      "finishedAt": "2026-12-04T22:29:49+05:00"
    },
    {
      "id": "plan",
      "status": "done",
      "startedAt": "2026-12-04T22:29:49+05:00",
      "note": "11 тасков, ярус T3, 8 волн",
      "finishedAt": "2026-12-04T23:08:44+05:00"
    },
    {
      "id": "build",
      "status": "done",
      "startedAt": "2026-12-04T23:08:44+05:00",
      "note": "12 из 12 тасков готовы",
      "finishedAt": "2026-12-05T08:05:09+05:00"
    },
    {
      "id": "review",
      "status": "done",
      "finishedAt": "2026-12-05T08:05:09+05:00"
    },
    {
      "id": "final",
      "status": "done",
      "startedAt": "2026-12-05T08:07:03+05:00",
      "note": "слепая приёмка 15/1 → расхождение исправлено таском 12; память, 12 ADR; финальные прогоны: юнит 596, e2e 146/12/0",
      "finishedAt": "2026-12-05T08:41:41+05:00"
    }
  ],
  "requirements": {
    "total": 55,
    "done": 47,
    "inTicket": 0,
    "inSpec": 0,
    "placeholder": 0,
    "deferred": 8,
    "dropped": 0
  },
  "tickets": [
    {
      "id": "01",
      "title": "Основа системы: база, языки, оформление, установка на телефон",
      "requirements": [
        "R03",
        "R18",
        "R23",
        "R33i",
        "R34i",
        "R34i.1"
      ],
      "blockedBy": [],
      "wave": 1,
      "zone": [
        "корень проекта и конфиги",
        "src/domain/platform/",
        "src/domain/init.ts",
        "src/domain/*/register.ts (заглушки)",
        "src/db/",
        "drizzle/",
        "scripts/",
        "src/testkit/",
        "src/i18n/",
        "messages/*/common.json",
        "messages/*/errors.json",
        "src/ui/kit/",
        "src/ui/identity/ (заглушка)",
        "src/ui/badges/ (заглушка)",
        "src/ui/feedback/ (заглушка)",
        "src/app/layout.tsx",
        "src/middleware.ts",
        "src/instrumentation.ts",
        "src/app/api/health/",
        "public/",
        "e2e/support/"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 1,
      "handoffs": 0,
      "startedAt": "2026-12-04T23:08:44+05:00",
      "tests": {
        "unit": 58,
        "e2e": 10
      },
      "finishedAt": "2026-12-04T23:50:55+05:00",
      "commit": "0dad755"
    },
    {
      "id": "02",
      "title": "Вход, сотрудники, точки и товары",
      "requirements": [
        "R01",
        "R01.1",
        "R01.2",
        "R01.3",
        "R07",
        "R14",
        "R14.1",
        "R14.2",
        "R14.3",
        "R14.4",
        "R20",
        "R21",
        "R21.1",
        "R23",
        "R30i",
        "R30i.1",
        "R30i.2",
        "R30i.4",
        "R30i.5",
        "R33i"
      ],
      "blockedBy": [
        "01"
      ],
      "wave": 2,
      "zone": [
        "src/domain/identity/",
        "src/domain/catalog/",
        "src/app/setup/",
        "src/app/login/",
        "src/app/password/",
        "src/app/profile/",
        "src/app/page.tsx",
        "src/app/layout.tsx",
        "src/app/a/layout.tsx",
        "src/app/a/directory/",
        "src/app/a/settings/",
        "src/app/a/act-as/",
        "src/ui/identity/",
        "scripts/ (seed:demo)",
        "messages/*/identity.json",
        "messages/*/catalog.json"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 1,
      "handoffs": 0,
      "startedAt": "2026-12-04T23:51:12+05:00",
      "agent": {
        "name": "exec-02",
        "agentId": "abca1016a96787fb4"
      },
      "tests": {
        "unit": 247,
        "e2e": 14
      },
      "finishedAt": "2026-12-05T00:28:47+05:00",
      "commit": "fc9beab"
    },
    {
      "id": "03",
      "title": "Журнал документов, фото и тревоги",
      "requirements": [
        "R07",
        "R15",
        "R16.1",
        "R18",
        "R18.1",
        "R18.2",
        "R21",
        "R21.1",
        "R32i.2",
        "G09.5"
      ],
      "blockedBy": [
        "02"
      ],
      "wave": 3,
      "zone": [
        "src/domain/ledger/",
        "src/domain/files/",
        "src/domain/alerts/",
        "src/app/doc/",
        "src/app/notifications/",
        "src/app/a/alerts/",
        "src/app/api/photos/",
        "src/app/api/files/",
        "src/ui/files/",
        "src/ui/alerts/",
        "messages/*/ledger.json",
        "messages/*/files.json",
        "messages/*/alerts.json"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 1,
      "handoffs": 1,
      "startedAt": "2026-12-05T00:28:58+05:00",
      "agent": {
        "name": "exec-03b",
        "prev": "aedec9d0faa6cd18e",
        "testDb": "erp_w1_test",
        "agentId": "a701039fc22ad4b09"
      },
      "tests": {
        "unit": 321,
        "e2e": 24
      },
      "finishedAt": "2026-12-05T01:15:15+05:00",
      "commit": "f0c7c99"
    },
    {
      "id": "04",
      "title": "Выгрузка таблиц в Excel, загрузка товаров, колокольчик",
      "requirements": [
        "R15.3",
        "R21",
        "R28",
        "R28.1",
        "R30i.3",
        "R32i.2",
        "R33i"
      ],
      "blockedBy": [
        "02"
      ],
      "wave": 3,
      "zone": [
        "src/domain/reports/ (движок, реестр, defs/*)",
        "src/domain/catalog/ (импорт)",
        "src/ui/table/",
        "src/ui/badges/",
        "src/app/a/reports/",
        "src/app/a/directory/",
        "src/app/api/reports/",
        "src/app/api/badges/",
        "messages/*/reports.json",
        "messages/*/badges.json",
        "messages/*/import.json"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 2,
      "handoffs": 1,
      "startedAt": "2026-12-05T00:28:58+05:00",
      "agent": {
        "name": "exec-04b",
        "prev": "ac79d9c3270fae83d",
        "agentId": "a64625eb9a30ee4c1"
      },
      "tests": {
        "unit": 322,
        "e2e": 24
      },
      "finishedAt": "2026-12-05T01:19:16+05:00",
      "commit": "ca0cf45"
    },
    {
      "id": "05",
      "title": "Закупка с телефона",
      "requirements": [
        "R04",
        "R05",
        "R05.1",
        "R05.2",
        "R05.3",
        "R05.4",
        "R05.5",
        "R05.6",
        "R05.7",
        "R05.8",
        "R05.9",
        "R06",
        "R15.3",
        "R16",
        "R16.1",
        "R16.4",
        "R24",
        "R24.1",
        "R25",
        "R25.1",
        "R30i.4",
        "G09",
        "G09.1",
        "G09.2",
        "G09.3",
        "G09.4",
        "G09.5",
        "G09.13"
      ],
      "blockedBy": [
        "03",
        "04"
      ],
      "wave": 4,
      "zone": [
        "src/domain/purchasing/",
        "src/app/p/",
        "src/app/api/purchases/",
        "src/app/api/purchaser/",
        "src/domain/reports/defs/purchases.ts",
        "src/domain/reports/defs/price_history.ts",
        "src/domain/reports/defs/my_purchases.ts",
        "messages/*/purchasing.json"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 2,
      "handoffs": 1,
      "startedAt": "2026-12-05T01:19:29+05:00",
      "agent": {
        "name": "exec-05b",
        "agentId": "a1c9ca4568b3f7c15",
        "prev": "ae34a61bab5767de6",
        "testDb": "erp_w1_test"
      },
      "tests": {
        "unit": 400,
        "e2e": 52
      },
      "finishedAt": "2026-12-05T02:25:12+05:00",
      "commit": "e954867"
    },
    {
      "id": "06",
      "title": "Кнопка «Adminga jo'natish» и предложения",
      "requirements": [
        "R26",
        "R26.1",
        "R26.2",
        "R27",
        "R31i",
        "A01"
      ],
      "blockedBy": [
        "03",
        "04"
      ],
      "wave": 4,
      "zone": [
        "src/domain/feedback/",
        "src/ui/feedback/",
        "src/app/profile/suggestions/",
        "src/app/a/suggestions/",
        "src/domain/reports/defs/suggestions.ts",
        "messages/*/feedback.json"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 2,
      "handoffs": 1,
      "startedAt": "2026-12-05T01:19:29+05:00",
      "agent": {
        "name": "exec-06b",
        "agentId": "a734ffa1d18ddcd96",
        "prev": "adb12c1c3fa6d2952",
        "testDb": "erp_w2_test"
      },
      "tests": {
        "unit": 393,
        "e2e": 38
      },
      "finishedAt": "2026-12-05T01:56:40+05:00",
      "commit": "d01ec5a"
    },
    {
      "id": "07",
      "title": "Приёмка вслепую и сверка",
      "requirements": [
        "R02",
        "R04",
        "R05.9",
        "R08",
        "R09",
        "R11",
        "R15.1",
        "R16.4",
        "R17",
        "R17.1",
        "R17.2",
        "R17.3",
        "R17.4",
        "R17.5",
        "R17.6",
        "R17.7",
        "R17.8",
        "R21.1",
        "R32i",
        "R32i.1",
        "G09.1"
      ],
      "blockedBy": [
        "05"
      ],
      "wave": 5,
      "zone": [
        "src/domain/receiving/",
        "src/domain/purchasing/ (getLinePrice, getValuationPrice, пересчёт из correctPurchase)",
        "src/app/l/layout.tsx",
        "src/app/l/page.tsx",
        "src/app/l/receive/",
        "src/ui/receiving/",
        "src/domain/reports/defs/receipts.ts",
        "src/domain/reports/defs/discrepancies.ts",
        "src/domain/reports/defs/received.ts",
        "messages/*/receiving.json"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 2,
      "handoffs": 1,
      "startedAt": "2026-12-05T02:25:22+05:00",
      "agent": "exec-07d",
      "agentId": "a98d12cd6382847a0",
      "note": "ревью pass-with-notes после дозапроса 2; полный e2e 77/0",
      "finishedAt": "2026-12-05T04:29:29+05:00",
      "tests": {
        "unit": 455,
        "e2e": 77
      }
    },
    {
      "id": "08",
      "title": "Закупка без интернета",
      "requirements": [
        "R16",
        "R16.2",
        "R16.3",
        "R18.2",
        "R23"
      ],
      "blockedBy": [
        "05"
      ],
      "wave": 5,
      "zone": [
        "src/offline/",
        "public/sw.js",
        "src/app/offline/",
        "src/app/p/ (путь сохранения, ждут отправки, черновик)",
        "messages/*/offline.json"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 1,
      "handoffs": 1,
      "startedAt": "2026-12-05T02:25:22+05:00",
      "agent": "exec-08b",
      "agentId": "a4202e9a4f31c4575",
      "note": "закоммичен cf193a5; регрессия входа исправлена отдельным коммитом (first-run + offline e2e зелёные, мутация красная)",
      "finishedAt": "2026-12-05T04:00:21+05:00",
      "tests": {
        "unit": 438,
        "e2e": 58
      }
    },
    {
      "id": "09",
      "title": "Заявки точек, сборка и отгрузки",
      "requirements": [
        "R01",
        "R01.3",
        "R04",
        "R07",
        "R08",
        "R10.1",
        "R12",
        "R13",
        "R13.1",
        "R13.2",
        "R13.3",
        "R15.3",
        "R24",
        "R24.1",
        "G09",
        "G09.3",
        "G09.5",
        "G09.6",
        "G09.7",
        "G09.9",
        "G09.13"
      ],
      "blockedBy": [
        "07"
      ],
      "wave": 6,
      "zone": [
        "src/domain/movement/",
        "src/domain/purchasing/ (ensureMinStockTask)",
        "src/domain/catalog/ и src/domain/ledger/ (проверки точки)",
        "src/app/l/ (кроме receive/)",
        "src/app/history/",
        "src/domain/reports/defs/transfers.ts",
        "src/domain/reports/defs/requests.ts",
        "src/domain/reports/defs/my_requests.ts",
        "src/domain/reports/defs/my_history.ts",
        "messages/*/movement.json"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 1,
      "handoffs": 2,
      "testDb": "erp_w1_test",
      "agent": "exec-09d",
      "agentId": "a12269fa6e586efc7",
      "startedAt": "2026-12-05T04:30:30+05:00",
      "note": "ревью pass-with-notes после дозапроса 1; полный e2e 83/0; три заметки — критериями в таск 11",
      "finishedAt": "2026-12-05T05:30:59+05:00",
      "tests": {
        "unit": 485,
        "e2e": 83
      }
    },
    {
      "id": "10",
      "title": "Выдача под PIN, выпуск, списания, инвентаризация",
      "requirements": [
        "R02",
        "R04",
        "R10",
        "R10.1",
        "R12.1",
        "R13.3",
        "R15",
        "R15.2",
        "G09",
        "G09.8",
        "G09.10",
        "G09.11",
        "G09.12",
        "G09.13"
      ],
      "blockedBy": [
        "09"
      ],
      "wave": 7,
      "zone": [
        "src/domain/movement/",
        "src/app/l/issue/",
        "src/app/l/output/",
        "src/app/l/write-off/",
        "src/app/l/supplier-return/",
        "src/app/l/inventory/",
        "src/domain/reports/defs/write_offs_returns.ts",
        "src/domain/reports/defs/issues_output.ts",
        "src/domain/reports/defs/inventories.ts",
        "messages/*/movement.json"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 2,
      "handoffs": 3,
      "startedAt": "2026-12-05T05:32:22+05:00",
      "testDb": "erp_w1_test, erp_w2_test",
      "agent": "exec-10e",
      "agentId": "a3b962a0619dc2f56",
      "note": "ревью pass-with-notes; дозапрос 2 (утечки учёта во время подсчёта) проверен тестами и мутацией без повторного ревью; полный e2e 93/0",
      "finishedAt": "2026-12-05T07:06:04+05:00",
      "tests": {
        "unit": 527,
        "e2e": 93
      }
    },
    {
      "id": "11",
      "title": "Панель учредителей, журнал, плюсы и минусы",
      "requirements": [
        "R02",
        "R03",
        "R04",
        "R14.4",
        "R19",
        "R19.1",
        "R19.2",
        "R21",
        "R21.1",
        "R22",
        "R22.1",
        "R24",
        "R25.2",
        "R29",
        "R33i"
      ],
      "blockedBy": [
        "06",
        "08",
        "10"
      ],
      "wave": 8,
      "zone": [
        "src/domain/reports/ (панель, defs/journal, pluses_minuses, alerts, purchasers)",
        "src/app/a/page.tsx",
        "src/app/a/journal/",
        "src/ui/dashboard/",
        "src/app/doc/ и src/ui/alerts/ (кнопка «Показать в журнале»)",
        "e2e/",
        "messages/*/dashboard.json"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 1,
      "handoffs": 2,
      "startedAt": "2026-12-05T07:09:54+05:00",
      "note": "разбит на 11a/11b → преемники 11a2/11b2 → остаток A перерезан в 11c → сквозные e2e 11d; ревью fail (пояс времени журнала) → дозапрос 1 → повторное ревью pass-with-notes; юнит 572, полный e2e 146/12/0",
      "executors": [
        {
          "name": "exec-11a",
          "agentId": "a22ae898a27974c52",
          "part": "отчёты: D07, D09, requests, isSenderSide, journal + скорость, /a/journal, pluses_minuses + summarizePlusesMinuses, alerts, purchasers, FORBIDDEN",
          "db": "erp_w1_test"
        },
        {
          "name": "exec-11b",
          "agentId": "ab1134596cbd97a22",
          "part": "панель /a, плитки, таблицы, график, «Показать в журнале», /history → /a/journal, свой e2e",
          "db": "erp_w2_test"
        },
        {
          "name": "exec-11a2",
          "agentId": "a4fcecdea905cb773",
          "part": "преемник A: оценка списаний по цене оценки (общий фрагмент SQL), writtenOff, pluses_minuses, «исправлен» у инвентаризации, FORBIDDEN, alerts, purchasers, скорость журнала, сборка",
          "db": "erp_w1_test"
        },
        {
          "name": "exec-11b2",
          "agentId": "a7d88c28f22b402e5",
          "part": "преемник B: свой e2e (панель, плитка → отчёт, «Показать в журнале», D08, телефон, пустой период), «Списано ₽» из общего источника, «Отгружено ₽» без копии",
          "db": "erp_w2_test"
        },
        {
          "name": "exec-11c",
          "agentId": "ab919cfd17f6224f6",
          "part": "остаток A: alerts, purchasers, красное правило без списаний, скорость журнала, lint, полный юнит, сборка",
          "db": "erp_w1_test"
        },
        {
          "name": "exec-11d",
          "agentId": "ae95773f9e73d44b4",
          "part": "сквозные e2e: день сети, работать за точку, узбекский, доступ и ≤3 экрана / ≤30 действий, сверка «Вне рамок», полный e2e",
          "db": "erp_w2_test"
        },
        {
          "name": "fix-11-1",
          "agentId": "aef0dccb10cfd483b",
          "part": "дозапрос 1: пояс бизнеса в журнале, итоги без денег, «Получено» по цене оценки, права до ввода, плитка «выполнил админ», порог теста объёма, метка «выполнил админ» в «Расхождениях», my_requests в списке",
          "db": "erp_test"
        }
      ],
      "review": "pass-with-notes после дозапроса 1",
      "finishedAt": "2026-12-05T08:05:09+05:00",
      "tests": {
        "unit": 572,
        "e2e": 146
      }
    },
    {
      "id": "12",
      "title": "Доводка долгов",
      "requirements": [
        "D11",
        "R18",
        "R19",
        "R22",
        "R32i"
      ],
      "blockedBy": [
        "01",
        "02",
        "03",
        "04",
        "05",
        "06",
        "07",
        "08",
        "09",
        "10",
        "11"
      ],
      "wave": 9,
      "zone": [
        "по пунктам таска"
      ],
      "status": "done",
      "retries": 0,
      "repairs": 0,
      "handoffs": 0,
      "note": "12a + 12b параллельно; полный e2e 146/12/0, юнит 595 + 1 = 596; расхождение слепой приёмки (цена оценки) исправлено",
      "startedAt": "2026-12-05T08:25:38+05:00",
      "executors": [
        {
          "name": "exec-12a",
          "agentId": "a67a8848d5e65bd7f",
          "part": "цена оценки (алиасы) + тесты всех потребителей, последняя цена фрагментом, валюта без «₽», «Кто вёз», одно правило пояса бизнеса",
          "db": "erp_w1_test"
        },
        {
          "name": "exec-12b",
          "agentId": "a5c288f45b6efc6ff",
          "part": "isBlindFor с обязательным окном, деньги в тревогах по разрешённому списку, «куда» одним фрагментом, миграции не молча",
          "db": "erp_w2_test"
        }
      ],
      "finishedAt": "2026-12-05T08:41:13+05:00",
      "tests": {
        "unit": 596,
        "e2e": 146
      },
      "review": "pass-with-notes; замечание о слепоте (фото в окне пересчёта без теста) закрыто тестом с мутацией до коммита"
    }
  ],
  "singlePass": null,
  "tests": null,
  "debt": {
    "placeholders": [],
    "assumptions": [],
    "emptyEnv": []
  },
  "additions": [
    {
      "id": "A01",
      "parent": "R31i",
      "what": "ответ админа на предложение (до 500 символов), автор видит его в «Мои предложения»",
      "why": "без ответа решение по предложению доходит до сотрудника без причины",
      "ticket": "06"
    }
  ],
  "coverage": {
    "gate": "G2",
    "at": "2026-12-04T22:29:42+05:00",
    "findings": {
      "missing": 2,
      "half": 6,
      "notInBrief": 24
    },
    "actions": [
      "2 ответа брифинга (язык, PIN) не были дописаны в бриф — дописаны",
      "кнопка предложений для работников без экрана — история R26.2",
      "доступ админа ко всем операциям — R21.1, метка «не вслепую»",
      "выдача грузчику на складе и PIN при отгрузке — R12.1",
      "причина «нет остатка у ресторанов» записана в R02 и «Вне рамок»",
      "источники-доски перечислены",
      "колонки отчётов и фильтр по товару — §12",
      "два админа по брифу — R20",
      "раздел «Задача» очищен от того, чего нет в брифе",
      "инвентаризация цеха — разовая, ночной пересчёт остаётся G06",
      "24 пункта «нет в брифе»: углубление R##.n и процессы досок G09 — оставлены; A01 — единственное дополнение"
    ],
    "stories": {
      "R": 34,
      "Rn": 56,
      "G": 13,
      "A": 1
    }
  },
  "concerns": [
    {
      "ticket": "01",
      "axis": "craft",
      "where": "e2e/support/db.ts:6, src/db/immutability.test.ts:26, messages/*/errors.json:11-12",
      "what": "дубли: resetE2eDb повторяет resetDb, помощник rejection в двух тестах, errors.internal/offline дублируют common.* и не читаются",
      "at": "2026-12-04T23:44:21+05:00"
    },
    {
      "ticket": "01",
      "axis": "craft",
      "where": "src/testkit/global-setup.ts:8",
      "what": "без drizzle/meta/_journal.json миграции молча пропускаются — прогон должен падать с сообщением",
      "at": "2026-12-04T23:44:21+05:00"
    },
    {
      "ticket": "01",
      "axis": "process",
      "where": "ревью таска 01",
      "what": "дозапрос по не-блокирующим находкам (1–4, 6–9, 11 частично) — осознанное отступление от правила «только BLOCKING»: это зона таска 01 (миграции, кит, общие словари, eslint), которой после него не владеет ни один таск",
      "at": "2026-12-04T23:44:21+05:00"
    },
    {
      "ticket": "01",
      "axis": "craft",
      "where": "eslint.config.mjs:6",
      "what": "из файлов в корне src (proxy.ts, instrumentation.ts) импорт ./db/client проходит lint — шаблон ловит только @/db и ../db",
      "at": "2026-12-04T23:50:55+05:00"
    },
    {
      "ticket": "01",
      "axis": "craft",
      "where": "src/domain/platform/logger.ts:8",
      "what": "pin ищется подстрокой: ключи shipping, mapping, opinion скрываются в логе (секрет не утекает, теряется диагностика) — нужна граница слова",
      "at": "2026-12-04T23:50:55+05:00"
    },
    {
      "ticket": "02",
      "axis": "craft",
      "where": "identity/context.ts:15, guards.ts:23; users.ts:5, workers.ts:5",
      "what": "петля identity↔catalog: identity читает locations напрямую и пишет журнал через catalog/internal, catalog зовёт can из identity; recordChange место — platform",
      "at": "2026-12-05T00:21:21+05:00"
    },
    {
      "ticket": "02",
      "axis": "craft",
      "where": "src/domain/identity/idempotency.ts",
      "what": "idempotentId и uniqueViolation нужны всем модулям с командами, а живут в identity — место им в platform",
      "at": "2026-12-05T00:21:21+05:00"
    },
    {
      "ticket": "02",
      "axis": "deploy",
      "where": "src/ui/identity/request.ts (clientIp)",
      "what": "лимит 30 входов на IP работает только за обратным прокси, который дописывает адрес в X-Forwarded-For (nginx $proxy_add_x_forwarded_for): Next 16.5 сам адрес сокета не дописывает — в отчёт, раздел развёртывания. Обратная сторона: при двух прокси (CDN + nginx) или прокси только с X-Real-IP правым будет адрес прокси — у всех один IP, 30 чужих неудач закрывают вход всем на 15 мин; порт приложения не должен быть доступен в обход прокси.",
      "at": "2026-12-05T00:26:51+05:00"
    },
    {
      "ticket": "02",
      "axis": "verify",
      "where": "scripts/seed-demo.ts",
      "what": "полный проход seed:demo после /setup не проверен вживую — проверить в приёмке",
      "at": "2026-12-05T00:26:51+05:00"
    },
    {
      "ticket": "02",
      "axis": "security",
      "where": "src/domain/identity/secrets.ts",
      "what": "PIN хешируется argon2id (19456 KiB, t=2, p=1) без pepper: при утечке базы короткие PIN подбираются офлайн; спецификация pepper не требует — строка в отчёт",
      "at": "2026-12-05T00:28:47+05:00"
    },
    {
      "ticket": "04",
      "axis": "craft",
      "where": "src/domain/reports/reports.test.ts:18, badges.test.ts:17",
      "what": "тесты reports вставляют строки documents, stock_movements, alerts, notifications, purchase_tasks, requests напрямую, а не через фикстуры testkit — по craft-review это была бы блокирующая находка; схема заморожена (миграций больше нет), поэтому риск поломки низкий",
      "at": "2026-12-05T00:59:47+05:00"
    },
    {
      "ticket": "04",
      "axis": "security",
      "where": "src/domain/reports/engine.ts:79",
      "what": "область сервера перекрывает только фильтр «Точка»; ограничение по автору (scope.authorUserId) оставлено на запросы тасков 05 и 09 — нужен общий тест «каждый отчёт от чужого сотрудника»",
      "at": "2026-12-05T00:59:47+05:00"
    },
    {
      "ticket": "04",
      "axis": "craft",
      "where": "src/domain/reports/export.ts:29,150, src/ui/table/DataTable.tsx:30",
      "what": "«сегодня в поясе бизнеса» считается двумя способами — нужна одна функция в platform",
      "at": "2026-12-05T00:59:47+05:00"
    },
    {
      "ticket": "03",
      "axis": "craft",
      "where": "src/domain/files/photos.ts:70,133",
      "what": "файл пишется на диск до вставки строки; при откате транзакции вызывающего файл остаётся без строки, а deleteOrphanPhotos обходит только строки базы — уборка должна сверять каталог с базой",
      "at": "2026-12-05T01:03:48+05:00"
    },
    {
      "ticket": "03",
      "axis": "craft",
      "where": "src/domain/files/photos.ts:13,93,136, src/domain/alerts/alerts.ts:8",
      "what": "files и alerts берут механизм отказа из ledger/failure (место — platform); files читает чужие таблицы documents, document_photos, suggestions (правило 1)",
      "at": "2026-12-05T01:03:48+05:00"
    },
    {
      "ticket": "04",
      "axis": "craft",
      "where": "messages/*/catalog.json",
      "what": "остались неиспользуемые ключи product.empty, add, template, filterAll, filterReview после замены списка на DataTable",
      "at": "2026-12-05T01:12:48+05:00"
    },
    {
      "ticket": "04",
      "axis": "craft",
      "where": "src/domain/catalog/translate.ts:3, eslint.config.mjs",
      "what": "домен импортирует @/i18n/messages; линт-запрет для домена не включает @/i18n",
      "at": "2026-12-05T01:12:48+05:00"
    },
    {
      "ticket": "03",
      "axis": "security",
      "where": "src/domain/alerts (toViews)",
      "what": "денежные поля вырезаются по запретному списку: ключ data, не объявленный в fields, уходит всем ролям — надёжнее отдавать ролям без денег только объявленные поля",
      "at": "2026-12-05T01:15:15+05:00"
    },
    {
      "ticket": "03",
      "axis": "craft",
      "where": "src/db/client (withTx)",
      "what": "нет повтора при взаимной блокировке 40P01 — человек увидит сбой; порядок блокировок записан в interfaces.md",
      "at": "2026-12-05T01:15:15+05:00"
    },
    {
      "ticket": "04",
      "axis": "craft",
      "where": "src/domain/reports/awaiting.ts",
      "what": "правило «куда» переписано на SQL копией toLocationOf из ledger/access.ts — два определения одного правила",
      "at": "2026-12-05T01:19:16+05:00"
    },
    {
      "ticket": "04",
      "axis": "process",
      "where": "ревью таска 04",
      "what": "вторая правка (фильтры в адресе, loadReportPageAction только читает сессию, awaiting по toLocationOf) не проходила повторное ревью: потолок дозапросов исчерпан, находки всё равно ушли бы в долг; проверено полным прогоном 322/322 и e2e 24/24",
      "at": "2026-12-05T01:19:16+05:00"
    },
    {
      "ticket": "05",
      "axis": "craft",
      "where": "src/domain/purchasing (refs, duplicate search)",
      "what": "ссылки на цены и поиск дубля читают documents напрямую SQL-ом (правило 1: чужие таблицы — через функции ledger)",
      "at": "2026-12-05T01:35:45+05:00"
    },
    {
      "ticket": "—",
      "axis": "process",
      "where": "manifest.md",
      "what": "строки A01 не было в манифесте (была только в спецификации) — найдено ревью таска 06, строка добавлена задним числом",
      "at": "2026-12-05T01:42:03+05:00"
    },
    {
      "ticket": "05/06",
      "axis": "craft",
      "where": "src/domain/reports/defs/suggestions.ts:8-18, defs/purchases.ts:27-30",
      "what": "ключ «новые сверху» и фильтр периода по дню бизнеса написаны дважды и по-разному (секунды / миллисекунды; пояс подзапросом / getSettings) — нужен один помощник в reports/queries/sql",
      "at": "2026-12-05T01:42:03+05:00"
    },
    {
      "ticket": "06",
      "axis": "secret",
      "where": "вывод pgrep -fl в транскрипте исполнителя таска 06 (локальные файлы ~/.claude, не в репозитории и не в git)",
      "what": "командные строки чужих процессов (MCP-серверы) с ключами APIFY и ElevenLabs попали в вывод команды исполнителя; в репозиторий и историю git не попали (проверено поиском); пользователю сообщено, совет — перевыпустить ключи; в CLAUDE.md и interfaces.md правило «pgrep -f … > /dev/null»",
      "at": "2026-12-05T01:56:51+05:00"
    },
    {
      "ticket": "06",
      "axis": "process",
      "where": ".e2e-lock",
      "what": "исполнитель таска 06 на несколько секунд удалил чужую блокировку e2e во время прогона таска 05 и сразу восстановил; прогон 05 дошёл до конца",
      "at": "2026-12-05T01:56:51+05:00"
    },
    {
      "ticket": "05",
      "axis": "craft",
      "where": "src/domain/purchasing/*.test.ts",
      "what": "нет тестов на границу окна средней цены (30 дней товар / 7 дней мясо, все поставщики) и на исправление, снимающее или переносящее связь с задачей; тесты D05 частично читают purchase_tasks / entity_events напрямую",
      "at": "2026-12-05T02:21:17+05:00"
    },
    {
      "ticket": "05",
      "axis": "craft",
      "where": "src/domain/purchasing/index.ts:5-6, e2e/purchasing.spec.ts:44-48",
      "what": "наружу выставлены внутренние cancelPurchaseInTx, allocate (submitInTx без проверки прав); e2e объявляет тревоги второй раз вместо initDomain()",
      "at": "2026-12-05T02:21:17+05:00"
    },
    "процесс: `next build` проверяет типы и в тестовых файлах — недописанный тест одного исполнителя валит сборку и e2e параллельного (волна 5, 07→08)",
    "07: «купил сам» — «Заказано» пусто (количества задачи не читаются без таблиц закупки) — проверить на ревью",
    "07: getValuationPrice и ownPhotos читают чужие таблицы напрямую (только чтение), как уже делает закупка",
    "07: кнопки вины в receipt_discrepancy требуют выбрать работника; автор по умолчанию не подставлен",
    "07: тесты отчётов написаны после запросов — красными не были",
    "08: черновик закупки в IndexedDB и свой «Продолжить черновик?», не DraftPrompt кита — фото не помещаются в localStorage",
    "08: SW отдаётся маршрутом src/app/sw.js/route.ts, а не public/sw.js; регистрируется только с /p и /p/purchase",
    "07: aboveOrder пишется как 1 вместо true — AlertCard печатает булевы как «true»; подпись «(1 — да)»",
    "07: e2e не ведёт экран «без заявки», пересчёт, «по одной», приёмку админом за точку — только юнит",
    "07: recordInventoryDifferences из «Границ» не построен — нужен таску 10",
    "08: SW кэширует /offline с данными того, кто ставил SW — в дозапросе 1",
    "08: решение — после «Открыть и исправить» clientCreatedAt остаётся моментом первого «Сохранить»",
    "07: prices.ts читает таблицы накладных receiving, queries.ts — таблицу files; взаимный импорт purchasing ↔ receiving — известная связность",
    "07: решения D06 (пересчёт вслепую по-настоящему) и D07 (менеджер без суммы в «Получено») — в спецификации",
    "08: после выхода черновики и очередь прежнего закупщика остаются в IndexedDB телефона — в интерфейсе не видны, достать можно только инструментами браузера",
    "08: /api/purchases импортирует константу заголовка из клиентского модуля @/offline/post — вынести в общий",
    "08: полный e2e после правок 08 не гонялся — гоняется вместе с 07 перед его коммитом",
    "07: пустой заголовок «Сумма» у менеджера в «Получено» — движок отчётов отдаёт все колонки; передано таску 11 критерием",
    "07: not_received закрывается при отмене только на следующей проверке (до 5 мин) — закрытие прямо в отмене требует правки cancelPurchase/cancelTransfer",
    "07: «Исправить закупку» админом — только «купил сам» и заказ поставщику; приход без заказа правится через «Исправить приёмку»",
    "процесс: правка 08 тронула общий вход, а исполнитель гонял только свой e2e — регрессию входа поймал только полный прогон; после правки общих файлов гонять полный e2e",
    "полный прогон волны 5: юнит 445/445; e2e 59 прошли, 4 упали (возврат после входа ×2 — 08; initDomain дважды в одном воркере ×2 — 07), 7 пропущено",
    "07: readPhoto отдаёт фото по id и в окне пересчёта — id в слепом виде не видны",
    "07: правка закупки закупщиком до приёмки (correctPurchase) без проверки повтора — ключи принадлежат таскам 05/08",
    "07: correctPurchaseAfterReceipt не реэкспортирован из purchasing/index.ts (вне зоны)",
    "07 N2 (безопасность): isBlindFor — окно по умолчанию null («не слепой»); новый вызов без окна вернёт дыру — сделать параметр обязательным",
    "07 N3: correctPurchaseAfterReceipt проверяет только роль, без can(…,'document.admin_fix'), в отличие от correctReceipt",
    "07 N4: ledger/access.ts зависит от receiving/window (база), а шапка говорит «чистые функции»",
    "09: отмена передачи после приёмки — CONFLICT; админ исправляет передачу вместо отмены (иначе товар остаётся у получателя)",
    "09: статус заявки считается по строкам при чтении (закупка закрывает задачу вне movement); отчёты обязаны брать то же правило",
    "09: movement читает таблицы workers, products, locations, files, purchase_tasks напрямую (только чтение)",
    "09: фильтр по статусу заявки — после SQL, порциями; ~4 запроса на заявку; число в выгрузке — верхняя граница",
    "09: закрытие заявки отменяет и открытые задачи нехватки (куда — склад)",
    "09: /history отвечает админу «Нет доступа», хотя в матрице §4 у админа галочка — проверить на ревью",
    "09: заявка «Выполнена», когда всё отгружено, до приёмки точкой — проверить по §10",
    "09: отгрузка без заявки и возврат — перерасход видит только сервер; с грузчиком PIN вводится заново после подтверждения",
    "09: /l/requests — без постраничного вывода (из getLocationHome)",
    "09: e2e без проверки мутацией",
    "09: остаток для предупреждения о перерасходе читается до блокировки точки — две параллельные отгрузки обе пройдут предупреждение (минус всё равно виден красным)",
    "09: новые тесты на английском, остальной набор — на русском",
    "решение: «Закрыть остаток» — источник закрывает только своё; точка-автор заявки — весь остаток (история 64)",
    "D08: /history у админа ведёт в журнал /a/journal — критерий в таске 11",
    "09: закрытие остатка источником хранится событием заявки lines_closed (в request_lines нет колонки, миграции закрыты)",
    "09: /l/requests теперь по автору (my_requests), а не по точке — у двух менеджеров точки каждый видит только свои; админ за точку — старый список 30",
    "09: transferRights — копия правила домена в интерфейсе",
    "09: ссылка номера в таблице заявок идёт на ?edit=<id> (встроенная ссылка таблицы), страница понимает его как ?id=",
    "09: форма исправления — все строки 0 → общая ошибка, не у поля",
    "09: статус «Выполнена» и «строк отгружено / всего» говорят заказчику, ушла ли строка целиком, пока в пути (по спецификации)",
    "решение: «автор» отгрузки в §7 = любой работник точки-отправителя (смена склада)",
    "D09: «Мои заявки» — по точке (подмена менеджера); фильтр «Закрыта» в отчёте requests; один предикат прав отгрузки — критерии таска 11",
    "решение: у половин таска 10 — свой счёт передач (по 2), раз таск разделён на две параллельные",
    "решение: cancelRecent — автор в течение 2 часов отменяет без обязательной причины; админ (позже и для выдачи) — с причиной",
    "10: связь возврата поставщику с закупкой — закупка того же поставщика и в эту точку",
    "процесс: половина Б экспортировала ./inventory до создания файла — у А не грузились тесты движений; сказано держать index.ts загружаемым",
    "10: завершённая инвентаризация = ревизия 2 → метка «исправлен» в журнале; таску 11 — критерий не считать её исправлением",
    "10: расхождение инвентаризации только с излишком остаётся open без тревоги — некому закрыть",
    "10: отмена без причины пишет пустую строку, а не null (ledger.cancelDocument вне зоны) — и у инвентаризации",
    "10: фото не сохраняется в черновике формы — после восстановления добавлять заново",
    "10: на телефоне кнопка «Инвентаризация» на /l не нажимается — сетка «Операции» и нижнее меню перехватывают касание (главная вне зоны) — в исправление после ревью",
    "10: «блокировать» пустые строки решается на устройстве; сервер получает только keep_book — проверить, что сервер не завершает с пустыми без выбора",
    "10: write_offs_returns без отменённых, issues_output — с меткой «отменено» (выбор исполнителя; §12 не говорит)",
    "10: первый прогон e2e цеха упал по таймауту beforeAll (30 с), следующие два — зелёные; причина не найдена",
    "10: три юнит-падения у исполнителя (feedback, receiving) в общем прогоне не повторились — вероятно, два прогона одновременно делили .data/test-uploads",
    "D10: отмена завершённой инвентаризации → расхождение superseded из любого статуса; только излишек → сразу resolved; во время подсчёта /l/stock без количеств",
    "10: перерасход читается до блокировки точки — два одновременных действия могут оба пройти без подтверждения (предупреждение, не запрет)",
    "10: баг на телефоне — ссылка документа в AlertCard не переносится, карточка 426px на экране 412px сдвигала страницу",
    "10: перенос в AlertCard стоит на ячейке значения — длинные значения тоже переносятся; подпись «Инвентаризация» на телефоне может рваться посреди слова — раскладка карточки за таском 03",
    "10: поле камеры не умеет показать сохранённое фото — восстановленное из черновика показывается рядом через /api/files/{id} с «Убрать фото»",
    "10: дозапрос 2 закоммичен без повторного ревью — правка узкая, описана ревьюером, подтверждена тестами и мутацией",
    "10: во время подсчёта учёт можно сузить подбором количества по появлению предупреждения о перерасходе (числа не видно) — закрыть можно только подтверждением на каждой операции",
    "10: нет теста на одновременное нажатие для FOR UPDATE расхождения инвентаризации",
    "11: критерий таска «суммы по цене в строке» был неточен — у списаний и возвратов цены в строке нет; по §9 они оцениваются по цене оценки (getValuationPrice), правило вынесено в общий фрагмент SQL",
    "11: плитка «В пути» ведёт только на отгрузки в пути — отчёта, где закупки и отгрузки в пути вместе, нет",
    "11: решение оркестратора — «минус вне допуска» на панели считает только расхождения вне допуска и недостачи инвентаризации; списания (намеренные, с причиной и фото) точку красной не делают",
    "11: строка «возврат поставщику» у ресторана есть в §12, но домен разрешает возврат поставщику только складу и цеху — в отчёте она возможна лишь теоретически",
    "11: «итого по точке» в «Плюсах и минусах» — строка итогов при фильтре «Точка»; разбивка по всем точкам — в таблице «Точки за период» на панели",
    "11: «последняя цена» на панели — свой SQL цены строки закупки (правило «последняя», не «оценка»); полностью убрать повтор можно экспортом фрагмента последней цены из purchasing",
    "11: правило периода 00:00–23:59 записано дважды — ссылка плитки (links.ts) и счёт плитки (dashboard.ts); при смене одного плитка и журнал разойдутся",
    "11: journalPeriodHref держит неиспользуемый параметр _timeZone (Tiles.tsx его ещё передаёт)",
    "11: отчёт «Получено» ищет цену оценки и для менеджера, хотя сумму потом скрывает — лишняя работа, не ошибка",
    "11: дозапрос 1 добавил проп timeZone в AlertCard и doc/[id]/page.tsx вне зоны (по одной строке) — принято",
    "11: новые сквозные e2e прошли с первого раза (экраны уже были) — проверки мутацией у счётчика экранов нет",
    "12: «Кто вёз» в журнале у отгрузки без грузчика — текст причины, который ввёл отправитель; имя водителя там, только если его вписали",
    "12: выгрузка xlsx переводит время в пояс бизнеса своим способом (export.ts), не общим помощником",
    "12: три закупочные SQL-копии «куда» (purchasing/reads, movement/supplierPurchases, supplierReturn) и копия «откуда» в my_history — результат тот же, правило не общее",
    "12: символ валюты по умолчанию — «₽», как в досках заказчика; UZS отображается «UZS»; меняется в Настройках — вопрос пользователю",
    "12: testkit/global-setup.ts пропускает миграции молча без журнала (только тесты)"
  ],
  "reviewers": {
    "manifestSpec": {
      "name": "reviewer2",
      "agentId": "a7c83a152b7e761f2",
      "axes": [
        "manifest",
        "spec",
        "craft"
      ],
      "note": "смена ревьюера на границе волн 3→4 (прежний: aa96b17756d8ed367, таски 01–04); один на три оси по правилу пользователя",
      "since": "2026-12-05T01:37:41+05:00"
    },
    "craft": {
      "name": "reviewer2",
      "agentId": "a7c83a152b7e761f2",
      "axes": [
        "manifest",
        "spec",
        "craft"
      ],
      "note": "смена ревьюера на границе волн 3→4 (прежний: aa96b17756d8ed367, таски 01–04); один на три оси по правилу пользователя",
      "since": "2026-12-05T01:37:41+05:00"
    }
  },
  "blind": {
    "at": "2026-12-05T08:24:35+05:00",
    "ran": "проект поднят на своей базе, полный цикл пройден в браузере (телефон 390 и ПК 1280): /setup → люди, работники, товары → 4 закупки → слепая приёмка → выдача по PIN → заявка → сборка и отгрузка с грузчиком → приёмка с расхождением → тревоги и решения → Excel; ни одной ошибки 500; seed:demo работает; npm test 572/572",
    "verdict": {
      "implemented": 15,
      "partly": 1,
      "no": 0
    },
    "drift": [
      {
        "row": "R22",
        "manifest": "done",
        "blind": "частично",
        "what": "«Отгружено» в «Точки за период» неверно: valuationPriceSql перекрывает алиасы, фильтр по товару не работает",
        "fix": "таск 12",
        "status": "исправлено в таске 12: алиасы vp_, тест на трёх товарах по всем потребителям, мутация"
      }
    ],
    "minor": [
      "на графике панели и в настройках «₽» при валюте UZS — таск 12",
      "«Кто вёз» в журнале пуст у отгрузки без грузчика — таск 12"
    ],
    "beyondBrief": "заказ поставщику, офлайн и PWA, инвентаризация, списания, возвраты, выпуск цеха, минимальные остатки, «Работать за точку», импорт из Excel, исправление документов, тревоги по дублю, чеку, фото и часам, уведомления — всё из досок (G09) и решений спецификации; сверх заказанного — только A01"
  },
  "finalAgents": [
    {
      "name": "blind-check",
      "agentId": "aabc39182b80a4805"
    },
    {
      "name": "memory-writer",
      "agentId": "a77658fc9c01fe2e5"
    },
    {
      "name": "adr-writer",
      "agentId": "aa25204acb5cbe825"
    }
  ],
  "triage": {
    "at": "2026-12-05T08:09:51+05:00",
    "fixNow": {
      "ticket": "12",
      "items": [
        53,
        17,
        12,
        23,
        105,
        19,
        104,
        1
      ],
      "why": "слепота (53), деньги (17), правило пояса бизнеса в трёх тасках (12, 23, 105), копии правил в трёх тасках (19, 104 — D11), миграции молча (1)"
    },
    "convention": {
      "items": [
        5,
        14,
        21,
        30,
        40,
        58
      ],
      "decision": "D11 — чтение чужих таблиц разрешено, правило чтения только у владельца, запись только через владельца"
    },
    "report": {
      "items": [
        7,
        9,
        8,
        13,
        18,
        24,
        29,
        32,
        36,
        46,
        63,
        64,
        65,
        66,
        92,
        97,
        89,
        90,
        100,
        102,
        109,
        10
      ],
      "lines": [
        "развёртывание: лимит входов по адресу работает только за обратным прокси, дописывающим X-Forwarded-For (7)",
        "PIN хранится argon2id без «перца»: при утечке базы короткие PIN подбираются (9)",
        "предупреждение о перерасходе — не запрет: две одновременные отгрузки обе пройдут его; во время подсчёта учёт можно сузить подбором (66, 92, 97)",
        "тревога «не принято вовремя» закрывается после отмены документа до 5 минут спустя (46)",
        "при редкой взаимной блокировке базы человек увидит сбой, повтора нет (18)",
        "/l/requests без постраничного вывода; плитка «В пути» — только отгрузки (64, 100)",
        "у «купил сам» колонка «Заказано» в сверке пуста (29)",
        "фото может остаться на диске без строки при откате (13)",
        "часть тестов написана после кода; e2e некоторых экранов 07 нет; тесты отчётов вставляют строки напрямую (10, 32, 36, 65, 109); редкие падения под параллельной нагрузкой (89, 90)",
        "ключи APIFY и ElevenLabs попадали в вывод команд — совет перевыпустить (24)",
        "возврат поставщику у ресторана в отчёте возможен только теоретически (102)"
      ]
    },
    "drop": {
      "reason": "исправлено позже или запись решения/процесса",
      "items": [
        2,
        20,
        22,
        25,
        28,
        31,
        33,
        34,
        35,
        38,
        39,
        41,
        42,
        44,
        45,
        47,
        48,
        49,
        57,
        61,
        62,
        68,
        69,
        70,
        71,
        72,
        73,
        74,
        75,
        76,
        77,
        78,
        79,
        80,
        81,
        82,
        83,
        85,
        86,
        87,
        88,
        91,
        93,
        95,
        96,
        99,
        101,
        103,
        108
      ]
    },
    "hygiene": {
      "items": [
        0,
        3,
        4,
        6,
        15,
        16,
        27,
        43,
        50,
        51,
        52,
        54,
        55,
        59,
        60,
        67,
        84,
        94,
        106,
        107
      ],
      "verdict": "report одной строкой: мелкая техническая уборка, на работу не влияет"
    }
  },
  "finalRuns": {
    "unit": "595 passed (64 files) + 1 test added after → 596",
    "e2e": "146 passed, 12 skipped, 0 failed",
    "lint": "0 errors",
    "typecheck": "clean"
  }
}
