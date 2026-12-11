import { STYLES, sceneSVG, computeSlots, ornamentSVG, miniBall } from "/art.js";

const app = document.getElementById("app");
const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const store = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} },
};

snow();
route();
// 已经在树页面时再点主人链接，只有 # 变了不会刷新，这里手动重新加载
window.addEventListener("hashchange", () => { if (location.hash.includes("k=")) location.reload(); });

function route() {
  const m = location.pathname.match(/^\/t\/([A-Za-z0-9]{4,16})\/?$/);
  if (m) return treePage(m[1]);
  return homePage();
}

// ---------- API ----------
async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: { "content-type": "application/json", ...(opts.headers || {}) },
  });
  let data = {};
  try { data = await res.json(); } catch {}
  return { ok: res.ok, status: res.status, data };
}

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
      <form id="create" autocomplete="off">
        <div class="field">
          <label for="name">你的名字</label>
          <input id="name" type="text" maxlength="12" placeholder="会写在你的树上" required>
        </div>
        <label class="check"><input id="notify" type="checkbox"> <span>平安夜 20:00 把所有留言发到我的邮箱</span></label>
        <div class="field" id="emailField" hidden>
          <input id="email" type="email" placeholder="you@example.com" inputmode="email">
          <p class="hint">也会马上收到一封带主人链接的邮件，链接丢了能从邮箱找回。</p>
        </div>
        <div class="error" id="err"></div>
        <button class="btn" type="submit">种下我的树 🎄</button>
      </form>
      ${mine.length ? `<div class="mytrees"><div class="hint">这台设备上你种过的树：</div>${mine.map((t) => `<a href="/t/${esc(t.id)}">🎄 ${esc(t.name)} 的圣诞树 →</a>`).join("")}</div>` : ""}
    </section>`;

  const notify = $("#notify"), emailField = $("#emailField");
  notify.onchange = () => { emailField.hidden = !notify.checked; if (notify.checked) $("#email").focus(); };

  $("#create").onsubmit = async (e) => {
    e.preventDefault();
    const btn = e.submitter || $("#create .btn");
    const body = { name: $("#name").value.trim(), notify: notify.checked, email: $("#email").value.trim() };
    if (!body.name) return ($("#err").textContent = "先写上你的名字");
    btn.disabled = true; $("#err").textContent = "";
    const { ok, data } = await api("/api/trees", { method: "POST", body: JSON.stringify(body) });
    btn.disabled = false;
    if (!ok) return ($("#err").textContent = data.error || "没种成功，再试一次");
    store.set(`tk:${data.id}`, data.key);
    store.set("my-trees", [{ id: data.id, name: body.name }, ...mine.filter((t) => t.id !== data.id)].slice(0, 10));
    createdPanel(data.id, data.key, body);
  };
}

function createdPanel(id, key, { name, notify, email }) {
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
      <p class="hint">平安夜 20:00 用它拆信。这台设备已经记住你是主人；换手机或清了浏览器数据，就要靠这个链接${notify ? `（也发到了 ${esc(email)}）` : ""}。</p>
    </div>
    <a class="btn" href="/t/${esc(id)}">去看看我的树 →</a>`;
  bindCopy($(".card"));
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

  const { ok, data: tree } = await api(`/api/trees/${id}`);
  if (!ok) {
    app.innerHTML = `<section class="card" style="margin-top:80px"><div class="ribbon plain">🎄</div>
      <h1 class="title">这棵树不存在</h1><p class="sub">链接可能抄错了。</p><a class="btn" href="/">种一棵自己的树</a></section>`;
    return;
  }

  const state = {
    tree,
    offset: tree.now - Date.now(),
    key: store.get(`tk:${id}`),
    role: "visitor", // visitor | owner-locked | owner-open
    messages: null,
    slots: computeSlots(id),
    mineIds: new Set(store.get(`mine:${id}`, [])),
  };

  if (state.key) {
    const r = await api(`/api/trees/${id}/messages`, { headers: { authorization: `Bearer ${state.key}` } });
    if (r.status === 423) state.role = "owner-locked";
    else if (r.ok) { state.role = "owner-open"; state.messages = r.data.messages; }
    else { store.del(`tk:${id}`); state.key = null; }
  }
  if (state.role !== "visitor") {
    const mine = store.get("my-trees", []);
    if (!mine.some((t) => t.id === id)) store.set("my-trees", [{ id, name: tree.name }, ...mine].slice(0, 10));
  }

  document.title = `${tree.name} 的圣诞树 🎄`;
  renderTree(state);
}

function renderTree(state) {
  const { tree, role } = state;
  const isOwner = role !== "visitor";
  const open = role === "owner-open";

  app.innerHTML = `
    <div class="scene ${open ? "" : "locked"}">
      <svg viewBox="0 0 400 720" role="img" aria-label="${esc(tree.name)} 的圣诞树">${sceneSVG()}<g id="orns"></g></svg>
      <div class="topbar"><a class="chip" href="/">🎄 种一棵</a>${isOwner ? `<span class="chip">🔑 主人</span>` : ""}</div>
    </div>
    <section class="card">
      <div class="ribbon">${esc(tree.name)} 的圣诞树</div>
      <div id="panel"></div>
    </section>
    ${isOwner ? "" : `<div class="foot"><a href="/">我也要种一棵 →</a></div>`}`;

  drawOrnaments(state);
  renderPanel(state);

  $("#orns").addEventListener("click", (e) => {
    const g = e.target.closest(".orn");
    if (g) onOrnament(state, g.dataset.id);
  });
  $("#orns").addEventListener("keydown", (e) => {
    const g = e.target.closest(".orn");
    if (g && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); onOrnament(state, g.dataset.id); }
  });
}

function drawOrnaments(state, dropId) {
  const { slots } = state;
  const list = state.messages || state.tree.ornaments;
  $("#orns").innerHTML = list.map((o, i) => {
    const base = slots[i % slots.length];
    const lap = Math.floor(i / slots.length);
    const pos = lap ? { x: base.x + ((i * 7) % 11) - 5, y: base.y - 10 * lap } : base;
    const cls = ["swing", String(o.id) === String(dropId) ? "drop" : "", state.mineIds.has(o.id) ? "mine" : ""].join(" ");
    return ornamentSVG({ ...pos, style: o.style, label: o.author, id: o.id, cls });
  }).join("");
}

let timer;
function renderPanel(state) {
  clearInterval(timer);
  const { tree, role } = state;
  const panel = $("#panel");
  const n = (state.messages || tree.ornaments).length;
  const remaining = () => tree.unlockAt - (Date.now() + state.offset);

  if (role === "owner-open") {
    panel.innerHTML = `
      <h1 class="title">平安夜快乐 🎄</h1>
      <p class="sub">${n ? `${n} 个圣诞球都拆封了，点树上的球读信。` : "树上还没有圣诞球，把分享链接发给朋友吧。"}</p>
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
       <p class="sub">现在只能看到谁挂了球，内容谁都看不到，包括你。</p>`
    : `<h1 class="title"><em>${esc(tree.name)}</em> 邀请你挂一个圣诞球</h1>
       <p class="sub">写给 Ta 的话只有 Ta 能看，<br>而且要等到 <b>平安夜 20:00</b> 才能拆开。</p>`;

  panel.innerHTML = `${head}
    <div class="stat"><span class="pill gold">🎄 已经有 <b id="count">${n}</b> 个圣诞球</span></div>
    <div class="countdown" id="cd"></div>
    ${role === "owner-locked"
      ? `<button class="btn green" id="share">复制分享链接，叫朋友来挂</button>`
      : `<button class="btn" id="hang">挂一个圣诞球 🎄</button>`}`;

  if ($("#hang")) $("#hang").onclick = () => openHang(state);
  if ($("#share")) $("#share").onclick = () => copy(`${location.origin}/t/${tree.id}`, "分享链接已复制");

  const tick = async () => {
    const ms = remaining();
    if (ms <= 0) {
      clearInterval(timer);
      if (role === "owner-locked") {
        const r = await api(`/api/trees/${tree.id}/messages`, { headers: { authorization: `Bearer ${state.key}` } });
        if (r.ok) { state.role = "owner-open"; state.messages = r.data.messages; renderTree(state); toast("20:00 到了，拆信吧 🎁"); return; }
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

function onOrnament(state, id) {
  const list = state.messages || state.tree.ornaments;
  const idx = list.findIndex((o) => String(o.id) === String(id));
  if (idx < 0) return;
  const o = list[idx];
  if (state.role === "owner-open") return openLetter(state, idx);
  if (state.role === "owner-locked") return toast(`${o.author} 挂的 · 平安夜 20:00 才能拆 🔒`);
  toast(state.mineIds.has(o.id) ? "这是你挂的 ✨" : `${o.author} 挂的圣诞球`);
}

// ---------- 弹窗 ----------
function modal(html) {
  const el = document.createElement("div");
  el.className = "modal";
  el.innerHTML = `<div class="sheet" role="dialog" aria-modal="true"><button class="close" aria-label="关闭">×</button>${html}</div>`;
  const close = () => { el.remove(); document.removeEventListener("keydown", onKey); };
  const onKey = (e) => e.key === "Escape" && close();
  el.addEventListener("click", (e) => { if (e.target === el || e.target.classList.contains("close")) close(); });
  document.addEventListener("keydown", onKey);
  document.body.appendChild(el);
  return { el, close };
}

function openHang(state) {
  const { tree } = state;
  const lastName = store.get("my-name", "");
  const { el, close } = modal(`
    <h2>给 ${esc(tree.name)} 挂一个圣诞球</h2>
    <p class="hint" style="margin-top:6px">🔒 只有 ${esc(tree.name)} 能看，平安夜 20:00 才拆封。</p>
    <form id="hangForm" autocomplete="off">
      <div class="field">
        <label>选一个圣诞球</label>
        <div class="styles">${STYLES.map((s, i) => `<input type="radio" name="style" id="st${i}" value="${i}" ${i === 0 ? "checked" : ""}><label for="st${i}" title="${s.name}">${miniBall(i)}</label>`).join("")}</div>
      </div>
      <div class="field">
        <label for="author">写在球上的名字</label>
        <input id="author" type="text" maxlength="12" value="${esc(lastName)}" placeholder="大家都看得到" required>
      </div>
      <div class="field">
        <label for="content">想对 Ta 说的话</label>
        <textarea id="content" maxlength="300" placeholder="平安夜那天 Ta 才能看到" required></textarea>
        <div class="counter"><span id="len">0</span> / 300</div>
      </div>
      <div class="error" id="herr"></div>
      <button class="btn" type="submit">挂上去 🎄</button>
    </form>`);

  const content = $("#content", el);
  content.oninput = () => ($("#len", el).textContent = [...content.value].length);
  setTimeout(() => (lastName ? content : $("#author", el)).focus(), 50);

  $("#hangForm", el).onsubmit = async (e) => {
    e.preventDefault();
    const btn = $("button[type=submit]", el);
    const body = {
      author: $("#author", el).value.trim(),
      content: content.value.trim(),
      style: Number(new FormData(e.target).get("style")),
    };
    if (!body.author) return ($("#herr", el).textContent = "写上名字，Ta 才知道是谁挂的");
    if (!body.content) return ($("#herr", el).textContent = "留言还是空的");
    btn.disabled = true;
    const { ok, data } = await api(`/api/trees/${tree.id}/messages`, { method: "POST", body: JSON.stringify(body) });
    btn.disabled = false;
    if (!ok) return ($("#herr", el).textContent = data.error || "没挂上，再试一次");

    store.set("my-name", body.author);
    state.mineIds.add(data.id);
    store.set(`mine:${tree.id}`, [...state.mineIds]);
    const orn = { id: data.id, author: data.author, style: data.style };
    if (state.messages) state.messages.push({ ...orn, content: body.content, created_at: Date.now() });
    else tree.ornaments.push(orn);
    close();
    drawOrnaments(state, data.id);
    const c = $("#count"); if (c) c.textContent = (state.messages || tree.ornaments).length;
    toast("挂好啦！平安夜 Ta 就能看到 ✨");
  };
}

function openLetter(state, idx) {
  const list = state.messages;
  const m = list[idx];
  const date = new Date(m.created_at).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
  const { el, close } = modal(`
    <h2>来自 ${esc(m.author)} 的圣诞球</h2>
    <div class="letter">
      <div class="from">${miniBall(Math.min(m.style, STYLES.length - 1))}<span>${esc(m.author)}</span></div>
      <div class="body">${esc(m.content)}</div>
      <div class="date">挂于 ${esc(date)}</div>
    </div>
    <div class="nav">
      <button id="prev" ${idx === 0 ? "disabled" : ""}>← 上一个</button>
      <span class="hint" style="margin:8px 0 0">${idx + 1} / ${list.length}</span>
      <button id="next" ${idx === list.length - 1 ? "disabled" : ""}>下一个 →</button>
    </div>`);
  $("#prev", el).onclick = () => { close(); openLetter(state, idx - 1); };
  $("#next", el).onclick = () => { close(); openLetter(state, idx + 1); };
}

// ---------- 小工具 ----------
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
  toastTimer = setTimeout(() => t.classList.remove("show"), 2400);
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
