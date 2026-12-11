export const CHARACTERS = [
  "bahodir",
  "malika",
  "titan",
  "cyber",
  "shadow",
  "viking",
];
export class GameError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
const fail = (m, s) => {
  throw new GameError(m, s);
};
const uid = () => crypto.randomUUID();
const token = () => uid() + uid();
const integer = (v, min, max, label) => {
  if (!Number.isInteger(v) || v < min || v > max) fail(label);
  return v;
};
const str = (v, max, label) => {
  if (typeof v !== "string" || !v.trim() || v.trim().length > max) fail(label);
  return v.trim();
};
const shuffle = (a) => {
  a = [...a];
  for (let i = a.length - 1; i > 0; i--) {
    const r = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1);
    [a[i], a[r]] = [a[r], a[i]];
  }
  return a;
};
export function validateRules(r) {
  return {
    subject: str(r.subject, 100, "Fan tanlang"),
    topic: typeof r.topic === "string" ? r.topic.slice(0, 120) : "",
    difficulty: ["easy", "medium", "hard", "expert", "mixed"].includes(
      r.difficulty,
    )
      ? r.difficulty
      : "mixed",
    count: integer(r.count, 5, 100, "Savollar soni 5–100"),
    questionSeconds: integer(
      r.questionSeconds,
      5,
      120,
      "Savol vaqti 5–120 soniya",
    ),
    teamSize: integer(r.teamSize, 1, 20, "Jamoa hajmi 1–20"),
    matchSeconds: integer(r.matchSeconds, 30, 1800, "Musobaqa 30–1800 soniya"),
    winMode: r.winMode === "threshold" ? "threshold" : "time",
    threshold: integer(r.threshold ?? 50, 10, 100, "G‘alaba chegarasi 10–100"),
    blueName: str(r.blueName ?? "Ko‘k jamoa", 32, "Ko‘k jamoa nomi"),
    redName: str(r.redName ?? "Qizil jamoa", 32, "Qizil jamoa nomi"),
  };
}
export function normalizeQuestion(q) {
  const options = q.options;
  if (
    !Array.isArray(options) ||
    options.length < 2 ||
    options.length > 8 ||
    !options.every(
      (o) => typeof o.id === "string" && typeof o.text === "string",
    ) ||
    new Set(options.map((o) => o.id)).size !== options.length ||
    !Array.isArray(q.correct) ||
    !q.correct.length ||
    new Set(q.correct).size !== q.correct.length ||
    !q.correct.every((x) => options.some((o) => o.id === x)) ||
    typeof q.title !== "string" ||
    !q.title.trim() ||
    !["single", "multiple", "truefalse", "code"].includes(q.kind) ||
    (q.kind !== "multiple" && q.correct.length !== 1) ||
    (q.kind === "truefalse" && options.length !== 2)
  )
    return null;
  return {
    id: String(q.id),
    title: q.title,
    kind: q.kind,
    code: q.code || "",
    image_url: q.image_url || "",
    options: options.map((o) => ({ id: o.id, text: o.text })),
    correct: [...q.correct],
    version: q.content_version ?? 1,
    level: q.level || "medium",
  };
}
export function createRoom(code, rules, questions, now = Date.now()) {
  rules = validateRules(rules);
  const bank = questions.map(normalizeQuestion).filter(Boolean);
  const unique = [...new Map(bank.map((q) => [q.id, q])).values()];
  if (unique.length < rules.count)
    fail("Bu fan bo‘yicha yetarli savol mavjud emas", 409);
  return {
    code,
    rules,
    questions: shuffle(unique).slice(0, rules.count),
    hostToken: token(),
    phase: "lobby",
    players: [],
    createdAt: now,
    updatedAt: now,
    revision: 1,
    startsAt: null,
    endsAt: null,
    finishedAt: null,
    winner: null,
    reason: null,
    lastEvent: null,
  };
}
function event(r, type, now, extra = {}) {
  r.revision++;
  r.updatedAt = now;
  r.lastEvent = { id: r.revision, type, at: now, ...extra };
}
export function join(r, data, now = Date.now()) {
  if (r.phase !== "lobby") fail("O‘yin boshlangan", 409);
  const name = str(data.name, 80, "Ism-familiyani kiriting");
  if (name.split(/\s+/).length < 2) fail("Ism va familiyangizni yozing");
  if (!CHARACTERS.includes(data.character)) fail("Personaj tanlang");
  if (!["blue", "red"].includes(data.team)) fail("Jamoa tanlang");
  if (r.players.filter((p) => p.team === data.team).length >= r.rules.teamSize)
    fail("Jamoa to‘lgan", 409);
  if (
    r.players.some(
      (p) => p.name.toLocaleLowerCase() === name.toLocaleLowerCase(),
    )
  )
    fail("Bu ism bilan o‘yinchi mavjud", 409);
  const p = {
    id: uid(),
    token: token(),
    name,
    character: data.character,
    team: data.team,
    ready: true,
    correct: 0,
    wrong: 0,
    timeout: 0,
    answered: 0,
    correctMs: 0,
    combo: 0,
    bestCombo: 0,
    queue: shuffle(
      r.questions.map((q) => ({ ...q, options: shuffle(q.options) })),
    ),
    questionStart: null,
    lastSeen: now,
    lastAnswer: null,
  };
  r.players.push(p);
  event(r, "PLAYER_JOIN", now, { playerId: p.id });
  return p;
}
export function scores(r) {
  let out = {};
  for (const team of ["blue", "red"]) {
    const members = r.players.filter((p) => p.team === team);
    const denominator = r.rules.teamSize * r.rules.count;
    const correct = members.reduce((s, p) => s + p.correct, 0);
    out[team] = {
      correct,
      total: denominator,
      percent: denominator ? (100 * correct) / denominator : 0,
    };
  }
  return out;
}
export function podium(r) {
  if (!r.winner || r.winner === "draw") return [];
  const sorted = r.players
    .filter((p) => p.team === r.winner)
    .sort(
      (a, b) =>
        b.correct - a.correct ||
        a.wrong - b.wrong ||
        a.correctMs - b.correctMs ||
        a.id.localeCompare(b.id),
    );
  return sorted
    .slice(0, 3)
    .map((p, i) => ({
      id: p.id,
      name: p.name,
      character: p.character,
      correct: p.correct,
      wrong: p.wrong,
      correctMs: p.correctMs,
      rank: i + 1,
      tied:
        i > 0 &&
        p.correct === sorted[i - 1].correct &&
        p.wrong === sorted[i - 1].wrong &&
        p.correctMs === sorted[i - 1].correctMs,
    }));
}
function finish(r, now, reason) {
  const s = scores(r);
  r.phase = "finished";
  r.finishedAt = now;
  r.reason = reason;
  r.winner =
    s.blue.correct === s.red.correct
      ? "draw"
      : s.blue.correct > s.red.correct
        ? "blue"
        : "red";
  event(r, "MATCH_END", now, { winner: r.winner });
}
export function start(r, now = Date.now()) {
  if (r.phase !== "lobby") fail("Xona tayyor emas", 409);
  if (
    ["blue", "red"].some(
      (t) =>
        r.players.filter((p) => p.team === t && p.ready).length !==
        r.rules.teamSize,
    )
  )
    fail("Ikkala jamoa to‘liq bo‘lishi kerak", 409);
  r.phase = "countdown";
  r.startsAt = now + 3000;
  r.endsAt = r.startsAt + r.rules.matchSeconds * 1000;
  r.players.forEach((p) => (p.questionStart = r.startsAt));
  event(r, "COUNTDOWN", now);
}
export function advance(r, now = Date.now()) {
  if (r.phase === "countdown" && now >= r.startsAt) {
    r.phase = "playing";
    event(r, "MATCH_START", r.startsAt);
  }
  if (r.phase !== "playing") return;
  const until = Math.min(now, r.endsAt);
  for (const p of r.players) {
    while (
      p.answered < r.rules.count &&
      p.questionStart + r.rules.questionSeconds * 1000 <= until
    ) {
      p.questionStart += r.rules.questionSeconds * 1000;
      p.timeout++;
      p.answered++;
      p.combo = 0;
      event(r, "ANSWER_TIMEOUT", p.questionStart, { playerId: p.id });
    }
  }
  if (now >= r.endsAt || r.players.every((p) => p.answered >= r.rules.count))
    finish(r, now, now >= r.endsAt ? "time" : "questions");
}
export function answer(r, p, body, now = Date.now()) {
  if (p.lastAnswer?.requestId === body.requestId) return p.lastAnswer;
  advance(r, now);
  if (r.phase !== "playing") fail("Musobaqa faol emas", 409);
  if (p.answered >= r.rules.count) fail("Savollar yakunlangan", 409);
  const q = p.queue[p.answered];
  if (body.questionId !== q.id || body.index !== p.answered)
    fail("Savol eskirgan", 409);
  if (
    typeof body.requestId !== "string" ||
    body.requestId.length > 100 ||
    !body.requestId
  )
    fail("So‘rov identifikatori kerak");
  const selection = body.optionIds;
  if (
    !Array.isArray(selection) ||
    selection.length > 8 ||
    new Set(selection).size !== selection.length ||
    selection.some((x) => !q.options.some((o) => o.id === x)) ||
    (q.kind !== "multiple" && selection.length !== 1) ||
    !selection.length
  )
    fail("Javob formati noto‘g‘ri");
  const correct =
    selection.length === q.correct.length &&
    selection.every((x) => q.correct.includes(x));
  if (correct) {
    p.correct++;
    p.correctMs += Math.max(0, now - p.questionStart);
    p.combo++;
    p.bestCombo = Math.max(p.bestCombo, p.combo);
  } else {
    p.wrong++;
    p.combo = 0;
  }
  p.answered++;
  p.questionStart = now;
  p.lastAnswer = {
    requestId: body.requestId,
    correct,
    combo: p.combo,
    answered: p.answered,
  };
  event(r, correct ? "ANSWER_CORRECT" : "ANSWER_WRONG", now, {
    playerId: p.id,
    team: p.team,
    character: p.character,
    combo: p.combo,
  });
  const s = scores(r);
  if (
    r.rules.winMode === "threshold" &&
    Math.abs(s.blue.percent - s.red.percent) >= r.rules.threshold
  )
    finish(r, now, "threshold");
  else advance(r, now);
  return p.lastAnswer;
}
export function auth(r, t) {
  if (!t) fail("Ruxsat yo‘q", 401);
  if (t === r.hostToken) return { host: true };
  const p = r.players.find((p) => p.token === t);
  if (!p) fail("Ruxsat yo‘q", 401);
  return { player: p };
}
export function control(r, a, b, now = Date.now()) {
  if (!a.host) fail("Faqat Host", 403);
  advance(r, now);
  if (b.action === "start") start(r, now);
  else if (b.action === "kick" && r.phase === "lobby") {
    r.players = r.players.filter((p) => p.id !== b.playerId);
    event(r, "PLAYER_LEFT", now);
  } else if (
    b.action === "cancel" &&
    ["lobby", "countdown", "playing"].includes(r.phase)
  ) {
    r.phase = "cancelled";
    r.finishedAt = now;
    r.reason = "cancelled";
    event(r, "MATCH_CANCELLED", now);
  } else fail("Amalga ruxsat yo‘q", 409);
}
export function publicState(r, a, now = Date.now()) {
  advance(r, now);
  const score = scores(r);
  const p = a.player;
  const q =
    r.phase === "playing" && p && p.answered < r.rules.count
      ? p.queue[p.answered]
      : null;
  return {
    code: r.code,
    phase: r.phase,
    rules: r.rules,
    serverTime: now,
    revision: r.revision,
    startsAt: r.startsAt,
    endsAt: r.endsAt,
    finishedAt: r.finishedAt,
    winner: r.winner,
    reason: r.reason,
    score,
    rope: Math.max(
      -1,
      Math.min(
        1,
        (score.blue.percent - score.red.percent) /
          (r.rules.winMode === "threshold" ? r.rules.threshold : 100),
      ),
    ),
    players: r.players.map((x) => ({
      id: x.id,
      name: x.name,
      character: x.character,
      team: x.team,
      ready: x.ready,
      correct: x.correct,
      wrong: x.wrong,
      timeout: x.timeout,
      answered: x.answered,
      bestCombo: x.bestCombo,
      correctMs: r.phase === "finished" ? x.correctMs : undefined,
    })),
    me: p
      ? {
          id: p.id,
          correct: p.correct,
          wrong: p.wrong,
          answered: p.answered,
          combo: p.combo,
          bestCombo: p.bestCombo,
        }
      : null,
    question: q
      ? {
          id: q.id,
          index: p.answered,
          title: q.title,
          kind: q.kind,
          code: q.code,
          image_url: q.image_url,
          options: q.options,
          deadline: Math.min(
            p.questionStart + r.rules.questionSeconds * 1000,
            r.endsAt,
          ),
        }
      : null,
    lastEvent: r.lastEvent,
    podium: r.phase === "finished" ? podium(r) : [],
  };
}
