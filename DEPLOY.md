# tree.mumao.cc 上线手册

运营者逐项验收后开放。原 PR #1 已于 2026-12-11 合并，此手册针对 Phase A 后续 PR。先在 Workers 控制台查看**现在真正生效的版本、路由与 Cron**，GitHub 的合并状态无法证明发布成功。若旧版有流量，先冻结这个 Worker 的写入与定时任务，等待在途邮件结束，或切到下述维护 Worker，再迁移。主站 mumao.cc 使用自己的配置。

## 1. 核对基础设施和额度

| 项目 | 核对内容 |
|---|---|
| DNS/入口 | 阿里云 DNS → ECS 上独立的 tree.mumao.cc Nginx vhost → 原生 workers.dev → D1 / DirectMail。主站和权威 DNS 沿用现状。 |
| D1 | 名称 xmas-tree，ID `8be53617-9b9d-4697-8db9-413a24bde07d`。原 schema.sql 已导入，后续只跑 migrations。 |
| 邮件 | 杭州 HTTPS API，发件地址 christmas@notify.mumao.cc，显示名「圣诞树来信」。检查发信域名验证、SPF/DKIM、退信和投诉，RAM 仅需 dm:SingleSendMail。 |
| 数量 | 生产 DAILY_MAIL_LIMIT=20000，由本人于 2026-12-11 确认。阿里云账户自身的日发送上限仍以控制台为准，超出时由服务商拒绝并按额度错误跨日补发。DIGEST_RESERVE 限制所有非拆信类型，必须小于实际日额度才有验证码可用。 |
| 备案 | BEIAN_HOSTS = tree.mumao.cc，本人于 2026-12-11 确认备案覆盖该域名，正式站点页脚展示主体备案号和公安备案号（含官方图标）。交互服务、个人信息境外处理、运营主体和投诉渠道仍按清单核对。详见 [平台与备案依据](docs/platform-limits.md)。 |

## 2. 隔离预览与首次安全状态

1. Workers → 项目 → Settings → Build。仓库绑定 Mumao233/xmas-tree，生产分支 **main**，根目录 `/`。关闭所有非生产分支 / PR Preview 触发器。正式 deploy command 为 `npx --no-install wrangler deploy`。先关闭自动生产部署或暂停触发器，直到安全状态和迁移完成。仅授权 GitHub 仓库不会证明触发器或发布已正确配置。
2. 运行时 `preview_urls=false`、`run_worker_first=true`。Wrangler 的 build.command 检查 Workers Builds 的分支变量，非 main 的托管构建会退出。控制台 Preview trigger 是独立的设置。要另开预览必须另设 Worker、D1、测试 Secrets 和模拟发信。
3. 新 Worker 首次可在控制台建立**同名维护 Worker**，只返回固定 503，例如 `export default {fetch(){return new Response("Maintenance",{status:503})}}`。不给它静态资产、Cron 或数据库。已有 Worker 若正运行旧代码，在独立维护窗口切到这个状态并停旧 Cron。确认 workers.dev 上游全名，填入 wrangler.toml 的 WORKER_UPSTREAM_HOST。该环境变量必须与 Nginx 模板三处上游名一致。生产空值会关闭所有路由与定时业务。
4. 避免通过普通 secret put 在旧应用上逐个激活不完整配置。它会产生并部署版本。只有已核对维护 Worker 时才执行下一节；若使用 versions secret put，需明确版本并单独批准切换。阿里云 DNS 继续负责 tree.mumao.cc，不在 Cloudflare 添加这个域的 Custom Domain。

[Workers Secrets](https://developers.cloudflare.com/workers/configuration/secrets/) · [Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/) · [静态路由](https://developers.cloudflare.com/workers/static-assets/routing/worker-script/)

## 3. Windows PowerShell

在指定仓库的项目根目录执行。首次发布前核对当前 Git HEAD、后续 PR 的检查与已提交的 wrangler.toml 设置。准备阶段不运行以下标为生产的命令。

```powershell
# 本地，Node 24。每一条成功后再继续。
npm ci
npm test
npx --no-install playwright install chromium webkit
npm run test:e2e
node scripts/test-migrations.mjs
npm run check
npx --no-install wrangler deploy --dry-run
```

生产 Secrets 各自独立。用密码管理器生成随机值，PROXY_SECRET 使用 32–128 位 Base64URL 或 64 位十六进制，ECS 上保存同一份值。其他随机秘密至少 32 字节。交互提示内粘贴，避免在命令行、配置仓库或聊天中填写值。IP_SALT 用于访问数据假名化；EMAIL_CODE_SECRET 用于低熵验证码 HMAC；UNSUB_SECRET 分用途签署退订与限时只读凭证。更换后会使既有对应凭证失效。ADMIN_TOKEN 只用于管理端 Bearer 认证。

```powershell
# 生产；只在维护状态下，由运营者手动执行
npx --no-install wrangler secret put ALIYUN_ACCESS_KEY_ID
npx --no-install wrangler secret put ALIYUN_ACCESS_KEY_SECRET
npx --no-install wrangler secret put IP_SALT
npx --no-install wrangler secret put EMAIL_CODE_SECRET
npx --no-install wrangler secret put UNSUB_SECRET
npx --no-install wrangler secret put ADMIN_TOKEN
npx --no-install wrangler secret put PROXY_SECRET
npx --no-install wrangler secret list
```

```powershell
# 生产；备份目录事先限制为运营者可读，确保磁盘加密，记录恢复点
npm run db:backup -- D:\private-backups\xmas-tree
Get-ChildItem D:\private-backups\xmas-tree -Filter *.sql | Sort-Object LastWriteTime -Descending | Select-Object -First 1 | Get-FileHash -Algorithm SHA256
npx --no-install wrangler d1 time-travel info xmas-tree
npx --no-install wrangler d1 migrations list xmas-tree --remote
npm run db:migrate:remote
npx --no-install wrangler d1 migrations list xmas-tree --remote
npx --no-install wrangler d1 execute xmas-tree --remote --command "SELECT count(*) AS pending_legacy_counts FROM legacy_lengths"
```

**迁移与回退。** 0001 为已有基线记账，0002–0003 引入验证、来信计数、队列、举报。0004 废弃老算法的短期验证码，已验证邮箱继续有效。0005 将旧的发送中任务保守计为可能受理，回填摘要待办。0006 为举报删除关联建立索引。0007 给主人轮询建立修订号，原库留言的精确字素数在已索引的清单中等待后台逐批回填，每轮至多 12 条。0008 为过期验证码及限流计数建立维护索引。后台维护完成的判据为 legacy_lengths=0；在此之前避免对外开放和宣称旧数据计数已校正。

Wrangler 以 d1_migrations 记账；完整重跑由工具跳过已记账文件。不要手工再次运行含 ALTER TABLE 的原始 SQL。单次迁移失败会回滚该文件；此前成功文件已生效。记录报错、账本与备份，保持维护状态，在本地恢复副本重演后再修复。代码回退优先切到**存在同一代理门禁的验证版本**或 503 维护 Worker。旧发送程序不识别新租约，回退旧程序时不能同时开放业务或 Cron。Time Travel 恢复或导入备份是覆盖性的数据操作，应核对时间点、另存当前备份、批准之后才执行。恢复会重新引入之后删除的内容并回退邮件流水，必须在关闭发信时核查删除请求、额度和外发历史。备份有自己的访问和删除周期。

## 4. ECS 连通性与 Nginx

先从**这台 ECS**测上游 DNS、TLS 和 HTTP。WORKER_FQDN 改成控制台显示的全名；不要猜账号子域名。无认证在正式程序下预期 403，尚未配置齐时预期 503；在维护 Worker 阶段预期 503。

```bash
upstream='填入实际的原生上游全名'
dig +time=3 +tries=2 "$upstream" A
openssl s_client -connect "$upstream:443" -servername "$upstream" -verify_hostname "$upstream" -verify_return_error -brief </dev/null
for i in $(seq 1 10); do
  curl --proto '=https' -sS -o /dev/null --connect-timeout 5 --max-time 15 \
    -w 'status=%{http_code} dns=%{time_namelookup} tcp=%{time_connect} tls=%{time_appconnect} ttfb=%{time_starttransfer} total=%{time_total}\n' \
    "https://$upstream/style.css"
done
nginx -v
nginx -V 2>&1
```

模板见 [tree.conf.template](deploy/nginx/tree.conf.template)。放进现有 http {} 的 include 目录。要求开源 Nginx **1.27.3 或更高**及 http_realip_module；上游 `resolve` + shared zone 支持运行时更新地址与连接复用。确认 ECS 系统 CA 路径、VPC resolver、TLS 模块和目录权限。较低版本先在独立环境验证兼容升级，保持本站关闭。不要在系统上直接覆盖主站文件。若 ECS 前还有其他负载均衡，本模板会按连接对端识别 IP，需要另行确认可信网络拓扑。[Nginx upstream](https://nginx.org/en/docs/http/ngx_http_upstream_module.html#server)

```bash
# 在 ECS 的 root 交互式 bash 里操作，禁用 shell tracing
set +x
install -d -m 700 /etc/nginx/tree-private
umask 077
read -rsp '粘贴同一 PROXY_SECRET: ' tree_secret && echo
if [[ "$tree_secret" =~ ^[A-Za-z0-9_-]{32,128}$ ]]; then
  printf 'proxy_set_header X-Tree-Proxy "%s";\n' "$tree_secret" > /etc/nginx/tree-private/proxy-header.conf
else
  echo '格式不符，停止安装'; unset tree_secret; exit 1
fi
unset tree_secret
```

先为 tree.mumao.cc 取得独立证书。可用阿里云 DNS-01 验证签发，站点 A 记录尚未切流时也可完成。将 fullchain.pem、privkey.pem 放入模板列出的目录并限制私钥读取权限。选择站点自己的配置备份名，验证 `nginx -t` 后平滑重载。勿把 `nginx -T`、调试转储或密钥文件发到工单。生产普通访问日志只写时间、方法、状态、字节、耗时。敏感 URI、查询、请求体、Referer、Cookie、代理密钥不写入；本站 error_log 禁止转储请求行。另核对 ECS 默认 vhost、上层日志采集、Cloudflare Logpush/Trace 等是否另存完整请求。

**安装与单站回退示例。** 在项目目录打开 ECS 的 root shell。以下路径适用于从 http {} 引入 /etc/nginx/conf.d/*.conf 的系统；若当前发行版使用 sites-enabled，请改为本站对应文件。先记录独立站点是否已存在。下例使用批准过的模板、系统 CA 和已就绪证书。

```bash
read -rp '实际 workers.dev 上游: ' upstream
[[ "$upstream" =~ ^[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$ ]] || exit 1
site=/etc/nginx/conf.d/tree.mumao.cc.conf
candidate=$(mktemp /etc/nginx/tree-private/tree.XXXXXX)
sed "s/WORKER_FQDN/$upstream/g" deploy/nginx/tree.conf.template > "$candidate"
if [[ -e "$site" ]]; then
  cp -a "$site" "/etc/nginx/tree-private/tree.before-$(date -u +%Y%m%dT%H%M%SZ).conf"
fi
install -m 0644 "$candidate" "$site"
nginx -t && systemctl reload nginx
```

回滚已有站点时，用核对过的独立备份 `install -m 0644 /etc/nginx/tree-private/<已核对备份> /etc/nginx/conf.d/tree.mumao.cc.conf`，再 `nginx -t && systemctl reload nginx`。首次建站没有旧 vhost，应保留 tree 的专属 server_name、证书和安全日志，将其 location 改回固定 503，以免域名请求落入主站默认 vhost。

```bash
# 已用真实上游替换模板全部 WORKER_FQDN，且已核准 CA/DNS/TLS 路径
# 本机经正式 Host、SNI、证书及密钥路径探测，DNS 尚不必对外
for i in $(seq 1 10); do
  curl --proto '=https' --resolve tree.mumao.cc:443:127.0.0.1 --connect-timeout 5 --max-time 20 \
    -sS -o /dev/null -w 'status=%{http_code} tls=%{time_appconnect} ttfb=%{time_starttransfer} total=%{time_total}\n' \
    https://tree.mumao.cc/style.css
done
```

认证后静态文件应返回 200。Worker API 与主人/退订/邮件页 private, no-store、no-referrer；Nginx 关闭 proxy_cache 与自动上游重试，公开静态文件仍可由浏览器按资源响应缓存。DNS、TLS、HTTP、首字节或多轮探测失败时保存上面的**无隐私指标**和 ECS 地域、Nginx 版本，保持入口维护，复查 DNS、路由、防火墙和证书链。紧急关闭时仅将 tree 的 HTTPS location 换为固定 503，再执行 nginx -t 与 reload；回滚以该站点原始模板备份恢复，停 Worker Cron/发信需要在 Cloudflare 单独处理。

## 5. 发布和开放

1. 运营者核对生产安全配置及真实额度，确认待合并 PR 的检查全部通过、备份已验证、迁移账本完整。合并后由 main 的 Workers Builds 运行发布。记录真实部署 ID 和提交 SHA；失败则保留维护入口。
2. 在控制台确认 workers.dev 上游、无其他域名绕过、两个 UTC Cron。直连动态页与静态文件均应拒绝。核对后台诊断待办、错误、余额、历史计数修复完成。用 ECS 本机的 `--resolve` 做认证后检查，再由阿里云 DNS 给 tree 的 A 记录指向 ECS。IPv6 可用且监听/证书完成前不要加 AAAA。仅本机通过时不能推断校园网、运营商网络或微信可用。
3. 在正式开放前，限制新站点的验收来源，使用本人授权的测试邮箱验证 DirectMail，避免从真实访客产生测试邮件。按建树→验证码→确认信→合并提醒→退订逐项核对服务商受理、实际投递、垃圾箱、时间、模板和链接。生产拆信邮件只能在固定解锁时刻之后验收。后台受理成功不等于收件箱收到。
4. 运营者使用浏览器或安全 HTTP 客户端访问 GET /api/admin/mail。以 Authorization: Bearer 传管理令牌，PowerShell 7 可用以下交互方式。观察 byStatus、recent、quota、maintenance，若积压增加而额度归零，按北京时间次日补发；若有 uncertain，查询 DirectMail 服务商记录再处置，勿手动重发整个队列。

```powershell
$adminToken = Read-Host '管理令牌' -AsSecureString
Invoke-RestMethod 'https://tree.mumao.cc/api/admin/mail' -Authentication Bearer -Token $adminToken
# 只列待处理编号、类别和时间，详细说明及联系方式留在受控会话中查阅
$openReports = Invoke-RestMethod 'https://tree.mumao.cc/api/admin/reports' -Authentication Bearer -Token $adminToken
$openReports.reports | Select-Object id,category,created_at
Remove-Variable adminToken
```

5. 真机验收 iOS 微信和 Android 微信。分别走建树、保存主人链接、匿名/署名长文本输入、键盘遮挡、页面返回及重新进入、复制降级、海报长按保存、扫码回公开树、弱网重试、设置/解绑。正式解锁后验主人导出及大树分图。微信右上角菜单的分享表现由客户端决定。公开页提供 OG，未接入微信登录、订阅或官方 JS-SDK。
6. 核对投诉值班与处理、保留期和备份销毁时间、数据跨境及备案，解除验收来源限制后才开放。网站独立开关见 README。发生问题时先关闭相关功能或该站点访问，再决定是否回滚。真实 ECS 时延、真实收件、额度、备案、自动部署设置和微信真机都以本人验收记录为准。

[迁移机制](https://developers.cloudflare.com/d1/reference/migrations/) · [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) · [Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/)
