// 生成邮件插画素材。用法：node scripts/mail-art/build.mjs（需要 Playwright 的 Chromium）
//
// 输出：
//   design/mail-art/master-<类型>.png            2400×1200 母版，无渐变（设计资产，不上线）
//   design/mail-art/master-<类型>-fade.png       2400×1200 母版，已合成底部渐变
//   public/img/mail/<类型>-wide.png              1440×720 横版（默认素材：平板、电脑、不支持媒体查询的客户端）
//   public/img/mail/<类型>-mobile.png            900×800 手机版（同一母版居中裁切，不拉伸）
//
// 渐变：底部 24% 由透明过渡到信纸底色 #fffaf0，最后一行像素与 HTML 背景完全一致。
// 渐变直接合成进图片，不依赖邮件客户端的 CSS。

import { chromium } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { masterSVG, VARIANTS, W, H } from "./scene.mjs";

export const PAPER = [255, 250, 240]; // #fffaf0
const FADE = 0.24;
const OUT = {
  wide: { w: 1440, h: 720, crop: { x: 0, y: 0, w: W, h: H } },
  // 手机版：取母版全高、中间 1350 宽（圣诞树区域 x≈960–1470 完整保留），等比缩到 900×800
  mobile: { w: 900, h: 800, crop: { x: (W - 1350) / 2, y: 0, w: 1350, h: H } },
};

mkdirSync("design/mail-art", { recursive: true });
mkdirSync("public/img/mail", { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 800, height: 600 } });

for (const variant of Object.keys(VARIANTS)) {
  const svg = masterSVG(variant);
  const files = await page.evaluate(async ({ svg, W, H, FADE, PAPER, OUT }) => {
    const img = new Image();
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
    await img.decode();
    const master = document.createElement("canvas");
    master.width = W; master.height = H;
    const m = master.getContext("2d");
    m.drawImage(img, 0, 0, W, H);
    const raw = master.toDataURL("image/png");

    // 底部渐变：逐行用 smootherstep 曲线混合到信纸色，过渡长而柔和，没有明显色带
    const start = Math.round(H * (1 - FADE));
    for (let y = start; y < H; y++) {
      const t = (y - start) / (H - 1 - start);
      const a = t * t * t * (t * (t * 6 - 15) + 10);
      m.fillStyle = `rgba(${PAPER[0]},${PAPER[1]},${PAPER[2]},${a})`;
      m.fillRect(0, y, W, 1);
    }
    m.fillStyle = `rgb(${PAPER.join(",")})`;
    m.fillRect(0, H - 2, W, 2); // 最后两行精确等于背景色
    const faded = master.toDataURL("image/png");

    const out = { raw, faded };
    for (const [name, o] of Object.entries(OUT)) {
      const c = document.createElement("canvas");
      c.width = o.w; c.height = o.h;
      const g = c.getContext("2d");
      g.imageSmoothingEnabled = true;
      g.imageSmoothingQuality = "high";
      g.drawImage(master, o.crop.x, o.crop.y, o.crop.w, o.crop.h, 0, 0, o.w, o.h);
      g.fillStyle = `rgb(${PAPER.join(",")})`;
      g.fillRect(0, o.h - 2, o.w, 2);
      out[name] = c.toDataURL("image/png");
    }
    return out;
  }, { svg, W, H, FADE, PAPER, OUT });

  const save = (path, dataUrl) => writeFileSync(path, Buffer.from(dataUrl.split(",")[1], "base64"));
  save(`design/mail-art/master-${variant}.png`, files.raw);
  save(`design/mail-art/master-${variant}-fade.png`, files.faded);
  save(`public/img/mail/${variant}-wide.png`, files.wide);
  save(`public/img/mail/${variant}-mobile.png`, files.mobile);
  writeFileSync(`design/mail-art/master-${variant}.svg`, svg);
  console.log("built", variant);
}
await browser.close();
