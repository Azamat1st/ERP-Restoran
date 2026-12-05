# Навыки по дизайну и удобству с GitHub

По дополнению пользователя 2026-12-05: «ispolzuy skilli po dizaynu i user friendly iz github».
Установлены в `~/.claude/skills/` (удалить — просто папкой). Скрипты не запускались, читались тексты и CSV.

| Навык | Откуда | Коммит | Лицензия | Зачем в этом круге |
|---|---|---|---|---|
| `web-design-guidelines` | github.com/vercel-labs/agent-skills | 5a37a63 | — (правила: vercel-labs/web-interface-guidelines) | правила веб-интерфейса: доступность, формы, касание; ревью экранов |
| `writing-guidelines` | github.com/vercel-labs/agent-skills (+ `references/command.md` скачан с vercel-labs/writing-guidelines@main 2026-12-05) | 5a37a63 | — | подписи и тексты интерфейса (R14) |
| `ux-heuristics` | github.com/wondelai/skills | 436074a | MIT | Krug «Don't Make Me Think» + 10 эвристик Нильсена: «каждая кнопка понятна» (R04, R05, R11) |
| `refactoring-ui` | github.com/wondelai/skills | 436074a | MIT | иерархия, отступы, цвет при переносе дизайн-системы (R12) |
| `ui-ux-pro-max` | github.com/nextlevelbuilder/ui-ux-pro-max-skill | d13dcbe | MIT | 141 UX-правило, мобильный интерфейс, графики (стиль не выбирается — задан D·Nur) |
| `frontend-design` | github.com/anthropics/skills (уже был установлен как `anthropic-skills:frontend-design`) | c82f95b | см. LICENSE.txt | общая планка качества фронтенда |

Сведено в один проверяемый свод: `materials/design-rules.md`.
