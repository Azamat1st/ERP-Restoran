# Бриф заказчика: описание его системы БАХОР ERP (слово в слово)

Получено 2026-12-06 от владельца сети. Текст подготовил ChatGPT/Codex для передачи «партнёру».
Репозиторий https://github.com/BahorERP/Bahor-ERP нашему аккаунту GitHub недоступен (приватный);
большая часть описанной работы, по словам самого текста, лежит только в локальной копии заказчика.

---

Bahor ERP bo‘yicha repo, ish jarayonlari va lokal o‘zgarishlarni bitta promptga jamladim. Quyidagi blokni to‘liq nusxalab partneringizga yuborishingiz yoki uning ChatGPT/Codex suhbatiga qo‘yishingiz mumkin.

```text
Men sherigimga БАХОР ERP loyihasini to‘liq topshiryapman. Quyidagi ma’lumotlarni kontekst sifatida ol. Maqsadimiz — tizim nima ish qilishini, kim qaysi bo‘limda ishlashini va kod bo‘yicha qayergacha kelganimizni tushunib, shu joyidan davom etish. Javobni o‘zbekcha ber, interfeysdagi ruscha nomlarni asl holida saqla.

1. LOYIHA NIMA UCHUN KERAK

БАХОР ERP restoranlar va «Маркет»ning kunlik tushumi, xarajati, kassasi, bank hisoblari, ish haqi, xaridi, ombori, yetkazib beruvchilarga qarzi va ishlab chiqarishini yuritadigan ichki tizim.

Restoranlar — «Варшавское Шоссе», «Симферопольское Шоссе», «Домодедово», «Ясенки» va «Лобачево». Oltinchi loyiha — «Маркет». Umumiy ish bo‘limlari — «Основной склад», xaridlar, go‘sht sexi («Мясной цех»), ishlab chiqarish sexi («Производственный цех») va moliya. «САЛОМ» o‘z bazasi va kabinetiga ega alohida restoran.

2. KIM QAYERDA ISHLAYDI

- Egasi tarmoq bo‘yicha hisobotlar, hisoblar, pul o‘tkazmalari, xaridlar, omborlar, ish haqi, ta’sischilar hisob-kitobi va kirish huquqlarini boshqaradi.
- Filial boshqaruvchisi /my-project orqali o‘z loyihasining kunlik hisobotini, kassa tekshiruvini, tabelini, avanslarini, buyurtmalarini, qabulini va yetkazib beruvchilar bilan hisob-kitobini yuritadi.
- «Закупщик» o‘ziga biriktirilgan buyurtmalarni, nakladnoylarni, yetkazib berish holatini va xaridga berilgan pulni ko‘radi. Egasi tarmoq xaridlarini /buyer orqali ko‘radi.
- Go‘sht sexi qabulchisi kiruvchi xomashyo yetkazmalarini qabul qiladi. «Бухгалтер · выписки ИП» roli tayinlangan ИП va bank hisoblari doirasida ishlaydi.
- Kirish /login orqali. Egasi /access bo‘limida 48 soatlik taklifnoma beradi, parolni tiklashni boshlaydi yoki huquqni bekor qiladi.

3. KUNLIK HISOBOT VA MOLIYA

- Restoran hisobotida naqd, karta va yetkazib berish tushumi, xarajatlar, kassa va bank harakatlari yuritiladi. Kunlik hisobot «День» va «Ночь» smenalari bo‘yicha ham to‘ldiriladi. Kassa tekshiruvida hisobdagi summa bilan sanalgan naqd pul solishtiriladi.
- «Маркет» kunlik jami naqd va karta tushumini kiritadi. Tovar qoldig‘i kirim, ko‘chirish, hisobdan chiqarish va reviziya orqali yuritiladi. Tokchadagi haqiqiy sonni reviziya tasdiqlaydi. Tovar kesimida sotuv bo‘lmagani uchun reviziya farqi sotuvni ham, yo‘qotishni ham o‘z ichiga olishi mumkin.
- Savdo tushumi, hisobga pul kirimi, xarajat va hisobdan pul chiqimi alohida ko‘rsatkichlar. Kassadan bankka yoki xaridchiga pul berish ichki o‘tkazma sifatida yuritiladi. Yetkazib beruvchiga to‘lov qarzni va tegishli hisobdagi pulni kamaytiradi. Ta’sischiga foyda taqsimoti bo‘yicha to‘lov pul chiqimi sifatida aks etadi. Har bir operatsiya yig‘indiga bir marta kirishi kerak.
- Ish haqi bo‘limida xodim, tabel, stavka, hisoblangan oylik, avans, to‘lov va ish haqi soliqlari yuritiladi. Moliya oyi va ish haqi oyini yopish, o‘zgarishlar tarixini ko‘rish imkoniyatlari bor.
- Ta’sischilar uchun reja–fakt, to‘lovlar kalendari, foyda taqsimoti va haqiqiy to‘lovlar yuritiladi. Filial tanlanganda tarmoq to‘lovlari «Общесетевые» bo‘limida ko‘rinadi. Filialning pul prognozi o‘sha filialning mablag‘i va to‘lovlaridan hisoblanadi.

4. XARID, OMBOR VA САЛОМ

- Ish tartibi — ombor buyurtma yaratadi → egasi xaridchini tayinlaydi → xaridchi nakladnoyni topshiradi → ombor fakt bo‘yicha qabul qiladi → egasi yetkazib beruvchiga to‘lovni tegishli nakladnoy va pul berilishiga bog‘laydi.
- Ombor faqat haqiqatda qabul qilingan miqdorni kirim qiladi. Masalan, 100 kg so‘ralib, 60 kg xarid qilingan va 58 kg qabul qilingan bo‘lsa, 58 kg kirim bo‘ladi va 42 kg xarid qilish qoladi. Qabuldagi farq sabab bilan yoziladi.
- Xaridchiga berilgan pul «подотчёт» sifatida yuritiladi. To‘lov ham, qaytarilgan pul ham qaysi berilishdan ekaniga bog‘lanadi. Qaytarilgan pul asl hisobga yoziladi.
- Go‘sht sexi xomashyo qabuli, bo‘laklash, partiya, tannarx, jo‘natma va restoran tomonidan fakt bo‘yicha qabulni yuritadi. Ishlab chiqarish sexi non, somsa va yarim tayyor mahsulotlar bilan ishlaydigan boshqa bo‘lim.
- «САЛОМ»ga «Основной склад» yoki «Маркет»dan tasdiqlangan xarid narxida pulli yetkazma qilinadi. БАХОР JSON nakladnoy beradi, САЛОМ uni yuklab, fakt miqdorini qabul qiladi va qarzni ochadi. Qabul va to‘lov tasdiqlari fayl orqali almashiladi. БАХОР hisobiga pul kirimi mablag‘ haqiqatda kelganda yoziladi.

5. HOZIRGI ISHCHI NUSXADAGI O‘ZGARISHLAR

- Xaridlar jurnali serverdan 12 tadan yuklanadi. Sana, ombor, holat, mahsulot, yetkazib beruvchi va nakladnoy raqami bo‘yicha qidiruv bor. Xaridchi o‘z nakladnoylarini ko‘radi. Nakladnoyda jami summa, to‘langan summa, qoldiq va kerak bo‘lsa «Требуется сверка» holati ko‘rinadi.
- Omborga mahsulot kerak bo‘lgan sana, yetkazib beruvchi tasdiqlagan sana va nakladnoyning to‘lov muddati alohida maydonlar. Kechikish sababi yozilishi mumkin. Nakladnoyni kiritishda avvalgi narx shu mahsulot, ombor va xarid sanasi bo‘yicha olinadi. Nakladnoyni jadvaldan qo‘yish yoki sozlangan Yandex OCR orqali o‘qish mumkin, keyin foydalanuvchi satrlarni tasdiqlaydi.
- Bank bo‘limida XLSX, CSV yoki TSV vypiska yuklanadi. Yangi chiqimlar filial va xarajat moddalariga biriktiriladi. Oldin kiritilgan operatsiya «Уже учтён в ERP» deb belgilanadi, shunda u yig‘indiga bir marta tushadi. Kirimlar kunlik hisobotdagi ekvayring bilan solishtiriladi.
- Kunlik hisobotga smena bo‘yicha Z-hisobot va xarajat satriga chek biriktiriladi. JPG, PNG va PDF qabul qilinadi. Tekshiruv holati, izoh va o‘zgarishlar tarixi yoziladi.
- Go‘sht sexida jo‘natish, qabul va qaytarish sanalari bo‘yicha hisob, fakt qabulning aniq tannarxi va yopilgan oy himoyasi ishlangan.
- /production bo‘limida retsept, xomashyo kirimi, partiya chiqarish, filialga jo‘natish, hisobdan chiqarish, qoldiq va tannarx yuritiladi. Hisobotga ishlab chiqarish qiymati va filialga topshirilgan mahsulotlar ham qo‘shiladi.
- Davriy hisobot filiallar va tarmoq bo‘yicha tushum, xarajat, pul kirimi va chiqimi, xarid hajmi hamda topshirilgan, chala va yetishmayotgan kunlik hisobotlarni ko‘rsatadi. Aylanma — kirim + chiqim, sof pul harakati — kirim − chiqim. previous_week avvalgi to‘liq dushanba–yakshanbani, previous_month avvalgi kalendar oyini oladi. Haftalik va oylik hisobot /api/period-report va bahor_period_report orqali olinadi.

6. KOD, VERSIYA VA TEKSHIRUV

- Repo https://github.com/BahorERP/Bahor-ERP
- Branch founder-calendar-network-payments. Lokal HEAD 800bd9c. Shu commit filial kalendarida «Общесетевые» to‘lovlarini ko‘rsatadi.
- Yuqoridagi yangi ishlarning katta qismi lokal nusxada. 100 ta kuzatilayotgan fayl o‘zgargan va 50 ta yangi fayl Git kuzatuviga olinmagan. Joriy ishni kod bilan davom ettirish uchun shu lokal nusxa kerak.
- Stek — Next.js 16.3.4 App Router, React 19.2.6, TypeScript, PostgreSQL 17, Drizzle va Docker Compose. Lokal ishlash uchun Node.js 24 va pnpm 11.25.0. Asosiy kataloglar app/ — interfeys va API, lib/ — biznes qoidalari, db/ — bazaga yozish va o‘qish, postgres/ — SQL migratsiyalari.
- Pul qiymatlari butun kopeykada saqlanadi, rublga o‘tkazish uchun 100 ga bo‘linadi. Tovar miqdori birlikning mingdan bir qismida saqlanadi, ko‘rsatish uchun 1000 ga bo‘linadi. Hisobot sanalari Europe/Moscow bo‘yicha.
- Xarid va nakladnoydan boshlash uchun app/purchases.tsx, app/invoice-draft.tsx, app/personal-purchase-history.tsx, db/purchase-history.ts va lib/purchase-settlement.ts`ni ko‘r. Davriy hisobot uchun `lib/period-finance-report.ts, db/period-finance-report.ts, app/api/period-report/route.ts va `app/mcp/route.ts`ni ko‘r.
- Lokal migratsiyalar 0034`–`0043 ish haqi oyi, bank, yetkazish rejasi, xarid tarixi, to‘lov muddati, sexdagi qabul va qaytarish, hisobot fayllari va ishlab chiqarishni qamrab oladi. docs/architecture-er-roles.md diagrammalari `0015`gacha yozilgan. Joriy sxemani `postgres/`dagi migratsiyalardan tekshir.
- O‘rnatish va sozlash README.md va `.env.example`da. Xarid jarayoni `BUYER-PILOT.md`da, Маркет hisobi `MARKET-SIMPLE.md`da, САЛОМ almashinuvi `SALOM.md`da. Telegram bildirishnomalari va shifrlangan kadrlar arxivi sozlamaga bog‘liq.
- Lokal tekshiruvda TypeScript o‘tdi. 53 ta test fayli o‘tdi, shundan kadrlar arxivi testi localhost ruxsati bilan alohida qayta ishga tushirildi. ESLint 0 xato va 16 ogohlantirish berdi.
- Kod o‘zgartirishdan oldin AGENTS.md va `node_modules/next/dist/docs/`dagi tegishli qo‘llanmani o‘qi.

Avval sherigimga loyihani oddiy tilda tushuntir. Keyin u qaysi bo‘limga kirib, qanday ishni bajarishini va kodni davom ettirish uchun qayerdan boshlashini ko‘rsat. Haqiqiy tushum, balans, qarz va ish haqi summalarini tegishli ERP hisobotidan, ishlab turgan server versiyasini esa deploy ma’lumotidan tasdiqla. Ma’lumot yetishsa qaysi hisobot, davr yoki fayl kerakligini aniq ayt.
```
