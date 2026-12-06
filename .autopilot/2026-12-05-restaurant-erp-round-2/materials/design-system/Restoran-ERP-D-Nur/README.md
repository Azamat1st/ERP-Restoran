# Restoran ERP — D · Nur dizayn sistemasi

Qorong‘i yashil yon panel va yumshoq nur, ichida yorug‘ ish maydoni. Asosiy raqam qora kartochkada, yashil ustunlar o‘sishni, qizil ustunlar pasayishni ko‘rsatadi.

## Paket ichida

| Fayl | Nima uchun |
|---|---|
| `components.html` | Brauzerda oching: barcha komponentlar jonli ko‘rinishda |
| `tokens.css` | CSS o‘zgaruvchilari: ranglar, shrift, burchaklar, bo‘shliqlar |
| `components.css` | Tayyor klasslar: `.btn`, `.card`, `.nav-item`, `.tag`, `.chart`… |
| `tokens.json` | Xuddi shu tokenlar JSON formatida (Figma Tokens, Style Dictionary uchun) |
| `tailwind.config.js` | Tailwind ishlatsangiz — tayyor ranglar va o‘lchamlar |

Ulash tartibi: avval `tokens.css`, keyin `components.css`.

## Ranglar

**Qorong‘i qism (yon panel)**
- Tun `#0A120D` — sahifa foni
- Panel `#0F1A13` — qora kartochka
- Tanlov tugmasi `#1B2820`
- Matn: oq `#FFFFFF`, menyu `#C9D6CD`, izoh `#A9BBAF`, yorliq `#8FA597`

**Yorug‘ qism (ish maydoni)**
- Sirt `#F3F5F2` — ish maydoni foni
- Oq `#FFFFFF` — kartochkalar
- Qora `#0E1511` — asosiy tugma, «hozir» ustuni, tooltip, matn
- Ikkinchi matn `#5D6B63`

**Aksentlar**
- Yashil `#3FAE55` — ustunlar, belgilar, progress. Matn uchun yorug‘ fonda `#23803A`, qorong‘i fonda `#7EDC8E`
- Yalpiz `#DCEBD9` / matni `#1F6B33`
- Shaftoli `#F7EBDC` / matni `#8A5A22` — taom bo‘limi teglari
- Qizil `#D9473F` (ustun) / `#C2362F` (matn) — faqat pasayish uchun

## Shrift — Plus Jakarta Sans

| Rol | O‘lcham · qalinlik |
|---|---|
| Katta raqam | 56 · 300 (yupqa) |
| KPI raqami | 32 · 500 |
| Sahifa sarlavhasi | 32 · 600 |
| Kartochka sarlavhasi | 20 · 500 |
| Matn | 15 · 500 |
| Izoh | 13 · 400 |
| Yorliq | 12 · 600, KATTA HARF, 0.08em |

## O‘lchamlar

- Burchaklar: ish maydoni 28, kartochka 24, tugma 14, tanlov tugmasi 10, teg 8
- Tugma va qidiruv balandligi 46 px, menyu bandi 50 px, ikonka aylanasi 34 px
- Bo‘shliq qadami 4 px: 4 · 8 · 12 · 16 · 20 · 24 · 28 · 32

## Qoidalar

1. **Bitta qora kartochka.** Har ekranda eng muhim raqam (masalan, bugungi tushum) qora kartochkada. Qolganlari oq.
2. **Yashil = yaxshi, qizil = pasayish.** Yashilni bezak uchun ishlatmang.
3. **Asosiy tugma qora.** Yashil tugma faqat tasdiqlash uchun.
4. **Nur yumshoq bo‘ladi.** Nur chiziq yoki to‘g‘ri yo‘l bo‘lib emas, uzun, dumaloq, yoyilgan dog‘lar bo‘lib tushadi va yashildan sariq-yashil va zangori tusga o‘tadi (`.glow` + `.glow__blob--green/lime/teal`). Faqat qorong‘i fonda ishlatiladi.
5. **Kontrast.** Matn kamida 4.5:1. Och fonda och yashil matn ishlatmang, `--color-green-text` ni ishlating.
6. **Sensorli ekran.** Bosiladigan joy kamida 44 px.

## Ikonkalar

Chiziqli SVG, 24×24, `stroke-width` 1.9, `currentColor`. Namunalar `components.html` ichida.
