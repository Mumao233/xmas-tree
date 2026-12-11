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
        <label class="check"><input id="wantEmail" type="checkbox"> <span>留个邮箱（可选）</span></label>
        <div id="emailField" hidden>
          <div class="field" style="margin-top:10px">
            <input id="email" type="email" placeholder="you@example.com" inputmode="email" autocomplete="email">
          </div>
          <label class="check small"><input id="optChristmas" type="checkbox" checked> <span>平安夜 20:00 把所有来信完整寄给我</span></label>
          <label class="check small"><input id="optRealtime" type="checkbox" checked> <span>有人挂球时提醒我（只说是谁、写了多少字，30 分钟内合并成一封）</span></label>
          <p class="hint">会先发一个验证码。验证之前，这个邮箱收不到任何和树有关的内容。</p>
        </div>
        <div class="error" id="err" role="alert"></div>
        <button class="btn" type="submit">种下我的树 🎄</button>
      </form>
      ${mine.length ? `<div class="mytrees"><div class="hint">这台设备上你种过的树：</div>${mine.map((t) => `<a href="/t/${esc(t.id)}">🎄 ${esc(t.name)} 的圣诞树 →</a>`).join("")}</div>` : ""}
    </section>`;

  const wantEmail = $("#wantEmail"), emailField = $("#emailField");
  wantEmail.onchange = () => { emailField.hidden = !wantEmail.checked; if (wantEmail.checked) $("#email").focus(); };

  $("#create").onsubmit = async (e) => {
    e.preventDefault();
    const btn = $("#create .btn");
    const name = normalizeText($("#name").value);
    const email = $("#email").value.trim();
    const err = (m) => ($("#err").textContent = m);
    if (!name) return err("先写上你的名字");
    if (countChars(name) > MAX_NAME) return err(`名字最多 ${MAX_NAME} 个字`);
    if (wantEmail.checked && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return err("邮箱格式不太对");
    btn.disabled = true; err("");
    const { ok, data } = await api("/api/trees", { method: "POST", body: JSON.stringify({ name }) });
    if (!ok) { btn.disabled = false; return err(data.error || "没种成功，再试一次"); }
    store.set(`tk:${data.id}`, data.key);
    store.set("my-trees", [{ id: data.id, name }, ...mine.filter((t) => t.id !== data.id)].slice(0, 10));
    createdPanel(data.id, data.key, name, wantEmail.checked ? {
      email, christmas: $("#optChristmas").checked, realtime: $("#optRealtime").checked,
    } : null);
  };
}

function createdPanel(id, key, name, emailOpts) {
  const share = `${location.origin}/t/${id}`;
  const owner = `${share}#k=${key}`;
  $(".card").innerHTML = `
    <div class="ribbon">${esc(name)} 的圣诞树</div>
    <h1 class="title">种好啦 🎉</h1>
    <p class="sub">把第一个链接发给朋友，第二个自己收好。</p>
    <div class="linkbox">
      <div class="k">🎁 分享链接 · 发给朋友挂圣诞球</div>
      <div class="v">${esc(share)}</div>
      <button class="btn green" data-copy="${esc(share)}">复制分享链接</button>
    </div>
    <div class="linkbox secret">
      <div class="k">🔑 主人链接 · 只给自己</div>
      <div class="v">${esc(owner)}</div>
      <button class="btn ghost" data-copy="${esc(owner)}">复制主人链接</button>
      <p class="hint">平安夜 20:00 用它拆信。这台设备已经记住你是主人；换手机或清了浏览器数据，就要靠这个链接。</p>
    </div>
    <div id="verifyBox"></div>
    <a class="btn" href="/t/${esc(id)}">去看看我的树 →</a>`;
  bindCopy($(".card"));
  if (emailOpts) emailFlow($("#verifyBox"), { id, key }, emailOpts);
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
  box.querySelector(".verify").innerHTML = `
    <div class="k">✉️ 验证邮箱</div>
    <p class="hint" style="margin-top:4px">验证码已发到 <b>${esc(start.data.email)}</b>，10 分钟内有效。没收到的话看看垃圾箱。</p>
    <div class="code-row">
      <input id="code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="6 位验证码" aria-label="验证码">
      <button class="btn green" id="vbtn" type="button">验证</button>
    </div>
    <div class="error" id="verr" role="alert"></div>
    <button class="linklike" id="resend" type="button" disabled></button>`;

  let left = start.data.cooldown || 60;
  const resend = box.querySelector("#resend");
  const tick = () => {
    resend.disabled = left > 0;
    resend.textContent = left > 0 ? `${left} 秒后可以重新发送` : "没收到？重新发送";
    if (left-- > 0) setTimeout(tick, 1000);
  };
  tick();
  resend.onclick = () => emailFlow(box, tree, { email, christmas, realtime }, onDone);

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
      ? "主人链接也发到了邮箱，丢了可以从邮件里找回。"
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
      <div class="topbar"><a class="chip" href="/">🎄 种一棵</a>${isOwner ? `<button class="chip" id="mailSettings" type="button">✉️ 邮件</button>` : ""}</div>
    </div>
    <section class="card">
      <div class="ribbon">${esc(tree.name)} 的圣诞树</div>
      <div id="panel"></div>
    </section>
    ${isOwner ? `<section class="card letters-card" id="letters"></section>` : `<div class="foot"><a href="/">我也要种一棵 →</a></div>`}`;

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
  const shareBtn = `<button class="btn green" id="share">复制分享链接，叫朋友来挂</button>`;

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
  const { el, close } = modal(`<h2>邮件设置</h2><div id="mailBody"></div>`);
  const body = $("#mailBody", el);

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
  root.querySelectorAll("[data-copy]").forEach((b) => (b.onclick = () => copy(b.dataset.copy, "已复制")));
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
