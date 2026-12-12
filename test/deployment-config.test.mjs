import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { experimental_readRawConfig } from "wrangler";

const { rawConfig } = experimental_readRawConfig({ config: "wrangler.toml" });
const upstream = "origin-tree.senory.cn";

test("production exposes only the designated Custom Domain and authenticates assets in the Worker", () => {
  assert.equal(rawConfig.name, "xmas-tree");
  assert.equal(rawConfig.workers_dev, false);
  assert.equal(rawConfig.preview_urls, false);
  assert.equal(rawConfig.assets.run_worker_first, true);
  assert.equal(rawConfig.vars.WORKER_UPSTREAM_HOST, upstream);
  assert.equal(rawConfig.vars.SITE_URL, "https://tree.mumao.cc");
  assert.equal(rawConfig.vars.BEIAN_HOSTS, "tree.mumao.cc");
  assert.equal(rawConfig.routes.length, 1);
  assert.deepEqual({ ...rawConfig.routes[0] }, {
    pattern: upstream, custom_domain: true, enabled: true, previews_enabled: false,
  });
});

test("Nginx resolves the same origin, validates its TLS identity and never replays writes", () => {
  const config = readFileSync(new URL("../deploy/nginx/tree.conf.template", import.meta.url), "utf8");
  const directives = config.split(/\r?\n/).map(line => line.trim());
  for (const required of [
    `server ${upstream}:443 resolve;`, `proxy_set_header Host ${upstream};`,
    "proxy_ssl_server_name on;", `proxy_ssl_name ${upstream};`, "proxy_ssl_verify on;",
    "proxy_pass_request_headers off;", "proxy_next_upstream off;",
  ]) {
    assert.ok(directives.includes(required), required);
  }
});
