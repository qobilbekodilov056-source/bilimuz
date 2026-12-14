# BilimUZ Student Engagement — master plan 0055–0060
Status: approved scope; implementation in progress. Base: f4825ae (0054.3 Quality CI passed; live deployment not verified). Keep release branch intact until acceptance.

## Non-negotiable rules
- Preserve current student cabinet, XP formula, Ranked Arena/duels, shop, existing teacher lesson seasons, daily quests and check-in streak. Extend existing mechanisms rather than duplicate or reset them.
- Separate seasonal Pass XP from lifetime academic XP, Bilim Coin and grades. Award only from verified learning events; no reward for merely opening a page, refreshing or spending money. No purchasable tier, loot boxes, wager, paid advantage or public shaming.
- Free cosmetic rewards, earned on deterministic milestones. Coin awards must use existing authoritative wallet ledger after economy review; never issue a client-provided balance. No real-money redemption.
- Group/tenant isolation and student cabinet authentication on every request; teachers manage only authorized groups. Private by default; display personal records to the learner, not a public list of low performers. Parent views are scoped to linked children. Child safety: moderated preset emotes, no unsolicited private messages, no punitive streak loss; scheduled rest days and grace days.
- Responsive 320–1440px, accessible contrast/keyboard/reduced motion. Keep Fortnite-inspired visual language but original assets for all new features.
- Server timestamps, Asia/Tashkent display/calendar by default (configurable tenant timezone in future). Additive D1 migrations only, isolated local test database and explicit production backup/migration gate. Feature flags default off; release per feature after CI and real-device acceptance.

## 0055 — Bilim Pass
- Free 30-day season, 30 tiers, provisional 100 Pass XP per tier; starts inclusive, ends exclusive. Season dates set by authorized teacher/owner; eligible group cohorts defined explicitly. Archive old seasons; never reset academic XP.
- Reuse authoritative completed tests, verified homework, teacher-reviewed activity and existing quest evidence. Build source adapters with one unique tenant/student/source identity; corrections and revocations must not double-award. Define age-appropriate limits by source before enabling.
- Student screen: current season, progress, 30-tier reward track, reward preview, deterministic claim, history and season end date. Claims atomic/idempotent; unclaimed earned cosmetics remain recoverable after end. Earned cosmetics stay in inventory.
- Teacher screen: preview, publish/schedule, groups, participation, adjust erroneous awards with audit (no direct balance editing). Owner: global defaults and feature flags.
- Initial milestone: pure season progression calculator + boundary/dedup tests; no API/wallet/database changes in first commit.

## 0056 — Achievements / Titles / Personal Record / Streak / Daily Challenge / Replay
- Extend current badge display into server-verified persistent achievements, versioned criteria, three featured medals, titles, personal improvement records. Preserve old medals and avoid ranking-only eligibility.
- Reuse existing quest/streak systems: learning-day calendar, rest days/grace, optional daily challenge, no login-only farming; never punish absence. Replay incorrect questions after exam restrictions permit feedback; no answer leaks.
- Teacher custom rewards with explicit criteria and non-monetary approval; no arbitrary points paid twice.

## 0057 — Boss Battle
- Teacher creates session from authorized question bank/topic, sets HP, duration, individual accommodations. Correct verified answer damages boss once per eligible question/student; no client damage and no speed-only reward.
- Use existing game/room infrastructure when compatible; group cooperative goal, reconnect/resume, accessible nonanimated mode, personal feedback and team result. No public weakest-player view.

## 0058 — Squad / Clan / Weekly Tournament
- 2–4 member squads; group-level clans; membership authorization, opt-out, teacher moderation, balanced teams. Weekly knowledge tournaments with accurate scoring, tie policy, scheduling and fairness. Reuse existing duels/Ranked Arena without replacing authoritative academic rank.
- Compare personal/team growth, not spend or session duration. Participation rewards and individual learning feedback.

## 0059 — Skill Tree
- Per-subject teacher-defined prerequisite graph (acyclic); mastery criteria linked to validated learning evidence. Individual states: not started, learning, mastered, review recommended; no purchase unlocks. Review paths, accessible list fallback, teacher overview. No block on mandatory curriculum.

## 0060 — Events Center / Emotes
- Scheduled optional learning events, deterministic cosmetic rewards, curated age-appropriate animated/static reactions, teacher moderation, opt-out notifications and archived event results.
- All modules use shared authorization, audit, reward ledger contracts and calendar rules. Module flags and entitlement compatibility with future tenant deployment and shared module market.

## Acceptance
Per release: migration replay if applicable, tenant isolation, authentication, double-claim concurrency, reward correction, unit/API/E2E, load tests, mobile widths 320/360/390/430/768, desktop, accessibility, feature flag off, rollback, no regression of tests/attendance/homework/parent app. No production deploy until exact commit CI success, backup if needed, active-session checks and live smoke. Implementation status must record actual evidence; design approval is not implementation completion.
