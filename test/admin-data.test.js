import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { adminData, adminMail } from "../src/lib/admin-data.js";
import { Db } from "../src/lib/util.js";

const midnight = Date.parse("2026-12-14T00:00:00+08:00");
const now = midnight + 60_000;
const run = (sql, ...args) => env.DB.prepare(sql).bind(...args).run();
const addTree = (id, name, created = now) =>
  run("INSERT INTO trees(id,name,owner_hash,email,created_at) VALUES(?,?,'private-hash','private@example.test',?)",
    id, name, created);
const addMessage = (id, tree, author, anonymous = 0, created = now) =>
  run(`INSERT INTO messages(id,tree_id,author,anonymous,content,char_count,ip_hash,request_id,created_at)
    VALUES(?,?,?,?,'private-letter',13,'private-ip','private-request-'||?,?)`, id, tree, author, anonymous, id, created);

function context(query = "") {
  // Check what the handler asks D1 for, including columns that wouldn't appear in the JSON.
  const db = new Db({
    prepare(sql) {
      expect(sql).toMatch(/^\s*(SELECT|WITH)\b/i);
      expect(sql).not.toMatch(/\b(INSERT|UPDATE|DELETE|content|contact|email|\w+_hash|request_id|claim_token|provider_ref|dedupe_key|code_hash|challenge_id)\b/i);
      expect(sql).not.toMatch(/SELECT\s+\*|\.\*/i);
      return env.DB.prepare(sql);
    },
  });
  return { db, env, now, url: new URL("https://tree.test/api/admin/console/" + query) };
}
async function read(section, query) {
  const c = context(query);
  const response = await adminData(c, section);
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  expect(c.db.count).toBeLessThanOrEqual(4);
  const body = await response.text();
  expect(body).not.toMatch(/private-|private@|test-admin|test-salt/);
  if (section !== "reports") expect(body).not.toContain("moderator-only");
  return JSON.parse(body);
}

beforeEach(async () => {
  await run("DELETE FROM reports");
  await run("DELETE FROM admin_audit");
  await run("DELETE FROM admin_days");
});

describe("Administrator data projections", () => {
  it("uses Beijing midnight and distinguishes unobserved days from known zeroes", async () => {
    const empty = await read("overview");
    expect(empty.todayViews).toBeNull();
    expect(empty.trend).toHaveLength(7);
    expect(empty.trend.every(d => d.views === null && d.trees === 0 && d.messages === 0)).toBe(true);
    await addTree("Tree0001", "旧树", midnight - 1);
    await addTree("Tree0002", "新树", midnight);
    await addMessage(41, "Tree0001", "小林", 0, midnight - 1);
    await addMessage(42, "Tree0002", "朋友", 0, midnight);
    await run("INSERT INTO reports(category,created_at) VALUES('privacy',?)", now);
    await run("INSERT INTO admin_days(day,views) VALUES('2026-12-12',8),('2026-12-14',2)");
    await run("INSERT INTO mail_quota(day,sent,uncertain,reserved) VALUES('2026-12-14',5,2,1)");
    const result = await read("overview");
    expect(result).toMatchObject({ trees: 2, messages: 2, todayTrees: 1, todayMessages: 1, openReports: 1, todayViews: 2, todaySent: 5 });
    expect(result.trend[0]).toEqual({ day: "2026-12-08", trees: 0, messages: 0, views: null });
    expect(result.trend.slice(-3)).toEqual([
      { day: "2026-12-12", trees: 0, messages: 0, views: 8 },
      { day: "2026-12-13", trees: 1, messages: 1, views: 0 },
      { day: "2026-12-14", trees: 1, messages: 1, views: 2 },
    ]);
    await run("INSERT INTO admin_days(day,views) VALUES('2026-12-01',10)");
    expect((await read("overview")).trend[0].views).toBe(0);
  });

  it("paginates tied timestamps without overlap and treats search terms literally", async () => {
    await run(`WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<21)
      INSERT INTO trees(id,name,owner_hash,created_at) SELECT printf('Tree%04d',n),'Amy','private-hash',? FROM seq`, now);
    const first = await read("trees", "?q=amy");
    const last = await read("trees", "?q=amy&page=2");
    expect(first.items).toHaveLength(20);
    expect(first).toMatchObject({ page: 1, hasMore: true });
    expect(last).toMatchObject({ page: 2, hasMore: false, items: [{ id: "Tree0001" }] });
    expect(new Set([...first.items, ...last.items].map(t => t.id)).size).toBe(21);
    await addTree("Private1", "林%_");
    await addMessage(40, "Private1", "朋友");
    const hit = await read("trees", "?q=%25_");
    expect(hit.items).toEqual([{ id: "Private1", name: "林%_", created_at: now, verified: false,
      notify: 0, notify_realtime: 0, message_count: 1 }]);
    await run("UPDATE trees SET email_verified_at=?,notify=1 WHERE id='Private1'", now);
    expect((await read("trees", "?q=Private1")).items[0]).toMatchObject({ verified: true, notify: 1, notify_realtime: 1 });
    expect((await read("trees", "?q=' OR 1=1 --")).items).toEqual([]);
  });

  it("keeps message bodies out of every read, scopes report joins and masks anonymous names", async () => {
    await addTree("Tree0001", "小树");
    await addTree("Tree0002", "另一棵");
    await addMessage(37, "Tree0001", "private-original", 1);
    await addMessage(38, "Tree0002", "小雨");
    await run(`INSERT INTO reports(category,tree_id,message_id,detail,contact,status,note,created_at)
      VALUES('privacy',NULL,37,'moderator-only','private-contact','open',NULL,?),
            ('other','Tree0002',37,NULL,NULL,'resolved','moderator-only',?)`, now, now);
    expect((await read("messages", "?q=37&tree=Tree0001")).items).toEqual([
      { id: 37, tree_id: "Tree0001", tree_name: "小树", author: "匿名朋友", anonymous: 1,
        chars: 13, created_at: now, report_count: 1 },
    ]);
    expect((await read("messages", "?q=original")).items).toEqual([]);
    expect((await read("messages", "?q=小雨&tree=Tree0001")).items).toEqual([]);
    expect((await read("messages", "?q=小雨")).items[0].id).toBe(38);
    expect((await read("messages", "?q=Tree0002")).items[0].id).toBe(38);
    expect((await read("reports")).items).toMatchObject([
      { category: "privacy", message_id: 37, message_author: "匿名朋友", tree_name: "小树", detail: "moderator-only" },
    ]);
    expect((await read("reports", "?status=resolved")).items).toMatchObject([
      { category: "other", tree_name: "另一棵", message_id: null, message_author: null, note: "moderator-only" },
    ]);
    expect((await read("reports", "?status=all")).items).toHaveLength(2);
  });

  it("shares redacted mail diagnostics with the existing endpoint", async () => {
    await addTree("Tree0001", "小树");
    for (const code of ["NetworkError", "HTTP503", "ProviderRejected400", "HTTP500 private-detail", "private-error", null]) {
      await run(`INSERT INTO mail_jobs(tree_id,kind,dedupe_key,status,last_error,provider_ref,not_before,created_at,updated_at)
        VALUES('Tree0001','digest',lower(hex(randomblob(8))),'failed',?,'private-provider',?,?,?)`, code, now, now, now);
    }
    await run("INSERT INTO mail_quota(day,sent,uncertain,reserved,blocked) VALUES('2026-12-14',5,2,1,1)");
    await run("INSERT INTO mail_digest_dirty(tree_id,due) VALUES('Tree0001',?)", now);
    const data = await read("mail");
    expect(await (await adminMail(context())).json()).toEqual(data);
    expect(data.recent.map(r => r.last_error)).toEqual([null, "Unknown", "Unknown", "ProviderRejected400", "HTTP503", "NetworkError"]);
    expect(data.byStatus).toEqual([{ kind: "digest", status: "failed", n: 6 }]);
    expect(data.quota).toEqual([{ day: "2026-12-14", reserved: 1, sent: 5, uncertain: 2, blocked: 1 }]);
    expect(data.maintenance).toEqual({ legacy_lengths: 0, digest_trees: 1, oldest_unqueued_at: now });
  });

  it("only emits known audit labels and suitable targets", async () => {
    await run(`INSERT INTO admin_audit(created_at,actor,action,target) VALUES
      (?,'session:123456abcdef','delete_tree','Tree0001'), (?,'api','pause_trees','trees'),
      (?,'private-session','private-action','private-id'), (?,'api','resolve_report','private-id')`, now, now, now, now);
    expect((await read("audit")).items).toMatchObject([
      { actor: "api", action: "resolve_report", target: null },
      { actor: "unknown", action: "unknown", target: null },
      { actor: "api", action: "pause_trees", target: "trees" },
      { actor: "session:123456abcdef", action: "delete_tree", target: "Tree0001" },
    ]);
  });

  it("rejects malformed filters and unknown sections without touching D1", async () => {
    for (const [section, query] of [
      ["trees", "?page=0"], ["messages", "?page=1e2"], ["messages", "?tree=bad%25"],
      ["reports", "?status=archived"], ["audit", "?page=-1"], ["trees", "?q=" + "a".repeat(257)],
    ]) {
      const c = context(query);
      expect((await adminData(c, section)).status).toBe(400);
      expect(c.db.count).toBe(0);
    }
    expect((await adminData(context(), "__proto__")).status).toBe(404);
  });
});
