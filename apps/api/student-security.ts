import type { Ctx } from "./types";
import { digest, fail, first, now, rate } from "./core";

const WINDOW = 60;
const LIMIT = 30;
const TOPIC = "student-code-invalid";

// Keep successful students behind shared school networks working, while
// throttling repeated invalid guesses across student entry points.
export async function guardStudentLookup(c: Ctx) {
  const ip = c.req.header("cf-connecting-ip") || "local";
  const key = await digest(`${TOPIC}:${ip}:${Math.floor(now() / WINDOW)}`);
  const row = await first(c.env.DB, "SELECT hits FROM rate_limits WHERE key_hash=?", key);
  if (Number(row?.hits || 0) >= LIMIT) {
    c.header("Retry-After", String(WINDOW));
    fail("O‘quvchi kodi juda ko‘p xato kiritildi. Birozdan keyin urinib ko‘ring.", 429);
  }
}

export async function invalidStudentLookup(c: Ctx) {
  await rate(c, TOPIC, LIMIT, WINDOW);
}
