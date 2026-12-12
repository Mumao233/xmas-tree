// 生成邮件插画 PNG：直接用网页的 art.js 场景截取两段，保证和网页、分享图同一画风。
// 用法：node scripts/render-mail-art.mjs   （需要已安装 Playwright 的 Chromium）
// 输出：public/img/mail/hero.png（验证码 / 创建确认 / 新来信提醒） 与 christmas.png（平安夜拆信）
import { chromium } from "@playwright/test";
import { sceneSVG, computeSlots, slotFor, ornamentSVG } from "../public/art.js";

const slots = computeSlots();
const balls = (n) => Array.from({ length: n }, (_, i) => ornamentSVG({ ...slotFor(slots, i), style: [0, 1, 2, 3, 4, 5][i % 6] })).join("");
const shots = [
  // 屋顶灯串、星星、窗户、花环和树冠，挂上最上面几颗球
  { file: "hero.png", viewBox: "0 36 400 220", balls: 4 },
  // 挂满球的树下部、礼物、花盆和木头猫
  { file: "christmas.png", viewBox: "0 452 400 220", balls: 21 },
];

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1080, height: 594 }, deviceScaleFactor: 1 });
for (const s of shots) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="594" viewBox="${s.viewBox}" preserveAspectRatio="xMidYMid slice">${sceneSVG()}<g>${balls(s.balls)}</g></svg>`;
  await page.setContent(`<!doctype html><html><body style="margin:0;background:#f4ecdd">${svg}</body></html>`);
  await page.screenshot({ path: `public/img/mail/${s.file}`, clip: { x: 0, y: 0, width: 1080, height: 594 } });
  console.log("wrote", s.file);
}
await browser.close();
