import { describe, it, expect } from "vitest";
import { call, makeTree, post, verifyEmail, q, outbox, freshIp, BEFORE, UNLOCK } from "./helpers.js";
import { countChars, MAX_CHARS } from "../public/text.js";

describe("建树和挂球", () => {
  it("创建圣诞树，返回 id 和主人 key，库里只存哈希", async () => {
    const t = await makeTree("龙井茶");
    expect(t.id).toMatch(/^[A-Za-z0-9]{8}$/);
    expect(t.key.length).toBeGreaterThan(20);
    const [row] = await q("SELECT owner_hash FROM trees WHERE id = ?", t.id);
    expect(row.owner_hash).not.toContain(t.key);
  });

  it("署名留言：名字公开，正文不在公开接口里", async () => {
    const t = await makeTree();
    const r = await post(t, { author: "小林", content: "秘密内容 ABC" });
    expect(r.status).toBe(200);
    const pub = await call("GET", `/api/trees/${t.id}`);
    expect(pub.data.ornaments).toEqual([{ id: r.data.id, author: "小林", style: 0 }]);
    expect(JSON.stringify(pub.data)).not.toContain("秘密内容");
    expect(JSON.stringify(pub.data)).not.toMatch(/char|chars/);
  });

  it("匿名留言：不保存填写的名字", async () => {
    const t = await makeTree();
    const r = await post(t, { author: "真名张三", anonymous: true, content: "嘿" });
    expect(r.data.author).toBe("匿名朋友");
    const rows = await q("SELECT author, anonymous FROM messages WHERE tree_id = ?", t.id);
    expect(rows).toEqual([{ author: "匿名朋友", anonymous: 1 }]);
    const owner = await call("GET", `/api/trees/${t.id}/owner`, { key: t.key });
    expect(JSON.stringify(owner.data)).not.toContain("张三");
    expect(JSON.stringify(owner.data)).not.toMatch(/ip_hash|session_hash/);
  });

  it("1,000 字成功，1,001 字被拒绝", async () => {
    const t = await makeTree();
    const ok = await post(t, { content: "字".repeat(1000) });
    expect(ok.status).toBe(200);
    const bad = await post(t, { content: "字".repeat(1001) });
    expect(bad.status).toBe(400);
    expect(bad.data.chars).toBe(1001);
    expect(await q("SELECT COUNT(*) AS n FROM messages")).toEqual([{ n: 1 }]);
  });

  it("保留正文首尾空格并计入上限，只含空白时拒绝", async () => {
    const t = await makeTree();
    const padded = " " + "字".repeat(998) + " ";
    const good = await post(t, { content: padded });
    expect(good.status).toBe(200);
    expect((await q("SELECT content,char_count FROM messages WHERE id=?", good.data.id))[0]).toEqual({content:padded,char_count:1000});
    const over = await post(t, {content:padded+" "});
    expect(over.status).toBe(400);
    expect(over.data.chars).toBe(1001);
    expect((await post(t, {content:"   \n " })).status).toBe(400);
  });

  it("中英文、数字、标点、空格、Emoji 混合计数", () => {
    expect(countChars("圣诞 Merry 25!")).toBe(12);
    expect(countChars("👨‍👩‍👧‍👦")).toBe(1); // 家庭 ZWJ 序列
    expect(countChars("👍🏽")).toBe(1); // 肤色修饰
    expect(countChars("🇨🇳")).toBe(1); // 国旗
    expect(countChars("é")).toBe(1); // e + 组合重音
  });

  it("1,000 个复杂 Emoji 也算 1,000 字（后端按字素簇，不按 UTF-16）", async () => {
    const t = await makeTree();
    const r = await post(t, { content: "👨‍👩‍👧".repeat(1000) });
    expect(r.status).toBe(200);
    const [row] = await q("SELECT char_count FROM messages WHERE id = ?", r.data.id);
    expect(row.char_count).toBe(1000);
    expect(MAX_CHARS).toBe(1000);
  });

  it("字数由后端按保存的正文计算，忽略客户端传来的字数", async () => {
    const t = await makeTree();
    const r = await call("POST", `/api/trees/${t.id}/messages`, {
      body: { author: "a", content: "  你好👋  ", chars: 999 }, ip: freshIp(),
    });
    const [row] = await q("SELECT content, char_count FROM messages WHERE id = ?", r.data.id);
    expect(row).toEqual({ content: "  你好👋  ", char_count: 7 });
  });

  it("重复提交同一个 requestId 只落一条", async () => {
    const t = await makeTree();
    const a = await post(t, { requestId: "req-12345678" });
    const b = await post(t, { requestId: "req-12345678" });
    expect(b.data.id).toBe(a.data.id);
    expect(b.data.duplicate).toBe(true);
    expect(await q("SELECT COUNT(*) AS n FROM messages")).toEqual([{ n: 1 }]);
  });

  it("并发提交同一个 requestId 只落一条", async () => {
    const t = await makeTree();
    const rs = await Promise.all(Array.from({ length: 6 }, () => post(t, { requestId: "same-req-0001" })));
    expect(rs.every((r) => r.status === 200)).toBe(true);
    expect(new Set(rs.map((r) => r.data.id)).size).toBe(1);
    expect(await q("SELECT COUNT(*) AS n FROM messages")).toEqual([{ n: 1 }]);
  });

  it("用户输入原样保存，不在服务端拼 HTML；SQL 注入字符串当普通文本", async () => {
    const t = await makeTree();
    const evil = `<img src=x onerror=alert(1)>'); DROP TABLE trees; --`;
    const r = await post(t, { author: "<b>x</b>", content: evil });
    expect(r.status).toBe(200);
    expect((await q("SELECT content FROM messages WHERE id = ?", r.data.id))[0].content).toBe(evil);
    expect((await q("SELECT COUNT(*) AS n FROM trees"))[0].n).toBe(1);
  });

  it("非 JSON 的 POST 被拒绝（挡住跨站表单提交）", async () => {
    const t = await makeTree();
    const res = await call("POST", `/api/trees/${t.id}/messages`, { headers: { "content-type": "text/plain" } });
    expect(res.status).toBe(415);
  });
});

describe("主人权限与解锁", () => {
  it("主人在解锁前能看到来信人、字数、时间、样式和累计字数，但没有正文", async () => {
    const t = await makeTree();
    await post(t, { author: "小林", content: "a".repeat(128), style: 2, clock: BEFORE });
    await post(t, { author: "小陈", content: "你好", clock: BEFORE + 1000 });
    const r = await call("GET", `/api/trees/${t.id}/owner`, { key: t.key, clock: BEFORE + 5000 });
    expect(r.status).toBe(200);
    expect(r.data.unlocked).toBe(false);
    expect(r.data.count).toBe(2);
    expect(r.data.totalChars).toBe(130);
    expect(r.data.letters[0]).toEqual({ id: expect.any(Number), author: "小林", anonymous: false, style: 2, chars: 128, created_at: BEFORE });
    expect(r.data.letters.every((l) => !("content" in l))).toBe(true);
    expect(JSON.stringify(r.data)).not.toContain("aaaa");
  });

  it("普通访客和错误 key 拿不到主人信息", async () => {
    const t = await makeTree();
    await post(t);
    expect((await call("GET", `/api/trees/${t.id}/owner`)).status).toBe(403);
    expect((await call("GET", `/api/trees/${t.id}/owner`, { key: "wrong" })).status).toBe(403);
    const other = await makeTree("别人");
    expect((await call("GET", `/api/trees/${t.id}/owner`, { key: other.key })).status).toBe(403);
    expect((await call("GET", `/api/trees/${t.id}/messages`, { key: other.key })).status).toBe(403);
  });

  it("解锁边界：前一毫秒/前一秒拿不到正文，解锁时刻和之后一秒拿得到", async () => {
    const t = await makeTree();
    await post(t, { content: "平安夜见" });
    const at = async (clock) => (await call("GET", `/api/trees/${t.id}/owner`, { key: t.key, clock })).data;
    const legacy = async (clock) => (await call("GET", `/api/trees/${t.id}/messages`, { key: t.key, clock })).status;

    for (const clock of [UNLOCK - 1000, UNLOCK - 1]) {
      const d = await at(clock);
      expect(d.unlocked).toBe(false);
      expect(JSON.stringify(d)).not.toContain("平安夜见");
      expect(await legacy(clock)).toBe(423);
    }
    for (const clock of [UNLOCK, UNLOCK + 1000]) {
      const d = await at(clock);
      expect(d.unlocked).toBe(true);
      expect(d.letters[0].content).toBe("平安夜见");
      expect(await legacy(clock)).toBe(200);
    }
  });

  it("平安夜前没有任何接口能拿到正文", async () => {
    const t = await makeTree();
    await verifyEmail(t);
    await post(t, { content: "绝密正文XYZ" });
    const responses = await Promise.all([
      call("GET", `/api/trees/${t.id}`),
      call("GET", `/api/trees/${t.id}/owner`, { key: t.key }),
      call("GET", `/api/trees/${t.id}/messages`, { key: t.key }),
      call("GET", "/api/admin/mail", { key: "test-admin" }),
    ]);
    for (const r of responses) expect(JSON.stringify(r.data)).not.toContain("绝密正文");
    for (const m of outbox()) expect(m.html + m.text).not.toContain("绝密正文");
  });

  it("私密页面和 API 带 noindex 和 no-store", async () => {
    const t = await makeTree();
    const api = await call("GET", `/api/trees/${t.id}`);
    expect(api.res.headers.get("x-robots-tag")).toContain("noindex");
    expect(api.res.headers.get("cache-control")).toContain("no-store");
  });
});

describe("校园网共享 IP", () => {
  it("同一个出口 IP 下 200 个不同的人都能给同一棵树挂球", async () => {
    const t = await makeTree();
    let ok = 0;
    // 分成多个 10 分钟窗口，模拟一晚上陆续有人来
    for (let i = 0; i < 200; i++) {
      const r = await post(t, { ip: "202.116.0.1", clock: BEFORE + Math.floor(i / 50) * 11 * 60_000 + i });
      if (r.status === 200) ok++;
    }
    expect(ok).toBe(200);
  });

  it("同一个会话在同一棵树上最多挂 10 个", async () => {
    const t = await makeTree();
    const first = await post(t, { ip: "202.116.0.2" });
    const cookie = first.cookie;
    expect(cookie).toMatch(/^xt_sid=/);
    let ok = 1;
    for (let i = 0; i < 12; i++) if ((await post(t, { ip: "202.116.0.2", cookie })).status === 200) ok++;
    expect(ok).toBe(10);
  });

  it("清 cookie 狂刷时，同 IP 对同一棵树 10 分钟内有上限", async () => {
    const t = await makeTree();
    let ok = 0;
    for (let i = 0; i < 70; i++) if ((await post(t, { ip: "6.6.6.6" })).status === 200) ok++;
    expect(ok).toBe(60);
  });
});
