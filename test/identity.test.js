import { describe, expect, it } from "vitest";
import { env } from "cloudflare:test";
import { Db } from "../src/lib/util.js";
import { cleanupExpiredVerifications } from "../src/lib/email-maintenance.js";
import { BEFORE, call, freshIp, makeTree, outbox, post, q, verifyEmail } from "./helpers.js";

const minute = 60_000;
const start = (t, email, opts = {}) => call("POST", `/api/trees/${t.id}/email/start`, {
  key: t.key, body: { email }, ip: freshIp(), ...opts,
});
const confirm = (t, opts = {}) => call("POST", `/api/trees/${t.id}/email/confirmation`, {
  key: t.key, body: {}, ...opts,
});
const unlink = (t) => call("POST", `/api/trees/${t.id}/email/remove`, { key: t.key, body: {} });
const codeFromMail = () => /验证码：(\d{6})/.exec(outbox("verify").at(-1).text)[1];

// Pause just one local D1 statement at its CAS boundary; all other statements run normally.
function holdStatement(sqlPrefix) {
  let signal, resume;
  const arrived = new Promise(resolve => { signal = resolve; });
  const released = new Promise(resolve => { resume = resolve; });
  const db = {
    batch: statements => env.DB.batch(statements),
    prepare(sql) {
      const stmt = env.DB.prepare(sql);
      if (!sql.startsWith(sqlPrefix)) return stmt;
      return { bind(...values) {
        const bound = stmt.bind(...values);
        return { async first() {
          signal();
          await released;
          return bound.first();
        } };
      } };
    },
  };
  return { db, arrived, resume };
}

describe("Address-bound challenges and confirmation", () => {
  it("keeps a pending replacement separate and invalidates the previous code on resend", async () => {
    const t = await makeTree();
    await verifyEmail(t, "old@example.com", { realtime: false });
    await start(t, "new@example.com", { clock: BEFORE + 2 * minute });
    const [before] = await q("SELECT email, email_version, notify_realtime FROM trees WHERE id=?", t.id);
    expect(before).toEqual({ email: "old@example.com", email_version: 1, notify_realtime: 0 });
    const oldCode = codeFromMail();
    const [old] = await q("SELECT challenge_id, code_hash FROM email_verifications WHERE tree_id=?", t.id);
    await start(t, "another@example.com", { clock: BEFORE + 4 * minute });
    const [next] = await q("SELECT challenge_id, code_hash, email FROM email_verifications WHERE tree_id=?", t.id);
    expect(next.challenge_id).not.toBe(old.challenge_id);
    expect(next.code_hash).not.toBe(old.code_hash);
    expect(next.email).toBe("another@example.com");
    const newCode = codeFromMail();
    expect(oldCode).not.toBe(newCode);
    const stale = await call("POST", `/api/trees/${t.id}/email/verify`, {
      key: t.key, body: { code: oldCode }, clock: BEFORE + 4 * minute,
    });
    expect(stale.status).toBe(400);
    expect(outbox("created").map(m => m.to)).toEqual(["old@example.com"]);
    const bound = await call("POST", `/api/trees/${t.id}/email/verify`, {
      key: t.key, body: { code: newCode }, clock: BEFORE + 4 * minute,
    });
    expect(bound.data).toMatchObject({ verified: true, createdMail: "sent" });
    expect(outbox("created").at(-1).to).toBe(next.email);
  });

  it("does not let a delayed resend replace a newer challenge after reading stale mailbox state", async () => {
    const t = await makeTree();
    let signal, release;
    const waiting = new Promise(resolve => { signal = resolve; });
    const released = new Promise(resolve => { release = resolve; });
    const delayedDb = {
      prepare: sql => env.DB.prepare(sql),
      async batch(statements) {
        signal();
        await released;
        return env.DB.batch(statements);
      },
    };
    const late = start(t, "stale@example.com", { clock: BEFORE + 4 * minute, envOverride: { DB: delayedDb } });
    await waiting;
    try {
      expect((await start(t, "current@example.com", { clock: BEFORE + 2 * minute })).status).toBe(200);
    } finally { release(); }
    expect((await late).status).toBe(409);
    expect(outbox("verify").map(m => m.to)).toEqual(["current@example.com"]);
    expect(await q("SELECT email FROM email_verifications WHERE tree_id=?", t.id)).toEqual([{ email: "current@example.com" }]);
  });

  it("cleans expired challenge addresses while preserving an unexpired replacement and the active binding", async () => {
    const stale = await makeTree();
    const fresh = await makeTree();
    await verifyEmail(stale, "active@example.com");
    await start(stale, "stale@example.com", { clock: BEFORE + 2 * minute });
    await start(fresh, "pending@example.com", { clock: BEFORE + 3 * minute });
    const cutoff = BEFORE + 12 * minute;
    expect(await cleanupExpiredVerifications(new Db(env.DB), cutoff)).toBe(1);
    expect(await cleanupExpiredVerifications(new Db(env.DB), cutoff)).toBe(0);
    expect(await q("SELECT email FROM email_verifications")).toEqual([{ email: "pending@example.com" }]);
    expect(await q("SELECT email FROM trees WHERE id=?", stale.id)).toEqual([{ email: "active@example.com" }]);
  });

  it("enforces cooldown, bearer, verified address, single resend and common quota", async () => {
    const t = await makeTree();
    expect((await confirm(t, { key: null })).status).toBe(403);
    expect((await confirm(t)).status).toBe(409);
    await verifyEmail(t);
    expect((await confirm(t)).data.retryAfter).toBe(600);
    const results = await Promise.all([1, 2, 3].map(() => confirm(t, { clock: BEFORE + 10 * minute })));
    expect(results.map(r => r.status).sort()).toEqual([200, 429, 429]);
    expect(outbox("created")).toHaveLength(2);
    const exhausted = await confirm(t, { clock: BEFORE + 20 * minute, envOverride: { DAILY_MAIL_LIMIT: "0" } });
    expect(exhausted.status).toBe(503);
    expect(outbox("created")).toHaveLength(2);
    for (const table of ["trees", "email_verifications", "mail_jobs", "mail_attempts"]) {
      expect(JSON.stringify(await q(`SELECT * FROM ${table}`))).not.toContain(t.key);
    }
  });

  it("holds delivery outcome unknown without erasing a usable verification challenge", async () => {
    const t = await makeTree();
    globalThis.__mailMock = () => ({ outcome: "uncertain", code: "Timeout" });
    const res = await start(t, "changing@example.com");
    expect(res.data.delivery).toBe("uncertain");
    expect((await q("SELECT attempts FROM email_verifications WHERE tree_id=?", t.id))[0].attempts).toBe(0);
    expect((await start(t, "changed@example.com")).status).toBe(429);
  });

  it("revokes an in-flight correct verification on unlink", async () => {
    const t = await makeTree();
    await start(t, "old@example.com");
    const held = holdStatement("UPDATE trees SET email=?, email_verified_at=?");
    const verification = call("POST", `/api/trees/${t.id}/email/verify`, {
      key: t.key, body: { code: codeFromMail() }, envOverride: { DB: held.db },
    });
    await held.arrived;
    try { expect((await unlink(t)).status).toBe(200); } finally { held.resume(); }
    expect((await verification).status).toBe(409);
    expect(outbox("created")).toHaveLength(0);
    expect((await q("SELECT email,notify,notify_realtime FROM trees WHERE id=?", t.id))[0])
      .toEqual({ email: null, notify: 0, notify_realtime: 0 });
    expect(await q("SELECT tree_id FROM email_verifications WHERE tree_id=?", t.id)).toEqual([]);
  });

  it("suppresses a confirmation revoked between its cooldown claim and handoff", async () => {
    const t = await makeTree();
    await verifyEmail(t);
    const held = holdStatement("UPDATE mail_attempts SET state='dispatching'");
    const resend = confirm(t, { clock: BEFORE + 10 * minute, envOverride: { DB: held.db } });
    await held.arrived;
    try { expect((await unlink(t)).status).toBe(200); } finally { held.resume(); }
    expect((await resend).status).toBe(503);
    expect(outbox("created")).toHaveLength(1);
  });

  it("applies a session send limit across trees, email addresses and client IPs", async () => {
    const cookie = "xt_sid=abcdefghijklmnopqrstabcdefghij";
    for (let i = 0; i < 11; i++) {
      const tree = await makeTree();
      const r = await start(tree, `owner${i}@example.com`, { cookie });
      expect(r.status).toBe(i === 10 ? 429 : 200);
    }
  });
});

describe("Independent complaint handling and removal", () => {
  it("severs links on tree deletion, preserves open cases to resolution, and removes personal case fields", async () => {
    const t = await makeTree("林");
    const m = await post(t);
    await call("POST", "/api/reports", {
      body: { category: "privacy", detail: "remove item", contact: "user@example.com", tree: t.id, message: m.data.id },
    });
    const [r] = await q("SELECT id FROM reports WHERE tree_id=?", t.id);
    expect((await call("POST", `/api/trees/${t.id}/delete`, { key: t.key, body: { confirm: "林" } })).status).toBe(200);
    const [removed] = await q("SELECT * FROM reports WHERE id=?", r.id);
    expect(removed).toMatchObject({
      tree_id: null, message_id: null, content_removed_at: BEFORE, ip_hash: null,
      status: "open", detail: "remove item", contact: "user@example.com",
    });
    const api = `/api/admin/reports/${r.id}/resolve`;
    expect((await call("POST", api, { body: {} })).status).toBe(404);
    expect((await call("POST", api, { key: "test-admin", body: { note: "requester's name" } })).status).toBe(200);
    expect((await call("POST", api, { key: "test-admin", body: {} })).status).toBe(409);
    expect((await q("SELECT * FROM reports WHERE id=?", r.id))[0]).toMatchObject({
      category: "privacy", status: "resolved", handled_at: BEFORE, note: null, contact: null, detail: null,
    });
  });
});
