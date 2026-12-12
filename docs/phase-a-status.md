# Phase A 需求追踪

初次检查以 PR #1 的 5476882 为基线。开发期间本人合并 PR #1；已将 main 合并点 c7f7061 及新增彩灯挂点提交 aae91a8 同步到 prod-hardening，并按本人确认改用后续 PR 交付。下表保留开发前的判断。现行域名、备案展示和邮件上限见下文「当前发布准备」。Existing 表示基线已有对应实现，其行为仍须本轮复测。Fix / New 标记本轮工作来源。最终验证及未决事项随各模块更新。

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
| 15–16 活动关闭、清理、删除、备案、隐私、举报 | Existing / Fix / Manual | 原实现到期自动清空；拆分开关、检查关联数据和管理员处理。基线版本默认关闭备案展示 |
| 17 权限、重放、请求大小、生产隔离、缓存、安全日志 | Fix | 检查服务端入口、SQL 条件、响应和部署配置，运行本地防御性回归 |
| 18 原库增量迁移、回填、重复执行、备份恢复 | Existing / Fix | migrations、schema.sql、隔离本地库演练，生产迁移须本人执行 |
| 19 PowerShell、ECS、Secrets、GitHub 自动部署 | Fix / Manual | DEPLOY.md、npm 脚本、托管配置。初查时尚待运营者确定本站发信上限并核查账户实际日额度 |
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
| 15–16 数据生命周期、举报与备案 | **Fix / Manual。** 关建树、关挂球、暂停非必要通知、开放既有来信和永久清理分开。解绑/删树抑制未交接任务，清理举报关联；在途和既往投递无法撤回。已办结的删除关联投诉仅留处理回执。隐私与须知已更新。运营者已确认正式域名的 ICP 覆盖并启用备案展示，公安登记变更与境外处理要求仍待核对。页脚使用本人提供的官方图标，并保留资源缺失时的纯文字展示。 |
| 18 旧库 | **Fix，完成本地演练。** 保留原 schema.sql 和 0001–0003，增加 0004–0008。从旧 schema 写入中文和组合 Emoji，实跑 Wrangler 升级、二次 apply、故意失败的迁移及修正后重试，验证原始行与账本。旧计数由有界后台工作修正；上线前核查待办为零。备份恢复和旧发送程序回滚限制见 [部署手册](../DEPLOY.md)。 |
| 19、20 发布与交接 | **New，准备完毕。** Windows npm 默认 shell 可用，备份脚本用 Node 生成文件名。PowerShell、ECS Linux、首次安全状态、Secrets、证书、DNS、Cron 验收和站点独立回滚见 [部署手册](../DEPLOY.md)。视觉开发使用 [Phase B 契约](phase-b-contract.md)。 |

## Custom Domain 切换验收

本次代码验收提交为 `4a723224db98b55ebef708a8ee3ed8259a87bebb`，包含运营者的额度、官方图标和备案白名单提交（截至 `fe21ccc`）。以下结果来自该提交的全新检出，Windows 10.0.26300、PowerShell 7.6.9、Node 24.19.0、npm 11.17.0、Wrangler 4.173.1、Vitest 4.1.12 和 Playwright 1.63.0。发信使用本地模拟，数据库测试使用本地 D1。

| 项目 | 结果 |
|---|---|
| 安装、测试和打包 | `npm ci` 按锁文件安装 130 个包，本次切换无新增依赖。2 项部署配置测试、96 项 Worker/D1 测试、39 项浏览器测试，合计 **137/137 通过**，失败 0、跳过 0。`npm run check` 与独立 Wrangler deploy dry-run 均通过，Worker 98.46 KiB，gzip 28.85 KiB。 |
| 入口和公开链接 | 生产配置完整时，缺少代理密钥或密钥错误的请求返回 403。生产配置缺项时返回 503。静态资源和写入接口均通过上述检查，拒绝写入后树表和限流表的行数仍为零。以新上游 Host 验证 canonical、Open Graph、备案页脚、官方 PNG、确认信、只读拆信及退订链接。另用浏览器下载 1080 × 1920 海报并解码，地址为 `https://tree.mumao.cc/t/<树ID>`。 |
| Nginx TLS、超时与日志 | Nginx 1.28.0 通过 `nginx -t`。本地双地址 TLS 上游收到了指定 SNI、Host、真实对端 IP 与原始 POST 正文。慢 POST 约 30.015 秒返回 504，两地址合计仅收到一次；使用错误 CA 时返回 502，上游收到 0 个 HTTP 请求。普通访问日志未出现测试用隐私标记。 |
| 复用和动态 DNS | 本地独立客户端的 GET、POST 共用同一条上游 TCP 连接。模拟 DNS 返回 TTL 1 秒；使用模板的 `valid=60s`、旧地址持续可用时，约 61 秒后的请求已转到新地址，过程中无需重载。 |
| 本地启动 | 首轮浏览器验收发现 Wrangler 从 Custom Domain 推断本地请求域名，导致开发首页返回 403。现已关闭本地启动命令的路由来源推断。普通开发端口与两个 E2E 端口均返回首页 200，全套浏览器回归通过。 |
| 迁移、发布与命令 | 原始 schema 和 Unicode 数据经 8 项本地迁移保留，重复应用跳过，故障迁移回滚，修正后可重试。以 `WORKERS_CI_BRANCH=prod-hardening` 模拟的 Workers Builds dry-run 在上传前被拒绝。部署手册 11 段 PowerShell 和 5 段 Bash 均通过语法检查。 |

线上 ECS 到维护入口的测量及云端核验限制见「当前发布准备」。完整生产操作顺序、生产盘点使用的只读 SQL、回退与验收命令见[部署手册](../DEPLOY.md)。

## 首轮验收记录

首轮验收提交 `825180e76e1f58a86d4f1dd230b5ae346b11654a`，记录随 `b71140e` 提交。下表保留该版本的测试和包体结果。其后运营者另行提交了额度、官方图标与备案白名单，本次又调整了上游域名配置。浏览器测试使用 Chromium、WebKit 的实际渲染和下载能力；手机与微信 UA 为模拟。

| 独立复核项目 | 本次实测 |
|---|---|
| `npm ci` | 干净目录安装成功，使用仓库锁文件。 |
| `npm test` | 8 个测试文件，**93/93 通过**，失败 0，跳过 0。包含代理入口、邮件并发、范围游标、解绑及故障注入。 |
| `npm run test:e2e` | 13 个场景 × 3 个浏览器配置，**39/39 通过**，失败 0，跳过 0。实际下载并检查公开 QR、私人 TXT 与多页 PNG，测试 26 封来信树、首尾空白、超长名称、受限画布、弱网重试和旧彩灯挂点。 |
| `node scripts/test-migrations.mjs` | 隔离 D1，原 schema → 8 项迁移，验证留存数据、第二次 apply 跳过、故意失败文件回滚、修正重试。 |
| `npm run check` / 显式 Wrangler dry-run | 两条命令均通过，包体与依赖见下。 |
| Nginx / 非 main 构建 | 本地语法、TLS 回环、普通访问日志检查通过，生产配置的非 main 模拟上传由构建守卫拒绝。 |

## 首轮验收环境

Windows 10.0.26300，PowerShell 7.6.9，Node 24.19.0，npm 11.17.0，Wrangler 4.173.1，Vitest 4.1.12，Miniflare 5.20261208.1，workerd 1.20261208.1，Playwright 1.63.0，jsQR 1.4.0 与 pngjs 7.0.0。独立工作树、独立本地 D1、模拟 DirectMail。复用安装在非系统盘的 Chromium 和 WebKit 浏览器二进制。

- 按锁文件执行 `npm ci`，安装 130 个包。package-lock.json 和 npm 依赖版本与已合并基线一致。新增 vendored `unicode-segmenter 0.17.3`（MIT，Unicode 17.0）供前后端共享。npm 11 提示 esbuild、workerd 安装脚本许可的未来兼容提醒；本次本机二进制和功能测试通过。
- 首轮只读核查时，当时的 Wrangler 账号查询 `xmas-tree` 返回 Cloudflare 10007（未找到），GitHub 部署列表为空。该次查询没有取得发布 ID。
- Wrangler `npm run check` 和另行执行 `npx --no-install wrangler deploy --dry-run` 均通过，22 个静态文件。Worker **98.49 KiB，gzip 28.86 KiB**。最终 OG 插画 PNG 600×630、127,335 字节，离线解码有 10,754 种颜色。模拟 Workers Builds 非 main 分支，打包在上传前被配置主动拦截。
- Nginx **1.28.0** 官方 Windows 发行版语法通过。本地回环 TLS 测试使用临时证书、临时上游及虚构头值，验证 SNI/证书链、真实对端 IP、代理头覆盖、Cookie 白名单和安全日志。此测试未覆盖 ECS DNS 刷新、校园网时延或生产证书。
- 首轮浏览器回归发现上游新增的挂点接口导致首页无法渲染，修复后再次下载并解码海报。首次本地 Nginx 回环缺少测试前缀的临时目录，补齐目录后完成 HTTPS 验证。完整下载结果、模拟收件内容和临时 TLS 密钥均未提交。

## 当前发布准备

| 核对项 | 配置、证据及验证范围 |
|---|---|
| 对外与源站域名 | `SITE_URL=https://tree.mumao.cc` 用于分享、二维码、主人链接、邮件、canonical 和 Open Graph。公开域名沿用阿里云 DNS 和 ECS Nginx。运营者已把 Cloudflare Free 区域 `senory.cn` 中的 `origin-tree.senory.cn` 绑定到 Worker `xmas-tree`。仓库固定该源站的路由、Nginx Host/SNI 和 Worker 主机校验，设置 `workers_dev=false`、`preview_urls=false`、`run_worker_first=true`。 |
| ECS 至源站 | 据运营者实测，30/30 次收到预期的 503 维护响应，平均总耗时约 1.3 秒，P95 约 2.6 秒。该样本覆盖当次 ECS 到源站的请求。正式域名经 Nginx 访问鉴权 API、静态文件和完整用户流程的状态、时延与稳定性仍待实测。 |
| 本地源站回归 | 使用本地 Worker、D1 和静态文件验证代理认证、正式域名写入、备案页脚、邮件与公开元数据。在隔离浏览器中模拟打开源站域名，由真实浏览器下载 1080 × 1920 海报，二维码解码为公开域名对应的树路径。 |
| 备案展示 | 运营者于 2026-12-11 确认 ICP 覆盖正式域名并启用 `BEIAN_HOSTS=tree.mumao.cc`。页面按 `SITE_URL` 的主机名展示粤ICP备2026191714号、粤公网安备44010602017996号、官方查询链接和本人提供的公安备案图标。 |
| 发信上限 | 运营者于 2026-12-11 确认本站每日上限 20,000 封，生产配置 `DAILY_MAIL_LIMIT=20000`。杭州 DirectMail 账户日上限、剩余免费量、其他应用占用和收费安排分别核对。 |
| 控制台域名记录 | 已打开的 Production → Domains 页面列出 `origin-tree.senory.cn`，显示 `workers.dev` 开启、预览 URL 关闭。新配置将在正式发布时关闭旧入口；发布后重新检查生效状态。 |
| 云端核验限制 | Wrangler 的 OAuth 令牌过期，改用 IPv4 优先也未能连接认证服务。控制台 Settings 刷新后页面不可用，D1 页面连接失败。生产部署与版本 ID、七项 Secrets 是否齐全、D1 账本、Cron 和 Builds 触发器仍待运营者复核。GitHub 当时可见的 Actions 工作流、仓库 webhook、PR 检查与部署记录均为空。 |

## 上线门槛和后续范围

| 等级 | 剩余事项及完成条件 |
|---|---|
| P0 / Manual | 发布前核对现有版本、Cron、Builds 触发器、已绑定的 Custom Domain 及预览关闭状态，配置代理与业务 Secrets，备份生产 D1 并核对增量迁移。核验 ECS 独立站点的 Nginx 版本、证书链、阿里云域名解析及正式域名端到端连通性，按上线手册进行正反向验收。 |
| Manual（邮件） | DAILY_MAIL_LIMIT 已由本人确认为 **20000**（2026-12-11）。核对阿里云账户额度与费用后，用本人授权收件地址检验服务商受理、收件箱投递和退订。正式拆信邮件只能到时验。 |
| P0 / Manual（合规） | 确认实际运营主体、公安备案变更（ICP 覆盖 tree.mumao.cc 已于 2026-12-11 确认并启用页脚展示）、互动网站要求、未成年人和境外数据处理。官方公安备案图标已于 2026-12-11 提供并加入仓库。 |
| P1 / Manual | 真机 iOS/Android 微信、校园网及移动网络、键盘/剪贴板/长按保存，生产 CPU、查询行量和积压随流量复核。确认暂定保留期、投诉值班与备份销毁安排。 |
| Visual Deferred | 全站视觉、树与灯光材质、雪花粒子、最终海报/邮件/私人图艺术排版、拆信仪式，交由 Phase B。 |
| Deferred | 可选到期提醒、需官方权限的微信 JS-SDK 等待未来决定。核心网页与邮件行为不依赖它们。 |

本轮仅在本地操作数据库、模拟邮件、构建与回环代理，不涉及真实发信、生产发布、远程迁移、DNS、ECS 配置或自动清库。
