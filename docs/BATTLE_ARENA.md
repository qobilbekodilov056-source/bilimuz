# Battle Arena — 0054.6 development checkpoint
Base: verified 0054.5 release. No live rollout from this branch.
## Phase 1
D1 team battle rooms, participants, authenticated student and teacher APIs, conditional capacity/readiness/start/submit, server-side scoring, atomic one-time settlement, shared XP/Coin integration, historical backup schema compatibility.
Student-created battles: 2v2–10v10, fixed merit rewards, at most one rewarded student-hosted battle per Tashkent day. Teacher-created tournaments: up to 20v20, equal divisible XP/Coin pools, consolation up to 50 for each enabled currency, no reward for no submitted answers. A draw uses consolation only. No player funds are debited. No wagering of existing educational XP or redeemable Coin is introduced.
## Remaining acceptance gates
CI and D1 migration tests; UI create/lobby/join/ready/start/answer/results; authenticated chat invitation cards and scope checks; teacher management settings; notifications and history; real-time updates and MVP; server-driven expiry and deployment maintenance checks; cross-mode concurrency policy; additional anti-farm tests. Never deploy until all gates pass and active matches are drained.
