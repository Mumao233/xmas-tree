// 邮件模板。HTML 用表格 + 内联样式（兼容 QQ 邮箱 / 网易 / Outlook），每封都带纯文本版本。
import { esc, formatBj } from "./util.js";
import { formatNumber } from "../../public/text.js";

const INK = "#3b2a1e";
const MUTED = "#8a6d55";
const RED = "#b8322a";
const LINE = "#eadfcb";
// 阿里云文档说明 HtmlBody 经 URL 传参时约 80KB 上限；留余量，正文超过这个大小就截断并引导回网页
export const MAX_HTML_BYTES = 60_000;

function layout({ preheader, body, footer }) {
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>圣诞树来信</title></head>
<body style="margin:0;padding:0;background:#f4ecdd;">
<span style="display:none!important;opacity:0;color:transparent;max-height:0;overflow:hidden">${esc(preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4ecdd;">
<tr><td align="center" style="padding:32px 14px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:540px;background:#fffcf6;border:1px solid ${LINE};border-radius:18px;font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Hiragino Sans GB','Microsoft YaHei',sans-serif;color:${INK};">
    <tr><td style="padding:26px 30px 0;">
      <div style="font-size:13px;letter-spacing:2px;color:${RED};font-weight:600;">🎄 圣诞树来信</div>
      <div style="height:2px;width:36px;background:${RED};margin-top:10px;border-radius:2px;"></div>
    </td></tr>
    <tr><td style="padding:18px 30px 30px;font-size:15px;line-height:1.8;">${body}</td></tr>
    <tr><td style="padding:16px 30px 22px;border-top:1px solid ${LINE};font-size:12px;line-height:1.7;color:${MUTED};">${footer}</td></tr>
  </table>
</td></tr></table></body></html>`;
}

function button(href, label) {
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:22px 0 6px;"><tr><td style="background:${RED};border-radius:999px;">
    <a href="${esc(href)}" style="display:inline-block;padding:11px 26px;color:#fff;text-decoration:none;font-weight:600;font-size:15px;">${esc(label)}</a></td></tr></table>`;
}

const BASE_FOOTER = "这封信由圣诞树网站自动发出，请勿直接回复。你收到它，是因为你在网站上验证了这个邮箱。";

// ---------- 验证码 ----------
export function verifyMail({ code }) {
  const subject = `你的圣诞树邮箱验证码：${code}`;
  const html = layout({
    preheader: `验证码 ${code}，10 分钟内有效`,
    body: `<p style="margin:0 0 14px;">你正在为自己的圣诞树绑定这个邮箱。验证码是：</p>
      <div style="font-size:32px;letter-spacing:10px;font-weight:700;color:${RED};margin:8px 0 18px;font-family:Menlo,Consolas,monospace;">${esc(code)}</div>
      <p style="margin:0;color:${MUTED};font-size:13px;">10 分钟内有效。如果不是你本人操作，忽略这封信即可，这个邮箱不会被绑定。</p>`,
    footer: "这封信由圣诞树网站自动发出，请勿直接回复。",
  });
  const text = `你正在为自己的圣诞树绑定这个邮箱。\n\n验证码：${code}\n\n10 分钟内有效。如果不是你本人操作，忽略这封信即可。`;
  return { subject, html, text, tag: "verify" };
}

// ---------- 创建成功（邮箱验证通过后发，带主人链接） ----------
export function createdMail({ treeName, shareUrl, ownerUrl, christmas, realtime }) {
  const subject = "🎄 你的圣诞树种好了";
  const prefs = [
    christmas ? "平安夜 20:00，所有来信会完整地寄到这个邮箱。" : null,
    realtime ? "有人挂球时会提醒你（30 分钟内的来信合并成一封），只说是谁、写了多少字，不透露内容。" : null,
  ].filter(Boolean);
  const html = layout({
    preheader: "把分享链接发给朋友，主人链接自己收好",
    body: `<p style="margin:0 0 6px;font-size:19px;font-weight:700;">${esc(treeName)} 的圣诞树种好了</p>
      <p style="margin:0 0 18px;color:${MUTED};">邮箱已经验证。下面两个链接请分清：</p>
      <p style="margin:0 0 4px;font-weight:600;">发给朋友的分享链接</p>
      <p style="margin:0 0 16px;word-break:break-all;"><a href="${esc(shareUrl)}" style="color:${RED};">${esc(shareUrl)}</a></p>
      <p style="margin:0 0 4px;font-weight:600;">只属于你的主人链接</p>
      <p style="margin:0 0 4px;word-break:break-all;"><a href="${esc(ownerUrl)}" style="color:${RED};">${esc(ownerUrl)}</a></p>
      <p style="margin:0 0 16px;font-size:13px;color:${MUTED};">拿到这个链接的人能以主人身份打开树，请不要转发。</p>
      ${prefs.map((p) => `<p style="margin:0 0 6px;font-size:14px;">· ${esc(p)}</p>`).join("")}`,
    footer: BASE_FOOTER,
  });
  const text = [
    `${treeName} 的圣诞树种好了。`,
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
  const subject = n === 1 ? "🎄 有人刚刚为你的圣诞树挂上了一份祝福" : `🎄 又有 ${n} 份祝福挂上了你的圣诞树`;
  const rows = letters
    .map((l) => `<tr>
        <td style="padding:9px 0;border-bottom:1px dashed ${LINE};font-weight:600;">${esc(l.author)}</td>
        <td style="padding:9px 0;border-bottom:1px dashed ${LINE};text-align:right;white-space:nowrap;">${formatNumber(l.chars)} 字</td>
        <td style="padding:9px 0 9px 14px;border-bottom:1px dashed ${LINE};text-align:right;white-space:nowrap;color:${MUTED};font-size:13px;">${esc(formatBj(l.created_at, { year: false }))}</td>
      </tr>`).join("");
  const lead = n === 1 ? "刚刚，又有一份心意悄悄落在了你的圣诞树上。" : `刚刚这段时间，又有 ${n} 份心意悄悄落在了你的圣诞树上。`;
  const html = layout({
    preheader: `截至目前，一共 ${totalCount} 封来信、${formatNumber(totalChars)} 字`,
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
export function christmasMail({ treeName, messages, treeUrl }) {
  const n = messages.length;
  const subject = n ? `🎄 平安夜快乐，${n} 封来信都拆开了` : "🎄 平安夜快乐";
  const head = n
    ? `<p style="margin:0 0 6px;font-size:19px;font-weight:700;">${esc(treeName)}，平安夜快乐</p>
       <p style="margin:0 0 20px;color:${MUTED};">20:00 到了。这些天挂在树上的话，现在都可以读了。</p>`
    : `<p style="margin:0 0 6px;font-size:19px;font-weight:700;">${esc(treeName)}，平安夜快乐</p>
       <p style="margin:0 0 20px;color:${MUTED};">今年树上还没有人挂球。也许明年，会有人早一点来。</p>`;
  const tail = button(treeUrl, "回到我的圣诞树");

  let included = 0;
  let cards = "";
  const base = layout({ preheader: "", body: head + tail, footer: BASE_FOOTER }).length * 3;
  for (const m of messages) {
    const card = `<div style="margin:0 0 14px;padding:16px 18px;border:1px solid ${LINE};border-radius:14px;background:#fff;">
        <div style="font-weight:700;color:${RED};margin-bottom:6px;">${esc(m.author)}<span style="font-weight:400;color:${MUTED};font-size:12px;">　${esc(formatBj(m.created_at, { year: false }))}</span></div>
        <div style="white-space:pre-wrap;word-break:break-word;">${esc(m.content)}</div></div>`;
    // 中文在 UTF-8 里约 3 字节，用 length*3 粗估，宁可保守
    if (base + (cards.length + card.length) * 3 > MAX_HTML_BYTES) break;
    cards += card;
    included++;
  }
  const more = n > included
    ? `<p style="margin:4px 0 0;color:${MUTED};">还有 ${n - included} 封放不进一封邮件里，请回到网页上读。</p>`
    : "";
  const html = layout({ preheader: n ? `${n} 封来信，都在这里了` : "平安夜快乐", body: head + cards + more + tail, footer: BASE_FOOTER });

  const textParts = [n ? `${treeName}，平安夜快乐。20:00 到了，这些天挂在树上的话，现在都可以读了。` : `${treeName}，平安夜快乐。`, ""];
  for (const m of messages.slice(0, included)) textParts.push(`【${m.author}】${formatBj(m.created_at, { year: false })}`, m.content, "");
  if (n > included) textParts.push(`还有 ${n - included} 封请回到网页上读。`);
  textParts.push(`回到我的圣诞树：${treeUrl}`);
  return { subject, html, text: textParts.join("\n"), tag: "christmas", included };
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
