import { test, expect } from "@playwright/test";

// Use only the locked, local D1 created by scripts/e2e-server.mjs.
const site = "http://localhost:" + Number(process.env.E2E_PORT || 8788);
const admin = "/api/admin/console/";
const password = "local-e2e-admin";

function localIp(info, offset) {
  return "192.0.2." + (offset + info.config.projects.findIndex((p) => p.name === info.project.name));
}

test.beforeEach(async ({ page, baseURL }, info) => {
  expect(baseURL).toBe(site);
  await page.setExtraHTTPHeaders({ "cf-connecting-ip": localIp(info, 101) });
  await page.route("**/*", (route) => new URL(route.request().url()).origin === site
    ? route.continue() : route.abort());
  const response = await page.goto("/admin");
  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"]).toContain("no-store");
  expect(response.headers()["x-robots-tag"]).toContain("noindex");
  await expect(page.locator("#admin-token")).toHaveAttribute("type", "password");
  await checkWidth(page);
});

function apiResponse(page, path, method = "GET") {
  return page.waitForResponse((r) => new URL(r.url()).pathname === admin + path && r.request().method() === method);
}

async function login(page) {
  await page.fill("#admin-token", password);
  const [session, overview] = await Promise.all([
    apiResponse(page, "login", "POST"), apiResponse(page, "overview"), page.click("#login-submit"),
  ]);
  expect(session.ok()).toBe(true);
  expect(session.headers()["cache-control"]).toContain("no-store");
  const { token } = await session.json();
  expect(token).toBeTruthy();
  expect(token).not.toBe(password);
  expect(overview.ok()).toBe(true);
  expect(await overview.request().headerValue("authorization")).toBe("Bearer " + token);
  await expect(page.locator("#view-title")).toBeVisible();
  await expect(page.locator("#content")).toHaveAttribute("aria-busy", "false");
  await expect(page.getByRole("heading", { name: "近七天趋势" })).toBeVisible();
  const chart = page.locator(".trend-chart");
  await expect(chart.locator("text[text-anchor=middle]")).toHaveCount(7);
  expect(await chart.evaluate(el => el.parentElement.scrollWidth <= el.parentElement.clientWidth)).toBe(true);
  return token;
}

async function showMenu(page) {
  const toggle = page.locator("#menu-toggle");
  if (await toggle.isVisible() && await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
}

async function checkWidth(page) {
  await expect.poll(() => page.evaluate(() =>
    document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
}

async function checkPrivacy(page, secrets) {
  const state = await page.evaluate(() => JSON.stringify([
    location.href, localStorage, sessionStorage, document.documentElement.outerHTML,
    Array.from(document.querySelectorAll("input,textarea"), (el) => el.value),
  ]));
  const cookies = JSON.stringify(await page.context().cookies());
  for (const value of secrets) {
    expect(state).not.toContain(value);
    expect(cookies).not.toContain(value);
  }
}

test("管理登录不保存口令或会话，刷新需重新登录，退出撤销会话", async ({ page }, info) => {
  await page.screenshot({ path: info.outputPath("admin-login.png"), fullPage: true });
  await page.fill("#admin-token", "local-wrong-password");
  const [bad] = await Promise.all([apiResponse(page, "login", "POST"), page.click("#login-submit")]);
  expect(bad.status()).toBe(401);
  await expect(page.locator("#notice")).toBeVisible();
  await expect(page.locator("#view-title")).toBeHidden();
  const first = await login(page);
  await checkPrivacy(page, [password, first]);
  await page.reload();
  await expect(page.locator("#admin-token")).toBeVisible();
  await expect(page.locator("#admin-token")).toHaveValue("");
  const token = await login(page);
  const probe = () => page.request.get(admin + "overview", {
    headers: { authorization: "Bearer " + token, origin: site, "cf-connecting-ip": localIp(info, 101) },
    maxRedirects: 0,
  });
  expect((await probe()).status()).toBe(200);
  await showMenu(page);
  const [logout] = await Promise.all([apiResponse(page, "logout", "POST"), page.click("#logout")]);
  expect(logout.ok()).toBe(true);
  await expect(page.locator("#admin-token")).toBeVisible();
  await checkPrivacy(page, [password, first, token]);
  expect((await probe()).status()).toBe(401);
});

test("七个后台板块可用，检索不泄露私信，举报处理和删树均需确认", async ({ page, request }, info) => {
  const headers = { origin: site, "cf-connecting-ip": localIp(info, 151) };
  const seed = async (path, data) => {
    const response = await request.post(path, { headers, data, maxRedirects: 0 });
    expect(response.ok(), path).toBe(true);
    return response.json();
  };
  const name = "小<i>雪</i>";
  const tree = await seed("/api/trees", { name });
  const path = "/api/trees/" + tree.id;
  const content = "私信正文不得出现在后台" + tree.id;
  const message = await seed(path + "/messages", { author: "北极星", content, requestId: "admin-" + tree.id });
  const detail = "本地举报" + tree.id;
  const contact = "contact-" + tree.id + "@example.com";
  await seed("/api/reports", { category: "privacy", tree: tree.id, message: message.id, detail, contact });

  const token = await login(page);
  const secrets = [password, token, tree.key, content, contact];
  await page.screenshot({ path: info.outputPath("admin-overview.png"), fullPage: true });
  const row = (id) => page.locator('[data-row-id="' + id + '"]');
  const navigate = async (view) => {
    await showMenu(page);
    const [response] = await Promise.all([apiResponse(page, view), page.click('[data-view="' + view + '"]')]);
    expect(response.ok(), view).toBe(true);
    const payload = await response.text();
    for (const value of secrets) expect(payload).not.toContain(value);
    await expect(page.locator("#view-title")).toBeVisible();
    await expect(page.locator("#content")).toHaveAttribute("aria-busy", "false");
    await checkWidth(page);
    await checkPrivacy(page, secrets);
  };
  await checkWidth(page);
  await navigate("messages");
  await page.fill("#search-query", tree.id);
  const [search] = await Promise.all([apiResponse(page, "messages"), page.click("#search-submit")]);
  expect(new URL(search.url()).searchParams.get("q")).toBe(tree.id);
  expect(await search.text()).not.toContain(content);
  await expect(row(message.id)).toContainText("北极星");
  await checkPrivacy(page, secrets);

  await navigate("reports");
  const report = page.locator("[data-row-id]").filter({ hasText: detail });
  await expect(report).toBeVisible();
  const reportId = await report.getAttribute("data-row-id");
  await report.locator('[data-action="resolve-report"]').click();
  await expect(page.locator("#confirm-dialog")).toBeVisible();
  await page.fill("#resolve-note", "仅处理本地测试举报");
  const [resolved] = await Promise.all([
    apiResponse(page, "reports/" + reportId + "/resolve", "POST"), page.click("#confirm-submit"),
  ]);
  expect(resolved.ok()).toBe(true);
  await expect(report).toHaveCount(0);
  await expect(page.locator("#content")).toHaveAttribute("aria-busy", "false");
  await page.selectOption("#status-filter", "resolved");
  await expect(report).toContainText("仅处理本地测试举报");
  await expect(report.locator('[data-action="resolve-report"]')).toHaveCount(0);
  await checkPrivacy(page, secrets);

  await navigate("mail");
  await expect(page.getByRole("heading", { name: "队列分布" })).toBeVisible();
  await expect(page.locator("#content")).toContainText("今日站内剩余额度");
  await navigate("settings");
  for (const flag of ["trees", "messages", "notifications"]) {
    await expect(page.locator('[data-setting="' + flag + '"]')).toBeVisible();
  }
  await page.screenshot({ path: info.outputPath("admin-settings.png"), fullPage: true });
  const notifications = page.locator('[data-setting="notifications"]');
  await notifications.click();
  await page.click("#confirm-cancel");
  await expect(notifications).toContainText("暂停");
  for (const next of ["恢复", "暂停"]) {
    await notifications.click();
    const [updated] = await Promise.all([apiResponse(page, "settings", "POST"), page.click("#confirm-submit")]);
    expect(updated.ok()).toBe(true);
    await expect(notifications).toContainText(next);
  }
  await navigate("audit");
  await expect(page.locator("#content")).toContainText("恢复通知邮件");
  await expect(page.locator("#content")).toContainText("处理举报");
  await expect(page.locator("#content")).not.toContainText(detail);
  await navigate("trees");
  await page.fill("#search-query", tree.id);
  const [found] = await Promise.all([apiResponse(page, "trees"), page.click("#search-submit")]);
  expect(new URL(found.url()).searchParams.get("q")).toBe(tree.id);
  await expect(row(tree.id)).toContainText(name);
  const remove = row(tree.id).locator('[data-action="delete-tree"]');
  await remove.click();
  await page.fill("#confirm-input", "wrong-id");
  await expect(page.locator("#confirm-submit")).toBeDisabled();
  await page.click("#confirm-cancel");
  expect((await request.get(path, { maxRedirects: 0 })).status()).toBe(200);
  await remove.click();
  await page.fill("#confirm-input", tree.id);
  await checkWidth(page);
  const [deleted] = await Promise.all([
    apiResponse(page, "trees/" + tree.id + "/delete", "POST"), page.click("#confirm-submit"),
  ]);
  expect(deleted.ok()).toBe(true);
  await expect(row(tree.id)).toHaveCount(0);
  expect((await request.get(path, { maxRedirects: 0 })).status()).toBe(404);
});
