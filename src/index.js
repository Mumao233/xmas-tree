// 平安夜圣诞树 · Cloudflare Worker 入口
// 静态资源由 assets 提供；/api/* 和私密页面（/t/*、/u/*）先经过这里。

import {
  Db, json, nowMs, unlockAt, isUnlocked, NO_STORE, CSP, isEmail, maskEmail,
  randomId, randomToken, randomCode, sha256Hex, safeEqual, hit, hitStmt,
} from "./lib/util.js";
import { normalizeText, countChars, MAX_CHARS, MAX_NAME, MAX_CODE_UNITS, ANON_NAME } from "../public/text.js";
import { sendMail } from "./lib/mailer.js";
import { verifyMail, createdMail, reportNoticeMail } from "./lib/templates.js";
import { SITE, beianEnabled, footerHtml } from "./lib/site.js";
import {
  processQueue, ensureDigestJob, enqueueChristmas, quotaToday, quotaStmt, config,
  siteUrl, checkUnsubscribeSig,
} from "./lib/queue.js";

const STYLE_COUNT = 6;
const MAX_MESSAGES_PER_TREE = 1000;
const MAX_BODY_BYTES = 32 * 1024;
const CODE_TTL = 10 * 60_000;
const CODE_COOLDOWN = 60_000;
const CODE_MAX_ATTEMPTS = 5;
const DAY = 86400_000, HOUR = 3600_000, MIN = 60_000;

// 限流阈值。校园网 / 宿舍几百人共用一个出口 IP，所以 IP 维度只防突发，主要靠匿名会话 + 目标树。
export const LIMITS = {
  treePerIpDay: 60,
  treePerSessionDay: 8,
  msgPerSessionTreeDay: 10,
  msgPerIpTree10Min: 60,
  msgPerIpHour: 300,
  codePerTreeDay: 5,
  codePerEmailDay: 5,
  codePerIpHour: 20,
};

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    try {
      if (path.startsWith("/api/")) return await api(request, env, ctx, url);
      if (isPagePath(path)) return await page(request, env, url);
      return env.ASSETS.fetch(request);
    } catch (err) {
      console.error(JSON.stringify({ evt: "error", path: path.replace(/\/t\/[^/]+/, "/t/:id"), msg: String(err?.message || err).slice(0, 200) }));
      return json({ error: "服务器开小差了，稍后再试" }, 500);
    }
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(runScheduled(env, event.scheduledTime));
  },
};

export async function runScheduled(env, scheduledTime) {
  const db = new Db(env.DB);
  const now = nowMs(env);
  const at = unlockAt(env);
  if (isClosed(env, now)) {
    await purgeAll(db);
    console.log(JSON.stringify({ evt: "purge_all" }));
    return { purged: true };
  }
  if (now >= at && now < at + 7 * DAY) await enqueueChristmas(db, now);
  const stats = await processQueue(env, { db, queryBudget: config(env).queryBudget - db.count });
  // 每天北京时间 4 点左右清一次过期的限流计数
  const bjHour = new Date((scheduledTime || now) + 8 * HOUR).getUTCHours();
  const minute = new Date(scheduledTime || now).getUTCMinutes();
  if (bjHour === 4 && minute < 10) await db.run("DELETE FROM rate_limits WHERE window_start < ?", now - 2 * DAY);
  return stats;
}

// ---------- 页面 ----------
// 首页、树页、退订页、举报页都是同一个 index.html（前端路由）；隐私政策和使用须知是独立的静态页。
// 统一由这里返回：注入页脚（含按域名开关的备案信息），私密页面加 noindex / no-store。
const STATIC_PAGES = new Set(["/privacy", "/terms"]);
function isPagePath(path) {
  return path === "/" || path === "/report" || STATIC_PAGES.has(path.replace(/\/+$/, "")) || /^\/(t|u)\//.test(path);
}

async function page(request, env, url) {
  const clean = url.pathname.replace(/\/+$/, "") || "/";
  const isPrivate = /^\/(t|u)\//.test(url.pathname);
  const asset = STATIC_PAGES.has(clean) ? clean : "/";
  const res = await env.ASSETS.fetch(new Request(new URL(asset, url), { headers: request.headers }));
  if (!res.ok || !(res.headers.get("content-type") || "").includes("text/html")) return res;

  const beian = beianEnabled(env, url.hostname);
  let psbIcon = false;
  if (beian) {
    const icon = await env.ASSETS.fetch(new Request(new URL(SITE.psb.icon, url)));
    psbIcon = icon.ok && (icon.headers.get("content-type") || "").startsWith("image/");
    await icon.body?.cancel();
  }
  const footer = footerHtml({ beian, psbIcon });
  const out = new HTMLRewriter()
    .on("#site-footer", { element(el) { el.setInnerContent(footer, { html: true }); } })
    .transform(new Response(res.body, res));
  const headers = new Headers(out.headers);
  headers.set("content-security-policy", CSP);
  headers.set("x-content-type-options", "nosniff");
  headers.set("referrer-policy", "same-origin");
  headers.set("x-frame-options", "DENY");
  headers.delete("etag");
  if (isPrivate) for (const [k, v] of Object.entries(NO_STORE)) headers.set(k, v);
  else headers.set("cache-control", "public, max-age=0, must-revalidate");
  return new Response(out.body, { status: res.status, headers });
}

// ---------- 路由 ----------
async function api(request, env, ctx, url) {
  const db = new Db(env.DB);
  const session = await getSession(request, env);
  const p = url.pathname.split("/").filter(Boolean); // ["api", ...]
  const m = request.method;
  const c = { request, env, ctx, db, session, url, now: nowMs(env), ip: await ipHash(request, env) };

  if (m === "POST" && !/^application\/json\b/i.test(request.headers.get("content-type") || "")) {
    return json({ error: "请求格式不对" }, 415);
  }

  let res;
  if (p[1] === "trees" && p.length === 2 && m === "POST") res = await createTree(c);
  else if (p[1] === "trees" && p.length === 3 && m === "GET") res = await getTree(c, p[2]);
  else if (p[1] === "trees" && p[3] === "messages" && p.length === 4 && m === "POST") res = await addMessage(c, p[2]);
  else if (p[1] === "trees" && p[3] === "messages" && p.length === 4 && m === "GET") res = await legacyMessages(c, p[2]);
  else if (p[1] === "trees" && p[3] === "owner" && p.length === 4 && m === "GET") res = await ownerView(c, p[2]);
  else if (p[1] === "trees" && p[3] === "settings" && p.length === 4 && m === "POST") res = await updateSettings(c, p[2]);
  else if (p[1] === "trees" && p[3] === "email" && p[4] === "start" && m === "POST") res = await emailStart(c, p[2]);
  else if (p[1] === "trees" && p[3] === "email" && p[4] === "verify" && m === "POST") res = await emailVerify(c, p[2]);
  else if (p[1] === "trees" && p[3] === "email" && p[4] === "remove" && m === "POST") res = await emailRemove(c, p[2]);
  else if (p[1] === "trees" && p[3] === "delete" && p.length === 4 && m === "POST") res = await deleteTreeByOwner(c, p[2]);
  else if (p[1] === "reports" && p.length === 2 && m === "POST") res = await createReport(c);
  else if (p[1] === "admin" && p[2] === "reports" && p.length === 3 && m === "GET") res = await adminReports(c);
  else if (p[1] === "admin" && p[2] === "reports" && p[4] === "resolve" && m === "POST") res = await adminResolveReport(c, p[3]);
  else if (p[1] === "admin" && p[2] === "messages" && p[4] === "delete" && m === "POST") res = await adminDeleteMessage(c, p[3]);
  else if (p[1] === "admin" && p[2] === "trees" && p[4] === "delete" && m === "POST") res = await adminDeleteTree(c, p[3]);
  else if (p[1] === "unsubscribe" && p.length === 2 && m === "POST") res = await unsubscribe(c);
  else if (p[1] === "admin" && p[2] === "mail" && m === "GET") res = await adminMail(c);
  else if (p[1] === "__dev" && p[2] === "mails" && m === "GET" && devOutboxEnabled(c.env)) res = json({ mails: (globalThis.__mailOutbox || []).slice(-20) });
  else res = json({ error: "Not found" }, 404);

  if (session.isNew && (res.status < 400 || res.status === 429)) {
    res.headers.append("set-cookie", `xt_sid=${session.sid}; Path=/; Max-Age=31536000; HttpOnly; Secure; SameSite=Lax`);
  }
  return res;
}

// ---------- 建树 ----------
// 可以顺带填邮箱：树先建好，再尝试发验证码。验证码发不出去不影响建树结果。
async function createTree(c) {
  if (isClosed(c.env, c.now)) return closedResponse();
  const body = await readBody(c.request);
  if (!body) return json({ error: "请求格式不对" }, 400);
  const name = normalizeText(body.name);
  const n = countChars(name);
  if (!n) return json({ error: "先写上你的名字" }, 400);
  if (n > MAX_NAME) return json({ error: `名字最多 ${MAX_NAME} 个字` }, 400);
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (email && !isEmail(email)) return json({ error: "邮箱格式不太对" }, 400);

  const [ipCount, sCount] = (await c.db.batch([
    hitStmt(c.db, `tree:ip:${c.ip}`, DAY, c.now),
    hitStmt(c.db, `tree:s:${c.session.hash}`, DAY, c.now),
  ])).map((r) => r.results[0].count);
  if (ipCount > LIMITS.treePerIpDay || sCount > LIMITS.treePerSessionDay) {
    return json({ error: "今天种的树有点多啦，明天再来" }, 429);
  }

  const id = randomId(8);
  const key = randomToken();
  await c.db.run(
    "INSERT INTO trees (id, name, owner_hash, notify, ip_hash, session_hash, created_at) VALUES (?, ?, ?, 0, ?, ?, ?)",
    id, name, await sha256Hex(key), c.ip, c.session.hash, c.now,
  );

  let verification = null;
  if (email) {
    try {
      const r = await startVerification(c, id, { email, christmas: body.christmas !== false, realtime: body.realtime !== false });
      verification = r.ok ? { sent: true, ...r.data } : { sent: false, error: r.data.error, retryAfter: r.data.retryAfter || null };
    } catch (e) {
      console.error(JSON.stringify({ evt: "create_verify_error", msg: String(e?.message || e).slice(0, 200) }));
      verification = { sent: false, error: "验证码暂时没发出去，可以稍后在主人页重新验证" };
    }
  }
  return json({ id, key, unlockAt: unlockAt(c.env), verification });
}

// ---------- 公开的树（谁都能看：名字、球、数量；不含字数和正文） ----------
async function getTree(c, id) {
  if (isClosed(c.env, c.now)) return closedResponse();
  const tree = await c.db.first("SELECT id, name FROM trees WHERE id = ?", id);
  if (!tree) return json({ error: "这棵树不存在" }, 404);
  const ornaments = await c.db.all(
    "SELECT id, author, style FROM messages WHERE tree_id = ? ORDER BY id LIMIT ?", id, MAX_MESSAGES_PER_TREE,
  );
  return json({ id: tree.id, name: tree.name, count: ornaments.length, ornaments, unlockAt: unlockAt(c.env), now: c.now });
}

// ---------- 挂球 ----------
async function addMessage(c, id) {
  if (isClosed(c.env, c.now)) return closedResponse();
  const body = await readBody(c.request);
  if (!body) return json({ error: "请求格式不对" }, 400);

  const anonymous = body.anonymous === true;
  const author = anonymous ? ANON_NAME : normalizeText(body.author);
  const content = normalizeText(body.content, { multiline: true });
  const chars = countChars(content);
  let style = Number.parseInt(body.style, 10);
  if (!(style >= 0 && style < STYLE_COUNT)) style = 0;
  const requestId = typeof body.requestId === "string" && /^[A-Za-z0-9-]{8,64}$/.test(body.requestId) ? body.requestId : null;

  if (!author) return json({ error: "写上你的名字，或者选择匿名" }, 400);
  if (countChars(author) > MAX_NAME) return json({ error: `名字最多 ${MAX_NAME} 个字` }, 400);
  if (!chars) return json({ error: "留言还是空的" }, 400);
  if (chars > MAX_CHARS || content.length > MAX_CODE_UNITS) {
    return json({ error: `留言最多 ${MAX_CHARS.toLocaleString("en-US")} 字，现在是 ${chars.toLocaleString("en-US")} 字`, chars, max: MAX_CHARS }, 400);
  }

  const tree = await c.db.first(
    `SELECT id, email, email_verified_at, notify_realtime, last_digest_at,
            (SELECT COUNT(*) FROM messages WHERE tree_id = trees.id) AS n
       FROM trees WHERE id = ?`, id,
  );
  if (!tree) return json({ error: "这棵树不存在" }, 404);

  if (requestId) {
    const dup = await c.db.first("SELECT id, author, style, anonymous FROM messages WHERE tree_id = ? AND request_id = ?", id, requestId);
    if (dup) return json({ id: dup.id, author: dup.author, style: dup.style, anonymous: !!dup.anonymous, duplicate: true });
  }
  if (tree.n >= MAX_MESSAGES_PER_TREE) return json({ error: "这棵树已经挂满啦" }, 409);

  const counts = (await c.db.batch([
    hitStmt(c.db, `msg:s:${id}:${c.session.hash}`, DAY, c.now),
    hitStmt(c.db, `msg:ipt:${id}:${c.ip}`, 10 * MIN, c.now),
    hitStmt(c.db, `msg:ip:${c.ip}`, HOUR, c.now),
  ])).map((r) => r.results[0].count);
  if (counts[0] > LIMITS.msgPerSessionTreeDay) return json({ error: "这棵树上你已经挂了好几个啦" }, 429);
  if (counts[1] > LIMITS.msgPerIpTree10Min || counts[2] > LIMITS.msgPerIpHour) {
    return json({ error: "挂球的人有点多，过几分钟再试试" }, 429);
  }

  const row = await c.db.first(
    `INSERT INTO messages (tree_id, author, content, style, ip_hash, session_hash, created_at, char_count, anonymous, request_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(tree_id, request_id) DO NOTHING
     RETURNING id`,
    id, author, content, style, c.ip, c.session.hash, c.now, chars, anonymous ? 1 : 0, requestId,
  );
  if (!row) {
    // 并发的重复提交：另一个请求刚插入了同一个 request_id
    const dup = await c.db.first("SELECT id, author, style, anonymous FROM messages WHERE tree_id = ? AND request_id = ?", id, requestId);
    return json({ id: dup.id, author: dup.author, style: dup.style, anonymous: !!dup.anonymous, duplicate: true });
  }

  // 留言已经落库。之后的通知逻辑出任何问题都不能影响这次提交的结果。
  try {
    if (tree.email && tree.email_verified_at && tree.notify_realtime) {
      const due = await ensureDigestJob(c.db, tree, c.now);
      if (due) {
        const budget = config(c.env).queryBudget - c.db.count;
        c.ctx.waitUntil(processQueue(c.env, { maxJobs: 2, queryBudget: budget }).catch((e) =>
          console.error(JSON.stringify({ evt: "queue_error", msg: String(e?.message || e).slice(0, 200) }))));
      }
    }
  } catch (e) {
    console.error(JSON.stringify({ evt: "enqueue_error", msg: String(e?.message || e).slice(0, 200) }));
  }

  return json({ id: row.id, author, style, anonymous });
}

// ---------- 主人视图 ----------
async function ownerView(c, id) {
  const tree = await ownerTree(c, id,
    `t.id, t.name, t.email, t.email_verified_at, t.notify, t.notify_realtime,
     v.email AS pending_email, v.expires_at AS pending_expires`);
  if (tree instanceof Response) return tree;

  const open = isUnlocked(c.env, c.now);
  // 解锁前 SQL 里就不取 content，正文不会离开数据库
  const letters = await c.db.all(
    `SELECT id, author, anonymous, style, char_count, created_at${open ? ", content" : ""}
       FROM messages WHERE tree_id = ? ORDER BY id LIMIT ?`,
    id, MAX_MESSAGES_PER_TREE,
  );
  const totalChars = letters.reduce((s, l) => s + (l.char_count || 0), 0);
  const verified = !!(tree.email && tree.email_verified_at);
  return json({
    id: tree.id,
    name: tree.name,
    unlocked: open,
    unlockAt: unlockAt(c.env),
    now: c.now,
    count: letters.length,
    totalChars,
    letters: letters.map((l) => ({
      id: l.id,
      author: l.author,
      anonymous: !!l.anonymous,
      style: l.style,
      chars: l.char_count || 0,
      created_at: l.created_at,
      ...(open ? { content: l.content } : {}),
    })),
    email: {
      address: verified ? maskEmail(tree.email) : null,
      verified,
      christmas: verified && !!tree.notify,
      realtime: verified && !!tree.notify_realtime,
      pending: tree.pending_email && tree.pending_expires > c.now ? maskEmail(tree.pending_email) : null,
    },
  });
}

// 旧接口（上一版前端在用）：解锁前 423，解锁后返回正文
async function legacyMessages(c, id) {
  const tree = await ownerTree(c, id, "t.id");
  if (tree instanceof Response) return tree;
  if (!isUnlocked(c.env, c.now)) return json({ locked: true, unlockAt: unlockAt(c.env), now: c.now }, 423);
  const messages = await c.db.all(
    "SELECT id, author, content, style, created_at FROM messages WHERE tree_id = ? ORDER BY id LIMIT ?", id, MAX_MESSAGES_PER_TREE,
  );
  return json({ locked: false, messages });
}

async function updateSettings(c, id) {
  const tree = await ownerTree(c, id, "t.id, t.email, t.email_verified_at");
  if (tree instanceof Response) return tree;
  if (!tree.email || !tree.email_verified_at) return json({ error: "先验证邮箱" }, 400);
  const body = await readBody(c.request);
  if (!body) return json({ error: "请求格式不对" }, 400);
  const sets = [], binds = [];
  if (typeof body.christmas === "boolean") { sets.push("notify = ?"); binds.push(body.christmas ? 1 : 0); }
  if (typeof body.realtime === "boolean") { sets.push("notify_realtime = ?"); binds.push(body.realtime ? 1 : 0); }
  if (!sets.length) return json({ error: "没有要改的设置" }, 400);
  await c.db.run(`UPDATE trees SET ${sets.join(", ")} WHERE id = ?`, ...binds, id);
  return json({ ok: true });
}

// ---------- 邮箱验证 ----------
async function emailStart(c, id) {
  const tree = await ownerTree(c, id, "t.id");
  if (tree instanceof Response) return tree;
  const body = await readBody(c.request);
  if (!body) return json({ error: "请求格式不对" }, 400);
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!isEmail(email)) return json({ error: "邮箱格式不太对" }, 400);
  const r = await startVerification(c, id, { email, christmas: body.christmas !== false, realtime: body.realtime !== false });
  return json(r.data, r.status);
}

// 发验证码。返回 { ok, status, data }，不直接返回 Response，方便建树时复用。
async function startVerification(c, id, { email, christmas, realtime }) {
  const fail = (status, error, extra = {}) => ({ ok: false, status, data: { error, ...extra } });

  // 冷却期判断和写入是同一条语句：并发的两次请求只有一次能拿到发送资格
  const code = randomCode();
  const claimed = await c.db.first(
    `INSERT INTO email_verifications (tree_id, email, code_hash, want_christmas, want_realtime, attempts, expires_at, last_sent_at, created_at)
     VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)
     ON CONFLICT(tree_id) DO UPDATE SET email = excluded.email, code_hash = excluded.code_hash,
       want_christmas = excluded.want_christmas, want_realtime = excluded.want_realtime, attempts = 0,
       expires_at = excluded.expires_at, last_sent_at = excluded.last_sent_at
     WHERE email_verifications.last_sent_at <= ?
     RETURNING tree_id`,
    id, email, await codeHash(c.env, id, code), christmas ? 1 : 0, realtime ? 1 : 0,
    c.now + CODE_TTL, c.now, c.now, c.now - CODE_COOLDOWN,
  );
  if (!claimed) {
    const row = await c.db.first("SELECT last_sent_at FROM email_verifications WHERE tree_id = ?", id);
    const wait = Math.max(1, Math.ceil((CODE_COOLDOWN - (c.now - (row?.last_sent_at || c.now))) / 1000));
    return fail(429, `${wait} 秒后才能重新发送`, { retryAfter: wait });
  }

  const [perTree, perEmail, perIp] = (await c.db.batch([
    hitStmt(c.db, `code:t:${id}`, DAY, c.now),
    hitStmt(c.db, `code:e:${(await sha256Hex(email)).slice(0, 32)}`, DAY, c.now),
    hitStmt(c.db, `code:ip:${c.ip}`, HOUR, c.now),
  ])).map((r) => r.results[0].count);
  const abort = async (status, error) => {
    await c.db.run("DELETE FROM email_verifications WHERE tree_id = ? AND last_sent_at = ?", id, c.now);
    return fail(status, error);
  };
  if (perTree > LIMITS.codePerTreeDay || perEmail > LIMITS.codePerEmailDay || perIp > LIMITS.codePerIpHour) {
    return abort(429, "验证码发得太频繁了，明天再试");
  }
  if ((await quotaToday(c.db, c.now)) >= config(c.env).dailyLimit) {
    return abort(503, "今天的邮件额度用完了，明天再来验证吧。树照常能用。");
  }

  let res;
  try {
    res = await sendMail(c.env, { to: email, ...verifyMail({ code }) });
  } catch (e) {
    res = { outcome: "uncertain", code: "Exception" };
  }
  if (res.outcome === "sent" || res.outcome === "uncertain") {
    await c.db.batch([quotaStmt(c.db, c.now, res.outcome === "sent" ? 1 : 0, res.outcome === "uncertain" ? 1 : 0)]);
    return { ok: true, status: 200, data: { email: maskEmail(email), cooldown: CODE_COOLDOWN / 1000, expiresIn: CODE_TTL / 1000 } };
  }
  console.log(JSON.stringify({ evt: "verify_send_failed", outcome: res.outcome, code: res.code || null }));
  return abort(502, "验证码没发出去，过一会儿再试");
}

async function emailVerify(c, id) {
  const tree = await ownerTree(c, id,
    "t.id, t.name, v.email AS v_email, v.code_hash, v.attempts, v.expires_at, v.want_christmas, v.want_realtime");
  if (tree instanceof Response) return tree;
  const body = await readBody(c.request);
  const code = typeof body?.code === "string" ? body.code.replace(/\s+/g, "") : "";
  if (!tree.v_email || tree.expires_at <= c.now) return json({ error: "验证码过期了，重新获取一个吧" }, 400);

  // 先原子地占用一次尝试机会：并发请求也不能突破 5 次上限
  const slot = await c.db.first(
    "UPDATE email_verifications SET attempts = attempts + 1 WHERE tree_id = ? AND attempts < ? AND expires_at > ? RETURNING attempts",
    id, CODE_MAX_ATTEMPTS, c.now,
  );
  if (!slot) return json({ error: "错太多次了，重新获取验证码吧" }, 429);
  if (!/^\d{6}$/.test(code) || !safeEqual(await codeHash(c.env, id, code), tree.code_hash)) {
    const left = CODE_MAX_ATTEMPTS - slot.attempts;
    return json({ error: left > 0 ? `验证码不对，还能试 ${left} 次` : "错太多次了，重新获取验证码吧" }, 400);
  }

  // 验证码只能被消费一次：并发的两次正确提交，只有删掉这一行的那一次继续往下走（只发一封确认信）
  const consumed = await c.db.first(
    "DELETE FROM email_verifications WHERE tree_id = ? AND code_hash = ? RETURNING email", id, tree.code_hash,
  );
  if (!consumed) return json({ verified: true, email: maskEmail(tree.v_email), createdMail: "skipped" });
  await c.db.run(
    `UPDATE trees SET email = ?, email_verified_at = ?, notify = ?, notify_realtime = ?, last_digest_at = NULL,
            digest_cursor = (SELECT COALESCE(MAX(id), 0) FROM messages WHERE tree_id = ?)
      WHERE id = ?`,
    tree.v_email, c.now, tree.want_christmas, tree.want_realtime, id, id,
  );

  // 主人链接只在这里出现一次：key 来自请求头，服务器不保存明文，所以不能放进任务队列以后再发
  let createdOutcome = "skipped";
  if ((await quotaToday(c.db, c.now)) < config(c.env).dailyLimit) {
    const share = `${siteUrl(c.env)}/t/${id}`;
    const res = await sendMail(c.env, {
      to: tree.v_email,
      ...createdMail({
        treeName: tree.name, shareUrl: share, ownerUrl: `${share}#k=${bearer(c.request)}`,
        christmas: !!tree.want_christmas, realtime: !!tree.want_realtime,
      }),
    });
    createdOutcome = res.outcome;
    if (res.outcome === "sent" || res.outcome === "uncertain") {
      await c.db.batch([quotaStmt(c.db, c.now, res.outcome === "sent" ? 1 : 0, res.outcome === "uncertain" ? 1 : 0)]);
    }
  }
  return json({ verified: true, email: maskEmail(tree.v_email), createdMail: createdOutcome });
}

async function emailRemove(c, id) {
  const tree = await ownerTree(c, id, "t.id");
  if (tree instanceof Response) return tree;
  await c.db.batch([
    c.db.stmt("UPDATE trees SET email = NULL, email_verified_at = NULL, notify = 0 WHERE id = ?", id),
    c.db.stmt("DELETE FROM email_verifications WHERE tree_id = ?", id),
  ]);
  return json({ ok: true });
}

async function unsubscribe(c) {
  const body = await readBody(c.request);
  const id = typeof body?.tree === "string" ? body.tree : "";
  const hits = await hit(c.db, `unsub:ip:${c.ip}`, HOUR, c.now);
  if (hits > 30) return json({ error: "操作太频繁" }, 429);
  if (!id || !(await checkUnsubscribeSig(c.env, id, body.sig))) return json({ error: "链接无效或已过期" }, 403);
  await c.db.run("UPDATE trees SET notify_realtime = 0 WHERE id = ?", id);
  return json({ ok: true });
}

// ---------- 主人删除整棵树 ----------
async function deleteTreeByOwner(c, id) {
  const tree = await ownerTree(c, id, "t.id, t.name");
  if (tree instanceof Response) return tree;
  const body = await readBody(c.request);
  if (normalizeText(body?.confirm) !== tree.name) return json({ error: "输入的树名不一致" }, 400);
  await deleteTree(c.db, id);
  return json({ ok: true });
}

// 按外键依赖顺序删除一棵树的全部数据
export async function deleteTree(db, id) {
  await db.batch([
    db.stmt("DELETE FROM mail_jobs WHERE tree_id = ?", id),
    db.stmt("DELETE FROM email_verifications WHERE tree_id = ?", id),
    db.stmt("DELETE FROM messages WHERE tree_id = ?", id),
    db.stmt("DELETE FROM trees WHERE id = ?", id),
  ]);
}

// ---------- 联系 / 举报 ----------
const REPORT_CATEGORIES = new Set(["illegal", "harassment", "privacy", "other", "contact"]);
async function createReport(c) {
  const body = await readBody(c.request);
  if (!body) return json({ error: "请求格式不对" }, 400);
  const category = REPORT_CATEGORIES.has(body.category) ? body.category : null;
  const treeId = typeof body.tree === "string" && /^[A-Za-z0-9]{4,16}$/.test(body.tree) ? body.tree : null;
  const messageId = Number.isInteger(body.message) && body.message > 0 ? body.message : null;
  const detail = normalizeText(body.detail, { multiline: true });
  const contact = normalizeText(body.contact);
  if (!category) return json({ error: "选一下类型" }, 400);
  if (!detail) return json({ error: "写一下具体情况" }, 400);
  if (countChars(detail) > 500 || countChars(contact) > 100) return json({ error: "内容太长了" }, 400);

  const [perIp, perSession] = (await c.db.batch([
    hitStmt(c.db, `report:ip:${c.ip}`, HOUR, c.now),
    hitStmt(c.db, `report:s:${c.session.hash}`, DAY, c.now),
  ])).map((r) => r.results[0].count);
  if (perIp > 20 || perSession > 10) return json({ error: "提交得太频繁了，稍后再试" }, 429);

  const row = await c.db.first(
    "INSERT INTO reports (category, tree_id, message_id, detail, contact, ip_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id",
    category, treeId, messageId, detail, contact || null, c.ip, c.now,
  );
  // 通知运营者有新举报（配置了 REPORT_NOTIFY_EMAIL 才发）。发不出去不影响举报已保存。
  if (c.env.REPORT_NOTIFY_EMAIL) {
    c.ctx.waitUntil((async () => {
      if ((await quotaToday(c.db, c.now)) >= config(c.env).dailyLimit) return;
      const res = await sendMail(c.env, { to: c.env.REPORT_NOTIFY_EMAIL, ...reportNoticeMail({ id: row.id, category, treeId, messageId, siteUrl: siteUrl(c.env) }) });
      if (res.outcome === "sent" || res.outcome === "uncertain") {
        await c.db.batch([quotaStmt(c.db, c.now, res.outcome === "sent" ? 1 : 0, res.outcome === "uncertain" ? 1 : 0)]);
      }
    })().catch((e) => console.error(JSON.stringify({ evt: "report_notify_error", msg: String(e?.message || e).slice(0, 200) }))));
  }
  return json({ ok: true });
}

// ---------- 诊断（需要 ADMIN_TOKEN） ----------
async function isAdmin(c) {
  if (!c.env.ADMIN_TOKEN) return false;
  return safeEqual(await sha256Hex(bearer(c.request)), await sha256Hex(c.env.ADMIN_TOKEN));
}

async function adminReports(c) {
  if (!(await isAdmin(c))) return json({ error: "Not found" }, 404);
  const status = c.url.searchParams.get("status") === "all" ? null : "open";
  const rows = await c.db.all(
    `SELECT r.*, t.name AS tree_name, m.author AS message_author, m.created_at AS message_created_at
       FROM reports r LEFT JOIN trees t ON t.id = r.tree_id LEFT JOIN messages m ON m.id = r.message_id
      ${status ? "WHERE r.status = 'open'" : ""} ORDER BY r.id DESC LIMIT 100`,
  );
  return json({ reports: rows.map(({ ip_hash, ...r }) => r) });
}

async function adminResolveReport(c, id) {
  if (!(await isAdmin(c))) return json({ error: "Not found" }, 404);
  const body = await readBody(c.request);
  await c.db.run("UPDATE reports SET status = 'resolved', note = ?, handled_at = ? WHERE id = ?",
    normalizeText(body?.note).slice(0, 200) || null, c.now, Number(id));
  return json({ ok: true });
}

async function adminDeleteMessage(c, id) {
  if (!(await isAdmin(c))) return json({ error: "Not found" }, 404);
  const r = await c.db.run("DELETE FROM messages WHERE id = ?", Number(id));
  console.log(JSON.stringify({ evt: "admin_delete_message", id: Number(id), changes: r.meta.changes }));
  return json({ ok: true, deleted: r.meta.changes });
}

async function adminDeleteTree(c, id) {
  if (!(await isAdmin(c))) return json({ error: "Not found" }, 404);
  await deleteTree(c.db, id);
  console.log(JSON.stringify({ evt: "admin_delete_tree", id }));
  return json({ ok: true });
}

async function adminMail(c) {
  if (!(await isAdmin(c))) return json({ error: "Not found" }, 404);
  const [byStatus, quota, recent] = await Promise.all([
    c.db.all("SELECT kind, status, COUNT(*) AS n FROM mail_jobs GROUP BY kind, status ORDER BY kind, status"),
    c.db.all("SELECT day, sent, uncertain FROM mail_quota ORDER BY day DESC LIMIT 7"),
    c.db.all(`SELECT id, kind, status, attempts, last_error, not_before, updated_at FROM mail_jobs
               WHERE status IN ('pending', 'sending', 'failed', 'uncertain') ORDER BY updated_at DESC LIMIT 30`),
  ]);
  return json({ now: c.now, config: config(c.env), byStatus, quota, recent });
}

// ---------- 活动结束与数据清除 ----------
// PURGE_AFTER（UTC 时间）之后：不再接受新树和新留言，定时任务删除全部树、留言、邮箱和邮件记录。
// 未设置时永远不会自动删除。
export function purgeAt(env) {
  const t = Date.parse(env.PURGE_AFTER || "");
  return Number.isFinite(t) ? t : null;
}
function isClosed(env, now) {
  const t = purgeAt(env);
  return t !== null && now >= t;
}
function closedResponse() {
  return json({ error: "今年的圣诞树活动已经结束，数据已按隐私政策删除" }, 410);
}

export async function purgeAll(db) {
  await db.batch([
    db.stmt("DELETE FROM mail_jobs"),
    db.stmt("DELETE FROM email_verifications"),
    db.stmt("DELETE FROM messages"),
    db.stmt("DELETE FROM trees"),
    db.stmt("DELETE FROM rate_limits"),
    db.stmt("DELETE FROM mail_quota"),
    db.stmt("DELETE FROM reports WHERE status = 'resolved'"),
  ]);
}

// ---------- helpers ----------
// 只给本地端到端测试读取模拟邮件：必须同时是 mock 邮件模式并显式打开 DEV_OUTBOX，生产环境两者都不设
function devOutboxEnabled(env) {
  return env.MAIL_MODE === "mock" && env.DEV_OUTBOX === "1";
}

function bearer(request) {
  const auth = request.headers.get("authorization") || "";
  return auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
}

// 校验主人 key，并顺便取出需要的字段（t = trees, v = email_verifications）
async function ownerTree(c, id, fields) {
  const key = bearer(c.request);
  if (!key || key.length > 100) return json({ error: "只有树的主人能这样做" }, 403);
  const row = await c.db.first(
    `SELECT t.owner_hash AS __h, ${fields}
       FROM trees t LEFT JOIN email_verifications v ON v.tree_id = t.id WHERE t.id = ?`, id,
  );
  if (!row) return json({ error: "这棵树不存在" }, 404);
  if (!safeEqual(await sha256Hex(key), row.__h)) return json({ error: "只有树的主人能这样做" }, 403);
  delete row.__h;
  return row;
}

async function codeHash(env, treeId, code) {
  return sha256Hex(`code|${treeId}|${code}|${env.IP_SALT || "xmas-tree"}`);
}

async function readBody(request) {
  const len = Number(request.headers.get("content-length") || 0);
  if (len > MAX_BODY_BYTES) return null;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) return null;
    const v = JSON.parse(text);
    return v && typeof v === "object" ? v : null;
  } catch { return null; }
}

async function ipHash(request, env) {
  const ip = request.headers.get("cf-connecting-ip") || "local";
  return (await sha256Hex(`ip|${ip}|${env.IP_SALT || "xmas-tree"}`)).slice(0, 32);
}

async function getSession(request, env) {
  const m = /(?:^|;\s*)xt_sid=([A-Za-z0-9_-]{20,64})/.exec(request.headers.get("cookie") || "");
  const sid = m ? m[1] : randomToken(18);
  return { sid, isNew: !m, hash: (await sha256Hex(`sid|${sid}|${env.IP_SALT || "xmas-tree"}`)).slice(0, 32) };
}
