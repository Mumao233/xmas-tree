import { describe, it, expect } from "vitest";
import { verifyMail, createdMail, digestMail, christmasMail } from "../src/lib/templates.js";

const SITE = "https://tree.mumao.cc";
const share = `${SITE}/t/Ab3dEf7h`;
const t = Date.parse("2026-12-15T06:32:00Z");

describe("邮件模板（Phase B 视觉）", () => {
  const all = {
    verify: verifyMail({ code: "482913", siteUrl: SITE }),
    created: createdMail({ treeName: "龙井茶", shareUrl: share, ownerUrl: `${share}#k=secretkey`, christmas: true, realtime: true }),
    digest: digestMail({ treeName: "龙井茶", letters: [{ author: "小林", chars: 128, created_at: t }], totalCount: 1, totalChars: 128, treeUrl: share, unsubUrl: `${SITE}/u/Ab3dEf7h?s=x`, unlockText: "2026 年 12 月 24 日 20:00" }),
    christmas: christmasMail({ treeName: "龙井茶", messages: [{ author: "小林", content: "圣诞快乐", created_at: t }], treeUrl: share }),
  };

  it("四类邮件使用设计稿的标题", () => {
    expect(all.verify.subject).toBe("你收到了一封圣诞验证信");
    expect(all.created.subject).toBe("你的圣诞树已经种好啦");
    expect(all.digest.subject).toBe("又有朋友为你挂上了圣诞球");
    expect(all.christmas.subject).toBe("叮！你的圣诞来信可以拆开啦");
  });

  it("插画引用正式站点上的固定图片，不带任何个人参数", () => {
    for (const [k, m] of Object.entries(all)) {
      const srcs = [...m.html.matchAll(/<img src="([^"]+)"/g)].map((x) => x[1]);
      expect(srcs, k).toHaveLength(1);
      expect(srcs[0], k).toBe(`${SITE}/img/mail/${k === "christmas" ? "christmas" : "hero"}.png`);
      expect(m.html, k).toContain('alt="木屋里的圣诞树"');
    }
  });

  it("按钮是深绿色，标题是红色；验证码和预览文字一致", () => {
    for (const m of [all.created, all.digest, all.christmas]) expect(m.html).toContain('bgcolor="#2f6b4a"');
    expect(all.verify.html).toContain("482913");
    expect(all.verify.text).toContain("验证码：482913");
    expect(all.christmas.html).toContain("color:#b8322a;\">龙井茶，平安夜快乐");
  });

  it("用户输入会被转义，插画地址不受用户输入影响", () => {
    const m = createdMail({ treeName: '<img src=x onerror=alert(1)>', shareUrl: share, ownerUrl: `${share}#k=k`, christmas: false, realtime: false });
    expect(m.html).not.toContain("<img src=x");
    expect(m.html).toContain("&lt;img src=x onerror=alert(1)&gt;");
  });

  it("没有站点地址时不输出插画（不会生成相对或错误的图片地址）", () => {
    expect(verifyMail({ code: "000000" }).html).not.toContain("<img");
  });

  it("新来信提醒不含正文，平安夜邮件含正文", () => {
    expect(all.digest.html + all.digest.text).not.toContain("圣诞快乐");
    expect(all.christmas.html).toContain("圣诞快乐");
  });
});
