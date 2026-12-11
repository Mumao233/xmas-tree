import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => {
  const migrations = await readD1Migrations("./migrations");
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.toml" },
        miniflare: {
          // 测试永远走 mock 邮件，不会发出真实请求
          bindings: {
            TEST_MIGRATIONS: migrations,
            APP_ENV: "test",
            EMAIL_CODE_SECRET: "local-test-code-secret",
            DAILY_MAIL_LIMIT: "180",
            MAIL_MODE: "mock",
            ALLOW_CLOCK_OVERRIDE: "1",
            IP_SALT: "test-salt",
            UNSUB_SECRET: "test-unsub-secret",
            ADMIN_TOKEN: "test-admin",
            SITE_URL: "https://tree.test",
          },
        },
      }),
    ],
    test: {
      include: ["test/**/*.test.js"],
      setupFiles: ["./test/setup.js"],
    },
  };
});
