import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import worker, { runScheduled } from "../src/index.js";

export const UNLOCK = Date.parse("2026-12-24T12:00:00Z");
export const BEFORE = Date.parse("2026-12-15T06:00:00Z");

let ipCounter = 1;
export function freshIp() { return `10.0.${Math.floor(ipCounter / 250)}.${ipCounter++ % 250}`; }

// 调用 Worker；clock 用来模拟服务器时间（只有测试环境允许）
export async function call(method, path, { body, key, clock = BEFORE, ip = "1.1.1.1", cookie, headers = {}, host = "tree.test", envOverride = {} } = {}) {
  const h = { ...headers, "cf-connecting-ip": ip };
  if (body !== undefined) h["content-type"] = "application/json";
  if (key) h.authorization = `Bearer ${key}`;
  if (cookie) h.cookie = cookie;
  const req = new Request(`https://${host}${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const ctx = createExecutionContext();
  const res = await worker.fetch(req, { ...env, CLOCK_OVERRIDE: String(clock), ...envOverride }, ctx);
  await waitOnExecutionContext(ctx);
  let data = null, text = null;
  try { text = await res.clone().text(); data = JSON.parse(text); } catch {}
  const setCookie = res.headers.get("set-cookie");
  return { status: res.status, data, text, res, cookie: setCookie ? setCookie.split(";")[0] : null };
}

export async function cron(clock, extraEnv = {}) {
  return runScheduled({ ...env, CLOCK_OVERRIDE: String(clock), ...extraEnv }, clock);
}

export async function makeTree(name = "龙井茶", opts = {}) {
  const r = await call("POST", "/api/trees", { body: { name }, ip: opts.ip || freshIp(), clock: opts.clock });
  return r.data;
}

export async function verifyEmail(tree, email = "owner@example.com", opts = {}) {
  const clock = opts.clock ?? BEFORE;
  const s = await call("POST", `/api/trees/${tree.id}/email/start`, {
    key: tree.key, clock, ip: freshIp(),
    body: { email, christmas: opts.christmas ?? true, realtime: opts.realtime ?? true },
  });
  if (s.status !== 200) throw new Error(`start failed ${s.status} ${JSON.stringify(s.data)}`);
  const mail = globalThis.__mailOutbox.findLast((m) => m.tag === "verify");
  const code = /验证码：(\d{6})/.exec(mail.text)[1];
  const v = await call("POST", `/api/trees/${tree.id}/email/verify`, { key: tree.key, clock, body: { code } });
  if (v.status !== 200) throw new Error(`verify failed ${v.status}`);
  return v.data;
}

export async function post(tree, { author = "小林", content = "圣诞快乐", anonymous, requestId, clock, ip, cookie, style = 0 } = {}) {
  return call("POST", `/api/trees/${tree.id}/messages`, {
    body: { author, content, anonymous, requestId, style }, clock, ip: ip || freshIp(), cookie,
  });
}

export async function q(sql, ...binds) {
  return (await env.DB.prepare(sql).bind(...binds).all()).results;
}

export function outbox(tag) {
  return (globalThis.__mailOutbox || []).filter((m) => !tag || m.tag === tag);
}
