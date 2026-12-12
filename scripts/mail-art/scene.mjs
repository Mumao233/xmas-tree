// 邮件插画母版：2400 × 1200 的横向木屋场景。
// 画法、配色、描边都复用网页 public/art.js，保证和网页、分享图是同一个画风。
//
// 构图：
//   - 圣诞树完整（星星到花盆、礼物、木头猫），集中在中间约 22% 宽度（x ≈ 960–1470），
//     远在 40–45% 的安全区（x ≈ 700–1700）之内，手机版裁切也不会碰到主体。
//   - 左侧壁炉、长袜、花环；右侧窗户、窗帘、矮柜和雪人玩偶。两侧允许被裁掉。
//   - 底部 24% 留给渐变（在 build.mjs 里合成），树和礼物都在渐变开始之前结束。
//
// 四种邮件共用同一个房间，只改树上的球数和礼物数量。

import { parts, STYLES, computeSlots, slotFor, ornamentSVG } from "../../public/art.js";

const { tierPath, lights, star, gift, cat, TIERS, INK, BULBS } = parts;
export const W = 2400;
export const H = 1200;
export const FLOOR_Y = 800;

export const VARIANTS = {
  verify: { balls: 3, gifts: 3, glow: 0.8 },
  created: { balls: 7, gifts: 3, glow: 0.9 },
  digest: { balls: 14, gifts: 4, glow: 0.95 },
  christmas: { balls: 21, gifts: 6, glow: 1.15 },
};

// 网页插画坐标系（400 × 720）里的树，缩放后放到母版中央
const S = 1.32;
const TX = W / 2 - 200 * S;
const TY = 75 - 58 * S;

function defs() {
  return `<defs>
    <linearGradient id="wall" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FBEBD2"/><stop offset="1" stop-color="#F1D9B5"/></linearGradient>
    <linearGradient id="night" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#16203F"/><stop offset="1" stop-color="#34407A"/></linearGradient>
    <linearGradient id="brick" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#B85A41"/><stop offset="1" stop-color="#9E4733"/></linearGradient>
    <radialGradient id="glow"><stop offset="0" stop-color="#FFE9A8" stop-opacity=".9"/><stop offset="1" stop-color="#FFE9A8" stop-opacity="0"/></radialGradient>
    <radialGradient id="fireglow"><stop offset="0" stop-color="#FFB24A" stop-opacity=".55"/><stop offset="1" stop-color="#FFB24A" stop-opacity="0"/></radialGradient>
    ${STYLES.map((s, i) => `<radialGradient id="og${i}" cx=".38" cy=".32" r=".75"><stop offset="0" stop-color="${s.light}"/><stop offset=".55" stop-color="${s.base}"/><stop offset="1" stop-color="${s.dark}"/></radialGradient>`).join("")}
  </defs>`;
}

function room() {
  const planks = Array.from({ length: 41 }, (_, i) => `<line x1="${i * 60}" y1="70" x2="${i * 60}" y2="${FLOOR_Y}" stroke="#E2C9A2" stroke-width="3"/>`).join("");
  const boards = Array.from({ length: 12 }, (_, i) => `<line x1="0" y1="${FLOOR_Y + 30 + i * 34}" x2="${W}" y2="${FLOOR_Y + 30 + i * 34}" stroke="#A86F40" stroke-width="3"/>`).join("");
  return `
  <rect width="${W}" height="${H}" fill="url(#wall)"/>
  ${planks}
  <rect x="0" y="0" width="${W}" height="70" fill="#8B5A36"/>
  <rect x="0" y="62" width="${W}" height="16" fill="#5E3A22"/>
  <line x1="0" y1="78" x2="${W}" y2="78" stroke="${INK}" stroke-width="4" opacity=".5"/>
  <rect x="0" y="${FLOOR_Y}" width="${W}" height="${H - FLOOR_Y}" fill="#C98B55"/>
  ${boards}
  <line x1="0" y1="${FLOOR_Y}" x2="${W}" y2="${FLOOR_Y}" stroke="${INK}" stroke-width="5"/>
  <ellipse cx="${W / 2}" cy="905" rx="560" ry="74" fill="#B8322A" stroke="${INK}" stroke-width="5"/>
  <ellipse cx="${W / 2}" cy="905" rx="500" ry="56" fill="none" stroke="#F2C26B" stroke-width="5" stroke-dasharray="14 12"/>`;
}

// 横梁下面垂下来的一整排彩灯
function ceilingLights() {
  let s = "";
  const spans = [[40, 700], [700, 1700], [1700, 2360]];
  let k = 0;
  for (const [a, b] of spans) {
    const sag = (b - a) * 0.07;
    s += `<path d="M${a},96 Q${(a + b) / 2},${96 + sag * 2} ${b},96" fill="none" stroke="#2a1d14" stroke-width="3" opacity=".7"/>`;
    const n = Math.round((b - a) / 70);
    for (let i = 1; i < n; i++) {
      const u = i / n;
      const x = (1 - u) ** 2 * a + 2 * (1 - u) * u * ((a + b) / 2) + u * u * b;
      const y = (1 - u) ** 2 * 96 + 2 * (1 - u) * u * (96 + sag * 2) + u * u * 96;
      const c = BULBS[k++ % BULBS.length];
      s += `<circle cx="${x.toFixed(1)}" cy="${(y + 12).toFixed(1)}" r="18" fill="${c}" opacity=".28"/>
        <rect x="${(x - 5).toFixed(1)}" y="${(y - 2).toFixed(1)}" width="10" height="8" fill="#4b3a2c"/>
        <ellipse cx="${x.toFixed(1)}" cy="${(y + 13).toFixed(1)}" rx="8" ry="10.5" fill="${c}" stroke="${INK}" stroke-width="2.4"/>`;
    }
  }
  return s;
}

function wreath(x, y, r = 58) {
  const berries = [0, 45, 90, 135, 180, 225, 270, 315]
    .map((a) => `<circle cx="${(r * Math.cos((a * Math.PI) / 180)).toFixed(1)}" cy="${(r * Math.sin((a * Math.PI) / 180)).toFixed(1)}" r="8" fill="#E0483E" stroke="${INK}" stroke-width="2.5"/>`)
    .join("");
  return `<g transform="translate(${x} ${y})">
    <circle r="${r}" fill="none" stroke="#2F8150" stroke-width="30"/>
    <circle r="${r + 15}" fill="none" stroke="${INK}" stroke-width="5"/><circle r="${r - 15}" fill="none" stroke="${INK}" stroke-width="5"/>
    ${berries}
    <path d="M0,${r} q-34,-26 -42,4 q8,18 42,-4 q34,-26 42,4 q-8,18 -42,-4 M0,${r} l-18,40 M0,${r} l18,40" fill="#D2403A" stroke="${INK}" stroke-width="4.5" stroke-linejoin="round"/>
  </g>`;
}

function stocking(x, y, color, cuff = "#fffaf0", flip = false) {
  const sx = flip ? -1 : 1;
  return `<g transform="translate(${x} ${y}) scale(${0.78 * sx} 0.78)">
    <path d="M-22,0 H22 V78 q0,26 26,34 q22,8 14,30 q-8,20 -40,8 L-14,138 q-12,-8 -10,-26 Z" fill="${color}" stroke="${INK}" stroke-width="4.5" stroke-linejoin="round"/>
    <rect x="-28" y="-6" width="56" height="26" rx="8" fill="${cuff}" stroke="${INK}" stroke-width="4.5"/>
  </g>`;
}

function fireplace() {
  const x0 = 150, x1 = 620, top = 280;
  const mortar = Array.from({ length: 9 }, (_, i) => {
    const y = 330 + i * 52;
    const off = i % 2 ? 0 : 40;
    const verts = Array.from({ length: 6 }, (_, j) => x0 + off + j * 85).filter((x) => x > x0 + 10 && x < x1 - 10)
      .map((x) => `<line x1="${x}" y1="${y}" x2="${x}" y2="${y + 52}" stroke="#7d3626" stroke-width="3" opacity=".55"/>`).join("");
    return `<line x1="${x0}" y1="${y}" x2="${x1}" y2="${y}" stroke="#7d3626" stroke-width="3" opacity=".55"/>${verts}`;
  }).join("");
  return `<g>
    <rect x="${x0}" y="${top}" width="${x1 - x0}" height="${FLOOR_Y - top}" fill="url(#brick)" stroke="${INK}" stroke-width="5"/>
    ${mortar}
    ${wreath((x0 + x1) / 2, 390, 52)}
    <rect x="${x0 - 40}" y="500" width="${x1 - x0 + 80}" height="40" rx="8" fill="#8B5A36" stroke="${INK}" stroke-width="5"/>
    <path d="M${x0 + 70},${FLOOR_Y} V610 q0,-50 50,-50 h${x1 - x0 - 240} q50,0 50,50 V${FLOOR_Y} Z" fill="#2a1a12" stroke="${INK}" stroke-width="5"/>
    <ellipse cx="${(x0 + x1) / 2}" cy="740" rx="190" ry="120" fill="url(#fireglow)"/>
    <rect x="${(x0 + x1) / 2 - 110}" y="760" width="220" height="24" rx="12" fill="#7A4A2B" stroke="${INK}" stroke-width="4"/>
    <rect x="${(x0 + x1) / 2 - 80}" y="738" width="170" height="24" rx="12" fill="#8f5a35" stroke="${INK}" stroke-width="4" transform="rotate(-6 ${(x0 + x1) / 2} 750)"/>
    <path d="M${(x0 + x1) / 2 - 70},752 q-10,-60 30,-96 q-4,40 22,48 q-6,-60 30,-90 q6,50 34,62 q14,-30 8,-56 q44,44 16,132 Z" fill="#F29B38" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/>
    <path d="M${(x0 + x1) / 2 - 30},752 q-4,-40 18,-62 q4,28 20,30 q2,-26 20,-40 q14,40 -4,72 Z" fill="#FFE07A"/>
    ${stocking(260, 540, "#D2403A")}
    ${stocking(385, 540, "#2F8150")}
    ${stocking(510, 540, "#D2403A", "#fffaf0", true)}
    <rect x="${x0 - 10}" y="470" width="22" height="34" rx="4" fill="#fffaf0" stroke="${INK}" stroke-width="3.5"/>
    <path d="M${x0 + 1},470 q-8,-14 0,-26 q8,12 0,26 Z" fill="#FFC94A" stroke="${INK}" stroke-width="2.5"/>
    <rect x="${x1 - 12}" y="470" width="22" height="34" rx="4" fill="#fffaf0" stroke="${INK}" stroke-width="3.5"/>
    <path d="M${x1 - 1},470 q-8,-14 0,-26 q8,12 0,26 Z" fill="#FFC94A" stroke="${INK}" stroke-width="2.5"/>
  </g>`;
}

function windowRight() {
  const x = 1790, y = 240, w = 340, h = 360;
  const flakes = Array.from({ length: 34 }, (_, i) => `<circle cx="${x + 20 + ((i * 97) % (w - 40))}" cy="${y + 20 + ((i * 61) % (h - 40))}" r="${2.5 + (i % 3) * 1.4}" fill="#fff" opacity=".85"/>`).join("");
  return `<g>
    <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="14" fill="url(#night)"/>
    <circle cx="${x + w - 80}" cy="${y + 70}" r="30" fill="#FFF3C4"/><circle cx="${x + w - 94}" cy="${y + 62}" r="27" fill="#24305C"/>
    ${flakes}
    <path d="M${x},${y + h - 40} q80,-36 170,-8 q90,26 170,-10 V${y + h} H${x} Z" fill="#eef2fb"/>
    <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="14" fill="none" stroke="#6B4429" stroke-width="18"/>
    <line x1="${x + w / 2}" y1="${y}" x2="${x + w / 2}" y2="${y + h}" stroke="#6B4429" stroke-width="12"/>
    <line x1="${x}" y1="${y + h / 2}" x2="${x + w}" y2="${y + h / 2}" stroke="#6B4429" stroke-width="12"/>
    <rect x="${x - 10}" y="${y - 10}" width="${w + 20}" height="${h + 20}" rx="18" fill="none" stroke="${INK}" stroke-width="5"/>
    <path d="M${x - 70},${y - 30} q40,170 10,420 q-10,30 40,26 q-30,-200 30,-446 Z" fill="#D2403A" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/>
    <path d="M${x + w + 70},${y - 30} q-40,170 -10,420 q10,30 -40,26 q30,-200 -30,-446 Z" fill="#D2403A" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/>
    <rect x="${x - 90}" y="${y - 44}" width="${w + 180}" height="22" rx="11" fill="#7A4A2B" stroke="${INK}" stroke-width="4"/>
    <path d="M${x - 24},${y + h + 6} q${w / 2 + 24},-26 ${w + 48},0 v16 h-${w + 48} Z" fill="#fff" stroke="${INK}" stroke-width="4"/>
  </g>`;
}

function cabinetAndToys() {
  const x = 1830, y = 660;
  return `<g>
    <rect x="${x}" y="${y}" width="270" height="${FLOOR_Y - y}" rx="10" fill="#9A6239" stroke="${INK}" stroke-width="5"/>
    <rect x="${x - 14}" y="${y - 18}" width="298" height="26" rx="8" fill="#B07344" stroke="${INK}" stroke-width="5"/>
    <line x1="${x + 135}" y1="${y + 16}" x2="${x + 135}" y2="${FLOOR_Y - 10}" stroke="${INK}" stroke-width="4"/>
    <circle cx="${x + 118}" cy="${y + 70}" r="6" fill="#F2C26B" stroke="${INK}" stroke-width="3"/>
    <circle cx="${x + 152}" cy="${y + 70}" r="6" fill="#F2C26B" stroke="${INK}" stroke-width="3"/>
    <!-- snowman plush -->
    <g transform="translate(${x + 70} ${y - 18})">
      <ellipse cx="0" cy="-40" rx="46" ry="42" fill="#fffaf0" stroke="${INK}" stroke-width="4.5"/>
      <circle cx="0" cy="-108" r="32" fill="#fffaf0" stroke="${INK}" stroke-width="4.5"/>
      <circle cx="-11" cy="-114" r="4" fill="${INK}"/><circle cx="11" cy="-114" r="4" fill="${INK}"/>
      <path d="M0,-104 l22,6 l-22,4 Z" fill="#F29B38" stroke="${INK}" stroke-width="2.5" stroke-linejoin="round"/>
      <ellipse cx="-20" cy="-98" rx="6" ry="3.5" fill="#F4A9A0"/><ellipse cx="20" cy="-98" rx="6" ry="3.5" fill="#F4A9A0"/>
      <path d="M-34,-82 q34,16 68,0 l2,14 q-36,16 -72,0 Z" fill="#2F8150" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/>
      <path d="M-30,-132 h60 v8 h-60 Z M-20,-170 h40 v40 h-40 Z" fill="#D2403A" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/>
      <circle cx="0" cy="-50" r="4.5" fill="${INK}"/><circle cx="0" cy="-30" r="4.5" fill="${INK}"/>
    </g>
    <!-- books -->
    <rect x="${x + 150}" y="${y - 44}" width="100" height="24" rx="4" fill="#4A90D9" stroke="${INK}" stroke-width="4"/>
    <rect x="${x + 160}" y="${y - 66}" width="84" height="22" rx="4" fill="#F2B33D" stroke="${INK}" stroke-width="4"/>
    <rect x="${x + 168}" y="${y - 86}" width="70" height="20" rx="4" fill="#D2403A" stroke="${INK}" stroke-width="4"/>
  </g>`;
}

function tree(variant) {
  const v = VARIANTS[variant];
  let tiers = "";
  for (let i = 0; i < TIERS.length; i++) {
    const t = TIERS[TIERS.length - 1 - i];
    tiers += `<path d="${tierPath(t, 7)}" fill="#1E5634" stroke="${INK}" stroke-width="3.5" stroke-linejoin="round"/>
      <path d="${tierPath(t)}" fill="#2F8150" stroke="${INK}" stroke-width="3.5" stroke-linejoin="round"/>
      <path d="${tierPath({ ...t, w: t.w * 0.55, b: Math.max(3, t.b - 3) }, -4)}" fill="#3C9A60" opacity=".55"/>
      ${lights(t, TIERS.length - 1 - i).replace(/class="bulb" style="[^"]*"/g, "")}`;
  }
  const slots = computeSlots();
  const balls = Array.from({ length: v.balls }, (_, i) => ornamentSVG({ ...slotFor(slots, i), style: [0, 2, 1, 3, 4, 5, 2, 0, 3][i % 9] }))
    .join("").replace(/ tabindex="0" role="button"/g, "").replace(/class="orn [^"]*"/g, "");
  const giftList = [
    [44, 622, 58, 44, "#4A90D9", "#F7C948"],
    [108, 640, 40, 30, "#F2B33D", "#D2403A"],
    [258, 640, 44, 30, "#3FAE6A", "#fff"],
    [-10, 646, 46, 30, "#D2403A", "#F7C948"],
    [70, 662, 36, 22, "#8E6BD8", "#fff"],
    [292, 662, 34, 22, "#EE7FB0", "#fff"],
  ].slice(0, v.gifts);
  return `<g transform="translate(${TX.toFixed(2)} ${TY.toFixed(2)}) scale(${S})">
    <circle cx="200" cy="86" r="${(66 * v.glow).toFixed(1)}" fill="url(#glow)"/>
    <rect x="184" y="548" width="32" height="56" fill="#7A4A2B" stroke="${INK}" stroke-width="3"/>
    <path d="M150,598 H250 L240,664 H160 Z" fill="#C0392B" stroke="${INK}" stroke-width="3.5" stroke-linejoin="round"/>
    <rect x="144" y="590" width="112" height="18" rx="5" fill="#E05A47" stroke="${INK}" stroke-width="3.5"/>
    <path d="M156,628 H244" stroke="#F2C26B" stroke-width="5"/>
    ${tiers}
    <polygon points="${star(200, 88, 27, 12)}" fill="#F7C948" stroke="${INK}" stroke-width="3.5" stroke-linejoin="round"/>
    <polygon points="${star(196, 85, 11, 5)}" fill="#FFF1B0" opacity=".8"/>
    ${balls}
    ${giftList.map((g) => gift(...g)).join("")}
    ${cat()}
  </g>`;
}

export function masterSVG(variant) {
  if (!VARIANTS[variant]) throw new Error(`unknown variant ${variant}`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  ${defs()}
  ${room()}
  ${fireplace()}
  ${windowRight()}
  ${cabinetAndToys()}
  ${ceilingLights()}
  ${tree(variant)}
</svg>`;
}
