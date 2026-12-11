import { describe, it, expect, vi } from "vitest";
import { call, makeTree, post, q, BEFORE, UNLOCK } from "./helpers.js";
import { nowMs, unlockAt, Db } from "../src/lib/util.js";
import { repairLegacyLengths } from "../src/lib/legacy-lengths.js";
import { env } from "cloudflare:test";

const upstream = "xmas-tree.local-account.workers.dev";
const prod = { APP_ENV: "production", SITE_URL: "https://tree.mumao.cc", WORKER_UPSTREAM_HOST: upstream, PROXY_SECRET: "a".repeat(32) };
const proxy = { "x-tree-proxy": prod.PROXY_SECRET, "x-tree-client-ip": "2001:db8::1" };
const proxied = (path, headers = proxy, extra = {}) => call("GET", path, { host: upstream, envOverride: prod, headers, ...extra });

describe("生产入口及响应边界", () => {
  it("缺失生产配置时所有请求关闭，完整配置对每种资源校验代理", async () => {
    for (const path of ["/", "/app.js", "/style.css", "/img/share-cover.png", "/api/admin/mail", "/report", "/privacy"]) {
      expect((await proxied(path, {})).status).toBe(403);
      expect((await proxied(path, proxy, { envOverride: { ...prod, PROXY_SECRET: "" } })).status).toBe(503);
    }
    expect((await proxied("/style.css")).status).toBe(200);
    expect((await proxied("/", proxy, { host: "elsewhere.test" })).status).toBe(403);
    expect((await proxied("/api/__dev/mails", proxy, { envOverride: { ...prod, DEV_OUTBOX:"1" } })).status).toBe(404);
  });
  it("地址校验拒绝多值与非法地址，只按受认证的客户端 IP 计数", async () => {
    for (const value of ["", "example.net", "1.2.3.999", "1.1.1.1, 2.2.2.2", "2001:::1"]) {
      expect((await proxied("/", { ...proxy, "x-tree-client-ip": value })).status).toBe(403);
    }
    expect((await proxied("/", { ...proxy, "x-tree-proxy": proxy["x-tree-proxy"] + ", x" })).status).toBe(403);
    for (const ip of ["192.0.2.6", "192.0.2.7"]) {
      expect((await call("POST", "/api/trees", { body: { name:"树" }, host:upstream, envOverride:prod,
        headers:{ ...proxy, "x-tree-client-ip":ip, "x-forwarded-for":"untrusted", "x-real-ip":"untrusted" } })).status).toBe(200);
    }
    expect((await q("SELECT COUNT(DISTINCT ip_hash) AS n FROM trees"))[0].n).toBe(2);
  });
  it("请求异常只记录事件类别，普通应用日志不带请求字段或数据库错误细节", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const failingDB = { prepare() { throw new Error("fixture-private-detail"); } };
      const response = await call("GET", "/api/trees/TreeTest?token=fixture-query", {
        headers: {authorization:"Bearer fixture-owner",cookie:"secret=fixture-cookie"}, envOverride: { DB:failingDB },
      });
      expect(response.status).toBe(500);
      expect(log).toHaveBeenCalledWith(JSON.stringify({evt:"request_failed"}));
      expect(JSON.stringify(log.mock.calls)).not.toContain("fixture-");
      expect(response.text).not.toContain("fixture-");
    } finally { log.mockRestore(); }
  });
  it("跨来源写入被拒绝；生产时钟固定", async () => {
    const r = await call("POST","/api/trees",{host:upstream,envOverride:prod,headers:{...proxy,origin:"https://external.example"},body:{name:"树"}});
    expect(r.status).toBe(403);
    const config = {...prod,ALLOW_CLOCK_OVERRIDE:"1",CLOCK_OVERRIDE:"1234",UNLOCK_AT:"2000-01-01T00:00:00Z"};
    expect(Math.abs(nowMs(config)-Date.now())).toBeLessThan(1000);
    expect(unlockAt(config)).toBe(UNLOCK);
  });
  it("树页原始 HTML 仅提供转义后的公开标题、封面和正式 URL", async () => {
    const t=await makeTree("<b>树&</b>");
    await post(t,{content:"PRIVATE-SENTINEL"});
    const r=await proxied("/t/"+t.id+"?irrelevant=omitted");
    expect(r.text).toContain(`href="https://tree.mumao.cc/t/${t.id}"`);
    for (const tag of ["og:title","og:description","og:image","og:type","og:url","twitter:card"]) expect(r.text).toContain(tag);
    for (const privateData of [t.key, "PRIVATE-SENTINEL","omitted","<b>树", upstream]) expect(r.text).not.toContain(privateData);
    expect(r.res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(r.res.headers.get("cache-control")).toContain("no-store");
  });
});

describe("来信访问、分页和活动生命周期", () => {
  it("解锁边界和主人授权控制导出；分页排除后到的信", async () => {
    const t=await makeTree();
    for(let i=0;i<27;i++) await post(t,{content:"新年🎄"+i});
    const path="/api/trees/"+t.id+"/export";
    const get=(clock,key=t.key,query="")=>call("GET",path+query,{key,clock});
    for (const time of [UNLOCK-1000,UNLOCK-1]) expect((await get(time)).status).toBe(423);
    expect((await get(UNLOCK,"wrong")).status).toBe(403);
    expect((await get(UNLOCK,t.key,"?after=x")).status).toBe(400);
    const first = (await get(UNLOCK)).data;
    expect(first.messages).toHaveLength(25);
    const legacy = await call("GET","/api/trees/"+t.id+"/messages",{key:t.key,clock:UNLOCK});
    expect(legacy.data.locked).toBe(false);
    expect(legacy.data.messages).toHaveLength(27);
    const owner = await call("GET","/api/trees/"+t.id+"/owner",{key:t.key,clock:UNLOCK});
    expect(owner.data.bodyPaged).toBe(true);
    expect(owner.data.letters).toHaveLength(27);
    expect(owner.data.letters[0]).not.toHaveProperty("content");
    const detail = "/api/trees/"+t.id+"/letters/"+first.messages[0].id;
    expect((await call("GET",detail,{key:t.key,clock:UNLOCK-1})).status).toBe(423);
    expect((await call("GET",detail,{clock:UNLOCK})).status).toBe(403);
    expect((await call("GET",detail,{key:t.key,clock:UNLOCK})).data.letter.content).toBe("新年🎄0");
    const other = await makeTree("另一棵树");
    expect((await call("GET",detail.replace(t.id,other.id),{key:other.key,clock:UNLOCK})).status).toBe(404);
    await post(t,{content:"snapshot excluded"});
    const second=(await get(UNLOCK+1,t.key,`?after=${first.nextCursor}&through=${first.snapshot}`)).data;
    expect(second.messages).toHaveLength(2);
    expect(second.messages[1].content).toBe("新年🎄26");
    expect(second.nextCursor).toBeNull();
  });
  it("主人轮询在变化和正式拆信时失效，旧字数按字素回填", async () => {
    const t=await makeTree();
    const path="/api/trees/"+t.id+"/owner";
    const get=(params="",clock=BEFORE)=>call("GET",path+params,{clock,key:t.key});
    const first=(await get()).data;
    const same=await get("?since="+first.revision);
    expect(same.data).toMatchObject({unchanged:true});
    expect(same.data).not.toHaveProperty("letters");
    const inserted=await post(t,{content:"👩‍👩‍👧‍👦"});
    expect((await get("?since="+first.revision)).data.count).toBe(1);
    await env.DB.prepare("UPDATE messages SET char_count=7 WHERE id=?").bind(inserted.data.id).run();
    await env.DB.prepare("INSERT INTO legacy_lengths VALUES (?)").bind(inserted.data.id).run();
    expect(await repairLegacyLengths(new Db(env.DB))).toBe(1);
    const repaired=(await get()).data;
    expect(repaired.totalChars).toBe(1);
    expect((await get("?since="+repaired.revision,UNLOCK)).data.letters[0].content).toBe("👩‍👩‍👧‍👦");
  });
  it("超过请求字节上限返回 413，保留期后默认仍能访问",async()=>{
    const t=await makeTree();
    const tooLarge=await post(t,{content:"汉".repeat(23000)});
    expect(tooLarge.status).toBe(413);
    const after=Date.parse("2027-01-26T00:00:00Z");
    const {cron}=await import("./helpers.js");
    await cron(after);
    expect((await call("GET","/api/trees/"+t.id+"/owner",{key:t.key,clock:after})).status).toBe(200);
    expect((await call("POST","/api/trees",{body:{name:"树"},envOverride:{STOP_NEW_TREES:"1"}})).status).toBe(410);
    expect((await call("POST","/api/trees/"+t.id+"/messages",{body:{author:"A",content:"B"},envOverride:{STOP_NEW_MESSAGES:"1"}})).status).toBe(410);
  });
});
