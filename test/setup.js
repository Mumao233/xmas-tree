import { applyD1Migrations, env } from "cloudflare:test";
import { beforeEach } from "vitest";

await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

beforeEach(async () => {
  globalThis.__mailOutbox = [];
  globalThis.__mailMock = undefined;
  // 每个测试从空数据开始（迁移表保留）
  await env.DB.batch([
    "DELETE FROM admin_sessions", "DELETE FROM admin_days", "DELETE FROM admin_audit",
    "UPDATE admin_state SET trees=0,messages=0,notifications=0,version=0,last_cron=NULL",
    "DELETE FROM mail_attempts", "DELETE FROM mail_digest_dirty", "UPDATE mail_scan_state SET after_id=''",
    "DELETE FROM mail_jobs", "DELETE FROM mail_quota", "DELETE FROM rate_limits",
    "DELETE FROM email_verifications", "DELETE FROM messages", "DELETE FROM trees",
  ].map((s) => env.DB.prepare(s)));
});
