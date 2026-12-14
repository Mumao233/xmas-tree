import { bjDay, hit, hmacB64url, json, NO_STORE, nowMs, randomToken, safeEqual, sha256Hex, unlockAt } from "./util.js";
import { adminData } from "./admin-data.js";

const SESSION_MS = 30 * 60_000;
const FLAGS = { trees: "STOP_NEW_TREES", messages: "STOP_NEW_MESSAGES", notifications: "STOP_NOTIFICATIONS" };
const SCHEDULES = ["*/10 * * * *", "*/2 12-15 24 12 *"];
const missing = () => json({ error: "Not found" }, 404);
const expired = () => json({ error: "管理会话已失效，请重新登录。" }, 401);
const stale = () => json({ error: "设置已变化，请刷新后重试。" }, 409);

export async function adminPage(env, url) {
  // Only the unauthenticated shell is static. No data, credentials or inline script.
  const asset = await env.ASSETS.fetch(new Request(new URL("/admin", url)));
  if (!asset.ok || !asset.headers.get("content-type")?.includes("text/html")) return missing();
  return new Response(asset.body, { headers: {
    ...NO_STORE, "content-type": "text/html; charset=utf-8", "x-frame-options": "DENY",
    "content-security-policy": "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  } });
}

// No per-visitor records. Losing a counter must never turn a good page into an error.
export async function countView(env) {
  try {
    // Leave D1 write capacity for letters and verification even on very busy days.
    await env.DB.prepare("INSERT INTO admin_days(day,views) VALUES (?,1) ON CONFLICT(day) DO UPDATE SET views=views+1 WHERE views<20000")
      .bind(bjDay(nowMs(env))).run();
  } catch { console.warn(JSON.stringify({ evt: "view_count_failed" })); }
}

// Run this *in the same batch* as the mutation. The SQL and the condition are
// internal constants. In particular, no user text is put into an audit record.
export function audit(c, action, target = null, condition = "1", ...args) {
  // Recheck revocation inside the write transaction. A missing actor violates
  // admin_audit.actor NOT NULL and rolls back the entire batch, including the
  // pending deletion. Login and the original direct API use no session here.
  const session = c.adminDigest;
  const actor = session
    ? "CASE WHEN EXISTS(SELECT 1 FROM admin_sessions WHERE digest=? AND expires_at>?) THEN ? END"
    : "?";
  return c.db.stmt(
    `INSERT INTO admin_audit(created_at,actor,action,target) SELECT ?,${actor},?,? WHERE ${condition}`,
    c.now, ...(session ? [session, Date.now()] : []), c.actor, action, target, ...args,
  );
}

export async function checkAdmin(c, key) {
  if (!key || key.length > 512 || !c.env.ADMIN_TOKEN) return false;
  return safeEqual(await sha256Hex(key), await sha256Hex(c.env.ADMIN_TOKEN));
}

// No cookies are needed across the ECS proxy. The browser keeps this second,
// revocable credential in memory. Rotating ADMIN_TOKEN invalidates all sessions.
const digestFor = (env, value) => hmacB64url(env.ADMIN_TOKEN, "admin-session/v1/" + value);

async function login(c, key) {
  if (await hit(c.db, "admin-login:" + c.ip, 15 * 60_000, c.now) > 12)
    return json({ error: "登录过于频繁，请在 15 分钟后重试。" }, 429);
  if (!await checkAdmin(c, key)) return json({ error: "管理令牌不正确。" }, 401);
  const token = randomToken(32);
  const digest = await digestFor(c.env, token);
  const expiresAt = Date.now() + SESSION_MS;
  c.actor = "session:" + (await sha256Hex(digest)).slice(0, 12);
  await c.db.batch([
    c.db.stmt("DELETE FROM admin_sessions WHERE expires_at<=?", Date.now()),
    c.db.stmt("INSERT INTO admin_sessions(digest,expires_at) VALUES (?,?)", digest, expiresAt),
    audit(c, "login"),
  ]);
  return json({ token, expiresAt, actor: c.actor });
}

function forced(env, key, now, purgeAt) {
  return env[FLAGS[key]] === "1" || (env.ENABLE_AUTO_PURGE === "1" && purgeAt !== null && now >= purgeAt);
}

async function settings(c, purgeAt) {
  const row = await c.db.first("SELECT * FROM admin_state WHERE singleton=1");
  const locked = {}, paused = {};
  for (const key of Object.keys(FLAGS)) {
    locked[key] = forced(c.env, key, c.now, purgeAt);
    paused[key] = !!row[key];
  }
  return json({
    version: row.version, paused, forced: locked, now: c.now, lastCron: row.last_cron,
    schedules: SCHEDULES, site: c.env.SITE_URL, unlockAt: unlockAt(c.env),
    purgeEnabled: c.env.ENABLE_AUTO_PURGE === "1", purgeAt,
  });
}

async function changeSetting(c, body, purgeAt) {
  const { key, paused, version, confirm } = body;
  if (typeof key !== "string" || !Object.hasOwn(FLAGS, key) || confirm !== key ||
      typeof paused !== "boolean" || !Number.isSafeInteger(version) || version < 0)
    return json({ error: "请确认操作和当前设置版本。" }, 400);
  if (forced(c.env, key, c.now, purgeAt)) return json({ error: "当前部署已强制暂停此项，后台无法覆盖。" }, 409);
  const condition = `singleton=1 AND version=? AND ${key}<>?`;
  const [, updated] = await c.db.batch([
    audit(c, (paused ? "pause_" : "resume_") + key, key,
      `EXISTS (SELECT 1 FROM admin_state WHERE ${condition})`, version, +paused),
    c.db.stmt(`UPDATE admin_state SET ${key}=?,version=version+1 WHERE ${condition} RETURNING version`,
      +paused, version, +paused),
  ]);
  return updated.results.length ? json({ ok: true, version: updated.results[0].version }) : stale();
}

export async function consoleApi(c, parts, key, handlers) {
  try {
    return await handleConsole(c, parts, key, handlers);
  } catch (err) {
    if (String(err?.message).includes("NOT NULL constraint failed: admin_audit.actor")) return expired();
    throw err;
  }
}

async function handleConsole(c, parts, key, { readBody, purgeAt, resolve, removeTree, removeMessage }) {
  const { request, env, db } = c;
  const method = request.method;
  const [section, id, verb] = parts;
  const origin = request.headers.get("origin");
  if ((method === "POST" || origin !== null) && origin !== env.SITE_URL)
    return json({ error: "请求来源无效" }, 403);
  if (section === "login" && parts.length === 1 && method === "POST") return login(c, key);

  if (!env.ADMIN_TOKEN || !/^[A-Za-z0-9_-]{43}$/.test(key)) return expired();
  const body = method === "POST" ? await readBody(request) : null;
  const digest = await digestFor(env, key);
  const session = await db.first("SELECT expires_at FROM admin_sessions WHERE digest=? AND expires_at>?", digest, Date.now());
  if (!session) return expired();
  c.adminDigest = digest;
  c.actor = "session:" + (await sha256Hex(digest)).slice(0, 12);
  if (method === "GET" && parts.length === 1) {
    if (section === "settings") return settings(c, purgeAt);
    if (["overview","trees","messages","reports","mail","audit"].includes(section)) return adminData(c, section);
  }
  if (method !== "POST") return missing();
  if (section === "logout" && parts.length === 1) {
    await db.batch([
      audit(c, "logout", null, "EXISTS(SELECT 1 FROM admin_sessions WHERE digest=?)", digest),
      db.stmt("DELETE FROM admin_sessions WHERE digest=?", digest),
    ]);
    return json({ ok: true });
  }
  if (!body) return json({ error: "请求格式不对" }, 400);
  if (section === "settings" && parts.length === 1) return changeSetting(c, body, purgeAt);
  if (parts.length !== 3) return missing();
  if (section === "reports" && verb === "resolve") return resolve(c, id, body);
  if (verb !== "delete" || !["trees","messages"].includes(section)) return missing();
  if (body.confirm !== id) return json({ error: "输入的编号不一致，未执行删除。" }, 400);
  return section === "trees" ? removeTree(c, id) : removeMessage(c, id);
}
