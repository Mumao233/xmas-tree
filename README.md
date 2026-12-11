# 平安夜圣诞树 🎄

谁都能种一棵树，把分享链接发给朋友，朋友把留言挂成圣诞球。
名字大家都看得到，内容在 **北京时间 12 月 24 日 20:00** 之前谁都拿不到，主人自己也不行（服务端卡时间，不是前端藏起来）。
主人可以选择在 20:00 收到一封装着所有留言的邮件。

技术栈：Cloudflare Workers（静态资源 + API）+ D1（SQLite）+ Cron Trigger + Resend（发邮件）。没有前端框架，没有构建步骤。

```
public/        页面：index.html / style.css / app.js / art.js（原创 SVG 插画）
src/worker.js  API + 平安夜定时发信
schema.sql     D1 表结构
wrangler.toml  配置（解锁时间、域名、发件人、cron）
```

## 部署（大约 15 分钟）

1. 安装依赖并登录 Cloudflare
   ```bash
   npm install
   npx wrangler login
   ```
2. 建数据库，把输出里的 `database_id` 填进 `wrangler.toml`
   ```bash
   npx wrangler d1 create xmas-tree
   npm run db:remote
   ```
3. 发邮件（不需要邮件功能可以跳过这步，邮件选项会静默不发）
   - 在 [resend.com](https://resend.com) 注册，Domains 里添加 `mumao.site`，按提示在 DNS 加记录并验证
   - 建一个 API Key，然后：
     ```bash
     npx wrangler secret put RESEND_API_KEY
     npx wrangler secret put IP_SALT   # 随便一串随机字符，用来给 IP 打哈希做限流
     ```
   - 改 `wrangler.toml` 里的 `MAIL_FROM`，发件域名必须是 Resend 里验证过的
4. 改 `SITE_URL` 为最终域名，部署
   ```bash
   npm run deploy
   ```
5. Cloudflare 后台 → Workers → xmas-tree → Settings → Domains & Routes → 添加自定义域名 `tree.mumao.site`
   （mumao.site 需要已经托管在 Cloudflare DNS 上；不是的话可以先用 `*.workers.dev` 地址，但这个域名在国内经常打不开）

## 本地开发

```bash
npm run db:local
npx wrangler dev --var UNLOCK_AT:2026-12-01T00:00:00Z   # 把解锁时间改到过去，就能预览拆信后的样子
```

## 规则和限制

| 项 | 值 | 在哪改 |
|---|---|---|
| 解锁时间 | `2026-12-24T12:00:00Z`（= 北京 20:00） | `wrangler.toml` 的 `UNLOCK_AT` |
| 发信时间 | 12-24 20:00–23:50 每 10 分钟一批，每批 80 封，已发的不重发 | `crons` 和 `MAIL_BATCH` |
| 名字 / 留言长度 | 12 / 300 字 | `worker.js` 顶部常量 |
| 同一 IP 每天建树 | 30 棵 | `TREES_PER_IP_PER_DAY` |
| 同一 IP 在同一棵树挂球 | 20 个 | `MSGS_PER_IP_PER_TREE` |

- 主人身份靠一把随机 key：建树时生成，库里只存 SHA-256。主人链接把 key 放在 `#k=` 后面，不会出现在服务器日志里；打开后存进 localStorage，并从地址栏去掉。
- Resend 免费档是每天 100 封、每月 3000 封。超过 100 棵树开了邮件提醒的话，平安夜当天会有发不出去的，要么升级套餐，要么换成别的邮件服务。
- 每封"建树成功"邮件也计数。邮箱没有做验证，理论上可以填别人的邮箱，对方会收到两封邮件；要防这个就加一步验证码。
- 没有内容审核。公开推广的话，建议加上 Cloudflare Turnstile 防刷，再加一个举报 / 删除入口。
