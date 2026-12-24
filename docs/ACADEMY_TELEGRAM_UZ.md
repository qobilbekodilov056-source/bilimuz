# BilimUZ Academy Telegram — V1

## Arxitektura

- Cloudflare D1 yagona asosiy ma’lumot manbai. Mavjud `groupLadder` ikkala guruhni birlashtiradi, `lesson_points` XP jurnaliga viktorina natijasi idempotent yoziladi. Ota-ona botining webhooki va credentiallari o‘zgarmaydi.
- Alohida Supabase Free Edge Function (`academy-bot`) Telegram webhookini va cron ishlarini yuritadi. Supabase bazasida faqat xabar/jadval holati, cursor va post identifikatorlari bor. Bolalarning to‘lovlari, ismlari, o‘quvchi kodlari, javoblari yoki XP yozuvlari ko‘chirilmaydi.
- Bot shaxsiy xabarda bog‘langan o‘quvchiga vazifa, to‘lov, taxallus va reytingdagi o‘rin beradi. Guruhga faqat umumiy to‘lov sonlari va barcha guruh o‘quvchilarining taxallusli reytingi chiqadi. `/admin_payments` faqat sozlangan admin Telegram ID uchun, shaxsiy chatda. Bot to‘lovlar holatini o‘zgartirmaydi.
- Bog‘lash BilimUZ o‘quvchi kabinetidan 5 daqiqalik tasodifiy bir martalik kod bilan; D1 da kodning faqat SHA-256 hashi. Har bir student va Telegram foydalanuvchiga bitta link. Bot akkauntni guruh a’zosi ekanini tekshiradi. Sayt va botdan uzish mumkin.
- Savollar faqat o‘qituvchi tomonidan amaliy/duel banki uchun tasdiqlangan, versiyasi mos va faol imtihonda ishlatilmagan savollar. Har kuni 4 ta snapshot, 08:00/11:00/14:00/17:00 (Toshkent), 18:00 takrorlash (19:00 dars uchun), har to‘g‘ri yangi savol +10 XP, takrorlash +5 XP. Kunlik va takrorlash javoblari alohida, har bir fazada bir marta. Variantlar guruhda aralash, javob kaliti tarqatilmaydi. D1 serveri to‘g‘ri javobni tekshiradi, botga XP qiymatini tanlashga ruxsat yo‘q. To‘rtta xavfsiz savol yetmasa savol yuborilmaydi; o‘qituvchi bankni to‘ldirishi kerak.
- Guruh vazifalari 15 daqiqalik tekshiruvda yangi/o‘zgarganida yuboriladi. Individual topshiriqlar kanalda oshkor qilinmaydi. Tugma student kabinetidagi tegishli topshiriqni ochadi. BilimUZdagi login va guruh scope himoyasi ishlaydi. Muhim: hozirgi V1 topshiriqni Telegram ichida Mini App emas, BilimUZ saytida bajaradi.
- Reyting har bir kunlik savol vaqtida va takrorlash yakunida bitta pinlangan postda yangilanadi. To‘lov umumiy xabari 10:00. DM ma’lumotlari talab bo‘yicha. Bot timezone `Asia/Tashkent` bilan ishlaydi.
- `ACADEMY_BOT_USERNAME` va secret sozlanmasa kabinetdagi bot kartasi yashiriladi. Reklamalar yoki spam yo‘q. Combot qoidalariga yangi botni admin istisnosi sifatida kiritish lozim.

## Sozlamalar va xavfsiz deploy tartibi

1. Avval test/staging branchni tekshiring, mavjud D1 zaxirasini oling; asosiy saytda 0060 faqat qo‘shuvchi migratsiya. Mavjud ota-ona botiga tegmang.
2. `qobilbekodilov056@gmail.com` Supabase hisobida alohida **Free** project yarating. `supabase/academy/schema.sql`ni SQL Editor orqali qo‘llang. RLS va `anon`/`authenticated` uchun revoke saqlansin. Public repo ichiga hech qanday token/secret yoki real student ma’lumotlarini yozmang.
3. BotFatherda **yangi** Academy bot yarating va tokenni Supabase Edge Function secret sifatida kiriting; bu token mavjud ota-ona botinikidan farq qilishi shart. Admin Telegram ID ni haqiqiy admin akkauntidan tasdiqlang. Vazifalar, Reyting, Savollar, To‘lovlar topiclarini yarating, IDlarini tekshiring. Botni faqat kerakli xabar yuborish va pin huquqlari bilan admin qiling. Combot yangi bot xabarlarini o‘chirmasin.
4. Cloudflare Worker uchun maxfiy `ACADEMY_BRIDGE_SECRET` (32+ tasodifiy belgilar) va `ACADEMY_TENANT_ID`, `ACADEMY_BOT_USERNAME`, `ACADEMY_REVIEW_HOUR` (18–22, sinf boshlanishidan bir soat oldin) secret/vars kiriting. Tenant ID tasdiqlangan akademiyaga tegishli bo‘lsin. Productionni faqat haqiqiy testdan o‘tgach deploy qiling; oldingi server ishlashini tekshiring.
5. Supabase secrets: `ACADEMY_TELEGRAM_TOKEN`, `ACADEMY_TELEGRAM_WEBHOOK_SECRET` (32+ belgilar A-Za-z0-9_-), `ACADEMY_CRON_SECRET` (32+), `ACADEMY_BRIDGE_SECRET` (Worker bilan bir xil), `BILIMUZ_ORIGIN=https://bilimuz.dpdns.org`, `ACADEMY_CHAT_ID`, `ACADEMY_ASSIGNMENTS_TOPIC`, `ACADEMY_RANKING_TOPIC`, `ACADEMY_QUESTIONS_TOPIC`, `ACADEMY_PAYMENTS_TOPIC`, `ACADEMY_REVIEW_HOUR`, `ACADEMY_ADMIN_TELEGRAM_ID`. Supabase standart `SUPABASE_URL` va `SUPABASE_SERVICE_ROLE_KEY` avtomatik mavjud. Function endpoint ochiq bo‘lsa ham webhook va cron maxfiy sarlavhalar bilan tekshiriladi; JWTni o‘chirish faqat shu function uchun.
6. Supabase CLI yoki Dashboarddan `academy-bot` functionni deploy (verify_jwt false). `GET .../academy-bot/health` konfiguratsiyalanganini tekshiring, `POST .../academy-bot/cron` secretsiz 403 bo‘lishi shart. Vaultga `academy_function_url` (functionning to‘liq URL, oxirida `/academy-bot`), `academy_cron_token` (cron secret) yozing. `supabase/academy/cron.sql`ni ishlating. Telegram `setWebhook`ni **yangi bot** tokeni bilan, URL `.../academy-bot/webhook` va webhook secret bilan sozlang; `getWebhookInfo`ni tekshiring.
7. Sinov: ikki student va bitta begona tenant (test ma’lumotlari), bir martalik token, qarzdorlik shaxsiy, umumiy reyting taxallusli, savol +10 XP va takroriy javobda nol qo‘shimcha XP, botda `/unlink`, website vazifa va XP readback, serverda eski test/ota-ona kabineti ishlashi. Cronni avval test guruhida tekshiring, keyin asli guruhga ulang.

## Lokal tekshiruv

`npm ci`, `npm run typecheck`, `npm run build:api`, `npx vitest run tests/academy-telegram.test.mjs tests/academy-bot-logic.test.ts`, `python -m pytest -q tests/test_migration.py`.

## V1 chegaralari va keyingi bosqich

- To‘lovlar faqat mavjud D1dan o‘qiladi, individual moliyaviy ma’lumot guruhda berilmaydi. Ulanish uchun rozilik va o‘quvchi kabineti sessiyasi zarur.
- Xatoga uchragan Telegram send holati `academy_bot_state`da tekshiruv uchun qoladi; noaniq yuborish avtomatik takrorlanmaydi. Tugallanmagan xabarni admin server holatidan tekshiradi. Scheduler server kvotasi chegarasida ishlaydi; har soat 4 trigger (oyiga ~2880). Asosiy savollar banki va reyting DB sarfini monitoring qilish kerak.
- Mini App, o‘qituvchi uchun to‘liq web bot admin paneli, rasmli savollar va individual xatolar bo‘yicha tavsiya V2; mavjud BilimUZ o‘qituvchi kabineti V1 sozlash va vazifalar uchun ishlatiladi.

### Muqobil maxfiy sozlama (Vault)

Agar Supabase Dashboard brauzeri ishlamasa, yangi projectning Vault xizmatidan foydalanish mumkin. `supabase/academy/vault.sql` faqat `service_role` uchun bitta nomli config JSONni qaytaruvchi RPC yaratadi; `anon`/`authenticated` ijrosi taqiqlangan. Secret qiymatini GitHubga yubormang. `index.ts` avval Edge Function env sozlamalarini, bo'lmasa shu Vault RPCni o'qiydi va 120 soniya keshda saqlaydi. Cron uchun `cron-vault.sql` qo'llanadi. Jonli sayt va webhook sinovi o'tmaguncha Cronni yoqmang.
