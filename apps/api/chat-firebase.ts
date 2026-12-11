import { importPKCS8, SignJWT } from "jose";
import type { Bindings } from "./types";
import { fail } from "./core";

export function firebaseOrigin(raw: unknown): string {
  try {
    const u = new URL(String(raw || "").trim());
    return u.protocol === "https:" && !u.username && !u.password && !u.port &&
      u.pathname === "/" && !u.search && !u.hash &&
      /\.(firebaseio\.com|firebasedatabase\.app)$/.test(u.hostname) ? u.origin : "";
  } catch { return ""; }
}
export function validChatCredential(raw: unknown): boolean {
  if (typeof raw !== "string" || raw.length > 32768) return false;
  try {
    const sa = JSON.parse(raw);
    return sa?.type === "service_account" &&
      typeof sa.client_email === "string" &&
      /^[^\s@]+@[^\s@]+$/.test(sa.client_email) &&
      typeof sa.private_key === "string" &&
      sa.private_key.startsWith("-----BEGIN PRIVATE KEY-----") &&
      sa.private_key.trimEnd().endsWith("-----END PRIVATE KEY-----");
  } catch { return false; }
}
export function chatReady(env: Bindings, s: Record<string, unknown>) {
  return env.CHAT_GATEWAY_ENABLED === "true" && s.chat_enabled !== false &&
    !!firebaseOrigin(env.FIREBASE_DATABASE_URL) &&
    firebaseOrigin(env.FIREBASE_DATABASE_URL) === firebaseOrigin(s.firebase_db_url) &&
    validChatCredential(env.FIREBASE_SERVICE_ACCOUNT_JSON) && /^[A-Za-z0-9_-]{43,128}$/.test(env.CHAT_SESSION_SECRET || "");
}
const TOKEN_URL = "https://oauth2.googleapis.com/token";
let cached: { credential: string; token: string; expiry: number } | undefined;
async function fetchJSON(url: string, init: RequestInit): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  let phase = "fetch";
  try {
    const response = await fetch(url, {
      ...init,
      redirect: "manual",
      signal: controller.signal,
    });
    phase = "http_" + response.status;
    if (!response.ok || !response.body) fail("Chat serveri vaqtincha ishlamayapti", 503);
    phase = "response_body";
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let total = 0, text = "";
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > 1024 * 1024) fail("Chat javobi juda katta", 503);
        text += decoder.decode(value, { stream: true });
      }
      phase = "json_parse";
      return JSON.parse(text + decoder.decode());
    } finally { await reader.cancel().catch(() => {}); }
  } catch {
    console.warn("RC06_FETCH_FAILURE", phase);
    fail("Chat serveri vaqtincha ishlamayapti", 503);
  }
  finally { clearTimeout(timer); }
}
async function accessToken(env: Bindings) {
  const credential = env.FIREBASE_SERVICE_ACCOUNT_JSON || "";
  if (cached && cached.credential === credential && cached.expiry > Date.now() + 60000) return cached.token;
  let stage = "credential";
  try {
    const sa = JSON.parse(credential);
    if (sa.type !== "service_account" || typeof sa.client_email !== "string" || typeof sa.private_key !== "string") throw Error("credential");
    stage = "key_import";
    const key = await importPKCS8(sa.private_key, "RS256");
    stage = "jwt_sign";
    const assertion = await new SignJWT({ scope: "https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/userinfo.email" })
      .setProtectedHeader({ alg: "RS256" }).setIssuer(sa.client_email).setAudience(TOKEN_URL)
      .setIssuedAt().setExpirationTime("55m").sign(key);
    stage = "oauth_request";
    const result = await fetchJSON(TOKEN_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "Accept": "application/json",
      },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion,
      }).toString(),
    });
    stage = "token_response";
    if (typeof result.access_token !== "string" || !result.access_token || !Number.isFinite(result.expires_in) || result.expires_in < 1) throw Error("token");
    cached = { credential, token: result.access_token, expiry: Date.now() + Math.min(result.expires_in, 3600)*1000 };
    return cached.token;
  } catch {
    console.warn("RC06_FIREBASE_AUTH_FAILURE", stage);
    fail("Chat serveri autentifikatsiyasi ishlamadi", 503);
  }
}
export async function firebase(env: Bindings, parts: string[], method = "GET", data?: unknown, query?: Record<string,string>) {
  const origin = firebaseOrigin(env.FIREBASE_DATABASE_URL);
  if (!origin || parts.some(p => !/^[A-Za-z0-9_-]{1,120}$/.test(p))) fail("Chat manzili noto‘g‘ri", 400);
  const url = new URL(origin + "/" + parts.join("/") + ".json");
  for (const [k,v] of Object.entries(query || {})) url.searchParams.set(k,v);
  return fetchJSON(url.toString(), { method, headers: { Authorization: `Bearer ${await accessToken(env)}`, "Content-Type": "application/json" }, ...(data !== undefined ? { body: JSON.stringify(data) } : {}) });
}
