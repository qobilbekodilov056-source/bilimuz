import { expect, it } from "vitest";
import { harness, hash, tick } from "./harness.mjs";

const origin = "https://qobilbekodilov056-source.github.io";

it("uses the Owner catalogue, grants Host only to verified roles, and routes guest admission to a real SQLite room", async () => {
  const h = await harness();
  try {
    const owner = await h.seedTeacher("Tug owner", "platform_owner");
    const teacher = await h.seedTeacher("Tug teacher");
    const learner = await h.seedTeacher("Tug learner");
    await h.db.prepare("UPDATE users SET account_type='learner' WHERE id=?").bind(learner.uid).run();
    const game = await h.request("/api/v2/owner/games", {
      ...owner, method:"POST", data:{title:"TUG ARENA",url:origin+"/tug_arena/",mode:"multiplayer",open_mode:"newtab"},
    });
    expect(game.status, game.text).toBe(201);
    const launch = (u) => h.request("/api/v2/game-sdk/" + game.data.id + "/launch", {...u,method:"POST",data:{}});
    expect((await launch({})).status).toBe(401);
    expect((await launch({...teacher,csrf:""})).status).toBe(403);
    expect((await launch(learner)).status).toBe(403);
    const ownerLaunch = await launch(owner);
    expect(ownerLaunch.status, ownerLaunch.text).toBe(201);
    const grant = await launch(teacher);
    expect(grant.status, grant.text).toBe(201);
    const href = new URL(grant.data.launch_url);
    expect(href.pathname).toBe("/tug_arena/");
    const bearer = new URLSearchParams(href.hash.slice(1)).get("launch");
    expect(bearer).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(href.search).toBe("");
    const request = (path, options = {}) => h.request("/api/v2/games/" + path, {
      ...options, headers:{Origin:origin,Authorization:"Bearer "+bearer,...options.headers},
    });
    expect((await request("subjects",{headers:{Origin:"https://untrusted.example"}})).status).toBe(403);
    expect((await request("subjects",{headers:{Origin:""}})).status).toBe(403);
    const preflight = await request("subjects",{method:"OPTIONS",headers:{
      "Access-Control-Request-Method":"GET","Access-Control-Request-Headers":"authorization",
    }});
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe(origin);
    expect(preflight.headers.has("access-control-allow-credentials")).toBe(false);
    expect((await request("subjects",{headers:{Cookie:teacher.cookie}})).status).toBe(403);
    expect((await request("subjects",{headers:{Authorization:""}})).status).toBe(401);
    const subjects = await request("subjects");
    expect(subjects.status, subjects.text).toBe(200);
    expect(subjects.data).toEqual({items:[]});
    const count = await request("questions/count?subject=Matematika&difficulty=mixed");
    expect(count.data).toEqual({count:0});
    const absent = await request("session/join",{method:"POST",data:{code:"ABCDEFGH",name:"Student One",character:"bahodir",team:"blue"}});
    expect(absent.status, absent.text).toBe(404);
    expect(absent.headers.get("access-control-allow-origin")).toBe(origin);
    const ip = "198.51.100.24";
    const time = tick();
    await h.db.batch([time,time+60].map((stamp) => h.db.prepare(
      "INSERT INTO rate_limits(key_hash,hits,expires_at) VALUES(?,60,?)",
    ).bind(hash(`tug-join:${ip}:${Math.floor(stamp / 60)}`),time+120)));
    const limited = await request("session/join",{
      method:"POST",headers:{"CF-Connecting-IP":ip},data:{code:"ABCDEFGH"},
    });
    expect(limited.status,limited.text).toBe(429);
    await h.db.prepare("UPDATE sessions SET revoked_at=? WHERE user_id=?").bind(time,teacher.uid).run();
    expect((await request("subjects")).status).toBe(401);
    await h.db.prepare("UPDATE sessions SET revoked_at=NULL WHERE user_id=?").bind(teacher.uid).run();

    await h.db.prepare("UPDATE game_sessions SET state='ready' WHERE host_session_hash=(SELECT id_hash FROM sessions WHERE user_id=?)").bind(teacher.uid).run();
    expect((await request("subjects")).status).toBe(401);
    await h.db.prepare("UPDATE games SET active=0 WHERE id=?").bind(game.data.id).run();
    expect((await request("session/join",{method:"POST",data:{code:"ABCDEFGH"}})).status).toBe(403);
  } finally { await h.close(); }
}, 30000);

it("student Host is TUG-only, unique active code, first-party and revocable", async () => {
  const h = await harness();
  try {
    const owner = await h.seedTeacher("Student host owner", "platform_owner");
    const teacher = await h.seedTeacher("Student host teacher");
    const game = await h.request("/api/v2/owner/games", { ...owner, method:"POST", data:{title:"TUG ARENA",url:origin+"/tug_arena/",mode:"multiplayer",open_mode:"newtab"} });
    expect(game.status,game.text).toBe(201);
    await h.db.prepare("INSERT INTO students(id,tenant_id,student_code,name,created_at) VALUES(?,?,?,?,?)").bind("student-host-fixture",teacher.tid,"Z12345","Fixture",tick()).run();
    const path="/api/v2/game-sdk/"+game.data.id+"/student-launch";
    const launch=(code,headers={})=>h.request(path,{method:"POST",data:{student_code:code},headers});
    expect((await launch("Z99999")).status).toBe(401);
    expect((await launch("Z12345",{Origin:"https://evil.example"})).status).toBe(403);
    const grant=await launch("Z12345");
    expect(grant.status,grant.text).toBe(201);
    const url=new URL(grant.data.launch_url);
    expect(url.origin+url.pathname).toBe(origin+"/tug_arena/");
    expect(url.search).toBe("");
    const token=new URLSearchParams(url.hash.slice(1)).get("launch");
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const subjects=()=>h.request("/api/v2/games/subjects",{headers:{Origin:origin,Authorization:"Bearer "+token}});
    expect((await subjects()).status).toBe(200);
    await h.db.prepare("UPDATE students SET student_code='Z12346' WHERE id='student-host-fixture'").run();
    expect((await subjects()).status).toBe(401);
    await h.db.prepare("UPDATE students SET student_code='Z12345',status='inactive' WHERE id='student-host-fixture'").run();
    expect((await launch("Z12345")).status).toBe(401);
    await h.db.prepare("UPDATE students SET status='active' WHERE id='student-host-fixture'").run();
    await h.db.prepare("INSERT INTO students(id,tenant_id,student_code,name,created_at) VALUES(?,?,?,?,?)").bind("duplicate-host-fixture",owner.tid,"Z12345","Duplicate",tick()).run();
    expect((await launch("Z12345")).status).toBe(401);
  } finally { await h.close(); }
}, 30000);
