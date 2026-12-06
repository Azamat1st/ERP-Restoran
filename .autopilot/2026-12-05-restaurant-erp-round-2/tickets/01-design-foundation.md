# 01 — Основа дизайна D·Nur

**Требования:** R12, R13, R17i
**Blocked by:** —
**Зона:** `src/app/globals.css` · `src/app/layout.tsx` · src/ui/kit/ (только Icon и tone) · package.json (одна установка)
**Волна:** 1 (параллельно: 02)
**Таски спецификации:** U-T1
**Status:** ready

## Что должно заработать

ERP получает палитру, шрифты, радиусы и отступы D·Nur как токены Tailwind 4 рядом со старой палитрой: экраны первого круга не ломаются, а новые собираются только из токенов. Кириллица идёт шрифтом Manrope, латиница и цифры — Plus Jakarta Sans, без Arial. Появляются линейные иконки (`Icon` поверх `lucide-react`) и `tone` — один способ сказать «рост / падение / нейтрально». Тест запрещённых классов ловит `#hex`, `gray-*`, `rounded-xl`, `[NNpx]` и подобное; старые экраны пока в его явном списке исключений.

## Из брифа, дословно

> «ERP ni dizaynini zagruzkadagi zip dan Restoran-ERP-D-Nur-dizayn-sistema.zip shu sistema boyicha qur»
> «xodimlar bizning ERP ni kopincha telefonda ishlatadi shu uchun telefonda maximal oson dizayn bolish kerak»

## Разделы спецификации

Истории U-1 – U-4; U.3.1, U.3.2 (токены), U.3.9, U.3.10; О4, О5; `materials/design-system/` (живой образец `components.html`), `materials/design-rules.md`. Правила проекта и границы — `interfaces.md`.

## Критерии приёмки

- [ ] Первым шагом — установка `lucide-react`, `qrcode`, `@types/qrcode` одной командой; время установки — в отчёте таска.
- [ ] `@theme` даёт цвета, радиусы (карточка 24, контрол 14), высоты (контрол 46, пункт меню 50), отступы и шрифты D·Nur; старая палитра живёт рядом, экраны первого круга выглядят не хуже прежнего.
- [ ] На ru и uz кириллица — Manrope, латиница и цифры — Plus Jakarta Sans (next/font, у Jakarta `adjustFontFallback: false`); Arial нигде не появляется.
- [ ] `Icon` и `tone` — единственный путь к иконкам и цвету роста / падения; красный — только падение и отказ.
- [ ] Тест запрещённых классов зелёный; список исключений — явный, по файлам; следующие таски его сокращают.
- [ ] `lint`, `typecheck`, `build` зелёные; полный e2e первого круга зелёный (корневой layout — общий файл).
- [ ] Истории из «Разделов спецификации» проходят свою «Приёмку» из `spec.md` (колонка «Приёмка»).
- [ ] `lint`, `typecheck` зелёные; тесты таска — на своей базе `erp_t01_test`; новые тексты — ru и uz.
