# Phase A 需求追踪

初次检查以 PR #1 的 5476882 为基线。开发期间本人合并 PR #1；已将 main 合并点 c7f7061 及新增彩灯挂点提交 aae91a8 同步到 prod-hardening，并按本人确认改用后续 PR 交付。以下为开发前定位。Existing 表示基线已有对应实现，其行为仍须本轮复测。Fix / New 标记本轮工作来源。最终验证及未决事项随各模块更新。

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

## 本轮结果与验收依据

已对照原型上线评估、PR #1 的提交和 PR 说明重新检查当前实现。原型评估针对 Resend、未验证邮箱和占位数据库 ID；PR #1 已换用杭州 DirectMail、邮箱验证和实际 D1。重新复测的 PR 基线为 63/63 项单测通过。本轮重新实现发送额度、领取权复核和代理鉴权，并修复合并后彩灯挂点 API 在首页与海报调用中的回归。

| 需求 | 交付状态、位置与验证 |
|---|---|
| 2、3、17 生产代理与安全 | **Fix / New，完成。** 所有资源先经 src/lib/entry.js。正式站点、上游、必要秘密和代理头均校验；仅使用专属 IP 字段。未知环境或配置不完整关闭。Nginx 覆盖代理头，只向上游转发本站会话 Cookie、Origin 等必要字段；关自动上游重试及代理缓存。私密页/API no-store、no-referrer、noindex。应用异常只记固定事件类别，Workers 自动请求日志关闭。见 test/entry.test.js、deploy/nginx/tree.conf.template。 |
| 4–6 创建、权限、邮箱、确认信 | **Existing / Fix / New，完成。** 树先落库，邮件故障能返回已创建树。主人 Bearer 校验、待验证与正式绑定分离，HMAC、冷却、尝试数及按邮箱/树/会话/IP 限制，挑战与版本作双重并发条件。数据库从不存明文主人 key。确认信只在本人携 key 的请求中构建；后台邮件用限时只读入口。见 test/create.test.js、test/identity.test.js、test/mail-reliability.test.js。 |
| 7–8 留言与主人动态 | **Existing / Fix，完成。** 匿名丢弃名字。前后端同一字素实现，边缘空格计数，代理对/组合字符、空白、1,000/1,001、字节/编码长度单独处理。插入时检查容量，requestId 唯一，D1 触发器同时记录摘要待办。解锁前 SQL 只查元数据。可见性、退避、变化修订号、单封读取和分页控制 D1 负载。见 test/api.test.js、test/entry.test.js、e2e/site.spec.js。 |
| 9–10 分享与微信 | **Existing / Fix / New，模拟通过。** 三个入口、三种样式、预览、重试、下载、本地二维码与长按提示齐全。真实下载 PNG 并由 jsQR 解码；1080×1920 默认，受限画布 540×960。服务端输出转义 OG、canonical、Twitter Card，封面使用现有插画。桌面、Android 与 iPhone 浏览器配置均复测。微信实际菜单、长按保存到系统相册等为 Manual。 |
| 11–12 邮件与并发 | **Fix / New，完成。** 统一原子预占、外发前再次核对资格、唯一领取与续租、保守记录不确定、过期恢复、按首封来信开窗口、按 ID 记录范围、通知关闭竞争和跨日补发均有本地故障测试。5xx/超时/无法确认受理保留额度。诊断返回聚合、积压与分类；从未宣称严格 exactly-once 或已送入收件箱。详见 [可靠性、用量测量](mail-reliability.md) 与 [平台预算](platform-limits.md)。 |
| 13–14 解锁与导出 | **Existing / New，完成。** 正式时刻使用固定服务端 UTC。测试覆盖前 1 秒、1 毫秒、临界和之后，网页时钟篡改、未授权 API 和提前运行 Cron。旧接口仍提供完整 JSON，新导出按快照上界分页。真实浏览器下载完整 Unicode TXT、多张 PNG；公开二维码不接触正文。 |
| 15–16 数据生命周期、举报与备案 | **Fix / Manual。** 关建树、关挂球、暂停非必要通知、开放既有来信和永久清理分开。解绑/删树抑制未交接任务，清理举报关联；在途和既往投递无法撤回。已办结的删除关联投诉仅留处理回执。隐私与须知已更新。运营者需确认备案和境外处理；正式页脚默认关，官方图标已加入（缺失时仍会正常退化为纯文字）。 |
| 18 旧库 | **Fix，完成本地演练。** 保留原 schema.sql 和 0001–0003，增加 0004–0008。从旧 schema 写入中文和组合 Emoji，实跑 Wrangler 升级、二次 apply、故意失败的迁移及修正后重试，验证原始行与账本。旧计数由有界后台工作修正；上线前核查待办为零。备份恢复和旧发送程序回滚限制见 [部署手册](../DEPLOY.md)。 |
| 19、20 发布与交接 | **New，准备完毕。** Windows npm 默认 shell 可用，备份脚本用 Node 生成文件名。PowerShell、ECS Linux、首次安全状态、Secrets、证书、DNS、Cron 验收和站点独立回滚见 [部署手册](../DEPLOY.md)。视觉开发使用 [Phase B 契约](phase-b-contract.md)。 |

## 验收结果

验收提交 `825180e76e1f58a86d4f1dd230b5ae346b11654a`。随后提交只更新上线手册和本报告。浏览器测试使用 Chromium、WebKit 的实际渲染和下载能力；手机与微信 UA 为模拟。

| 独立复核项目 | 本次实测 |
|---|---|
| `npm ci` | 干净目录安装成功，使用仓库锁文件。 |
| `npm test` | 8 个测试文件，**93/93 通过**，失败 0，跳过 0。包含代理入口、邮件并发、范围游标、解绑及故障注入。 |
| `npm run test:e2e` | 13 个场景 × 3 个浏览器配置，**39/39 通过**，失败 0，跳过 0。实际下载并检查公开 QR、私人 TXT 与多页 PNG，测试 26 封来信树、首尾空白、超长名称、受限画布、弱网重试和旧彩灯挂点。 |
| `node scripts/test-migrations.mjs` | 隔离 D1，原 schema → 8 项迁移，验证留存数据、第二次 apply 跳过、故意失败文件回滚、修正重试。 |
| `npm run check` / 显式 Wrangler dry-run | 两条命令均通过，包体与依赖见下。 |
| Nginx / 非 main 构建 | 本地语法、TLS 回环、普通访问日志检查通过，生产配置的非 main 模拟上传由构建守卫拒绝。 |

## 验证环境

Windows 10.0.26300，PowerShell 7.6.9，Node 24.19.0，npm 11.17.0，Wrangler 4.173.1，Vitest 4.1.12，Miniflare 5.20261208.1，workerd 1.20261208.1，Playwright 1.63.0，jsQR 1.4.0 与 pngjs 7.0.0。独立工作树、独立本地 D1、模拟 DirectMail。复用安装在非系统盘的 Chromium 和 WebKit 浏览器二进制。

- 按锁文件执行 `npm ci`，安装 130 个包。package-lock.json 和 npm 依赖版本与已合并基线一致。新增 vendored `unicode-segmenter 0.17.3`（MIT，Unicode 17.0）供前后端共享。npm 11 提示 esbuild、workerd 安装脚本许可的未来兼容提醒；本次本机二进制和功能测试通过。
- 生产状态只读取了部署元数据。当前 Wrangler 账号对 Worker 名称 xmas-tree 返回 Cloudflare 10007（未找到）；GitHub 的部署列表为空。未获得实际发布 ID，不推断其他账号/名称或 ECS 的状态。
- Wrangler `npm run check` 和另行执行 `npx --no-install wrangler deploy --dry-run` 均通过，22 个静态文件。Worker **98.49 KiB，gzip 28.86 KiB**。最终 OG 插画 PNG 600×630、127,335 字节，离线解码有 10,754 种颜色。模拟 Workers Builds 非 main 分支，打包在上传前被配置主动拦截。
- Nginx **1.28.0** 官方 Windows 发行版语法通过。本地回环 TLS 测试使用临时证书、临时上游及虚构头值，验证 SNI/证书链、真实对端 IP、代理头覆盖、Cookie 白名单和安全日志。此测试未覆盖 ECS DNS 刷新、校园网时延或生产证书。
- 首轮浏览器回归发现上游新增的挂点接口导致首页无法渲染，修复后再次下载并解码海报。首次本地 Nginx 回环缺少测试前缀的临时目录，补齐目录后完成 HTTPS 验证。完整下载结果、模拟收件内容和临时 TLS 密钥均未提交。

## 上线门槛和后续范围

| 等级 | 剩余事项及完成条件 |
|---|---|
| P0 / Manual | 应用发布前，运营者须核对现有真实部署与 Cron，隔离/停用 PR 预览，配置实际 workers.dev 上游与 Secrets，完成生产 D1 备份和增量迁移。ECS 独立 vhost、实际 Nginx 版本/证书链、十轮 DNS/TLS/HTTP 延迟与稳定性、tree 子域名 DNS 必须实测通过。 |
| Manual（邮件） | DAILY_MAIL_LIMIT 已由本人确认为 **20000**（2026-12-11）。使用本人授权收件地址核实实际受理、送达和退订。正式拆信邮件只能到时验。 |
| P0 / Manual（合规） | 确认实际运营主体、公安备案变更（ICP 覆盖 tree.mumao.cc 已于 2026-12-11 确认并启用页脚展示）、互动网站要求、未成年人和境外数据处理。官方公安备案图标已于 2026-12-11 提供并加入仓库。 |
| P1 / Manual | 真机 iOS/Android 微信、校园网及移动网络、键盘/剪贴板/长按保存，生产 CPU、查询行量和积压随流量复核。确认暂定保留期、投诉值班与备份销毁安排。 |
| Visual Deferred | 全站视觉、树与灯光材质、雪花粒子、最终海报/邮件/私人图艺术排版、拆信仪式，交由 Phase B。 |
| Deferred | 可选到期提醒、需官方权限的微信 JS-SDK 等待未来决定。核心网页与邮件行为不依赖它们。 |

本轮仅在本地操作数据库、模拟邮件、构建与回环代理，不涉及真实发信、生产发布、远程迁移、DNS、ECS 配置或自动清库。
