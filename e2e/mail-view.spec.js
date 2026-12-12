import { test, expect } from "@playwright/test";

// Visibility alone passes when dark text is painted directly on the night sky.
async function expectReadable(page, selector) {
  const text = page.locator(selector).first();
  await expect(text).toBeVisible();
  const contrast = await text.evaluate((node) => {
    const luminance = (color) => {
      const [r, g, b] = color.match(/\d+/g).slice(0, 3).map((v) => {
        const x = Number(v) / 255;
        return x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4;
      });
      return .2126 * r + .7152 * g + .0722 * b;
    };
    const paper = getComputedStyle(node.closest("main")).backgroundColor;
    if (!paper.startsWith("rgb(")) return 0;
    const fg = luminance(getComputedStyle(node).color), bg = luminance(paper);
    return (Math.max(fg, bg) + .05) / (Math.min(fg, bg) + .05);
  });
  expect(contrast).toBeGreaterThanOrEqual(4.5);
}

const link = "/mail-view/Example1#v=fixture";
const api = "**/api/trees/Example1/mail-view?after=*";
const letter = { author: "送给冬日的一颗星星", chars: 99, created_at: Date.UTC(2026, 11, 12, 12, 7) };

test("邮件摘要和失效提示在浅色信纸上可读，摘要不显示正文", async ({ page }) => {
  await page.goto(link);
  await expect(page.locator("#state")).toContainText("链接已失效");
  await expectReadable(page, "#state");
  await page.route(api, (route) => route.fulfill({ json: {
    scope: "digest", name: "小安", next: null, letters: [{ ...letter, content: "不应展示" }],
  }}));
  await page.reload();
  await expect(page.locator("#letters")).toContainText(letter.author);
  await expect(page.locator("#letters")).toContainText("99 字");
  await expect(page.locator("#letters")).toContainText("20:07");
  await expect(page.locator("main")).not.toContainText("不应展示");
  await expect(page.locator("#more")).toBeHidden();
  for (const selector of ["h1", "#state", "#letters strong", "#letters time"]) await expectReadable(page, selector);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("拆信页长正文能换行，翻页后仍然可读", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.route(api, (route) => {
    const first = new URL(route.request().url()).searchParams.get("after") === "0";
    const content = first ? "第一行\n" + "x".repeat(800) : "<b>下一封</b>";
    return route.fulfill({ json: {
      scope: "christmas", name: "小安", next: first ? 25 : null, letters: [{ ...letter, content }],
    }});
  });
  await page.goto(link);
  await expectReadable(page, "#letters p");
  await expect(page.locator("#letters p")).toHaveCSS("white-space", "pre-wrap");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.locator("#more").click();
  await expect(page.locator("#letters p")).toHaveText("<b>下一封</b>");
  await expect(page.locator("#more")).toBeHidden();
  await expectReadable(page, "#letters p");
});
