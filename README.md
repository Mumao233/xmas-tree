# 平安夜圣诞树 🎄

种树后保存主人链接，把**公开链接**发给朋友。朋友可署名或匿名挂球。主人提前能看到每封来信的署名、字数、时间和装饰样式。北京时间 **2026 年 12 月 24 日 20:00** 起，服务器才向有权限的访问者提供正文和私人导出。网页拆信独立于邮件是否发出或送达。

对外链接统一使用 **https://tree.mumao.cc**。阿里云 DNS 将该域名指向 ECS，独立 Nginx 站点通过 HTTPS 转发到 `origin-tree.senory.cn`。运营者已在 Cloudflare Free 区域 `senory.cn` 将该 Custom Domain 绑定到 Worker `xmas-tree`。仓库配置只发布这个源站域名，关闭 `workers.dev` 和预览 URL。Worker 使用 D1 存储数据，邮件通过阿里云杭州 DirectMail 发送。

运营者从 ECS 对源站发起的 30 次探测均收到预期维护响应 503，平均总耗时约 1.3 秒，P95 约 2.6 秒。正式域名经 Nginx 的鉴权业务请求、浏览器和微信访问仍需在发布时实测。生产控制台的核对结果与本地测试记录见 [Phase A 状态](docs/phase-a-status.md)。

## 本地开发

使用 Node.js 24、npm 和 PowerShell，在项目根目录依次执行。Wrangler 使用本地模拟数据库和模拟发信，只绑定回环地址。

```powershell
npm ci
npm run db:migrate:local
npm run dev
```

浏览器打开 `http://localhost:8787`。只在此开发实例中可通过 `/api/__dev/mails` 查看模拟信，便于验证流程。勿把本地服务器暴露到公网。运行自动化测试时，Playwright 自行创建独立的解锁前、解锁后数据库及服务，使用不同端口。

```powershell
npm test
npx --no-install playwright install chromium webkit
npm run test:e2e
node scripts/test-migrations.mjs
npm run check
```

## 主要行为

- 邮箱选填。树先保存，再尝试发验证码。待验证新地址只接收验证码，现有已验证地址和设置在换绑确认前继续有效。验证后发确认信，主人可在设置中重发、解绑或分别切换两类通知。
- 名字最多 12 个字素，留言最多 1,000 个字素，正文保留首尾空白和换行。匿名提交丢弃填写的姓名。编码长度与请求字节数另设上限。每棵树最多 1,000 封；服务端按留言 ID 保证顺序和重复请求幂等。
- 第一条待提醒来信开启 30 分钟窗口。摘要只列元数据。后台私密查看入口限时、只读、与邮箱版本绑定；管理权限仍需主人链接。正式邮件在内容太大时提供分页网页入口。
- 海报在浏览器上生成，默认 1080 × 1920，只编码公开 URL。微信可长按预览保存，剪贴板失败可手动复制。解锁后的 TXT 与分段 PNG 使用主人 API 和本地浏览器生成。
- 生产环境强制所有页面、API、静态文件先经过代理认证。Workers 自动请求日志关闭，站点日志不保存敏感 URI。主人凭证在 URL 片段中传给客户端，再通过 Bearer 调用主人 API。数据库仅保存凭证哈希。
- `STOP_NEW_TREES`、`STOP_NEW_MESSAGES`、`STOP_NOTIFICATIONS` 各自独立。已解锁来信继续可读。暂定 `PURGE_AFTER=2027-01-24T16:00:00Z`，自动清理另需显式 `ENABLE_AUTO_PURGE=1`，生产默认关闭。主动删树、解绑、退订、举报和管理员处理都有服务端入口。
- 运营者确认本站每日发送上限为 20,000 封（`DAILY_MAIL_LIMIT=20000`）。杭州账户实际发送上限、剩余免费量及费用另按 DirectMail 控制台核对。每批最多领取 5 个任务，并受 D1 查询预算约束。
- `BEIAN_HOSTS=tree.mumao.cc` 已按运营者确认启用。页脚依据公开站点域名展示主体备案号「粤ICP备2026191714号」、公安备案号「粤公网安备44010602017996号」、查询链接与官方公安图标。

| 查找内容 | 文档或实现 |
|---|---|
| Windows / ECS 发布、备份、恢复、DNS 与真实验收 | [上线手册](DEPLOY.md) · [Nginx 模板](deploy/nginx/tree.conf.template) |
| 范围、验收实绩、仍待本人确认事项 | [Phase A 状态](docs/phase-a-status.md) |
| API、生命周期、前端/视觉交接 | [Phase B 契约](docs/phase-b-contract.md) |
| 邮件租约、额度、故障恢复和预算 | [邮件可靠性](docs/mail-reliability.md) · [官方平台限制与备案资料](docs/platform-limits.md) |
| 用户数据处理、投诉、使用约定 | [隐私政策](public/privacy.html) · [使用须知](public/terms.html) |
