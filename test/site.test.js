import { describe, it, expect } from "vitest";
import { call, makeTree, post } from "./helpers.js";

const BEIAN = { BEIAN_HOSTS: "tree.mumao.cc" };

describe("页脚与备案", () => {
  it("备案域名：首页、树页、隐私政策、使用须知、举报页都有同一个页脚", async () => {
    const t = await makeTree();
    for (const path of ["/", `/t/${t.id}`, "/privacy", "/terms", "/report"]) {
      const r = await call("GET", path, { host: "tree.mumao.cc", envOverride: BEIAN });
      expect(r.status, path).toBe(200);
      expect(r.text, path).toContain('<footer id="site-footer" class="site-footer"><div class="footer-links">');
      expect(r.text, path).toContain("© 2026 MUMAO · Christmas Tree Project");
      expect(r.text, path).toContain('<a href="/privacy">隐私政策</a>');
      expect(r.text, path).toContain('<a href="/terms">使用须知</a>');
      expect(r.text, path).toContain('<a href="/report">联系 / 举报</a>');
    }
  });

  it("广东 ICP 号用主体备案号（无 -1），两个链接指向官方查询平台，新窗口打开", async () => {
    const r = await call("GET", "/", { host: "tree.mumao.cc", envOverride: BEIAN });
    expect(r.text).toContain(">粤ICP备2026191714号</a>");
    expect(r.text).not.toContain("粤ICP备2026191714号-1");
    expect(r.text).toContain('<a href="https://beian.miit.gov.cn/" target="_blank" rel="noopener noreferrer">');
    expect(r.text).toContain('href="https://beian.mps.gov.cn/#/query/webSearch?code=44010602017996" target="_blank" rel="noopener noreferrer"');
    expect(r.text).toContain("粤公网安备44010602017996号");
  });

  it("官方公安备案图标存在时，备案号前显示图标（保持 36×40 原始比例）", async () => {
    const r = await call("GET", "/", { host: "tree.mumao.cc", envOverride: BEIAN });
    expect(r.text).toContain('<img src="/img/gongan-beian.png" width="18" height="20" alt="">粤公网安备44010602017996号');
  });

  it("未列入 BEIAN_HOSTS 的域名不展示备案号", async () => {
    for (const host of ["xmas-tree.mumao.workers.dev", "localhost", "tree.mumao.cc"]) {
      const r = await call("GET", "/", { host, envOverride: host === "tree.mumao.cc" ? { BEIAN_HOSTS: "" } : BEIAN });
      expect(r.text, host).not.toContain("ICP");
      expect(r.text, host).not.toContain("公网安备");
      expect(r.text, host).toContain("© 2026 MUMAO");
    }
  });

  it("页面响应带 CSP；树页面不被收录、不被缓存", async () => {
    const t = await makeTree();
    const home = await call("GET", "/");
    expect(home.res.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    const tree = await call("GET", `/t/${t.id}`);
    expect(tree.res.headers.get("x-robots-tag")).toContain("noindex");
    expect(tree.res.headers.get("cache-control")).toContain("no-store");
  });

  it("隐私政策和使用须知是可以直接访问的静态页", async () => {
    const p = await call("GET", "/privacy");
    expect(p.text).toContain("<title>隐私政策");
    expect(p.text).toContain("2027 年 1 月 25 日");
    const t = await call("GET", "/terms");
    expect(t.text).toContain("<title>使用须知");
    expect(t.text).toContain("2026 年 12 月 24 日 20:00");
  });
});

describe("联系 / 举报", () => {
  it("提交举报 → 运营者用 ADMIN_TOKEN 查看 → 删除留言 → 标记已处理", async () => {
    const t = await makeTree();
    const m = await post(t, { author: "坏人", content: "骚扰内容" });
    const r = await call("POST", "/api/reports", { body: { category: "harassment", tree: t.id, message: m.data.id, detail: "这条是骚扰", contact: "me@x.com" } });
    expect(r.status).toBe(200);

    expect((await call("GET", "/api/admin/reports")).status).toBe(404);
    const list = await call("GET", "/api/admin/reports", { key: "test-admin" });
    expect(list.data.reports[0]).toMatchObject({ category: "harassment", tree_id: t.id, message_id: m.data.id, message_author: "坏人" });
    expect(JSON.stringify(list.data)).not.toContain("ip_hash");

    expect((await call("POST", `/api/admin/messages/${m.data.id}/delete`, { key: "test-admin", body: {} })).data.deleted).toBe(1);
    const pub = await call("GET", `/api/trees/${t.id}`);
    expect(pub.data.count).toBe(0);
    const id = list.data.reports[0].id;
    await call("POST", `/api/admin/reports/${id}/resolve`, { key: "test-admin", body: { note: "已删除" } });
    expect((await call("GET", "/api/admin/reports", { key: "test-admin" })).data.reports).toHaveLength(0);
  });

  it("配置了 REPORT_NOTIFY_EMAIL 时，新举报会通知运营者", async () => {
    const r = await call("POST", "/api/reports", { body: { category: "privacy", detail: "写了我的电话" }, envOverride: { REPORT_NOTIFY_EMAIL: "ops@example.com" } });
    expect(r.status).toBe(200);
    const mail = (globalThis.__mailOutbox || []).find((m) => m.tag === "report");
    expect(mail.to).toBe("ops@example.com");
    expect(mail.text).not.toContain("写了我的电话");
  });

  it("举报需要类型和说明，并且限频", async () => {
    expect((await call("POST", "/api/reports", { body: { category: "x", detail: "a" } })).status).toBe(400);
    expect((await call("POST", "/api/reports", { body: { category: "other", detail: "" } })).status).toBe(400);
    let ok = 0;
    for (let i = 0; i < 25; i++) if ((await call("POST", "/api/reports", { body: { category: "other", detail: "hi" }, ip: "7.7.7.7" })).status === 200) ok++;
    expect(ok).toBe(20); // 不带 cookie 时每次都是新会话，由「同一 IP 每小时 20 次」兜底
  });
});
