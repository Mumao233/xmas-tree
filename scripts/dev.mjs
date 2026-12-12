import { spawn } from "node:child_process";
import { resolve } from "node:path";

// Local-only credentials and mail transport. Migrate the default local D1 first.
const vars = {
  APP_ENV: "development", SITE_URL: "http://localhost:8787", MAIL_MODE: "mock",
  IP_SALT: "local-ip", EMAIL_CODE_SECRET: "local-code", UNSUB_SECRET: "local-unsub",
  ADMIN_TOKEN: "local-admin", DAILY_MAIL_LIMIT: "180", DIGEST_RESERVE: "10", DEV_OUTBOX: "1",
};
const args = Object.entries(vars).flatMap(([name,value]) => ["--var", name + ":" + value]);
const child = spawn(process.execPath, [resolve("node_modules/wrangler/bin/wrangler.js"),
  "dev", "--local", "--infer-origin-from-routes=false", "--ip", "127.0.0.1", "--port", "8787", ...args], {stdio:"inherit", windowsHide:true});
child.on("exit", code => { process.exitCode = code ?? 1; });
