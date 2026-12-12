// 原创插画：小木屋 + 圣诞树 + 木头猫。全部是手写 SVG，不引用外部图片。

export const STYLES = [
  { name: "红", base: "#E0483E", light: "#FF8A7A", dark: "#9E2A24" },
  { name: "金", base: "#F2B33D", light: "#FFE08A", dark: "#B07514" },
  { name: "蓝", base: "#4A90D9", light: "#9CCBFF", dark: "#24609E" },
  { name: "粉", base: "#EE7FB0", light: "#FFC2DC", dark: "#B24A7C" },
  { name: "绿", base: "#3FAE6A", light: "#8FE3AE", dark: "#1F7442" },
  { name: "紫", base: "#8E6BD8", light: "#C9B5FF", dark: "#5A3FA0" },
];

const INK = "#3b2a1e";
const CX = 200;
const TIERS = [
  { top: 96, bot: 200, w: 78, b: 5 },
  { top: 140, bot: 285, w: 108, b: 6 },
  { top: 205, bot: 375, w: 138, b: 7 },
  { top: 280, bot: 465, w: 162, b: 8 },
  { top: 360, bot: 560, w: 182, b: 9 },
];
const BULBS = ["#FFD84D", "#FF6B6B", "#7FD1FF", "#9CFF8F", "#FFA8E0"];

function tierPath(t, dy = 0) {
  const { top, bot, w, b } = t;
  const T = top + dy, B = bot + dy, h = B - T;
  let d = `M${CX},${T} C${CX - w * 0.15},${T + h * 0.35} ${CX - w * 0.78},${B - h * 0.22} ${CX - w},${B} `;
  const step = (2 * w) / b;
  for (let i = 0; i < b; i++) {
    const x0 = CX - w + i * step;
    d += `Q${(x0 + step / 2).toFixed(1)},${B + 18} ${(x0 + step).toFixed(1)},${B} `;
  }
  d += `C${CX + w * 0.78},${B - h * 0.22} ${CX + w * 0.15},${T + h * 0.35} ${CX},${T} Z`;
  return d;
}

// 每层彩灯的电线：一条二次贝塞尔曲线。灯泡和圣诞球都按这条线定位。
function wire(t, ti) {
  const p0 = [CX - t.w * 0.8, t.bot - 40], p2 = [CX + t.w * 0.8, t.bot - 40], c = [CX, t.bot - 6];
  const n = 5 + ti * 2; // 灯泡间隔数，灯泡在 u = i / n（i = 0..n）
  const at = (u) => [
    (1 - u) ** 2 * p0[0] + 2 * (1 - u) * u * c[0] + u * u * p2[0],
    (1 - u) ** 2 * p0[1] + 2 * (1 - u) * u * c[1] + u * u * p2[1],
  ];
  return { p0, p2, c, n, at };
}

function lights(t, ti) {
  const { p0, p2, c, n, at } = wire(t, ti);
  let s = `<path d="M${p0} Q${c} ${p2}" fill="none" stroke="#2a1d14" stroke-width="1.6" opacity=".7"/>`;
  for (let i = 0; i <= n; i++) {
    const [x, y] = at(i / n);
    const col = BULBS[(i + ti) % BULBS.length];
    s += `<g class="bulb" style="animation-delay:${((i * 0.37 + ti * 0.21) % 2).toFixed(2)}s">
      <circle cx="${x.toFixed(1)}" cy="${(y + 4).toFixed(1)}" r="9" fill="${col}" opacity=".28"/>
      <ellipse cx="${x.toFixed(1)}" cy="${(y + 4).toFixed(1)}" rx="3.6" ry="4.8" fill="${col}" stroke="${INK}" stroke-width="1.2"/></g>`;
  }
  return s;
}

function star(cx, cy, R, r) {
  let pts = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rad = i % 2 ? r : R;
    pts.push(`${(cx + rad * Math.cos(a)).toFixed(1)},${(cy + rad * Math.sin(a)).toFixed(1)}`);
  }
  return pts.join(" ");
}

function gift(x, y, w, h, box, ribbon) {
  return `<g>
    <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="4" fill="${box}" stroke="${INK}" stroke-width="3"/>
    <rect x="${x - 4}" y="${y - 12}" width="${w + 8}" height="14" rx="4" fill="${box}" stroke="${INK}" stroke-width="3"/>
    <rect x="${x + w / 2 - 5}" y="${y - 12}" width="10" height="${h + 12}" fill="${ribbon}" stroke="${INK}" stroke-width="2"/>
    <path d="M${x + w / 2},${y - 12} q-16,-16 -20,-2 q4,8 20,2 q16,-16 20,-2 q-4,8 -20,2" fill="${ribbon}" stroke="${INK}" stroke-width="2.5" stroke-linejoin="round"/>
  </g>`;
}

function cat() {
  // 木头猫：坐在树边，围着红围巾
  return `<g class="cat" transform="translate(338 632)">
    <path d="M30,18 q34,-6 26,-38 q-4,-12 -12,-6 q6,22 -16,28" fill="#C9874E" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/>
    <ellipse cx="0" cy="14" rx="34" ry="30" fill="#D99A5E" stroke="${INK}" stroke-width="3"/>
    <ellipse cx="0" cy="22" rx="18" ry="16" fill="#F6DDB8"/>
    <path d="M-30,-40 l6,-26 l18,16 Z M30,-40 l-6,-26 l-18,16 Z" fill="#D99A5E" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/>
    <path d="M-25,-44 l3,-14 l9,8 Z M25,-44 l-3,-14 l-9,8 Z" fill="#F4A9A0"/>
    <circle cx="0" cy="-28" r="32" fill="#D99A5E" stroke="${INK}" stroke-width="3"/>
    <path d="M-8,-58 q8,-6 16,0 M-4,-52 q4,-3 8,0" fill="none" stroke="#A8683A" stroke-width="3" stroke-linecap="round"/>
    <ellipse cx="-11" cy="-28" rx="4" ry="5.5" fill="${INK}"/><ellipse cx="11" cy="-28" rx="4" ry="5.5" fill="${INK}"/>
    <circle cx="-9.5" cy="-30" r="1.6" fill="#fff"/><circle cx="12.5" cy="-30" r="1.6" fill="#fff"/>
    <ellipse cx="-20" cy="-17" rx="6" ry="3.5" fill="#F4A9A0" opacity=".85"/><ellipse cx="20" cy="-17" rx="6" ry="3.5" fill="#F4A9A0" opacity=".85"/>
    <path d="M-3,-20 l3,3 l3,-3 Z" fill="#E36F6F"/>
    <path d="M0,-17 q-4,6 -8,3 M0,-17 q4,6 8,3" fill="none" stroke="${INK}" stroke-width="2" stroke-linecap="round"/>
    <path d="M-30,-6 q30,16 60,0 l2,10 q-32,16 -64,0 Z" fill="#D2403A" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/>
    <path d="M14,2 l8,26 l-12,-2 l-6,-22" fill="#D2403A" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/>
    <path d="M-16,-2 v10 M-6,1 v10 M4,1 v10" stroke="#fff" stroke-width="2.5" opacity=".6"/>
    <ellipse cx="-14" cy="42" rx="11" ry="7" fill="#D99A5E" stroke="${INK}" stroke-width="3"/>
    <ellipse cx="14" cy="42" rx="11" ry="7" fill="#D99A5E" stroke="${INK}" stroke-width="3"/>
  </g>`;
}

export function sceneSVG() {
  const planks = Array.from({ length: 11 }, (_, i) => `<line x1="${i * 40}" y1="0" x2="${i * 40}" y2="610" stroke="#E2C9A2" stroke-width="2"/>`).join("");
  const floor = Array.from({ length: 6 }, (_, i) => `<line x1="0" y1="${622 + i * 22}" x2="400" y2="${622 + i * 22}" stroke="#A86F40" stroke-width="2"/>`).join("");
  const snow = Array.from({ length: 14 }, (_, i) => `<circle cx="${30 + ((i * 37) % 64)}" cy="${184 + ((i * 53) % 92)}" r="${1.4 + (i % 3) * 0.7}" fill="#fff" opacity=".85"/>`).join("");
  const topLights = Array.from({ length: 9 }, (_, i) => {
    const x = 24 + i * 44, y = 22 + Math.sin(i * 1.1) * 3;
    return `<g class="bulb" style="animation-delay:${(i * 0.31) % 2}s"><circle cx="${x}" cy="${y + 10}" r="10" fill="${BULBS[i % 5]}" opacity=".3"/><ellipse cx="${x}" cy="${y + 10}" rx="5" ry="6.5" fill="${BULBS[i % 5]}" stroke="${INK}" stroke-width="1.5"/><rect x="${x - 3}" y="${y}" width="6" height="5" fill="#4b3a2c"/></g>`;
  }).join("");

  const defs = `<defs>
    <linearGradient id="wall" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FBEBD2"/><stop offset="1" stop-color="#F1D9B5"/></linearGradient>
    <linearGradient id="night" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#16203F"/><stop offset="1" stop-color="#34407A"/></linearGradient>
    <radialGradient id="glow"><stop offset="0" stop-color="#FFE9A8" stop-opacity=".9"/><stop offset="1" stop-color="#FFE9A8" stop-opacity="0"/></radialGradient>
    ${STYLES.map((s, i) => `<radialGradient id="og${i}" cx=".38" cy=".32" r=".75"><stop offset="0" stop-color="${s.light}"/><stop offset=".55" stop-color="${s.base}"/><stop offset="1" stop-color="${s.dark}"/></radialGradient>`).join("")}
  </defs>`;

  const tiersBack = [...TIERS].reverse().map((t) => `<path d="${tierPath(t, 7)}" fill="#1E5634" stroke="${INK}" stroke-width="3.5" stroke-linejoin="round"/>`);
  const tiersFront = [...TIERS].reverse().map((t) => `<path d="${tierPath(t)}" fill="#2F8150" stroke="${INK}" stroke-width="3.5" stroke-linejoin="round"/>
      <path d="${tierPath({ ...t, w: t.w * 0.55, b: Math.max(3, t.b - 3) }, -4)}" fill="#3C9A60" opacity=".55"/>`);
  let tree = "";
  for (let i = 0; i < TIERS.length; i++) {
    tree += tiersBack[i] + tiersFront[i] + lights(TIERS[TIERS.length - 1 - i], TIERS.length - 1 - i);
  }

  return `${defs}
  <rect width="400" height="720" fill="url(#wall)"/>
  ${planks}
  <path d="M0,0 H400 V120 L200,8 L0,120 Z" fill="#8B5A36"/>
  <path d="M-10,128 L200,6 L410,128" fill="none" stroke="#5E3A22" stroke-width="16" stroke-linejoin="round"/>
  <path d="M-10,128 L200,6 L410,128" fill="none" stroke="${INK}" stroke-width="3" transform="translate(0 9)" opacity=".5"/>
  ${topLights}
  <!-- window -->
  <g>
    <rect x="16" y="168" width="84" height="120" rx="8" fill="url(#night)" stroke="#6B4429" stroke-width="9"/>
    <circle cx="78" cy="192" r="10" fill="#FFF3C4"/><circle cx="73" cy="189" r="9" fill="#24305C"/>
    ${snow}
    <line x1="58" y1="168" x2="58" y2="288" stroke="#6B4429" stroke-width="6"/>
    <line x1="16" y1="228" x2="100" y2="228" stroke="#6B4429" stroke-width="6"/>
    <path d="M10,292 q48,-14 96,0 v8 h-96 Z" fill="#fff" stroke="${INK}" stroke-width="2.5"/>
    <rect x="12" y="164" width="92" height="128" rx="10" fill="none" stroke="${INK}" stroke-width="3"/>
  </g>
  <!-- wreath -->
  <g transform="translate(345 225)">
    <circle r="30" fill="none" stroke="#2F8150" stroke-width="16"/>
    <circle r="38" fill="none" stroke="${INK}" stroke-width="3"/><circle r="22" fill="none" stroke="${INK}" stroke-width="3"/>
    ${[0, 60, 120, 180, 240, 300].map((a) => `<circle cx="${(30 * Math.cos((a * Math.PI) / 180)).toFixed(1)}" cy="${(30 * Math.sin((a * Math.PI) / 180)).toFixed(1)}" r="4.5" fill="#E0483E" stroke="${INK}" stroke-width="1.5"/>`).join("")}
    <path d="M0,30 q-18,-14 -22,2 q4,10 22,-2 q18,-14 22,2 q-4,10 -22,-2 M0,30 l-10,22 M0,30 l10,22" fill="#D2403A" stroke="${INK}" stroke-width="2.5" stroke-linejoin="round"/>
  </g>
  <!-- floor -->
  <rect x="0" y="610" width="400" height="110" fill="#C98B55"/>
  ${floor}
  <line x1="0" y1="610" x2="400" y2="610" stroke="${INK}" stroke-width="3"/>
  <ellipse cx="200" cy="668" rx="170" ry="34" fill="#B8322A" stroke="${INK}" stroke-width="3"/>
  <ellipse cx="200" cy="668" rx="146" ry="24" fill="none" stroke="#F2C26B" stroke-width="3" stroke-dasharray="8 7"/>
  <!-- star glow -->
  <circle cx="200" cy="86" r="62" fill="url(#glow)"/>
  <!-- trunk & pot -->
  <rect x="184" y="548" width="32" height="56" fill="#7A4A2B" stroke="${INK}" stroke-width="3"/>
  <path d="M150,598 H250 L240,664 H160 Z" fill="#C0392B" stroke="${INK}" stroke-width="3.5" stroke-linejoin="round"/>
  <rect x="144" y="590" width="112" height="18" rx="5" fill="#E05A47" stroke="${INK}" stroke-width="3.5"/>
  <path d="M156,628 H244" stroke="#F2C26B" stroke-width="5"/>
  ${tree}
  <polygon points="${star(200, 88, 27, 12)}" fill="#F7C948" stroke="${INK}" stroke-width="3.5" stroke-linejoin="round"/>
  <polygon points="${star(196, 85, 11, 5)}" fill="#FFF1B0" opacity=".8"/>
  ${gift(44, 622, 58, 44, "#4A90D9", "#F7C948")}
  ${gift(108, 640, 40, 30, "#F2B33D", "#D2403A")}
  ${gift(258, 640, 44, 30, "#3FAE6A", "#fff")}
  ${cat()}
  `;
}

// 圣诞球挂在彩灯电线上：只挂在两个灯泡中间的空档，挂钩正好落在电线上。
// 顺序 = 留言顺序：从树顶那条电线开始，每条从左到右，再到下一条。
// 越靠上的球越大：树顶那条只挂一颗最大的。
export const ORN_SCALE = 1.25;
const TIER_SCALE = [1.6, 1.4, 1.25, 1.12, 1.0];
const HOOK = 30; // ornamentSVG 里挂钩顶端到球心的距离（未缩放）
const BALL = 36; // 球的直径（未缩放）

export function computeSlots() {
  const primary = [];
  const overflow = [];
  TIERS.forEach((t, ti) => {
    const { n, at } = wire(t, ti);
    const scale = TIER_SCALE[ti];
    // 灯泡之间的空档在 u = (i + 0.5) / n。按球的大小决定隔几个空档挂一个，保证相邻的球不叠在一起
    const gap = Math.hypot(at(1 / n)[0] - at(0)[0], at(1 / n)[1] - at(0)[1]);
    const every = Math.max(1, Math.ceil((BALL * scale + 4) / gap));
    const c = (n - 1) / 2;
    const row = [];
    for (let i = 0; i < n; i++) {
      if ((i - c) % every !== 0) continue;
      const [x, y] = at((i + 0.5) / n);
      row.push({ x, wireY: y, scale, hook: 0 });
    }
    primary.push(...row);
    // 挂满之后的位置：只用下面三层（球小、下方有空间），挂在两颗球中间、绳子放长，
    // 不会挡住上面的大球
    if (ti >= 2) {
      for (let j = 0; j + 1 < row.length; j++) {
        overflow.push({ x: (row[j].x + row[j + 1].x) / 2, wireY: (row[j].wireY + row[j + 1].wireY) / 2 + 6, scale, hook: 32 });
      }
    }
  });
  return [...primary, ...overflow];
}

// 第 i 个球的位置（按留言顺序）。所有位置都用完后（35 个以上）从头再挂一轮，
// 稍微错开一点，会和前一轮有重叠。
export function slotFor(slots, i) {
  const lap = Math.floor(i / slots.length);
  const { x, wireY, scale, hook } = slots[i % slots.length];
  const dx = lap ? ((lap % 2) * 2 - 1) * 8 : 0;
  const extra = lap * 10;
  return { x: x + dx, y: wireY + (HOOK + hook + extra) * scale, hook: hook + extra, scale };
}

function shortLabel(name) {
  let out = "", units = 0;
  for (const ch of name) {
    const u = /[\u0000-ÿ]/.test(ch) ? 0.58 : 1;
    if (units + u > 3.6) return out + "…";
    out += ch; units += u;
  }
  return out;
}

export function ornamentSVG({ x, y, style = 0, label = "", id = "", cls = "", hook = 0, scale = ORN_SCALE }) {
  const s = Math.max(0, Math.min(STYLES.length - 1, style | 0));
  const esc = (t) => t.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  return `<g class="orn ${cls}" data-id="${esc(String(id))}" transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${scale})" tabindex="0" role="button">
    <g class="orn-inner">
      <path d="M0,${-30 - hook} V-21" stroke="#8a6a3a" stroke-width="1.6"/>
      <rect x="-5.5" y="-23" width="11" height="7" rx="2" fill="#E8C25A" stroke="${INK}" stroke-width="2"/>
      <circle r="18" fill="url(#og${s})" stroke="${INK}" stroke-width="2.6"/>
      <ellipse cx="-7" cy="-8" rx="5.5" ry="3.6" fill="#fff" opacity=".55" transform="rotate(-30 -7 -8)"/>
      ${label ? `<text y="4" text-anchor="middle" class="orn-label">${esc(shortLabel(label))}</text>` : ""}
    </g>
  </g>`;
}

export function miniBall(style) {
  const s = STYLES[style];
  return `<svg viewBox="-24 -32 48 56" width="40" height="46" aria-hidden="true">
    <defs><radialGradient id="mb${style}" cx=".38" cy=".32" r=".75"><stop offset="0" stop-color="${s.light}"/><stop offset=".55" stop-color="${s.base}"/><stop offset="1" stop-color="${s.dark}"/></radialGradient></defs>
    <rect x="-5.5" y="-25" width="11" height="7" rx="2" fill="#E8C25A" stroke="${INK}" stroke-width="2"/>
    <circle r="18" fill="url(#mb${style})" stroke="${INK}" stroke-width="2.6"/>
    <ellipse cx="-7" cy="-8" rx="5.5" ry="3.6" fill="#fff" opacity=".55" transform="rotate(-30 -7 -8)"/></svg>`;
}

// 给邮件插画脚本复用的绘制部件（scripts/mail-art/）。网页本身不使用，导出不改变任何画面。
export const parts = { tierPath, lights, star, gift, cat, TIERS, INK, BULBS, CX };
