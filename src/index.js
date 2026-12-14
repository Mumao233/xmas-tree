// 平安夜圣诞树 · Cloudflare Worker 入口
// 静态资源由 assets 提供；/api/* 和私密页面（/t/*、/u/*）先经过这里。

import {
  Db, json, nowMs, unlockAt, isUnlocked, NO_STORE, CSP, isEmail, maskEmail,
  randomId, randomToken, randomCode, sha256Hex, hmacB64url, safeEqual, hit, hitStmt, esc, bjDay,
} from "./lib/util.js";
import { normalizeText, countChars, MAX_CHARS, MAX_NAME, MAX_CODE_UNITS, ANON_NAME } from "../public/text.js";
import { sendWithQuota } from "./lib/delivery.js";
import { verifyMail, createdMail, reportNoticeMail } from "./lib/templates.js";
import { cleanupExpiredVerifications } from "./lib/email-maintenance.js";
import { repairLegacyLengths } from "./lib/legacy-lengths.js";
import { mailView, mailViewPage } from "./lib/mail-view.js";
import { ingress, localMode, productionReady } from "./lib/entry.js";
import { adminPage, consoleApi, audit, checkAdmin, countView } from "./lib/admin.js";
import { adminMail } from "./lib/admin-data.js";
import { SITE, beianEnabled, footerHtml } from "./lib/site.js";
import {
  processQueue, enqueueChristmas, config,
  siteUrl, checkUnsubscribeSig,
} from "./lib/queue.js";

const STYLE_COUNT = 6;
const MAX_MESSAGES_PER_TREE = 1000;
const MAX_BODY_BYTES = 64 * 1024;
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
  codePerSessionHour: 10,
};

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    try {
      const gate = ingress(request, env, url);
      if (gate instanceof Response) return gate;
      if (request.method === "POST") {
        const origin = request.headers.get("origin");
        if (origin && origin !== env.SITE_URL) return json({ error: "请求来源无效" }, 403);
      }
      if (path.startsWith("/api/")) return await api(request, env, ctx, url, gate.ip);
      if (!["GET", "HEAD"].includes(request.method)) return json({ error: "请求方法无效" }, 405);
      if (/^\/mail-view\/[A-Za-z0-9]{8}$/.test(path)) return mailViewPage();
      if (path === "/admin" || path === "/admin/" || path === "/admin.html") return await adminPage(env, url);
      if (isPagePath(path)) {
        const res = await page(request, env, url);
        if (request.method === "GET" && res.ok && !path.startsWith("/u/") &&
            (!path.startsWith("/t/") || /^\/t\/[a-zA-Z0-9]{8}\/*$/.test(path))) ctx.waitUntil(countView(env));
        return res;
      }
      const res = await env.ASSETS.fetch(new Request(url.origin + path, { method: request.method }));
      if (res.status >= 300 && res.status < 400) return json({ error: "找不到这个页面" }, 404);
      return res;
    } catch (err) {
      if (err instanceof PayloadTooLarge) return json({ error: "请求超过 64 KiB" }, 413);
      console.error(JSON.stringify({ evt: "request_failed" }));
      return json({ error: "服务器开小差了，稍后再试" }, 500);
    }
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(runScheduled(env, event.scheduledTime));
  },
};

export async function runScheduled(env, scheduledTime) {
  if (!productionReady(env)) return { disabled: true };
  const db = new Db(env.DB);
  const now = nowMs(env);
  const at = unlockAt(env);
  if (env.ENABLE_AUTO_PURGE === "1" && purgeAt(env) !== null && now >= purgeAt(env)) {
    await purgeAll(db, now);
    console.log(JSON.stringify({ evt: "purge_all" }));
    return { purged: true };
  }
  await cleanupExpiredVerifications(db, now);
  const repaired = await repairLegacyLengths(db);

  const flags = await db.first("SELECT notifications FROM admin_state WHERE singleton=1");
  if (flags.notifications) env = { ...env, STOP_NOTIFICATIONS: "1" };
  if (now >= at && env.STOP_NOTIFICATIONS !== "1") await enqueueChristmas(db, now);
  // 每天北京时间 4 点左右清一次过期的限流计数
  const bjHour = new Date((scheduledTime || now) + 8 * HOUR).getUTCHours();
  const minute = new Date(scheduledTime || now).getUTCMinutes();
  const cleanup = bjHour === 4 && minute < 10;
  const stats = await processQueue(env, { db, queryBudget: config(env).queryBudget - db.count - (cleanup ? 5 : 1) });
  if (cleanup) {
    await db.batch([
      db.stmt("DELETE FROM rate_limits WHERE key IN (SELECT key FROM rate_limits WHERE window_start < ? LIMIT 2000)", now - 2 * DAY),
      db.stmt("DELETE FROM admin_sessions WHERE expires_at<=?", Date.now()),
      db.stmt("DELETE FROM admin_audit WHERE created_at<?", now - 30 * DAY),
      db.stmt("DELETE FROM admin_days WHERE day<?", bjDay(now - 30 * DAY)),
    ]);
  }
  await db.run("UPDATE admin_state SET last_cron=MAX(COALESCE(last_cron,0), ?) WHERE singleton=1", now);
  return { ...stats, repaired };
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
  const res = await env.ASSETS.fetch(new Request(new URL(asset, url)));
  if (!res.ok || !(res.headers.get("content-type") || "").includes("text/html")) return res;

  const beian = beianEnabled(env, localMode(env) ? url.hostname : new URL(env.SITE_URL).hostname);
  let psbIcon = false;
  if (beian) {
    const icon = await env.ASSETS.fetch(new Request(new URL(SITE.psb.icon, url)));
    psbIcon = icon.ok && (icon.headers.get("content-type") || "").startsWith("image/");
    await icon.body?.cancel();
  }
  const footer = footerHtml({ beian, psbIcon });
  const rewrite = new HTMLRewriter()
    .on("head", { element(el) {
      el.append('<meta name="site-url" content="' + esc(env.SITE_URL) + '">', { html: true });
    } })
    .on("#site-footer", { element(el) { el.setInnerContent(footer, { html: true }); } });
  const match = /^\/t\/([a-zA-Z0-9]{8})$/.exec(clean);
  if (match) {
    const tree = await env.DB.prepare("SELECT name FROM trees WHERE id = ?").bind(match[1]).first();
    if (!tree) return json({ error: "这棵树不存在" }, 404);
    const title = tree.name + "的圣诞树 · 平安夜来信";
    const description = "给这棵树挂一颗圣诞球，留一句祝福。北京时间 12 月 24 日 20:00 拆信。";
    const share = env.SITE_URL + "/t/" + match[1];
    const tags = { "og:title": title, "og:description": description, "og:image": env.SITE_URL + "/img/share-cover.png",
      "og:url": share, "og:type": "website" };
    rewrite.on("title", { element(el) { el.setInnerContent(title); } })
      .on('meta[name="description"]', { element(el) { el.setAttribute("content", description); } })
      .on("head", { element(el) {
        const og = Object.entries(tags).map(([key, value]) => '<meta property="' + key + '" content="' + esc(value) + '">').join("");
        el.append(og + '<link rel="canonical" href="' + esc(share) + '"><meta name="twitter:card" content="summary_large_image">', { html: true });
      } });
  }
  const out = rewrite.transform(new Response(res.body, res));
  const headers = new Headers(out.headers);
  headers.set("content-security-policy", CSP);
  headers.set("x-content-type-options", "nosniff");
  headers.set("referrer-policy", "no-referrer");
  headers.set("x-frame-options", "DENY");
  headers.delete("etag");
  headers.delete("content-length");
  headers.delete("last-modified");
  if (isPrivate) for (const [k, v] of Object.entries(NO_STORE)) headers.set(k, v);
  else headers.set("cache-control", "public, max-age=0, must-revalidate");
  return new Response(out.body, { status: res.status, headers });
}

// ---------- 路由 ----------
async function api(request, env, ctx, url, clientIp) {
  const db = new Db(env.DB);
  const session = await getSession(request, env);
  const p = url.pathname.split("/").filter(Boolean); // ["api", ...]
  const m = request.method;
  const c = { request, env, ctx, db, session, url, now: nowMs(env), ip: await ipHash(clientIp, env) };

  if (m === "POST" && !/^application\/json\b/i.test(request.headers.get("content-type") || "")) {
    return json({ error: "请求格式不对" }, 415);
  }

  if (p[1] === "admin") {
    if (p[2] === "console") return consoleApi(c, p.slice(3), bearer(request), {
      readBody, purgeAt: purgeAt(env), resolve: adminResolveReport, removeTree: adminDeleteTree, removeMessage: adminDeleteMessage,
    });
    if (!await checkAdmin(c, bearer(request))) return json({ error: "Not found" }, 404);
    c.actor = "api";
  }
  let res;
  if (p[1] === "trees" && p.length === 2 && m === "POST") res = await createTree(c);
  else if (p[1] === "trees" && p.length === 3 && m === "GET") res = await getTree(c, p[2]);
  else if (p[1] === "trees" && p[3] === "messages" && p.length === 4 && m === "POST") res = await addMessage(c, p[2]);
  else if (p[1] === "trees" && p[3] === "messages" && p.length === 4 && m === "GET") res = await legacyMessages(c, p[2]);
  else if (p[1] === "trees" && p[3] === "mail-view" && p.length === 4 && m === "POST") res = await mailView(c, p[2]);
  else if (p[1] === "trees" && p[3] === "letters" && p.length === 5 && m === "GET") res = await ownerLetter(c, p[2], p[4]);
  else if (p[1] === "trees" && p[3] === "export" && p.length === 4 && m === "GET") res = await exportLetters(c, p[2]);
  else if (p[1] === "trees" && p[3] === "owner" && p.length === 4 && m === "GET") res = await ownerView(c, p[2]);
  else if (p[1] === "trees" && p[3] === "settings" && p.length === 4 && m === "POST") res = await updateSettings(c, p[2]);
  else if (p[1] === "trees" && p.length === 5 && p[3] === "email" && p[4] === "start" && m === "POST") res = await emailStart(c, p[2]);
  else if (p[1] === "trees" && p.length === 5 && p[3] === "email" && p[4] === "verify" && m === "POST") res = await emailVerify(c, p[2]);
  else if (p[1] === "trees" && p.length === 5 && p[3] === "email" && p[4] === "confirmation" && m === "POST") res = await emailConfirmation(c, p[2]);
  else if (p[1] === "trees" && p.length === 5 && p[3] === "email" && p[4] === "remove" && m === "POST") res = await emailRemove(c, p[2]);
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
  if (operationClosed(c.env, "STOP_NEW_TREES", c.now)) return closedResponse();
  const body = await readBody(c.request);
  if (!body) return json({ error: "请求格式不对" }, 400);
  const name = normalizeText(body.name);
  if (name.length > 256) return json({ error: "名字过长" }, 400);
  const n = countChars(name);
  if (!n) return json({ error: "先写上你的名字" }, 400);
  if (n > MAX_NAME) return json({ error: `名字最多 ${MAX_NAME} 个字` }, 400);
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (email && !isEmail(email)) return json({ error: "邮箱格式不太对" }, 400);

  if (!(await c.db.first("SELECT 1 FROM admin_state WHERE singleton=1 AND trees=0"))) return closedResponse();
  const [ipCount, sCount] = (await c.db.batch([
    hitStmt(c.db, `tree:ip:${c.ip}`, DAY, c.now),
    hitStmt(c.db, `tree:s:${c.session.hash}`, DAY, c.now),
  ])).map((r) => r.results[0].count);
  if (ipCount > LIMITS.treePerIpDay || sCount > LIMITS.treePerSessionDay) {
    return json({ error: "今天种的树有点多啦，明天再来" }, 429);
  }

  const id = randomId(8);
  const key = randomToken();
  const created = await c.db.run(
    `INSERT INTO trees (id, name, owner_hash, notify, ip_hash, session_hash, created_at)
     SELECT ?, ?, ?, 0, ?, ?, ? FROM admin_state WHERE singleton=1 AND trees=0`,
    id, name, await sha256Hex(key), c.ip, c.session.hash, c.now,
  );

  if (!created.meta.changes) return closedResponse();
  let verification = null;
  if (email) {
    try {
      const r = await startVerification(c, id, { email, christmas: body.christmas !== false, realtime: body.realtime !== false });
      verification = r.ok ? { sent: true, ...r.data } : { sent: false, error: r.data.error, retryAfter: r.data.retryAfter || null };
    } catch {
      console.error(JSON.stringify({ evt: "create_verify_error" }));
      verification = { sent: false, error: "验证码暂时没发出去，可以稍后在主人页重新验证" };
    }
  }
  return json({ id, key, unlockAt: unlockAt(c.env), verification });
}

// ---------- 公开的树（谁都能看：名字、球、数量；不含字数和正文） ----------
async function getTree(c, id) {
  const tree = await c.db.first("SELECT id, name FROM trees WHERE id = ?", id);
  if (!tree) return json({ error: "这棵树不存在" }, 404);
  const ornaments = await c.db.all(
    "SELECT id, author, style FROM messages WHERE tree_id = ? ORDER BY id LIMIT ?", id, MAX_MESSAGES_PER_TREE,
  );
  return json({ id: tree.id, name: tree.name, count: ornaments.length, ornaments, unlocked: isUnlocked(c.env, c.now), unlockAt: unlockAt(c.env), now: c.now });
}

// ---------- 挂球 ----------
async function addMessage(c, id) {
  if (operationClosed(c.env, "STOP_NEW_MESSAGES", c.now)) return closedResponse();
  const body = await readBody(c.request);
  if (!body) return json({ error: "请求格式不对" }, 400);

  const anonymous = body.anonymous === true;
  const author = anonymous ? ANON_NAME : normalizeText(body.author);
  const content = normalizeText(body.content, { multiline: true });
  if (content.length > MAX_CODE_UNITS || author.length > 256) return json({ error: "文字组合过长" }, 400);
  const chars = countChars(content);
  let style = Number.parseInt(body.style, 10);
  if (!(style >= 0 && style < STYLE_COUNT)) style = 0;
  const requestId = typeof body.requestId === "string" && /^[A-Za-z0-9-]{8,64}$/.test(body.requestId) ? body.requestId : null;

  if (!author) return json({ error: "写上你的名字，或者选择匿名" }, 400);
  if (countChars(author) > MAX_NAME) return json({ error: `名字最多 ${MAX_NAME} 个字` }, 400);
  if (!content.trim()) return json({ error: "留言还是空的" }, 400);
  if (chars > MAX_CHARS || content.length > MAX_CODE_UNITS) {
    return json({ error: `留言最多 ${MAX_CHARS.toLocaleString("en-US")} 字，现在是 ${chars.toLocaleString("en-US")} 字`, chars, max: MAX_CHARS }, 400);
  }

  const tree = await c.db.first(
    `SELECT id, (SELECT messages FROM admin_state WHERE singleton=1) AS paused,
            (SELECT COUNT(*) FROM messages WHERE tree_id = trees.id) AS n
       FROM trees WHERE id = ?`, id,
  );
  if (!tree) return json({ error: "这棵树不存在" }, 404);

  if (tree.paused !== 0) return closedResponse();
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
     SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM trees WHERE id = ?)
       AND EXISTS (SELECT 1 FROM admin_state WHERE singleton=1 AND messages=0)
       AND (SELECT COUNT(*) FROM messages WHERE tree_id = ?) < ?
     ON CONFLICT(tree_id, request_id) DO NOTHING
     RETURNING id`,
    id, author, content, style, c.ip, c.session.hash, c.now, chars, anonymous ? 1 : 0, requestId, id, id, MAX_MESSAGES_PER_TREE,
  );
  if (!row) {
    // 并发的重复提交：另一个请求刚插入了同一个 request_id
    const dup = await c.db.first("SELECT id, author, style, anonymous FROM messages WHERE tree_id = ? AND request_id = ?", id, requestId);
    if (!dup) return json({ error: "这棵树已关闭或挂满" }, 409);
    return json({ id: dup.id, author: dup.author, style: dup.style, anonymous: !!dup.anonymous, duplicate: true });
  }

  // D1 inserts the digest outbox with the message in one transaction.
  return json({ id: row.id, author, style, anonymous });
}

// ---------- 主人视图 ----------
async function ownerView(c, id) {
  const tree = await ownerTree(c, id,
    `t.id, t.name, t.activity_revision, t.email, t.email_verified_at, t.notify, t.notify_realtime,
     v.email AS pending_email, v.expires_at AS pending_expires`);
  if (tree instanceof Response) return tree;

  const open = isUnlocked(c.env, c.now);
  const pending = tree.pending_expires > c.now ? tree.pending_email : null;
  const revision = (await sha256Hex(JSON.stringify([tree.activity_revision, open, tree.email, tree.email_verified_at,
    tree.notify, tree.notify_realtime, pending]))).slice(0, 24);
  if (c.url.searchParams.get("since") === revision) {
    return json({ unchanged: true, revision, now: c.now, unlocked: open, unlockAt: unlockAt(c.env) });
  }
  const many = open && await c.db.first("SELECT 1 FROM messages WHERE tree_id=? LIMIT 1 OFFSET 25", id);
  const includeBodies = open && !many;
  // 解锁前 SQL 里就不取 content，正文不会离开数据库
  const letters = await c.db.all(
    `SELECT id, author, anonymous, style, char_count, created_at${includeBodies ? ", content" : ""}
       FROM messages WHERE tree_id = ? ORDER BY id LIMIT ?`,
    id, MAX_MESSAGES_PER_TREE,
  );
  const totalChars = letters.reduce((s, l) => s + (l.char_count || 0), 0);
  const verified = !!(tree.email && tree.email_verified_at);
  return json({
    id: tree.id,
    name: tree.name,
    revision,
    bodyPaged: !!many,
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
      ...(includeBodies ? { content: l.content } : {}),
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
  const { last } = await c.db.first("SELECT MAX(id) AS last FROM messages WHERE tree_id=?", id);
  let cursor = 0;
  const encode = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) { controller.enqueue(encode.encode('{"locked":false,"messages":[')); },
    async pull(controller) {
      if (last !== null && cursor < last) {
        const rows = await c.db.all(`SELECT id,author,content,style,created_at FROM messages
          WHERE tree_id=? AND id>? AND id<=? ORDER BY id LIMIT 25`, id, cursor, last);
        if (rows.length) {
          const segment = rows.map(row => JSON.stringify(row)).join(",");
          controller.enqueue(encode.encode((cursor ? "," : "") + segment));
          cursor = rows.at(-1).id;
          if (cursor < last && rows.length === 25) return;
        }
      }
      controller.enqueue(encode.encode("]}"));
      controller.close();
    },
  });
  return new Response(stream, {headers: {...NO_STORE, "content-type": "application/json; charset=utf-8"}});
}

async function ownerLetter(c, treeId, messageId) {
  const tree = await ownerTree(c, treeId, "t.id");
  if (tree instanceof Response) return tree;
  if (!isUnlocked(c.env, c.now)) return json({ locked: true, unlockAt: unlockAt(c.env), now: c.now }, 423);
  if (!/^[0-9]{1,15}$/.test(messageId)) return json({ error: "这封信不存在" }, 404);
  const row = await c.db.first(`SELECT id,author,style,anonymous,char_count AS chars,created_at,content FROM messages
    WHERE tree_id=? AND id=?`, treeId, Number(messageId));
  return row ? json({ letter: { ...row, anonymous: !!row.anonymous } }) : json({ error: "这封信不存在" }, 404);
}

async function exportLetters(c, id) {
  const tree = await ownerTree(c, id, "t.id, t.name");
  if (tree instanceof Response) return tree;
  if (!isUnlocked(c.env, c.now)) return json({ locked: true, unlockAt: unlockAt(c.env), now: c.now }, 423);
  const cursor = (key, fallback) => {
    const value = c.url.searchParams.get(key);
    if (value === null) return fallback;
    return /^\d{1,15}$/.test(value) ? Number(value) : NaN;
  };
  const after = cursor("after", 0);
  let snapshot = cursor("through", null);
  if (!Number.isFinite(after) || (snapshot !== null && !Number.isFinite(snapshot))) return json({ error: "分页参数无效" }, 400);
  if (snapshot === null) {
    const row = await c.db.first("SELECT MAX(id) AS last FROM messages WHERE tree_id=?", id);
    snapshot = row.last || 0;
  }
  const rows = await c.db.all(`SELECT id, author, anonymous, content, style, char_count, created_at FROM messages
    WHERE tree_id=? AND id>? AND id<=? ORDER BY id LIMIT 26`, id, after, snapshot);
  const messages = rows.slice(0, 25).map(row => ({ ...row, anonymous: !!row.anonymous }));
  return json({ locked: false, tree: { id, name: tree.name }, messages, snapshot, nextCursor: rows.length > 25 ? messages.at(-1).id : null });
}

async function updateSettings(c, id) {
  const tree = await ownerTree(c, id, "t.id, t.email_verified_at, t.email_version");
  if (tree instanceof Response) return tree;
  if (!tree.email_verified_at) return json({ error: "先验证邮箱" }, 400);
  const body = await readBody(c.request);
  if (!body) return json({ error: "请求格式不对" }, 400);
  const christmas = typeof body.christmas === "boolean" ? Number(body.christmas) : null;
  const realtime = typeof body.realtime === "boolean" ? Number(body.realtime) : null;
  if (christmas === null && realtime === null) return json({ error: "没有要改的设置" }, 400);
  const changed = await c.db.run(
    `UPDATE trees SET notify = COALESCE(?, notify), notify_realtime = COALESCE(?, notify_realtime)
      WHERE id = ? AND email_version = ? AND email_verified_at IS NOT NULL`,
    christmas, realtime, id, tree.email_version,
  );
  return changed.meta.changes ? json({ ok: true }) : mailboxChanged();
}

function mailboxChanged() {
  return json({ error: "邮箱状态已更新，请刷新后再试" }, 409);
}

// A new challenge leaves the previous verified mailbox and its settings active.
async function emailStart(c, id) {
  const tree = await ownerTree(c, id,
    "t.email_version, v.email AS previous_email, v.challenge_id AS previous_challenge, v.code_hash AS previous_hash");
  if (tree instanceof Response) return tree;
  const body = await readBody(c.request);
  if (!body) return json({ error: "请求格式不对" }, 400);
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!isEmail(email)) return json({ error: "邮箱格式不太对" }, 400);
  const r = await startVerification(c, id, {
    email, christmas: body.christmas !== false, realtime: body.realtime !== false,
    version: tree.email_version, previous: tree,
  });
  return json(r.data, r.status);
}

async function startVerification(c, id, { email, christmas, realtime, version = 0, previous = null }) {
  const fail = (status, error, extra = {}) => ({ ok: false, status, data: { error, ...extra } });
  if (!c.env.EMAIL_CODE_SECRET) return fail(503, "邮箱验证暂不可用，稍后再试");
  const challenge = randomToken(18);
  let code = randomCode();
  if (previous?.previous_challenge) {
    // A replacement must invalidate even the visible six digits, including a coincidental RNG repeat.
    while (safeEqual(previous.previous_hash,
      await codeHash(c.env, id, previous.previous_challenge, previous.previous_email, code))) code = randomCode();
  }
  const hash = await codeHash(c.env, id, challenge, email, code);
  const emailKey = await hmacB64url(c.env.EMAIL_CODE_SECRET, `rate:email:${email}`);
  const windowStart = (ms) => Math.floor(c.now / ms) * ms;
  const windows = [
    [`code:t:${id}`, windowStart(DAY), LIMITS.codePerTreeDay],
    [`code:e:${emailKey}`, windowStart(DAY), LIMITS.codePerEmailDay],
    [`code:ip:${c.ip}`, windowStart(HOUR), LIMITS.codePerIpHour],
    [`code:s:${c.session.hash}`, windowStart(HOUR), LIMITS.codePerSessionHour],
  ];
  const cte = "WITH windows(key, win, cap) AS (VALUES (?,?,?), (?,?,?), (?,?,?), (?,?,?))";
  // One transaction admits and counts a new challenge. A refused resend leaves the old code usable.
  const [claimed] = await c.db.batch([
    c.db.stmt(`${cte}
      INSERT INTO email_verifications
        (tree_id, email, email_version, challenge_id, code_hash, want_christmas, want_realtime, attempts, expires_at, last_sent_at, created_at)
      SELECT id, ?, email_version, ?, ?, ?, ?, 0, ?, ?, ? FROM trees
       WHERE id = ? AND email_version = ?
         AND COALESCE((SELECT challenge_id FROM email_verifications WHERE tree_id=trees.id), '')=?
         AND NOT EXISTS (
         SELECT 1 FROM windows JOIN rate_limits USING(key)
          WHERE rate_limits.window_start = windows.win AND rate_limits.count >= windows.cap)
      ON CONFLICT(tree_id) DO UPDATE SET email = excluded.email, email_version = excluded.email_version,
        challenge_id = excluded.challenge_id, code_hash = excluded.code_hash, want_christmas = excluded.want_christmas,
        want_realtime = excluded.want_realtime, attempts = 0, expires_at = excluded.expires_at,
        last_sent_at = excluded.last_sent_at, created_at = excluded.created_at
       WHERE email_verifications.last_sent_at <= ?
      RETURNING tree_id`,
      ...windows.flat(), email, challenge, hash, Number(christmas), Number(realtime),
      c.now + CODE_TTL, c.now, c.now, id, version, previous?.previous_challenge || "", c.now - CODE_COOLDOWN),
    c.db.stmt(`${cte}
      INSERT INTO rate_limits (key, window_start, count)
      SELECT key, win, 1 FROM windows WHERE EXISTS (
        SELECT 1 FROM email_verifications WHERE tree_id = ? AND challenge_id = ?)
      ON CONFLICT(key) DO UPDATE SET count =
        CASE WHEN rate_limits.window_start = excluded.window_start THEN rate_limits.count + 1 ELSE 1 END,
        window_start = excluded.window_start`, ...windows.flat(), id, challenge),
  ]);
  if (!claimed.results.length) {
    const row = await c.db.first(
      "SELECT t.email_version, v.challenge_id, v.last_sent_at FROM trees t LEFT JOIN email_verifications v ON v.tree_id=t.id WHERE t.id=?", id,
    );
    if (!row || row.email_version !== version) return fail(409, "邮箱状态已更新，请刷新后再试");
    const wait = Math.ceil(((row.last_sent_at || 0) + CODE_COOLDOWN - c.now) / 1000);
    if (wait > 0) return fail(429, `${wait} 秒后才能重新发送`, { retryAfter: wait });
    if ((row.challenge_id || "") !== (previous?.previous_challenge || "")) return fail(409, "验证码状态已更新，请刷新后再试");
    return fail(429, "验证码发得太频繁了，请稍后再试");
  }
  const guard = {
    sql: "SELECT 1 FROM email_verifications WHERE tree_id=? AND email_version=? AND challenge_id=? AND expires_at>?",
    binds: (dispatchTime) => [id, version, challenge, dispatchTime],
  };
  const res = await sendWithQuota(c.env, c.db, c.now, { to: email, ...verifyMail({ code, siteUrl: siteUrl(c.env) }) }, guard);
  if (res.outcome === "sent" || res.outcome === "uncertain") {
    return { ok: true, status: 200, data: {
      email: maskEmail(email), delivery: res.outcome, cooldown: CODE_COOLDOWN / 1000, expiresIn: CODE_TTL / 1000,
    } };
  }
  await c.db.run("DELETE FROM email_verifications WHERE tree_id = ? AND challenge_id = ?", id, challenge);
  if (res.outcome === "quota") return fail(503, "今天的邮件额度不足，稍后可以在主人页重新验证");
  return fail(502, "验证码没发出去，过一会儿再试");
}

async function emailVerify(c, id) {
  const tree = await ownerTree(c, id,
    `t.name, t.email_version, v.email AS v_email, v.challenge_id, v.code_hash,
     v.expires_at, v.want_christmas, v.want_realtime`);
  if (tree instanceof Response) return tree;
  if (!c.env.EMAIL_CODE_SECRET) return json({ error: "邮箱验证暂不可用" }, 503);
  const body = await readBody(c.request);
  const code = typeof body?.code === "string" ? body.code.trim() : "";
  if (!tree.challenge_id || !tree.v_email || tree.expires_at <= c.now) return json({ error: "验证码已失效，请重新获取" }, 400);
  const hash = await codeHash(c.env, id, tree.challenge_id, tree.v_email, code);
  if (!/^\d{6}$/.test(code) || !safeEqual(hash, tree.code_hash)) {
    const slot = await c.db.first(
      `UPDATE email_verifications SET attempts = attempts + 1
        WHERE tree_id=? AND challenge_id=? AND email_version=? AND expires_at>? AND attempts<? RETURNING attempts`,
      id, tree.challenge_id, tree.email_version, nowMs(c.env), CODE_MAX_ATTEMPTS,
    );
    if (!slot) return json({ error: "验证码已失效或尝试次数用完了，请重新获取" }, 429);
    const left = CODE_MAX_ATTEMPTS - slot.attempts;
    return json({ error: left ? `验证码不对，还能试 ${left} 次` : "错太多次了，重新获取验证码吧" }, 400);
  }
  // The version increment expires this exact challenge inside the same statement (0004 trigger).
  const verified = await c.db.first(
    `UPDATE trees SET email=?, email_verified_at=?, email_version=email_version+1, notify=?, notify_realtime=?,
            confirm_last_at=?, notified_at=NULL
      WHERE id=? AND email_version=? AND EXISTS (
        SELECT 1 FROM email_verifications WHERE tree_id=trees.id AND email_version=trees.email_version
           AND challenge_id=? AND expires_at>? AND attempts<? AND code_hash=?)
      RETURNING name, email, email_version, notify, notify_realtime`,
    tree.v_email, c.now, tree.want_christmas, tree.want_realtime, c.now, id, tree.email_version,
    tree.challenge_id, nowMs(c.env), CODE_MAX_ATTEMPTS, hash,
  );
  if (!verified) {
    const current = await c.db.first(
      `SELECT t.email, t.email_verified_at, t.email_version, v.attempts
         FROM trees t LEFT JOIN email_verifications v ON v.tree_id=t.id WHERE t.id=?`, id);
    if (current?.attempts >= CODE_MAX_ATTEMPTS) return json({ error: "错太多次了，重新获取验证码吧" }, 429);
    if (current?.email === tree.v_email && current.email_verified_at && current.email_version === tree.email_version + 1) {
      return json({ verified: true, email: maskEmail(current.email), createdMail: "skipped" });
    }
    return mailboxChanged();
  }
  const result = await sendConfirmation(c, id, verified);
  return json({ verified: true, email: maskEmail(verified.email), createdMail: result.outcome });
}

const CONFIRM_COOLDOWN = 10 * MIN;
async function emailConfirmation(c, id) {
  const tree = await ownerTree(c, id, "t.email_verified_at, t.email_version, t.confirm_last_at");
  if (tree instanceof Response) return tree;
  if (!tree.email_verified_at) return json({ error: "先验证邮箱" }, 409);
  const claimed = await c.db.first(
    `UPDATE trees SET confirm_last_at=? WHERE id=? AND email_version=? AND email_verified_at IS NOT NULL
        AND (confirm_last_at IS NULL OR confirm_last_at<=?)
      RETURNING name, email, email_version, notify, notify_realtime`,
    c.now, id, tree.email_version, c.now - CONFIRM_COOLDOWN,
  );
  if (!claimed) {
    const latest = await c.db.first("SELECT email_version, confirm_last_at FROM trees WHERE id=?", id);
    if (latest?.email_version !== tree.email_version) return mailboxChanged();
    const retryAfter = Math.max(1, Math.ceil((latest.confirm_last_at + CONFIRM_COOLDOWN - c.now) / 1000));
    return json({ error: `${retryAfter} 秒后可重新发送确认邮件`, retryAfter }, 429);
  }
  const res = await sendConfirmation(c, id, claimed);
  if (res.outcome === "sent" || res.outcome === "uncertain") return json({ createdMail: res.outcome });
  return json({ error: "确认邮件暂不可用，可稍后在设置中重试", createdMail: res.outcome }, res.outcome === "failed" ? 502 : 503);
}

// Only an authenticated live request carries the owner key. Nothing containing it enters the queue.
async function sendConfirmation(c, id, tree) {
  const share = `${siteUrl(c.env)}/t/${id}`;
  const guard = {
    sql: "SELECT 1 FROM trees WHERE id=? AND email_version=? AND email_verified_at IS NOT NULL AND email=? AND confirm_last_at=?",
    binds: [id, tree.email_version, tree.email, c.now],
  };
  try {
    return await sendWithQuota(c.env, c.db, c.now, { to: tree.email, ...createdMail({
      treeName: tree.name, shareUrl: share, ownerUrl: `${share}#k=${bearer(c.request)}`,
      christmas: !!tree.notify, realtime: !!tree.notify_realtime,
    }) }, guard);
  } catch {
    // A transport or accounting interruption cannot undo the successful verification.
    return { outcome: "uncertain" };
  }
}

async function emailRemove(c, id) {
  const tree = await ownerTree(c, id, "t.email_version");
  if (tree instanceof Response) return tree;
  const removed = await c.db.run(
    `UPDATE trees SET email=NULL, email_verified_at=NULL, notify=0, notify_realtime=0,
            email_version=email_version+1, confirm_last_at=NULL, notified_at=NULL
      WHERE id=? AND email_version=?`, id, tree.email_version,
  );
  return removed.meta.changes ? json({ ok: true }) : mailboxChanged();
}

async function unsubscribe(c) {
  const body = await readBody(c.request);
  const id = typeof body?.tree === "string" ? body.tree : "";
  const hits = await hit(c.db, `unsub:ip:${c.ip}`, HOUR, c.now);
  if (hits > 30) return json({ error: "操作太频繁" }, 429);
  const row = id && await c.db.first("SELECT email_version FROM trees WHERE id=? AND email_verified_at IS NOT NULL", id);
  if (!row || !(await checkUnsubscribeSig(c.env, id, body.sig, row.email_version))) return json({ error: "链接无效或已过期" }, 403);
  const changed = await c.db.run("UPDATE trees SET notify_realtime=0 WHERE id=? AND email_version=?", id, row.email_version);
  return changed.meta.changes ? json({ ok: true }) : json({ error: "链接已过期" }, 403);
}


// ---------- 主人删除整棵树 ----------
async function deleteTreeByOwner(c, id) {
  const tree = await ownerTree(c, id, "t.id, t.name");
  if (tree instanceof Response) return tree;
  const body = await readBody(c.request);
  if (normalizeText(body?.confirm) !== tree.name) return json({ error: "输入的树名不一致" }, 400);
  await deleteTree(c.db, id, c.now);
  return json({ ok: true });
}

// 按外键依赖顺序删除一棵树的全部数据
export async function deleteTree(db, id, now = Date.now()) {
  return db.batch(treeDeletion(db, id, now));
}

function treeDeletion(db, id, now) {
  return [
    db.stmt(`UPDATE reports SET tree_id=NULL, message_id=NULL, ${reportRemovalFields}
      WHERE (tree_id=? OR message_id IN (SELECT id FROM messages WHERE tree_id=?))
        AND EXISTS(SELECT 1 FROM trees WHERE id=?)`, now, id, id, id),
    db.stmt("DELETE FROM mail_jobs WHERE tree_id = ?", id),
    db.stmt("DELETE FROM email_verifications WHERE tree_id = ?", id),
    db.stmt("DELETE FROM messages WHERE tree_id = ?", id),
    db.stmt("DELETE FROM trees WHERE id = ?", id),
  ];
}

// ---------- 联系 / 举报 ----------
const REPORT_CATEGORIES = new Set(["illegal", "harassment", "privacy", "other", "contact"]);
async function createReport(c) {
  const body = await readBody(c.request);
  if (!body) return json({ error: "请求格式不对" }, 400);
  const category = REPORT_CATEGORIES.has(body.category) ? body.category : null;
  const treeId = typeof body.tree === "string" && /^[A-Za-z0-9]{4,16}$/.test(body.tree) ? body.tree : null;
  const messageId = Number.isInteger(body.message) && body.message > 0 ? body.message : null;
  const detail = normalizeText(body.detail, { multiline: true }).trim();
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
  if (isEmail(c.env.REPORT_NOTIFY_EMAIL)) {
    c.ctx.waitUntil(sendWithQuota(c.env, c.db, c.now, {
      to: c.env.REPORT_NOTIFY_EMAIL,
      ...reportNoticeMail({ id: row.id, category, treeId, messageId, siteUrl: siteUrl(c.env) }),
    }, { sql: "SELECT 1 FROM reports WHERE id=? AND status='open'", binds: [row.id] })
      .catch(() => console.error(JSON.stringify({ evt: "report_notify_error" }))));
  }
  return json({ ok: true });
}

// ---------- 诊断（需要 ADMIN_TOKEN） ----------
async function adminReports(c) {
  const status = c.url.searchParams.get("status") === "all" ? null : "open";
  const rows = await c.db.all(
    `SELECT r.id,r.category,r.tree_id,m.id AS message_id,r.detail,r.contact,r.status,r.note,r.created_at,
       r.handled_at,r.content_removed_at,t.name AS tree_name,
       CASE WHEN m.anonymous=1 THEN ? ELSE m.author END AS message_author, m.created_at AS message_created_at
       FROM reports r LEFT JOIN messages m ON m.id=r.message_id AND (r.tree_id IS NULL OR r.tree_id=m.tree_id)
       LEFT JOIN trees t ON t.id=COALESCE(r.tree_id,m.tree_id)
      ${status ? "WHERE r.status = 'open'" : ""} ORDER BY r.id DESC LIMIT 100`,
    ANON_NAME,
  );
  return json({ reports: rows });
}

// Open cases remain actionable after deletion. Closed cases retain a minimal handling receipt.
const reportRemovalFields = `content_removed_at=COALESCE(content_removed_at,?), ip_hash=NULL,
  detail=CASE WHEN status='open' THEN detail END, contact=CASE WHEN status='open' THEN contact END,
  note=CASE WHEN status='open' THEN note END`;

async function adminResolveReport(c, id, suppliedBody) {
  const body = suppliedBody ?? await readBody(c.request);
  if (!body) return json({ error: "请求格式不对" }, 400);
  const note = normalizeText(body.note);
  if (countChars(note) > 200) return json({ error: "处理备注最多 200 字" }, 400);
  const parsed = Number(id);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) return json({ error: "举报不存在" }, 404);
  const [, updated] = await c.db.batch([
    audit(c, "resolve_report", String(parsed), "EXISTS(SELECT 1 FROM reports WHERE id=? AND status='open')", parsed),
    c.db.stmt(`UPDATE reports SET status='resolved', handled_at=?, ip_hash=NULL,
       note=CASE WHEN content_removed_at IS NULL THEN ? END,
       detail=CASE WHEN content_removed_at IS NULL THEN detail END, contact=NULL
     WHERE id=? AND status='open'`, c.now, note || null, parsed),
  ]);
  if (!updated.meta.changes) {
    const exists = await c.db.first("SELECT id FROM reports WHERE id=?", parsed);
    return exists ? json({ error: "这条举报已处理" }, 409) : json({ error: "举报不存在" }, 404);
  }
  return json({ ok: true });
}

async function adminDeleteMessage(c, id) {
  const parsed = Number(id);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) return json({ error: "留言不存在" }, 404);
  const [,, deleted] = await c.db.batch([
    audit(c, "delete_message", String(parsed), "EXISTS(SELECT 1 FROM messages WHERE id=?)", parsed),
    c.db.stmt(`UPDATE reports SET message_id=NULL, ${reportRemovalFields} WHERE message_id=? AND EXISTS(SELECT 1 FROM messages WHERE id=?)`, c.now, parsed, parsed),
    c.db.stmt("DELETE FROM messages WHERE id=? RETURNING id", parsed),
  ]);
  if (!deleted.results.length && c.actor !== "api") return json({ error: "留言不存在或已删除" }, 404);
  return json({ ok: true, deleted: deleted.results.length });
}

async function adminDeleteTree(c, id) {
  if (!/^[a-zA-Z0-9]{4,16}$/.test(id)) return json({ error: "树编号无效" }, 400);
  const [logged] = await c.db.batch([
    audit(c, "delete_tree", id, "EXISTS(SELECT 1 FROM trees WHERE id=?)", id),
    ...treeDeletion(c.db, id, c.now),
  ]);
  if (!logged.meta.changes) return json({ error: "这棵树不存在或已删除" }, 404);
  return json({ ok: true });
}

// ---------- 活动结束与数据清除 ----------
// PURGE_AFTER（UTC 时间）之后：不再接受新树和新留言，定时任务删除全部树、留言、邮箱和邮件记录。
// 未设置时永远不会自动删除。
export function purgeAt(env) {
  const t = Date.parse(env.PURGE_AFTER || "");
  return Number.isFinite(t) ? t : null;
}
function operationClosed(env, flag, now) {
  return env[flag] === "1" || (env.ENABLE_AUTO_PURGE === "1" && purgeAt(env) !== null && now >= purgeAt(env));
}
function closedResponse() {
  return json({ error: "此项活动已停止接收提交" }, 410);
}

export async function purgeAll(db, now) {
  await db.batch([
    db.stmt("DELETE FROM mail_attempts WHERE day < ?", bjDay(now)),
    db.stmt("UPDATE mail_scan_state SET after_id=\x27\x27"),
    db.stmt("DELETE FROM mail_jobs"),
    db.stmt("DELETE FROM email_verifications"),
    db.stmt("DELETE FROM messages"),
    db.stmt("DELETE FROM trees"),
    db.stmt("DELETE FROM rate_limits WHERE key NOT LIKE 'admin-login:%' OR window_start<?", now - 2 * DAY),
    db.stmt("DELETE FROM admin_sessions WHERE expires_at<=?", Date.now()),
    db.stmt("DELETE FROM admin_audit WHERE created_at<?", now - 30 * DAY),
    db.stmt("DELETE FROM admin_days WHERE day<?", bjDay(now - 30 * DAY)),
    db.stmt("UPDATE admin_state SET last_cron=? WHERE singleton=1", now),
    db.stmt("DELETE FROM mail_quota WHERE day < ?", bjDay(now)),
    db.stmt(`UPDATE reports SET tree_id=NULL,message_id=NULL, ${reportRemovalFields}
      WHERE status='open' AND (tree_id IS NOT NULL OR message_id IS NOT NULL)`, now),
    db.stmt("DELETE FROM reports WHERE status = 'resolved'"),
  ]);
}

// ---------- helpers ----------
// 只给本地端到端测试读取模拟邮件：必须同时是 mock 邮件模式并显式打开 DEV_OUTBOX，生产环境两者都不设
function devOutboxEnabled(env) {
  return localMode(env) && env.MAIL_MODE === "mock" && env.DEV_OUTBOX === "1";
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

async function codeHash(env, treeId, challenge, email, code) {
  return hmacB64url(env.EMAIL_CODE_SECRET, JSON.stringify(["verify", treeId, challenge, email, code]));
}

async function readBody(request) {
  if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) throw new PayloadTooLarge();
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel();
        throw new PayloadTooLarge();
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  try {
    const data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    return data && typeof data === "object" && !Array.isArray(data) ? data : null;
  } catch { return null; }
}
class PayloadTooLarge extends Error {}

async function ipHash(ip, env) {
  return (await sha256Hex(`ip|${ip}|${env.IP_SALT || "xmas-tree"}`)).slice(0, 32);
}

async function getSession(request, env) {
  const m = /(?:^|;\s*)xt_sid=([A-Za-z0-9_-]{20,64})/.exec(request.headers.get("cookie") || "");
  const sid = m ? m[1] : randomToken(18);
  return { sid, isNew: !m, hash: (await sha256Hex(`sid|${sid}|${env.IP_SALT || "xmas-tree"}`)).slice(0, 32) };
}
