import { bjDay, nextBjDayStart, nowMs } from "./util.js";
import { prepareMail } from "./mailer.js";

export const LEASE_MS = 120_000;
const MAX_DAILY = Number.MAX_SAFE_INTEGER;
function integer(value, fallback, max) {
  if (value === undefined || value === "") return fallback;
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= 0 ? Math.min(max, n) : fallback;
}

export function config(env) {
  const dailyLimit = integer(env.DAILY_MAIL_LIMIT, 0, MAX_DAILY);
  return {
    dailyLimit,
    digestReserve: integer(env.DIGEST_RESERVE, Math.floor(dailyLimit / 3), dailyLimit),
    queryBudget: integer(env.D1_QUERY_BUDGET, 40, 45),
    maxJobs: integer(env.MAIL_BATCH, 5, 5),
  };
}

export async function reserveAttempt(env, db, now, kind, { id = crypto.randomUUID(), jobId = null } = {}) {
  const { dailyLimit, digestReserve } = config(env);
  const ceiling = kind === "christmas" ? dailyLimit : dailyLimit - digestReserve;
  const day = bjDay(now);
  const row = await db.first(
    `INSERT INTO mail_attempts(id,day,kind,job_id,state,started_at,expires_at,updated_at)
     SELECT ?,?,?,?,'reserved',?,?,? WHERE ? > COALESCE((
       SELECT CASE WHEN blocked THEN ? ELSE sent+uncertain+reserved END FROM mail_quota WHERE day=?),0)
       AND (?='verify' OR EXISTS (SELECT 1 FROM admin_state WHERE singleton=1 AND notifications=0))
     RETURNING id`,
    id,
    day,
    kind,
    jobId,
    now,
    now + LEASE_MS,
    now,
    ceiling,
    dailyLimit,
    day,
    kind,
  );
  return row?.id ?? null;
}

export async function finishAttempt(db, id, now, result, attemptNumber = 1) {
  const kind = result.outcome === "quota" ? "provider_quota" : result.outcome;
  const state = { sent: "accepted", uncertain: "uncertain" }[kind] || "released";
  const retry =
    kind === "provider_quota"
      ? nextBjDayStart(now)
      : kind === "throttled"
        ? now + Math.min(60, 2 ** Math.min(6, attemptNumber)) * 60_000
        : kind === "uncertain"
          ? now + 600_000
          : null;
  const previousState = ["reserved_expired", "ineligible"].includes(kind) ? "reserved" : "dispatching";
  const ref = typeof result.ref === "string" && /^[a-zA-Z0-9_.-]{1,128}$/.test(result.ref) ? result.ref : null;
  const updated = await db.run(
    "UPDATE mail_attempts SET state=?, result=?, error_code=?, updated_at=?, retry_at=?, provider_ref=? WHERE id=? AND state=?",
    state,
    kind,
    result.code || null,
    now,
    retry,
    ref,
    id,
    previousState,
  );
  if (updated.meta.changes === 0 && ref && state === "accepted") {
    // Late evidence is audit-only: never let the old worker settle a newer claim.
    await db.run(
      "UPDATE mail_attempts SET provider_ref=?,late_outcome='accepted' WHERE id=? AND state='uncertain' AND provider_ref IS NULL",
      ref,
      id,
    );
  }
}

// Only a proven pre-handoff expiry releases a slot. Provider acceptance is impossible
// before 'dispatching'. After that barrier, a crash is treated like a lost reply.
export async function recoverAttempts(db, now) {
  await db.run(
    `UPDATE mail_attempts SET result=CASE state WHEN 'reserved' THEN 'reserved_expired' ELSE 'uncertain' END,
     error_code=CASE state WHEN 'reserved' THEN 'ExpiredBeforeDispatch' ELSE 'DispatchOutcomeUnknown' END,
     state=CASE state WHEN 'reserved' THEN 'released' ELSE 'uncertain' END, updated_at=?,retry_at=?
     WHERE id IN (SELECT id FROM mail_attempts WHERE state IN ('reserved','dispatching')
        AND expires_at<=? ORDER BY expires_at LIMIT 40)`,
    now,
    now + 600_000,
    now,
  );
}

export async function sendWithQuota(env, db, now, message, guard, claim) {
  if (env.STOP_NOTIFICATIONS === "1" && message.tag !== "verify") return { outcome: "skipped", code: "Paused" };
  const dispatch = await prepareMail(env, message);
  if (!dispatch) return { outcome: "failed", code: "MailNotConfigured" };
  // Avoid sending a 12-second provider request through the Beijing quota rollover.
  now = nowMs(env);
  if (bjDay(now) !== bjDay(now + 15_000)) return { outcome: "quota", code: "DayRollover" };
  const id = await reserveAttempt(env, db, now, message.tag, claim);
  if (!id) {
    // A pause can race a claimed job. Keep the job pending instead of
    // treating the pause as quota exhaustion or a revoked subscription.
    if (message.tag !== "verify" &&
        (await db.first("SELECT notifications FROM admin_state WHERE singleton=1"))?.notifications)
      return { outcome: "skipped", code: "Paused" };
    return { outcome: "quota", code: "LocalQuota" };
  }
  const dispatchTime = nowMs(env);
  if (bjDay(now) !== bjDay(dispatchTime + 15_000)) {
    await finishAttempt(db, id, dispatchTime, { outcome: "reserved_expired", code: "DayRollover" });
    return { outcome: "quota", code: "DayRollover" };
  }
  const authorized = await db.first(
    `UPDATE mail_attempts SET state='dispatching',updated_at=?,expires_at=?
     WHERE id=? AND state='reserved' AND expires_at>? AND day=?
     ${claim ? "AND EXISTS(SELECT 1 FROM mail_jobs WHERE id=job_id AND claim_token=mail_attempts.id AND status='leased' AND locked_until>?)" : ""}
     ${guard ? `AND EXISTS(${guard.sql})` : ""} RETURNING id`,
    dispatchTime,
    dispatchTime + LEASE_MS,
    id,
    dispatchTime,
    bjDay(dispatchTime),
    ...(claim ? [dispatchTime] : []),
    ...(typeof guard?.binds === "function" ? guard.binds(dispatchTime) : guard?.binds || []),
  );
  if (!authorized) {
    await finishAttempt(db, id, dispatchTime, { outcome: "ineligible", code: "GuardChanged" });
    return { outcome: "skipped", code: "GuardChanged" };
  }
  let result;
  try {
    result =
      nowMs(env) < dispatchTime + LEASE_MS ? await dispatch() : { outcome: "uncertain", code: "HandoffWindowExpired" };
  } catch {
    result = { outcome: "uncertain", code: "TransportInterrupted" };
  }
  await finishAttempt(db, id, nowMs(env), result, claim?.attempts);
  return result;
}
