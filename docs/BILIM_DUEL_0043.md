# BilimUZ 0043 — Bilim Duel (foundation, not deployable feature)

## Approved direction
Preserve existing XP, coins, grades and student codes. Use XP as the primary ranking criterion. Do not break equal results by alphabetical order. Reserve actual rank positions (1–2, 3, etc.) until a fair duel resolves a tie. Award the unique Oliy daraja only to an undisputed positive-XP first-place student.

## Proposed defaults
- Two same-group, same-XP students voluntarily agree on a topic; draw 10 identical questions from a teacher-authorized practice bank, never unreleased/private exam items.
- Five-minute common server deadline, same question and option order for fairness. Both students must explicitly accept and signal ready. Count correct answers first, then server-measured completion time. Exact ties and zero-correct rounds are draws.
- For three or more tied students, complete an official round robin (win 3, draw 1, loss 0). If still tied, run a playoff with a new official stage. Only one accepted official result per unordered pair per stage. Informal rematches cannot farm points or alter official positions.
- No coins, XP changes or monetary stakes from duels by default.
- Both sides receive a notification and can decline; a refusal, disconnect or technical failure must not silently award the highest title.
- Never compare raw speed across different question sets. Keep the actual rank slot range visible while pending.

## Implemented in this branch
Pure scoring/ranking module and 11 unit regression cases. Standalone strict TypeScript compilation and equivalent 11 assertions passed in local isolated tooling. Existing application routes are unchanged.

## Required before merging/deploying
Server-side authorized question pool, persisted invitations/consent/ready state, immutable question snapshots, D1 concurrency and idempotent answer/finalization transactions, server timestamps, group membership and cabinet session validation, XP plus cohort/stage version binding (not XP alone), expiry/disconnect policy, notification polling, accessible student UI, verified replay/round-robin playoff support, backup classification and restore compatibility, end-to-end and multi-client tests. Integrate leaderboard only after these gates are verified. Do not deploy the foundation alone.
