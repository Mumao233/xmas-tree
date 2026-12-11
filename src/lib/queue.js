import { Db, bjDay, nextBjDayStart, nowMs, unlockAt, formatBj, hmacB64url, safeEqual } from "./util.js";
import { config, LEASE_MS, recoverAttempts, sendWithQuota } from "./delivery.js";
import { digestMail, christmasMail } from "./templates.js";
import { mailViewUrl } from "./mail-view.js";

export { config };
export const DIGEST_INTERVAL = 30 * 60_000;
const MAX_JOB_QUERIES = 10;
const TREE_SCAN_PAGE = 64;

// Walk the primary-key index a page per cron tick, including previously visited
// trees after wrap-around so consent changes and newly created trees are discovered.
export async function enqueueChristmas(db, now) {
  const candidates =
    "SELECT id FROM trees WHERE id>(SELECT after_id FROM mail_scan_state WHERE singleton=1) ORDER BY id LIMIT ?";
  await db.batch([
    db.stmt(
      `INSERT INTO mail_jobs(kind,tree_id,dedupe_key,priority,not_before,created_at,updated_at,email_version)
      SELECT 'christmas',id,'christmas:'||id,100,?,?,?,email_version FROM trees
      WHERE id IN (${candidates}) AND notify=1 AND email_verified_at IS NOT NULL AND email IS NOT NULL
      ON CONFLICT(dedupe_key) DO UPDATE SET status='pending',email_version=excluded.email_version,
      last_error=NULL,not_before=excluded.not_before,updated_at=excluded.updated_at
      WHERE mail_jobs.status='skipped' AND mail_jobs.last_error IN ('ConsentChanged','NotEligible','GuardChanged')`,
      now,
      now,
      now,
      TREE_SCAN_PAGE,
    ),
    db.stmt(
      `UPDATE mail_scan_state SET after_id=COALESCE((SELECT MAX(id) FROM (${candidates})),'') WHERE singleton=1`,
      TREE_SCAN_PAGE,
    ),
  ]);
}

async function discoverDigest(db, now) {
  await db.run(
    `INSERT INTO mail_jobs(kind,tree_id,dedupe_key,priority,not_before,created_at,updated_at,email_version,generation)
    SELECT 'digest',t.id,'digest:'||hex(randomblob(16)),10,d.due,?,?,t.email_version,t.digest_generation
    FROM mail_digest_dirty d JOIN trees t ON t.id=d.tree_id
    WHERE d.queued=0 AND d.due<=? AND t.notify_realtime=1 AND t.email_verified_at IS NOT NULL
    ORDER BY d.due,d.tree_id LIMIT 20 ON CONFLICT DO NOTHING`,
    now,
    now,
    now,
  );
}

export async function quotaToday(db, now) {
  const row = await db.first("SELECT sent+uncertain+reserved AS used FROM mail_quota WHERE day=?", bjDay(now));
  return row?.used || 0;
}

export async function claimNext(db, now, allowDigest, allowChristmas) {
  return db.first(
    `UPDATE mail_jobs SET status='leased',claim_token=?,locked_until=?,updated_at=?,attempts=attempts+1
    WHERE id=COALESCE(
      (SELECT id FROM mail_jobs WHERE ?=1 AND kind='christmas' AND status='pending'
       AND not_before<=? ORDER BY not_before,id LIMIT 1),
      (SELECT id FROM mail_jobs WHERE ?=1 AND kind='digest' AND status='pending'
       AND not_before<=? ORDER BY not_before,id LIMIT 1))
    RETURNING id,tree_id,kind,claim_token,locked_until,attempts,email_version,generation`,
    crypto.randomUUID(),
    now + LEASE_MS,
    now,
    +allowChristmas,
    now,
    +allowDigest,
    now,
  );
}

export async function renewLease(db, job, now, firstId, lastId) {
  return db.first(
    `UPDATE mail_jobs SET locked_until=?,range_start=?,range_end=? WHERE id=?
    AND status='leased' AND claim_token=? AND locked_until>? RETURNING id`,
    now + LEASE_MS,
    firstId,
    lastId,
    job.id,
    job.claim_token,
    now,
  );
}

async function mark(db, job, now, status, code, retryAt = now) {
  return db.run(
    `UPDATE mail_jobs SET status=?,claim_token=NULL,locked_until=NULL,last_error=?,updated_at=?,not_before=?,
    attempts=attempts-CASE WHEN ? IN ('LocalQuota','DayRollover') THEN 1 ELSE 0 END
    WHERE id=? AND status='leased' AND claim_token=?`,
    status,
    code,
    now,
    retryAt,
    code,
    job.id,
    job.claim_token,
  );
}

async function buildMail(env, db, job, now) {
  const digest = job.kind === "digest";
  if (!digest && now < unlockAt(env)) return null;
  const t = await db.first(
    `SELECT t.name,t.email,t.digest_cursor,t.last_digest_at,t.email_version,
    (SELECT COUNT(*) FROM messages WHERE tree_id=t.id) AS total,
    (SELECT COALESCE(SUM(char_count),0) FROM messages WHERE tree_id=t.id) AS chars
    ${digest ? "" : ",(SELECT COALESCE(SUM(length(CAST(content AS BLOB))),0) FROM messages WHERE tree_id=t.id) AS body_bytes"}
    FROM trees t WHERE t.id=? AND t.email_version=? AND t.email_verified_at IS NOT NULL AND t.email IS NOT NULL
    AND ${digest ? "t.notify_realtime=1 AND t.digest_generation=?" : "t.notify=1"}`,
    job.tree_id,
    job.email_version,
    ...(digest ? [job.generation] : []),
  );
  if (!t) return null;
  const treeUrl = await mailViewUrl(env, job.tree_id, job.kind, t.email_version, now, job.generation);
  if (!treeUrl) throw new Error("MissingSigningSecret");
  if (!digest) {
    // Bound the D1 result before materializing private content. The email template
    // enforces an exact byte limit on both alternatives; the signed view paginates all.
    const messages =
      t.total <= 160 && t.body_bytes <= 60_000
        ? await db.all(
            "SELECT author,content,created_at FROM messages WHERE tree_id=? ORDER BY id LIMIT 160",
            job.tree_id,
          )
        : [];
    return {
      message: { to: t.email, ...christmasMail({ treeName: t.name, messages, totalCount: t.total, treeUrl }) },
      first: null,
      last: null,
    };
  }
  if (t.last_digest_at && t.last_digest_at + DIGEST_INTERVAL > now) {
    return { deferUntil: t.last_digest_at + DIGEST_INTERVAL };
  }
  const letters = await db.all(
    `SELECT id,author,char_count AS chars,created_at FROM messages
    WHERE tree_id=? AND id>? ORDER BY id LIMIT 40`,
    job.tree_id,
    t.digest_cursor,
  );
  if (!letters.length) return null;
  const unsubUrl = await unsubscribeUrl(env, job.tree_id, t.email_version);
  const message = {
    to: t.email,
    ...digestMail({
      treeName: t.name,
      letters,
      totalCount: t.total,
      totalChars: t.chars,
      treeUrl,
      unsubUrl,
      unlockText: formatBj(unlockAt(env)),
    }),
  };
  return { message, first: letters[0].id, last: letters.at(-1).id };
}

async function runJob(env, db, job) {
  const now = nowMs(env);
  const data = await buildMail(env, db, job, now);
  if (!data) {
    await mark(db, job, now, "skipped", "NotEligible");
    return "skipped";
  }
  if (data.deferUntil) {
    await mark(db, job, now, "pending", "Window", data.deferUntil);
    return "deferred";
  }
  const renewed = await renewLease(db, job, nowMs(env), data.first, data.last);
  if (!renewed) return "skipped";
  const digest = job.kind === "digest";
  const guard = {
    sql: `SELECT 1 FROM mail_jobs j JOIN trees t ON t.id=j.tree_id WHERE j.id=? AND j.status='leased'
      AND j.claim_token=? AND j.locked_until>? AND t.email=? AND t.email_verified_at IS NOT NULL
      AND t.email_version=j.email_version AND ${
        digest
          ? "t.notify_realtime=1 AND j.generation=t.digest_generation AND t.digest_cursor<j.range_start"
          : "t.notify=1"
      }`,
    binds: [job.id, job.claim_token, nowMs(env), data.message.to],
  };
  const result = await sendWithQuota(env, db, nowMs(env), data.message, guard, {
    id: job.claim_token,
    jobId: job.id,
    attempts: job.attempts,
  });
  // Outcomes that precede the attempt ledger must settle the claim here. A
  // conditional UPDATE is safe even after provider rejection was already settled.
  if (result.code === "LocalQuota" || result.code === "DayRollover") {
    await mark(db, job, now, "pending", result.code, nextBjDayStart(now));
  }
  if (result.code === "MailNotConfigured" || result.code === "Paused")
    await mark(db, job, now, "pending", result.code, now + 600_000);
  return {
    sent: "sent",
    quota: "deferred",
    throttled: "deferred",
    skipped: "skipped",
    uncertain: "uncertain",
    failed: "failed",
  }[result.outcome];
}

export async function processQueue(env, opts = {}) {
  const db = opts.db || new Db(env.DB);
  const start = db.count;
  const cfg = config(env);
  const budget = Math.min(cfg.queryBudget, opts.queryBudget ?? cfg.queryBudget);
  const stats = { claimed: 0, sent: 0, skipped: 0, failed: 0, uncertain: 0, deferred: 0, queries: 0 };
  const now = nowMs(env);
  if (budget < 2) return stats;
  await recoverAttempts(db, now);
  await db.run(
    `UPDATE mail_jobs SET status='pending',claim_token=NULL,locked_until=NULL,last_error='LeaseExpiredBeforeDispatch',
    updated_at=? WHERE id IN (SELECT id FROM mail_jobs WHERE status='leased' AND locked_until<=? ORDER BY locked_until LIMIT 40)`,
    now,
    now,
  );
  if (budget >= 4 && env.STOP_NOTIFICATIONS !== "1" && cfg.dailyLimit > 0 && env.UNSUB_SECRET) {
    await discoverDigest(db, now);
    const quota = await db.first(
      "SELECT sent+uncertain+reserved AS used,blocked FROM mail_quota WHERE day=?",
      bjDay(now),
    );
    const used = quota?.used || 0;
    if (!quota?.blocked && used < cfg.dailyLimit) {
      const limit = Math.min(cfg.maxJobs, opts.maxJobs ?? cfg.maxJobs);
      while (stats.claimed < limit && db.count - start + MAX_JOB_QUERIES <= budget) {
        const tick = nowMs(env);
        const job = await claimNext(db, tick, used < cfg.dailyLimit - cfg.digestReserve, tick >= unlockAt(env));
        if (!job) break;
        stats.claimed++;
        const outcome = await runJob(env, db, job);
        stats[outcome]++;
        if (outcome === "deferred") {
          const day = await db.first("SELECT blocked FROM mail_quota WHERE day=?", bjDay(now));
          if (day?.blocked) {
            await db.run(
              `UPDATE mail_jobs SET not_before=? WHERE id IN
              (SELECT id FROM mail_jobs WHERE status='pending' AND not_before<=? ORDER BY not_before,id LIMIT 50)`,
              nextBjDayStart(now),
              now,
            );
            break;
          }
        }
      }
    }
  }
  stats.queries = db.count - start;
  if (stats.claimed) console.log(JSON.stringify({ evt: "mail_batch", ...stats }));
  return stats;
}

export function siteUrl(env) {
  return (env.SITE_URL || "").replace(/\/+$/, "");
}
export async function unsubscribeUrl(env, treeId, version) {
  if (!env.UNSUB_SECRET || !Number.isSafeInteger(version)) return null;
  const sig = await hmacB64url(env.UNSUB_SECRET, `unsubscribe:v2:${treeId}:${version}`);
  return `${siteUrl(env)}/u/${treeId}?s=${sig}`;
}
export async function checkUnsubscribeSig(env, treeId, sig, version) {
  if (!env.UNSUB_SECRET || !Number.isSafeInteger(version)) return false;
  return safeEqual(sig, await hmacB64url(env.UNSUB_SECRET, `unsubscribe:v2:${treeId}:${version}`));
}
