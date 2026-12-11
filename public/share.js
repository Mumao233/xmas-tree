// 分享图：在浏览器里用 canvas 生成 1080×1920（9:16）的 PNG，二维码指向公开分享页。
// 只在用户点「生成分享图」时才加载（连同二维码库），不影响首屏。
//
// 安全约束：图里只出现公开信息（树名、邀请语、拆信时间、公开链接和它的二维码）。
// 函数入参里就没有主人 key 和邮箱，二维码内容由 treeId 和 origin 拼出，不读当前地址栏。

import { sceneSVG, computeSlots, slotFor, ornamentSVG } from "/art.js";

export const W = 1080;
export const H = 1920;
export const INVITES = [
  "来我的圣诞树上挂一颗小球吧",
  "给我留一封平安夜再打开的来信",
  "平安夜 20:00，一起拆开这些心意",
];
const THEMES = [
  { top: "#2c3766", bottom: "#141a34", glow: "rgba(255, 214, 120, .20)" }, // 夜蓝
  { top: "#4a2a1f", bottom: "#1d110c", glow: "rgba(255, 190, 110, .22)" }, // 壁炉
  { top: "#1f4a3a", bottom: "#0e231b", glow: "rgba(250, 230, 160, .18)" }, // 松林
];
const INK = "#3b2a1e";
const CREAM = "#fbf1de";
const RED = "#d2403a";
const FONT = '"PingFang SC", "HarmonyOS Sans SC", "MiSans", "Microsoft YaHei", "Noto Sans CJK SC", system-ui, sans-serif';

export function shareUrlFor(origin, treeId) {
  if (!/^[A-Za-z0-9]{4,16}$/.test(treeId)) throw new Error("bad tree id");
  const base = new URL(origin);
  const local = base.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname);
  if ((!local && base.protocol !== "https:") || base.pathname !== "/" || base.username || base.password || base.search || base.hash) throw new Error("bad site URL");
  return `${base.origin}/t/${treeId}`;
}

// 画面里会出现的全部文字，测试会检查这里不含主人 key、邮箱
export function shareSpec({ origin, treeId, treeName, variant = 0 }) {
  const url = shareUrlFor(origin, treeId);
  return {
    url,
    variant: variant % INVITES.length,
    texts: {
      label: "平 安 夜 圣 诞 树",
      title: `${treeName} 的圣诞树`,
      invite: INVITES[variant % INVITES.length],
      time: "2026 年 12 月 24 日 20:00 开启",
      scan: "扫码挂一颗小球",
      link: url.replace(/^https?:\/\//, ""),
    },
  };
}

/**
 * 生成分享图，返回 { blob, spec }。
 * ornaments：公开的球样式列表（只用 style，不画名字）
 */
export async function renderShareCard({ origin, treeId, treeName, variant = 0, ornaments = [] }) {
  const spec = shareSpec({ origin, treeId, treeName, variant });
  const { default: qrcode } = await import("/vendor/qrcode.mjs");
  const qr = qrcode(0, "M");
  qr.addData(spec.url);
  qr.make();

  let tree = null;
  try { tree = await loadTreeImage(treeId, ornaments); } catch { tree = null; }

  // Keep the original poster by default. Some WebViews reject SVG canvas export
  // or cannot allocate the full surface. Retry with an illustration-free canvas,
  // then halve both dimensions while retaining the QR quiet zone.
  try {
    return { blob: await draw(spec, qr, tree), spec };
  } catch {
    if (tree) {
      try { return { blob: await draw(spec, qr, null), spec }; } catch {}
    }
    return { blob: await draw(spec, qr, null, 0.5), spec };
  }
}

async function draw(spec, qr, treeImg, scale = 1) {
  const canvas = document.createElement("canvas");
  canvas.width = W * scale; canvas.height = H * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) { canvas.width = canvas.height = 0; throw new Error("canvas unavailable"); }
  ctx.scale(scale, scale);
  const theme = THEMES[spec.variant % THEMES.length];

  // 背景
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, theme.top); bg.addColorStop(1, theme.bottom);
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(W / 2, 640, 40, W / 2, 640, 620);
  glow.addColorStop(0, theme.glow); glow.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);
  snow(ctx, spec.url);

  // 顶部小标题
  ctx.fillStyle = "#f2d38a";
  ctx.font = `700 34px ${FONT}`;
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillText(spec.texts.label, W / 2, 108);

  // 插画
  const fx = 170, fy = 160, fw = 740, fh = 1036;
  ctx.save();
  roundRect(ctx, fx, fy, fw, fh, 44); ctx.clip();
  if (treeImg) ctx.drawImage(treeImg, fx, fy, fw, fh);
  else simpleTree(ctx, fx, fy, fw, fh);
  ctx.restore();
  ctx.lineWidth = 7; ctx.strokeStyle = INK;
  roundRect(ctx, fx, fy, fw, fh, 44); ctx.stroke();

  // 卡片
  const cx = 90, cy = 1150, cw = W - 180, ch = 700;
  ctx.fillStyle = "rgba(0,0,0,.28)"; roundRect(ctx, cx, cy + 12, cw, ch, 48); ctx.fill();
  ctx.fillStyle = CREAM; roundRect(ctx, cx, cy, cw, ch, 48); ctx.fill();
  ctx.lineWidth = 6; ctx.strokeStyle = INK; roundRect(ctx, cx, cy, cw, ch, 48); ctx.stroke();

  // 树名丝带
  ribbon(ctx, W / 2, cy, spec.texts.title);

  ctx.fillStyle = INK;
  fitText(ctx, spec.texts.invite, W / 2, cy + 112, cw - 100, 900, 48);
  ctx.fillStyle = RED;
  fitText(ctx, spec.texts.time, W / 2, cy + 178, cw - 100, 800, 36);

  // 二维码（白底 + 4 格静区）
  const n = qr.getModuleCount();
  const cell = Math.floor(300 / (n + 8));
  const size = cell * (n + 8);
  const qx = Math.round(W / 2 - size / 2), qy = cy + 230;
  ctx.fillStyle = "#ffffff"; roundRect(ctx, qx - 6, qy - 6, size + 12, size + 12, 22); ctx.fill();
  ctx.lineWidth = 4; ctx.strokeStyle = INK; roundRect(ctx, qx - 6, qy - 6, size + 12, size + 12, 22); ctx.stroke();
  ctx.fillStyle = "#1e1410";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    if (qr.isDark(r, c)) ctx.fillRect(qx + (c + 4) * cell, qy + (r + 4) * cell, cell, cell);
  }

  ctx.fillStyle = INK;
  ctx.font = `800 32px ${FONT}`;
  ctx.fillText(spec.texts.scan, W / 2, qy + size + 52);
  ctx.fillStyle = "#8a6d55";
  fitText(ctx, spec.texts.link, W / 2, qy + size + 98, cw - 120, 500, 26);

  return new Promise((resolve, reject) => {
    const release = () => { canvas.width = canvas.height = 0; };
    try {
      canvas.toBlob((blob) => {
        release();
        if (blob) resolve(blob); else reject(new Error("toBlob failed"));
      }, "image/png");
    } catch (error) { release(); reject(error); }
  });
}

async function loadTreeImage(treeId, ornaments) {
  const slots = computeSlots(treeId);
  // 还没有人挂球时放几颗不带名字的装饰球，树不至于光秃秃
  if (!ornaments.length) ornaments = [0, 1, 2, 3, 4, 5, 1, 3].map((style) => ({ style }));
  const balls = ornaments.slice(0, 24).map((o, i) => ornamentSVG({ ...slotFor(slots, i), style: o.style || 0 })).join("");
  // 截取场景中间（屋顶灯串到礼物），比例与画框一致 740:1036 ≈ 400:560
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="740" height="1036" viewBox="0 60 400 560">${sceneSVG()}<g>${balls}</g></svg>`;
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const img = new Image();
    img.decoding = "async";
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
    return img;
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

function simpleTree(ctx, x, y, w, h) {
  ctx.fillStyle = "#f6e7cf"; ctx.fillRect(x, y, w, h);
  ctx.fillStyle = "#2f8150"; ctx.strokeStyle = INK; ctx.lineWidth = 6;
  for (let i = 0; i < 4; i++) {
    const top = y + 140 + i * 170, half = 120 + i * 70;
    ctx.beginPath(); ctx.moveTo(x + w / 2, top); ctx.lineTo(x + w / 2 - half, top + 260); ctx.lineTo(x + w / 2 + half, top + 260); ctx.closePath();
    ctx.fill(); ctx.stroke();
  }
  ctx.fillStyle = "#f7c948"; star(ctx, x + w / 2, y + 120, 44, 19); ctx.fill(); ctx.stroke();
}

function ribbon(ctx, x, y, text) {
  ctx.font = `900 44px ${FONT}`;
  const tw = Math.min(ctx.measureText(text).width, 640);
  const w = tw + 140, h = 92, l = x - w / 2, t = y - h / 2;
  ctx.beginPath();
  ctx.moveTo(l, t); ctx.lineTo(l + w, t); ctx.lineTo(l + w - 26, t + h / 2); ctx.lineTo(l + w, t + h);
  ctx.lineTo(l, t + h); ctx.lineTo(l + 26, t + h / 2); ctx.closePath();
  ctx.fillStyle = "rgba(0,0,0,.3)"; ctx.save(); ctx.translate(0, 8); ctx.fill(); ctx.restore();
  ctx.fillStyle = RED; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = INK; ctx.stroke();
  ctx.fillStyle = "#fff";
  fitText(ctx, text, x, y + 2, 640, 900, 44);
}

function fitText(ctx, text, x, y, maxW, weight, size) {
  let s = size;
  ctx.font = `${weight} ${s}px ${FONT}`;
  while (ctx.measureText(text).width > maxW && s > 18) { s -= 2; ctx.font = `${weight} ${s}px ${FONT}`; }
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillText(text, x, y, maxW);
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

function star(ctx, cx, cy, R, r) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5, rad = i % 2 ? r : R;
    ctx[i ? "lineTo" : "moveTo"](cx + rad * Math.cos(a), cy + rad * Math.sin(a));
  }
  ctx.closePath();
}

// 以链接为种子的伪随机雪花，同一棵树每次生成一致
function snow(ctx, seed) {
  let h = 2166136261;
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  const rnd = () => ((h = Math.imul(h ^ (h >>> 13), 1274126177)) >>> 0) / 4294967296;
  for (let i = 0; i < 90; i++) {
    const x = rnd() * W, y = rnd() * H, r = 1.5 + rnd() * 4;
    ctx.fillStyle = `rgba(255,255,255,${0.15 + rnd() * 0.45})`;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }
}
