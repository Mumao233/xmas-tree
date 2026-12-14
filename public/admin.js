import { countChars, normalizeText } from "/text.js";
import { sections, operations, element, button, overview, list, mail, settings } from "/admin-views.js";

const $ = id => document.getElementById(id);
const root = "/api/admin/console/";
const paged = new Set(["trees", "messages", "reports", "audit"]);
const credentialsExpired = "管理会话已过期，请重新登录。";
let session = null;
let loginGeneration = 0;
let expiryTimer = null;
let noticeTimer = null;
let activeRequest = null;
let view = "overview";
let page = 1;
let filters = {};
let dialogAction = null;
let submitting = false;

const iconPaths = {
  overview: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  trees: "M12 2 6 10h3l-5 7h16l-5-7h3z M12 17v5",
  messages: "M3 5h18v14H3z M3 6l9 7 9-7",
  reports: "M5 21V3 M5 4c5-4 9 4 15 0v10c-6 4-10-4-15 0",
  mail: "M3 9l4-5h10l4 5v10H3z M3 12h5l2 3h4l2-3h5",
  settings: "M4 6h7m4 0h5 M4 12h2m4 0h10 M4 18h10m4 0h2 M11 4v4m-5 2v4m8 2v4",
  audit: "M5 3h14v18H5z M9 8h6 M9 12h6 M9 16h4",
  refresh: "M20 4v5h-5 M20 9a8 8 0 1 0 0 6",
};
function icon(name) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  for (const [key, value] of Object.entries({
    viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.6",
    "stroke-linecap": "round", "stroke-linejoin": "round", class: "icon", "aria-hidden": "true",
  })) svg.setAttribute(key, value);
  const path = document.createElementNS(ns,"path");
  path.setAttribute("d", iconPaths[name]);
  svg.append(path);
  return svg;
}
function notify(message = "", error = false) {
  clearTimeout(noticeTimer);
  const note = $("notice");
  note.textContent = message;
  note.classList.toggle("error", error);
  note.hidden = !message;
  if (message) noticeTimer = setTimeout(() => { note.hidden = true; }, error ? 12000 : 6000);
}
function menu(open) {
  $("dashboard").classList.toggle("menu-open", open);
  $("menu-toggle").setAttribute("aria-expanded", String(open));
  $("menu-toggle").textContent = open ? "收起菜单" : "打开菜单";
}
function closeDialog() {
  if ($("confirm-dialog").open) $("confirm-dialog").close();
  dialogAction = null;
  submitting = false;
  $("confirm-fields").replaceChildren();
  $("confirm-error").textContent = "";
  $("confirm-description").textContent = "";
  $("confirm-title").textContent = "";
  $("confirm-submit").disabled = false;
  $("confirm-cancel").disabled = false;
}
function clearSession(message = "", error = false) {
  ++loginGeneration;
  session = null;
  clearTimeout(expiryTimer);
  activeRequest?.abort();
  activeRequest = null;
  closeDialog();
  menu(false);
  view = "overview";
  page = 1;
  filters = {};
  for (const id of ["content", "filters", "actor", "view-title", "breadcrumb-view"]) $(id).replaceChildren();
  $("content").setAttribute("aria-busy","false");
  $("dashboard").hidden = true;
  $("skip").hidden = true;
  $("login-screen").hidden = false;
  $("login-form").reset();
  $("admin-token").value = "";
  $("login-submit").disabled = false;
  document.title = "管理后台 · 平安夜圣诞树";
  notify(message, error);
}
function checkExpiry() {
  if (!session || Date.now() < session.expiresAt) return;
  clearSession(credentialsExpired, true);
  $("admin-token").focus();
}
function errorText(status, detail) {
  if (/[\u3400-\u9fff]/u.test(detail || "")) return detail;
  if (status === 429) return "操作过于频繁，请稍后再试。";
  if (status === 403 || status === 401) return "验证失败，请检查管理员令牌。";
  if (status === 404) return "未找到这项记录或接口。";
  if (status === 409) return "数据已发生变化，请刷新后重新确认。";
  if (status >= 500) return "服务暂时不可用，请稍后重试。";
  return "请求失败（HTTP " + status + "）。";
}
async function request(path, token, { body, signal, keepalive = false } = {}) {
  let response;
  try {
    response = await fetch(root + path, {
      method: body === undefined ? "GET" : "POST", mode: "same-origin", credentials: "omit",
      redirect: "error", referrerPolicy: "strict-origin", cache: "no-store", signal, keepalive,
      headers: { Authorization: "Bearer " + token, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (error) {
    if (error.name === "AbortError") throw error;
    throw new Error("连接失败，请检查网络后重试。");
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401 && session?.token === token) clearSession(credentialsExpired, true);
    const error = new Error(errorText(response.status, data?.error));
    error.status = response.status;
    throw error;
  }
  if (!data || typeof data !== "object") throw new Error("服务器返回的数据格式异常，请刷新重试。");
  return data;
}

$("login-form").addEventListener("submit", async event => {
  event.preventDefault();
  if ($("login-submit").disabled) return;
  const field = $("admin-token");
  if (!field.value.trim()) {
    notify("请输入管理员令牌。", true);
    field.focus();
    return;
  }
  const attempt = ++loginGeneration;
  $("login-submit").disabled = true;
  notify();
  const pending = request("login", field.value.trim(), { body: {} });
  field.value = "";
  try {
    const data = await pending;
    if (attempt !== loginGeneration) return;
    if (typeof data.token !== "string" || !data.token || !Number.isFinite(data.expiresAt) || data.expiresAt <= Date.now()) {
      throw new Error("未获得有效会话，请重新登录。");
    }
    session = { token: data.token, expiresAt: data.expiresAt };
    expiryTimer = setTimeout(checkExpiry, Math.max(0, data.expiresAt - Date.now()) + 5);
    $("actor").textContent = data.actor?.replace(/^session:/, "会话 ") || "管理员";
    $("login-screen").hidden = true;
    $("dashboard").hidden = false;
    $("skip").hidden = false;
    navigate("overview");
  } catch (error) {
    if (attempt !== loginGeneration) return;
    notify(error.message, true);
    field.focus();
  } finally {
    if (attempt === loginGeneration) $("login-submit").disabled = false;
  }
});

$("logout").addEventListener("click", async () => {
  if (!session) return;
  const logout = request("logout", session.token, { body: {} });
  clearSession("已退出当前页面。");
  const generation = loginGeneration;
  $("admin-token").focus();
  try {
    await logout;
    if (generation === loginGeneration) notify("已退出登录。");
  } catch (error) {
    if (generation === loginGeneration && error.status !== 401) {
      notify("本页会话已清除。服务端退出请求失败，会话将在到期后失效。", true);
    }
  }
});
// Clear sensitive UI before the browser can preserve it in its back/forward cache.
window.addEventListener("pagehide", () => {
  if (session) request("logout", session.token, { body: {}, keepalive: true }).catch(() => {});
  clearSession();
});
window.addEventListener("pageshow", checkExpiry);
document.addEventListener("visibilitychange", () => { if (!document.hidden) checkExpiry(); });

for (const [name, title] of Object.entries(sections)) {
  if (name === "mail") {
    const line = element("div", "nav-divider");
    line.setAttribute("aria-hidden","true");
    $("navigation").append(line);
  }
  const link = button(title, "nav-btn", () => navigate(name));
  link.dataset.view = name;
  link.prepend(icon(name));
  $("navigation").append(link);
}
$("refresh").prepend(icon("refresh"));
$("refresh").addEventListener("click", () => load());
$("menu-toggle").addEventListener("click", () => menu($("menu-toggle").getAttribute("aria-expanded") !== "true"));
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && $("dashboard").classList.contains("menu-open") && !$("confirm-dialog").open) {
    menu(false);
    $("menu-toggle").focus();
  }
});

function navigate(name) {
  if (!session) return;
  view = name;
  page = 1;
  filters = name === "reports" ? { status: "open" } : {};
  menu(false);
  for (const link of $("navigation").querySelectorAll("[data-view]")) {
    if (link.dataset.view === name) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  document.title = sections[name] + " · 平安夜圣诞树";
  $("view-title").textContent = sections[name];
  $("breadcrumb-view").textContent = sections[name];
  $("view-title").focus();
  renderFilters();
  load();
}
function inputField(form, id, title, placeholder, short = false) {
  const wrap = element("div", "field" + (short ? " short" : ""));
  const label = element("label","",title);
  label.htmlFor = id;
  const input = element("input");
  input.id = id;
  input.type = "search";
  input.placeholder = placeholder;
  input.maxLength = short ? 16 : 256;
  input.autocomplete = "off";
  wrap.append(label, input);
  form.append(wrap);
  return input;
}
function renderFilters() {
  const area = $("filters");
  area.replaceChildren();
  if (!["trees", "messages", "reports"].includes(view)) return;
  const form = element("form", "filters");
  form.setAttribute("aria-label", "筛选" + sections[view]);
  if (view === "reports") {
    const group = element("div", "field short");
    const label = element("label", "", "处理状态");
    label.htmlFor = "status-filter";
    const select = element("select");
    select.id = "status-filter";
    for (const [key, title] of [["open","待处理"],["resolved","已处理"],["all","全部"]]) {
      select.add(new Option(title, key));
    }
    select.value = filters.status;
    select.addEventListener("change", () => { filters = { status: select.value }; page = 1; load(); });
    form.addEventListener("submit", event => event.preventDefault());
    group.append(label, select);
    form.append(group);
  } else {
    const query = inputField(form, "search-query", "搜索", view === "trees" ? "树名或树 ID" : "署名、来信 ID 或树 ID");
    let tree;
    if (view === "messages") {
      tree = inputField(form, "tree-filter", "按所属树筛选", "完整树 ID（选填）", true);
      tree.pattern = "[A-Za-z0-9]{4,16}";
      tree.title = "树 ID 为 4 至 16 位英文字母或数字";
    }
    const submit = element("button", "btn primary", "搜索");
    submit.id = "search-submit";
    submit.type = "submit";
    const clear = button("清除筛选", "btn secondary", () => {
      form.reset();
      filters = {};
      page = 1;
      load();
      query.focus();
    });
    form.append(submit, clear);
    form.addEventListener("submit", event => {
      event.preventDefault();
      filters = { q: query.value.trim() };
      if (tree?.value.trim()) filters.tree = tree.value.trim();
      page = 1;
      load();
    });
  }
  area.append(form);
}

async function load() {
  checkExpiry();
  if (!session) return;
  activeRequest?.abort();
  const controller = new AbortController();
  activeRequest = controller;
  const params = new URLSearchParams(filters);
  if (paged.has(view)) params.set("page", String(page));
  const query = params.toString();
  const content = $("content");
  content.setAttribute("aria-busy", "true");
  content.replaceChildren(element("p", "state", "正在加载…"));
  $("refresh").disabled = true;
  try {
    const data = await request(view + (query ? "?" + query : ""), session.token, { signal: controller.signal });
    if (controller !== activeRequest) return;
    if (paged.has(view) && !data.items.length && page > 1) {
      page--;
      return load();
    }
    const callbacks = { action: showRowAction, page: value => { page = value; load(); } };
    let panels;
    if (view === "overview") panels = overview(data);
    else if (view === "mail") panels = mail(data);
    else if (view === "settings") panels = settings(data, showSetting);
    else panels = list(view, data, callbacks);
    content.replaceChildren(...panels);
  } catch (error) {
    if (controller !== activeRequest || error.name === "AbortError") return;
    const state = element("div", "state");
    state.setAttribute("role","alert");
    state.append(element("p", "", error.message), button("重新加载", "btn secondary", () => load()));
    content.replaceChildren(state);
  } finally {
    if (controller === activeRequest) {
      activeRequest = null;
      content.setAttribute("aria-busy", "false");
      $("refresh").disabled = false;
    }
  }
}

function showRowAction(action, item) {
  const id = String(item.id);
  const encoded = encodeURIComponent(id);
  if (action === "resolve-report") {
    showDialog({
      title: "处理举报 #" + id, description: "确认后，这条举报将标为已处理。",
      submit: "确认处理", path: "reports/" + encoded + "/resolve", note: true, success: "举报已标为已处理。",
    });
    return;
  }
  const tree = action === "delete-tree";
  const target = tree ? "圣诞树" : "来信";
  const description = tree
    ? "将删除「" + item.name + "」（树 ID " + id + "）及树下的所有来信，此操作无法在后台撤销。"
    : "将删除「" + (item.tree_name || item.tree_id) + "」的来信 #" + id + "，此操作无法在后台撤销。";
  showDialog({
    title: "删除" + target, description, submit: "确认删除", risky: true, typed: id,
    path: (tree ? "trees/" : "messages/") + encoded + "/delete",
    body: { confirm: id }, success: target + "已删除。",
  });
}
function showSetting(key, data) {
  const paused = !data.paused[key];
  const title = (paused ? "暂停" : "恢复") + operations[key].label;
  showDialog({
    title, description: "确认后将立即" + title + "。" + operations[key].detail,
    submit: "确认" + (paused ? "暂停" : "恢复"), risky: paused,
    path: "settings", body: { key, paused, version: data.version, confirm: key }, success: "已" + title + "。",
  });
}
function showDialog(action) {
  closeDialog();
  dialogAction = action;
  $("confirm-title").textContent = action.title;
  $("confirm-description").textContent = action.description;
  const submit = $("confirm-submit");
  submit.textContent = action.submit;
  submit.className = "btn " + (action.risky ? "danger" : "primary");
  let focus = $("confirm-cancel");
  if (action.typed !== undefined) {
    const input = element("input");
    input.id = "confirm-input";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.required = true;
    const label = element("label", "", "输入完整 ID「" + action.typed + "」以确认");
    label.htmlFor = input.id;
    input.addEventListener("input", () => { submit.disabled = input.value !== action.typed; });
    submit.disabled = true;
    $("confirm-fields").append(label, input);
    focus = input;
  } else if (action.note) {
    const input = element("textarea");
    input.id = "resolve-note";
    input.rows = 3;
    input.maxLength = 16384;
    input.setAttribute("aria-describedby","note-count");
    const label = element("label","","处理备注（选填）");
    label.htmlFor = input.id;
    const count = element("p", "hint", "0 / 200 字");
    count.id = "note-count";
    input.addEventListener("input", () => {
      const length = countChars(normalizeText(input.value));
      count.textContent = length + " / 200 字";
      submit.disabled = length > 200;
    });
    $("confirm-fields").append(label, input, count);
    focus = input;
  }
  $("confirm-dialog").showModal();
  focus.focus();
}
$("confirm-cancel").addEventListener("click", () => { if (!submitting) closeDialog(); });
$("confirm-dialog").addEventListener("cancel", event => {
  event.preventDefault();
  if (!submitting) closeDialog();
});
$("confirm-form").addEventListener("submit", async event => {
  event.preventDefault();
  checkExpiry();
  const action = dialogAction;
  if (!session || !action || submitting || $("confirm-submit").disabled) return;
  if (action.typed !== undefined && $("confirm-input").value !== action.typed) return;
  const note = action.note ? normalizeText($("resolve-note").value) : "";
  if (action.note && countChars(note) > 200) return;
  submitting = true;
  $("confirm-submit").disabled = true;
  $("confirm-cancel").disabled = true;
  const field = $("confirm-input") || $("resolve-note");
  if (field) field.disabled = true;
  $("confirm-error").textContent = "";
  try {
    await request(action.path, session.token, { body: action.note ? { note } : action.body });
    if (dialogAction !== action) return;
    closeDialog();
    notify(action.success);
    await load();
    if (session) $("view-title").focus();
  } catch (error) {
    if (dialogAction !== action) return;
    // Recover from stale versions and rows another administrator just removed.
    if (error.status === 409 || error.status === 404 || !error.status || error.status >= 500) {
      closeDialog();
      notify(error.message + " 已重新查询当前状态，请核对后再操作。", true);
      await load();
    } else {
      $("confirm-error").textContent = error.message;
      $("confirm-submit").disabled = false;
      $("confirm-cancel").disabled = false;
      if (field) field.disabled = false;
      submitting = false;
    }
  }
});
