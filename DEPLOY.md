# 上线手册

> 本 PR **没有**做过以下任何操作：正式部署、远程数据库迁移、设置 Secrets、发送真实邮件、修改 DNS。下面的步骤都需要你确认后手动执行。

## 1. 需要你在控制台完成的事

### 阿里云（邮件推送 DirectMail，华东 1 杭州）

1. 发信域名 `notify.mumao.cc`：确认 SPF、DKIM（以及 MX，如控制台要求）都显示「验证通过」。建议同时加一条 DMARC 记录（`_dmarc.notify.mumao.cc TXT "v=DMARC1; p=none"`），能明显提高 QQ、网易邮箱的收信率。
2. 发信地址 `christmas@notify.mumao.cc`：类型选 **触发邮件**，状态正常。代码里 `ReplyToAddress=false`，不需要配置回信地址。
3. RAM 用户：只授予 `dm:SingleSendMail`。如果 AccessKey 曾经出现在聊天、截图或代码里，**换一把新的**。
4. 在控制台查看你账号的**每日免费额度 / 日发送上限**，把 `wrangler.toml` 里的 `DAILY_MAIL_LIMIT` 改成比它略小的数（目前默认 180，我没有核实你账号的实际额度）。
5. 上线前用控制台的「发送测试」或 OpenAPI Explorer 给自己的 QQ 邮箱、Gmail 各发一封，确认能进收件箱、没进垃圾箱。**本 PR 没有验证过真实投递。**

### Cloudflare

1. **Secrets**（Workers → xmas-tree → Settings → Variables and Secrets，或用下面的命令）。
2. **自定义域名**：Workers → xmas-tree → Settings → Domains & Routes → Add → Custom domain → `tree.mumao.site`（需要 `mumao.site` 在 Cloudflare DNS 上）。
3. **Git 自动部署（Workers Builds）**：
   - Build command：留空
   - Deploy command：`npx wrangler deploy`
   - Root directory：`/`
   - Production branch：`main`
   - **建议关闭「非生产分支构建」**，或者知道它的含义：PR 分支的预览版本和生产环境**共用同一个 D1 数据库**。
   - Workers Builds **不会**执行数据库迁移，迁移必须在合并之前手动执行（见第 3 节顺序）。
4. Cron Triggers 由 `wrangler.toml` 的 `[triggers]` 在部署时自动写入：`*/10 * * * *` 和 `*/2 12-15 24 12 *`。部署后在 Settings → Triggers 里确认能看到这两条。

## 2. Secrets 配置命令

```bash
npx wrangler secret put ALIYUN_ACCESS_KEY_ID
npx wrangler secret put ALIYUN_ACCESS_KEY_SECRET
npx wrangler secret put IP_SALT        # 随机长字符串，例如 openssl rand -base64 32
npx wrangler secret put UNSUB_SECRET   # 另一个随机长字符串
npx wrangler secret put ADMIN_TOKEN    # 可选：诊断接口口令
```

命令会提示你粘贴值，值不会出现在命令行历史里。**不要**把它们写进 `wrangler.toml`、`.dev.vars` 或提交到 GitHub。

`IP_SALT` 上线后不要再改：改了之后，已有的验证码和限流计数都会失效（不影响树和留言）。

## 3. 上线顺序

```bash
# 0. 本地确认
npm ci && npm test && npm run check

# 1. 备份生产库（文件写到 backups/，已在 .gitignore 里）
mkdir -p backups && npm run db:backup

# 2. 先看要执行哪些迁移，再执行
npx wrangler d1 migrations list xmas-tree --remote
npm run db:migrate:remote
#    0001 是原 schema（全部 IF NOT EXISTS，对已初始化的库是空操作，只是记账）
#    0002 只做 ADD COLUMN / CREATE TABLE / 回填 char_count，不删不改旧数据

# 3. 设置 Secrets（第 2 节）

# 4. 合并 PR → Workers Builds 自动部署
#    （或者手动：npm run deploy）

# 5. 冒烟测试：建一棵树 → 验证自己的邮箱 → 换个浏览器挂球 → 看主人页的来信动态和提醒邮件
#    诊断：curl -H "Authorization: Bearer $ADMIN_TOKEN" https://tree.mumao.site/api/admin/mail
```

**顺序不能反**：新代码依赖 0002 新增的列，先部署再迁移，挂球接口会报错。

## 4. 回滚

- **代码回滚**：Workers → xmas-tree → Deployments → 选上一个版本 → Rollback，或 `npx wrangler rollback`。0002 只是新增列和表，旧代码不读它们，所以只回滚代码、不回滚数据库是安全的。
- **数据回滚**：D1 Time Travel 可以把整个库恢复到过去 7 天（免费版）内的任意时间点：
  ```bash
  npx wrangler d1 time-travel info xmas-tree --timestamp=2026-12-20T10:00:00+08:00
  npx wrangler d1 time-travel restore xmas-tree --timestamp=2026-12-20T10:00:00+08:00
  ```
  恢复会覆盖之后写入的所有留言，只在数据被破坏时使用。第 3 步导出的 SQL 是额外的保险。
- 0002 没有提供「down」迁移：删列会丢数据，而旧代码本来就不需要回退结构。

## 5. 邮件发送的可靠性设计

| 情况 | 新来信提醒 | 平安夜拆信 |
|---|---|---|
| 成功 | `sent` | `sent` |
| 被限流（Throttling 类错误码） | 指数退避重试，最多 6 次 | 同左 |
| 额度用完（Quota / Limit 类错误码，或本地计数到 `DAILY_MAIL_LIMIT`） | 第二天北京时间 00:05 之后补发，不计失败 | 同左 |
| 结果不确定（超时、网络中断、5xx、Worker 在发送中途被终止） | 标记 `uncertain`，**不重试** | **重试 1 次**，之后标记 `uncertain` |
| 永久错误（地址无效等） | `failed` | `failed` |

- **阿里云 SingleSendMail 没有幂等参数**（文档里没有 ClientToken 之类的字段），所以「请求发出去了但没收到响应」时，无法知道对方是否已受理。策略是：提醒少一封没关系，所以不重试；拆信邮件宁可重复一封也不能漏，所以重试一次。网页上的拆信不依赖邮件，到点就能看。
- 阿里云公开文档只列了少量错误码，限流和额度错误是按错误码里的关键词归类的。上线后如果在诊断接口里看到没归对类的 `last_error`，告诉我具体的错误码，我把它加进分类。
- 新来信提醒是「至多一次」：发信前先推进游标，即使 Worker 在发送途中被杀，也不会把同一批信再提醒一遍。
- 每次 Worker 调用最多领 15 个任务，并按 D1 查询预算（默认 40 次，免费版上限 50）动态减少；平安夜那几个小时每 2 分钟跑一次，拆信邮件优先于提醒。
- 用量超过 `DAILY_MAIL_LIMIT - DIGEST_RESERVE` 后暂停新来信提醒，把余量留给验证码和拆信邮件。
- 日志（Workers Logs）里只记录任务 id、类型、结果和错误码，不记录邮箱、验证码、主人 key 和留言正文。

## 6. 剩余风险

1. **真实邮件投递没有测试过**。签名算法用阿里云文档里的官方示例逐字节校验过，但没有调用过真实接口。第一次上线请先给自己发。
2. **Workers 免费版每次调用 10ms CPU**。平安夜一批 15 封邮件的模板拼接和签名估计在这个范围内，但没有在生产环境实测。日志里如果出现 `exceededCpu`，把 `MAIL_BATCH` 调小。
3. **额度数字是猜的**：`DAILY_MAIL_LIMIT=180` 要按你的控制台改。
4. **国内访问 Cloudflare**：`tree.mumao.site` 在部分国内网络下可能比较慢，`*.workers.dev` 基本打不开。
5. **字数统计**：浏览器和 Workers 的 `Intl.Segmenter` 对极新的 Emoji 可能有细微差异，以后端为准。迁移前的旧留言按码点回填字数。
6. **共享 IP**：主要靠 HttpOnly 的匿名会话 cookie 区分用户。有人反复清 cookie 时，只受「同一 IP 对同一棵树每 10 分钟 60 个」的限制；新来信提醒最多 30 分钟一封，所以不会变成邮件轰炸。
7. **没有内容审核和人机验证**。公开推广的话，建议加 Cloudflare Turnstile，再加一个举报入口。
8. 主人链接泄露等于主人权限泄露（和以前一样）。可以加一个「重置主人链接」功能，这次没有做。
