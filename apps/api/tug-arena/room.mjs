import {
  createRoom,
  join,
  auth,
  control,
  answer,
  publicState,
  GameError,
} from "./engine.mjs";
import { activeTugGrant } from "../game-sdk";
import { digest } from "../core";
import { settleTugRewards } from "../game-rewards";

const json = (value, status = 200) =>
  Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
const tugUrl = "https://qobilbekodilov056-source.github.io/tug_arena/";
async function storeRoom(storage, r) {
  const compact = {
    ...r,
    players: r.players.map((p) => ({
      ...p,
      queue: p.queue.map((q) => ({
        id: q.id,
        order: q.options.map((o) => o.id),
      })),
    })),
  };
  const data = JSON.stringify(compact);
  const chunks = data.match(/[\s\S]{1,24000}/g) || [];
  if (chunks.length > 100)
    throw new GameError("Savollar to‘plami juda katta", 413);
  const values = { roomMeta: { chunks: chunks.length } };
  chunks.forEach((c, i) => (values["roomChunk:" + i] = c));
  {
    await storage.transaction(async (tx) => {
      const old = await tx.get("roomMeta");
      await tx.put(values);
      if (old?.chunks > chunks.length)
        await tx.delete(
          Array.from(
            { length: old.chunks - chunks.length },
            (_, i) => "roomChunk:" + (chunks.length + i),
          ),
        );
    });
  }
}
async function loadRoom(storage) {
  const meta = await storage.get("roomMeta");
  if (!meta) return null;
  const parts = await Promise.all(
    Array.from({ length: meta.chunks }, (_, i) =>
      storage.get("roomChunk:" + i),
    ),
  );
  const r = JSON.parse(parts.join(""));
  const bank = new Map(r.questions.map((q) => [q.id, q]));
  for (const p of r.players)
    p.queue = p.queue.map((q) => {
      const base = bank.get(q.id);
      return {
        ...base,
        options: q.order.map((id) => base.options.find((o) => o.id === id)),
      };
    });
  return r;
}

export class GameRoom {
  constructor(state, env) {
    this.storage = state.storage;
    this.env = env;
    this.queue = Promise.resolve();
    this.rateLimits = new Map();
  }

  fetch(request) {
    const task = this.queue.then(() => this.run(request));
    this.queue = task.catch(() => {});
    return task;
  }

  async run(request) {
    try {
      const path = new URL(request.url).pathname;
      const input = await request.json();
      const tick = Date.now();
      const room = this.room ?? (await loadRoom(this.storage));
      if (path === "/create") {
        if (room) throw new GameError("Xona kodi band", 409);
        const created = createRoom(
          input.code,
          input.rules,
          input.questions,
          tick,
        );
        const token = created.hostToken;
        created.hostToken = await digest(token);
        created.grantId = input.grantId;
        created.gameId = input.gameId;
        created.expiresAt = tick + 7200000;
        await this.storage.setAlarm(created.expiresAt);
        await storeRoom(this.storage, created);
        this.room = created;
        return json(
          {
            code: created.code,
            token,
            state: publicState(created, { host: true }, tick),
          },
          201,
        );
      }
      if (!room || tick >= room.expiresAt)
        throw new GameError("Xona topilmadi yoki tugagan", 404);
      // Mutate a draft. An errored operation or failed write cannot corrupt a cached room.
      const working =
        ["/state", "/question", "/result"].includes(path) &&
        ["lobby", "finished", "cancelled"].includes(room.phase)
          ? room
          : { ...room, players: room.players.map((player) => ({ ...player })) };
      const revision = working.revision;
      let principal,
        result = {};
      if (path === "/join") {
        const identity=input.studentIdentity;
        if(identity&&working.players.some(p=>p.studentIdentity?.tenant_id===identity.tenant_id&&p.studentIdentity?.student_id===identity.student_id))
          throw new GameError("Bu o‘quvchi xonada mavjud",409);
        const player = join(working, input, tick);
        if(identity)player.studentIdentity=identity;
        const token = player.token;
        player.token = await digest(token);
        principal = { player };
        result = { code: working.code, token, playerId: player.id };
      } else {
        const token = request.headers.get("authorization")?.slice(7);
        if (!token) throw new GameError("Xona sessiyasi talab qilinadi", 401);
        const hash = await digest(token);
        principal = auth(working, hash);
        const minute = Math.floor(tick / 60000);
        if (this.rateMinute !== minute) {
          this.rateLimits.clear();
          this.rateMinute = minute;
        }
        const count = (this.rateLimits.get(hash) || 0) + 1;
        this.rateLimits.set(hash, count);
        if (count > 160) throw new GameError("So‘rovlar ko‘paydi", 429);
        if (
          principal.host &&
          !(await activeTugGrant(
            this.env.DB,
            working.grantId,
            working.gameId,
            tugUrl,
          ))
        ) {
          throw new GameError("Host ruxsati yaroqsiz", 403);
        }
        if (path === "/control") {
          control(working, principal, input, tick);
        } else if (path === "/answer") {
          if (!principal.player)
            throw new GameError("Host javob bera olmaydi", 403);
          result = { feedback: answer(working, principal.player, input, tick) };
        } else if (!["/state", "/question", "/result"].includes(path)) {
          throw new GameError("So‘rov topilmadi", 404);
        }
      }

      const state = publicState(working, principal, tick);
      if (working.revision !== revision) await storeRoom(this.storage, working);
      this.room = working;
      if(working.phase==="finished"&&working.players.some(p=>p.studentIdentity))await settleTugRewards(this.env,working);
      return json({ ...result, state });
    } catch (err) {
      return err instanceof GameError
        ? json({ error: err.message }, err.status)
        : json({ error: "O‘yin serverida xato" }, 500);
    }
  }

  async alarm() {
    const task = this.queue.then(async () => {
      const room=this.room??(await loadRoom(this.storage));
      if(room&&room.players.some(p=>p.studentIdentity)){publicState(room,{host:true},Date.now());if(room.phase==="finished")await settleTugRewards(this.env,room);}
      await this.storage.deleteAll();
      this.room = undefined;
    });
    this.queue = task.catch(() => {});
    await task;
  }
}
