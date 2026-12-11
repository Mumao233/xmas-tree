import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { PNG } from "pngjs";
import jsQR from "jsqr";

const OWNER_WARNING = "请立即保存你的主人链接。它可以让你查看来信动态、管理提醒，并在平安夜打开属于你的圣诞来信。";

async function decodeQr(path) {
  const png = PNG.sync.read(await readFile(path));
  const res = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
  return { text: res?.data ?? null, width: png.width, height: png.height };
}

async function createTree(page, { name = "龙井茶", email } = {}) {
  await page.goto("/");
  await page.fill("#name", name);
  if (email) await page.fill("#email", email);
  await page.click("#create .btn");
  await expect(page.locator(".save-warning")).toBeVisible();
  const share = (await page.textContent("#shareLink")).trim();
  const owner = (await page.textContent("#ownerLink")).trim();
  return { share, owner, key: new URL(owner).hash.replace("#k=", ""), id: share.split("/t/")[1] };
}

async function devMails(request) {
  return (await (await request.get("/api/__dev/mails")).json()).mails;
}

async function generateAndDownload(page, testInfo, label) {
  await expect(page.locator("#sharePreview img")).toBeVisible({ timeout: 15_000 });
  const [download] = await Promise.all([page.waitForEvent("download"), page.click("#downloadCard")]);
  expect(download.suggestedFilename()).toMatch(/^christmas-tree-[A-Za-z0-9]+\.png$/);
  const path = testInfo.outputPath(`${label}.png`);
  await download.saveAs(path);
  return path;
}

test("不填邮箱：建树成功，主人链接提示醒目，两个链接用途分开", async ({ page }) => {
  const t = await createTree(page);
  await expect(page.locator(".save-warning")).toContainText(OWNER_WARNING);
  await expect(page.locator(".save-warning")).toContainText("验证邮箱并不能代替它");
  await expect(page.locator(".save-warning")).toContainText("恢复能力有限");
  expect(t.share).not.toContain("#k=");
  expect(t.owner).toContain(`${t.share}#k=`);
  await expect(page.locator(".linkbox .k").first()).toHaveText("🎁 公开分享链接");
  await expect(page.locator(".linkbox.secret .k")).toHaveText("🔑 主人链接（只给自己）");
  await expect(page.getByText("发给朋友，让他们来挂球")).toBeVisible();
  await expect(page.getByText("只自己保存：查看来信动态、邮件设置和平安夜拆信")).toBeVisible();
  await expect(page.getByRole("button", { name: "复制公开分享链接" })).toBeVisible();
  await expect(page.getByRole("button", { name: "复制主人链接" })).toBeVisible();
  await expect(page.getByRole("button", { name: /生成分享图/ })).toBeVisible();
});

test("填了邮箱：建树后立刻发验证码，验证后收到含主人链接的确认信", async ({ page, request }) => {
  const email = `e2e-${Date.now()}@example.com`;
  const t = await createTree(page, { email });
  await expect(page.locator("#code")).toBeVisible();
  // 主人链接提示不会因为填了邮箱而减弱
  await expect(page.locator(".save-warning")).toContainText(OWNER_WARNING);
  let mails = (await devMails(request)).filter((m) => m.to === email);
  expect(mails.map((m) => m.tag)).toEqual(["verify"]);
  expect(mails[0].text).not.toContain(t.key);
  const code = /验证码：(\d{6})/.exec(mails[0].text)[1];
  await page.fill("#code", code);
  await expect(page.locator(".verify.ok")).toBeVisible();
  mails = (await devMails(request)).filter((m) => m.to === email);
  const created = mails.find((m) => m.tag === "created");
  expect(created.text).toContain(t.share);
  expect(created.text).toContain(`#k=${t.key}`);
});

test("创建成功页生成分享图：二维码是公开分享链接，不含主人 key，可以下载", async ({ page }, testInfo) => {
  const t = await createTree(page, { name: "圣诞小屋" });
  await page.click("#makeCard");
  await expect(page.locator("#sharePreview img")).toHaveAttribute("data-qr", t.share);
  const path = await generateAndDownload(page, testInfo, "created");
  const qr = await decodeQr(path);
  expect(qr).toMatchObject({ width: 1080, height: 1920 });
  expect(qr.text).toBe(t.share);
  expect(qr.text).not.toContain(t.key);
  expect(qr.text).not.toContain("#");

  // 画进图里的全部文字：只有公开信息
  const spec = await page.evaluate(async (id) => (await import("/share.js")).shareSpec({ origin: location.origin, treeId: id, treeName: "圣诞小屋" }), t.id);
  const all = JSON.stringify(spec);
  expect(all).not.toContain(t.key);
  expect(all).not.toMatch(/@|#k=|email/);
  expect(spec.texts.time).toBe("2026 年 12 月 24 日 20:00 开启");

  // 换一种：重新生成后仍然是同一个公开链接
  await page.click("#regenCard");
  await expect(page.locator("#sharePreview img")).toHaveAttribute("data-qr", t.share);
});

test("主人页可以再次生成分享图，二维码仍指向公开页", async ({ page }, testInfo) => {
  const t = await createTree(page, { email: `owner-${Date.now()}@example.com` });
  await page.goto(t.owner);
  await expect(page.locator("#letters")).toBeVisible();
  await page.click("#makeCard");
  const path = await generateAndDownload(page, testInfo, "owner");
  const qr = await decodeQr(path);
  expect(qr.text).toBe(t.share);
  await page.keyboard.press("Escape");

  // 设置里也能生成
  await page.click("#mailSettings");
  await page.click("#settingsCard");
  const path2 = await generateAndDownload(page, testInfo, "owner-settings");
  expect((await decodeQr(path2)).text).toBe(t.share);
});

test("页脚：备案号、官方查询链接、隐私政策和使用须知可访问，页面不横向溢出", async ({ page }) => {
  for (const path of ["/", "/privacy", "/terms", "/report"]) {
    await page.goto(path);
    const footer = page.locator("#site-footer");
    await expect(footer).toBeVisible();
    const icp = footer.getByRole("link", { name: "粤ICP备2026191714号" });
    await expect(icp).toHaveAttribute("href", "https://beian.miit.gov.cn/");
    await expect(icp).toHaveAttribute("target", "_blank");
    await expect(icp).toHaveAttribute("rel", "noopener noreferrer");
    const psb = footer.getByRole("link", { name: /粤公网安备44010602017996号/ });
    await expect(psb).toHaveAttribute("href", "https://beian.mps.gov.cn/#/query/webSearch?code=44010602017996");
    // 字号和透明度足够清晰
    const style = await icp.evaluate((el) => ({ size: parseFloat(getComputedStyle(el).fontSize), opacity: getComputedStyle(el.parentElement.parentElement).opacity }));
    expect(style.size).toBeGreaterThanOrEqual(12);
    expect(Number(style.opacity)).toBe(1);
    // 不固定悬浮
    expect(await footer.evaluate((el) => getComputedStyle(el).position)).not.toBe("fixed");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, path).toBeLessThanOrEqual(0);
  }
  await page.goto("/");
  await page.click("#site-footer >> text=隐私政策");
  await expect(page).toHaveTitle(/隐私政策/);
  await page.click("#site-footer >> text=使用须知");
  await expect(page).toHaveTitle(/使用须知/);
});

test("回归：挂球、匿名、主人来信动态和圣诞树动画都正常", async ({ page, browser }) => {
  const t = await createTree(page);
  const visitor = await (await browser.newContext()).newPage();
  await visitor.goto(t.share);
  await visitor.click("#hang");
  await visitor.check("#anon");
  await visitor.fill("#content", "平安夜见 🎄");
  await visitor.click("#hangForm button[type=submit]");
  await expect(visitor.locator(".orn")).toHaveCount(1);
  await expect(visitor.locator(".orn.swing")).toHaveCount(1);
  const anim = await visitor.locator(".bulb").first().evaluate((el) => getComputedStyle(el).animationName);
  expect(anim).toBe("twinkle");
  await expect(visitor.getByRole("link", { name: "举报这棵树" })).toBeVisible();

  await page.goto(t.owner);
  await expect(page.locator("#letters .envelope")).toHaveCount(1);
  await expect(page.locator("#letters")).toContainText("匿名朋友");
  await expect(page.locator("#letters")).toContainText("6 字");
});
