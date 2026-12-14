# tree.mumao.cc 生产上线手册

已运行至 `0008` 的站点单独升级管理后台时，见[管理后台操作及升级说明](docs/admin-console.md)。先备份并应用 `0009_admin_console.sql`，再发布使用新表的 Worker。后台沿用现有 `ADMIN_TOKEN`。

公开地址为 **https://tree.mumao.cc**。阿里云 DNS 将访客引到现有 ECS，独立 Nginx 站点通过 HTTPS 访问 **origin-tree.senory.cn**。后者是 Cloudflare Free 权威区域 `senory.cn` 内已绑定到 Worker `xmas-tree` 的 Custom Domain。邮件、二维码、分享链接、canonical 和主人链接继续使用 `SITE_URL=https://tree.mumao.cc`。主站 `mumao.cc` 有自己的站点配置。

本人报告从 ECS 探测上游 **30/30 次收到预期的 503，平均总耗时约 1.3 秒，P95 约 2.6 秒**。这记录了当次到维护入口的 DNS、TLS 和 HTTP 可达性。上线验收另测鉴权后的 API、静态文件、真实 Nginx 和访客网络。

## 1. PR 阶段只做本地验证

在待审 PR 的仓库根目录使用 PowerShell 7 和 Node.js 24。`npm run check` 和最后一条命令均为 dry-run。后续 Windows 命令在同一 PowerShell 会话中逐段执行。每段用一个脚本块运行；遇到异常时先解决报错，再进入下一段。在新会话中先重新定义下面的命令检查函数。

```powershell
$ErrorActionPreference = 'Stop'
function Invoke-TreeChecked {
    $tool = [string]$args[0]
    $arguments = @($args | Select-Object -Skip 1)
    & $tool @arguments
    if ($LASTEXITCODE -ne 0) { throw "$tool 执行失败，退出码为 $LASTEXITCODE。" }
}
```

```powershell
. {
    Invoke-TreeChecked git status --short --branch
    Invoke-TreeChecked git log -1 --format="%H %s"
    Invoke-TreeChecked node --version
    Invoke-TreeChecked npm --version
    Invoke-TreeChecked npm ci
    Invoke-TreeChecked npm test
    Invoke-TreeChecked npx --no-install playwright install chromium webkit
    Invoke-TreeChecked npm run test:e2e
    Invoke-TreeChecked node scripts/test-migrations.mjs
    Invoke-TreeChecked npm run check
    Invoke-TreeChecked npx --no-install wrangler deploy --dry-run
}
```

核对 `wrangler.toml` 中的 `xmas-tree`、`SITE_URL`、`WORKER_UPSTREAM_HOST=origin-tree.senory.cn`、已关联的 Custom Domain、`workers_dev=false`、`preview_urls=false` 和静态资源 `run_worker_first=true`。公开域名只在阿里云 DNS 和 ECS 上配置。仓库的构建脚本会拒绝非 `main` 的 Workers Builds。运营者还须在控制台检查生产触发器只匹配 `main`，关闭非生产分支构建，并在 Domains & Routes 中核对生效的公开路由和预览 URL。

## 2. 获准上线后核对现有资源

以下各节供运营者在批准的上线窗口执行。在 Cloudflare 控制台和已登录的 Wrangler 中核对**原有**账号、D1 和 Worker。变更前记录当前部署 ID、生产 Secrets 名称、D1 账本及 Cron/Builds 设置。下面的盘点命令只查询元数据和执行 `SELECT`。最近一次控制台核验的结果见 [Phase A 状态](docs/phase-a-status.md)。

```powershell
. {
    try { Invoke-TreeChecked npx --no-install wrangler whoami --json } catch {
        Write-Warning '身份核查未通过。请核对认证服务连通性、账号及现有令牌状态。'
        throw
    }
    Invoke-TreeChecked npx --no-install wrangler deployments list --name xmas-tree
    Invoke-TreeChecked npx --no-install wrangler versions list --name xmas-tree
    Invoke-TreeChecked npx --no-install wrangler d1 info xmas-tree
    # 这两个辅助函数只通过 SELECT 读取 D1。账本缺失时，所有迁移均显示为待处理。
    function Get-TreeRows([string]$Sql) {
        $raw = Invoke-TreeChecked npx --no-install wrangler d1 execute xmas-tree --remote --json --command $Sql
        $result = @(($raw -join [Environment]::NewLine) | ConvertFrom-Json -ErrorAction Stop)
        if ($result.Count -ne 1 -or $result[0].success -ne $true -or $null -eq $result[0].results) {
            throw 'D1 查询未返回可核实的结果。'
        }
        $result[0].results
    }
    function Get-TreeMigrationPlan {
        $localFiles = @(Get-ChildItem -LiteralPath migrations -File -Filter '*.sql' | Sort-Object Name | ForEach-Object Name)
        if ($localFiles.Count -eq 0) { throw '本地 migrations 目录缺少 SQL 文件。' }
        $table = @(Get-TreeRows "SELECT name FROM sqlite_master WHERE type='table' AND name='d1_migrations'")
        $applied = @()
        if ($table.Count -gt 0) { $applied = @(Get-TreeRows 'SELECT name FROM d1_migrations ORDER BY id' | ForEach-Object name) }
        for ($i = 0; $i -lt $applied.Count; $i++) {
            if ($i -ge $localFiles.Count -or $applied[$i] -cne $localFiles[$i]) { throw '迁移账本与本地文件次序不一致，请核查后继续。' }
        }
        [pscustomobject]@{
            LedgerPresent = ($table.Count -gt 0)
            Applied = $applied
            Pending = @($localFiles | Where-Object { $_ -cnotin $applied })
        }
    }
    Get-TreeMigrationPlan | Format-List
    Invoke-TreeChecked npx --no-install wrangler secret list --name xmas-tree --format json
}
```

若上段身份核查因 OAuth 过期而失败，在可访问 Cloudflare 认证服务的机器上执行 `Invoke-TreeChecked npx --no-install wrangler login`；随后从本节开头重跑盘点。权限不足或选错账号时，先修正相应配置。

- 在 Workers → `xmas-tree` → Settings 检查 `origin-tree.senory.cn` 的域名绑定、TLS、有效版本及占比、Cron、现有变量、Secrets **名称**和 Builds 触发器。部署列表可能包含旧版本；以当前生效的 deployment 为准。将部署 ID、各版本 ID、对应提交和可回退的维护版本 ID 记入受控发布记录。若 CLI 找不到该 Worker，应核对账号和权限，再继续操作。
- D1 应为 `xmas-tree`，ID `8be53617-9b9d-4697-8db9-413a24bde07d`，原 `schema.sql` 已导入。保留原库、现有数据、绑定和迁移记录。
- 正式 `DAILY_MAIL_LIMIT=20000` 已由本人确认，`DIGEST_RESERVE=60` 为拆信保留额度，`MAIL_BATCH=5`。部署前在杭州 DirectMail 核对实际账号日上限、共用额度、免费剩余、费用安排、`notify.mumao.cc` 的域名验证和 `christmas@notify.mumao.cc` 的触发邮件状态。免费量和应用上限分别计算。账户的实际限流可能早于本站上限。[平台额度与备案](docs/platform-limits.md)
- 本人于 2026-12-11 确认备案覆盖 `tree.mumao.cc`。`BEIAN_HOSTS=tree.mumao.cc` 已启用，统一页脚按正式 `SITE_URL` 的主机名判断，验收时检查主体备案号「粤ICP备2026191714号」、公安备案号「粤公网安备44010602017996号」、官方图标与两处查询链接。实际接入与交互服务登记、数据跨境、投诉值班和备份保留安排仍由运营者核对。拆信时间固定为北京时间 2026-12-24 20:00。`ENABLE_AUTO_PURGE=0`，2027-01-25 北京时间 00:00 仍是暂定保留日期。

**发布前的维护窗口。** 先暂停自动生产发布。排除在途写入和发信，核对生产 Cron 是否已停止。在现有 Worker 保持已审核的固定 503 维护版本，或采取可证明等效的流量与后台停写措施。单次未认证探测得到 503 无法证明生产 Cron 或已认证访问已停止。若需要切换维护版本，仅操作 `xmas-tree`，保留已建 Custom Domain；核实维护版本不会访问生产库或发信。完成 Secrets 和迁移后再切换正式代码。

## 3. 只补缺少的 Secrets

七项 Secrets 分别为杭州 DirectMail RAM 的 `ALIYUN_ACCESS_KEY_ID` / `ALIYUN_ACCESS_KEY_SECRET`、IP 与会话哈希的 `IP_SALT`、验证码 HMAC 的 `EMAIL_CODE_SECRET`、退订及只读邮件签名的 `UNSUB_SECRET`、后台管理的 `ADMIN_TOKEN` 和 ECS 代理鉴权的 `PROXY_SECRET`。随机秘密各自独立。代理密钥使用密码管理器生成并保存，支持 32–128 个 Base64URL 字符，例如 32 随机字节编码后的字符串。ECS 必须持有同一值。已有但无法从密码管理器找回的代理值，应另行安排两端协调轮换。

```powershell
. {
    # 只查询名称。保持此 PowerShell 会话供下一段使用。
    $required = 'ALIYUN_ACCESS_KEY_ID','ALIYUN_ACCESS_KEY_SECRET','IP_SALT','EMAIL_CODE_SECRET','UNSUB_SECRET','ADMIN_TOKEN','PROXY_SECRET'
    function Get-TreeSecretNames {
        $raw = Invoke-TreeChecked npx --no-install wrangler secret list --name xmas-tree --format json
        $secrets = ConvertFrom-Json -InputObject ($raw -join [Environment]::NewLine) -NoEnumerate -ErrorAction Stop
        if ($secrets -isnot [array]) { throw 'Secrets 清单格式异常，停止配置。' }
        foreach ($item in $secrets) {
            if ($item.name -isnot [string] -or -not $item.name) { throw '发现无法识别的 Secret 名称。' }
            $item.name
        }
    }
    $existing = @(Get-TreeSecretNames)
    $missing = @($required | Where-Object { $_ -notin $existing })
    $missing | ForEach-Object { "缺少 $_" }
}
```

确认缺项后，在上一步确认的维护窗口内运行下段。普通 `secret put` 会创建并部署 Worker 版本，每次输入成功后都应保持站点维护和 Cron 停止。通过安全交互提示输入真实值。

```powershell
. {
    if (-not $required -or $null -eq $missing) { throw '请先完成上一步 Secrets 盘点。' }
    $current = @(Get-TreeSecretNames)
    foreach ($secretName in $missing) {
        if ($secretName -notin $current) { Invoke-TreeChecked npx --no-install wrangler secret put $secretName --name xmas-tree }
    }
    $confirmed = @(Get-TreeSecretNames)
    if (@($required | Where-Object { $_ -notin $confirmed }).Count) { throw '仍有必需的 Secret 缺失，保持维护。' }
}
```

新生成的值分别存入密码管理器。Cloudflare 不会再显示已保存的明文。保留已有的 `IP_SALT`、`UNSUB_SECRET` 和 `EMAIL_CODE_SECRET`，避免令尚在使用的限流标识、邮件入口或验证码失效。[Workers Secrets](https://developers.cloudflare.com/workers/configuration/secrets/)

## 4. 原 D1 数据备份、迁移与恢复

业务仍处于停写状态。在**受限、加密的非系统盘**建立本次备份目录，限制为本人和 Windows SYSTEM 可读取。备份 SQL 含私人数据。以下 PowerShell 命令使用 D:，应先确认该盘加密且空间充足。

```powershell
. {
    $backupDir = Join-Path 'D:\private-backups\xmas-tree' (Get-Date -Format 'yyyyMMdd-HHmmss')
    New-Item -ItemType Directory -Path $backupDir -ErrorAction Stop | Out-Null
    $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    Invoke-TreeChecked icacls $backupDir /inheritance:r /grant:r "*${sid}:(OI)(CI)F" '*S-1-5-18:(OI)(CI)F'
    Invoke-TreeChecked npx --no-install wrangler d1 time-travel info xmas-tree
    npm run db:backup -- $backupDir
    if ($LASTEXITCODE -ne 0) { throw '远程导出失败。' }
    $dump = @(Get-ChildItem -LiteralPath $backupDir -File -Filter '*.sql')
    if ($dump.Count -ne 1 -or $dump[0].Length -le 0) { throw '未得到唯一的非空 SQL 导出。' }
    Get-FileHash -Algorithm SHA256 -LiteralPath $dump[0].FullName
    Get-TreeMigrationPlan | Format-List
}
```

保存书签、哈希、时间和备份位置，复核待执行文件。运营者批准本次迁移后再执行。

```powershell
. {
    Invoke-TreeChecked npm run db:migrate:remote
    $after = Get-TreeMigrationPlan
    if (-not $after.LedgerPresent -or $after.Pending.Count -gt 0) { throw '迁移账本校验未通过，继续维护。' }
    Invoke-TreeChecked npx --no-install wrangler d1 execute xmas-tree --remote --command "SELECT name, applied_at FROM d1_migrations ORDER BY id"
    Invoke-TreeChecked npx --no-install wrangler d1 execute xmas-tree --remote --command "SELECT COUNT(*) AS pending_legacy_counts FROM legacy_lengths"
}
```

`0001` 为既有基线记账，`0002–0003` 增加验证、来信计数、队列和举报。`0004` 保留已验证地址并使旧短期验证码过期。`0005` 保守核算旧发送中任务并回填摘要待办。`0006` 索引举报关联，`0007` 建立主人活动修订号和旧留言精确字素回填清单。`0008` 为过期验证码、限流清理建立索引。后台每轮最多修复 12 条旧留言；业务版本和 Cron 生效后再次查询 `pending_legacy_counts`，归零后再完成准确计数验收。

Wrangler 4.173.1 的 `d1 migrations list --remote` 会先尝试 `CREATE TABLE IF NOT EXISTS` 初始化账本。本手册在盘点、备份准备和应用后复核时均使用只读 `SELECT`。Wrangler 在实际应用迁移时依据 `d1_migrations` 跳过已记账文件。失败文件回滚，之前成功的迁移保留。先检查账本并在隔离数据副本重演失败，再修复。在同一原库手工重跑 `schema.sql` 或原始 `ALTER TABLE` 都可能破坏数据。[迁移机制](https://developers.cloudflare.com/d1/reference/migrations/)

代码异常时优先切回已验证的**同门禁版本或固定 503 维护版本**，单独停 Cron。只在确认数据损坏且运营者批准覆盖生产数据后恢复 D1。先另存恢复前的最新备份，停止写入和发送，核对目标书签。恢复覆盖书签之后的写入，可能重新引入已删除内容、已消费验证码和旧发信游标。对照删除记录、DirectMail 受理记录和额度流水处理差异，核查完成前继续维护。

```powershell
. {
    # 仅用于已获单独批准的数据灾难恢复
    $restoreBookmark = Read-Host '输入已核准、已核对的恢复书签'
    if ([string]::IsNullOrWhiteSpace($restoreBookmark)) { throw '缺少已核准的恢复书签。' }
    Invoke-TreeChecked npx --no-install wrangler d1 time-travel restore xmas-tree --bookmark $restoreBookmark
}
```

免费 D1 Time Travel 的恢复窗口为 7 天，独立 SQL 备份应另行管理权限和到期销毁。[D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/)

## 5. 只走一个正式发布入口

**常规发布使用 Workers Builds。** 确认上述 D1 迁移成功、配置和缺少的 Secrets 已就绪后，启用仅 `main` 的生产触发器。仓库 `Mumao233/xmas-tree`，根目录 `/`，使用项目锁文件，Deploy command 为 `npx --no-install wrangler deploy`。PR 和非生产构建保持关闭。运营者批准合并后，由这一次 `main` 更新触发发布；保存 Build 日志、Git SHA、Worker 版本及当前 Deployment ID。仓库授权和 PR 已合并都不能单独证明 Worker 发布成功。[Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/)

**人工发布是替代路径。** 仅在运营者明确选择人工发布、关闭 `main` 自动部署并确认没有在途构建时使用。从已审核、已合并的精确 `main` 提交执行。常规自动发布完成后跳过整段。

```powershell
. {
    Invoke-TreeChecked git fetch origin main
    $approvedSha = Read-Host '输入已批准发布的完整 main 提交 SHA'
    $headSha = Invoke-TreeChecked git rev-parse HEAD
    $mainSha = Invoke-TreeChecked git rev-parse origin/main
    if ($approvedSha -notmatch '^[0-9a-fA-F]{40}$' -or $headSha -ne $approvedSha -or $mainSha -ne $approvedSha -or (Invoke-TreeChecked git status --porcelain)) { throw '请在已批准 main 的干净检出目录执行。' }
    Invoke-TreeChecked npm ci
    Invoke-TreeChecked npx --no-install wrangler deploy
    Invoke-TreeChecked npx --no-install wrangler deployments list --name xmas-tree
}
```

发布后复核 Custom Domain、静态资源门禁、生产变量、旧域名入口状态、Secrets 名称和两条 UTC Cron。每十分钟常规处理一次，12 月 24 日 UTC 12:00–15:58 每两分钟追加处理。Cron 变更需要传播时间；通过控制台 **Cron Events** 和诊断统计核对实际触发。若现有库有待发送邮件，业务部署后 Cron 即可投递，需在批准的投递窗口内发布，或预先审核暂停发信的版本。将 ECS 前台设为 503 不会停止 Worker 后台发信。

## 6. ECS 原点连通性

以下在目标 ECS 的 Bash 中执行，无需任何访问密钥。分别记录 DNS、证书、HTTP 状态、首字节和总时长。每次 curl 为独立连接，便于和本人先前的 30 次结果对照。

```bash
set -euo pipefail
origin=origin-tree.senory.cn
# 业务版本配置完整时选 403，维护版本选 503。
read -rp '本轮预期的直连状态（403 或 503）：' expected_origin_status
[[ "$expected_origin_status" == 403 || "$expected_origin_status" == 503 ]] || exit 1
addresses=$(dig +time=3 +tries=2 +short "$origin" A)
grep -Eq '^([0-9]{1,3}\.){3}[0-9]{1,3}$' <<< "$addresses" || { echo '上游未解析到 IPv4 地址'; exit 1; }
openssl s_client -connect "$origin:443" -servername "$origin" -verify_hostname "$origin" -verify_return_error -brief </dev/null
bad=0
for i in $(seq 1 30); do
  if metrics=$(curl --proto '=https' --connect-timeout 8 --max-time 35 -sS -o /dev/null \
    -w '%{http_code} dns=%{time_namelookup} tcp=%{time_connect} tls=%{time_appconnect} ttfb=%{time_starttransfer} total=%{time_total}' \
    "https://$origin/style.css"); then
    printf 'sample=%s status=%s\n' "$i" "$metrics"
    [[ "${metrics%% *}" == "$expected_origin_status" ]] || bad=1
  else
    echo "sample=$i transport_failed"; bad=1
  fi
done
for path in / /api/admin/mail; do
  status=$(curl --proto '=https' --connect-timeout 8 --max-time 35 -sS -o /dev/null -w '%{http_code}' "https://$origin$path")
  printf '%s status=%s\n' "$path" "$status"
  [[ "$status" == "$expected_origin_status" ]] || bad=1
done
[[ "$bad" -eq 0 ]] || { echo '上游验收未通过，暂停开放' >&2; exit 1; }
```

维护或生产配置缺项时预计 503。业务版本且配置完整时，直接访问以上三个路径均须 403。通过 Nginx 的正向鉴权属于下一节。若出现证书失败、超时或任何未认证的 200/重定向，记录无隐私的状态及时延，暂停开放并核查。

## 7. ECS 独立 Nginx 站点和回滚

适用于在 `http {}` 引入 `/etc/nginx/conf.d/*.conf` 的 Linux。需要开源 Nginx **1.27.3+**、SSL 和 `http_realip_module`。模板通过上游 `zone + resolve` 刷新 DNS 并复用连接。固定 upstream server、Host 和 SNI 均为 `origin-tree.senory.cn`，连接、发送、读取超时分别为 8、20、30 秒，并验证上游证书。模板覆盖真实 IP 及代理头，使用原始 TCP 对端；ECS 前存在额外负载均衡时需先核对真实网络拓扑。[Nginx 上游文档](https://nginx.org/en/docs/http/ngx_http_upstream_module.html#server) · [本站模板](deploy/nginx/tree.conf.template)

8 秒用于建立上游连接，20 秒和 30 秒分别限制相邻两次上游写入、读取之间的等待时间。浏览器常规业务 API 另有 20 秒总等待时间。此前 P95 约 2.6 秒来自维护响应，业务版本仍须记录真实写入和读信的 TTFB、总时长及超时率。模板通过 `proxy_next_upstream off` 禁止跨地址重试。POST 超时后服务端可能已经保存数据，请先核对结果；留言表单在重试同一份草稿时复用原 `requestId`。

从批准的 Git 提交将模板送至 ECS 单独的发布目录。在该目录保留 `deploy/nginx/tree.conf.template`，使用 root 交互式 Bash。先准备 `tree.mumao.cc` 独立证书，可用阿里云 DNS-01 验证签发，放到 `/etc/nginx/tls/tree/fullchain.pem` 和 `privkey.pem`。限制私钥及备份目录权限。DNS 尚未切流时可以先完成证书和回环验收。既有配置中若另有相同 server_name，先确认唯一生效的树站点文件，避免重复 server 或覆盖主站。

```bash
set -euo pipefail
set +x
umask 077
nginx -v
nginx -V 2>&1 | grep -o -- '--with-http_realip_module'
nginx -t
test -s deploy/nginx/tree.conf.template
test -s /etc/nginx/tls/tree/fullchain.pem
test -s /etc/nginx/tls/tree/privkey.pem
test -d /etc/nginx/conf.d
openssl x509 -in /etc/nginx/tls/tree/fullchain.pem -noout -checkend 0
openssl x509 -in /etc/nginx/tls/tree/fullchain.pem -noout -checkhost tree.mumao.cc | grep -F 'does match certificate'
for resolver in 100.100.2.136 100.100.2.138; do
  addresses=$(dig @"$resolver" +time=3 +tries=2 +short origin-tree.senory.cn A)
  grep -Eq '^([0-9]{1,3}\.){3}[0-9]{1,3}$' <<< "$addresses" || { echo "VPC DNS $resolver 未返回 IPv4 地址"; exit 1; }
done
install -d -m 700 /etc/nginx/tree-private
site=/etc/nginx/conf.d/tree.mumao.cc.conf
release=$(mktemp -d /etc/nginx/tree-private/release.XXXXXXXX)
printf '本站发布备份目录 %s\n' "$release"
header=/etc/nginx/tree-private/proxy-header.conf
if [[ ! -s "$header" ]]; then
  read -rsp '从密码管理器输入与 Worker 一致的 PROXY_SECRET：' tree_secret
  printf '\n'
  [[ "$tree_secret" =~ ^[A-Za-z0-9_-]{32,128}$ ]] || { unset tree_secret; exit 1; }
  secret_tmp=$(mktemp /etc/nginx/tree-private/.proxy.XXXXXXXX)
  printf 'proxy_set_header X-Tree-Proxy "%s";\n' "$tree_secret" > "$secret_tmp"
  unset tree_secret
  chmod 600 "$secret_tmp"
  mv -fT "$secret_tmp" "$header"
fi
ca=/etc/ssl/certs/ca-certificates.crt
[[ -s "$ca" ]] || ca=/etc/pki/tls/certs/ca-bundle.crt
test -s "$ca"
sed "s@/etc/ssl/certs/ca-certificates.crt@$ca@g" deploy/nginx/tree.conf.template > "$release/candidate.conf"
grep -Fq 'server origin-tree.senory.cn:443 resolve;' "$release/candidate.conf"
grep -Fq 'proxy_set_header Host origin-tree.senory.cn;' "$release/candidate.conf"
grep -Fq 'proxy_ssl_name origin-tree.senory.cn;' "$release/candidate.conf"
```

准备**可直接接管该站的 503 配置**，即使首次安装没有旧站点，也能让该域名继续落在专属 server。不要把查询参数、完整 URI、Cookie、Bearer、Referer 或代理头写入日志。不要输出含 Secrets 的 `nginx -T`。另核查上层采集、Cloudflare 跟踪和默认站点日志。

```bash
cat > "$release/maintenance.conf" <<'NGINX'
server {
    listen 80;
    server_name tree.mumao.cc;
    access_log off;
    error_log /dev/null emerg;
    return 503;
}
server {
    listen 443 ssl;
    server_name tree.mumao.cc;
    ssl_certificate /etc/nginx/tls/tree/fullchain.pem;
    ssl_certificate_key /etc/nginx/tls/tree/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    access_log off;
    error_log /dev/null emerg;
    add_header Cache-Control "private, no-store" always;
    return 503;
}
NGINX
# 使用同一目录的临时文件原子替换。避免覆盖软链接所指向的其他站点。
[[ ! -L "$site" ]] || { echo '请先核对该站点的软链接和加载目录'; exit 1; }
put_tree_site() {
  local tmp
  tmp=$(mktemp /etc/nginx/conf.d/.tree-site.XXXXXXXX) || return 1
  install -m 0644 "$1" "$tmp" && mv -fT "$tmp" "$site"
}
if [[ -f "$site" ]]; then
  cp -p "$site" "$release/rollback.conf"
else
  cp "$release/maintenance.conf" "$release/rollback.conf"
  put_tree_site "$release/maintenance.conf"
  nginx -t && systemctl reload nginx || { echo '首次维护站未就绪，保持 DNS 未切流'; exit 1; }
fi
put_tree_site "$release/candidate.conf"
if ! nginx -t || ! systemctl reload nginx; then
  if ! put_tree_site "$release/rollback.conf" || ! nginx -t || ! systemctl reload nginx; then
    echo '回退未验证，保持 DNS 未切流并检查 Nginx 状态' >&2
    exit 2
  fi
  echo '已重载本站回退配置'
  exit 1
fi
```

验收未完成时，将新域名的访问限制为验收来源，或保持公开 DNS 未切流。在 ECS 本机以正式 Host 和 SNI 通过 Nginx 访问。CSS 和首页应为 200，未携带管理员令牌请求诊断接口应为 404。证书校验要保持开启。

```bash
for path in / /style.css /api/admin/mail; do
  expected=200
  [[ "$path" != '/api/admin/mail' ]] || expected=404
  if metrics=$(curl --proto '=https' --resolve tree.mumao.cc:443:127.0.0.1 --connect-timeout 8 --max-time 35 \
    -sS -o /dev/null -w '%{http_code} tls=%{time_appconnect} ttfb=%{time_starttransfer} total=%{time_total}' \
    "https://tree.mumao.cc$path") && [[ "${metrics%% *}" == "$expected" ]]; then
    printf '%s status=%s\n' "$path" "$metrics"
  else
    printf '本站验收失败：%s；结果 %s，预期 %s\n' "$path" "$metrics" "$expected" >&2
    put_tree_site "$release/rollback.conf" && nginx -t && systemctl reload nginx || { echo '回退失败，需检查 Nginx 状态' >&2; exit 2; }
    exit 1
  fi
done
```

**单站回滚或紧急关闭。** 在上述 root 会话中运行下面的一个分支。若是新会话，先设置 `site=/etc/nginx/conf.d/tree.mumao.cc.conf`、`release` 为发布时记录的目录，再定义上面的 `put_tree_site` 函数。首次回滚使用的 `rollback.conf` 本身就是维护站。需要停发邮件或停止 Worker 数据修改时，还须独立处理 Worker 版本和 Cron。

```bash
# 常规回滚，恢复这个 tree 站发布前的配置
put_tree_site "$release/rollback.conf" && nginx -t && systemctl reload nginx
# 紧急关闭——若需要保持该域名返回 503，改为执行本行
# put_tree_site "$release/maintenance.conf" && nginx -t && systemctl reload nginx
```

## 8. DNS、邮件、浏览器和正式开放

1. 通过上游拒绝检查和 ECS 本机正向检查后，在**阿里云 DNS 的 mumao.cc 区域**核对或新增 `tree` 的 A 记录，指向该 ECS 公网 IPv4。已有记录先保存值、TTL 和回滚方案。IPv6 监听、证书及路由独立通过验收后才发布 AAAA。保留 `senory.cn` 在 Cloudflare 的权威 DNS、已有 Custom Domain 及 `mumao.cc` 主站配置。
2. 从 ECS 外部和实际校园网检查 `tree.mumao.cc` 的 DNS、HTTPS、首页和静态请求，再独立请求 `origin-tree.senory.cn` 验证拒绝。记录地区、时间、状态码、TTFB 和总时长。不要把主人链接、退订链接或私人页内容存进工单。

```powershell
. {
    Resolve-DnsName tree.mumao.cc -Type A
    Resolve-DnsName origin-tree.senory.cn -Type A
    foreach ($uri in 'https://tree.mumao.cc/','https://tree.mumao.cc/style.css','https://origin-tree.senory.cn/style.css') {
        $expected = if (([uri]$uri).Host -eq 'tree.mumao.cc') { '200' } else { '403' }
        $metrics = Invoke-TreeChecked curl.exe --proto '=https' --connect-timeout 8 --max-time 35 -sS -o NUL -w '%{http_code} tls=%{time_appconnect} ttfb=%{time_starttransfer} total=%{time_total}' $uri
        "$uri status=$metrics"
        if (($metrics -split ' ')[0] -ne $expected) { throw "状态不符，预期 $expected，请暂停开放。" }
    }
}
```

3. 在受控终端检查诊断。观察队列积压、已预占、已受理、失败及不确定结果、额度和后台维护。结果不确定时，先在 DirectMail 对账。避免人工整批重发。生产故障使用支持的开关 `STOP_NEW_TREES`、`STOP_NEW_MESSAGES`、`STOP_NOTIFICATIONS` 独立抑制对应业务；普通读信不依赖邮件。更改必须进入批准的 Worker 配置和版本。

```powershell
. {
    $adminToken = Read-Host '管理令牌' -AsSecureString
    try {
        $summary = Invoke-RestMethod 'https://tree.mumao.cc/api/admin/mail' -Authentication Bearer -Token $adminToken
        $summary | Select-Object now,config,maintenance,byStatus,quota,recent
        $cases = Invoke-RestMethod 'https://tree.mumao.cc/api/admin/reports' -Authentication Bearer -Token $adminToken
        $cases.reports | Select-Object id,category,created_at
    } finally {
        Remove-Variable adminToken,summary,cases -ErrorAction SilentlyContinue
    }
}
```

4. 获得真实投递授权后，只使用本人同意的测试收件地址。验证选填邮箱建树、必要验证码、确认信、独立通知开关、首封后 30 分钟合并提醒、退订和解绑。区分 DirectMail 受理、服务商投递记录和实际收件箱/垃圾箱。正式拆信邮件只能在北京时间 2026-12-24 20:00 到达后验收。邮件入口必须使用公开域名，确认信的主人链接仅交给已验证地址。
5. 在普通桌面浏览器、iOS 微信和 Android 微信验收。保存主人链接，用另一窗口打开公开链接、匿名或署名挂球、输入长文本、遮挡键盘后返回、切换页面并恢复、弱网重试。检查剪贴板失败可选择文本、海报可长按保存、扫码回到公开树、设置与解绑，正式解锁后再验 TXT 和多页私人 PNG。微信右上角菜单的实际卡片样式以客户端为准。
6. 保存验收记录，确认正式页脚实际展示、其余合规事项、投诉响应、备份和保留安排后开放。部署失败、异常邮件或回源问题，先保持树站维护；按本手册分别决定站点、Worker 版本、Cron 及 D1 的恢复措施。

[Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/) · [邮件可靠性](docs/mail-reliability.md) · [Phase A 状态](docs/phase-a-status.md)
