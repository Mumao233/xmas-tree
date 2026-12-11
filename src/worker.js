// 平安夜圣诞树 · Cloudflare Worker
// 静态页面由 assets 提供，这里只处理 /api/* 和平安夜的定时发信。

const STYLE_COUNT = 6;
const MAX_NAME = 12;
const MAX_CONTENT = 300;
const TREES_PER_IP_PER_DAY = 30;   // 宿舍/校园网常常共用一个出口 IP，别设太低
const MSGS_PER_IP_PER_TREE = 20;
const MAIL_BATCH = 80;

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    try {
      return await route(request, env, ctx, url);
    } catch (err) {
      console.error(err);
      return json({ error: "服务器开小差了，稍后再试" }, 500);
    }
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(sendChristmasMails(env));
  },
};

async function route(request, env, ctx, url) {
  const parts = url.pathname.split("/").filter(Boolean); // ["api", "trees", id, "messages"]
  const method = request.method;

  if (parts[1] === "trees" && parts.length === 2 && method === "POST") {
    return createTree(request, env, ctx);
  }
  if (parts[1] === "trees" && parts.length === 3 && method === "GET") {
    return getTree(env, parts[2]);
  }
  if (parts[1] === "trees" && parts[3] === "messages" && parts.length === 4) {
    if (method === "POST") return addMessage(request, env, parts[2]);
    if (method === "GET") return readMessages(request, env, parts[2]);
  }
  return json({ error: "Not found" }, 404);
}

// ---------- handlers ----------

async function createTree(request, env, ctx) {
  const body = await readJson(request);
  const name = clean(body.name, MAX_NAME);
  const notify = body.notify === true;
  const email = notify ? clean(body.email, 120).toLowerCase() : "";

  if (!name) return json({ error: "先写上你的名字" }, 400);
  if (notify && !isEmail(email)) return json({ error: "邮箱格式不太对" }, 400);

  const ipHash = await ipHashOf(request, env);
  const now = Date.now();
  const recent = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM trees WHERE ip_hash = ? AND created_at > ?"
  ).bind(ipHash, now - 86400_000).first("n");
  if (recent >= TREES_PER_IP_PER_DAY) return json({ error: "今天种的树有点多啦，明天再来" }, 429);

  const id = randomId(8);
  const key = randomToken();
  await env.DB.prepare(
    "INSERT INTO trees (id, name, owner_hash, email, notify, ip_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
  ).bind(id, name, await sha256(key), email || null, notify ? 1 : 0, ipHash, now).run();

  if (notify && env.RESEND_API_KEY) {
    ctx.waitUntil(sendCreatedMail(env, { id, name, email, key }).catch(console.error));
  }
  return json({ id, key, unlockAt: unlockAt(env) });
}

async function getTree(env, id) {
  const tree = await env.DB.prepare("SELECT id, name, created_at FROM trees WHERE id = ?").bind(id).first();
  if (!tree) return json({ error: "这棵树不存在" }, 404);
  const { results } = await env.DB.prepare(
    "SELECT id, author, style FROM messages WHERE tree_id = ? ORDER BY id"
  ).bind(id).all();
  return json({
    id: tree.id,
    name: tree.name,
    count: results.length,
    ornaments: results, // 只有名字和样式，留言内容不在这里
    unlockAt: unlockAt(env),
    now: Date.now(),
  });
}

async function addMessage(request, env, id) {
  const tree = await env.DB.prepare("SELECT id FROM trees WHERE id = ?").bind(id).first();
  if (!tree) return json({ error: "这棵树不存在" }, 404);

  const body = await readJson(request);
  const author = clean(body.author, MAX_NAME);
  const content = clean(body.content, MAX_CONTENT, true);
  let style = Number.parseInt(body.style, 10);
  if (!(style >= 0 && style < STYLE_COUNT)) style = 0;

  if (!author) return json({ error: "写上你的名字，主人才知道是谁挂的" }, 400);
  if (!content) return json({ error: "留言还是空的" }, 400);

  const ipHash = await ipHashOf(request, env);
  const mine = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM messages WHERE tree_id = ? AND ip_hash = ?"
  ).bind(id, ipHash).first("n");
  if (mine >= MSGS_PER_IP_PER_TREE) return json({ error: "这棵树上你已经挂了好几个啦" }, 429);

  const now = Date.now();
  const res = await env.DB.prepare(
    "INSERT INTO messages (tree_id, author, content, style, ip_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)"
  ).bind(id, author, content, style, ipHash, now).run();

  return json({ id: res.meta.last_row_id, author, style });
}

async function readMessages(request, env, id) {
  const tree = await env.DB.prepare("SELECT owner_hash FROM trees WHERE id = ?").bind(id).first();
  if (!tree) return json({ error: "这棵树不存在" }, 404);

  const auth = request.headers.get("authorization") || "";
  const key = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!key || !safeEqual(await sha256(key), tree.owner_hash)) {
    return json({ error: "只有树的主人能拆信" }, 403);
  }

  const at = unlockAt(env);
  if (Date.now() < at) return json({ locked: true, unlockAt: at, now: Date.now() }, 423);

  const { results } = await env.DB.prepare(
    "SELECT id, author, content, style, created_at FROM messages WHERE tree_id = ? ORDER BY id"
  ).bind(id).all();
  return json({ locked: false, messages: results });
}

// ---------- 平安夜发信 ----------

async function sendChristmasMails(env) {
  if (Date.now() < unlockAt(env) || !env.RESEND_API_KEY) return;

  const { results: trees } = await env.DB.prepare(
    "SELECT id, name, email FROM trees WHERE notify = 1 AND email IS NOT NULL AND notified_at IS NULL LIMIT ?"
  ).bind(MAIL_BATCH).all();

  for (const tree of trees) {
    const { results: msgs } = await env.DB.prepare(
      "SELECT author, content, created_at FROM messages WHERE tree_id = ? ORDER BY id"
    ).bind(tree.id).all();
    try {
      await sendMail(env, {
        to: tree.email,
        subject: msgs.length
          ? `🎄 平安夜快乐！你的树上挂了 ${msgs.length} 个圣诞球`
          : "🎄 平安夜快乐！你的圣诞树在等第一个圣诞球",
        html: christmasMailHtml(env, tree, msgs),
      });
      await env.DB.prepare("UPDATE trees SET notified_at = ? WHERE id = ?").bind(Date.now(), tree.id).run();
    } catch (err) {
      console.error("mail failed", tree.id, err);
    }
    await sleep(600); // Resend 默认每秒 2 封
  }
}

function christmasMailHtml(env, tree, msgs) {
  const link = `${env.SITE_URL}/t/${tree.id}`;
  const items = msgs.length
    ? msgs.map((m) => `
      <div style="background:#fff;border:2px solid #3b2a1e;border-radius:14px;padding:14px 16px;margin:0 0 12px">
        <div style="font-weight:700;color:#b8322a;margin-bottom:6px">${esc(m.author)}</div>
        <div style="white-space:pre-wrap;line-height:1.7;color:#3b2a1e">${esc(m.content)}</div>
      </div>`).join("")
    : `<p style="color:#7a5c44">今年树上还没有人挂圣诞球。把链接再发给朋友试试？</p>`;
  return mailShell(`
    <h1 style="font-size:22px;margin:0 0 6px;color:#3b2a1e">${esc(tree.name)}，平安夜快乐 🎄</h1>
    <p style="margin:0 0 18px;color:#7a5c44">20:00 到了，树上的信都拆开了：</p>
    ${items}
    <p style="margin:18px 0 0"><a href="${link}" style="color:#b8322a">回到你的圣诞树 →</a><br>
    <span style="font-size:12px;color:#9a8270">用你自己的主人链接打开，能在树上逐个点开圣诞球。</span></p>`);
}

async function sendCreatedMail(env, { id, name, email, key }) {
  const share = `${env.SITE_URL}/t/${id}`;
  const owner = `${share}#k=${key}`;
  await sendMail(env, {
    to: email,
    subject: "🎄 你的圣诞树种好了",
    html: mailShell(`
      <h1 style="font-size:22px;margin:0 0 12px;color:#3b2a1e">${esc(name)} 的圣诞树种好了</h1>
      <p style="color:#3b2a1e;line-height:1.7">发给朋友的链接（他们在这里挂圣诞球）：<br><a href="${share}" style="color:#b8322a">${share}</a></p>
      <p style="color:#3b2a1e;line-height:1.7">你自己的主人链接（<b>别发给别人</b>，平安夜 20:00 用它拆信）：<br><a href="${owner}" style="color:#b8322a;word-break:break-all">${owner}</a></p>
      <p style="color:#7a5c44">北京时间 12 月 24 日 20:00，所有留言也会发到这个邮箱。</p>`),
  });
}

function mailShell(inner) {
  return `<div style="background:#1d2442;padding:28px 12px;font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif">
    <div style="max-width:520px;margin:0 auto;background:#fbf1de;border:3px solid #3b2a1e;border-radius:20px;padding:24px">${inner}</div></div>`;
}

async function sendMail(env, { to, subject, html }) {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({ from: env.MAIL_FROM, to: [to], subject, html }),
  });
  if (!res.ok) throw new Error(`Resend ${res.status}: ${await res.text()}`);
}

// ---------- helpers ----------

function unlockAt(env) {
  const t = Date.parse(env.UNLOCK_AT || "2026-12-24T12:00:00Z");
  return Number.isFinite(t) ? t : Date.parse("2026-12-24T12:00:00Z");
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

async function readJson(request) {
  try { return await request.json(); } catch { return {}; }
}

function clean(s, max, multiline = false) {
  if (typeof s !== "string") return "";
  const ctrl = multiline ? /[\u0000-\u0009\u000B-\u001F\u007F]/g : /[\u0000-\u001F\u007F]/g;
  return [...s.replace(ctrl, "").trim()].slice(0, max).join("").trim();
}

function isEmail(s) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s);
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function randomId(n) {
  const a = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  const limit = 256 - (256 % a.length); // 拒绝采样，避免取模偏差
  const out = [];
  const bytes = crypto.getRandomValues(new Uint8Array(n * 2));
  for (const b of bytes) {
    if (b < limit) out.push(a[b % a.length]);
    if (out.length === n) break;
  }
  return out.length === n ? out.join("") : randomId(n);
}

function randomToken() {
  const b = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function sha256(s) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

async function ipHashOf(request, env) {
  const ip = request.headers.get("cf-connecting-ip") || "local";
  return (await sha256(`${ip}|${env.IP_SALT || "xmas-tree"}`)).slice(0, 32);
}

function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
