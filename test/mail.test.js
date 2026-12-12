import { describe, it, expect } from "vitest";
import { env } from "cloudflare:test";
import { call, cron, makeTree, post, verifyEmail, q, outbox, freshIp, BEFORE, UNLOCK } from "./helpers.js";
import { processQueue } from "../src/lib/queue.js";
import { Db } from "../src/lib/util.js";

const MIN = 60_000;
const at = (clock) => ({ ...env, CLOCK_OVERRIDE: String(clock) });

describe("邮箱验证", () => {
  it("验证码流程：发码 → 验证 → 收到带主人链接的确认信", async () => {
    const t = await makeTree();
    const r = await verifyEmail(t, "Owner@Example.com");
    expect(r.verified).toBe(true);
    expect(r.createdMail).toBe("sent");
    const [row] = await q("SELECT email, email_verified_at FROM trees WHERE id = ?", t.id);
    expect(row.email).toBe("owner@example.com");
    const created = outbox("created")[0];
    expect(created.to).toBe("owner@example.com");
    expect(created.text).toContain(`#k=${t.key}`);
    // 验证码只以哈希保存
    expect(JSON.stringify(await q("SELECT * FROM email_verifications"))).not.toMatch(/\b\d{6}\b/);
  });

  it("未验证的邮箱只会收到验证码，收不到主人链接、提醒和正文", async () => {
    const t = await makeTree();
    await call("POST", `/api/trees/${t.id}/email/start`, { key: t.key, body: { email: "x@example.com" } });
    await post(t, { content: "正文" });
    await cron(BEFORE + 31 * MIN);
    await cron(UNLOCK + MIN);
    const tags = outbox().map((m) => m.tag);
    expect(tags).toEqual(["verify"]);
    expect(outbox("verify")[0].text).not.toContain(t.key);
  });

  it("迁移前遗留的未验证邮箱（email 有值、notify=1）收不到任何邮件", async () => {
    const t = await makeTree();
    await env.DB.prepare("UPDATE trees SET email = 'legacy@example.com', notify = 1 WHERE id = ?").bind(t.id).run();
    await post(t, { content: "旧树的留言" });
    await cron(BEFORE + 40 * MIN);
    await cron(UNLOCK);
    await cron(UNLOCK + 2 * MIN);
    expect(outbox()).toHaveLength(0);
    const owner = await call("GET", `/api/trees/${t.id}/owner`, { key: t.key });
    expect(owner.data.email).toMatchObject({ verified: false, address: null, christmas: false });
  });

  it("错误验证码最多试 5 次，过期后作废", async () => {
    const t = await makeTree();
    await call("POST", `/api/trees/${t.id}/email/start`, { key: t.key, body: { email: "x@example.com" } });
    for (let i = 0; i < 5; i++) {
      const r = await call("POST", `/api/trees/${t.id}/email/verify`, { key: t.key, body: { code: "000000" } });
      expect(r.status).toBe(400);
    }
    const code = /验证码：(\d{6})/.exec(outbox("verify")[0].text)[1];
    const locked = await call("POST", `/api/trees/${t.id}/email/verify`, { key: t.key, body: { code } });
    expect(locked.status).toBe(429);

    const t2 = await makeTree();
    await call("POST", `/api/trees/${t2.id}/email/start`, { key: t2.key, body: { email: "y@example.com" }, ip: freshIp() });
    const code2 = /验证码：(\d{6})/.exec(outbox("verify")[1].text)[1];
    const expired = await call("POST", `/api/trees/${t2.id}/email/verify`, { key: t2.key, body: { code: code2 }, clock: BEFORE + 11 * MIN });
    expect(expired.status).toBe(400);
  });

  it("发码有 60 秒冷却，单棵树每天最多 5 次，同一邮箱每天最多 5 次", async () => {
    const t = await makeTree();
    const send = (clock, tree = t, email = "z@example.com") =>
      call("POST", `/api/trees/${tree.id}/email/start`, { key: tree.key, body: { email }, clock, ip: freshIp() });
    expect((await send(BEFORE)).status).toBe(200);
    expect((await send(BEFORE + 30_000)).status).toBe(429);
    for (let i = 1; i <= 4; i++) expect((await send(BEFORE + i * 2 * MIN)).status).toBe(200);
    expect((await send(BEFORE + 20 * MIN)).status).toBe(429);

    // 换很多棵树轰炸同一个邮箱
    let ok = 0;
    for (let i = 0; i < 4; i++) { const o = await makeTree(`t${i}`); if ((await send(BEFORE, o, "victim@example.com")).status === 200) ok++; }
    for (let i = 0; i < 4; i++) { const o = await makeTree(`u${i}`); if ((await send(BEFORE + MIN, o, "victim@example.com")).status === 200) ok++; }
    expect(ok).toBe(5);
  });

  it("只有主人能发码、验证、改设置", async () => {
    const t = await makeTree();
    expect((await call("POST", `/api/trees/${t.id}/email/start`, { body: { email: "a@b.cn" } })).status).toBe(403);
    expect((await call("POST", `/api/trees/${t.id}/settings`, { key: "nope", body: { realtime: false } })).status).toBe(403);
  });
});

describe("新来信提醒", () => {
  it("新留言触发提醒：只有昵称、字数、时间和累计，没有正文", async () => {
    const t = await makeTree();
    await verifyEmail(t);
    await post(t, { author: "小林", content: "不能提前看到的正文".repeat(10), clock: BEFORE + MIN });
    expect(outbox("digest")).toHaveLength(0);
    await cron(BEFORE + 31 * MIN);
    const mails = outbox("digest");
    expect(mails).toHaveLength(1);
    expect(mails[0].subject).toBe("又有朋友为你挂上了圣诞球");
    expect(mails[0].text).toContain("来信人：小林");
    expect(mails[0].text).toContain("留言字数：90 字");
    expect(mails[0].text).toContain("共计 90 字");
    expect(mails[0].html + mails[0].text).not.toContain("不能提前看到");
    expect(mails[0].text).toContain("https://tree.test/u/");
  });

  it("30 分钟内的多条留言合并成一封，每条只提醒一次（同名也不去重）", async () => {
    const t = await makeTree();
    await verifyEmail(t);
    await post(t, { author: "小林", clock: BEFORE + MIN });
    await post(t, { author: "小林", clock: BEFORE + 5 * MIN });
    await post(t, { author: "小陈", clock: BEFORE + 10 * MIN });
    await cron(BEFORE + 30 * MIN);
    expect(outbox("digest")).toHaveLength(0);
    await cron(BEFORE + 31 * MIN);
    const [first] = outbox("digest");
    expect(first.subject).toBe("又有朋友为你挂上了圣诞球");
    expect(first.html).toContain("又有 3 颗圣诞球挂上了你的树");
    expect((first.text.match(/来信人：小林/g) || []).length).toBe(2);
    expect(first.text).toContain("来信人：小陈");
    expect(first.text).toContain("已经收到了 3 封来信");
    await post(t, { author: "小吴", clock: BEFORE + 32 * MIN });
    await cron(BEFORE + 61 * MIN);
    expect(outbox("digest")).toHaveLength(1);
    await cron(BEFORE + 62 * MIN);
    expect(outbox("digest")).toHaveLength(2);
    expect(outbox("digest")[1].text).toContain("小吴");
    expect(outbox("digest")[1].text).not.toContain("小林");
    await cron(BEFORE + 100 * MIN);
    expect(outbox("digest")).toHaveLength(2);
  });

  it("关闭实时提醒后不再发；平安夜邮件不受影响", async () => {
    const t = await makeTree();
    await verifyEmail(t);
    const off = await call("POST", `/api/trees/${t.id}/settings`, { key: t.key, body: { realtime: false } });
    expect(off.status).toBe(200);
    await post(t, { content: "x" });
    await cron(BEFORE + 40 * MIN);
    expect(outbox("digest")).toHaveLength(0);
    await cron(UNLOCK + MIN);
    expect(outbox("christmas")).toHaveLength(1);
  });

  it("邮件里的退订链接经后端签名校验后关闭提醒", async () => {
    const t = await makeTree();
    await verifyEmail(t);
    await post(t);
    await cron(BEFORE + 30 * MIN);
    const url = new URL(/https:\/\/tree\.test\/u\/\S+/.exec(outbox("digest")[0].text)[0]);
    const sig = url.searchParams.get("s");
    expect((await call("POST", "/api/unsubscribe", { body: { tree: t.id, sig: sig.slice(0,-1) + (sig.endsWith("A") ? "B" : "A") } })).status).toBe(403);
    expect((await call("POST", "/api/unsubscribe", { body: { tree: t.id, sig } })).status).toBe(200);
    expect((await q("SELECT notify_realtime FROM trees WHERE id = ?", t.id))[0].notify_realtime).toBe(0);
  });

  it("邮件发送失败不影响留言保存；任务留在队列里等重试", async () => {
    const t = await makeTree();
    await verifyEmail(t);
    globalThis.__mailMock = () => ({ outcome: "throttled", code: "Throttling.User" });
    const r = await post(t, { content: "要保存下来" });
    expect(r.status).toBe(200);
    expect((await q("SELECT content FROM messages WHERE id = ?", r.data.id))[0].content).toBe("要保存下来");
    await cron(BEFORE + 30 * MIN);
    const [job] = await q("SELECT status, last_error FROM mail_jobs WHERE kind = 'digest'");
    expect(job).toEqual({ status: "pending", last_error: "Throttling.User" });

    globalThis.__mailMock = undefined;
    globalThis.__mailOutbox = [];
    await cron(BEFORE + 40 * MIN);
    expect(outbox("digest")).toHaveLength(1);
    expect(outbox("digest")[0].text).toContain("来信人：小林");
  });

  it("邮件服务抛异常也不影响留言保存", async () => {
    const t = await makeTree();
    await verifyEmail(t);
    globalThis.__mailMock = () => { throw new Error("boom"); };
    const r = await post(t);
    expect(r.status).toBe(200);
    expect((await q("SELECT COUNT(*) AS n FROM messages"))[0].n).toBe(1);
  });

  it("结果不确定的提醒不重试，也不会把同一批来信再提醒一遍", async () => {
    const t = await makeTree();
    await verifyEmail(t);
    globalThis.__mailMock = () => ({ outcome: "uncertain", code: "Timeout" });
    await post(t, { author: "小林" });
    await cron(BEFORE + 30 * MIN);
    globalThis.__mailMock = undefined;
    globalThis.__mailOutbox = [];
    await cron(BEFORE + 40 * MIN);
    await cron(BEFORE + 80 * MIN);
    expect(outbox("digest")).toHaveLength(0);
    expect((await q("SELECT status FROM mail_jobs WHERE kind='digest'"))[0].status).toBe("uncertain");
  });

  it("同一个任务不会被两个并发调用同时领取", async () => {
    const trees = [];
    for (let i = 0; i < 6; i++) { const t = await makeTree(`树${i}`); await verifyEmail(t, `o${i}@example.com`); trees.push(t); }
    globalThis.__mailMock = () => ({ outcome: "throttled", code: "Throttling" }); // 先让提醒都积压在队列里
    for (const t of trees) await post(t);
    globalThis.__mailMock = undefined;
    globalThis.__mailOutbox = [];
    await env.DB.prepare("UPDATE mail_jobs SET not_before = 0").run();
    await Promise.all([1, 2, 3, 4].map(() => processQueue(at(BEFORE + 40 * MIN))));
    const sent = outbox("digest").map((m) => m.to).sort();
    expect(sent).toEqual(trees.map((_, i) => `o${i}@example.com`).sort());
  });
});

describe("额度、跨日补发和查询预算", () => {
  it("服务商报额度耗尽：当批剩余任务延到第二天，不丢、不计失败", async () => {
    const trees = [];
    for (let i = 0; i < 3; i++) { const t = await makeTree(`树${i}`); await verifyEmail(t, `q${i}@example.com`); trees.push(t); }
    globalThis.__mailMock = () => ({ outcome: "quota", code: "DailyQuotaExceeded" });
    await cron(UNLOCK + MIN);
    const jobs = await q("SELECT status, attempts, not_before FROM mail_jobs WHERE kind='christmas'");
    expect(jobs).toHaveLength(3);
    expect(jobs.every((j) => j.status === "pending" && j.attempts === 0)).toBe(true);
    const nextDay = Date.parse("2026-12-24T16:05:00Z"); // 北京时间 12-25 00:05
    expect(jobs.every((j) => j.not_before === nextDay)).toBe(true);

    globalThis.__mailMock = undefined;
    globalThis.__mailOutbox = [];
    await cron(UNLOCK + 30 * MIN); // 当天：不再尝试
    expect(outbox()).toHaveLength(0);
    await cron(nextDay + MIN);    // 第二天补发
    expect(outbox("christmas")).toHaveLength(3);
  });

  it("本地计数到达每日上限后停止领取任务", async () => {
    const t = await makeTree();
    await verifyEmail(t);
    await env.DB.prepare("INSERT INTO mail_quota (day, sent, uncertain) VALUES ('2026-12-24', 180, 0) ON CONFLICT(day) DO UPDATE SET sent = 180").run();
    await cron(UNLOCK + MIN);
    expect(outbox("christmas")).toHaveLength(0);
    expect((await q("SELECT status FROM mail_jobs"))[0].status).toBe("pending");
  });

  it("单次调用的 D1 查询数不超过预算（免费版上限 50）", async () => {
    for (let i = 0; i < 25; i++) {
      const t = await makeTree(`树${i}`);
      await env.DB.prepare("UPDATE trees SET email = ?, email_verified_at = 1, notify = 1, notify_realtime = 0 WHERE id = ?").bind(`c${i}@example.com`, t.id).run();
      await post(t, { content: `第${i}封` });
    }
    globalThis.__mailOutbox = [];
    const db = new Db(env.DB);
    const { runScheduled } = await import("../src/index.js");
    const stats = await runScheduled({ ...at(UNLOCK + MIN), DB: env.DB }, UNLOCK + MIN);
    expect(stats.claimed).toBeLessThanOrEqual(5);
    expect(stats.queries + 2).toBeLessThanOrEqual(40); // 2 statements for bounded discovery
    let total = stats.sent;
    for (let k = 1; k < 15 && total < 25; k++) total += (await cron(UNLOCK + (k + 1) * 2 * MIN)).sent;
    expect(total).toBe(25);
    expect(outbox("christmas")).toHaveLength(25);
    expect(db.count).toBe(0);
  });
});

describe("平安夜拆信邮件", () => {
  it("解锁前不发；解锁后发给已验证且同意的邮箱，带完整正文；只发一次", async () => {
    const a = await makeTree("A"); await verifyEmail(a, "a@example.com");
    const b = await makeTree("B"); await verifyEmail(b, "b@example.com", { christmas: false });
    const c = await makeTree("C"); // 没邮箱
    await post(a, { author: "小林", content: "平安夜快乐呀" });
    await post(b); await post(c);
    globalThis.__mailOutbox = [];

    await cron(UNLOCK - MIN);
    expect(outbox("christmas")).toHaveLength(0);

    await cron(UNLOCK);
    const mails = outbox("christmas");
    expect(mails.map((m) => m.to)).toEqual(["a@example.com"]);
    expect(mails[0].text).toContain("平安夜快乐呀");
    expect(mails[0].text).toContain("【小林】");

    await cron(UNLOCK + 2 * MIN);
    await cron(UNLOCK + 4 * MIN);
    expect(outbox("christmas")).toHaveLength(1);
  });

  it("平安夜优先处理拆信邮件，提醒排在后面", async () => {
    const t = await makeTree(); await verifyEmail(t);
    const u = await makeTree("U"); await verifyEmail(u, "u@example.com");
    globalThis.__mailMock = () => ({ outcome: "throttled", code: "Throttling" });
    await post(u);
    globalThis.__mailMock = undefined;
    await env.DB.prepare("UPDATE mail_jobs SET not_before = 0").run();
    globalThis.__mailOutbox = [];
    await processQueue({ ...at(UNLOCK + MIN), MAIL_BATCH: "1" }, { maxJobs: 1 }).catch(() => {});
    // 还没入队 christmas 时只有 digest；入队后再跑，第一个领到的必须是 christmas
    globalThis.__mailOutbox = [];
    await env.DB.prepare("UPDATE mail_jobs SET status='pending', not_before=0 WHERE kind='digest'").run();
    const { enqueueChristmas } = await import("../src/lib/queue.js");
    await enqueueChristmas(new Db(env.DB), UNLOCK + MIN);
    await processQueue(at(UNLOCK + MIN), { maxJobs: 1 });
    expect(outbox()[0].tag).toBe("christmas");
  });

  it("结果不确定的拆信邮件最多重试一次", async () => {
    const t = await makeTree(); await verifyEmail(t);
    let calls = 0;
    globalThis.__mailMock = () => { calls++; return { outcome: "uncertain", code: "Timeout" }; };
    await cron(UNLOCK);
    await cron(UNLOCK + 12 * MIN);
    await cron(UNLOCK + 30 * MIN);
    expect(calls).toBe(2);
    expect((await q("SELECT status FROM mail_jobs WHERE kind='christmas'"))[0].status).toBe("uncertain");
  });

  it("网页解锁不依赖邮件结果", async () => {
    const t = await makeTree(); await verifyEmail(t);
    await post(t, { content: "网页上能看到" });
    globalThis.__mailMock = () => ({ outcome: "failed", code: "InvalidMailAddress.NotFound" });
    await cron(UNLOCK);
    const r = await call("GET", `/api/trees/${t.id}/owner`, { key: t.key, clock: UNLOCK + 1 });
    expect(r.data.letters[0].content).toBe("网页上能看到");
  });
});
