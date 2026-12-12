import { describe, it, expect } from "vitest";
import { verifyMail, createdMail, digestMail, christmasMail } from "../src/lib/templates.js";

const SITE = "https://tree.mumao.cc";
const share = `${SITE}/t/Ab3dEf7h`;
const t = Date.parse("2026-12-15T06:32:00Z");

const all = {
  verify: verifyMail({ code: "482913", siteUrl: SITE }),
  created: createdMail({ treeName: "龙井茶", shareUrl: share, ownerUrl: `${share}#k=secretkey`, christmas: true, realtime: true }),
  digest: digestMail({ treeName: "龙井茶", letters: [{ author: "小林", chars: 128, created_at: t }], totalCount: 1, totalChars: 128, treeUrl: share, unsubUrl: `${SITE}/u/Ab3dEf7h?s=x`, unlockText: "2026 年 12 月 24 日 20:00" }),
  christmas: christmasMail({ treeName: "龙井茶", messages: [{ author: "小林", content: "圣诞快乐", created_at: t }], treeUrl: share }),
};

describe("邮件模板：标题与内容", () => {
  it("四类邮件使用设计稿的标题", () => {
    expect(all.verify.subject).toBe("你收到了一封圣诞验证信");
    expect(all.created.subject).toBe("你的圣诞树已经种好啦");
    expect(all.digest.subject).toBe("又有朋友为你挂上了圣诞球");
    expect(all.christmas.subject).toBe("叮！你的圣诞来信可以拆开啦");
  });

  it("按钮深绿、标题红色；验证码在正文和纯文本里都有", () => {
    for (const m of [all.created, all.digest, all.christmas]) expect(m.html).toContain('bgcolor="#2f6b4a"');
    for (const m of Object.values(all)) expect(m.html).toMatch(/class="title"[^>]*color:#b8322a/);
    expect(all.verify.html).toContain("482913");
    expect(all.verify.text).toContain("验证码：482913");
  });

  it("用户输入被转义", () => {
    const m = createdMail({ treeName: "<img src=x onerror=alert(1)>", shareUrl: share, ownerUrl: `${share}#k=k`, christmas: false, realtime: false });
    expect(m.html).not.toContain("<img src=x");
    expect(m.html).toContain("&lt;img src=x onerror=alert(1)&gt;");
  });

  it("新来信提醒不含正文，平安夜邮件含正文", () => {
    expect(all.digest.html + all.digest.text).not.toContain("圣诞快乐");
    expect(all.christmas.html).toContain("圣诞快乐");
  });
});

describe("邮件模板：响应式插画", () => {
  it("每封邮件引用同类型的横版和手机版插画，地址固定、无个人参数", () => {
    for (const [k, m] of Object.entries(all)) {
      const srcs = [...m.html.matchAll(/<img[^>]*src="([^"]+)"/g)].map((x) => x[1]);
      expect(srcs, k).toEqual([`${SITE}/img/mail/${k}-wide.png`, `${SITE}/img/mail/${k}-mobile.png`]);
      expect(m.html.match(/alt="木屋里的圣诞树"/g), k).toHaveLength(2);
    }
  });

  it("横版是默认素材；手机版默认内联隐藏，并被 MSO 条件注释隔离", () => {
    for (const m of Object.values(all)) {
      expect(m.html).toMatch(/<img class="hero-desktop"[^>]*style="display:block;/);
      expect(m.html).toMatch(/<!--\[if !mso\]><!-->\s*<div class="hero-mobile" style="display:none;max-height:0;overflow:hidden;mso-hide:all;/);
      expect(m.html).toMatch(/<\/div>\s*<!--<!\[endif\]-->/);
      expect(m.html).toContain("@media screen and (max-width:600px)");
    }
  });

  it("桌面最大宽度 680px，经典 Outlook 用条件表格固定宽度", () => {
    for (const m of Object.values(all)) {
      expect(m.html).toContain('width="680" cellpadding="0" cellspacing="0" border="0" bgcolor="#fffaf0" style="width:100%;max-width:680px;');
      expect(m.html).toContain('<!--[if mso]><table role="presentation" width="680"');
    }
  });

  it("不使用脚本、Grid、绝对定位、CSS 渐变或蒙版", () => {
    for (const m of Object.values(all)) {
      expect(m.html).not.toMatch(/<script|display:\s*grid|position:\s*absolute|linear-gradient|radial-gradient|mask/i);
    }
  });

  it("没有站点地址时不输出插画", () => {
    expect(verifyMail({ code: "000000" }).html).not.toContain("<img");
  });
});
