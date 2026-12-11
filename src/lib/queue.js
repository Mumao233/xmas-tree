// 持久化邮件任务队列（D1 表 mail_jobs）
//
// 两类任务：
//   digest     新来信提醒。每棵树同一时刻最多一个「开放」任务（dedupe_key = digest:<tree>:open），
//              30 分钟内的新留言都并进它。发送时把 dedupe_key 改成 digest:<tree>:<job id> 关闭它，
//              之后的新留言会开一个新任务。每条留言通过 trees.digest_cursor 只会被提醒一次。
//   christmas  平安夜拆信。每棵树一个（dedupe_key = christmas:<tree>），解锁后由定时任务批量创建。
//
// 重复发送防护：
//   - 领取任务是一条 UPDATE ... WHERE id IN (...) RETURNING，D1 串行执行写入，同一任务不会被两个调用同时领到。
//   - 阿里云 SingleSendMail 没有幂等键。结果不确定（超时、网络中断、5xx、租约过期）时：
//       digest    → 记为 uncertain，不再重试（宁可少一封提醒，也不重复）
//       christmas → 最多再试 1 次（宁可重复一封，也不能让人收不到拆信邮件）

import { Db, bjDay, nextBjDayStart, nowMs, unlockAt, formatBj, hmacB64url } from "./util.js";
import { sendMail } from "./mailer.js";
import { digestMail, christmasMail } from "./templates.js";

export const DIGEST_INTERVAL = 30 * 60_000;
const LEASE_MS = 2 * 60_000;
const PRIORITY = { christmas: 100, digest: 10 };
const MAX_ATTEMPTS = { christmas: 2, digest: 1 }; // 对「结果不确定」的重试上限
const MAX_THROTTLE_RETRIES = 6;
// 每个任务大致消耗的 D1 查询数，用来在单次调用的查询预算内决定领几个
const COST = { christmas: 2, digest: 4 };
const FIXED_COST = 4; // 回收过期租约 + 读额度 + 领取 + 写额度

export function config(env) {
  return {
    dailyLimit: Number(env.DAILY_MAIL_LIMIT || 180),
    digestReserve: Number(env.DIGEST_RESERVE || 60), // 给验证码和平安夜邮件留的余量
    queryBudget: Number(env.D1_QUERY_BUDGET || 40),
    maxJobs: Math.min(15, Number(env.MAIL_BATCH || 15)),
  };
}

// 新留言保存后调用：确保这棵树有一个开放的 digest 任务。返回任务是否已经到点可发。
export async function ensureDigestJob(db, tree, now) {
  const notBefore = Math.max(now, (tree.last_digest_at || 0) + DIGEST_INTERVAL);
  await db.run(
    `INSERT INTO mail_jobs (kind, tree_id, dedupe_key, status, priority, not_before, created_at, updated_at)
     VALUES ('digest', ?, ?, 'pending', ?, ?, ?, ?)
     ON CONFLICT(dedupe_key) DO NOTHING`,
    tree.id, `digest:${tree.id}:open`, PRIORITY.digest, notBefore, now, now,
  );
  return notBefore <= now;
}

// 解锁后为所有已验证且同意的树创建平安夜任务（重复执行无副作用）
export async function enqueueChristmas(db, now) {
  return db.run(
    `INSERT INTO mail_jobs (kind, tree_id, dedupe_key, status, priority, not_before, created_at, updated_at)
     SELECT 'christmas', id, 'christmas:' || id, 'pending', ?, ?, ?, ?
       FROM trees
      WHERE notify = 1 AND email IS NOT NULL AND email_verified_at IS NOT NULL
     ON CONFLICT(dedupe_key) DO NOTHING`,
    PRIORITY.christmas, now, now, now,
  );
}

export async function quotaToday(db, now) {
  const row = await db.first("SELECT sent, uncertain FROM mail_quota WHERE day = ?", bjDay(now));
  return row ? row.sent + row.uncertain : 0;
}

export function quotaStmt(db, now, sent, uncertain) {
  return db.stmt(
    `INSERT INTO mail_quota (day, sent, uncertain) VALUES (?, ?, ?)
     ON CONFLICT(day) DO UPDATE SET sent = mail_quota.sent + excluded.sent, uncertain = mail_quota.uncertain + excluded.uncertain`,
    bjDay(now), sent, uncertain,
  );
}

/**
 * 处理一批到点的任务。opts.queryBudget 是这次调用还能用的 D1 查询数。
 * 返回统计，供日志和测试使用；不包含邮箱和正文。
 */
export async function processQueue(env, opts = {}) {
  const db = opts.db || new Db(env.DB);
  const startCount = db.count;
  const cfg = config(env);
  const budget = opts.queryBudget ?? cfg.queryBudget;
  const maxJobs = Math.min(opts.maxJobs ?? cfg.maxJobs, 15);
  const now = nowMs(env);
  const stats = { claimed: 0, sent: 0, skipped: 0, failed: 0, uncertain: 0, deferred: 0, queries: 0 };

  // 1. 租约过期的 sending：Worker 在发送途中被中断，结果未知
  await db.run(
    `UPDATE mail_jobs
        SET status = CASE WHEN kind = 'christmas' AND attempts < ? THEN 'pending' ELSE 'uncertain' END,
            last_error = 'LeaseExpired', locked_until = NULL, updated_at = ?
      WHERE status = 'sending' AND locked_until < ?`,
    MAX_ATTEMPTS.christmas, now, now,
  );

  // 2. 额度
  const used = await quotaToday(db, now);
  const remaining = cfg.dailyLimit - used;
  if (remaining <= 0) return finish(db, startCount, stats);
  const allowDigest = used < cfg.dailyLimit - cfg.digestReserve;

  // 3. 按查询预算决定领几个（允许 digest 时按更贵的 digest 估）
  const spare = budget - (db.count - startCount) - FIXED_COST;
  const perJob = allowDigest ? COST.digest : COST.christmas;
  const n = Math.max(0, Math.min(maxJobs, remaining, Math.floor(spare / perJob)));
  if (n === 0) return finish(db, startCount, stats);

  const jobs = await db.all(
    `UPDATE mail_jobs
        SET status = 'sending', attempts = attempts + 1, locked_until = ?, updated_at = ?,
            dedupe_key = CASE WHEN kind = 'digest' THEN 'digest:' || tree_id || ':' || id ELSE dedupe_key END
      WHERE id IN (
        SELECT id FROM mail_jobs
         WHERE status = 'pending' AND not_before <= ? AND (? = 1 OR kind = 'christmas')
         ORDER BY priority DESC, not_before, id
         LIMIT ?)
     RETURNING id, kind, tree_id, attempts`,
    now + LEASE_MS, now, now, allowDigest ? 1 : 0, n,
  );
  jobs.sort((a, b) => (PRIORITY[b.kind] - PRIORITY[a.kind]) || a.id - b.id);
  stats.claimed = jobs.length;

  let sentCount = 0, uncertainCount = 0, quotaHit = false;
  const finals = [];

  for (const job of jobs) {
    if (quotaHit) {
      // 服务商说额度用完了：这批剩下的原样放回，第二天再发，不计尝试次数
      finals.push(release(db, job, now, nextBjDayStart(now), "QuotaExhausted", true));
      stats.deferred++;
      continue;
    }
    const r = job.kind === "christmas" ? await runChristmas(env, db, job, now) : await runDigest(env, db, job, now);
    stats[r.stat]++;
    if (r.counted === "sent") sentCount++;
    if (r.counted === "uncertain") uncertainCount++;
    if (r.quota) quotaHit = true;
    finals.push(...r.stmts);
    log(job, r);
  }

  if (quotaHit) {
    // 把今天的计数顶满，后续调用今天不再领任务
    finals.push(db.stmt(
      `INSERT INTO mail_quota (day, sent, uncertain) VALUES (?, ?, 0)
       ON CONFLICT(day) DO UPDATE SET sent = MAX(mail_quota.sent, excluded.sent)`,
      bjDay(now), cfg.dailyLimit,
    ));
  }
  if (sentCount || uncertainCount) finals.push(quotaStmt(db, now, sentCount, uncertainCount));
  if (finals.length) await db.batch(finals);
  return finish(db, startCount, stats);
}

function finish(db, startCount, stats) {
  stats.queries = db.count - startCount;
  if (stats.claimed) console.log(JSON.stringify({ evt: "mail_batch", ...stats }));
  return stats;
}

function log(job, r) {
  if (r.stat !== "sent") {
    console.log(JSON.stringify({ evt: "mail_job", id: job.id, kind: job.kind, attempts: job.attempts, result: r.stat, code: r.code || null }));
  }
}

function release(db, job, now, notBefore, code, refundAttempt) {
  return db.stmt(
    `UPDATE mail_jobs SET status = 'pending', not_before = ?, locked_until = NULL, last_error = ?, updated_at = ?,
            attempts = attempts - ? WHERE id = ?`,
    notBefore, code, now, refundAttempt ? 1 : 0, job.id,
  );
}

function done(db, job, status, now, { code = null, ref = null } = {}) {
  return db.stmt(
    `UPDATE mail_jobs SET status = ?, locked_until = NULL, last_error = ?, provider_ref = ?, updated_at = ?,
            sent_at = CASE WHEN ? = 'sent' THEN ? ELSE sent_at END WHERE id = ?`,
    status, code, ref, now, status, now, job.id,
  );
}

// 把发送结果翻译成任务的下一个状态
function settle(db, job, now, res, { onUncertainRetry }) {
  switch (res.outcome) {
    case "sent":
      return { stat: "sent", counted: "sent", stmts: [done(db, job, "sent", now, { ref: res.ref })] };
    case "quota":
      return { stat: "deferred", quota: true, code: res.code, stmts: [release(db, job, now, nextBjDayStart(now), res.code, true)] };
    case "throttled": {
      if (job.attempts >= MAX_THROTTLE_RETRIES) return { stat: "failed", code: res.code, stmts: [done(db, job, "failed", now, { code: res.code })] };
      const backoff = Math.min(60, 2 ** job.attempts) * 60_000;
      return { stat: "deferred", code: res.code, stmts: [release(db, job, now, now + backoff, res.code, false)] };
    }
    case "uncertain":
      if (onUncertainRetry && job.attempts < MAX_ATTEMPTS[job.kind]) {
        return { stat: "deferred", counted: "uncertain", code: res.code, stmts: [release(db, job, now, now + 10 * 60_000, `Uncertain:${res.code}`, false)] };
      }
      return { stat: "uncertain", counted: "uncertain", code: res.code, stmts: [done(db, job, "uncertain", now, { code: res.code })] };
    default:
      return { stat: "failed", code: res.code, stmts: [done(db, job, "failed", now, { code: res.code })] };
  }
}

async function runChristmas(env, db, job, now) {
  // 1 次查询拿到树和全部留言
  const rows = await db.all(
    `SELECT t.name, t.email, t.email_verified_at, t.notify,
            m.id AS mid, m.author, m.content, m.created_at
       FROM trees t LEFT JOIN messages m ON m.tree_id = t.id
      WHERE t.id = ? ORDER BY m.id`,
    job.tree_id,
  );
  const t = rows[0];
  if (!t || !t.email || !t.email_verified_at || !t.notify || now < unlockAt(env)) {
    return { stat: "skipped", stmts: [done(db, job, "skipped", now, { code: "NotEligible" })] };
  }
  const messages = rows.filter((r) => r.mid != null).map((r) => ({ author: r.author, content: r.content, created_at: r.created_at }));
  const mail = christmasMail({ treeName: t.name, messages, treeUrl: `${siteUrl(env)}/t/${job.tree_id}` });
  const res = await sendMail(env, { to: t.email, ...mail });
  return settle(db, job, now, res, { onUncertainRetry: true });
}

async function runDigest(env, db, job, now) {
  const t = await db.first(
    `SELECT id, name, email, email_verified_at, notify_realtime, digest_cursor,
            (SELECT COUNT(*) FROM messages WHERE tree_id = trees.id) AS total_count,
            (SELECT COALESCE(SUM(char_count), 0) FROM messages WHERE tree_id = trees.id) AS total_chars
       FROM trees WHERE id = ?`,
    job.tree_id,
  );
  if (!t || !t.email || !t.email_verified_at || !t.notify_realtime) {
    return { stat: "skipped", stmts: [done(db, job, "skipped", now, { code: "NotEligible" })] };
  }
  const PAGE = 50;
  const page = await db.all(
    "SELECT id, author, char_count, created_at FROM messages WHERE tree_id = ? AND id > ? ORDER BY id LIMIT ?",
    job.tree_id, t.digest_cursor, PAGE + 1,
  );
  if (!page.length) return { stat: "skipped", stmts: [done(db, job, "skipped", now, { code: "NothingNew" })] };
  const hasMore = page.length > PAGE;
  const letters = page.slice(0, PAGE);

  // 先推进游标再发（至多一次）：就算发送途中 Worker 被杀，也不会把同一批来信再提醒一遍。
  // 确定没发出去（限流 / 额度 / 永久错误）时再把游标退回。
  const maxId = letters[letters.length - 1].id;
  await db.run("UPDATE trees SET digest_cursor = ?, last_digest_at = ? WHERE id = ?", maxId, now, job.tree_id);

  const mail = digestMail({
    treeName: t.name,
    letters: letters.map((l) => ({ author: l.author, chars: l.char_count, created_at: l.created_at })),
    totalCount: t.total_count,
    totalChars: t.total_chars,
    treeUrl: `${siteUrl(env)}/t/${job.tree_id}`,
    unsubUrl: await unsubscribeUrl(env, job.tree_id),
    unlockText: formatBj(unlockAt(env)),
  });
  const res = await sendMail(env, { to: t.email, ...mail });
  const out = settle(db, job, now, res, { onUncertainRetry: false });
  if (hasMore && res.outcome !== "quota" && res.outcome !== "throttled") {
    // 一封最多列 50 条，剩下的交给下一个开放任务
    out.stmts.push(db.stmt(
      `INSERT INTO mail_jobs (kind, tree_id, dedupe_key, status, priority, not_before, created_at, updated_at)
       VALUES ('digest', ?, ?, 'pending', ?, ?, ?, ?) ON CONFLICT(dedupe_key) DO NOTHING`,
      job.tree_id, `digest:${job.tree_id}:open`, PRIORITY.digest, now + DIGEST_INTERVAL, now, now,
    ));
  }
  if (res.outcome === "quota" || res.outcome === "throttled" || res.outcome === "failed") {
    out.stmts.push(db.stmt(
      "UPDATE trees SET digest_cursor = ?, last_digest_at = NULL WHERE id = ? AND digest_cursor = ?",
      t.digest_cursor, job.tree_id, maxId,
    ));
    if (res.outcome !== "failed") {
      // 退回游标后需要一个开放任务接住这些来信；原任务已经被 release 回 pending，改回开放 key
      out.stmts.push(db.stmt(
        `UPDATE mail_jobs SET dedupe_key = 'digest:' || tree_id || ':open'
          WHERE id = ? AND NOT EXISTS (SELECT 1 FROM mail_jobs WHERE dedupe_key = 'digest:' || ? || ':open')`,
        job.id, job.tree_id,
      ));
    }
  }
  return out;
}

export function siteUrl(env) {
  return (env.SITE_URL || "").replace(/\/+$/, "");
}

export async function unsubscribeUrl(env, treeId) {
  if (!env.UNSUB_SECRET) return null;
  const sig = (await hmacB64url(env.UNSUB_SECRET, `unsub:${treeId}`)).slice(0, 24);
  return `${siteUrl(env)}/u/${treeId}?s=${sig}`;
}

export async function checkUnsubscribeSig(env, treeId, sig) {
  if (!env.UNSUB_SECRET || typeof sig !== "string") return false;
  const want = (await hmacB64url(env.UNSUB_SECRET, `unsub:${treeId}`)).slice(0, 24);
  return want.length === sig.length && want === sig;
}
