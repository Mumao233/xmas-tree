import { STYLES, sceneSVG, computeSlots, ornamentSVG, miniBall } from "/art.js";
import { normalizeText, countChars, formatNumber, MAX_CHARS, MAX_NAME } from "/text.js";

const app = document.getElementById("app");
const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const store = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} },
};
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`);

snow();
route();
// 已经在树页面时再点主人链接，只有 # 变了不会刷新，这里手动重新加载
window.addEventListener("hashchange", () => { if (location.hash.includes("k=")) location.reload(); });

function route() {
  const t = location.pathname.match(/^\/t\/([A-Za-z0-9]{4,16})\/?$/);
  if (t) return treePage(t[1]);
  const u = location.pathname.match(/^\/u\/([A-Za-z0-9]{4,16})\/?$/);
  if (u) return unsubscribePage(u[1], new URLSearchParams(location.search).get("s") || "");
  if (/^\/report\/?$/.test(location.pathname)) return reportPage(new URLSearchParams(location.search));
  return homePage();
}

// ---------- API ----------
async function api(path, opts = {}) {
  let res;
  try {
    res = await fetch(path, {
      ...opts,
      credentials: "same-origin",
      headers: { "content-type": "application/json", ...(opts.headers || {}) },
    });
  } catch {
    return { ok: false, status: 0, data: { error: "网络好像断了，检查一下再试" } };
  }
  let data = {};
  try { data = await res.json(); } catch {}
  return { ok: res.ok, status: res.status, data };
}
const authed = (key) => ({ headers: { authorization: `Bearer ${key}` } });

// ---------- 首页：种树 ----------
function homePage() {
  document.title = "平安夜圣诞树 🎄 挂一句话，20:00 拆封";
  const demo = [
    ["圣诞快乐", 0], ["小雨", 1], ["班长", 3], ["Claude", 2], ["室友", 4], ["阿杰", 5], ["🎁", 0], ["猫猫", 1],
  ];
  const slots = computeSlots("demo-tree");
  const orns = demo.map(([n, s], i) => ornamentSVG({ ...slots[i], style: s, label: n, cls: "swing" })).join("");
  const mine = store.get("my-trees", []);

  app.innerHTML = `
    <div class="scene"><svg viewBox="0 0 400 720" role="img" aria-label="木屋里的圣诞树">${sceneSVG()}<g>${orns}</g></svg></div>
    <section class="card">
      <div class="ribbon plain">平安夜圣诞树</div>
      <h1 class="title">种一棵树，让朋友把话<br><em>挂成圣诞球</em> 🎄</h1>
      <p class="sub">谁挂了球大家都看得到，但写了什么，<br>要等到 <b>平安夜 20:00</b> 你才能拆开。</p>
      <form id="create" autocomplete="off" novalidate>
        <div class="field">
          <label for="name">你的名字</label>
          <input id="name" type="text" maxlength="40" placeholder="会写在你的树上" required>
        </div>
        <div class="field">
          <label for="email">你的邮箱（选填，用于接收主人链接、来信提醒和平安夜拆信邮件）</label>
          <input id="email" type="email" placeholder="you@example.com" inputmode="email" autocomplete="email">
        </div>
        <div id="emailOpts" hidden>
          <label class="check small"><input id="optChristmas" type="checkbox" checked> <span>平安夜 20:00 把所有来信完整寄给我</span></label>
          <label class="check small"><input id="optRealtime" type="checkbox" checked> <span>有人挂球时提醒我（只说是谁、写了多少字，30 分钟内合并成一封）</span></label>
          <p class="hint">建好后会给这个邮箱发验证码。验证之前，它收不到任何和树有关的内容。</p>
        </div>
        <div class="error" id="err" role="alert"></div>
        <button class="btn" type="submit">种下我的树 🎄</button>
        <p class="agree">种树即表示你已阅读并同意 <a href="/terms">使用须知</a> 和 <a href="/privacy">隐私政策</a>（数据存储在境外的 Cloudflare）。</p>
      </form>
      ${mine.length ? `<div class="mytrees"><div class="hint">这台设备上你种过的树：</div>${mine.map((t) => `<a href="/t/${esc(t.id)}">🎄 ${esc(t.name)} 的圣诞树 →</a>`).join("")}</div>` : ""}
    </section>`;

  const emailInput = $("#email");
  emailInput.oninput = () => { $("#emailOpts").hidden = !emailInput.value.trim(); };

  $("#create").onsubmit = async (e) => {
    e.preventDefault();
    const btn = $("#create .btn");
    const name = normalizeText($("#name").value);
    const email = emailInput.value.trim();
    const err = (m) => ($("#err").textContent = m);
    if (!name) return err("先写上你的名字");
    if (countChars(name) > MAX_NAME) return err(`名字最多 ${MAX_NAME} 个字`);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return err("邮箱格式不太对");
    btn.disabled = true; btn.textContent = "正在种树…"; err("");
    const opts = { email, christmas: $("#optChristmas").checked, realtime: $("#optRealtime").checked };
    const { ok, data } = await api("/api/trees", { method: "POST", body: JSON.stringify({ name, ...(email ? opts : {}) }) });
    if (!ok) { btn.disabled = false; btn.textContent = "种下我的树 🎄"; return err(data.error || "没种成功，再试一次"); }
    store.set(`tk:${data.id}`, data.key);
    store.set("my-trees", [{ id: data.id, name }, ...mine.filter((t) => t.id !== data.id)].slice(0, 10));
    createdPanel(data.id, data.key, name, email ? { ...opts, verification: data.verification } : null);
  };
}

function createdPanel(id, key, name, emailOpts) {
  const share = `${location.origin}/t/${id}`;
  const owner = `${share}#k=${key}`;
  $(".card").innerHTML = `
    <div class="ribbon">${esc(name)} 的圣诞树</div>
    <h1 class="title">种好啦 🎉</h1>
    <div class="save-warning" role="note">
      <b>请立即保存你的主人链接。它可以让你查看来信动态、管理提醒，并在平安夜打开属于你的圣诞来信。</b>
      <ul>
        <li>关掉这个页面前，请确认已经复制或收藏了它。</li>
        <li>主人链接是最重要的访问凭证，验证邮箱并不能代替它。</li>
        <li>邮箱只是辅助找回和通知渠道：验证后会收到一封带主人链接的邮件，但不保证一定能恢复权限。</li>
        <li>链接一旦丢失，恢复能力有限。</li>
      </ul>
    </div>
    <div class="linkbox">
      <div class="k">🎁 公开分享链接</div>
      <p class="purpose">发给朋友，让他们来挂球。谁拿到都只能挂球，看不到内容。</p>
      <div class="v" id="shareLink">${esc(share)}</div>
      <button class="btn green" data-copy="${esc(share)}" data-msg="公开分享链接已复制">复制公开分享链接</button>
    </div>
    <div class="linkbox secret">
      <div class="k">🔑 主人链接（只给自己）</div>
      <p class="purpose">只自己保存：查看来信动态、邮件设置和平安夜拆信。不要发给任何人。</p>
      <div class="v" id="ownerLink">${esc(owner)}</div>
      <button class="btn" id="copyOwner" type="button">复制主人链接</button>
      <label class="check small saved-check"><input id="savedOwner" type="checkbox"> <span>我已经把主人链接保存好了</span></label>
    </div>
    <button class="btn gold" id="makeCard" type="button">生成分享图 🖼️</button>
    <div id="verifyBox"></div>
    <a class="btn ghost" id="goTree" href="/t/${esc(id)}">去看看我的树 →</a>`;
  bindCopy($(".card"));
  $("#copyOwner").onclick = () => { copy(owner, "主人链接已复制，记得存到备忘录或收藏夹"); $("#savedOwner").checked = true; };
  $("#makeCard").onclick = () => openShareCard({ id, name, ornaments: [] });
  // 离开页面前，如果还没确认保存过主人链接，提醒一次
  const warn = (e) => { if (!$("#savedOwner")?.checked) { e.preventDefault(); e.returnValue = ""; } };
  window.addEventListener("beforeunload", warn);
  $("#goTree").onclick = (e) => {
    if (!$("#savedOwner").checked && !confirm("还没确认保存主人链接。这台设备会记住你是主人，但换设备或清理浏览器后就要靠它。继续吗？")) e.preventDefault();
    else window.removeEventListener("beforeunload", warn);
  };

  if (emailOpts) {
    const v = emailOpts.verification;
    if (v?.sent) verifyStep($("#verifyBox"), { id, key }, emailOpts, v);
    else {
      $("#verifyBox").innerHTML = `<div class="linkbox verify"><div class="k">✉️ 邮箱还没验证</div>
        <p class="hint" style="margin-top:4px">${esc(v?.error || "验证码没发出去")}。树已经建好了，不受影响。</p>
        <button class="linklike" id="retryVerify" type="button">重新发送验证码</button></div>`;
      $("#retryVerify").onclick = () => emailFlow($("#verifyBox"), { id, key }, emailOpts);
    }
  }
}

// 邮箱验证组件：发码 → 输入验证码 → 完成。首页和主人设置共用。
async function emailFlow(box, tree, { email, christmas, realtime }, onDone) {
  box.innerHTML = `<div class="linkbox verify"><div class="k">✉️ 验证邮箱</div><p class="hint" id="vmsg">正在给 ${esc(email)} 发验证码…</p></div>`;
  const start = await api(`/api/trees/${tree.id}/email/start`, {
    method: "POST", ...authed(tree.key), body: JSON.stringify({ email, christmas, realtime }),
  });
  if (!start.ok) {
    box.querySelector("#vmsg").innerHTML = `<span class="error">${esc(start.data.error || "验证码没发出去")}</span>`;
    return;
  }
  verifyStep(box, tree, { email, christmas, realtime }, start.data, onDone);
}

function verifyStep(box, tree, opts, sent, onDone) {
  box.innerHTML = `<div class="linkbox verify"></div>`;
  box.querySelector(".verify").innerHTML = `
    <div class="k">✉️ 验证邮箱</div>
    <p class="hint" style="margin-top:4px">验证码已发到 <b>${esc(sent.email)}</b>，10 分钟内有效。没收到的话看看垃圾箱。</p>
    <div class="code-row">
      <input id="code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="6 位验证码" aria-label="验证码">
      <button class="btn green" id="vbtn" type="button">验证</button>
    </div>
    <div class="error" id="verr" role="alert"></div>
    <button class="linklike" id="resend" type="button" disabled></button>`;

  let left = sent.cooldown || 60;
  const resend = box.querySelector("#resend");
  const tick = () => {
    resend.disabled = left > 0;
    resend.textContent = left > 0 ? `${left} 秒后可以重新发送` : "没收到？重新发送";
    if (left-- > 0) setTimeout(tick, 1000);
  };
  tick();
  resend.onclick = () => emailFlow(box, tree, opts, onDone);

  const codeInput = box.querySelector("#code");
  codeInput.focus();
  const submit = async () => {
    const btn = box.querySelector("#vbtn");
    btn.disabled = true;
    const r = await api(`/api/trees/${tree.id}/email/verify`, {
      method: "POST", ...authed(tree.key), body: JSON.stringify({ code: codeInput.value }),
    });
    btn.disabled = false;
    if (!r.ok) { box.querySelector("#verr").textContent = r.data.error || "验证没通过"; return; }
    const note = r.data.createdMail === "sent"
      ? "确认邮件（含分享链接和主人链接）已经发出。它只是备份，主人链接请仍然自己保存好。"
      : "不过确认邮件没发出去，主人链接请自己收好。";
    box.innerHTML = `<div class="linkbox verify ok"><div class="k">✅ 邮箱验证好了</div><p class="hint" style="margin-top:4px">${note}</p></div>`;
    onDone?.(r.data);
  };
  box.querySelector("#vbtn").onclick = submit;
  codeInput.onkeydown = (e) => { if (e.key === "Enter") submit(); };
  codeInput.oninput = () => { codeInput.value = codeInput.value.replace(/\D/g, "").slice(0, 6); if (codeInput.value.length === 6) submit(); };
}

// ---------- 树页面 ----------
async function treePage(id) {
  app.innerHTML = `<div class="loading">🎄 正在找这棵树…</div>`;

  // 主人链接里的 key 放在 # 后面，不会发给服务器；读出来存好后从地址栏去掉
  const hashKey = new URLSearchParams(location.hash.slice(1)).get("k");
  if (hashKey) {
    store.set(`tk:${id}`, hashKey);
    history.replaceState(null, "", location.pathname);
  }

  const { ok, status, data: tree } = await api(`/api/trees/${id}`);
  if (!ok) {
    app.innerHTML = `<section class="card" style="margin-top:80px"><div class="ribbon plain">🎄</div>
      <h1 class="title">${status === 404 ? "这棵树不存在" : "树暂时打不开"}</h1>
      <p class="sub">${status === 404 ? "链接可能抄错了。" : esc(tree.error || "过一会儿再刷新试试。")}</p>
      <a class="btn" href="/">种一棵自己的树</a></section>`;
    return;
  }

  const state = {
    tree,
    offset: tree.now - Date.now(),
    key: store.get(`tk:${id}`),
    role: "visitor", // visitor | owner-locked | owner-open
    owner: null, // 主人视图数据（来信元数据 / 解锁后含正文）
    slots: computeSlots(id),
    mineIds: new Set(store.get(`mine:${id}`, [])),
    seenId: store.get(`seen:${id}`, 0),
    showAll: false,
  };

  if (state.key) {
    const r = await api(`/api/trees/${id}/owner`, authed(state.key));
    if (r.ok) applyOwner(state, r.data);
    else if (r.status === 403 || r.status === 404) { store.del(`tk:${id}`); state.key = null; }
  }
  if (state.role !== "visitor") {
    const mine = store.get("my-trees", []);
    if (!mine.some((t) => t.id === id)) store.set("my-trees", [{ id, name: tree.name }, ...mine].slice(0, 10));
  }

  document.title = `${tree.name} 的圣诞树 🎄`;
  renderTree(state);
}

function applyOwner(state, data) {
  state.owner = data;
  state.role = data.unlocked ? "owner-open" : "owner-locked";
  state.offset = data.now - Date.now();
}

// 当前要画在树上的球：主人看主人数据，访客看公开数据
function ornamentList(state) {
  return state.owner ? state.owner.letters : state.tree.ornaments;
}

function renderTree(state) {
  const { tree, role } = state;
  const isOwner = role !== "visitor";

  app.innerHTML = `
    <div class="scene">
      <svg viewBox="0 0 400 720" role="img" aria-label="${esc(tree.name)} 的圣诞树">${sceneSVG()}<g id="orns"></g></svg>
      <div class="topbar"><a class="chip" href="/">🎄 种一棵</a>${isOwner ? `<button class="chip" id="mailSettings" type="button">⚙️ 设置</button>` : ""}</div>
    </div>
    <section class="card">
      <div class="ribbon">${esc(tree.name)} 的圣诞树</div>
      <div id="panel"></div>
    </section>
    ${isOwner ? `<section class="card letters-card" id="letters"></section>` : `<div class="foot"><a href="/">我也要种一棵 →</a><span class="dot">·</span><a href="/report?tree=${esc(tree.id)}">举报这棵树</a></div>`}`;

  drawOrnaments(state);
  renderPanel(state);
  if (isOwner) {
    renderLetters(state);
    $("#mailSettings").onclick = () => openMailSettings(state);
    startPolling(state);
  }

  const orns = $("#orns");
  orns.addEventListener("click", (e) => { const g = e.target.closest(".orn"); if (g) onOrnament(state, g.dataset.id); });
  orns.addEventListener("keydown", (e) => {
    const g = e.target.closest(".orn");
    if (g && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); onOrnament(state, g.dataset.id); }
  });
}

function drawOrnaments(state, newIds = new Set()) {
  const { slots } = state;
  $("#orns").innerHTML = ornamentList(state).map((o, i) => {
    const base = slots[i % slots.length];
    const lap = Math.floor(i / slots.length);
    const pos = lap ? { x: base.x + ((i * 7) % 11) - 5, y: base.y - 10 * lap } : base;
    const cls = ["swing", newIds.has(String(o.id)) ? "drop" : "", state.mineIds.has(o.id) ? "mine" : ""].join(" ");
    return ornamentSVG({ ...pos, style: o.style, label: o.author, id: o.id, cls });
  }).join("");
}

let timer;
function renderPanel(state) {
  clearInterval(timer);
  const { tree, role } = state;
  const panel = $("#panel");
  const n = ornamentList(state).length;
  const remaining = () => tree.unlockAt - (Date.now() + state.offset);
  const shareBtn = `<div class="row"><button class="btn green" id="share">复制分享链接</button><button class="btn gold" id="makeCard">生成分享图</button></div>`;

  if (role === "owner-open") {
    panel.innerHTML = `
      <h1 class="title">平安夜快乐 🎄</h1>
      <p class="sub">${n ? `${n} 封来信都拆封了。点树上的球，或者下面的信封读信。` : "树上还没有圣诞球，把分享链接发给朋友吧。"}</p>
      <div class="row">
        ${n ? `<button class="btn" id="readAll">从第一封读起</button>` : ""}
        <button class="btn ghost" id="share">复制分享链接</button>
      </div>`;
    if (n) $("#readAll").onclick = () => openLetter(state, 0);
    $("#share").onclick = () => copy(`${location.origin}/t/${tree.id}`, "分享链接已复制");
    return;
  }

  const head = role === "owner-locked"
    ? `<h1 class="title">信都封着，<em>平安夜 20:00</em> 拆</h1>
       <p class="sub">现在只能看到谁来过、写了多少字，<br>内容谁都看不到，包括你。</p>`
    : `<h1 class="title"><em>${esc(tree.name)}</em> 邀请你挂一个圣诞球</h1>
       <p class="sub">写给 TA 的话只有 TA 能看，<br>而且要等到 <b>平安夜 20:00</b> 才能拆开。</p>`;

  panel.innerHTML = `${head}
    <div class="stat"><span class="pill gold">🎄 已经有 <b id="count">${n}</b> 个圣诞球</span></div>
    <div class="countdown" id="cd" aria-label="距离拆封"></div>
    ${role === "owner-locked" ? shareBtn : `<button class="btn" id="hang">挂一个圣诞球 🎄</button>`}`;

  if ($("#hang")) $("#hang").onclick = () => openHang(state);
  if ($("#share")) $("#share").onclick = () => copy(`${location.origin}/t/${tree.id}`, "分享链接已复制");
  if ($("#makeCard")) $("#makeCard").onclick = () => openShareCard({ id: tree.id, name: tree.name, ornaments: ornamentList(state) });

  const tick = async () => {
    const ms = remaining();
    if (ms <= 0) {
      clearInterval(timer);
      if (role === "owner-locked") {
        // 以服务器为准：服务器说解锁了才解锁
        const r = await api(`/api/trees/${tree.id}/owner`, authed(state.key));
        if (r.ok && r.data.unlocked) { applyOwner(state, r.data); renderTree(state); toast("20:00 到了，拆信吧 🎁"); return; }
        setTimeout(tick, 3000);
        return;
      }
      $("#cd").innerHTML = `<span class="pill">🎁 已经拆封啦</span>`;
      return;
    }
    const s = Math.floor(ms / 1000);
    const parts = [[Math.floor(s / 86400), "天"], [Math.floor(s / 3600) % 24, "时"], [Math.floor(s / 60) % 60, "分"], [s % 60, "秒"]];
    $("#cd").innerHTML = parts.map(([v, u]) => `<div><b>${String(v).padStart(2, "0")}</b><span>${u}</span></div>`).join("");
  };
  tick();
  timer = setInterval(tick, 1000);
}

// ---------- 我的圣诞来信（主人专属） ----------
function renderLetters(state) {
  const box = $("#letters");
  if (!box || !state.owner) return;
  const { letters, count, totalChars, unlocked } = state.owner;
  const list = [...letters].reverse(); // 新的在上面
  const shown = state.showAll ? list : list.slice(0, 6);
  const seen = state.seenId;

  const headline = count
    ? `已经有 <b>${count}</b> 封来信，<br>一共 <b>${formatNumber(totalChars)}</b> 字的心意。`
    : "还没有人来过。<br>把分享链接发出去，等第一封来信。";

  box.innerHTML = `
    <div class="ribbon plain small">我的圣诞来信</div>
    <p class="letters-head">${headline}</p>
    ${count ? `<ul class="envelopes ${unlocked ? "open" : ""}">
      ${shown.map((l) => `
        <li class="envelope${l.id > seen ? " fresh" : ""}" data-id="${l.id}" ${unlocked ? 'tabindex="0" role="button"' : ""}>
          <span class="ball">${miniBall(Math.min(l.style, STYLES.length - 1))}</span>
          <span class="who"><b>${esc(l.author)}</b><small>${esc(fmtTime(l.created_at))}</small></span>
          <span class="chars">${formatNumber(l.chars)} 字</span>
          <span class="seal" aria-hidden="true">${unlocked ? "拆" : "封"}</span>
        </li>`).join("")}
    </ul>
    ${list.length > 6 ? `<button class="linklike center" id="toggleAll" type="button">${state.showAll ? "收起" : `看全部 ${list.length} 封`}</button>` : ""}` : ""}
    <p class="hint center">${unlocked ? "点信封读信。" : "正文在平安夜 20:00 之前不会离开服务器。这里每分钟自动更新一次。"}</p>`;

  if ($("#toggleAll")) $("#toggleAll").onclick = () => { state.showAll = !state.showAll; renderLetters(state); };
  if (unlocked) {
    box.querySelectorAll(".envelope").forEach((el) => {
      const open = () => openLetter(state, letters.findIndex((l) => String(l.id) === el.dataset.id));
      el.onclick = open;
      el.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } };
    });
  }
  // 「新」标记只显示一次
  const maxId = letters.reduce((m, l) => Math.max(m, l.id), 0);
  if (maxId > seen) store.set(`seen:${state.tree.id}`, maxId);
}

// 主人页轮询：页面可见时 60 秒一次，10 分钟没有新信就放慢到 3 分钟；页面隐藏时不请求
let pollTimer;
function startPolling(state) {
  clearTimeout(pollTimer);
  if (state.role !== "owner-locked") return;
  let quietSince = Date.now();
  const loop = async () => {
    if (document.visibilityState === "visible") {
      const r = await api(`/api/trees/${state.tree.id}/owner`, authed(state.key));
      if (r.ok) {
        const before = new Set(state.owner.letters.map((l) => String(l.id)));
        const fresh = new Set(r.data.letters.map((l) => String(l.id)).filter((id) => !before.has(id)));
        if (r.data.unlocked) { applyOwner(state, r.data); renderTree(state); return; }
        if (fresh.size) {
          quietSince = Date.now();
          state.seenId = store.get(`seen:${state.tree.id}`, 0);
          applyOwner(state, r.data);
          drawOrnaments(state, fresh);
          renderLetters(state);
          const c = $("#count"); if (c) c.textContent = r.data.count;
          toast(fresh.size === 1 ? "刚刚又有人挂了一个球 ✨" : `刚刚又有 ${fresh.size} 个人挂了球 ✨`);
        }
      }
    }
    pollTimer = setTimeout(loop, Date.now() - quietSince > 10 * 60_000 ? 180_000 : 60_000);
  };
  pollTimer = setTimeout(loop, 60_000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && state.role === "owner-locked") { clearTimeout(pollTimer); pollTimer = setTimeout(loop, 1500); }
  }, { once: true });
}

function onOrnament(state, id) {
  const list = ornamentList(state);
  const idx = list.findIndex((o) => String(o.id) === String(id));
  if (idx < 0) return;
  const o = list[idx];
  if (state.role === "owner-open") return openLetter(state, idx);
  if (state.role === "owner-locked") return toast(`${o.author} · ${formatNumber(o.chars)} 字 · 平安夜 20:00 拆 🔒`);
  toast(state.mineIds.has(o.id) ? "这是你挂的 ✨" : `${o.author} 挂的圣诞球`);
}

// ---------- 弹窗 ----------
function modal(html, { onClose } = {}) {
  const el = document.createElement("div");
  el.className = "modal";
  el.innerHTML = `<div class="sheet" role="dialog" aria-modal="true"><button class="close" aria-label="关闭">×</button>${html}</div>`;
  const prevOverflow = document.body.style.overflow;
  document.body.style.overflow = "hidden";
  const close = () => { el.remove(); document.body.style.overflow = prevOverflow; document.removeEventListener("keydown", onKey); onClose?.(); };
  const onKey = (e) => e.key === "Escape" && close();
  el.addEventListener("click", (e) => { if (e.target === el || e.target.classList.contains("close")) close(); });
  // 手机键盘弹出时，把正在输入的框滚到可见区域
  el.addEventListener("focusin", (e) => {
    if (e.target.matches("input, textarea")) setTimeout(() => e.target.scrollIntoView({ block: "center", behavior: "smooth" }), 280);
  });
  document.addEventListener("keydown", onKey);
  document.body.appendChild(el);
  return { el, close };
}

function openHang(state) {
  const { tree } = state;
  const lastName = store.get("my-name", "");
  const requestId = uuid(); // 同一次填写重复点提交，只会落一条
  const { el, close } = modal(`
    <h2>给 ${esc(tree.name)} 挂一个圣诞球</h2>
    <p class="hint" style="margin-top:6px">🔒 只有 ${esc(tree.name)} 能看，平安夜 20:00 才拆封。</p>
    <form id="hangForm" autocomplete="off" novalidate>
      <div class="field">
        <label>选一个圣诞球</label>
        <div class="styles">${STYLES.map((s, i) => `<input type="radio" name="style" id="st${i}" value="${i}" ${i === 0 ? "checked" : ""}><label for="st${i}" title="${s.name}">${miniBall(i)}</label>`).join("")}</div>
      </div>
      <div class="field">
        <label for="author">写在球上的名字</label>
        <input id="author" type="text" maxlength="40" value="${esc(lastName)}" placeholder="大家都看得到">
        <label class="check small" style="margin-top:8px"><input id="anon" type="checkbox"> <span>匿名挂（球上写「匿名朋友」，TA 不会知道是谁）</span></label>
      </div>
      <div class="field">
        <label for="content">写下你想对 TA 说的话（最多 1,000 字）</label>
        <textarea id="content" rows="6" placeholder="平安夜那天 TA 才能看到"></textarea>
        <div class="counter" id="counter" aria-live="polite"><span id="len">0</span> / ${MAX_CHARS}</div>
        <div class="limit-tip" id="limitTip" role="alert" hidden></div>
      </div>
      <div class="error" id="herr" role="alert"></div>
      <button class="btn" type="submit">挂上去 🎄</button>
      <p class="agree">提交即表示你已阅读并同意 <a href="/terms" target="_blank">使用须知</a> 和 <a href="/privacy" target="_blank">隐私政策</a>。请不要写下别人的个人信息。</p>
    </form>`);

  const author = $("#author", el), anon = $("#anon", el), content = $("#content", el);
  anon.onchange = () => { author.disabled = anon.checked; author.classList.toggle("muted", anon.checked); };
  bindCharLimit(content, $("#counter", el), $("#len", el), $("#limitTip", el));
  setTimeout(() => (lastName ? content : author).focus(), 50);

  $("#hangForm", el).onsubmit = async (e) => {
    e.preventDefault();
    const btn = $("button[type=submit]", el);
    const err = (m) => ($("#herr", el).textContent = m);
    const name = normalizeText(author.value);
    const text = normalizeText(content.value, { multiline: true });
    if (!anon.checked && !name) return err("写上名字，或者选择匿名");
    if (!anon.checked && countChars(name) > MAX_NAME) return err(`名字最多 ${MAX_NAME} 个字`);
    if (!text) return err("留言还是空的");
    if (countChars(text) > MAX_CHARS) return err(`最多 ${formatNumber(MAX_CHARS)} 字`);
    btn.disabled = true; btn.textContent = "正在挂…"; err("");
    const { ok, data } = await api(`/api/trees/${tree.id}/messages`, {
      method: "POST",
      body: JSON.stringify({
        author: anon.checked ? "" : name, anonymous: anon.checked, content: text, requestId,
        style: Number(new FormData(e.target).get("style")),
      }),
    });
    btn.disabled = false; btn.textContent = "挂上去 🎄";
    if (!ok) return err(data.error || "没挂上，再试一次");

    if (!anon.checked) store.set("my-name", name);
    state.mineIds.add(data.id);
    store.set(`mine:${tree.id}`, [...state.mineIds]);
    if (!tree.ornaments.some((o) => o.id === data.id)) tree.ornaments.push({ id: data.id, author: data.author, style: data.style });
    close();
    drawOrnaments(state, new Set([String(data.id)]));
    const c = $("#count"); if (c) c.textContent = ornamentList(state).length;
    toast("挂好啦！平安夜 TA 就能看到 ✨");
  };
}

// 留言框：按字素计数，超过 1,000 字不让继续输入；粘贴超长时明确提示，不偷偷截断
function bindCharLimit(ta, counterEl, lenEl, tipEl) {
  let last = ta.value;
  let composing = false;
  const count = (v) => countChars(normalizeText(v, { multiline: true }));
  const tip = (msg) => { tipEl.textContent = msg; tipEl.hidden = !msg; };
  const update = () => {
    const n = count(ta.value);
    lenEl.textContent = n;
    counterEl.classList.toggle("near", n >= MAX_CHARS - 100 && n < MAX_CHARS);
    counterEl.classList.toggle("full", n >= MAX_CHARS);
    if (n < MAX_CHARS) tip("");
  };
  const enforce = () => {
    if (count(ta.value) > MAX_CHARS) {
      ta.value = last;
      tip(`已经到 ${formatNumber(MAX_CHARS)} 字上限了，删掉一些才能继续写。`);
    } else {
      last = ta.value;
    }
    update();
  };
  ta.addEventListener("compositionstart", () => { composing = true; });
  ta.addEventListener("compositionend", () => { composing = false; enforce(); });
  ta.addEventListener("input", () => { if (composing) update(); else enforce(); });
  ta.addEventListener("paste", (e) => {
    const pasted = e.clipboardData?.getData("text") ?? "";
    const next = ta.value.slice(0, ta.selectionStart) + pasted + ta.value.slice(ta.selectionEnd);
    const n = count(next);
    if (n > MAX_CHARS) {
      e.preventDefault();
      tip(`粘贴后会有 ${formatNumber(n)} 字，超过了 ${formatNumber(MAX_CHARS)} 字的上限。内容没有被截断，先删短一些再粘贴吧。`);
    }
  });
  update();
}

function openLetter(state, idx) {
  const list = state.owner?.letters || [];
  const m = list[idx];
  if (!m) return;
  const { el, close } = modal(`
    <h2>来自 ${esc(m.author)} 的圣诞球</h2>
    <div class="letter">
      <div class="from">${miniBall(Math.min(m.style, STYLES.length - 1))}<span>${esc(m.author)}</span><small>${formatNumber(m.chars)} 字</small></div>
      <div class="body">${esc(m.content)}</div>
      <div class="date">挂于 ${esc(fmtTime(m.created_at))}</div>
    </div>
    <a class="linklike" href="/report?tree=${esc(state.tree.id)}&msg=${m.id}">这封信有问题？举报</a>
    <div class="nav">
      <button id="prev" ${idx === 0 ? "disabled" : ""}>← 上一封</button>
      <span class="hint" style="margin:8px 0 0">${idx + 1} / ${list.length}</span>
      <button id="next" ${idx === list.length - 1 ? "disabled" : ""}>下一封 →</button>
    </div>`);
  $("#prev", el).onclick = () => { close(); openLetter(state, idx - 1); };
  $("#next", el).onclick = () => { close(); openLetter(state, idx + 1); };
}

// ---------- 邮件设置（主人） ----------
function openMailSettings(state) {
  const tree = { id: state.tree.id, key: state.key };
  const e = state.owner.email;
  const ownerLink = `${location.origin}/t/${tree.id}#k=${tree.key}`;
  const { el, close } = modal(`<h2>设置</h2>
    <div class="linkbox secret">
      <div class="k">🔑 主人链接</div>
      <p class="purpose">换手机或换浏览器时用它打开。只自己保存，不要发给别人。</p>
      <button class="btn" id="copyOwnerLink" type="button">复制主人链接</button>
    </div>
    <button class="btn gold" id="settingsCard" type="button">生成分享图 🖼️</button>
    <h2 style="margin-top:24px">邮件</h2><div id="mailBody"></div>
    <div class="danger-zone">
      <button class="btn danger" id="deleteTree" type="button">删除这棵树</button>
      <p class="hint">会立刻删除这棵树、树上所有留言、邮箱和待发送的邮件，无法恢复。</p>
    </div>`);
  const body = $("#mailBody", el);
  $("#copyOwnerLink", el).onclick = () => copy(ownerLink, "主人链接已复制");
  $("#settingsCard", el).onclick = () => { close(); openShareCard({ id: tree.id, name: state.tree.name, ornaments: ornamentList(state) }); };
  $("#deleteTree", el).onclick = async () => {
    const typed = prompt(`确定要删除吗？请输入树名「${state.tree.name}」确认。删除后无法恢复。`);
    if (typed == null) return;
    const r = await api(`/api/trees/${tree.id}/delete`, { method: "POST", ...authed(tree.key), body: JSON.stringify({ confirm: typed }) });
    if (!r.ok) return toast(r.data.error || "没删掉");
    store.del(`tk:${tree.id}`);
    store.set("my-trees", store.get("my-trees", []).filter((t) => t.id !== tree.id));
    close();
    location.href = "/";
  };

  const refresh = async () => {
    const r = await api(`/api/trees/${tree.id}/owner`, authed(tree.key));
    if (r.ok) { applyOwner(state, r.data); }
  };

  const bindForm = () => {
    body.innerHTML = `
      <p class="hint" style="margin-top:6px">邮箱是可选的。不填也能用主人链接正常拆信。</p>
      <div class="field"><input id="mEmail" type="email" placeholder="you@example.com" inputmode="email" autocomplete="email"></div>
      <label class="check small"><input id="mChristmas" type="checkbox" checked> <span>平安夜 20:00 把所有来信完整寄给我</span></label>
      <label class="check small"><input id="mRealtime" type="checkbox" checked> <span>有人挂球时提醒我（不含内容，30 分钟内合并成一封）</span></label>
      <div class="error" id="mErr" role="alert"></div>
      <button class="btn" id="mSend" type="button">发送验证码</button>
      <div id="mVerify"></div>`;
    $("#mSend", el).onclick = () => {
      const email = $("#mEmail", el).value.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { $("#mErr", el).textContent = "邮箱格式不太对"; return; }
      $("#mSend", el).hidden = true;
      emailFlow($("#mVerify", el), tree, {
        email, christmas: $("#mChristmas", el).checked, realtime: $("#mRealtime", el).checked,
      }, async () => { await refresh(); setTimeout(() => { close(); toast("邮箱验证好了 ✉️"); }, 1400); });
    };
  };

  const bindVerified = () => {
    body.innerHTML = `
      <div class="linkbox"><div class="k">✉️ ${esc(e.address)}</div><p class="hint" style="margin-top:4px">已验证</p></div>
      <label class="switch"><input id="sChristmas" type="checkbox" ${e.christmas ? "checked" : ""}><span></span><b>平安夜拆信邮件</b><small>20:00 把所有来信完整寄给你</small></label>
      <label class="switch"><input id="sRealtime" type="checkbox" ${e.realtime ? "checked" : ""}><span></span><b>新来信提醒</b><small>只说是谁、写了多少字，30 分钟内合并成一封</small></label>
      <div class="row"><button class="btn ghost" id="change" type="button">换个邮箱</button><button class="btn ghost" id="remove" type="button">解绑邮箱</button></div>`;
    const save = async (field, input) => {
      input.disabled = true;
      const r = await api(`/api/trees/${tree.id}/settings`, { method: "POST", ...authed(tree.key), body: JSON.stringify({ [field]: input.checked }) });
      input.disabled = false;
      if (!r.ok) { input.checked = !input.checked; toast(r.data.error || "没保存上"); return; }
      e[field] = input.checked;
      toast(input.checked ? "打开了" : "关掉了");
    };
    $("#sChristmas", el).onchange = (ev) => save("christmas", ev.target);
    $("#sRealtime", el).onchange = (ev) => save("realtime", ev.target);
    $("#change", el).onclick = bindForm;
    $("#remove", el).onclick = async () => {
      const r = await api(`/api/trees/${tree.id}/email/remove`, { method: "POST", ...authed(tree.key), body: "{}" });
      if (!r.ok) return toast(r.data.error || "没解绑成功");
      await refresh(); close(); toast("邮箱已解绑，不会再收到任何邮件");
    };
  };

  if (e.verified) bindVerified(); else bindForm();
}

// ---------- 邮件里的「关闭提醒」 ----------
function unsubscribePage(id, sig) {
  document.title = "关闭新来信提醒";
  app.innerHTML = `<section class="card" style="margin-top:80px">
    <div class="ribbon plain">✉️ 邮件提醒</div>
    <h1 class="title">关闭新来信提醒？</h1>
    <p class="sub">之后有人挂球就不再发邮件告诉你。<br>平安夜 20:00 的拆信邮件不受影响。</p>
    <div class="error" id="uerr" role="alert"></div>
    <button class="btn" id="unsub">关闭提醒</button>
    <a class="btn ghost" href="/t/${esc(id)}">回到圣诞树</a></section>`;
  $("#unsub").onclick = async () => {
    $("#unsub").disabled = true;
    const r = await api("/api/unsubscribe", { method: "POST", body: JSON.stringify({ tree: id, sig }) });
    if (!r.ok) { $("#unsub").disabled = false; $("#uerr").textContent = r.data.error || "没关掉，再试一次"; return; }
    $(".card .title").textContent = "已经关掉了";
    $(".card .sub").innerHTML = "想再打开，可以在主人页面右上角的「邮件」里改。";
    $("#unsub").remove();
  };
}

// ---------- 分享图 ----------
async function openShareCard({ id, name, ornaments }) {
  let variant = 0;
  let objectUrl = null;
  const { el } = modal(`
    <h2>分享图</h2>
    <p class="hint" style="margin-top:6px">二维码指向公开分享页，只能挂球，不包含主人链接。</p>
    <div class="share-preview" id="sharePreview"><div class="placeholder">正在生成…</div></div>
    <div class="row">
      <a class="btn" id="downloadCard" download aria-disabled="true">下载 PNG</a>
      <button class="btn ghost" id="regenCard" type="button">换一种</button>
    </div>
    <p class="hint center">在微信里打开时，下载可能没反应：长按上面的图片保存即可。</p>`, {
    onClose: () => objectUrl && URL.revokeObjectURL(objectUrl),
  });
  const render = async () => {
    const dl = $("#downloadCard", el);
    dl.setAttribute("aria-disabled", "true");
    try {
      const { renderShareCard } = await import("/share.js");
      const { blob, spec } = await renderShareCard({ origin: location.origin, treeId: id, treeName: name, variant, ornaments });
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      objectUrl = URL.createObjectURL(blob);
      $("#sharePreview", el).innerHTML = `<img src="${objectUrl}" alt="${esc(name)} 的圣诞树分享图" data-qr="${esc(spec.url)}">`;
      dl.href = objectUrl;
      // 用纯 ASCII 文件名：部分安卓 WebView 和下载管理器不认中文的 download 文件名
      dl.download = `christmas-tree-${id}.png`;
      dl.removeAttribute("aria-disabled");
    } catch (e) {
      $("#sharePreview", el).innerHTML = `<div class="placeholder">分享图没生成出来，再试一次</div>`;
    }
  };
  $("#regenCard", el).onclick = () => { variant++; render(); };
  render();
}

// ---------- 联系 / 举报 ----------
function reportPage(params) {
  document.title = "联系 / 举报 · 平安夜圣诞树";
  const tree = /^[A-Za-z0-9]{4,16}$/.test(params.get("tree") || "") ? params.get("tree") : "";
  const msg = /^\d{1,12}$/.test(params.get("msg") || "") ? Number(params.get("msg")) : null;
  app.innerHTML = `<div class="doc-wrap"><a class="chip back" href="/">🎄 回到首页</a></div>
    <section class="card doc">
      <div class="ribbon plain">联系 / 举报</div>
      <p class="doc-meta">举报不合适的内容，或者提出删除数据、隐私相关的请求。</p>
      <form id="reportForm" novalidate>
        <div class="field"><label for="rCat">类型</label>
          <select id="rCat">
            <option value="">请选择</option>
            <option value="illegal">违法违规内容</option>
            <option value="harassment">骚扰、辱骂、威胁</option>
            <option value="privacy">泄露个人信息 / 侵犯隐私</option>
            <option value="contact">删除数据或隐私问题</option>
            <option value="other">其他</option>
          </select></div>
        <div class="field"><label for="rTree">相关的树（选填）</label>
          <input id="rTree" type="text" value="${esc(tree ? `${location.origin}/t/${tree}` : "")}" placeholder="树的分享链接">
          ${msg ? `<p class="hint">已关联第 ${msg} 号留言</p>` : ""}</div>
        <div class="field"><label for="rDetail">具体情况</label>
          <textarea id="rDetail" rows="5" placeholder="请说明是哪条内容、哪里有问题；删除请求请写明你的署名和大致时间"></textarea></div>
        <div class="field"><label for="rContact">你的联系方式（选填，需要回复时填写）</label>
          <input id="rContact" type="text" placeholder="邮箱或其他联系方式"></div>
        <p class="hint">提交的内容只有运营者能看到。请不要在这里填写与问题无关的个人信息。</p>
        <div class="error" id="rErr" role="alert"></div>
        <button class="btn" type="submit">提交</button>
      </form>
    </section>`;
  $("#reportForm").onsubmit = async (e) => {
    e.preventDefault();
    const t = /\/t\/([A-Za-z0-9]{4,16})/.exec($("#rTree").value)?.[1] || (/^[A-Za-z0-9]{4,16}$/.test($("#rTree").value.trim()) ? $("#rTree").value.trim() : null);
    const body = { category: $("#rCat").value, tree: t, message: msg, detail: $("#rDetail").value, contact: $("#rContact").value };
    if (!body.category) return ($("#rErr").textContent = "选一下类型");
    if (!body.detail.trim()) return ($("#rErr").textContent = "写一下具体情况");
    const btn = $("#reportForm .btn"); btn.disabled = true;
    const r = await api("/api/reports", { method: "POST", body: JSON.stringify(body) });
    btn.disabled = false;
    if (!r.ok) return ($("#rErr").textContent = r.data.error || "没提交成功，再试一次");
    $(".card.doc").innerHTML = `<div class="ribbon plain">联系 / 举报</div><h1 class="title" style="margin-top:8px">收到了，谢谢</h1>
      <p class="sub">运营者会尽快查看。${body.contact.trim() ? "需要回复时会通过你留下的方式联系你。" : ""}</p><a class="btn ghost" href="/">回到首页</a>`;
  };
}

// ---------- 小工具 ----------
function fmtTime(ms) {
  // 统一按北京时间显示
  try {
    return new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(ms);
  } catch {
    return new Date(ms).toLocaleString("zh-CN");
  }
}

function bindCopy(root) {
  root.querySelectorAll("[data-copy]").forEach((b) => (b.onclick = () => copy(b.dataset.copy, b.dataset.msg || "已复制")));
}

async function copy(text, msg) {
  try { await navigator.clipboard.writeText(text); }
  catch {
    const t = document.createElement("textarea");
    t.value = text; document.body.appendChild(t); t.select();
    try { document.execCommand("copy"); } catch {}
    t.remove();
  }
  toast(msg);
}

let toastTimer;
function toast(msg) {
  const t = document.getElementById("toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 2600);
}

function snow() {
  const box = document.getElementById("snow");
  const n = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 36;
  for (let i = 0; i < n; i++) {
    const f = document.createElement("i");
    const size = 2 + Math.random() * 5;
    f.style.cssText = `left:${Math.random() * 100}%;width:${size}px;height:${size}px;opacity:${0.3 + Math.random() * 0.6};animation-duration:${8 + Math.random() * 10}s;animation-delay:${-Math.random() * 18}s;--drift:${(Math.random() - 0.5) * 80}px`;
    box.appendChild(f);
  }
}
