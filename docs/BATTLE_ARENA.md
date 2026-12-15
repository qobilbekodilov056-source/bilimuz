# Battle Arena — 0054.6 development checkpoint
Base: verified 0054.5 release. No live rollout from this branch.
## Phase 1
D1 team battle rooms, participants, authenticated student and teacher APIs, conditional capacity/readiness/start/submit, server-side scoring, atomic one-time settlement, shared XP/Coin integration, historical backup schema compatibility.
Student-created battles: 2v2–10v10, fixed merit rewards, at most one rewarded student-hosted battle per Tashkent day. Teacher-created tournaments: up to 20v20, equal divisible XP/Coin pools, consolation up to 50 for each enabled currency, no reward for no submitted answers. A draw uses consolation only. No player funds are debited. No wagering of existing educational XP or redeemable Coin is introduced.
## Remaining acceptance gates
CI and D1 migration tests; browser E2E for create/lobby/join/ready/start/answer/results and authenticated chat invitations; teacher management settings; live chat card occupancy; full real-time scoreboard and MVP; deployment maintenance checks; cross-mode concurrency policy; additional anti-farm tests. Phase 2 adds polling-based student/teacher screens, verified chat invite messages, cron expiry, reward notices, and a 5v5 API integration test. Never deploy until all gates pass and active matches are drained.

## Phase 3 checkpoint
Fix first CI TypeScript error; add teacher creation toggle, live aggregate scoreboard and MVP, live verified chat card occupancy, student-scoped answer drafts, mutual duel/team battle exclusion and tests. Remaining: actual CI and browser/device acceptance, chat test coverage, backup restoration with nonempty team data, production cutover checks. No merge/deploy until verified.

## Phase 4 verification additions
Added tests for chat invitation ownership, scoped room, occupancy and tamper rejection in the real Worker/Firebase harness; nonempty team battle reward/settings encrypted restore fixture; browser 2v2 tournament acceptance; mobile overflow check; historical migration preservation. Live reward settlement and release remain gated on successful CI, authenticated acceptance and production active-session cutover.
