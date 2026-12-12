// 邮件模板。HTML 用表格 + 内联样式（兼容 QQ 邮箱 / 网易 / Outlook），每封都带纯文本版本。
import { esc, formatBj } from "./util.js";
import { formatNumber } from "../../public/text.js";

const INK = "#3b2a1e";
const MUTED = "#8a6d55";
const RED = "#b8322a";
const GREEN = "#2f6b4a";
const CREAM = "#fffaf0";
const LINE = "#eadfcb";
const FONT = "-apple-system,BlinkMacSystemFont,'PingFang SC','Hiragino Sans GB','Microsoft YaHei',sans-serif";
// 阿里云文档说明 HtmlBody 经 URL 传参时约 80KB 上限；留余量，正文超过这个大小就截断并引导回网页
export const MAX_HTML_BYTES = 60_000; // encoded HTML + text, leaving room for RPC fields

// 插画来自网页同一套 art.js 场景（scripts/render-mail-art.mjs 生成），放在正式站点上供邮件引用。
// 地址只由 SITE_URL / 系统生成的链接推出，不使用请求头；不带任何个人参数，不能用来追踪打开。
const HERO = { tree: "/img/mail/hero.png", christmas: "/img/mail/christmas.png" };
function heroUrl(base, kind) {
  try { return base ? new URL(HERO[kind], base).href : null; } catch { return null; }
}

// 静态表格排版：不依赖 <style>、外部字体或脚本，QQ 邮箱 / 网易 / Gmail / Outlook 都按同样的方式显示。
// 图片被拦截时 alt 文字和奶油色底仍保持版面完整。
function layout({ preheader, hero, title, body, footer }) {
  const heroRow = hero
    ? `<tr><td style="padding:0;line-height:0;font-size:0;">
        <img src="${esc(hero)}" width="540" alt="木屋里的圣诞树" style="display:block;width:100%;max-width:540px;height:auto;border:0;border-radius:20px 20px 0 0;background:#f6e7cf;">
      </td></tr>`
    : "";
  const titleRow = title
    ? `<div style="margin:6px 0 14px;font-size:22px;line-height:1.45;font-weight:800;color:${RED};">${title}</div>`
    : "";
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>圣诞树来信</title></head>
<body style="margin:0;padding:0;background:#f4ecdd;">
<span style="display:none!important;opacity:0;color:transparent;max-height:0;max-width:0;overflow:hidden;mso-hide:all;">${esc(preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f4ecdd;">
<tr><td align="center" style="padding:28px 12px 36px;">
  <table role="presentation" width="540" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:540px;background:${CREAM};border:1px solid ${LINE};border-radius:20px;font-family:${FONT};color:${INK};">
    ${heroRow}
    <tr><td style="padding:24px 30px 0;">
      <div style="font-size:12px;letter-spacing:3px;color:${GREEN};font-weight:700;">🎄 圣诞树来信</div>
    </td></tr>
    <tr><td style="padding:8px 30px 30px;font-size:15px;line-height:1.8;">${titleRow}${body}</td></tr>
    <tr><td style="padding:16px 30px 22px;border-top:1px dashed ${LINE};font-size:12px;line-height:1.7;color:${MUTED};">${footer}</td></tr>
  </table>
  <div style="font-family:${FONT};font-size:11px;color:#b09a83;margin-top:14px;">平安夜圣诞树 · tree.mumao.cc</div>
</td></tr></table></body></html>`;
}

function button(href, label) {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0 4px;"><tr><td bgcolor="${GREEN}" style="background:${GREEN};border-radius:999px;">
    <a href="${esc(href)}" style="display:inline-block;padding:12px 28px;color:#fffaf0;text-decoration:none;font-weight:700;font-size:15px;font-family:${FONT};">${esc(label)}</a></td></tr></table>`;
}

const BASE_FOOTER = "这封信由圣诞树网站自动发出，请勿直接回复。你收到它，是因为你在网站上验证了这个邮箱。";
const originOf = (u) => { try { return new URL(u).origin; } catch { return null; } };

// ---------- 验证码 ----------
export function verifyMail({ code, siteUrl }) {
  const subject = "你收到了一封圣诞验证信";
  const html = layout({
    preheader: `验证码 ${code}，10 分钟内有效`,
    hero: heroUrl(siteUrl, "tree"),
    title: "请查收你的圣诞验证码",
    body: `<p style="margin:0 0 14px;">你正在为自己的圣诞树绑定这个邮箱。验证码是：</p>
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:6px 0 18px;"><tr>
        <td style="padding:12px 22px;border:2px dashed ${GREEN};border-radius:14px;background:#fff;font-size:32px;letter-spacing:10px;font-weight:800;color:${GREEN};font-family:Menlo,Consolas,'Courier New',monospace;">${esc(code)}</td>
      </tr></table>
      <p style="margin:0;color:${MUTED};font-size:13px;">10 分钟内有效。如果不是你本人操作，忽略这封信即可，这个邮箱不会被绑定。</p>`,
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
    hero: heroUrl(originOf(shareUrl), "tree"),
    title: `${esc(treeName)} 的圣诞树种好啦`,
    body: `<p style="margin:0 0 18px;color:${MUTED};">邮箱已经验证。下面两个链接请分清：</p>
      <p style="margin:0 0 4px;font-weight:700;">🎁 发给朋友的分享链接</p>
      <p style="margin:0 0 16px;word-break:break-all;"><a href="${esc(shareUrl)}" style="color:${GREEN};">${esc(shareUrl)}</a></p>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px;"><tr>
        <td style="padding:14px 16px;border:1px solid #e9c2bb;border-radius:14px;background:#fff4f1;">
          <p style="margin:0 0 4px;font-weight:700;color:${RED};">🔑 只属于你的主人链接</p>
          <p style="margin:0 0 6px;word-break:break-all;"><a href="${esc(ownerUrl)}" style="color:${RED};">${esc(ownerUrl)}</a></p>
          <p style="margin:0;font-size:13px;color:${MUTED};">拿到这个链接的人能以主人身份打开树，请不要转发。</p>
        </td></tr></table>
      ${prefs.map((p) => `<p style="margin:0 0 6px;font-size:14px;">· ${esc(p)}</p>`).join("")}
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
    .map((l) => `<tr>
        <td style="padding:9px 0;border-bottom:1px dashed ${LINE};font-weight:600;">${esc(l.author)}</td>
        <td style="padding:9px 0;border-bottom:1px dashed ${LINE};text-align:right;white-space:nowrap;">${formatNumber(l.chars)} 字</td>
        <td style="padding:9px 0 9px 14px;border-bottom:1px dashed ${LINE};text-align:right;white-space:nowrap;color:${MUTED};font-size:13px;">${esc(formatBj(l.created_at, { year: false }))}</td>
      </tr>`).join("");
  const lead = n === 1 ? "刚刚，又有一份心意悄悄落在了你的圣诞树上。" : `刚刚这段时间，又有 ${n} 份心意悄悄落在了你的圣诞树上。`;
  const html = layout({
    preheader: `${lead}截至目前，一共 ${totalCount} 封来信、${formatNumber(totalChars)} 字`,
    hero: heroUrl(originOf(treeUrl), "tree"),
    title: n === 1 ? "又有一颗圣诞球挂上了你的树" : `又有 ${n} 颗圣诞球挂上了你的树`,
    body: `<p style="margin:0 0 16px;">${lead}</p>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;margin:0 0 18px;">${rows}</table>
      <p style="margin:0 0 14px;">截至目前，${esc(treeName)} 的树上一共收到了 <b>${totalCount}</b> 封来信，共计 <b>${formatNumber(totalChars)}</b> 字。</p>
      <p style="margin:0;color:${MUTED};">至于那些藏在文字里的心意，就留到平安夜再揭晓吧。<br>${esc(unlockText)}，我们不见不散。</p>
      ${button(treeUrl, "看看我的圣诞树")}`,
    footer: `${BASE_FOOTER}${unsubUrl ? `<br>不想再收到新来信提醒？<a href="${esc(unsubUrl)}" style="color:${MUTED};">关闭提醒</a>（平安夜拆信邮件不受影响）。` : ""}`,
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
    ? `<p style="margin:0 0 20px;color:${MUTED};">20:00 到了。这些天挂在树上的 ${n} 封来信，现在都可以读了。</p>`
    : `<p style="margin:0 0 20px;color:${MUTED};">今年树上还没有人挂球。也许明年，会有人早一点来。</p>`;
  const tail = button(treeUrl, "打开我的圣诞来信");

  // 信纸：奶油色底、深棕描边、红色署名
  const cards = messages.map(m => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 14px;"><tr>
    <td style="padding:16px 18px;border:1.5px solid #7a5a43;border-radius:14px;background:#fffdf7;">
    <div style="font-weight:800;color:${RED};margin-bottom:6px;">${esc(m.author)}<span style="font-weight:400;color:${MUTED};font-size:12px;">　${esc(formatBj(m.created_at,{year:false}))}</span></div>
    <div style="white-space:pre-wrap;word-break:break-word;">${esc(m.content)}</div></td></tr></table>`).join("");
  const render = (include) => {
    const notice = include ? "" : `<p style="margin:0;">来信较长，请打开下方私人链接分页阅读全文。链接七天内有效，也可以使用自己保存的主人链接。</p>`;
    const html = layout({
      preheader: n ? `${n} 封来信都在这里了，平安夜快乐` : "平安夜快乐",
      hero: heroUrl(originOf(treeUrl), "christmas"),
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
