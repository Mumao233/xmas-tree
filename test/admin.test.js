import { describe, expect, it } from "vitest";
import { env } from "cloudflare:test";
import { call, makeTree, post, verifyEmail, q, cron, outbox, BEFORE, UNLOCK } from "./helpers.js";
import { audit } from "../src/lib/admin.js";
import { Db } from "../src/lib/util.js";

const root = "/api/admin/console/";
const origin = { origin: "https://tree.test" };
const get = (path, key) => call("GET", root + path, { key });
const write = (path, key, body = {}, extra = {}) => call("POST", root + path, { key, headers: origin, body, ...extra });
async function login() {
  const r = await write("login", "test-admin");
  expect(r.status).toBe(200);
  expect(r.data.token).toMatch(/^[a-zA-Z0-9_-]{43}$/);
  expect(r.text).not.toContain("test-admin");
  expect(r.cookie).toBeNull();
  return r.data.token;
}
const setting = (key, paused, version) => ({ key, paused, version, confirm: key });

describe("后台鉴权和操作边界", () => {
  it("管理页面不缓存，管理接口仍必须从正确的代理进入", async () => {
    for (const path of ["/admin", "/admin/", "/admin.html"]) {
      const r = await call("GET", path);
      expect(r.status).toBe(200);
      expect(r.res.headers.get("cache-control")).toContain("no-store");
      expect(r.res.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
      expect(r.text).not.toContain("test-admin");
    }
    const prod = { APP_ENV: "production", SITE_URL: "https://tree.mumao.cc",
      WORKER_UPSTREAM_HOST: "origin-tree.senory.cn", PROXY_SECRET: "p".repeat(45) };
    for (const path of ["/admin", root + "settings", "/admin.js"]) {
      expect((await call("GET", path, { host: prod.WORKER_UPSTREAM_HOST, envOverride: prod })).status).toBe(403);
    }
  });
  it("来源检查、限流和隔离会话，主人密钥不能管理后台", async () => {
    const tree = await makeTree();
    for (const headers of [{}, { origin: "null" }, { origin: "https://different.test" }]) {
      expect((await write("login", "test-admin", {}, { headers })).status).toBe(403);
    }
    for (const section of ["overview","reports","mail","messages","audit","settings","trees"]) {
      expect((await get(section, tree.key)).status).toBe(401);
      expect((await get(section, "test-admin")).status).toBe(401);
    }
    for (let i = 0; i < 12; i++) expect((await write("login", tree.key)).status).toBe(401);
    expect((await write("login", "test-admin")).status).toBe(429);
    expect(await q("SELECT * FROM admin_sessions")).toHaveLength(0);
  });
  it("退出、过期和管理员令牌更换均使会话失效，旧接口不可用会话凭证", async () => {
    const a = await login(), b = await login();
    expect(a).not.toBe(b);
    const saved = JSON.stringify(await q("SELECT * FROM admin_sessions"));
    expect(saved).not.toContain(a);
    expect(saved).not.toContain("test-admin");
    expect((await call("GET", "/api/admin/reports", { key: a })).status).toBe(404);
    expect((await call("GET", root + "settings", { key: a, envOverride: { ADMIN_TOKEN: "replacement" } })).status).toBe(401);
    expect((await write("logout", a)).status).toBe(200);
    expect((await get("settings", a)).status).toBe(401);
    expect((await get("settings", b)).status).toBe(200);
    await q("UPDATE admin_sessions SET expires_at=1");
    expect((await get("settings", b)).status).toBe(401);
  });
  it("提交时二次校验，已撤销会话不能提交写入或伪造审计", async () => {
    const db = new Db(env.DB);
    const c = { db, actor: "session:000000000000", adminDigest: "revoked", now: BEFORE };
    await expect(db.batch([
      audit(c, "pause_messages", "messages"),
      db.stmt("UPDATE admin_state SET messages=1"),
    ])).rejects.toThrow();
    expect((await q("SELECT messages FROM admin_state"))[0].messages).toBe(0);
    expect(await q("SELECT id FROM admin_audit")).toHaveLength(0);
  });
  it("管理员只能读来信摘要，删除确认和操作记录与删除同一事务", async () => {
    const tree = await makeTree();
    const msg = (await post(tree, { content: "不公开的文字", anonymous: true })).data;
    const token = await login();
    const metadata = await get("messages", token);
    expect(metadata.data.items[0].author).toBe("匿名朋友");
    expect(metadata.text).not.toContain("不公开的文字");
    expect(metadata.text).not.toContain(tree.key);
    const path = "messages/" + msg.id + "/delete";
    expect((await write(path, token, { confirm: "wrong" })).status).toBe(400);
    expect((await write(path, token, { confirm: String(msg.id) })).status).toBe(200);
    expect((await write(path, token, { confirm: String(msg.id) })).status).toBe(404);
    expect((await write("trees/" + tree.id + "/delete", token)).status).toBe(400);
    expect((await write("trees/" + tree.id + "/delete", token, { confirm: tree.id })).status).toBe(200);
    const logs = await get("audit", token);
    expect(logs.data.items.map(e => e.action)).toEqual(["delete_tree","delete_message","login"]);
    expect(logs.text).not.toContain(token);
    expect(logs.text).not.toContain("不公开的文字");
    expect(await q("SELECT id FROM trees")).toHaveLength(0);
  });
  it("使用旧管理接口也记录操作，举报不把其他树上的署名与来信关联", async () => {
    const tree = await makeTree();
    const msg = (await post(tree, { author: "保密" })).data;
    await q("INSERT INTO reports(category,tree_id,message_id,created_at) VALUES('other','Wrong123',?,?)",msg.id, BEFORE);
    const results = await call("GET","/api/admin/reports",{ key: "test-admin" });
    expect(results.data.reports[0].message_author).toBeNull();
    expect((await call("POST","/api/admin/messages/" + msg.id + "/delete", {key:"test-admin",body:{}})).status).toBe(200);
    expect(await q("SELECT actor,action FROM admin_audit")).toEqual([{actor:"api",action:"delete_message"}]);
  });
});

describe("活动开关和计数", () => {
  it("独立开关、全局停用、并发版本冲突和恢复，暂停不消耗建树次数", async () => {
    const token = await login(), tree = await makeTree();
    const first = setting("trees", true, 0);
    expect((await write("settings", token, { ...first, confirm: "messages" })).status).toBe(400);
    expect((await write("settings", token, setting("__proto__", true, 0))).status).toBe(400);
    expect((await write("settings", token, first)).status).toBe(200);
    expect((await write("settings", token, setting("messages", true, 0))).status).toBe(409);
    const counts = () => q("SELECT SUM(count) AS n FROM rate_limits WHERE key LIKE 'tree:%'");
    const before = await counts();
    expect((await call("POST", "/api/trees", {body:{name:"暂停"}})).status).toBe(410);
    expect(await counts()).toEqual(before);
    expect((await post(tree)).status).toBe(200);
    expect((await write("settings", token, setting("messages", true, 1))).status).toBe(200);
    expect((await post(tree)).status).toBe(410);
    expect((await write("settings", token, setting("trees", false, 2), {envOverride:{STOP_NEW_TREES:"1"}})).status).toBe(409);
    expect((await write("settings", token, setting("trees", false, 2))).status).toBe(200);
    expect((await makeTree()).id).toBeTruthy();
    expect((await get("settings", token)).data.paused).toEqual({trees:false,messages:true,notifications:false});
    expect((await get("audit", token)).data.items.map(x => x.action)).toEqual(["resume_trees","pause_messages","pause_trees","login"]);
  });
  it("暂停邮件仍允许验证码，暂停时没有通知发出，恢复后 Cron 继续处理", async () => {
    const token = await login(), tree = await makeTree();
    await write("settings", token, setting("notifications",true,0));
    await verifyEmail(tree);
    expect(outbox("verify")).toHaveLength(1);
    expect(outbox("created")).toHaveLength(0);
    await post(tree);
    await cron(UNLOCK);
    expect(outbox("christmas")).toHaveLength(0);
    expect((await get("settings", token)).data.lastCron).toBe(UNLOCK);
    expect((await write("settings", token, setting("notifications",false,1))).status).toBe(200);
    await cron(UNLOCK + 60_000);
    expect(outbox("christmas")).toHaveLength(1);
  });
  it("只记录成功展示的公开页，不记录管理、私密邮件、退订、静态资源和不存在的树", async () => {
    const t = await makeTree();
    for (const path of ["/", "/t/" + t.id, "/admin", "/u/Example1","/mail-view/Example1","/style.css","/t/Missing1"])
      await call("GET", path);
    expect(await q("SELECT * FROM admin_days")).toEqual([{day:"2026-12-15",views:2}]);
    await q("UPDATE admin_days SET views=20000");
    await call("GET", "/");
    expect((await q("SELECT views FROM admin_days"))[0].views).toBe(20000);
  });
  it("多次活动清理不会抹去当期管理操作或中断管理员会话", async () => {
    const t = Date.parse("2027-01-24T16:00:00Z");
    await cron(t, { ENABLE_AUTO_PURGE: "1" });
    const {data} = await write("login","test-admin",{}, {clock:t+1000});
    await cron(t + 600000, { ENABLE_AUTO_PURGE: "1" });
    expect((await get("audit", data.token)).data.items[0].action).toBe("login");
    expect(await q("SELECT count FROM rate_limits WHERE key LIKE 'admin-login:%'")).toHaveLength(1);
  });
});
