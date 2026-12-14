// The caller authenticates the administrator. Keep every projection explicit:
// list views are metadata only, report text is confined to the moderation view.
import { bjDay, json } from "./util.js";
import { config } from "./delivery.js";
import { ANON_NAME } from "../../public/text.js";

const DAY = 86_400_000;
const PAGE_SIZE = 20;
const TREE_ID = /^[A-Za-z0-9]{4,16}$/;
const badFilter = () => json({ error: "分页或筛选条件无效" }, 400);

async function overview({ db, now }) {
  const today = bjDay(now);
  const midnight = Date.parse(today + "T00:00:00+08:00");
  // Use range comparisons on the indexed timestamps. Before the first day
  // counted, views are unknown. A gap after that day means zero page requests.
  const days = Array.from({ length: 7 }, (_, i) => {
    const start = midnight - (6 - i) * DAY;
    return [bjDay(start), start, Math.min(start + DAY, now + 1)];
  });
  const [totals, trend] = await Promise.all([
    db.first(`SELECT
      (SELECT COUNT(*) FROM trees) AS trees,
      (SELECT COUNT(*) FROM messages) AS messages,
      (SELECT COUNT(*) FROM reports WHERE status='open') AS openReports,
      COALESCE((SELECT sent FROM mail_quota WHERE day=?),0) AS todaySent`, today),
    db.all(`WITH days(day,lo,hi) AS (VALUES ${days.map(() => "(?,?,?)").join(",")})
      SELECT d.day,
        (SELECT COUNT(*) FROM trees WHERE created_at >= d.lo AND created_at < d.hi) AS trees,
        (SELECT COUNT(*) FROM messages WHERE created_at >= d.lo AND created_at < d.hi) AS messages,
        CASE WHEN d.day >= (SELECT MIN(day) FROM admin_days) THEN COALESCE(v.views,0) END AS views
      FROM days d LEFT JOIN admin_days v ON d.day=v.day ORDER BY d.day`, ...days.flat()),
  ]);
  const last = trend[trend.length - 1];
  return json({ ...totals, todayTrees: last.trees, todayMessages: last.messages, todayViews: last.views, trend });
}

// Never return raw provider messages from historical jobs. Only expose
// application-defined categories or a numeric HTTP status.
const MAIL_CODES = new Set([
  "ConsentChanged", "NotEligible", "GuardChanged", "Window", "LocalQuota", "DayRollover",
  "MailNotConfigured", "Paused", "LeaseExpiredBeforeDispatch", "ExpiredBeforeDispatch",
  "DispatchOutcomeUnknown", "HandoffWindowExpired", "TransportInterrupted", "Timeout",
  "NetworkError", "InvalidAcceptanceResponse", "ProviderThrottled", "ProviderDailyLimit",
  "LegacyInFlight", "WindowMigrated",
]);
function mailCode(code) {
  if (code == null) return null;
  return MAIL_CODES.has(code) || /^(?:HTTP(?:408|5\d{2})|ProviderRejected[34]\d{2})$/.test(code)
    ? code : "Unknown";
}

export async function adminMail({ db, now, env }) {
  const [byStatus, quota, recent, maintenance] = await Promise.all([
    db.all("SELECT kind, status, COUNT(*) AS n FROM mail_jobs GROUP BY kind, status ORDER BY kind, status"),
    db.all("SELECT day, reserved, sent, uncertain, blocked FROM mail_quota ORDER BY day DESC LIMIT 7"),
    db.all(`SELECT id, kind, status, attempts, last_error, not_before, updated_at FROM mail_jobs
      WHERE status IN ('pending','leased','sending','failed','uncertain')
      ORDER BY updated_at DESC, id DESC LIMIT 30`),
    db.first(`SELECT
      (SELECT COUNT(*) FROM legacy_lengths) AS legacy_lengths,
      (SELECT COUNT(*) FROM mail_digest_dirty) AS digest_trees,
      (SELECT MIN(due) FROM mail_digest_dirty WHERE queued=0) AS oldest_unqueued_at`),
  ]);
  return json({
    now, config: config(env), byStatus, quota, maintenance,
    recent: recent.map(row => ({ ...row, last_error: mailCode(row.last_error) })),
  });
}

const AUDIT_TARGETS = {
  login: null, logout: null, delete_tree: TREE_ID, delete_message: /^[1-9]\d*$/, resolve_report: /^[1-9]\d*$/,
  pause_trees: /^trees$/, resume_trees: /^trees$/,
  pause_messages: /^messages$/, resume_messages: /^messages$/,
  pause_notifications: /^notifications$/, resume_notifications: /^notifications$/,
};
function auditItem({ id, created_at, actor, action, target }) {
  if (!/^(?:api|session:[a-f0-9]{12})$/.test(actor)) actor = "unknown";
  if (!Object.hasOwn(AUDIT_TARGETS, action)) action = "unknown";
  if (!target || !AUDIT_TARGETS[action]?.test(target)) target = null;
  return { id, created_at, actor, action, target };
}

export async function adminData(c, section) {
  if (section === "overview") return overview(c);
  if (section === "mail") return adminMail(c);

  const { db, url } = c;
  const params = url.searchParams;
  const rawPage = params.get("page") ?? "1";
  if (!/^[1-9]\d{0,6}$/.test(rawPage)) return badFilter();
  const page = Number(rawPage);
  const q = (params.get("q") ?? "").trim();
  if (q.length > 256 || q.includes("\0")) return badFilter();

  // SQL fragments below are constants. instr treats % and _ as literal search text.
  const where = [];
  const args = [];
  let select, order;
  switch (section) {
    case "trees": {
      select = `SELECT t.id, t.name, t.created_at, t.email_verified_at IS NOT NULL AS verified,
        (SELECT COUNT(*) FROM messages m WHERE m.tree_id=t.id) AS message_count,
        CASE WHEN t.email_verified_at IS NOT NULL THEN t.notify ELSE 0 END AS notify,
        CASE WHEN t.email_verified_at IS NOT NULL THEN t.notify_realtime ELSE 0 END AS notify_realtime
        FROM trees t`;
      if (q) {
        where.push("(instr(lower(t.name),lower(?))>0 OR instr(t.id,?)>0)");
        args.push(q, q);
      }
      order = "t.created_at DESC, t.id DESC";
      break;
    }
    case "messages": {
      const tree = params.get("tree") ?? "";
      if (tree && !TREE_ID.test(tree)) return badFilter();
      // Older anonymous rows also display the anonymous label, irrespective
      // of what their original author column contained.
      const author = "CASE WHEN m.anonymous=1 THEN ? ELSE m.author END";
      select = `SELECT m.id, m.tree_id, t.name AS tree_name, ${author} AS author,
        m.anonymous, m.char_count AS chars, m.created_at,
        (SELECT COUNT(*) FROM reports r WHERE r.message_id=m.id AND (r.tree_id IS NULL OR r.tree_id=m.tree_id)) AS report_count
        FROM messages m JOIN trees t ON t.id=m.tree_id`;
      args.push(ANON_NAME);
      if (tree) {
        where.push("m.tree_id=?");
        args.push(tree);
      }
      if (q) {
        where.push(`(instr(lower(${author}),lower(?))>0 OR CAST(m.id AS TEXT)=? OR instr(m.tree_id,?)>0)`);
        args.push(ANON_NAME, q, q, q);
      }
      order = "m.created_at DESC, m.id DESC";
      break;
    }
    case "reports": {
      const status = params.get("status") ?? "open";
      if (!["open", "resolved", "all"].includes(status)) return badFilter();
      // A report can name a nonexistent item, or a message from another
      // tree. Don't associate an unrelated author with the reported tree.
      select = `SELECT r.id, r.category, r.status, COALESCE(r.tree_id,m.tree_id) AS tree_id,
        m.id AS message_id, t.name AS tree_name,
        CASE WHEN m.anonymous=1 THEN ? ELSE m.author END AS message_author,
        r.detail, r.note, r.created_at, r.handled_at
        FROM reports r LEFT JOIN messages m ON m.id=r.message_id AND (r.tree_id IS NULL OR m.tree_id=r.tree_id)
        LEFT JOIN trees t ON t.id=COALESCE(r.tree_id,m.tree_id)`;
      args.push(ANON_NAME);
      if (status !== "all") {
        where.push("r.status=?");
        args.push(status);
      }
      order = "r.created_at DESC, r.id DESC";
      break;
    }
    case "audit":
      select = "SELECT id, created_at, actor, action, target FROM admin_audit";
      order = "created_at DESC, id DESC";
      break;
    default:
      return json({ error: "Not found" }, 404);
  }
  const filter = where.length ? " WHERE " + where.join(" AND ") : "";
  const rows = await db.all(`${select}${filter} ORDER BY ${order} LIMIT ? OFFSET ?`,
    ...args, PAGE_SIZE + 1, (page - 1) * PAGE_SIZE);
  let items = rows.slice(0, PAGE_SIZE);
  if (section === "trees") items = items.map(t => ({ ...t, verified: !!t.verified }));
  if (section === "audit") items = items.map(auditItem);
  return json({ items, page, hasMore: rows.length > PAGE_SIZE });
}
