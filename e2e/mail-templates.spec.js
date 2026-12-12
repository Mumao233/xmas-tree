// 浏览器里检查邮件 HTML 的降级行为。这只是 Chromium 的模拟结果，不能代替真实邮件客户端测试。
import { test, expect } from "@playwright/test";
import * as T from "../src/lib/templates.js";

const SITE = "https://tree.mumao.cc";
const share = `${SITE}/t/Ab3dEf7h`;
const t = Date.parse("2026-12-15T06:32:00Z");
const mails = {
  verify: T.verifyMail({ code: "482913", siteUrl: SITE }),
  created: T.createdMail({ treeName: "龙井茶", shareUrl: share, ownerUrl: `${share}#k=${"Kx9_mPq2Lw".repeat(6)}`, christmas: true, realtime: true }),
  digest: T.digestMail({ treeName: "龙井茶", letters: [{ author: "一个名字特别特别长的朋友", chars: 999, created_at: t }], totalCount: 1, totalChars: 999, treeUrl: share, unsubUrl: `${SITE}/u/Ab3dEf7h?s=x`, unlockText: "2026 年 12 月 24 日 20:00" }),
  christmas: T.christmasMail({ treeName: "龙井茶", messages: [{ author: "小林", content: "https://example.com/" + "a".repeat(120), created_at: t }], treeUrl: share }),
};
// 不让模拟测试去外网拉图：只检查哪张插画处于可见状态
const visibleHeroes = (page) => page.evaluate(() => [...document.images]
  .filter((img) => { const r = img.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(img).display !== "none"; })
  .map((img) => img.src.split("/").pop()));
const layoutOk = (page) => page.evaluate(() => ({
  overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  title: !!document.querySelector(".title")?.getBoundingClientRect().height,
}));

for (const [kind, mail] of Object.entries(mails)) {
  test(`${kind}：各宽度只显示一张对应插画，不横向溢出`, async ({ page }) => {
    await page.route("https://tree.mumao.cc/**", (r) => r.fulfill({ status: 404 })); // 模拟图片被拦截
    for (const width of [320, 375, 390, 430, 768, 820, 1024, 1280, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      await page.setContent(mail.html);
      const heroes = await visibleHeroes(page);
      expect(heroes, `${width}px`).toEqual([width <= 600 ? `${kind}-mobile.png` : `${kind}-wide.png`]);
      const l = await layoutOk(page);
      expect(l.overflow, `${width}px`).toBeLessThanOrEqual(0);
      expect(l.title).toBe(true);
    }
    // 图片被拦截时，正文和按钮/验证码仍然可见
    await expect(page.locator(".title")).toBeVisible();
    if (kind === "verify") await expect(page.locator(".code")).toHaveText("482913");
    else await expect(page.locator("a", { hasText: /圣诞/ }).last()).toBeVisible();
  });

  test(`${kind}：<style> 被删除时仍显示横版插画、版面完整`, async ({ page }) => {
    await page.route("https://tree.mumao.cc/**", (r) => r.fulfill({ status: 404 }));
    for (const width of [320, 375, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await page.setContent(mail.html.replace(/<style>[\s\S]*?<\/style>/, ""));
      expect(await visibleHeroes(page)).toEqual([`${kind}-wide.png`]);
      expect((await layoutOk(page)).overflow).toBeLessThanOrEqual(0);
    }
  });
}
