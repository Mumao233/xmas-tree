// 浏览器模拟预览（Chromium）：4 种邮件 × 手机 / iPad / 电脑，外加极端内容。
// 只代表浏览器渲染效果，不能代替真实邮件客户端测试。
// 用法：node scripts/mail-art/preview.mjs  → design/mail-preview/*.png
import { chromium } from "@playwright/test";
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import * as T from "../../src/lib/templates.js";

const SITE = "https://tree.mumao.cc";
const local = resolve("public").replace(/\\/g, "/");
const share = `${SITE}/t/Ab3dEf7h`;
const t = Date.parse("2026-12-15T06:32:00Z");
const mails = {
  verify: T.verifyMail({ code: "482913", siteUrl: SITE }),
  created: T.createdMail({ treeName: "龙井茶", shareUrl: share, ownerUrl: `${share}#k=Kx9_mPq2LwZ8vNcR4tYb7aHs`, christmas: true, realtime: true }),
  digest: T.digestMail({ treeName: "龙井茶", letters: [{ author: "小林", chars: 128, created_at: t }, { author: "匿名朋友", chars: 66, created_at: t + 9e5 }, { author: "室友", chars: 412, created_at: t + 14e5 }], totalCount: 8, totalChars: 1286, treeUrl: share, unsubUrl: `${SITE}/u/Ab3dEf7h?s=x7Kd9`, unlockText: "2026 年 12 月 24 日 20:00" }),
  christmas: T.christmasMail({ treeName: "龙井茶", messages: [
    { author: "小林", content: "圣诞快乐！\n这学期谢谢你陪我去图书馆赶 due，明年也要一起。", created_at: t },
    { author: "匿名朋友", content: "猜猜我是谁 🎅", created_at: t + 9e5 },
    { author: "室友", content: "平安夜快乐～记得早点睡，别又熬到三点。", created_at: t + 14e5 }], treeUrl: share }),
};
const extreme = {
  "extreme-created": T.createdMail({ treeName: "超级无敌长的名字测试树", shareUrl: share, ownerUrl: `${share}#k=${"Kx9_mPq2LwZ8vNcR4tYb7aHs".repeat(3)}`, christmas: true, realtime: true }),
  "extreme-christmas": T.christmasMail({ treeName: "超级无敌长的名字测试树", messages: Array.from({ length: 6 }, (_, i) => ({ author: i % 2 ? "一个名字特别特别长的朋友" : "匿名朋友", content: i === 0 ? "https://example.com/" + "a".repeat(80) : "平安夜快乐！".repeat(20 + i * 5), created_at: t + i * 6e5 })), treeUrl: share }),
};
const sizes = { mobile: 390, ipad: 820, pc: 1440 };

mkdirSync("design/mail-preview", { recursive: true });
const browser = await chromium.launch();
const shoot = async (name, html, width) => {
  const page = await browser.newPage({ viewport: { width, height: 900 }, deviceScaleFactor: 2 });
  // 写成本地文件再打开，插画才能从 public/img/mail 加载（about:blank 不允许读本地文件）
  const tmp = resolve(`design/mail-preview/_${name}.html`);
  writeFileSync(tmp, html.replaceAll(`${SITE}/img/`, `file://${local}/img/`));
  await page.goto(`file://${tmp}`, { waitUntil: "load" });
  const broken = await page.evaluate(() => [...document.images].filter((i) => i.getBoundingClientRect().height > 0 && !i.naturalWidth).length);
  if (broken) throw new Error(`${name}: ${broken} 张插画没有加载`);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const heroes = await page.evaluate(() => [...document.images].filter((i) => i.getBoundingClientRect().height > 0).map((i) => i.src.split("/").pop()));
  await page.screenshot({ path: `design/mail-preview/${name}.png`, fullPage: true });
  console.log(`${name.padEnd(26)} 横向溢出=${overflow}px  显示的插画=${heroes.join(",") || "无"}`);
  await page.close();
  rmSync(tmp);
};
for (const [kind, m] of Object.entries(mails)) for (const [label, w] of Object.entries(sizes)) await shoot(`${kind}-${label}`, m.html, w);
for (const [name, m] of Object.entries(extreme)) await shoot(`${name}-320`, m.html, 320);
await browser.close();
