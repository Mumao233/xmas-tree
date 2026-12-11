import { describe, it, expect } from "vitest";
import { env } from "cloudflare:test";
import { call, makeTree, post, verifyEmail, q, outbox, freshIp, BEFORE, UNLOCK } from "./helpers.js";

const createWithEmail = (body, opts = {}) =>
  call("POST", "/api/trees", { body: { name: "龙井茶", ...body }, ip: freshIp(), ...opts });

describe("建树时直接填邮箱", () => {
  it("不填邮箱也能建树，不发任何邮件", async () => {
    const r = await call("POST", "/api/trees", { body: { name: "龙井茶" }, ip: freshIp() });
    expect(r.status).toBe(200);
    expect(r.data.verification).toBeNull();
    expect(outbox()).toHaveLength(0);
  });

  it("填了邮箱：树建好后立即发验证码，验证码邮件里没有主人链接", async () => {
    const r = await createWithEmail({ email: "me@example.com", christmas: true, realtime: false });
    expect(r.status).toBe(200);
    expect(r.data.verification).toMatchObject({ sent: true, email: "m***@example.com", cooldown: 60 });
    const mails = outbox();
    expect(mails.map((m) => m.tag)).toEqual(["verify"]);
    expect(mails[0].html + mails[0].text).not.toContain(r.data.key);
    expect(mails[0].html + mails[0].text).not.toContain(`/t/${r.data.id}`);
    // 验证前树上没有邮箱
    expect((await q("SELECT email, email_verified_at FROM trees WHERE id = ?", r.data.id))[0]).toEqual({ email: null, email_verified_at: null });
  });

  it("验证成功后收到确认邮件（含分享链接和主人链接），通知偏好按建树时的选择", async () => {
    const r = await createWithEmail({ email: "me@example.com", christmas: true, realtime: false });
    const code = /验证码：(\d{6})/.exec(outbox("verify")[0].text)[1];
    const v = await call("POST", `/api/trees/${r.data.id}/email/verify`, { key: r.data.key, body: { code } });
    expect(v.data).toMatchObject({ verified: true, createdMail: "sent" });
    const created = outbox("created")[0];
    expect(created.text).toContain(`https://tree.test/t/${r.data.id}`);
    expect(created.text).toContain(`#k=${r.data.key}`);
    const [row] = await q("SELECT notify, notify_realtime FROM trees WHERE id = ?", r.data.id);
    expect(row).toEqual({ notify: 1, notify_realtime: 0 });
  });

  it("验证码发送失败（服务商拒绝 / 抛异常 / 额度用完）都不影响建树", async () => {
    globalThis.__mailMock = () => ({ outcome: "failed", code: "InvalidMailAddress.NotFound" });
    const a = await createWithEmail({ email: "a@example.com" });
    expect(a.status).toBe(200);
    expect(a.data.verification).toMatchObject({ sent: false });

    globalThis.__mailMock = () => { throw new Error("boom"); };
    const b = await createWithEmail({ email: "b@example.com" });
    expect(b.status).toBe(200);

    globalThis.__mailMock = undefined;
    await env.DB.prepare("INSERT INTO mail_quota (day, sent, uncertain) VALUES ('2026-12-15', 999, 0) ON CONFLICT(day) DO UPDATE SET sent = 999").run();
    const c = await createWithEmail({ email: "c@example.com" });
    expect(c.status).toBe(200);
    expect(c.data.verification).toMatchObject({ sent: false });

    expect((await q("SELECT COUNT(*) AS n FROM trees"))[0].n).toBe(3);
    // 失败后可以在主人页重新发
    await env.DB.prepare("DELETE FROM mail_quota").run();
    const retry = await call("POST", `/api/trees/${a.data.id}/email/start`, { key: a.data.key, body: { email: "a@example.com" }, ip: freshIp() });
    expect(retry.status).toBe(200);
  });

  it("邮箱格式不对时直接拒绝，不建树", async () => {
    const r = await createWithEmail({ email: "not-an-email" });
    expect(r.status).toBe(400);
    expect((await q("SELECT COUNT(*) AS n FROM trees"))[0].n).toBe(0);
  });

  it("建树时验证过的邮箱，之后仍能修改、移除、重新验证、管理开关", async () => {
    const t = await makeTree();
    await verifyEmail(t, "first@example.com");
    expect((await call("POST", `/api/trees/${t.id}/settings`, { key: t.key, body: { christmas: false } })).status).toBe(200);
    await verifyEmail(t, "second@example.com", { clock: BEFORE + 2 * 60_000 });
    expect((await q("SELECT email FROM trees WHERE id = ?", t.id))[0].email).toBe("second@example.com");
    expect((await call("POST", `/api/trees/${t.id}/email/remove`, { key: t.key, body: {} })).status).toBe(200);
    const o = await call("GET", `/api/trees/${t.id}/owner`, { key: t.key });
    expect(o.data.email).toMatchObject({ verified: false, address: null });
  });
});

describe("并发加固：验证码", () => {
  it("同时提交两次正确验证码，只发一封确认信", async () => {
    const t = await makeTree();
    await call("POST", `/api/trees/${t.id}/email/start`, { key: t.key, body: { email: "x@example.com" } });
    const code = /验证码：(\d{6})/.exec(outbox("verify")[0].text)[1];
    const rs = await Promise.all([1, 2, 3].map(() =>
      call("POST", `/api/trees/${t.id}/email/verify`, { key: t.key, body: { code } })));
    expect(rs.every((r) => r.status === 200)).toBe(true);
    expect(outbox("created")).toHaveLength(1);
  });

  it("并发猜验证码不能突破 5 次上限", async () => {
    const t = await makeTree();
    await call("POST", `/api/trees/${t.id}/email/start`, { key: t.key, body: { email: "x@example.com" } });
    await Promise.all(Array.from({ length: 12 }, () =>
      call("POST", `/api/trees/${t.id}/email/verify`, { key: t.key, body: { code: "000000" } })));
    expect((await q("SELECT attempts FROM email_verifications"))[0].attempts).toBe(5);
  });

  it("并发请求发码，冷却期内只发出一封", async () => {
    const t = await makeTree();
    await Promise.all([1, 2, 3, 4].map(() =>
      call("POST", `/api/trees/${t.id}/email/start`, { key: t.key, body: { email: "x@example.com" }, ip: freshIp() })));
    expect(outbox("verify")).toHaveLength(1);
  });
});

describe("主人删除整棵树", () => {
  it("要输入正确树名；删除后树、留言、邮箱、任务全部清除", async () => {
    const t = await makeTree("龙井茶");
    await verifyEmail(t);
    await post(t, { content: "留言" });
    expect((await call("POST", `/api/trees/${t.id}/delete`, { key: t.key, body: { confirm: "别的" } })).status).toBe(400);
    expect((await call("POST", `/api/trees/${t.id}/delete`, { body: { confirm: "龙井茶" } })).status).toBe(403);
    expect((await call("POST", `/api/trees/${t.id}/delete`, { key: t.key, body: { confirm: "龙井茶" } })).status).toBe(200);
    for (const table of ["trees", "messages", "mail_jobs", "email_verifications"]) {
      expect((await q(`SELECT COUNT(*) AS n FROM ${table}`))[0].n).toBe(0);
    }
    expect((await call("GET", `/api/trees/${t.id}`)).status).toBe(404);
  });
});

describe("活动结束自动删除", () => {
  it("PURGE_AFTER 之后不再接受新树和留言，定时任务清空数据", async () => {
    const t = await makeTree();
    await verifyEmail(t);
    await post(t);
    await env.DB.prepare("INSERT INTO reports (category, detail, status, created_at) VALUES ('other', 'a', 'resolved', 1), ('other', 'b', 'open', 1)").run();
    const purge = Date.parse("2027-01-24T16:00:00Z");
    const { runScheduled } = await import("../src/index.js");
    await runScheduled({ ...env, ENABLE_AUTO_PURGE: "1", CLOCK_OVERRIDE: String(purge - 1) }, purge - 1);
    expect((await q("SELECT COUNT(*) AS n FROM trees"))[0].n).toBe(1);
    await runScheduled({ ...env, ENABLE_AUTO_PURGE: "1", CLOCK_OVERRIDE: String(purge) }, purge);
    for (const table of ["trees", "messages", "mail_jobs", "email_verifications", "rate_limits", "mail_quota"]) {
      expect((await q(`SELECT COUNT(*) AS n FROM ${table}`))[0].n).toBe(0);
    }
    expect((await q("SELECT detail FROM reports"))).toEqual([{ detail: "b" }]);
    expect((await call("POST", "/api/trees", { body: { name: "x" }, clock: purge, envOverride: { ENABLE_AUTO_PURGE: "1" } })).status).toBe(410);
  });
});
