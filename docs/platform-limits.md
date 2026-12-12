# 平台额度、发信费用与备案展示

核对日期为 2026 年 12 月 11 日。下表按 Cloudflare Workers Free 计划准备。生产账户的计划、同账户其他 Worker 的用量和阿里云余额需要运营者在开放前核实。

## Workers 与 D1

| 官方限制 | 本项目的用法 |
|---|---|
| Workers 每账户每日 100,000 个请求，UTC 00:00 重置 | 生产配置使所有路径先执行 Worker，静态资源同样需要入口鉴权。估算用量时计入 HTML、脚本、图片、API 和页面可见时的轮询。 |
| HTTP 和 Cron 每次调用各 10 ms CPU，128 MB 内存。Cron 的墙钟时间上限为 15 分钟 | 数据库和网络等待不计入 CPU 时间。模板拼装、编码、验签及 JSON 处理使用 CPU。平安夜实际 CPU 分布须从 Workers 指标读取。 |
| 每次调用最多 50 个外部子请求；每次请求同时建立的出站连接最多 6 个 | 每次实际向 DirectMail 交接一封邮件调用一次 HTTPS 接口。拒绝、超时和不确定结果仍可能消耗请求次数。 |
| 免费账户最多配置 5 个 Cron Triggers，表达式使用 UTC | 本项目使用 2 个，分别负责常规轮询和平安夜加密调度。修改触发器可能需要数分钟传播，通过控制台 Cron Events 确认生产触发时间。 |
| D1 每次 Worker 调用最多 50 次查询，每库最多 500 MB，每账户合计 5 GB | D1 在这个次数限制下将一次 `batch()` 计为一次调用。应用预算会把批内 SQL 各算一次，保持余量。 |
| D1 免费用量每日 5,000,000 行读取、100,000 行写入 | 行读写与 SQL 语句数量分别计量。过滤扫描的行、索引写入、触发器和批量更新都可能放大实际用量。以 D1 的 `rows_read`、`rows_written` 和控制台用量验收。 |

来源：[Workers 限制](https://developers.cloudflare.com/workers/platform/limits/) · [Workers 计费](https://developers.cloudflare.com/workers/platform/pricing/) · [静态资源路由](https://developers.cloudflare.com/workers/static-assets/routing/worker-script/) · [Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/) · [D1 限制](https://developers.cloudflare.com/d1/platform/limits/) · [D1 计费](https://developers.cloudflare.com/d1/platform/pricing/)

生产默认 `MAIL_BATCH=5`，每次调用还受 SQL 预算约束。五棵树各一条来信的 Miniflare 测量中，首个批次发现五个任务并成功发送一个，执行 11 条 SQL，读取 83 行、写入 62 行。下一批处理其余四个任务，执行 32 条 SQL，读取 237 行、写入 100 行。拆信任务扫描另占两条 SQL。实际开支随树上留言量、索引、积压和任务结果变化。通过管理员诊断页观察任务状态、积压、限额和错误分类；通过平台指标观察 CPU 及账户日用量。[邮件测量与重试策略](mail-reliability.md)

## DirectMail

阿里云公布的免费额度为每个主账户累计 2,000 封，其中每天最多免费 200 封；同账户其他应用的发信也会占用额度。进入服务商系统后，即使最终未送达也可能计费。资源包有到期时间和剩余量，超出免费或预付额度可能转按量收费。[阿里云计费方式](https://help.aliyun.com/zh/direct-mail/billing-methods)

上线前由运营者记录核对日期、主账户剩余免费总量、当日剩余免费量、杭州区域实际日发送上限、其他应用的预计占用及允许的费用。再据此确定 `DAILY_MAIL_LIMIT` 和拆信保留份额。生产未配置正额度时不发邮件。不允许产生费用时，须使开放期间可能发送的合计封数处于账户可用免费总量内，持续对账并在余额不足时关停发信。应用日限额只约束本项目当日额度，无法知道账户中其他应用的用量。原先的 180 未经账户确认。

SingleSendMail 官方文档对 URL 传参给出的正文上限约 80 KB；约 8 MB 的说明针对指定升级版 SDK 使用 Body 参数。本项目以 Web Crypto 签名并构造 HTTPS RPC，无需 SDK。正式拆信模板对编码后的 HTML 和纯文本合计采用 60,000 字节预算，为其他 RPC 字段留空间。超预算或遇到大量来信时，邮件提供七天有效的只读分页入口。真实邮件验收须分别确认 API 受理、投递状态和收件箱显示。[SingleSendMail 参数](https://help.aliyun.com/zh/direct-mail/api-dm-2015-11-23-singlesendmail) · [阿里云产品限制](https://help.aliyun.com/zh/direct-mail/product-overview/limits)

## 网站备案和公安联网备案

《非经营性互联网信息服务备案管理办法》要求服务提供者在网站主页底部标明备案编号并链接备案管理系统。阿里云的备案指南明确区分地区：广东备案的网站底部悬挂**主体备案号**。本项目给定的网站备案号为 **粤ICP备2026191714号-1**，主体备案号为 **粤ICP备2026191714号**。页脚按广东口径使用后者，前者用于运营者核对实际网站记录。`tree.mumao.cc` 已由本人确认在备案覆盖范围内（2026-12-11），已加入 `BEIAN_HOSTS`。[国务院公报原文](https://www.gov.cn/gongbao/content/2005/content_93018.htm) · [工信部备案查询](https://beian.miit.gov.cn/) · [阿里云添加 ICP 备案号和版权处理](https://help.aliyun.com/zh/icp-filing/basic-icp-service/the-icp-record-post-processing-1)

公安联网备案号为 **粤公网安备44010602017996号**。运营者应登录全国互联网安全管理服务平台，核对“已备案网站”详情，取得匹配的编号、展示代码和官方图标，并将图标保存到 `public/img/gongan-beian.png`（已于 2026-12-11 由本人提供并加入仓库）。缺少图标时页脚可显示文字；上线验收仍需对照平台生成的展示要求。公开查询入口与项目提供的号码相对应，实际登记范围尚待本人登录确认。[公安联网备案查询](https://beian.mps.gov.cn/#/query/webSearch?code=44010602017996) · [阿里云公安联网备案指南](https://help.aliyun.com/zh/icp-filing/basic-icp-service/the-public-security-network-for-record-and-cancellation)

**开放前由运营者确认**

- 核对 `tree.mumao.cc` 是否处于已备案域名、网站名称、主体和实际接入服务范围内。向接入商说明 ECS 反向代理、Workers 处理、D1 存储和杭州 DirectMail 的完整链路。
- 向接入商、主管部门或有资质的专业人士核实个人网站接受留言、匿名互动、内容治理、身份核验、未成年人使用等适用要求。
- 向属地公安机关核实已登记的网络接入、服务器、服务内容和交互功能是否需变更或办理其他手续。
- 核实 Cloudflare 数据处理地点、个人信息出境告知和单独同意等适用条件，确认运营者联系方式、保留期限、备份销毁和投诉处理安排。上述事项如影响开放条件，应在上线前解决。[广东省通信管理局](https://gdca.miit.gov.cn/) · [全国互联网安全管理服务平台](https://beian.mps.gov.cn/)
