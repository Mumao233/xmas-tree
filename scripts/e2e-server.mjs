import { mkdirSync, mkdtempSync } from "node:fs";
import { resolve, join } from "node:path";
import { spawn } from "node:child_process";

const mode = process.argv[2];
if (!["locked", "open"].includes(mode)) throw new Error("Expected locked or open");
const port = Number(process.env.E2E_PORT || 8788) + Number(mode === "open");
const wrangler = resolve("node_modules/wrangler/bin/wrangler.js");
const root = resolve(".wrangler", "e2e");
mkdirSync(root, { recursive: true });
const state = mkdtempSync(join(root, mode + "-"));
const env = { ...process.env, WRANGLER_SEND_METRICS: "false", CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV: "false" };

async function run(args) {
  const child = spawn(process.execPath, [wrangler, ...args], { env, stdio: "inherit", windowsHide: true });
  const stop = () => child.kill();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    const code = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", resolve);
    });
    if (code !== 0) process.exitCode = code || 1;
    return code === 0;
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}

if (await run(["d1", "migrations", "apply", "xmas-tree", "--local", "--persist-to", state])) {
  const bindings = {
    APP_ENV: "development", MAIL_MODE: "mock", DEV_OUTBOX: "1", ALLOW_CLOCK_OVERRIDE: "1",
    CLOCK_OVERRIDE: String(Date.parse(mode === "open" ? "2026-12-24T12:00:00Z" : "2026-12-20T12:00:00Z")),
    IP_SALT: "local-e2e-ip", UNSUB_SECRET: "local-e2e-unsub", ADMIN_TOKEN: "local-e2e-admin",
    EMAIL_CODE_SECRET: "local-e2e-code", SITE_URL: "http://localhost:" + port,
    BEIAN_HOSTS: "localhost", DAILY_MAIL_LIMIT: "180", DIGEST_RESERVE: "10",
  };
  const vars = Object.entries(bindings).flatMap(([k,v]) => ["--var", k + ":" + v]);
  await run(["dev", "--local", "--infer-origin-from-routes=false", "--ip", "127.0.0.1", "--port", String(port),
    "--inspector-port", String(port + 100), "--persist-to", state, ...vars]);
}
