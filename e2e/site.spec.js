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

async function createTree(page, { name = "龙井茶", email, site = "/" } = {}) {
  await page.goto(site);
  await page.fill("#name", name);
  if (email) await page.fill("#email", email);
  await page.click("#create .btn");
  await expect(page.locator(".save-warning")).toBeVisible();
  const share = (await page.textContent("#shareLink")).trim();
  const owner = (await page.textContent("#ownerLink")).trim();
  expect(new URL(share).origin).toBe(new URL(page.url()).origin);
  expect(new URL(share).hostname).toBe("localhost");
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
  await page.goto(t.owner);
  await page.click("#mailSettings");
  const saveToggle = page.waitForResponse((r) => r.url().endsWith("/settings") && r.request().method() === "POST");
  await page.locator("label.switch").filter({ has: page.locator("#sRealtime") }).click();
  expect((await saveToggle).ok()).toBe(true);
  await expect(page.locator("#sRealtime")).not.toBeChecked();
  await expect(page.locator("#sChristmas")).toBeChecked();
  const resend = page.waitForResponse((r) => r.url().endsWith("/email/confirmation"));
  await page.click("#resendConfirmation");
  expect((await resend).status()).toBe(429);
  await expect(page.locator("#toast")).toContainText("秒后");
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
    // 官方图标真实加载成功（不是破图）
    const icon = psb.locator("img");
    await expect(icon).toHaveAttribute("src", "/img/gongan-beian.png");
    expect(await icon.evaluate((img) => img.complete && img.naturalWidth === 36 && img.naturalHeight === 40)).toBe(true);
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

test("本地存储和剪贴板被拒绝时可以取回主人链接，手动选择后进入主人页", async ({ page }) => {
  await page.addInitScript(() => {
    Storage.prototype.setItem = () => { throw new Error("storage unavailable"); };
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async () => { throw new Error("clipboard unavailable"); } } });
    document.execCommand = () => false;
  });
  const t = await createTree(page);
  await page.click("#copyOwner");
  await expect(page.locator("#manualCopy textarea")).toHaveValue(t.owner);
  await expect(page.locator("#savedOwner")).not.toBeChecked();
  await page.keyboard.press("Escape");
  await page.check("#savedOwner");
  await page.click("#goTree");
  await expect(page.locator("#letters")).toBeVisible();
  expect(new URL(page.url()).hash).toBe("");
  await page.reload();
  await expect(page.locator("#mailSettings")).toBeVisible();
});

test("微信样式环境中的分享图生成失败后可重试并长按保存", async ({ page }, testInfo) => {
  await page.addInitScript(() => {
    const real = HTMLCanvasElement.prototype.toBlob;
    window.simulateCanvasFailure = true;
    HTMLCanvasElement.prototype.toBlob = function(callback, ...args) {
      if (window.simulateCanvasFailure) { callback(null); return; }
      return real.call(this, callback, ...args);
    };
  });
  await page.goto("/");
  await page.fill("#name", "树".repeat(13));
  await page.click("#create .btn");
  await expect(page.locator("#err")).toContainText("12");
  await expect(page.locator("#name")).toHaveValue("树".repeat(13));
  const t = await createTree(page, { name: '林<&"👩🏽‍🎄圣诞树朋友来信' });
  await page.click("#makeCard");
  await expect(page.locator("#regenCard")).toHaveText("重新生成");
  await expect(page.locator("#downloadCard")).not.toHaveAttribute("href", /.+/);
  await page.evaluate(() => { window.simulateCanvasFailure = false; });
  await page.click("#regenCard");
  await expect(page.locator("#sharePreview img")).toBeVisible();
  await page.selectOption("#cardStyle", "2");
  const path = await generateAndDownload(page, testInfo, "retry-qr");
  expect((await decodeQr(path)).text).toBe(t.share);
  await expect(page.getByText("微信中可以长按预览图保存。")).toBeVisible();
});

test("留言草稿保留超长输入，同一条留言在网络恢复后可以重试", async ({ page }) => {
  const t = await createTree(page);
  await page.evaluate(() => localStorage.clear());
  await page.goto(t.share);
  await page.click("#hang");
  const body = "👨‍👩‍👧‍👦".repeat(1000);
  await page.fill("#content", body + " ");
  await expect(page.locator("#len")).toHaveText("1001");
  await expect(page.locator("#limitTip")).toBeVisible();
  await page.fill("#content", body + "好");
  await expect(page.locator("#len")).toHaveText("1001");
  await expect(page.locator("#limitTip")).toBeVisible();
  await expect(page.locator("#content")).toHaveValue(body + "好");
  await page.fill("#author", "未使用的名字");
  await page.check("#anon");
  await page.fill("#content", body);
  await expect(page.locator("#len")).toHaveText("1000");
  let firstId = null, lastId = null;
  await page.route("**/messages", async (route) => {
    const req = route.request().postDataJSON();
    expect(req.author).toBe("");
    if (!firstId) {
      firstId = req.requestId;
      const saved = await route.fetch();
      expect(saved.ok()).toBe(true);
      return route.abort("connectionreset");
    }
    lastId = req.requestId;
    await route.continue();
  });
  await page.click("#hangForm button[type=submit]");
  await expect(page.locator("#herr")).toContainText("网络");
  await page.click("#hangForm button[type=submit]");
  await expect(page.locator(".orn")).toHaveCount(1);
  expect(lastId).toBe(firstId);
});

test("解锁后经主人接口下载完整 TXT 和多张私人 PNG", async ({ page, request }, testInfo) => {
  const openPort = Number(process.env.E2E_PORT || 8788) + 1;
  const t = await createTree(page, { name: "私人来信", site: "http://localhost:" + openPort });
  const body = " " + Array.from({ length: 56 }, (_, i) => "第" + i + "行 🎄e\u0301").join("\n") + " ";
  const base = "http://localhost:" + openPort + "/api/trees/" + t.id;
  for (const [i, msg] of [
    { anonymous: true, author: "不应保留", content: body },
    { anonymous: false, author: "阿禾", content: "最后一封 👩🏽‍🎄" },
  ].entries()) {
    const r = await request.post(base + "/messages", {
      headers: { origin: "http://localhost:" + openPort },
      data: { ...msg, requestId: "test-export-" + t.id + "-" + i, style: i },
    });
    expect(r.ok()).toBe(true);
  }
  await page.goto(t.owner);
  await page.click("#exportLetters");
  await expect(page.getByText(/文件包含完整来信/)).toBeVisible();
  await page.click("#exportTxt");
  await expect(page.locator("#downloadPrivate")).toBeVisible();
  const save = async (file) => {
    const [download] = await Promise.all([page.waitForEvent("download"), page.click("#downloadPrivate")]);
    await download.saveAs(testInfo.outputPath(file));
    return readFile(testInfo.outputPath(file));
  };
  const text = (await save("letters.txt")).toString("utf8");
  expect(text).toContain(body);
  expect(text).toContain("匿名朋友（匿名）");
  expect(text).not.toContain("不应保留");
  expect(text.indexOf(body)).toBeLessThan(text.indexOf("最后一封"));
  await page.click("#exportPng");
  await expect(page.locator("#exportPreview img")).toBeVisible();
  const first = PNG.sync.read(await save("letters-1.png"));
  expect(first.width).toBe(720);
  expect(first.height).toBeLessThanOrEqual(1842);
  await page.click("#nextPrivate");
  await expect(page.locator("#exportStatus")).toContainText("最后一张");
  const last = PNG.sync.read(await save("letters-2.png"));
  expect(last.height).toBeLessThan(first.height);
  await expect(page.locator("#nextPrivate")).toBeHidden();
});

test("主人页在隐藏期间暂停刷新，恢复后只进行一次到期检查", async ({ page }) => {
  const t = await createTree(page);
  await page.clock.install();
  const polls = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.endsWith("/owner")) polls.push(request.url());
  });
  await page.goto(t.owner);
  await expect(page.locator("#letters")).toBeVisible();
  const initial = polls.length;
  await page.clock.setSystemTime(new Date("2031-12-25T12:00:00Z"));
  await page.clock.fastForward(1500);
  await expect(page.locator("#cd b").first()).toBeVisible();
  await expect(page.locator("#exportLetters")).toHaveCount(0);
  const setHidden = async (value) => page.evaluate((hidden) => {
    Object.defineProperty(document, "hidden", { value: hidden, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  }, value);
  await setHidden(true);
  await page.clock.fastForward(180_000);
  expect(polls.length).toBe(initial);
  await setHidden(false);
  await expect.poll(() => polls.length).toBe(initial + 1);
  await setHidden(true);
  await setHidden(false);
  await page.clock.fastForward(10_000);
  expect(polls.length).toBe(initial + 1);
});

test("受限 Canvas 的手机浏览器可下载较小海报并解出公开二维码", async ({ page }, testInfo) => {
  await page.addInitScript(() => {
    const context = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function(...args) {
      if (this.width > 600) return null;
      return context.apply(this, args);
    };
  });
  const t = await createTree(page, { name: "👨‍👩‍👧‍👦".repeat(12) });
  await page.click("#makeCard");
  const qr = await decodeQr(await generateAndDownload(page, testInfo, "small-qr"));
  expect(qr).toEqual({ text: t.share, width: 540, height: 960 });
});

test("大树只加载信封，主人点击单封后可以重试读取正文", async ({ page, playwright }) => {
  const site = "http://localhost:" + (Number(process.env.E2E_PORT || 8788) + 1);
  const t = await createTree(page, { site });
  for (let group = 0; group < 3; group++) {
    const visitor = await playwright.request.newContext({ baseURL: site, extraHTTPHeaders: { origin: site } });
    try {
      for (let i = group * 9; i < Math.min((group + 1) * 9, 26); i++) {
        const r = await visitor.post("/api/trees/" + t.id + "/messages", {
          data: { anonymous: false, author: "同一个昵称", content: "第 " + (i + 1) + " 封的正文",
            requestId: "many-" + t.id + "-" + i, style: i % 6 },
        });
        expect(r.ok()).toBe(true);
      }
    } finally { await visitor.dispose(); }
  }
  const ownerRequest = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith("/owner"));
  await page.goto(t.owner);
  const metadata = await (await ownerRequest).json();
  expect(metadata.bodyPaged).toBe(true);
  expect(metadata.letters).toHaveLength(26);
  expect(metadata.letters.every((m) => !("content" in m))).toBe(true);
  let fetches = 0;
  await page.route("**/letters/*", (route) => ++fetches === 1 ? route.abort("connectionreset") : route.continue());
  await page.click("#readAll");
  await expect(page.locator("#retryLetter")).toBeVisible();
  await page.click("#retryLetter");
  await expect(page.locator(".letter .body")).toHaveText("第 1 封的正文");
  await page.click("#next");
  await expect(page.locator(".letter .body")).toHaveText("第 2 封的正文");
  expect(fetches).toBe(3);
});
