// Pure seasonal progression domain. Only server-verified evidence may enter this
// calculator. This is not a wallet, API, claim service or academic rank formula.
export const PASS_DAYS = 30;
export const PASS_TIERS = 30;
export const PASS_XP_PER_TIER = 100;
const DAY_SECONDS = 86400;
export type PassSeason = { startsAt: number; endsAt: number };
export type PassEvidence = {
  source: "test" | "homework" | "lesson" | "challenge";
  sourceId: string;
  earnedAt: number;
  xp: number;
};
export function passSeason(startsAt: number): PassSeason {
  if (!Number.isSafeInteger(startsAt) || startsAt < 0 ||
      !Number.isSafeInteger(startsAt + PASS_DAYS * DAY_SECONDS)) {
    throw new Error("Invalid season start");
  }
  return { startsAt, endsAt: startsAt + PASS_DAYS * DAY_SECONDS };
}
export function passProgress(season: PassSeason, evidence: readonly PassEvidence[], now: number) {
  const valid = passSeason(season.startsAt);
  if (valid.endsAt !== season.endsAt || !Number.isSafeInteger(now) || now < 0) {
    throw new Error("Invalid season or clock");
  }
  const seen = new Map<string, PassEvidence>();
  let total = 0;
  for (const event of evidence) {
    if (!["test", "homework", "lesson", "challenge"].includes(event.source) ||
        !event.sourceId || event.sourceId.length > 200 ||
        !Number.isSafeInteger(event.earnedAt) || event.earnedAt < 0 ||
        !Number.isSafeInteger(event.xp) || event.xp < 0) {
      throw new Error("Invalid verified evidence");
    }
    const key = JSON.stringify([event.source, event.sourceId]);
    const previous = seen.get(key);
    if (previous) {
      if (previous.xp !== event.xp || previous.earnedAt !== event.earnedAt) {
        throw new Error("Conflicting evidence");
      }
      continue;
    }
    seen.set(key, event);
    if (event.earnedAt < season.startsAt || event.earnedAt >= season.endsAt || event.earnedAt > now) continue;
    total += event.xp;
    if (!Number.isSafeInteger(total)) throw new Error("Pass XP overflow");
  }
  const tier = Math.min(PASS_TIERS, Math.floor(total / PASS_XP_PER_TIER));
  const status = now < season.startsAt ? "scheduled" : now >= season.endsAt ? "ended" : "active";
  const nextTierXp = tier === PASS_TIERS ? null : (tier + 1) * PASS_XP_PER_TIER;
  return {
    status, xp: total, tier, maxTier: PASS_TIERS,
    nextTierXp, xpRemaining: nextTierXp === null ? 0 : nextTierXp - total,
    earnedTiers: Array.from({length: tier}, (_, index) => index + 1),
  };
}
