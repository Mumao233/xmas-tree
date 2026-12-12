# Phase B 接口契约

Phase A 保留原生 JS、SVG、Canvas、样式和邮件模板。视觉开发可修改页面呈现和模板；时间、身份、授权、字数、限额、投递等判断均来自 Worker。固定拆信时刻为 `2026-12-24T12:00:00Z`，JSON 时间戳使用 Unix 毫秒。

## 页面与数据来源

| 路由 | 作用与可见内容 |
|---|---|
| / | 建树；成功后展示一次完整主人链接，以及单独的公开分享链接。 |
| /t/:id | 公开树、球样式与公开署名。服务端 HTML 的 canonical、OG、Twitter Card 只使用树名、固定介绍、现有插画衍生的静态封面及 SITE_URL。 |
| /t/:id#k=… | 同一页面的主人入口。片段供客户端读取；主人专属数据由授权 API 加载。保存或提示手动保存后清理片段，后续请求以 Bearer 传递。 |
| /u/:id?s=… | 退订确认页。打开页面没有副作用，点击确认后 POST。签名绑定树和邮箱版本。 |
| /mail-view/:id#v=… | 邮件授权的只读分页页。摘要只读元数据，拆信 scope 只在正式时间后读正文，换绑、解绑、过期或权限失效时返回拒绝。 |
| /privacy、/terms、/report | 隐私、使用须知、联系与投诉。页脚由 Worker 注入。备案图标为 public/img/gongan-beian.png（官方图标，36×40，本人于 2026-12-11 提供），按实际存在情况加载。 |

页面 head 的 `meta[name="site-url"]` 给出公开站点来源。SSR 封面为 `/img/share-cover.png`，源自当前 public/art.js，不含树与用户专属信息。后台页、公开树的共享 HTML 和 JSON 都不得从缓存中复用私人状态。

## 树与来信 API

下表路径前缀为 `/api`。写入使用 JSON；浏览器发送 Origin 时必须匹配 SITE_URL。主人请求带 `Authorization: Bearer <主人 key>`。公开页面、海报数据、日志、监控和错误提示不能携带此 key。

| 方法及路径 | 输入 | 成功响应和前端动作 |
|---|---|---|
| POST /trees | name，选填 email、christmas、realtime | `{id,key,unlockAt,verification}`。verification 为 null 或带 sent 和投递状态的对象；树已成功时保存两个链接，发码失败允许重试。 |
| GET /trees/:id | 无需认证 | `{id,name,count,ornaments:[{id,author,style}],now,unlockAt,unlocked}`。封数按记录计数，同名分别保留。 |
| POST /trees/:id/messages | author、anonymous、content、style、requestId | `{id,author,style,anonymous,duplicate?}`。同一草稿因网络失败重试时复用同一请求 ID，改正文或主动发送另一封时生成新 ID。 |
| GET /trees/:id/owner | 主人；可用 ?since=revision | `{id,name,now,unlockAt,unlocked,revision,bodyPaged,count,totalChars,email,letters}`。letters 每项为 `{id,author,anonymous,style,chars,created_at}`。解锁且最多 25 封时另带 content。相同修订只回 `{unchanged:true,revision,now,unlockAt,unlocked}`。 |
| GET /trees/:id/letters/:mid | 主人且已解锁，mid 须属于此树 | `{letter:{id,author,anonymous,style,chars,created_at,content}}`。bodyPaged 时逐封读取，可重试。 |
| GET /trees/:id/messages | 兼容旧主人客户端，已解锁 | `{locked:false,messages:[{id,author,content,style,created_at}]}`；后端分批从 D1 取出并流式组成原 JSON，客户端仍收到完整列表。 |
| GET /trees/:id/export | 主人且已解锁；after 默认为 0，后续带 through=snapshot | `{tree:{id,name},messages,snapshot,nextCursor,locked:false}`。每页最多 25 封，消息含完整正文、anonymous、char_count、created_at。nextCursor=null 时结束。快照上界排除中途新增留言，删除仍生效。 |
| POST /trees/:id/delete | 主人；confirm 为树名 | `{ok:true}`。清理本机主人状态。 |
| POST /trees/:id/mail-view?after=0 | 专用邮件 Bearer、{} | `{name,scope,letters,next}`；服务端在同一查询中检查邮箱版本和授权。该 token 无法管理、删树或调用主人导出。 |

**表单与刷新。** 名称最多 12 个字素且 256 个 UTF-16 单元。正文统一按 public/text.js 的 Unicode 字素算法计数，标准化换行，清除控制字符，保留空格；纯空白拒绝。上限 1,000 字素、16,384 个 UTF-16 单元、单请求 64 KiB。字数提示不可静默截断。样式编号 0–5 对应红、金、蓝、粉、绿、紫，public/art.js 的 STYLES 定义色值。位置使用 computeSlots 和 slotFor，保留远端已合并的彩灯挂点和缩放。

客户端用 now 与 unlockAt 校准倒计时，到点重新向服务器请求。可见时通常每 60 秒一次，10 分钟无变化改为 180 秒，网络错误指数退避至 15 分钟；页面隐藏/退出清理，恢复时按需刷新。出现未授权、空树、加载、超长输入、额度、重试、手动复制和长按保存状态时均要有对应操作与可读提示。

## 邮箱与运营 API

| 方法及路径 | 请求与结果 |
|---|---|
| POST /trees/:id/email/start | 主人；email、christmas、realtime。创建新挑战，待验证邮箱不会继承主人权限或替换当前已验证地址。 |
| POST /trees/:id/email/verify | 主人；code 为六位数字。返回 verified、脱敏 email、createdMail。验证码有效 10 分钟，重发冷却 60 秒、最多错 5 次。 |
| POST /trees/:id/email/confirmation | 主人；{}。已验证邮箱可每 10 分钟重发确认邮件。sent 表示受理，uncertain 显示结果未知。 |
| POST /trees/:id/settings | 主人；christmas / realtime 至少一项布尔值。主人视图的 email 提供 address、verified、christmas、realtime、pending。 |
| POST /trees/:id/email/remove | 主人；{}。解除绑定，撤销挑战和旧版本资格。本人已收到的邮件或外发中的请求可能保留。 |
| POST /unsubscribe | tree、sig。只关闭来信摘要；重新启用在主人设置完成。 |
| POST /reports | category、detail，选填 tree、message、contact。detail 最多 500 字、contact 最多 100 字。返回 ok。 |
| GET /admin/reports、POST /admin/reports/:id/resolve | ADMIN_TOKEN Bearer；列表默认未处理，可 ?status=all，处理备注 note 最多 200 字。 |
| POST /admin/messages/:id/delete、POST /admin/trees/:id/delete | 管理员处置，经授权后删除目标并处理相关举报关联。 |
| GET /admin/mail | 汇总 byStatus、quota、recent、maintenance、now、config；不展示消息原文与收件地址。 |

常见错误沿用 HTTP 状态及 JSON `{error,...}`。400 修正输入，403 权限失效或来源错误，404 对象不存在或管理入口未授权，409 刷新绑定状态/树已满，410 此项写入已关闭，413 超过字节数，415 请求格式错误，423 未到拆信时间，429 等待（部分响应含 retryAfter 秒），502/503 显示服务暂不可用并保留已有业务结果。网络失败、WebView 复制失败均需保留当前输入或可手动操作的替代入口。

## 状态与模板

| 对象 | 转换与权限 |
|---|---|
| 圣诞树 | 建树成功即有主人和公开入口。暂停建树、暂停挂球、暂停非必要通知各自独立。主人或经鉴权管理员可删除。 |
| 邮箱 | 无已验证地址或保留原地址 → 待验证 → 验证成功原子换绑并按选择开启通知。解绑撤销当前绑定与挑战；并发请求遵守版本和挑战 ID。 |
| 主人授权 | 随机高熵 key 由本人保管，数据库仅存哈希。创建确认信只使用当前经授权请求里的 key；后台摘要和拆信使用独立限时只读签名。 |
| 来信/拆信 | 一次有效请求产生一条记录与事务性待通知标记。解锁前只读元数据，解锁时刻之后由服务端逐次鉴权。 |
| 邮件任务 | pending → leased → sending → sent / failed / uncertain / skipped 或重新排期。额度账本和任务状态的区别见 [邮件可靠性](mail-reliability.md)。 |
| 保留/清理 | 预计保留日和永久清理开关分开。手动删树删除生产记录；备份、Time Travel、服务商日志和已投递邮件有不同生命周期。 |

- public/app.js、public/index.html、public/style.css、public/art.js 是现有页面、组件和美术入口。public/share.js 按需加载二维码与画布，输入只取可信 origin、treeId、treeName、variant、公开球款。生成物提供 PNG 预览、下载和长按保存。
- public/private-export.js 输入为树名和已授权 fetchPage(after,snapshot)；文本用 UTF-8 BOM，长图逐段生成，按页释放画布和对象 URL。不得送第三方图像服务。
- src/lib/templates.js 的 verifyMail 接收 code；createdMail 接收 treeName、shareUrl、ownerUrl、两项通知选择；digestMail 接收元数据 letters、总数、字数、只读链接和退订链接；christmasMail 接收已解锁 messages、总数、限时链接；reportNoticeMail 接收举报定位信息。输出 subject、html、text、tag，模板统一转义。Phase B 只改呈现与文案。
- Phase B 负责树材质/光照/装饰、氛围动效、海报与邮件最终版式、拆信仪式及私人长图美术。保留现有页面状态、焦点管理、字符规则、授权和网络异常恢复。
