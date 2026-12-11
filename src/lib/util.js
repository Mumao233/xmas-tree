// 通用工具：时间、响应、加密、计数过的 D1 访问

export const DEFAULT_UNLOCK = "2026-12-24T12:00:00Z"; // 北京时间 2026-12-24 20:00
const BJ_OFFSET = 8 * 3600_000;

// 所有安全相关的时间判断都只用服务器时间。
// CLOCK_OVERRIDE 只给自动化测试用：必须同时设置 ALLOW_CLOCK_OVERRIDE=1 才生效，生产环境两个都不设。
export function nowMs(env) {
  if (["development", "test"].includes(env.APP_ENV) && env.ALLOW_CLOCK_OVERRIDE === "1" && env.CLOCK_OVERRIDE) {
    const t = Number(env.CLOCK_OVERRIDE);
    if (Number.isFinite(t)) return t;
  }
  return Date.now();
}

export function unlockAt(env) {
  if (!["development", "test"].includes(env.APP_ENV)) return Date.parse(DEFAULT_UNLOCK);
  const t = Date.parse(env.UNLOCK_AT || DEFAULT_UNLOCK);
  return Number.isFinite(t) ? t : Date.parse(DEFAULT_UNLOCK);
}

export function isUnlocked(env, now = nowMs(env)) {
  return now >= unlockAt(env);
}

// 北京时间自然日，如 "2026-12-24"
export function bjDay(ms) {
  return new Date(ms + BJ_OFFSET).toISOString().slice(0, 10);
}

// 下一个北京时间 0 点之后 5 分钟
export function nextBjDayStart(ms) {
  const d = new Date(ms + BJ_OFFSET);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1) - BJ_OFFSET + 5 * 60_000;
}

export function formatBj(ms, { year = true } = {}) {
  const d = new Date(ms + BJ_OFFSET);
  const pad = (n) => String(n).padStart(2, "0");
  const date = `${d.getUTCMonth() + 1} 月 ${d.getUTCDate()} 日 ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
  return year ? `${d.getUTCFullYear()} 年 ${date}` : date;
}

export const NO_STORE = {
  "cache-control": "private, no-store, max-age=0",
  "x-robots-tag": "noindex, nofollow, noarchive",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};

export const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
  "connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'";

export function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...NO_STORE, ...extraHeaders },
  });
}

export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export function isEmail(s) {
  return typeof s === "string" && s.length <= 120 && /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/.test(s);
}

export function maskEmail(email) {
  if (!email) return null;
  const [user, domain] = email.split("@");
  const head = user.length <= 2 ? user[0] : user.slice(0, 2);
  return `${head}***@${domain}`;
}

const ID_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
export function randomId(n = 8) {
  const limit = 256 - (256 % ID_ALPHABET.length); // 拒绝采样，避免取模偏差
  const out = [];
  while (out.length < n) {
    for (const b of crypto.getRandomValues(new Uint8Array(n * 2))) {
      if (b < limit) out.push(ID_ALPHABET[b % ID_ALPHABET.length]);
      if (out.length === n) break;
    }
  }
  return out.join("");
}

export function randomToken(bytes = 24) {
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

export function randomCode() {
  // 6 位数字，拒绝采样避免偏差
  const buf = new Uint32Array(1);
  let x;
  do { crypto.getRandomValues(buf); x = buf[0]; } while (x >= 4294000000);
  return String(x % 1_000_000).padStart(6, "0");
}

export function b64url(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const enc = new TextEncoder();
export async function sha256Hex(s) {
  const d = await crypto.subtle.digest("SHA-256", enc.encode(s));
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

export async function hmacB64url(secret, msg) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(msg))));
}

export function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

// D1 免费版对单次 Worker 调用的查询次数有上限。所有查询都经过这个包装，方便统计和在测试里断言。
export class Db {
  constructor(d1) { this.d1 = d1; this.count = 0; }
  stmt(sql, ...binds) { return this.d1.prepare(sql).bind(...binds); }
  async first(sql, ...binds) { this.count++; return this.stmt(sql, ...binds).first(); }
  async all(sql, ...binds) { this.count++; return (await this.stmt(sql, ...binds).all()).results; }
  async run(sql, ...binds) { this.count++; return this.stmt(sql, ...binds).run(); }
  async batch(stmts) { this.count += stmts.length; return this.d1.batch(stmts); }
}

// 固定窗口限流：一次 UPSERT，返回本窗口内的计数（含本次）
export async function hit(db, key, windowMs, now) {
  const win = Math.floor(now / windowMs) * windowMs;
  const row = await db.first(
    `INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1)
     ON CONFLICT(key) DO UPDATE SET
       count = CASE WHEN rate_limits.window_start = excluded.window_start THEN rate_limits.count + 1 ELSE 1 END,
       window_start = excluded.window_start
     RETURNING count`,
    key, win,
  );
  return row.count;
}

export function hitStmt(db, key, windowMs, now) {
  const win = Math.floor(now / windowMs) * windowMs;
  return db.stmt(
    `INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1)
     ON CONFLICT(key) DO UPDATE SET
       count = CASE WHEN rate_limits.window_start = excluded.window_start THEN rate_limits.count + 1 ELSE 1 END,
       window_start = excluded.window_start
     RETURNING count`,
    key, win,
  );
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
