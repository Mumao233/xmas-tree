# 平安夜圣诞树 🎄

谁都能种一棵树，把分享链接发给朋友，朋友把留言挂成圣诞球。
球上的名字大家都看得到；写了什么，要到 **北京时间 2026-12-24 20:00** 才拆封，树的主人也不例外。这个时间由服务器判断，前端隐藏不算数。

- 主人页「我的圣诞来信」：解锁前能看到每封信是谁写的、多少字、什么时候挂的，以及累计字数；看不到正文
- 可选邮箱（必须先验证）：新来信提醒（30 分钟合并一封，不含正文）、平安夜拆信邮件（含全部正文）
- 支持匿名留言；单条最多 1,000 字，按 Unicode 字素簇计数，前后端、主人页、邮件用同一套规则

技术栈：Cloudflare Workers（静态资源 + API + Cron）+ D1 + 阿里云邮件推送 DirectMail。没有前端框架和构建步骤。

```
public/              页面（index.html / app.js / art.js 插画 / text.js 前后端共用的计字规则 / style.css）
src/index.js         路由、建树、挂球、主人视图、邮箱验证、设置、退订、诊断、定时任务入口
src/lib/queue.js     持久化邮件队列：新来信提醒、平安夜拆信、领取 / 重试 / 额度 / 结果不确定
src/lib/mailer.js    DirectMail SingleSendMail 客户端（Web Crypto 签名，mock 模式）
src/lib/templates.js 四类邮件模板（HTML + 纯文本）
src/lib/util.js      时间、加密、限流、带计数的 D1 访问
migrations/          D1 增量迁移（0001 = 原 schema.sql，0002 = 本次改造）
test/                Vitest + Workers 运行时的自动化测试
```

上线、迁移、回滚和控制台操作见 **[DEPLOY.md](DEPLOY.md)**。

## 本地开发

```bash
npm install
cp .dev.vars.example .dev.vars      # 本地默认 MAIL_MODE=mock，不会真的发信
npm run db:migrate:local
npm run dev                         # http://localhost:8787 ，验证码打印在终端里
npm test                            # 自动化测试（全部 mock，不联网）
npm run check                       # wrangler deploy --dry-run
```

想预览拆信后的样子：`npx wrangler dev --var UNLOCK_AT:2026-12-01T00:00:00Z`。

## 主要规则

| 项 | 值 | 位置 |
|---|---|---|
| 解锁时间 | `2026-12-24T12:00:00Z`（北京 20:00） | `wrangler.toml` `UNLOCK_AT` |
| 名字 / 留言 | 12 / 1,000 字（字素簇），另有 8,000 个 UTF-16 单位的硬上限 | `public/text.js` |
| 每棵树最多 | 1,000 条留言 | `src/index.js` |
| 新来信提醒 | 每棵树最多 30 分钟一封，合并期间所有新信 | `src/lib/queue.js` |
| 验证码 | 6 位，10 分钟有效，60 秒冷却，错 5 次作废；每树 / 每邮箱每天 5 次，每 IP 每小时 20 次 | `src/index.js` |
| 挂球限流 | 同一匿名会话对同一棵树每天 10 个；同一 IP 对同一棵树每 10 分钟 60 个；同一 IP 每小时 300 个 | `LIMITS` |
| 建树限流 | 同一会话每天 8 棵；同一 IP 每天 60 棵 | `LIMITS` |
| 每日发信上限 | 180（按北京时间自然日）；超过 120 后暂停新来信提醒 | `DAILY_MAIL_LIMIT` / `DIGEST_RESERVE` |
