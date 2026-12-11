import { defineConfig, devices } from "@playwright/test";

// 端到端测试：启动本地 wrangler dev（模拟邮件、独立的本地数据库），用真实浏览器走完整流程。
const PORT = 8788;
const VARS = [
  "MAIL_MODE:mock", "DEV_OUTBOX:1", "IP_SALT:e2e", "UNSUB_SECRET:e2e", "ADMIN_TOKEN:e2e",
  `SITE_URL:http://localhost:${PORT}`, "BEIAN_HOSTS:localhost",
].map((v) => `--var ${v}`).join(" ");

export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: `http://localhost:${PORT}`, acceptDownloads: true },
  projects: [
    { name: "desktop", use: { viewport: { width: 1280, height: 860 } } },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
  webServer: {
    command: `rm -rf .wrangler/e2e && npx wrangler d1 migrations apply xmas-tree --local --persist-to .wrangler/e2e && npx wrangler dev --port ${PORT} --persist-to .wrangler/e2e ${VARS}`,
    url: `http://localhost:${PORT}/`,
    timeout: 120_000,
    reuseExistingServer: false,
  },
});
