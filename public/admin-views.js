export const sections = {
  overview: "运营总览", trees: "圣诞树管理", messages: "来信管理", reports: "举报处理",
  mail: "邮件监控", settings: "系统设置", audit: "审计日志",
};

export const operations = {
  trees: { label: "创建圣诞树", detail: "控制访客能否种下新树。现有圣诞树仍可访问。" },
  messages: { label: "提交新来信", detail: "控制访客能否在树上挂新留言。" },
  notifications: { label: "通知邮件", detail: "控制通知邮件的发送。验证码仍可发送，已在发送途中的邮件可能送达。" },
};

const actionLabels = {
  login: "登录后台", logout: "退出登录", delete_tree: "删除圣诞树",
  delete_message: "删除来信", resolve_report: "处理举报",
};
for (const [key, value] of Object.entries(operations)) {
  actionLabels["pause_" + key] = "暂停" + value.label;
  actionLabels["resume_" + key] = "恢复" + value.label;
}

const categories = {
  illegal: "违法违规内容", harassment: "骚扰、辱骂、威胁", privacy: "侵犯隐私",
  contact: "删除数据或隐私问题", other: "其他",
};
const statusNames = {
  pending: "等待发送", leased: "已领取", sending: "发送中", sent: "已发送",
  skipped: "已跳过", failed: "发送失败", uncertain: "结果未知", cancelled: "已取消",
};
const mailKinds = { christmas: "平安夜拆信邮件", digest: "新来信摘要" };
const chartSeries = [["trees","新树"], ["messages","新来信"], ["views","公开页面请求"]];

export function element(tag, className = "", text = "") {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== "") node.textContent = text;
  return node;
}
export function button(text, className, callback) {
  const node = element("button", className, text);
  node.type = "button";
  node.addEventListener("click", callback);
  return node;
}
const numbers = new Intl.NumberFormat("zh-CN");
const dates = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
function number(value) {
  return value == null ? "暂无记录" : numbers.format(value);
}
function date(value, empty = "暂无记录") {
  if (value == null || value === "") return empty;
  const time = new Date(value);
  return Number.isFinite(time.valueOf()) ? dates.format(time) : empty;
}
function stamp(value) { return element("span", "date", date(value)); }
function pill(label, style = "") { return element("span", "pill " + style, label); }
function stateMessage(label) {
  const node = element("div", "state", label);
  node.setAttribute("role", "status");
  return node;
}
function cell(title, detail = "", id = false) {
  const wrap = element("div");
  wrap.append(element("span", "cell-title", title));
  if (detail) wrap.append(element("span", "sub" + (id ? " id" : ""), detail));
  return wrap;
}
function panel(title, caption) {
  const section = element("section", "panel");
  const head = element("div", "panel-head");
  head.append(element("h2", "", title));
  if (caption) head.append(element("span", "hint", caption));
  section.append(head);
  return section;
}
function stat(label, value, detail, accent = false) {
  const card = element("div", accent ? "stat attention" : "stat");
  card.append(element("span", "", label), element("strong", "", number(value)));
  if (detail) card.append(element("small", "", detail));
  return card;
}
function table(headers, rows, label, options = {}) {
  if (!rows.length) return stateMessage(options.empty || "暂无记录");
  const wrap = element("div", "scroll");
  wrap.tabIndex = 0;
  wrap.setAttribute("role","region");
  wrap.setAttribute("aria-label", label + "，可横向滚动");
  const grid = element("table", options.wide ? "list-table" : "");
  grid.setAttribute("aria-label", label);
  const head = grid.createTHead().insertRow();
  for (const title of headers) {
    const th = element("th", "", title);
    th.scope = "col";
    head.append(th);
  }
  const body = grid.createTBody();
  for (const [index, cells] of rows.entries()) {
    const row = body.insertRow();
    if (options.ids) row.dataset.rowId = options.ids[index];
    for (const value of cells) row.insertCell().append(value ?? "—");
  }
  wrap.append(grid);
  return wrap;
}
function infoList(rows) {
  const dl = element("dl");
  for (const [key, value] of rows) dl.append(element("dt", "", key), element("dd", "", value));
  return dl;
}

function svgPart(name, attributes, content) {
  const part = document.createElementNS("http://www.w3.org/2000/svg", name);
  for (const [key, value] of Object.entries(attributes)) part.setAttribute(key, value);
  if (content != null) part.textContent = content;
  return part;
}
function trendChart(days) {
  const trend = panel("近七天趋势", "北京时间");
  const legend = element("div", "legend");
  for (const [key, label] of chartSeries) {
    const item = element("span");
    item.append(element("i", "series-" + key), label);
    legend.append(item);
  }
  const svg = svgPart("svg", { viewBox: "0 0 700 194", class: "trend-chart", "aria-hidden": "true" });
  const max = Math.max(1, ...days.flatMap(day => chartSeries.map(([key]) => day[key] || 0)));
  const half = Math.ceil(max / 2);
  const scale = max > 1 ? half * 2 : 1;
  const left = 96, width = 594, baseline = 146, height = 125;
  for (const value of scale === 1 ? [0, 1] : [0, half, scale]) {
    const y = baseline - value / scale * height;
    svg.append(svgPart("line", { x1: left, x2: 695, y1: y, y2: y, class: "chart-grid" }),
      svgPart("text", { x: left - 7, y: y + 4, "text-anchor": "end", class: "chart-label" }, number(value)));
  }
  for (const [index, day] of days.entries()) {
    const x = left + width * (index + .5) / days.length;
    for (const [seriesIndex, [key]] of chartSeries.entries()) {
      const value = day[key];
      if (value == null || value <= 0) continue;
      const h = Math.max(1, value / scale * height);
      svg.append(svgPart("rect", { x: x - 20 + 14 * seriesIndex, y: baseline - h, width: 12, height: h, rx: 2, class: "series-" + key }));
    }
    svg.append(svgPart("text", { x, y: 179, "text-anchor": "middle", class: "chart-label" }, day.day.slice(5).replace("-", "/")));
  }
  const chartWrap = element("div", "scroll");
  chartWrap.append(svg);
  const details = element("details", "trend-detail");
  details.append(element("summary", "", "查看每日数据"), table(["日期", ...chartSeries.map(([, label]) => label)],
    days.map(day => [day.day, ...chartSeries.map(([key]) => number(day[key]))]), "每日趋势数据"));
  trend.append(legend, chartWrap, element("p", "hint", "公开页面请求含刷新，每天统计至 20,000 次。启用前的日期显示为暂无记录。"), details);
  return trend;
}
export function overview(data) {
  const stats = element("div","stats overview-stats");
  stats.append(stat("圣诞树总数", data.trees, "今日新增 " + number(data.todayTrees)),
    stat("来信总数", data.messages, "今日新增 " + number(data.todayMessages)),
    stat("待处理举报", data.openReports, "", data.openReports > 0),
    stat("今日公开页面请求", data.todayViews, data.todayViews >= 20000 ? "已达统计上限" : ""), stat("今日邮件受理", data.todaySent, "服务商已接受"));
  return [stats, trendChart(data.trend)];
}

const columns = {
  trees: ["圣诞树 / ID", "来信数", "邮箱验证", "通知", "创建时间", "操作"],
  messages: ["来信 / ID", "所属圣诞树", "字数", "关联举报", "创建时间", "操作"],
  reports: ["举报 / 类型", "关联对象", "举报说明", "状态及备注", "提交时间", "操作"],
  audit: ["时间", "操作者", "操作", "对象", "记录 ID"],
};
const listTitles = { trees: "圣诞树列表", messages: "来信列表", reports: "举报列表", audit: "操作记录" };

export function list(view, data, callbacks) {
  const wrap = panel(listTitles[view], "时间均为北京时间");
  function rowButton(label, action, item, risky = false) {
    const btn = button(label, "table-btn" + (risky ? " risky" : ""), () => callbacks.action(action, item));
    btn.dataset.action = action;
    btn.setAttribute("aria-label", label + " " + item.id);
    return btn;
  }
  const rows = data.items.map(item => {
    if (view === "trees") return [
      cell(item.name, item.id, true), number(item.message_count),
      pill(item.verified ? "已验证" : "未验证", item.verified ? "good" : ""),
      cell("拆信邮件" + (item.notify ? "开" : "关"), "来信摘要" + (item.notify_realtime ? "开" : "关")),
      stamp(item.created_at), rowButton("删除", "delete-tree", item, true),
    ];
    if (view === "messages") return [
      cell(item.anonymous ? "匿名朋友" : item.author, "#" + item.id, true),
      cell(item.tree_name, item.tree_id, true), number(item.chars), number(item.report_count),
      stamp(item.created_at), rowButton("删除", "delete-message", item, true),
    ];
    if (view === "audit") return [stamp(item.created_at), item.actor, actionLabels[item.action] || item.action || "未知操作",
      operations[item.target]?.label || item.target || "—", item.id];
    const context = element("div");
    if (item.tree_id) context.append(cell(item.tree_name || "圣诞树", item.tree_id, true));
    if (item.message_id) context.append(element("span", "sub", "来信 #" + item.message_id + (item.message_author ? " · " + item.message_author : "")));
    if (!context.childNodes.length) context.textContent = "无关联对象";
    const status = element("div");
    const resolved = item.status === "resolved";
    status.append(pill(resolved ? "已处理" : "待处理", resolved ? "good" : "warn"));
    if (resolved && item.handled_at) status.append(element("span", "sub", date(item.handled_at)));
    if (item.note) status.append(element("span", "sub body-text", item.note));
    return [cell("#" + item.id, categories[item.category] || item.category), context,
      element("div", "body-text", item.detail || "暂无说明"), status, stamp(item.created_at),
      resolved ? "—" : rowButton("处理举报", "resolve-report", item)];
  });
  wrap.append(table(columns[view], rows, listTitles[view], {
    ids: data.items.map(item => item.id), wide: true, empty: view === "audit" ? "暂无操作记录" : "暂无符合条件的记录",
  }));
  const pagination = element("div", "pager");
  const prev = button("上一页", "btn secondary", () => callbacks.page(data.page - 1));
  prev.id = "page-prev";
  prev.disabled = data.page === 1;
  const next = button("下一页", "btn secondary", () => callbacks.page(data.page + 1));
  next.id = "page-next";
  next.disabled = !data.hasMore;
  pagination.append(element("span", "", "第 " + data.page + " 页 · 本页 " + data.items.length + " 条"), prev, next);
  wrap.append(pagination);
  return [wrap];
}

export function mail(data) {
  const config = data.config;
  const summary = element("div","stats");
  const day = new Date(data.now + 8 * 3600000).toISOString().slice(0, 10);
  const today = data.quota.find(row => row.day === day);
  const used = today ? today.sent + today.uncertain + today.reserved : 0;
  const remaining = today?.blocked ? 0 : Math.max(0, config.dailyLimit - used);
  summary.append(stat("今日站内剩余额度", remaining, today?.blocked ? "服务商已阻断" : "包含拆信预留", remaining === 0),
    stat("每日站内上限", config.dailyLimit), stat("拆信邮件预留额度", config.digestReserve),
    stat("每批任务上限", config.maxJobs, "每批最多查询 " + number(config.queryBudget) + " 次"));
  const usage = panel("每日额度", "最近 7 个有记录的日期 · 北京时间");
  usage.append(element("p","hint","站内额度扣除预占、已受理和结果未知的邮件。阿里云账户的实际额度以 DirectMail 为准，受理不代表收件人已收到。"),
    table(["日期","预占","已受理","结果未知","额度状态"], data.quota.map(row => [
    row.day, number(row.reserved), number(row.sent), number(row.uncertain), pill(row.blocked ? "已阻断" : "正常", row.blocked ? "warn" : "good"),
  ]), "每日额度", { empty: "暂无额度记录" }));
  const queue = panel("队列分布");
  queue.append(table(["邮件类型","任务状态","任务数"], data.byStatus.map(row => [
    mailKinds[row.kind] || row.kind, statusNames[row.status] || row.status, number(row.n),
  ]), "邮件队列分布", { empty: "邮件队列暂无任务" }));
  const jobs = panel("最近待发及异常任务","按更新时间排序，最多 30 条");
  jobs.append(table(["任务 ID","邮件类型","状态","尝试次数","最近错误","可执行时间","更新时间"],
    data.recent.map(row => [row.id, mailKinds[row.kind] || row.kind, statusNames[row.status] || row.status, number(row.attempts),
      row.last_error || "—", stamp(row.not_before), stamp(row.updated_at)]), "最近邮件任务", { wide: true }));
  const maintenance = panel("后台维护");
  maintenance.append(infoList([["待补算历史字数", number(data.maintenance.legacy_lengths)],
    ["待处理摘要树数", number(data.maintenance.digest_trees)],
    ["最早待入队时间", date(data.maintenance.oldest_unqueued_at)], ["查询时间", date(data.now)]]));
  return [summary, usage, queue, jobs, maintenance];
}

export function settings(data, edit) {
  const controls = panel("活动开关");
  for (const [key, operation] of Object.entries(operations)) {
    const row = element("div", "setting");
    const desc = element("div");
    const paused = data.paused[key], forced = data.forced[key];
    desc.append(element("strong", "", operation.label),
      pill(forced ? "部署配置已停用" : paused ? "已暂停" : "开放中", forced || paused ? "warn" : "good"),
      element("p", "hint", operation.detail));
    const toggle = button((paused ? "恢复" : "暂停") + operation.label, "btn secondary", () => edit(key, data));
    toggle.dataset.setting = key;
    if (forced) {
      toggle.disabled = true;
      desc.append(element("p","hint","部署配置优先，当前无法在后台开放此项。"));
    }
    row.append(desc, toggle);
    controls.append(row);
  }
  const status = panel("运行信息", "北京时间，Cron 表达式使用 UTC");
  status.append(infoList([
    ["正式站点", data.site || "未配置"], ["服务器时间", date(data.now)], ["正式拆信时间", date(data.unlockAt)],
    ["最近完成的定时任务", date(data.lastCron)], ["预期 Cron 计划", data.schedules?.join("、") || "未配置"],
    ["自动清除", data.purgeEnabled ? "已启用" : "未启用"], ["清除时间", date(data.purgeAt, "未设置")],
    ["设置版本", String(data.version)],
  ]));
  return [controls, status];
}
