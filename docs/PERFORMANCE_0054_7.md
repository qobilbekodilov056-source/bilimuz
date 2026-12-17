# 0054.7 phase 1 — quota conservation

- Team Battle detail polling: 2s to 4s; lobby list: 2s to 12s. Duel detail: 1.8s to 4s; list: 5s to 12s. Terminal match polling stops. Hidden tabs suspend polling; retries back off up to 60s. Notifications suspend when hidden and back off on failures.
- Team Battle GET reuses the scoped battle snapshot. Settlement SQL executes only when expired or all submitted. Mutation responses refresh the snapshot first. Conditional settlement and reward triggers stay intact. No changes to authentication, rate-limit enforcement, rewards, stored data, or schema.
- E2E checks terminal result produces zero repeated battle detail requests across 9 seconds. Existing battle integration suite remains required.
- This is an initial reduction, not proof of total quota sufficiency. Account-level D1 analytics and endpoint-level row-read measurement still needed before claiming a full fix. Keep the free plan and do not raise limits. Deploy only after complete CI and operational backup checks.

## Phase 2
- Ranking polling: 15s to 60s, hidden-tab suspension and error backoff. Manual refresh stays immediate. Chat gateway polling: 6s to 12s, manual refresh remains immediate. Group progress aggregates only the active students selected for the board, retaining full historical contributions for these students even when they moved groups. Existing tenant and student indexes are used where SQLite chooses them; no schema changes. Existing rank/XP, tenant isolation and chat tests must pass.
