# 平安夜圣诞树 🎄

谁都能种一棵树，把分享链接发给朋友，朋友把留言挂成圣诞球。
球上的名字大家都看得到；写了什么，要到 **北京时间 2026-12-24 20:00** 才拆封，树的主人也不例外。这个时间由服务器判断，前端隐藏不算数。

- 主人页「我的圣诞来信」：解锁前能看到每封信是谁写的、多少字、什么时候挂的，以及累计字数；看不到正文
- 可选邮箱（必须先验证）：新来信提醒（30 分钟合并一封，不含正文）、平安夜拆信邮件（含全部正文）
- 支持匿名留言；单条最多 1,000 字，按 Unicode 字素簇计数，前后端、主人页、邮件用同一套规则
- 建树时可以直接填邮箱：树先建好，再发验证码，验证码发失败也不影响建树。创建成功页会醒目地提示保存主人链接
- 分享图：在浏览器里用 canvas 生成 1080×1920 的 PNG，二维码只编码公开分享链接（见下文）
- 统一页脚：备案号按域名开关；隐私政策 `/privacy`、使用须知 `/terms`、联系 / 举报 `/report`
- 主人可以删除整棵树；到 `PURGE_AFTER` 时自动删除全部数据

技术栈：Cloudflare Workers（静态资源 + API + Cron）+ D1 + 阿里云邮件推送 DirectMail。没有前端框架和构建步骤。

```
public/              页面（index.html / app.js / art.js 插画 / text.js 前后端共用的计字规则 / style.css）
src/index.js         路由、建树、挂球、主人视图、邮箱验证、设置、退订、诊断、定时任务入口
src/lib/queue.js     持久化邮件队列：新来信提醒、平安夜拆信、领取 / 重试 / 额度 / 结果不确定
src/lib/mailer.js    DirectMail SingleSendMail 客户端（Web Crypto 签名，mock 模式）
src/lib/templates.js 四类邮件模板（HTML + 纯文本）
src/lib/util.js      时间、加密、限流、带计数的 D1 访问
src/lib/site.js      页脚和备案信息（唯一的数据来源）
public/share.js      分享图（用到时才加载）
public/vendor/       qrcode-generator 2.0.4（MIT）
public/privacy.html  隐私政策；public/terms.html 使用须知
e2e/                 Playwright 端到端测试（建树、验证、分享图二维码解码、页脚、手机端）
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
npm test                            # Workers 运行时里的接口测试（全部 mock，不联网）
npm run test:e2e                    # 浏览器端到端测试（会自己启动一个 wrangler dev；首次需要 npx playwright install chromium）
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

## 分享图怎么生成

- **前端生成**：点「生成分享图」时才加载 `share.js` 和二维码库（约 52KB），首屏不受影响。用 canvas 画 1080×1920（9:16）的 PNG，提供预览、下载和「换一种」（3 套配色和邀请语轮换）。
- **二维码**：用 `qrcode-generator`，纠错等级 M，带 4 格静区。内容由 `location.origin + "/t/" + 树 id` 拼成，函数入参里本来就没有主人 key 和邮箱。端到端测试会把下载的 PNG 交给 jsQR 解码，确认内容等于公开链接、不含 `#k=`。
- **插画**：把页面上的 SVG 场景画进 canvas。如果个别浏览器在导出时报安全错误，会自动去掉插画、改用简笔圣诞树重画一次。
- **限制**：
  - 下载文件名是 `christmas-tree-<树 id>.png`（纯 ASCII），因为部分安卓 WebView 和下载管理器不认中文文件名。
  - 微信内置浏览器一般不支持下载，页面提示长按图片保存。
  - 字体用系统字体，不同手机上的效果会有细微差别。
  - 二维码里的域名就是用户当时访问的域名，所以要从 `tree.mumao.site` 打开再生成。
