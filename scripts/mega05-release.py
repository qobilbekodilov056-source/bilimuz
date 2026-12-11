#!/usr/bin/env python3
"""Local release acceptance runner. No remote calls, no deployment."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timezone

EXPECTED = {'apps/api/bindings.d.ts': 'fcf0ee2d3ec125159b4d2c6f3f7e73926166013ada20bea57a8183b95a24a7d2', 'apps/api/teacher.ts': '142a32d7a25b83878a2c29488a2817209b4b9213d0dcf6e72d481ec0e142d0f7', 'apps/api/chat-firebase.ts': '25f653576839df672eb13fe26812692a05aa51bae2e21862f3975db72d34c337', 'apps/api/imports.ts': '707db395fa2c2d832cc0e8b571202b54d73127359a3008259afe06a9a96f2657', 'apps/api/auth.ts': '9e0926440d82d7810285ea59896db210e9ad4826d27ac4dfe74419894f8bc036', 'apps/api/assignments.ts': '84d2a83bfe27278ac29251ad383cf85952dcdaa9092de070a93dfb1996a4f2d3', 'apps/api/owner.ts': '19843b3f0d9d6bc875d3d1185d63898433f6fc9a8e5437a38fa8d697a54863a6', 'apps/api/library.ts': '89c6a0088f770d024af9ce5a1dc15392edd0dc9aacfa72c539e204ababd50802', 'apps/api/spreadsheet.ts': '4fc1ede14f57f6d2fc35afd2853409b228c287d19d35513468ee715a5810c7fd', 'apps/api/chat.ts': '4f7d11e561e4ea4ee6b4aa501b74ddae0a07f7f9d955623c312e9bb83679c96c', 'apps/api/content-access.ts': '234e3233a9d7b1a7bf9dfa832ac0d5c42f807a9e1525220f5de20b6154df9f61', 'apps/api/exam.ts': '3d796177eea1b801ef8ee2f9038c0bba3d45af641c1c3dbb99542ab31b4febe5', 'apps/api/tgbot.ts': '2c7eeebf31d7266868959115d6d68fd33c9deb10abbf26679fdc122687373e9e', 'apps/api/billing.ts': '59927a579b80cf01eaf8b99ac045db9db0cf1f892acc3d522b1843eb96c03e2d', 'apps/api/games.ts': '6182e2d95cf6570d14e2f3e4692603e3b0eb235cbd8824fc4be47191ad75a9b2', 'apps/api/questions.ts': '7096666c412a229e443f105a1ecd13cbf16aeb380cdd38889fc87031bc77ed19', 'apps/api/game-sdk.ts': '8450ed672822de6b6a1fd954a07c2e3d58f45c2fe0efdc032ebcfecc5ddf07de', 'apps/api/billing-integrity.ts': 'f1fddbcd4e0e8aa71a160ea473b2735aa9585e5ef9d60c0953039bbe1b092c9f', 'apps/api/plan-engine.ts': '85592d69e26ba41ce03d807d18c23df10949efdf10413509f87f01494312f5ca', 'apps/api/types.ts': 'd6039834e0655e9ab7a49923637e7b50da2aeaf4d67e9cc881a8fe838bd13f93', 'apps/api/tug-arena/room.mjs': '4deb286fbed574b79d94ee49745b856766b15b1ea1f5598a0f71f92ffc744c3e', 'apps/api/tug-arena/room.d.mts': 'ae2a8bde97bda740ef81bb5512ac52dc40682d134fe95c602fbf8554fe302f68', 'apps/api/tug-arena/engine.mjs': '4152cb0385014e38d3aa1caed356a567a50e617392c335c020b571beb7616f90', 'apps/api/backup.ts': '87321a640aaa9a32f2ae49f7d385987e45cb5e16ec63509d88280551ad5942ee', 'apps/api/media.ts': '9e2d8d62f90acaf24d95c86b848295e21df52ead9099e74d04276944165e4d0f', 'apps/api/index.ts': 'd74b4da241cd52e062166b94781699f597d7120180c8967c97b76997a955b3c3', 'apps/api/core.ts': '63642455093ae42d5991a0ed7888180312eb371ba0fb68da3181a11c74190024', 'apps/web/src/pages-student-hub.tsx': '22aa81ffc30bce4852879c5a1e287647db6f02ccb3f76eda6291694f59320320', 'apps/web/src/ui.tsx': '576ead4090064869e865233b729ee8b268cae83e9f21cf4d05854f7f0a16083b', 'apps/web/src/pages-assignments.tsx': 'ef8ddbd7cc97d46cae50d67328fd17cea337215e6d794da03dc8a843647513ed', 'apps/web/src/pages-teacher.tsx': '683611cf24177d28a1349408433d05f218c205b1baf03d516615163e3e3fadd5', 'apps/web/src/pages-owner.tsx': '1a2868146ac0f074183af3ebb4455881e550b4bb0bf28e2c1de442d9bfdc2935', 'apps/web/src/style.css': 'ee8a3440d03f40a006432f2b0d46bceca9ad45d9709af09de682f7ffce72cb0b', 'apps/web/src/cert-pdf.ts': '8083137737658c2f6dbc966babcd1272987dd8a319a2d4e215c5cd85c65c42fb', 'apps/web/src/pages-parent.tsx': '7b4e4582441a69120a65ba822f295a95d2bf7471deaabae7b4382c9622c00f0d', 'apps/web/src/main.tsx': 'f70a76f27931957c6c2a8c38cd474a8fd6a72ce49ea86cb322e4808370ad15a3', 'apps/web/src/pages-library.tsx': '48279ce178ae636641828d3c4d2e7a3078e58360c8052753d7ccdf6ad719a4cc', 'apps/web/src/pages-auth.tsx': '0abfacf60f5b708416c5e8886e8f09fd2659135829bdda94fd8f16c29a357cf8', 'apps/web/src/pages-exam.tsx': '3a51c6a90e50f789ab104a9213a60e1ba3f223bab1156afb57d0c444eaecc663', 'apps/web/src/shop-catalog.ts': '7d5d28065dc6480ec9421f23af170ce01f40b268b8b9d90d8c182ef0615437e1', 'apps/web/src/pages-billing.tsx': 'dcac45d26bc297a8a62c51c5847672a5b1804805b371bc49a01325a77744614c', 'apps/web/src/pages-landing.tsx': '6d2cf33f1e33371b1e62310d3460824da6f97eaa20c91f0f12ab8449832b98f3', 'apps/web/src/pages-landing-dynamic.tsx': '05e0a9748abe5ebcdd12476389ad6a7ebcbbc65c58e160f30737fa2ca489bb30', 'apps/web/src/pages-games.tsx': '462f15e3baeff2b966415ed02cf3b6282ab053ce194521084bdef431be945d95', 'apps/web/src/pages-chat.tsx': 'ef260aba8d395ce098073397868d428a459e9a1220c249c62d34c3251e3ea0c6', 'apps/web/src/pages-learner.tsx': '9dcd4cc08092d6cda5c5446134f9c0803f8f2521d4fb099e38d053a1fec9e8d0', 'apps/web/src/pages-pricing.tsx': '24e93401e4c216eda1037af37ce2deeef3795df971fb57e75c0ab5eb1a599656', 'apps/web/src/docx-parser.ts': 'a05395287a0a236e30d11282b8165f04d236e868ea4b642564efd2945e010a17', 'apps/web/src/pages-owner-library.tsx': '53ba8c1a860132ec2a813423acd3b9660bc73fdbbd547e3d07e033fe693e5ddd', 'apps/web/src/api.ts': '043264ef1fb2b49d867d49e39b78417d648f32bf0d383fa756ebdd313f3638af', 'packages/shared/backup-tables.json': 'ca79ebe0c332877ad05806415cd1b675c1abf0cc476ed24ef13de6b10b3c8bc3', 'packages/shared/schema.ts': '6b1f3680f6b633cafccd65647b1c64d06824ec5d9694e7607a87007dc5154a72', 'packages/shared/teacher-plans.ts': '48bb8fb2936a106755d0b88a5c76690c0c50efdac9c4c051a8ddd28d5e1c050c', 'migrations/0027_official_publication_guard.sql': 'dfa5d1748b5d37a2594032efc44b772187057b8f11ec5740b6e3535bb673e436', 'migrations/0013_shop_packs.sql': 'c465e3da134cc64e34483a88e829960b40579b1dc9b30163568ea9a51e650757', 'migrations/0034_student_game_hosts.sql': 'e9b75b60ee31666ccfb15820be846bbc549bb5cbedec2da232f80003fc8af04f', 'migrations/0023_teacher_referrals.sql': '6ed3b769afee77f3b7f1773990d2b57b0f45545f6d1c668a97d0964cda1e22a3', 'migrations/0010_library_pdf.sql': 'fd475a75d1a4651342bf5376477edc0ef7144b589f9cd9d95a5080bc64832c15', 'migrations/0014_billing.sql': 'fa7d95b6b02d84cbd7775980781bbbfb5cd88303478e65f4483caaf49a8f8b00', 'migrations/0036_teacher_trial_engine.sql': '5381647f044a63aad2b69a9c4869bed4348607ec13c9b224a8082d6c22a041ea', 'migrations/0021_account_type.sql': '881e4bbd0a59b0b2c7ad0ca7aa52cb909a2a8a911c8f24ba024544f5e9a46259', 'migrations/0019_orders_user_binding.sql': '418c6b04502fcea98d5468d9a47541740d71ea0126010526c262562c6258d2a0', 'migrations/0003_course_journal.sql': 'c5346086d9f53361db5692f0a3168e950d96a1390fdc879a2df1bec9ea02361d', 'migrations/0025_seed_choqqi_3d_game.sql': 'ac387e278b9011f47144a6f91a9b21cce7c01f1720669dd87472827c50421dd5', 'migrations/0024_platform_admins.sql': '54ff9159a029539c38a3d8e3c7d860f2b2ed42790a6d51f3164c087537f025af', 'migrations/0018_paid_tests_billing.sql': '649c39f6b770292dfee9b494d4512706c47292c9753ec81f5f583ed4a1018fce', 'migrations/0031_game_sessions.sql': '0700274e5002a0793362ae497f6fd9a9b4c3dede899b777441364c89b196491e', 'migrations/0009_assignments.sql': 'f9cc1b9d1d10982d1e17cb8f365117467e96e33a6e44fca145c004253dbb5914', 'migrations/0015_billing_keys.sql': '3252953bdc69307ef11859bcf59a44a964d948f39ac1233f08a9642f00d9ec99', 'migrations/0001_core.sql': 'e5a9a9a408b75afddef74e96bacb06c023d7bdcc97932137f4b6a3705d31be22', 'migrations/0020_content_promo_codes.sql': 'e78dacb4f814b0870576fa67120b31cdb7b6ab828ce55171619a0f40d864d28b', 'migrations/0008_student_note.sql': '895a2dd72793574fe75dd65176dfc50365990d9258097275b64481dd638adfdb', 'migrations/0016_telegram_parent_bot.sql': 'e0751e16ff4fa811f6ae6b4483bab9d4bdbbbc0deb1138303882dec0ac3fcdc4', 'migrations/0017_library_covers_billing.sql': 'e54ee6e233b5fd5fef48e46427e3f61ec433a5ed45c42ca5b2ed3b9cffd1b270', 'migrations/0028_effective_plan_limits.sql': '1055f7f7f3a353140df2ae3ae5e31d3eefbb7b888069381daa22f2b4025471fe', 'migrations/0002_archived_results.sql': 'e54ba6e149efb506e295fb32b4335efabc37c9eab2ef719ad9d63d65dadea400', 'migrations/0026_store_consent_evidence.sql': 'b9ea0172f128ab1efffc94b73af8a5e866fb47ce003fb7feb3798fc087ed2ee0', 'migrations/0007_library_moderation.sql': 'a36f2ebc6befb373bddd1e38954fb74de3955ea95b69dcb1eb9248a148138e17', 'migrations/0012_student_cosmetics.sql': 'daba2722dface73290f4a6667484e50a3da6660a3402b0fc1c7f0eb78b797531', 'migrations/0004_anticheat.sql': 'b6920809161de422beb4425465e58e3d925176af2530374027ceb8dc3178e376', 'migrations/0005_library.sql': '22971bbc1a4473b5ea7d8c6f97fa84b334eb098720f6f7462c032840b89f5211', 'migrations/0011_games.sql': '0b55a7103d0363befb0ab789930474efe54f085ef65e905d70c6edff04c55f9e', 'migrations/0029_question_quota_guard.sql': 'dfd345b6e21cd7b421fa84c35bf4f96580e9ad3847a28e7b871aab47bdc1da7d', 'migrations/0035_business_plan_engine.sql': '0bbc21331b6a23ccf32439d4641d4f0ed7ca85f51eca19c29a35dfec15dc09fb', 'migrations/0037_owner_plan_catalog.sql': '33f23493736c87f471e2d72e76535a3ae44e9d55e72ec587d92f62ddd7c1f30c', 'migrations/0006_market_cards_comments.sql': '14d0e7a1ab2f73e4996f6fe7f9713da7a723eabb8372dadcbeb3eea31a2d47b2', 'migrations/0030_student_group_quota_guard.sql': '33999738f23ba7977565bbc7f17b7950a7146d574a270bd50765dd3447983a11', 'migrations/0022_learner_billing.sql': 'c74c2d69aeef4b0f74890510df54cf2a83263b155f875040e96ac0e6cca13f8c', 'tests/integration.test.mjs': 'd5d747db034bc33f8e9b117a0f46ddd468487103881ca4653d99d6080d85f9d0', 'tests/tug-arena.test.mjs': '9d212b7844e0009ad03659963e3b892d21c002cf5323af51b92163e03446cb02', 'tests/game-sdk.test.mjs': '413c3bbb928d83a916f91abefe731c86e651ee29de2be3d92c76b468ce7f3189', 'tests/core.test.ts': '6c2df694fc1a981f4a9d186aaa07e96e3a49daf9b2615cc972aa199e32b4a727', 'tests/harness.mjs': '4dbf0417dacf1775142448105cd2091a6b7590f6db5eea9452757b43f95e5ebc', 'tests/e2e-server.mjs': '1f8d35a912bccce69de10f412dd485e525af69e85355f0794acff39af0622fe5', 'tests/e2e/platform.spec.ts': '59c628fc1267fcb159d2e5bc08c83eddd5962a091a47f89192e00e277fa033c3', 'tests/firebase-backup.node.mjs': '11fcdca94e51c423aeaa155e567c9e939d3d04d2f111e36b38b91a7899506e6d', 'tests/test_migration.py': 'd5372f689e616761298ee7c6ff198d55984046f5afcbc2e552c90309e8ffa359', 'tests/streaming-backup.node.mjs': '6691330b969b3292768c52e5df52f8ef8cb03dad4e3d23fa643ec3fffcd7f1b0', 'scripts/release-gate.mjs': '7dbfea5658929373d3674f450c4185e1f24ea495f6c034b54083778f487465cf', 'scripts/check-teacher-trial.py': 'fa0cf353457b0653fd1dd25d8ba5ce4ed23fefaae4614eaad349decb31f5eb78', 'scripts/check-r2-references.py': 'd83e3d9f0ceb55d22e6b335029887319662c5f24ad4dd37681693135554b636e', 'scripts/config.mjs': 'a6ba4f36479f7508ff0ffdeab0f3445fbb2e248946c8b8b72cccf703aa865aaf', 'scripts/restore-backup-v2.py': '221bbb18993a5b12105316ff2dcd068e8ce3eb65d9aa63750423a3d0944d88a8', 'scripts/sql-utils.mjs': '7bf388476b85d4c358b1d6b979250bf528393f4afeeca5cf5367e8eaef1bcda8', 'scripts/tug-approved-count.sql': '755fb8f42575eeb070eb0a169f4eaf6082fea203e5aad6f78c13b203d850f58e', 'scripts/release-controller.mjs': 'fc546fc42ec2ea7f858e0012704e28b772487e344240a3c095dcb25c3fe94186', 'scripts/firebase-backup.mjs': '1c9d7b32f5709185615c3f23c4d37cef8c4a4b4267d33cc7842e41912550f416', 'scripts/r2-restore.mjs': '899e81a6c73fa7396afc4782a86b1ad56193cfd16b3e080b087ae8df35da7417', 'scripts/check-plan-engine.py': '33642ff0694bd5572d83b090159f4519fffb688862d7a13b3f7fa9159f2d1058', 'scripts/smoke.mjs': '0b102873809c0320bdfd05549ac26e9d71debd96d629f318c2b9c23b9094b94d', 'scripts/r2-backup.mjs': '5b979772ff14c72cd39d8bebe09a50d3c5852674133399844c8775bd44705b96', 'scripts/streaming-crypto.mjs': '4a075bc6f002ab37bf586176714c2f8e1c7e9c377eba1f2774ff7e4c9fb43dbc', 'scripts/check-owner-plans.py': '61776cf573863667b5e73088a7fff0d1def7e3f6e2f8911cf8ec1948675f1a83', 'scripts/check-backup-schema.py': 'e081881d987d4c6bd55a4355c75d0880df7877d264109759bb1e2a53876787bf', 'scripts/restore-backup.mjs': '9f884f62668dac2490034145339f8a63b6fd573992ff5df2c31244e220a55885', 'scripts/restore-backup-v2.mjs': '17c21e6c5f7ceb06a4feb2aeacb568b239a472fadd4b39958f09e9ae1639f17a', 'scripts/load-test.mjs': '4445da82f81b9ecc1ef9182740766105a1c8b644b2a206804c343cf60ef016c0', 'scripts/backup-remote.mjs': '6c708bf9069271b4b7db4c7b707ae0294b735c8ee6a8df2b0448fbe846bd313c', 'scripts/check-target.mjs': '9c5a147a688e94f2c794dee0496a433b873bdc7a6a45f859c433163086b11581', 'scripts/migrate-v1.py': '358e2a55a8b22edd5f777b112703a266bc3126d501bdc593d00ce972d879b8cc', 'scripts/owner-bootstrap.mjs': '3e8f7e8ffabfd30284c6f84911954764e477b6d998717d29ae412dd76c1f62dd', 'scripts/r2-inventory.mjs': 'fa72ae7e2d021dde3aa7fd855324f8c5dbbe335787a3e937ab771d6bf17afc02', 'package.json': '2e4207da61c7291bb09f3fa2fd8de9527a82b6a58b84c5116824cd627efbd47d', 'package-lock.json': '132214431064e98558cd380bd9110bc7cab1b503ab858f89a883eddc5accec7e', 'tsconfig.json': '79cf55d9274e6b10aa04f32148a8b0951cf134371c288ebfb8de7fac743d6e18', 'vite.config.ts': '1294d45c26afa55a4198f65d36ae22bccedcfb784deb03a9aaef8b8d5237826c', 'vitest.config.ts': 'd1e4d4076b86039c75f7b0bd0caf6fa5877ac5188a268afbd6f865b7168c92d8', 'playwright.config.ts': '4ce14ffa8d7af55a7c13b447bd0279c08ff63ee01aa442e9bc19bb9b7e98331a', 'apps/api/student-security.ts': '7fdf3d774de7aed98a918f189d295a493ee25a347c738a24ea0ba067fe886652', 'migrations/0038_core_integrity_repair.sql': '7abe2f83fd075a5787e79b4136155c2da6a4ecaecebea466faf4bde4e0a0bbd2', 'scripts/check-mega01.py': '5fca10c88bf70969fc109225cf05e095bacdfab67052c880a1f07cebe852903a', 'scripts/configure-chat-local.mjs': '53b82c66206cd7aea9ad84301d9e54588c8ea69a4a9a108952af41df737d104f', 'scripts/mega01-audit.sql': '56200f2e6c9601a3cd40df813af1ce8e77a4599cbdd06af883054a0537d584b0', 'apps/api/education-studio.ts': '639368902459af5a338867631cac423d44f5085e7c8f6091faa2314c99531104', 'apps/api/student-education.ts': '20c11ad331abca0d39f0c4aea97ba2cd6298b5b60d4041d4ca42658d5676e9ec', 'apps/web/src/education-studio.tsx': '508625494e38cbcc6ccc2fd1776290bf57c52bb1b084db83852e4ba5a236349f', 'migrations/0039_education_identity_and_homework.sql': '31f814cdf8a350cf46531e79cbc8077d9ed53229715738e0ed5122f37c069713', 'scripts/check-mega02.py': 'e3af5065debbfa5164cd32ce3682f1b18e836567ae77d2d3a0c67feea2999d8a', 'scripts/check-student-education.py': '5fa5258d858e473504928bd2718203942f023bd52cece7340730c62c34cfcd12', 'apps/api/business-overview.ts': 'a9d44e1abfe6c4b2f4ca1774988c2551213f07245d33210c1fb2740631404037', 'apps/web/src/business-overview.tsx': 'f35546f97a2fe536364043775d37615dfb70e278d9b46ab8e8edc5c10226ec26', 'scripts/check-mega03.py': '56174497eab6a1795087f4f225af4407b1416bf820c060a290ba321134520ab3', 'apps/web/src/app-context.ts': 'b046597749ce3ccbf2de95ed870ed20e4f597668fc9ede52ad39a4e2de4ddb0c', 'apps/web/src/chat-polling.ts': '0c60121fc24156a7c8126b57c8f6cf826fc8d0908ec3d065be5426571d28cfc2', 'migrations/0040_reporting_indexes.sql': 'b468ec2546db3a4b3ba11c4389a2bbbc74e467f213661dd65ef4156cf48e9f65', 'scripts/check-mega04-db.py': '599a2ab116d50629e004714e6c84252d321eb7caa224e913250eb5553eb1871a', 'scripts/check-mega04.mjs': 'fbb70564f1fbdea4b9ba39acf965672aac8541c2e50a0c8c58f9abb6ab7152e7', 'tests/chat-polling.test.ts': 'efc5ea5306f8f78dec7891d77ca0c0392b9be867ecc2301994adc753bc9c0742', 'scripts/mega05-target.mjs': 'f23a6efbcddf95e2b1f62c9d63e40700295359cfc8e11be6fa5347ece439663f'}

COMMANDS = [
    ("target_config", ["node", "scripts/mega05-target.mjs"]),
    *[(name, [sys.executable, "scripts/" + name + ".py"]) for name in (
        "check-mega04-db", "check-mega03", "check-mega02", "check-student-education",
        "check-mega01", "check-owner-plans", "check-teacher-trial",
        "check-plan-engine", "check-backup-schema")],
    ("typecheck", ["npm", "run", "typecheck"]),
    ("lint", ["npm", "run", "lint"]),
    ("build", ["npm", "run", "build"]),
    ("bundle", ["node", "scripts/check-mega04.mjs"]),
    ("vitest", ["npm", "test"]),
    ("playwright", ["npm", "run", "test:e2e"]),
    ("load_100", ["npm", "run", "test:load"]),
]
BLOCKERS = [
    "Fresh live D1/R2/Firebase backups and isolated restore verification",
    "Live question version repair preview and Store rights review (no fabricated consent)",
    "Student/Parent separate session authorization and legacy-code migration",
    "Live Firebase chat, Telegram, email, Turnstile and Owner MFA acceptance",
    "Cloud capacity, monitoring, support, independent release target and rollback",
    "Review remaining product scope and explicit production release approval",
]

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def snapshot(root):
    result = {}
    for name in EXPECTED:
        p = root / name
        if not p.is_file() or p.is_symlink() or not p.resolve().is_relative_to(root):
            raise ValueError("Missing or unsafe source: " + name)
        result[name] = digest(p)
    for name in ("wrangler.jsonc", "scripts/mega05-release.py"):
        p = root / name
        if not p.is_file() or p.is_symlink() or not p.resolve().is_relative_to(root):
            raise ValueError("Missing or unsafe source: " + name)
        result[name] = digest(p)
    return result

def fingerprint(snapshot):
    return hashlib.sha256(json.dumps(snapshot, sort_keys=True).encode()).hexdigest()

def verify(root):
    actual = snapshot(root)
    changed = [name for name, value in EXPECTED.items() if actual[name] != value]
    if changed:
        raise ValueError("Source differs from reviewed MEGA04 + MEGA05 baseline:\n" + "\n".join(changed))
    return actual

def validate_load(root, started):
    p = root / "reports/load.json"
    if not p.is_file() or p.stat().st_mtime < started - 1:
        raise ValueError("Missing or stale load report")
    d = json.loads(p.read_text())
    checks = {"concurrent_students":100, "questions_each":20, "persisted_attempts":100,
        "distinct_identities":100, "completed_attempts":100,
        "persisted_correct_answers":2000, "lost_answers":0,
        "duplicate_results":0, "cross_tenant_leaks":0}
    if any(d.get(k) != v for k,v in checks.items()) or d.get("passed") is not True or d.get("exact_database_totals") is not True or d.get("errors") != [] or not 0 <= d.get("p95_ms",float("inf")) < 800:
        raise ValueError("Load report failed exact acceptance criteria")
    return {k:d[k] for k in [*checks,"p95_ms","requests","passed"]}

def main():
    ap=argparse.ArgumentParser()
    ap.add_argument("--run",action="store_true")
    args=ap.parse_args()
    root=Path(__file__).resolve().parent.parent
    try:
        before=verify(root)
    except (ValueError,OSError) as e:
        print("PRECHECK FAIL:",e)
        return 1
    print("SOURCE BASELINE PASS:",len(EXPECTED),"files", flush=True)
    print("Fingerprint:",fingerprint(before),flush=True)
    if not args.run:
        print("No tests run. Use --run to execute the full local release acceptance.")
        return 0
    os.umask(0o077)
    reportdir=Path(tempfile.mkdtemp(prefix="bilimuz-mega05-",dir=Path.home()))
    env={k:v for k,v in os.environ.items() if not any(x in k.upper() for x in ("TOKEN","SECRET","PASSWORD","PRIVATE_KEY","API_KEY","ENCRYPTION_KEY","SERVICE_ACCOUNT","CLOUDFLARE_ACCOUNT_ID"))}
    env.update({"CI":"1","PYTHONUTF8":"1","PYTHONIOENCODING":"utf-8"})
    report={"started_at":datetime.now(timezone.utc).isoformat(),"source_fingerprint":fingerprint(before),"checks":{},"remote_writes":False,"production_ready":False,"external_blockers":BLOCKERS}
    print("Private logs:",reportdir,flush=True)
    failed=False
    try:
        for name, cmd in COMMANDS:
            print("RUN",name,flush=True)
            start=time.time()
            path=reportdir/(name+".log")
            with path.open("x",encoding="utf-8") as log:
                try:
                    result=subprocess.run(cmd,cwd=root,env=env,stdout=log,stderr=subprocess.STDOUT,timeout=1800,check=False)
                    rc=result.returncode
                except (OSError,subprocess.TimeoutExpired) as e:
                    rc=1
                    log.write("\n"+type(e).__name__+"\n")
            item={"status":"passed" if rc==0 else "failed","exit_code":rc,"seconds":round(time.time()-start,2),"log":path.name,"log_sha256":digest(path)}
            report["checks"][name]=item
            if rc==0 and name=="load_100":
                try:
                    item["metrics"]=validate_load(root,start)
                except (ValueError,OSError,TypeError,KeyError) as e:
                    item.update(status="failed",reason=str(e))
                    rc=1
            print(("PASS" if rc==0 else "FAIL"),name,flush=True)
            if rc:
                failed=True
                print("See",path,flush=True)
                break
    except KeyboardInterrupt:
        failed=True
        print("Interrupted; release blocked.",flush=True)
    finally:
        try:
            stable=snapshot(root)==before
        except (ValueError,OSError):
            stable=False
        report["source_unchanged"]=stable
        report["local_acceptance_passed"]=not failed and stable and len(report["checks"])==len(COMMANDS) and all(v["status"]=="passed" for v in report["checks"].values())
        report["finished_at"]=datetime.now(timezone.utc).isoformat()
        path=reportdir/"MEGA05_LOCAL_REPORT.json"
        path.write_text(json.dumps(report,indent=2)+"\n",encoding="utf-8")
        print("REPORT:",path,flush=True)
        print("LOCAL ACCEPTANCE:", "PASS" if report["local_acceptance_passed"] else "FAIL",flush=True)
        print("PRODUCTION: BLOCKED — external acceptance required.",flush=True)
    return 0 if report["local_acceptance_passed"] else 1

if __name__=="__main__":
    raise SystemExit(main())
