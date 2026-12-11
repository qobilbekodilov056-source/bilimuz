# BilimUZ — 0041 manba kodini tiklash

Manba: 2026-12-03 kuni yuklangan BilimUZ_Feature_Update.tar.gz va BilimUZ_0041_Update.tar.gz. 0041 patchi baseline.sha256 bo‘yicha tekshirilib qo‘llandi. SQL sxemasi va shaxsiy darsliklar sinovlari PASS.

Bu to‘liq deploy paketi emas: dastlabki arxivda wrangler.jsonc, package-lock.json, apps/web/index.html, apps/web/tsconfig.json, apps/web/public, eslint.config.js, vitest.config.ts, playwright.config.ts va boshqa to‘liq loyiha konfiguratsiyasi/resurslari yo‘q. Ular soxta yoki taxminiy nusxalar bilan almashtirilmadi. 0042 tuzatishlari bu paketga kiritilmagan. Jonli serverga hech qanday o‘zgartirish qilinmagan.

Lokal manbani yangi papkaga tiklang; mavjud papkani ustidan yozmang. Maxfiy kalitlarni arxivga qo‘shmang. D1/R2/Firebase amaldagi resurslarini saqlang. Migratsiya 0041 serverga avval qo‘llangan. Yangi baza yaratish yoki eski bazani tiklash shart emas.
