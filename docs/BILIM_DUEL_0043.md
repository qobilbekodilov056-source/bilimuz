# BilimUZ 0043 — Bilim Duel (implementation candidate; not released)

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
- Additive migration 0043_student_duels.sql; scoped composite foreign keys, invitation lifecycle, fixed official pair per stage, server-measured results.
- Same approved CC-BY-4.0 public bank as game SDK; topic eligibility requires 10 distinct questions; image questions are excluded for equivalent loading conditions.
- Invitation acceptance and both-ready countdown, 5-minute common deadline, atomic duplicate protection, no answer keys in client responses, no XP/coin grants.
- XP cohort rank ranges, official round robin and successive tied-subgroup playoff stages; unique champion only after first-place tie is resolved and XP > 0.
- Embedded student duel panel, incoming notifications, challenge buttons, history and answer draft in sessionStorage.
- Included in encrypted backup/export; older V2 backup formats remain accepted.
- Group-less students cannot duel; their ranking covers group-less students in the same tenant only.
- Unsubmitted/expired matches cancel without a win. Exact ties advance to a playoff once the stage is complete. Limit playoff depth to 32 to bound computation. Repeated identical cohort/activity snapshots can reuse a prior official result. The approved public bank is not a proctored secure exam; lookups/collusion cannot be eliminated by server timing alone.

## Release gates still pending
Full typecheck, lint, automated integration/unit tests, browser and concurrent two-client verification; verify backup/restore on actual cloned D1 and adequate approved question topics. Do not apply migration or deploy until all required tests pass. No changes to live 0042.1. 
