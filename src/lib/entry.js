import { json, safeEqual } from "./util.js";

export function localMode(env) {
  if (env.APP_ENV === "test") return Array.isArray(env.TEST_MIGRATIONS);
  if (env.APP_ENV !== "development") return false;
  try { return ["localhost","127.0.0.1","[::1]"].includes(new URL(env.SITE_URL).hostname); }
  catch { return false; }
}

function clientAddress(value) {
  if (!value || value.length > 45 || !/^[0-9a-f:.]+$/i.test(value)) return null;
  if (value.includes(":")) {
    try { return new URL(`http://[${value}]/`).hostname.slice(1, -1); } catch { return null; }
  }
  const parts = value.split(".");
  return parts.length === 4 && parts.every(p => /^(0|[1-9]\d{0,2})$/.test(p) && Number(p) <= 255) ? value : null;
}

// Every asset, page and API goes through this function before routing.
export function ingress(request, env, url) {
  if (localMode(env)) {
    if (env.APP_ENV === "development" && (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) || url.origin !== env.SITE_URL)) {
      return json({ error: "本地开发入口" }, 403);
    }
    return { ip: clientAddress(request.headers.get("cf-connecting-ip")) || "local" };
  }
  const host = env.WORKER_UPSTREAM_HOST;
  if (!productionReady(env)) {
    return json({ error: "站点尚未开放" }, 503);
  }
  if (url.origin !== `https://${host}` || !safeEqual(request.headers.get("x-tree-proxy"), env.PROXY_SECRET)) {
    return json({ error: "禁止访问" }, 403);
  }
  const ip = clientAddress(request.headers.get("x-tree-client-ip"));
  return ip ? { ip } : json({ error: "代理地址无效" }, 403);
}

export function productionReady(env) {
  return localMode(env) || (env.APP_ENV === "production" && env.SITE_URL === "https://tree.mumao.cc" &&
    /^[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/.test(env.WORKER_UPSTREAM_HOST || "") &&
    /^[A-Za-z0-9_-]{32,128}$/.test(env.PROXY_SECRET || "") &&
    !!env.IP_SALT && !!env.EMAIL_CODE_SECRET && !!env.UNSUB_SECRET && !!env.ADMIN_TOKEN);
}
