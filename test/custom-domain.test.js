import { describe, expect, it, vi } from "vitest";
import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import worker from "../src/index.js";
import { BEFORE, call, cron, q, UNLOCK } from "./helpers.js";

const site = "https://tree.mumao.cc";
const upstream = "origin-tree.senory.cn";
const proxyToken = "test-only-custom-domain-proxy-secret";
const proxyHeaders = {
  host: upstream,
  "x-forwarded-host": upstream,
  "x-forwarded-proto": "https",
  "x-tree-client-ip": "192.0.2.8",
  "x-tree-proxy": proxyToken,
  origin: site,
};
// WORKER_UPSTREAM_HOST is intentionally inherited from the checked-in Wrangler configuration.
const production = { APP_ENV: "production", SITE_URL: site, PROXY_SECRET: proxyToken };
function throughProxy(method, path, { host = upstream, headers = {}, bindings = {}, ...options } = {}) {
  return call(method, path, {
    ...options, host,
    headers: { ...proxyHeaders, host, ...headers },
    envOverride: { ...production, ...bindings },
  });
}

describe("custom-domain origin", () => {
  it("uses the configured upstream for authenticated writes and the public domain for the returned page", async () => {
    expect(env.WORKER_UPSTREAM_HOST).toBe(upstream);
    const created = await throughProxy("POST", "/api/trees", { body: { name: "域名测试" } });
    expect(created.status).toBe(200);
    const { id, key } = created.data;
    const sharePath = "/t/" + id;
    const publicPage = await throughProxy("GET", sharePath);
    expect(publicPage.status).toBe(200);
    expect(publicPage.text).toContain(`<meta name="site-url" content="${site}">`);
    expect(publicPage.text).toContain(`rel="canonical" href="${site}${sharePath}"`);
    expect(publicPage.text).toContain(`property="og:url" content="${site}${sharePath}"`);
    expect(publicPage.text).toContain(`property="og:image" content="${site}/img/share-cover.png"`);
    expect(publicPage.text).toContain("粤ICP备2026191714号");
    expect(publicPage.text).toContain('href="https://beian.miit.gov.cn/"');
    expect(publicPage.text).toContain("粤公网安备44010602017996号");
    expect(publicPage.text).toContain('href="https://beian.mps.gov.cn/#/query/webSearch?code=44010602017996"');
    expect(publicPage.text).toContain('src="/img/gongan-beian.png"');
    const ctx = createExecutionContext();
    const iconRequest = new Request("https://" + upstream + "/img/gongan-beian.png", { headers: proxyHeaders });
    const icon = await worker.fetch(iconRequest, { ...env, ...production }, ctx);
    await waitOnExecutionContext(ctx);
    expect(icon.status).toBe(200);
    expect(icon.headers.get("content-type")).toContain("image/png");
    expect([...new Uint8Array(await icon.arrayBuffer()).slice(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    expect(publicPage.text).not.toContain(upstream);
    expect(publicPage.text).not.toContain(key);
    const publicTree = await throughProxy("GET", "/api/trees/" + id);
    expect(publicTree.data).toMatchObject({ id, name: "域名测试" });
    expect(publicTree.text).not.toContain(upstream);
    expect(publicTree.text).not.toContain(key);
  });

  it("rejects stale origin configuration and stops unauthenticated asset reads and writes before accessing business data", async () => {
    const cases = [
      { options: { headers: { "x-tree-proxy": "" } }, status: 403 },
      { options: { headers: { "x-tree-proxy": "previous-test-only-proxy-secret" } }, status: 403 },
      { options: { bindings: { PROXY_SECRET: "" } }, status: 503 },
      { options: { bindings: { WORKER_UPSTREAM_HOST: "xmas-tree.old-route.workers.dev" }, host: "xmas-tree.old-route.workers.dev" }, status: 503 },
      { options: { host: "xmas-tree.old-route.workers.dev" }, status: 403 },
      { options: { host: "tree.mumao.cc" }, status: 403 },
    ];
    for (const { options, status } of cases) {
      const asset = await throughProxy("GET", "/app.js", options);
      expect(asset.status).toBe(status);
      expect(asset.res.headers.get("cache-control")).toContain("no-store");
      const write = await throughProxy("POST", "/api/trees", { ...options, body: { name: "未创建" } });
      expect(write.status).toBe(status);
    }
    const wrongOrigin = await throughProxy("POST", "/api/trees", {
      headers: { origin: "https://" + upstream }, body: { name: "未创建" },
    });
    expect(wrongOrigin.status).toBe(403);
    expect(await q("SELECT count(*) AS trees FROM trees")).toEqual([{ trees: 0 }]);
    expect(await q("SELECT count(*) AS hits FROM rate_limits")).toEqual([{ hits: 0 }]);
  });

  it("keeps confirmation, unsubscribe and scoped reading links on the public site through verification and scheduled delivery", async () => {
    const envelopes = [];
    // Replace the provider transport before using local fixture credentials. No external calls are made.
    const transport = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      if (String(url) !== "https://dm.aliyuncs.com/") throw new Error("Unexpected transport");
      const params = new URLSearchParams(init.body);
      envelopes.push({ text: params.get("TextBody"), html: params.get("HtmlBody") });
      return Response.json({ EnvId: "local-" + envelopes.length });
    });
    const clock = vi.spyOn(Date, "now").mockReturnValue(BEFORE);
    const bindings = { MAIL_MODE: "directmail", ALIYUN_ACCESS_KEY_ID: "local-fixture", ALIYUN_ACCESS_KEY_SECRET: "local-fixture" };
    const productionCron = () => cron(Date.now(), { ...production, ...bindings });
    try {
      const created = await throughProxy("POST", "/api/trees", { bindings, body: { name: "测试树", email: "owner@example.test" } });
      expect(created.data.verification.sent).toBe(true);
      const { id, key } = created.data;
      const treeApi = "/api/trees/" + id;
      const code = /验证码：(\d{6})/.exec(envelopes[0].text)[1];
      const verified = await throughProxy("POST", treeApi + "/email/verify", { bindings, key, body: { code } });
      expect(verified.data.createdMail).toBe("sent");
      const share = site + "/t/" + id;
      expect(envelopes[1].text).toContain(share + "#k=" + key);
      expect(envelopes[1].html).toContain(`href="${share}"`);
      const content = "仅正式拆信后显示的测试正文";
      expect((await throughProxy("POST", treeApi + "/messages", { body: { author: "小林", content } })).status).toBe(200);

      clock.mockReturnValue(BEFORE + 31 * 60_000);
      await productionCron();
      expect(envelopes).toHaveLength(3);
      const digest = envelopes[2];
      const digestLink = new URL(/查看圣诞树：(\S+)/.exec(digest.text)[1]);
      const unsub = new URL(/关闭新来信提醒：(\S+)/.exec(digest.text)[1]);
      expect(digestLink.origin + digestLink.pathname).toBe(site + "/mail-view/" + id);
      expect(digestLink.hash).toMatch(/^#v=digest\./);
      expect(unsub.origin + unsub.pathname).toBe(site + "/u/" + id);
      expect(digest.html).toContain(`href="${digestLink.href}"`);
      expect(digest.html).toContain(`href="${unsub.href}"`);
      expect(digest.text + digest.html).not.toContain(content);
      expect(digest.text + digest.html).not.toContain(key);
      const digestToken = new URLSearchParams(digestLink.hash.slice(1)).get("v");
      const readDigest = () => throughProxy("POST", treeApi + "/mail-view", { key: digestToken, body: {} });
      const view = await readDigest();
      expect(view.data.scope).toBe("digest");
      expect(view.text).not.toContain(content);

      clock.mockReturnValue(UNLOCK);
      await productionCron();
      expect(envelopes).toHaveLength(4);
      const christmas = envelopes[3];
      const letterLink = new URL(/私人来信：(\S+)/.exec(christmas.text)[1]);
      expect(letterLink.origin + letterLink.pathname).toBe(site + "/mail-view/" + id);
      expect(letterLink.hash).toMatch(/^#v=christmas\./);
      expect(christmas.html).toContain(`href="${letterLink.href}"`);
      const token = new URLSearchParams(letterLink.hash.slice(1)).get("v");
      const opened = await throughProxy("POST", treeApi + "/mail-view", { key: token, body: {} });
      expect(opened.data.letters[0].content).toBe(content);
      const unsubscribe = await throughProxy("POST", "/api/unsubscribe", { body: { tree: id, sig: unsub.searchParams.get("s") } });
      expect(unsubscribe.data.ok).toBe(true);
      for (const mail of envelopes) expect(mail.html + mail.text).not.toContain(upstream);
    } finally {
      transport.mockRestore();
      clock.mockRestore();
    }
  });
});
