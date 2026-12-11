// 阿里云邮件推送（DirectMail）SingleSendMail，RPC 风格 + 签名 V1（HMAC-SHA1），只用 Web Crypto。
// 杭州地域 endpoint：https://dm.aliyuncs.com
//
// MAIL_MODE=mock（本地开发和测试）时完全不发网络请求。

const API_VERSION = "2015-11-23";
const TIMEOUT_MS = 12_000;
const enc = new TextEncoder();

// RFC 3986 编码：encodeURIComponent 不编码 !'()*，阿里云要求编码
export function percentEncode(s) {
  return encodeURIComponent(String(s)).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
}

export async function signRpc(method, params, accessKeySecret) {
  const canonical = Object.keys(params)
    .sort()
    .map((k) => `${percentEncode(k)}=${percentEncode(params[k])}`)
    .join("&");
  const stringToSign = `${method}&${percentEncode("/")}&${percentEncode(canonical)}`;
  const key = await crypto.subtle.importKey("raw", enc.encode(`${accessKeySecret}&`), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(stringToSign)));
  let bin = "";
  for (const b of sig) bin += String.fromCharCode(b);
  return { signature: btoa(bin), canonical };
}

/**
 * 在领取外部发送资格之前，完成准备和异步签名。返回的函数执行时立即开始 fetch。
 * 服务商响应分类：
 *  - sent       服务商已受理
 *  - throttled  被限流，确定没发出，可稍后重试
 *  - quota      当日额度用完，确定没发出，第二天再试
 *  - failed     参数/地址等永久错误，不重试
 *  - uncertain  超时、网络中断、5xx：不知道服务商是否已受理
 */
export async function prepareMail(env, { to, subject, html, text, tag }) {
  const local = env.APP_ENV === "test" || env.APP_ENV === "development";
  if (local && env.MAIL_MODE === "mock") return () => mockSend({ to, subject, html, text, tag });
  if (env.APP_ENV !== "production" || env.MAIL_MODE === "mock") return null;

  if (!env.ALIYUN_ACCESS_KEY_ID || !env.ALIYUN_ACCESS_KEY_SECRET || !env.MAIL_FROM_ADDRESS) {
    return null;
  }

  const params = {
    Action: "SingleSendMail",
    Version: API_VERSION,
    Format: "JSON",
    RegionId: env.ALIYUN_REGION || "cn-hangzhou",
    AccessKeyId: env.ALIYUN_ACCESS_KEY_ID,
    SignatureMethod: "HMAC-SHA1",
    SignatureVersion: "1.0",
    SignatureNonce: crypto.randomUUID(),
    Timestamp: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    AccountName: env.MAIL_FROM_ADDRESS,
    FromAlias: env.MAIL_FROM_ALIAS || "圣诞树来信",
    AddressType: "1",
    ReplyToAddress: "false",
    ToAddress: to,
    Subject: subject,
    HtmlBody: html,
    TextBody: text,
  };
  const { signature, canonical } = await signRpc("POST", params, env.ALIYUN_ACCESS_KEY_SECRET);
  const body = `${canonical}&Signature=${percentEncode(signature)}`;
  return () => submitSignedRequest(body);
}

async function submitSignedRequest(body) {

  let res;
  try {
    res = await fetch("https://dm.aliyuncs.com/", {
      method: "POST", redirect: "error",
      headers: { "content-type": "application/x-www-form-urlencoded; charset=utf-8" },
      body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    // 请求可能已经到达服务商，也可能没有
    return { outcome: "uncertain", code: err?.name === "TimeoutError" ? "Timeout" : "NetworkError" };
  }

  let data = null;
  try { data = await res.json(); } catch {}
  return classify(res.status, data);
}

export function classify(status, data) {
  if (status >= 200 && status < 300) {
    if (!data || typeof data.EnvId !== "string" || !data.EnvId) {
      return { outcome: "uncertain", code: "InvalidAcceptanceResponse" };
    }
    return { outcome: "sent", ref: data.EnvId };
  }
  const code = String(data?.Code || data?.code || `HTTP${status}`).slice(0, 80);
  if (status >= 500 || status === 408) return { outcome: "uncertain", code: `HTTP${status}`, status };
  // 阿里云公开文档没有列全额度/限流类错误码，这里按关键词归类，归不进去的当永久失败。
  if (/Throttl|Frequency|TooFast|Flow/i.test(code) || status === 429) return { outcome: "throttled", code: "ProviderThrottled", status };
  if (/Quota|Exceed|Limit|Insufficient|Balance|Overdue|Arrear/i.test(code)) return { outcome: "quota", code: "ProviderDailyLimit", status };
  return { outcome: "failed", code: `ProviderRejected${status}`, status };
}

// ---------- mock ----------
// 测试可以通过 globalThis.__mailMock = (msg) => result 控制每次发送的结果，并检查发出的内容。
function mockSend(msg) {
  globalThis.__mailOutbox ??= [];
  globalThis.__mailOutbox.push(msg);
  const hook = globalThis.__mailMock;
  if (typeof hook === "function") return hook(msg);
  return { outcome: "sent", ref: `mock-${globalThis.__mailOutbox.length}` };
}
