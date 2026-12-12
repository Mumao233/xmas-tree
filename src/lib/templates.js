// 邮件模板。HTML 用表格 + 内联样式（兼容 QQ 邮箱 / 网易 / Outlook），每封都带纯文本版本。
import { esc, formatBj } from "./util.js";
import { formatNumber } from "../../public/text.js";

const INK = "#3b2a1e";
const MUTED = "#8a6d55";
const RED = "#b8322a";
const GREEN = "#2f6b4a";
const PAPER = "#fffaf0"; // 与插画底部渐变的最终颜色逐像素一致
const PAGE = "#f4ecdd";
const SOFT = "#f6eedf";
const LINE = "#ece0cc";
const FONT = "-apple-system,BlinkMacSystemFont,'PingFang SC','Hiragino Sans GB','Microsoft YaHei','Helvetica Neue',Arial,sans-serif";
// 阿里云文档说明 HtmlBody 经 URL 传参时约 80KB 上限；留余量，正文超过这个大小就截断并引导回网页
export const MAX_HTML_BYTES = 60_000; // encoded HTML + text, leaving room for RPC fields

// 插画素材由 scripts/mail-art/ 从同一张母版导出（同一个木屋，按邮件类型改树上的球和礼物）：
//   <类型>-wide.png   1440×720，默认素材（平板、电脑、不支持媒体查询的客户端）
//   <类型>-mobile.png 900×800，窄屏素材（媒体查询生效时替换）
// 地址只由 SITE_URL 或系统生成的链接推出，不使用请求头；不带个人参数，不能用来追踪打开。
const HERO_KINDS = new Set(["verify", "created", "digest", "christmas"]);
function heroUrls(base, kind) {
  if (!HERO_KINDS.has(kind)) return null;
  try {
    return { wide: new URL(`/img/mail/${kind}-wide.png`, base).href, mobile: new URL(`/img/mail/${kind}-mobile.png`, base).href };
  } catch { return null; }
}

// 渐进增强的响应式：
//   - 全部关键样式内联。内联的内边距、字号按「任何宽度都不溢出」来定（左右 28px），
//     <style> 被删掉时插画用横版、版面在 320px 手机上也不会横向滚动；
//   - 媒体查询生效时：≥601px 放大留白和标题；≤600px 换成手机版插画；
//   - 手机版插画默认用内联样式隐藏，并用 MSO 条件注释整个隔离，经典 Outlook 只会看到横版图；
//   - 不依赖 JavaScript、Grid、绝对定位、CSS 渐变或蒙版。
const RESPONSIVE_CSS = `
  body,table,td,a{-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;}
  img{-ms-interpolation-mode:bicubic;}
  @media screen and (min-width:601px){
    .pad{padding-left:56px !important;padding-right:56px !important;}
    .title{font-size:28px !important;}
    .body{font-size:16px !important;}
    .code{font-size:34px !important;letter-spacing:10px !important;padding:16px 26px !important;}
    .block{padding:20px 24px !important;}
  }
  @media screen and (max-width:600px){
    .page{padding:14px 10px 28px !important;}
    .hero-desktop{display:none !important;max-height:0 !important;width:0 !important;overflow:hidden !important;}
    .hero-mobile{display:block !important;max-height:none !important;overflow:visible !important;}
    .pad{padding-left:24px !important;padding-right:24px !important;}
  }`;

function layout({ preheader, hero, title, body, footer }) {
  const heroRow = hero
    ? `<tr><td style="padding:0;line-height:0;font-size:0;border-radius:20px 20px 0 0;">
        <img class="hero-desktop" src="${esc(hero.wide)}" width="680" alt="木屋里的圣诞树" style="display:block;width:100%;max-width:680px;height:auto;border:0;outline:none;border-radius:20px 20px 0 0;background:${PAPER};">
        <!--[if !mso]><!-->
        <div class="hero-mobile" style="display:none;max-height:0;overflow:hidden;mso-hide:all;line-height:0;font-size:0;">
          <img src="${esc(hero.mobile)}" width="600" alt="木屋里的圣诞树" style="display:block;width:100%;height:auto;border:0;outline:none;border-radius:20px 20px 0 0;background:${PAPER};">
        </div>
        <!--<![endif]-->
      </td></tr>`
    : "";
  const titleHtml = title
    ? `<h1 class="title" style="margin:6px 0 18px;font-family:${FONT};font-size:24px;line-height:1.4;font-weight:800;color:${RED};">${title}</h1>`
    : "";
  return `<!DOCTYPE html><html lang="zh-CN" xmlns="http://www.w3.org/1999/xhtml" xmlns:o="urn:schemas-microsoft-com:office:office"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light">
<title>圣诞树来信</title>
<style>${RESPONSIVE_CSS}</style>
</head>
<body style="margin:0;padding:0;background:${PAGE};">
<span style="display:none!important;opacity:0;color:transparent;max-height:0;max-width:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;">${esc(preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${PAGE}" style="background:${PAGE};">
<tr><td class="page" align="center" style="padding:36px 16px 44px;">
  <!--[if mso]><table role="presentation" width="680" align="center" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
  <table role="presentation" width="680" cellpadding="0" cellspacing="0" border="0" bgcolor="${PAPER}" style="width:100%;max-width:680px;background:${PAPER};border-radius:20px;font-family:${FONT};color:${INK};">
    ${heroRow}
    <tr><td class="pad" style="padding:${hero ? 4 : 36}px 28px 8px;">
      <div style="font-family:${FONT};font-size:12px;letter-spacing:3px;color:${GREEN};font-weight:700;">🎄 圣诞树来信</div>
      ${titleHtml}
      <div class="body" style="font-family:${FONT};font-size:15px;line-height:1.85;color:${INK};">${body}</div>
    </td></tr>
    <tr><td class="pad" align="center" style="padding:28px 28px 40px;">
      <div style="font-size:12px;letter-spacing:10px;color:#d6c2a3;line-height:1;">✦✦✦</div>
      <div style="margin-top:16px;font-family:${FONT};font-size:12px;line-height:1.8;color:${MUTED};">${footer}</div>
    </td></tr>
  </table>
  <!--[if mso]></td></tr></table><![endif]-->
  <div style="font-family:${FONT};font-size:11px;color:#b09a83;margin-top:16px;">平安夜圣诞树 · tree.mumao.cc</div>
</td></tr></table></body></html>`;
}

// 主操作按钮：胶囊形；不支持圆角的客户端降级为矩形，点击区域不变
function button(href, label) {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:28px 0 4px;"><tr><td bgcolor="${GREEN}" style="background:${GREEN};border-radius:999px;mso-padding-alt:14px 32px;">
    <a href="${esc(href)}" style="display:inline-block;padding:14px 32px;color:${PAPER};text-decoration:none;font-weight:700;font-size:16px;line-height:1.2;font-family:${FONT};border-radius:999px;">${esc(label)}</a></td></tr></table>`;
}

// 柔和底色的信息块（无边框、无阴影），圆角 12px
function block(inner, { bg = SOFT, margin = "0 0 18px" } = {}) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:${margin};"><tr>
    <td class="block" bgcolor="${bg}" style="background:${bg};border-radius:12px;padding:16px 18px;">${inner}</td></tr></table>`;
}

const BASE_FOOTER = "这封信由圣诞树网站自动发出，请勿直接回复。<br>你收到它，是因为你在网站上验证了这个邮箱。";
const originOf = (u) => { try { return new URL(u).origin; } catch { return null; } };

// ---------- 验证码 ----------
export function verifyMail({ code, siteUrl }) {
  const subject = "你收到了一封圣诞验证信";
  const html = layout({
    preheader: `验证码 ${code}，10 分钟内有效`,
    hero: heroUrls(siteUrl, "verify"),
    title: "请查收你的圣诞验证码",
    body: `<p style="margin:0 0 18px;">你正在为自己的圣诞树绑定这个邮箱。验证码是：</p>
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 20px;"><tr>
        <td class="code" bgcolor="#eef3ea" style="background:#eef3ea;border-radius:12px;padding:14px 18px;font-size:30px;letter-spacing:8px;font-weight:800;color:${GREEN};font-family:Menlo,Consolas,'Courier New',monospace;">${esc(code)}</td>
      </tr></table>
      <p style="margin:0;color:${MUTED};font-size:14px;">10 分钟内有效。如果不是你本人操作，忽略这封信即可，这个邮箱不会被绑定。</p>`,
    footer: "这封信由圣诞树网站自动发出，请勿直接回复。",
  });
  const text = `你正在为自己的圣诞树绑定这个邮箱。\n\n验证码：${code}\n\n10 分钟内有效。如果不是你本人操作，忽略这封信即可。`;
  return { subject, html, text, tag: "verify" };
}

// ---------- 创建成功（邮箱验证通过后发，带主人链接） ----------
export function createdMail({ treeName, shareUrl, ownerUrl, christmas, realtime }) {
  const subject = "你的圣诞树已经种好啦";
  const prefs = [
    christmas ? "平安夜 20:00 后会寄出拆信邮件；较长的来信可以通过邮件中的私人入口分批阅读。" : null,
    realtime ? "有人挂球时会提醒你（30 分钟内的来信合并成一封），只说是谁、写了多少字，不透露内容。" : null,
  ].filter(Boolean);
  const html = layout({
    preheader: "把分享链接发给朋友，主人链接自己收好",
    hero: heroUrls(originOf(shareUrl), "created"),
    title: `${esc(treeName)} 的圣诞树种好啦`,
    body: `<p style="margin:0 0 22px;color:${MUTED};">邮箱已经验证。下面两个链接用途不同，请分清：</p>
      ${block(`<div style="font-weight:700;margin:0 0 4px;">🎁 发给朋友的分享链接</div>
        <div style="font-size:14px;color:${MUTED};margin:0 0 8px;">朋友打开后可以挂球留言，看不到任何内容。</div>
        <a href="${esc(shareUrl)}" style="color:${GREEN};word-break:break-all;">${esc(shareUrl)}</a>`)}
      ${block(`<div style="font-weight:700;color:${RED};margin:0 0 4px;">🔑 只属于你的主人链接</div>
        <div style="font-size:14px;color:${MUTED};margin:0 0 8px;">查看来信动态、管理提醒、平安夜拆信都靠它。拿到它的人能以主人身份打开树，请不要转发。</div>
        <a href="${esc(ownerUrl)}" style="color:${RED};word-break:break-all;">${esc(ownerUrl)}</a>`, { bg: "#fbece7" })}
      ${prefs.map((p) => `<p style="margin:0 0 8px;font-size:15px;">· ${esc(p)}</p>`).join("")}
      ${button(shareUrl, "去看看我的圣诞树")}`,
    footer: BASE_FOOTER,
  });
  const text = [
    `${treeName} 的圣诞树种好啦。`,
    "",
    `发给朋友的分享链接：${shareUrl}`,
    `只属于你的主人链接（请勿转发）：${ownerUrl}`,
    "",
    ...prefs,
  ].join("\n");
  return { subject, html, text, tag: "created" };
}

// ---------- 新来信提醒（不含正文） ----------
export function digestMail({ treeName, letters, totalCount, totalChars, treeUrl, unsubUrl, unlockText }) {
  const n = letters.length;
  const subject = "又有朋友为你挂上了圣诞球";
  const rows = letters
    .map((l, i) => `<tr>
        <td style="padding:11px 0;${i ? `border-top:1px solid ${LINE};` : ""}font-weight:700;word-break:break-all;">${esc(l.author)}</td>
        <td style="padding:11px 0 11px 12px;${i ? `border-top:1px solid ${LINE};` : ""}text-align:right;white-space:nowrap;">${formatNumber(l.chars)} 字</td>
        <td style="padding:11px 0 11px 14px;${i ? `border-top:1px solid ${LINE};` : ""}text-align:right;color:${MUTED};font-size:13px;">${esc(formatBj(l.created_at, { year: false }))}</td>
      </tr>`).join("");
  const lead = n === 1 ? "刚刚，又有一份心意悄悄落在了你的圣诞树上。" : `刚刚这段时间，又有 ${n} 份心意悄悄落在了你的圣诞树上。`;
  const html = layout({
    preheader: `${lead}截至目前，一共 ${totalCount} 封来信、${formatNumber(totalChars)} 字`,
    hero: heroUrls(originOf(treeUrl), "digest"),
    title: n === 1 ? "又有一颗圣诞球挂上了你的树" : `又有 ${n} 颗圣诞球挂上了你的树`,
    body: `<p style="margin:0 0 18px;">${lead}</p>
      ${block(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="font-size:15px;">${rows}</table>`, { margin: "0 0 22px" })}
      <p style="margin:0 0 16px;">截至目前，${esc(treeName)} 的树上一共收到了 <b style="color:${RED};">${totalCount}</b> 封来信，共计 <b style="color:${RED};">${formatNumber(totalChars)}</b> 字。</p>
      <p style="margin:0;color:${MUTED};">至于那些藏在文字里的心意，就留到平安夜再揭晓吧。<br>${esc(unlockText)}，我们不见不散。</p>
      ${button(treeUrl, "看看我的圣诞树")}`,
    footer: `${BASE_FOOTER}${unsubUrl ? `<br>不想再收到新来信提醒？<a href="${esc(unsubUrl)}" style="color:${MUTED};text-decoration:underline;">关闭提醒</a>（平安夜拆信邮件不受影响）` : ""}`,
  });
  const text = [
    lead,
    "",
    ...letters.map((l) => `来信人：${l.author}　留言字数：${formatNumber(l.chars)} 字　来信时间：${formatBj(l.created_at)}（北京时间）`),
    "",
    `截至目前，你已经收到了 ${totalCount} 封来信，共计 ${formatNumber(totalChars)} 字。`,
    "至于那些藏在文字里的心意，就留到平安夜再揭晓吧。",
    `${unlockText}，我们不见不散。`,
    "",
    `查看圣诞树：${treeUrl}`,
    unsubUrl ? `关闭新来信提醒：${unsubUrl}` : "",
  ].join("\n");
  return { subject, html, text, tag: "digest" };
}

// ---------- 平安夜拆信（含正文） ----------
export function christmasMail({ treeName, messages, totalCount = messages.length, treeUrl }) {
  const n = totalCount;
  const subject = "叮！你的圣诞来信可以拆开啦";
  const head = n
    ? `<p style="margin:0 0 24px;color:${MUTED};">20:00 到了。这些天挂在树上的 ${n} 封来信，现在都可以读了。</p>`
    : `<p style="margin:0 0 24px;color:${MUTED};">今年树上还没有人挂球。也许明年，会有人早一点来。</p>`;
  const tail = button(treeUrl, "打开我的圣诞来信");

  // 每封来信一张柔和底色的信纸，红色署名，无边框
  const cards = messages.map(m => block(`<div style="font-weight:800;color:${RED};margin:0 0 8px;word-break:break-all;">${esc(m.author)}<span style="font-weight:400;color:${MUTED};font-size:13px;">　${esc(formatBj(m.created_at,{year:false}))}</span></div>
    <div style="white-space:pre-wrap;word-break:break-word;line-height:1.9;">${esc(m.content)}</div>`, { bg: "#f8f0e2", margin: "0 0 16px" })).join("");
  const render = (include) => {
    const notice = include ? "" : `<p style="margin:0 0 8px;">来信较长，请打开下方私人链接分页阅读全文。链接七天内有效，也可以使用自己保存的主人链接。</p>`;
    const html = layout({
      preheader: n ? `${n} 封来信都在这里了，平安夜快乐` : "平安夜快乐",
      hero: heroUrls(originOf(treeUrl), "christmas"),
      title: `${esc(treeName)}，平安夜快乐`,
      body: head + (include ? cards : "") + notice + tail,
      footer: BASE_FOOTER,
    });
    const text = [`${treeName}，平安夜快乐。`, include
      ? messages.map(m => `【${m.author}】${formatBj(m.created_at)}（北京时间）\n${m.content}`).join("\n\n")
      : "来信较长，请打开下方私人链接分页阅读全文。链接七天内有效，也可以使用自己保存的主人链接。",
      `私人来信：${treeUrl}`].join("\n\n");
    return {subject, html, text, tag:"christmas", included:include?messages.length:0};
  };
  if (messages.length !== n) return render(false);
  const full = render(true);
  const wireBytes = encodeURIComponent(full.html).length + encodeURIComponent(full.text).length;
  return wireBytes <= MAX_HTML_BYTES ? full : render(false);
}

// ---------- 给运营者：有新举报（不含举报正文，去诊断接口看） ----------
export function reportNoticeMail({ id, category, treeId, messageId, siteUrl }) {
  const names = { illegal: "违法违规", harassment: "骚扰辱骂", privacy: "侵犯隐私", contact: "删除数据 / 隐私问题", other: "其他" };
  const subject = `【圣诞树】新的举报 #${id}：${names[category] || category}`;
  const lines = [
    `类型：${names[category] || category}`,
    `树：${treeId ? `${siteUrl}/t/${treeId}` : "未填写"}`,
    `留言编号：${messageId ?? "未填写"}`,
    "",
    "查看详情：curl -H \"Authorization: Bearer $ADMIN_TOKEN\" " + `${siteUrl}/api/admin/reports`,
  ];
  const html = layout({
    preheader: subject,
    body: lines.map((l) => `<p style="margin:0 0 6px;word-break:break-all;">${esc(l)}</p>`).join(""),
    footer: "这封信发给站点运营者。",
  });
  return { subject, html, text: lines.join("\n"), tag: "report" };
}
