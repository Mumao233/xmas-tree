# Phase A 需求追踪

基线为 PR #1 的 5476882，目标分支 prod-hardening。以下为开发前定位。Existing 表示基线已有对应实现，其行为仍须本轮复测。Fix / New 标记本轮工作来源。最终验证及未决事项随各模块更新。

| 附件章节及验收项 | 初始状态 | 实现、复核位置及待补证据 |
|---|---|---|
| 0–1 视觉冻结、现有 PR、分模块提交 | Existing / New | 保留 public/art.js、style.css 和模板，建立本清单，最终核对提交和远端 |
| 2–3 正式 URL、可信代理、静态鉴权、脱敏日志 | Fix / New | wrangler.toml、Worker 入口、Nginx 模板；校验所有入口和私有响应 |
| 3.1–3.2 TLS、DNS、探测、回滚 | New / Manual | 独立站点运行手册；实际 ECS 版本、证书与网络限于本人验收 |
| 4–5.2 业务状态、选填邮箱、HMAC、并发、解绑、确认信重发 | Existing / Fix / New | src/index.js、邮件模板、增量迁移、test/create.test.js；身份和版本条件 |
| 6 主人链接、服务端授权、公开分享隔离 | Existing / Fix | 片段凭证与 Bearer；统一正式 URL、缓存和来源策略 |
| 7–8 匿名、1000 字素、幂等、元数据、轮询 | Existing / Fix | public/text.js、src/index.js、public/app.js、API 和移动端测试 |
| 9–10.2 海报、微信降级、分享元数据 | Existing / Fix / New / Manual | public/share.js、页面路由、Playwright 下载解码；真机另验，JS-SDK 默认关闭 |
| 11–12.6 DirectMail、摘要、拆信、额度、租约、游标、任务恢复、预算 | Existing / Fix / New | src/lib/queue.js、mailer.js、templates.js、D1 迁移；原有计数发生于发送之后，领取缺乏唯一凭证 |
| 13 服务端正式拆信与时钟 | Existing / Fix | src/lib/util.js；固定 UTC 时刻，核对生产与本地隔离 |
| 14 TXT 和分段私人 PNG | New | 主人鉴权、解锁、导出 API 和本地浏览器生成，检查实际文件 |
| 15–16 活动关闭、清理、删除、备案、隐私、举报 | Existing / Fix / Manual | 原实现到期自动清空；拆分开关、检查关联数据和管理员处理。备案号默认关闭 |
| 17 权限、重放、请求大小、生产隔离、缓存、安全日志 | Fix | 检查服务端入口、SQL 条件、响应和部署配置，运行本地防御性回归 |
| 18 原库增量迁移、回填、重复执行、备份恢复 | Existing / Fix | migrations、schema.sql、隔离本地库演练，生产迁移须本人执行 |
| 19 PowerShell、ECS、Secrets、GitHub 自动部署 | Fix / Manual | DEPLOY.md、npm 脚本、托管配置。账户实际日额度待本人提供 |
| 20 Phase B 契约 | New | docs/phase-b-contract.md |
| 21–22 洁净安装、单测、浏览器、dry-run、报告 | New | 保留已有测试，最终记录命令、版本、数量、大小、跳过和风险 |
| 0.2、9、14 最终美术 | Visual Deferred | 保留现有美术、动效；最终树、海报、邮件和纪念图交给 Phase B |
| 23 生产变更 | Manual | 本轮只提交和推送至现有 PR；真实投递、生产库、DNS、ECS 及开放须本人操作 |
