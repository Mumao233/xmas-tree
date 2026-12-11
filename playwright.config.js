import { defineConfig, devices } from "@playwright/test";

const port = Number(process.env.E2E_PORT || 8788);
export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: "http://localhost:" + port, acceptDownloads: true },
  projects: [
    { name: "desktop", use: { viewport: { width: 1280, height: 860 } } },
    { name: "mobile", use: { ...devices["Pixel 7"], userAgent: devices["Pixel 7"].userAgent + " MicroMessenger/8.0" } },
    { name: "ios-webkit", use: { ...devices["iPhone 13"], userAgent: devices["iPhone 13"].userAgent + " MicroMessenger/8.0" } },
  ],
  webServer: ["locked", "open"].map((mode, i) => ({
    command: "node scripts/e2e-server.mjs " + mode,
    url: "http://localhost:" + (port + i) + "/",
    timeout: 120_000,
    reuseExistingServer: false,
    env: { NO_COLOR: "1" },
  })),
});
