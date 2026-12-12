import { CSP, NO_STORE, hmacB64url, safeEqual, isUnlocked, json } from "./util.js";

const WEEK = 7 * 86_400_000;

// Scope, verification version, digest-consent generation, and expiry are all signed.
// Only the URL fragment carries this capability. Neither Nginx nor the Worker logs it.
export async function mailViewUrl(env, id, scope, version, now, generation = 0) {
  if (!env.UNSUB_SECRET) return null;
  const claims = [scope, version, generation, now + WEEK].join(".");
  const signature = await hmacB64url(env.UNSUB_SECRET, `mail-read:v1:${id}:${claims}`);
  return `${env.SITE_URL.replace(/\/+$/, "")}/mail-view/${id}#v=${claims}.${signature}`;
}

export async function mailView(c, id) {
  const token = c.request.headers
    .get("authorization")
    ?.match(/^Bearer ((?:digest|christmas)\.\d{1,12}\.\d{1,12}\.\d{13}\.[A-Za-z0-9_-]{43})$/)?.[1];
  const deny = () => json({ error: "这封邮件的查看链接已失效，请打开保存的主人链接。" }, 403);
  if (!token || !c.env.UNSUB_SECRET) return deny();
  const [scope, version, generation, expiry, signature] = token.split(".");
  const signed = token.slice(0, token.lastIndexOf("."));
  if (+expiry <= c.now || !safeEqual(signature, await hmacB64url(c.env.UNSUB_SECRET, `mail-read:v1:${id}:${signed}`)))
    return deny();
  const full = scope === "christmas";
  if (full && !isUnlocked(c.env, c.now)) return deny();
  const after = Number(new URL(c.request.url).searchParams.get("after") || 0);
  if (!Number.isSafeInteger(after) || after < 0) return json({ error: "页码无效" }, 400);
  // The grant and message selection are checked in the same statement, including on
  // later pages. LEFT JOIN distinguishes an empty authorized tree from a revoked grant.
  const rows = await c.db.all(
    `SELECT t.name,m.id,m.author,m.anonymous,m.char_count AS chars,m.created_at
    ${full ? ",m.content" : ""} FROM trees t LEFT JOIN messages m ON m.tree_id=t.id AND m.id>?
    WHERE t.id=? AND t.email_version=? AND t.email_verified_at IS NOT NULL AND t.email IS NOT NULL
    AND ${full ? "t.notify=1" : "t.notify_realtime=1 AND t.digest_generation=?"}
    ORDER BY m.id LIMIT 26`,
    after,
    id,
    +version,
    ...(full ? [] : [+generation]),
  );
  if (!rows.length) return deny();
  const letters = rows
    .filter((r) => r.id != null)
    .slice(0, 25)
    .map(({ name, ...letter }) => letter);
  return json({ name: rows[0].name, scope, letters, next: rows.length > 25 ? letters.at(-1).id : null });
}

export function mailViewPage() {
  return new Response(
    `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>圣诞树来信</title><link rel="stylesheet" href="/style.css">
<style>
  body { padding: 24px 12px 48px; }
  .mail-view {
    max-width: 640px; margin: 0 auto; padding: 24px clamp(16px, 5vw, 32px);
    color: var(--ink); background: var(--paper); overflow-wrap: anywhere; line-height: 1.65;
  }
  .mail-view h1 { color: var(--red-dark); }
  #state { margin: 8px 0 0; text-align: center; }
  #letters article { padding-top: 14px; margin-top: 14px; border-top: 1px solid #e6d6bb; }
  #letters header { display: flex; align-items: baseline; gap: 12px; justify-content: space-between; }
  #letters header span { flex: none; font-size: 14px; }
  #letters time { display: block; color: #735a46; font-size: 14px; }
  #letters p { margin: 10px 0 0; white-space: pre-wrap; }
</style>
<main class="card mail-view"><h1 class="title">圣诞树来信</h1>
<p id="state" role="status">正在读取来信…</p><section id="letters"></section>
<button class="btn gold" hidden id="more">下一页</button></main>
<script type="module" src="/mail-view.js"></script></html>`,
    {
      headers: {
        ...NO_STORE,
        "referrer-policy": "no-referrer",
        "content-type": "text/html; charset=utf-8",
        "content-security-policy": CSP,
      },
    },
  );
}
