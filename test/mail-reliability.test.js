import { describe, expect, it } from "vitest";
import { env } from "cloudflare:test";
import { Db, bjDay } from "../src/lib/util.js";
import {
  config,
  finishAttempt,
  LEASE_MS,
  recoverAttempts,
  reserveAttempt,
  sendWithQuota,
} from "../src/lib/delivery.js";
import {
  claimNext,
  enqueueChristmas,
  renewLease,
  processQueue,
  checkUnsubscribeSig,
  unsubscribeUrl,
} from "../src/lib/queue.js";
import { mailView, mailViewUrl } from "../src/lib/mail-view.js";
import { christmasMail } from "../src/lib/templates.js";
import { BEFORE, UNLOCK, q } from "./helpers.js";

const db = () => new Db(env.DB);
const at = (time, extra = {}) => ({ ...env, CLOCK_OVERRIDE: String(time), ...extra });
const minute = 60_000;
const message = { tag: "verify", to: "fixture@example.test", subject: "fixture", html: "fixture", text: "fixture" };
async function tree() {
  await q(
    "INSERT INTO trees(id,name,owner_hash,email,email_verified_at,notify,notify_realtime,created_at) VALUES('tree1','Tree','fixture','fixture@example.test',1,1,1,?)",
    BEFORE,
  );
}
async function letter(author, now) {
  await q(
    "INSERT INTO messages(tree_id,author,style,created_at,char_count,content) VALUES('tree1',?,0,?,1,'私')",
    author,
    now,
  );
}
async function read(token, now) {
  return mailView(
    {
      request: new Request("https://tree.test/api/trees/tree1/mail-view", {
        headers: { authorization: `Bearer ${token}` },
      }),
      env: at(now),
      db: db(),
      now,
    },
    "tree1",
  );
}

describe("发送额度和任务持有权", () => {
  it("记录本地单任务与四任务批次的 D1 查询及行读写", async () => {
    class MeasuredDb extends Db {
      reads = 0;
      writes = 0;
      async execute(sql, ...binds) {
        this.count++;
        const r = await this.stmt(sql, ...binds).all();
        this.reads += r.meta.rows_read;
        this.writes += r.meta.rows_written;
        return r;
      }
      async first(sql, ...b) {
        return (await this.execute(sql, ...b)).results[0] || null;
      }
      async all(sql, ...b) {
        return (await this.execute(sql, ...b)).results;
      }
      async run(sql, ...b) {
        return this.execute(sql, ...b);
      }
    }
    for (let i = 0; i < 5; i++) {
      await q(
        "INSERT INTO trees(id,name,owner_hash,email,email_verified_at,notify,created_at) VALUES(?,?,'fixture','example@example.test',1,1,?)",
        `fixture${i}`,
        "T",
        BEFORE,
      );
      await q(
        "INSERT INTO messages(tree_id,author,content,char_count,created_at) VALUES(?,'A','abc',3,?)",
        `fixture${i}`,
        BEFORE,
      );
    }
    const tick = BEFORE + 30 * minute;
    for (const maxJobs of [1, 4]) {
      const measured = new MeasuredDb(env.DB);
      const stats = await processQueue(at(tick), { db: measured, maxJobs });
      expect(stats.sent).toBe(maxJobs);
      expect(stats.queries).toBe(4 + 7 * maxJobs);
      console.log(
        JSON.stringify({
          fixture: "local-digest",
          jobs: maxJobs,
          queries: stats.queries,
          rowsRead: measured.reads,
          rowsWritten: measured.writes,
        }),
      );
    }
  });
  it("竞争最后一个额度时只接受一个，正式邮件保留位对所有其他类型生效", async () => {
    const e = at(BEFORE, { DAILY_MAIL_LIMIT: "2", DIGEST_RESERVE: "1" });
    const results = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        sendWithQuota(e, db(), BEFORE, { ...message, tag: i % 2 ? "created" : "report" }),
      ),
    );
    expect(results.filter((x) => x.outcome === "sent")).toHaveLength(1);
    expect((await sendWithQuota(e, db(), BEFORE, { ...message, tag: "christmas" })).outcome).toBe("sent");
    expect(await q("SELECT sent,uncertain,reserved FROM mail_quota")).toEqual([{ sent: 2, uncertain: 0, reserved: 0 }]);
    expect(config({}).dailyLimit).toBe(0);
    expect(config({ DAILY_MAIL_LIMIT: "invalid" }).dailyLimit).toBe(0);
  });
  it("过期前后区别处理已预占与已开始外部发送，迟到结果不能覆写", async () => {
    const e = at(BEFORE, { DAILY_MAIL_LIMIT: "3", DIGEST_RESERVE: "0" });
    const safe = await reserveAttempt(e, db(), BEFORE, "created");
    const unknown = await reserveAttempt(e, db(), BEFORE, "verify");
    await q("UPDATE mail_attempts SET state='dispatching' WHERE id=?", unknown);
    await recoverAttempts(db(), BEFORE + LEASE_MS + 1);
    await finishAttempt(db(), unknown, BEFORE + LEASE_MS + 2, { outcome: "sent" });
    expect((await q("SELECT state FROM mail_attempts WHERE id=?", safe))[0].state).toBe("released");
    expect((await q("SELECT state FROM mail_attempts WHERE id=?", unknown))[0].state).toBe("uncertain");
    expect(await q("SELECT sent,uncertain,reserved FROM mail_quota")).toEqual([{ sent: 0, uncertain: 1, reserved: 0 }]);
  });
  it("租约只允许当前持有者续期；旧工作器无法开始发送", async () => {
    await tree();
    await enqueueChristmas(db(), UNLOCK);
    const old = await claimNext(db(), UNLOCK, true, true);
    expect(await renewLease(db(), old, UNLOCK + 1, null, null)).toBeTruthy();
    await processQueue(at(UNLOCK + LEASE_MS + 2), { maxJobs: 0 });
    const fresh = await claimNext(db(), UNLOCK + LEASE_MS + 3, true, true);
    expect(fresh.claim_token).not.toBe(old.claim_token);
    expect(await renewLease(db(), old, UNLOCK + LEASE_MS + 4, null, null)).toBeNull();
    expect(await renewLease(db(), fresh, UNLOCK + LEASE_MS + 4, null, null)).toBeTruthy();
    expect((await q("SELECT status,claim_token FROM mail_jobs"))[0]).toEqual({
      status: "leased",
      claim_token: fresh.claim_token,
    });
  });
  it("已受理但结算写入失败，租约恢复把摘要记为不确定并推进原范围", async () => {
    await tree();
    await letter("A", BEFORE);
    const now = BEFORE + 30 * minute;
    class InterruptedDb extends Db {
      async run(sql, ...binds) {
        if (sql.startsWith("UPDATE mail_attempts SET state=?, result="))
          throw Error("simulated settlement interruption");
        return super.run(sql, ...binds);
      }
    }
    await expect(processQueue(at(now), { db: new InterruptedDb(env.DB) })).rejects.toThrow("settlement interruption");
    expect(globalThis.__mailOutbox.filter((m) => m.tag === "digest")).toHaveLength(1);
    await letter("B", now + 1);
    await processQueue(at(now + LEASE_MS + 1));
    expect((await q("SELECT status FROM mail_jobs ORDER BY id LIMIT 1"))[0].status).toBe("uncertain");
    expect((await q("SELECT uncertain,reserved FROM mail_quota WHERE day=?", bjDay(now)))[0]).toEqual({
      uncertain: 1,
      reserved: 0,
    });
    await processQueue(at(now + LEASE_MS + 31 * minute));
    const all = globalThis.__mailOutbox.filter((m) => m.tag === "digest");
    expect(all).toHaveLength(2);
    expect(all[1].text).toContain("来信人：B");
    expect(all[1].text).not.toContain("来信人：A");
  });
  it("服务商接收中关闭并重开提醒，下一封仍遵守整棵树的 30 分钟间隔", async () => {
    await tree();
    await letter("旧", BEFORE);
    const handoff = BEFORE + 30 * minute;
    let entered, release;
    const started = new Promise((r) => (entered = r));
    const waiting = new Promise((r) => (release = r));
    globalThis.__mailMock = async () => {
      entered();
      await waiting;
      return { outcome: "sent" };
    };
    const worker = processQueue(at(handoff));
    await started;
    await q("UPDATE trees SET notify_realtime=0");
    await letter("关闭时", handoff);
    await q("UPDATE trees SET notify_realtime=1");
    await letter("重开后", handoff);
    release();
    await worker;
    globalThis.__mailMock = undefined;
    expect((await q("SELECT last_digest_at FROM trees"))[0].last_digest_at).toBe(handoff);
    await processQueue(at(handoff + 30 * minute - 1));
    expect(globalThis.__mailOutbox).toHaveLength(1);
    await processQueue(at(handoff + 30 * minute));
    expect(globalThis.__mailOutbox).toHaveLength(2);
    expect(globalThis.__mailOutbox.at(-1).text).not.toContain("来信人：关闭时");
  });
  it("连续七次明确限流只延后原摘要，恢复后发送一次", async () => {
    await tree();
    await letter("A", BEFORE);
    let time = BEFORE + 30 * minute;
    globalThis.__mailMock = () => ({ outcome: "throttled", code: "ProviderThrottled" });
    for (let i = 0; i < 7; i++) {
      await processQueue(at(time));
      const job = (await q("SELECT status,not_before FROM mail_jobs"))[0];
      expect(job.status).toBe("pending");
      expect(job.not_before).toBeGreaterThan(time);
      time = job.not_before;
    }
    globalThis.__mailMock = undefined;
    await processQueue(at(time));
    expect((await q("SELECT status,attempts FROM mail_jobs"))[0]).toEqual({ status: "sent", attempts: 8 });
    expect((await q("SELECT SUM(sent) AS n FROM mail_quota"))[0].n).toBe(1);
  });
  it("北京时间日界前的最后十五秒延后交接，下一日重新原子预占", async () => {
    const midnight = Date.parse("2026-12-15T16:00:00Z");
    expect(await sendWithQuota(at(midnight - 1), db(), midnight - 1, message)).toEqual({
      outcome: "quota",
      code: "DayRollover",
    });
    expect(await q("SELECT * FROM mail_attempts")).toHaveLength(0);
    expect((await sendWithQuota(at(midnight), db(), midnight, message)).outcome).toBe("sent");
    expect(await q("SELECT day,sent FROM mail_quota")).toEqual([{ day: "2026-12-16", sent: 1 }]);
  });
  it("原子 outbox 可重建丢失的任务，关闭后重开跳过历史", async () => {
    await tree();
    await letter("old", BEFORE);
    await processQueue(at(BEFORE + 30 * minute), { maxJobs: 0 });
    await q("DELETE FROM mail_jobs");
    await processQueue(at(BEFORE + 31 * minute));
    expect(globalThis.__mailOutbox.filter((m) => m.tag === "digest")).toHaveLength(1);
    await q("UPDATE trees SET notify_realtime=0");
    await letter("hidden", BEFORE + 32 * minute);
    await q("UPDATE trees SET notify_realtime=1");
    await letter("new", BEFORE + 33 * minute);
    await processQueue(at(BEFORE + 64 * minute));
    const m = globalThis.__mailOutbox.at(-1);
    expect(m.text).toContain("来信人：new");
    expect(m.text).not.toContain("来信人：hidden");
  });
  it("发信前同一 SQL 条件检查收件资格，拒绝后返还额度", async () => {
    await tree();
    const e = at(BEFORE);
    const guard = {
      sql: "SELECT 1 FROM trees WHERE id=? AND notify_realtime=1 AND email_version=?",
      binds: ["tree1", 0],
    };
    await q("UPDATE trees SET notify_realtime=0");
    expect((await sendWithQuota(e, db(), BEFORE, message, guard)).outcome).toBe("skipped");
    expect(await q("SELECT reserved,sent,uncertain FROM mail_quota")).toEqual([{ reserved: 0, sent: 0, uncertain: 0 }]);
    expect(globalThis.__mailOutbox).toHaveLength(0);
  });
});

describe("邮件只读入口", () => {
  it("摘要凭证只能读动态；拆信凭证受正式时间、邮箱版本、有效期约束", async () => {
    await tree();
    await letter("A", BEFORE);
    const e = at(BEFORE);
    const token = async (scope, time) =>
      new URLSearchParams(new URL(await mailViewUrl(e, "tree1", scope, 0, time, 0)).hash.slice(1)).get("v");
    const digest = await token("digest", UNLOCK - 1000),
      full = await token("christmas", UNLOCK);
    expect((await (await read(digest, UNLOCK)).json()).letters[0]).not.toHaveProperty("content");
    expect((await read(full, UNLOCK - 1)).status).toBe(403);
    expect((await (await read(full, UNLOCK)).json()).letters[0].content).toBe("私");
    expect((await read(full, UNLOCK + 7 * 86400_000)).status).toBe(403);
    const unsub = new URL(await unsubscribeUrl(e, "tree1", 0)).searchParams.get("s");
    await q("UPDATE trees SET email_version=email_version+1");
    expect((await read(full, UNLOCK + 1)).status).toBe(403);
    expect(await checkUnsubscribeSig(e, "tree1", unsub, 1)).toBe(false);
  });
  it("过大的邮件改为一个可访问完整正文的链接，控制 UTF-8 编码后的实际请求大小", () => {
    const url = "https://tree.test/mail-view/tree1#v=fixture";
    const mail = christmasMail({
      treeName: "Tree",
      treeUrl: url,
      messages: [{ author: "A", created_at: BEFORE, content: "🎄".repeat(8000) }],
    });
    expect(mail.included).toBe(0);
    expect(mail.text).toContain(url);
    expect(encodeURIComponent(mail.text).length + encodeURIComponent(mail.html).length).toBeLessThan(60_000);
  });
});
