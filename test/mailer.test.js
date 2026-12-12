import { describe, it, expect } from "vitest";
import { signRpc, percentEncode, classify } from "../src/lib/mailer.js";

describe("阿里云 RPC 签名 V1", () => {
  it("和阿里云文档里的官方示例结果一致", async () => {
    // 阿里云「RPC 风格签名」文档中的示例（DescribeRegions, AccessKeySecret = testsecret）
    const params = {
      AccessKeyId: "testid",
      Action: "DescribeRegions",
      Format: "XML",
      SignatureMethod: "HMAC-SHA1",
      SignatureNonce: "3ee8c1b8-83d3-44af-a94f-4e0ad82fd6cf",
      SignatureVersion: "1.0",
      Timestamp: "2016-02-23T12:46:24Z",
      Version: "2014-05-26",
    };
    const { signature } = await signRpc("GET", params, "testsecret");
    expect(signature).toBe("OLeaidS1JvxuMvnyHOwuJ+uX5qY=");
  });

  it("按 RFC 3986 编码", () => {
    expect(percentEncode("a b*c~!'()")).toBe("a%20b%2Ac~%21%27%28%29");
    expect(percentEncode("圣诞")).toBe("%E5%9C%A3%E8%AF%9E");
  });

  it("错误分类", () => {
    expect(classify(200, { EnvId: "e1" })).toMatchObject({ outcome: "sent", ref: "e1" });
    expect(classify(200, null)).toMatchObject({outcome:"uncertain",code:"InvalidAcceptanceResponse"});
    expect(classify(200, {}).outcome).toBe("uncertain");
    expect(classify(429, null).outcome).toBe("throttled");
    expect(classify(408, null).outcome).toBe("uncertain");
    expect(classify(503, {}).outcome).toBe("uncertain");
    expect(classify(400, { Code: "Throttling.User" }).outcome).toBe("throttled");
    expect(classify(400, { Code: "SendMailQuotaExceeded" }).outcome).toBe("quota");
    expect(classify(404, { Code: "InvalidMailAddress.NotFound" }).outcome).toBe("failed");
  });
});
