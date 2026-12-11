import { STYLES, sceneSVG, computeSlots, slotFor, ornamentSVG, miniBall } from "/art.js";
import { normalizeText, countChars, formatNumber, MAX_CHARS, MAX_NAME, MAX_CODE_UNITS } from "/text.js";

const app = document.getElementById("app");
const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// SITE_URL is injected by the Worker. Missing metadata uses the fixed public production origin.
const siteOrigin = document.querySelector('meta[name="site-url"]')?.content || "https://tree.mumao.cc";
const publicLink = (id) => siteOrigin + "/t/" + id;
const memory = new Map();
const store = {
  get(k, d = null) { if (memory.has(k)) return memory.get(k); try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { memory.set(k, v); try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
  del(k) { memory.delete(k); try { localStorage.removeItem(k); } catch {} },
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
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timeout = setTimeout(abort, 20_000);
  opts.signal?.addEventListener("abort", abort, { once: true });
  if (opts.signal?.aborted) abort();
  try {
    const res = await fetch(path, {
      ...opts, signal: controller.signal, cache: "no-store", credentials: "same-origin",
      headers: { "content-type": "application/json", ...(opts.headers || {}) },
    });
    const data = await res.json();
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: { error: "网络暂时没有响应，请重试" } };
  } finally {
    clearTimeout(timeout);
    opts.signal?.removeEventListener("abort", abort);
  }
}
const authed = (key) => ({ headers: { authorization: `Bearer ${key}` } });

// ---------- 首页：种树 ----------
function homePage() {
  document.title = "平安夜圣诞树 🎄 挂一句话，20:00 拆封";
  const demo = [
    ["圣诞快乐", 0], ["小雨", 1], ["班长", 3], ["Claude", 2], ["室友", 4], ["阿杰", 5], ["🎁", 0], ["猫猫", 1],
  ];
  const slots = computeSlots("demo-tree");
  const orns = demo.map(([n, s], i) => ornamentSVG({ ...slotFor(slots, i), style: s, label: n, cls: "swing" })).join("");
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
          <input id="name" type="text" placeholder="会写在你的树上" required>
        </div>
        <div class="field">
          <label for="email">你的邮箱（选填，用于接收主人链接、来信提醒和平安夜拆信邮件）</label>
          <input id="email" type="email" placeholder="you@example.com" inputmode="email" autocomplete="email">
        </div>
        <div id="emailOpts" hidden>
          <label class="check small"><input id="optChristmas" type="checkbox" checked> <span>平安夜 20:00 寄给我拆信邮件（来信过多时附查看入口）</span></label>
          <label class="check small"><input id="optRealtime" type="checkbox" checked> <span>有人挂球时提醒我（只说是谁、写了多少字，30 分钟内合并成一封）</span></label>
          <p class="hint">建好后会给这个邮箱发验证码。验证之前只会收到验证码。</p>
        </div>
        <div class="error" id="err" role="alert"></div>
        <button class="btn" type="submit">种下我的树 🎄</button>
        <p class="agree">种树即表示你已阅读并同意 <a href="/terms">使用须知</a> 和 <a href="/privacy">隐私政策</a>（使用 Cloudflare 处理和存储数据，可能涉及境外处理）。</p>
      </form>
      ${mine.length ? `<div class="mytrees"><div class="hint">这台设备上你种过的树：</div>${mine.map((t) => `<a href="/t/${esc(t.id)}">🎄 ${esc(t.name)} 的圣诞树 →</a>`).join("")}</div>` : ""}
    </section>`;

  const emailInput = $("#email");
  emailInput.oninput = () => { $("#emailOpts").hidden = !emailInput.value.trim(); };

  $("#create").onsubmit = async (e) => {
    e.preventDefault();
    const btn = $("#create .btn");
    if (btn.disabled) return;
    if ($("#name").value.length > 256) return ($("#err").textContent = "名字编码过长，请缩短后重试");
    const name = normalizeText($("#name").value);
    const email = emailInput.value.trim();
    const err = (m) => ($("#err").textContent = m);
    if (!name) return err("先写上你的名字");
    if (name.length > 256 || countChars(name) > MAX_NAME) return err(`名字最多 ${MAX_NAME} 个字`);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return err("邮箱格式不太对");
    btn.disabled = true; btn.textContent = "正在种树…"; err("");
    const opts = { email, christmas: $("#optChristmas").checked, realtime: $("#optRealtime").checked };
    const { ok, data } = await api("/api/trees", { method: "POST", body: JSON.stringify({ name, ...(email ? opts : {}) }) });
    if (!ok) { btn.disabled = false; btn.textContent = "种下我的树 🎄"; return err(data.error || "没种成功，再试一次"); }
    const remembered = store.set(`tk:${data.id}`, data.key);
    store.set("my-trees", [{ id: data.id, name }, ...mine.filter((t) => t.id !== data.id)].slice(0, 10));
    createdPanel(data.id, data.key, name, email ? { ...opts, verification: data.verification } : null, remembered);
  };
}

function createdPanel(id, key, name, emailOpts, remembered) {
  const share = publicLink(id);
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
    <a class="btn ghost" id="goTree" href="${esc(remembered ? share : owner)}">去看看我的树 →</a>`;
  bindCopy($(".card"));
  $("#copyOwner").onclick = async () => { if (await copy(owner, "主人链接已复制，记得存到备忘录或收藏夹")) $("#savedOwner").checked = true; };
  $("#makeCard").onclick = () => openShareCard({ id, name, ornaments: [] });
  // 离开页面前，如果还没确认保存过主人链接，提醒一次
  const warn = (e) => { if (!$("#savedOwner")?.checked) { e.preventDefault(); e.returnValue = ""; } };
  window.addEventListener("beforeunload", warn);
  $("#goTree").onclick = (e) => {
    if (!$("#savedOwner").checked && !confirm("还没确认保存主人链接。换设备或清理浏览器后需要用它打开。继续吗？")) e.preventDefault();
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
    const retry = document.createElement("button");
    retry.className = "linklike";
    retry.type = "button";
    retry.textContent = "重新发送验证码";
    retry.onclick = () => emailFlow(box, tree, { email, christmas, realtime }, onDone);
    box.append(retry);
    return;
  }
  verifyStep(box, tree, { email, christmas, realtime }, start.data, onDone);
}

function verifyStep(box, tree, opts, sent, onDone) {
  box.innerHTML = `<div class="linkbox verify"></div>`;
  box.querySelector(".verify").innerHTML = `
    <div class="k">✉️ 验证邮箱</div>
    <p class="hint" style="margin-top:4px">${sent.delivery === "uncertain" ? "发送结果待确认，请查看" : "验证码已发到"} <b>${esc(sent.email)}</b>，10 分钟内有效。没收到的话看看垃圾箱。</p>
    <div class="code-row">
      <input id="code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="6 位验证码" aria-label="验证码">
      <button class="btn green" id="vbtn" type="button">验证</button>
    </div>
    <div class="error" id="verr" role="alert"></div>
    <button class="linklike" id="resend" type="button" disabled></button>`;

  let left = sent.cooldown || 60;
  const resend = box.querySelector("#resend");
  const tick = () => {
    if (!resend.isConnected) return;
    resend.disabled = left > 0;
    resend.textContent = left > 0 ? `${left} 秒后可以重新发送` : "没收到？重新发送";
    if (left-- > 0) setTimeout(tick, 1000);
  };
  if (opts) tick();
  resend.onclick = () => emailFlow(box, tree, opts, onDone);
  if (!opts) resend.hidden = true;

  const codeInput = box.querySelector("#code");
  codeInput.focus();
  const submit = async () => {
    const btn = box.querySelector("#vbtn");
    if (btn.disabled) return;
    if (!/^\d{6}$/.test(codeInput.value)) { box.querySelector("#verr").textContent = "请输入 6 位验证码"; return; }
    btn.disabled = true;
    const r = await api(`/api/trees/${tree.id}/email/verify`, {
      method: "POST", ...authed(tree.key), body: JSON.stringify({ code: codeInput.value }),
    });
    if (!btn.isConnected) return;
    btn.disabled = false;
    if (!r.ok) { box.querySelector("#verr").textContent = r.data.error || "验证没通过"; return; }
    const note = r.data.createdMail === "sent"
      ? "确认邮件（含分享链接和主人链接）已经发出。它只是备份，主人链接请仍然自己保存好。"
      : r.data.createdMail === "uncertain" ? "确认邮件的发送结果待确认，主人链接请自己收好。" : "确认邮件暂时未发出，可在主人设置中重发。";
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
    const persisted = store.set(`tk:${id}`, hashKey);
    // The WebView share menu can copy the entire visible address, including its
    // fragment. Preserve a blocked-storage owner's access across reloads in the
    // current history entry while removing the key from the displayed URL.
    history.replaceState(persisted ? null : { ownedTree: id, ownerKey: hashKey }, "", location.pathname);
  } else if (history.state?.ownedTree === id && typeof history.state.ownerKey === "string") {
    store.set(`tk:${id}`, history.state.ownerKey);
  }

  const { ok, status, data: tree } = await api(`/api/trees/${id}`);
  if (!ok) {
    app.innerHTML = `<section class="card" style="margin-top:80px"><div class="ribbon plain">🎄</div>
      <h1 class="title">${status === 404 ? "这棵树不存在" : "树暂时打不开"}</h1>
      <p class="sub">${status === 404 ? "链接可能抄错了。" : esc(tree.error || "过一会儿再刷新试试。")}</p>
      ${status === 404 ? "" : '<button class="btn" id="tryTree">重试</button>'}<a class="btn" href="/">种一棵自己的树</a></section>`;
    if ($("#tryTree")) $("#tryTree").onclick = () => treePage(id);
    return;
  }

  const state = {
    tree,
    offset: tree.now - performance.now(),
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
    else {
      app.innerHTML = '<section class="card"><p role="alert">暂时无法加载主人来信。</p><button class="btn" id="retryOwner">重试</button></section>';
      $("#retryOwner").onclick = () => treePage(id);
      return;
    }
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
  state.offset = data.now - performance.now();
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

  }

  startTreeTimers(state);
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
    const pos = slotFor(slots, i);
    const cls = ["swing", newIds.has(String(o.id)) ? "drop" : "", state.mineIds.has(o.id) ? "mine" : ""].join(" ");
    return ornamentSVG({ ...pos, style: o.style, label: o.author, id: o.id, cls });
  }).join("");
}

function renderPanel(state) {
  const { tree, role } = state;
  const panel = $("#panel");
  const n = ornamentList(state).length;
  const shareBtn = `<div class="row"><button class="btn green" id="share">复制分享链接</button><button class="btn gold" id="makeCard">生成分享图</button></div>`;

  if (role === "owner-open") {
    panel.innerHTML = `
      <h1 class="title">平安夜快乐 🎄</h1>
      <p class="sub">${n ? `${n} 封来信都拆封了。点树上的球，或者下面的信封读信。` : "树上还没有圣诞球，把分享链接发给朋友吧。"}</p>
      <div class="row">
        ${n ? `<button class="btn" id="readAll">从第一封读起</button>` : ""}
        <button class="btn ghost" id="share">复制分享链接</button>
      </div><div class="row"><button class="btn gold" id="makeCard">生成分享图</button><button class="btn ghost" id="exportLetters">导出私人来信</button></div>`;
    $("#makeCard").onclick = () => openShareCard({ id: tree.id, name: tree.name, ornaments: state.tree.ornaments });
    $("#exportLetters").onclick = () => openPrivateExport(state);
    if (n) $("#readAll").onclick = () => openLetter(state, 0);
    $("#share").onclick = () => copy(publicLink(tree.id), "分享链接已复制");
    return;
  }

  const head = role === "owner-locked"
    ? `<h1 class="title">信都封着，<em>平安夜 20:00</em> 拆</h1>
       <p class="sub">现在可以查看署名、时间和字数。<br>正文到拆信时间才能打开。</p>`
    : `<h1 class="title"><em>${esc(tree.name)}</em> 邀请你挂一个圣诞球</h1>
       <p class="sub">其他访客看不到你写的话，<br>树主人要等到 <b>平安夜 20:00</b> 才能拆开。</p>`;

  panel.innerHTML = `${head}
    <div class="stat"><span class="pill gold">🎄 已经有 <b id="count">${n}</b> 个圣诞球</span></div>
    <div class="countdown" id="cd" aria-label="距离拆封"></div>
    ${role === "owner-locked" ? shareBtn : `<button class="btn" id="hang">挂一个圣诞球 🎄</button>`}`;

  if ($("#hang")) $("#hang").onclick = () => openHang(state);
  if ($("#share")) $("#share").onclick = () => copy(publicLink(tree.id), "分享链接已复制");
  if ($("#makeCard")) $("#makeCard").onclick = () => openShareCard({ id: tree.id, name: tree.name, ornaments: state.tree.ornaments });

}

function updateCountdown(state) {
  const cd = $("#cd");
  if (!cd) return;
  const ms = Math.max(0, state.tree.unlockAt - (performance.now() + state.offset));
  if (!ms) {
    cd.textContent = state.tree.unlocked ? "🎁 已经拆封啦" : "正在向服务器确认拆信时间…";
    return;
  }
  const s = Math.floor(ms / 1000);
  const parts = [[Math.floor(s / 86400), "天"], [Math.floor(s / 3600) % 24, "时"], [Math.floor(s / 60) % 60, "分"], [s % 60, "秒"]];
  cd.innerHTML = parts.map(([v, u]) => `<div><b>${String(v).padStart(2, "0")}</b><span>${u}</span></div>`).join("");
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
    <p class="hint center">${unlocked ? "点信封读信。" : "正文在平安夜 20:00 之前不会离开服务器。页面打开时会自动更新。"}</p>`;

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

// A single visible-page loop owns both the countdown and the owner poll.
function startTreeTimers(state) {
  state.stopTimers?.();
  let timer, pending, stopped = false, failures = 0;
  let quietSince = performance.now(), nextPoll = quietSince + 60_000;
  let unlockChecked = false;
  const tick = async () => {
    if (stopped || document.hidden || pending) return;
    updateCountdown(state);
    const time = performance.now();
    const atUnlock = time + state.offset >= state.tree.unlockAt;
    const ownerDue = state.owner && (time >= nextPoll || (state.role === "owner-locked" && atUnlock && !unlockChecked));
    const publicDue = !state.owner && atUnlock && !state.tree.unlocked && (!unlockChecked || time >= nextPoll);
    if (ownerDue || publicDue) {
      unlockChecked = atUnlock;
      const controller = new AbortController();
      pending = controller;
      nextPoll = time + 60_000;
      const since = state.owner?.revision == null ? "" : "?since=" + encodeURIComponent(state.owner.revision);
      const path = `/api/trees/${state.tree.id}` + (ownerDue ? "/owner" + since : "");
      const r = await api(path, { ...(ownerDue ? authed(state.key) : {}), signal: controller.signal });
      if (stopped || controller.signal.aborted) return;
      pending = null;
      if (r.ok) {
        failures = 0;
        state.offset = r.data.now - performance.now();
        state.tree.unlocked = r.data.unlocked;
        if (!ownerDue) updateCountdown(state);
        if (ownerDue && !r.data.unchanged) {
          const before = new Set(state.owner.letters.map((l) => l.id));
          const fresh = new Set(r.data.letters.filter((l) => !before.has(l.id)).map((l) => String(l.id)));
          const wasLocked = state.role === "owner-locked";
          applyOwner(state, r.data);
          if (r.data.unlocked && wasLocked) { renderTree(state); toast("20:00 到了，拆信吧 🎁"); return; }
          if (fresh.size) {
            quietSince = performance.now();
            toast(`新收到 ${fresh.size} 封来信 ✨`);
          }
          state.seenId = store.get(`seen:${state.tree.id}`, 0);
          drawOrnaments(state, fresh);
          renderLetters(state);
          if ($("#count")) $("#count").textContent = r.data.count;
          if (state.role === "owner-open") renderPanel(state);
        }
      } else {
        failures++;
      }
      nextPoll = performance.now() + (failures ? Math.min(900_000, 60_000 * 2 ** Math.min(failures, 4)) : performance.now() - quietSince > 600_000 ? 180_000 : 60_000);
    }
    if (!stopped && !document.hidden && (state.owner || !state.tree.unlocked)) {
      timer = setTimeout(tick, atUnlock ? Math.max(1000, nextPoll - performance.now()) : 1000);
    }
  };
  const pause = () => { clearTimeout(timer); pending?.abort(); pending = null; };
  const resume = () => {
    if (document.hidden) { pause(); return; }
    clearTimeout(timer);
    if (!pending && !stopped) tick();
  };
  state.stopTimers = () => {
    stopped = true;
    pause();
    document.removeEventListener("visibilitychange", resume);
    window.removeEventListener("pagehide", pause);
    window.removeEventListener("pageshow", resume);
  };
  document.addEventListener("visibilitychange", resume);
  window.addEventListener("pagehide", pause);
  window.addEventListener("pageshow", resume);
  tick();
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
  const priorFocus = document.activeElement;
  const title = $("h2", el);
  if (title) { title.id = "dialog-" + uuid(); $(".sheet", el).setAttribute("aria-labelledby", title.id); }
  document.body.style.overflow = "hidden";
  const close = () => {
    if (!el.isConnected) return;
    el.remove();
    document.body.style.overflow = prevOverflow;
    document.removeEventListener("keydown", onKey);
    if (priorFocus?.isConnected) priorFocus.focus({ preventScroll: true });
    onClose?.();
  };
  const onKey = (e) => {
    if (document.querySelector(".modal:last-of-type") !== el) return;
    if (e.key === "Escape") { e.preventDefault(); close(); return; }
    if (e.key !== "Tab") return;
    const focusable = [...el.querySelectorAll("button:not([disabled]),input:not([disabled]),textarea,a[href],select")].filter((x) => x.getClientRects().length);
    const first = focusable[0], last = focusable[focusable.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
    if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
  };
  el.addEventListener("click", (e) => { if (e.target === el || e.target.classList.contains("close")) close(); });
  // 手机键盘弹出时，把正在输入的框滚到可见区域
  el.addEventListener("focusin", (e) => {
    if (e.target.matches("input, textarea")) setTimeout(() => e.target.scrollIntoView({ block: "center", behavior: "smooth" }), 280);
  });
  document.addEventListener("keydown", onKey);
  document.body.appendChild(el);
  $(".close", el).focus({ preventScroll: true });
  return { el, close };
}

function openHang(state) {
  const { tree } = state;
  const lastName = store.get("my-name", "");
  let lastPayload = "", requestId;
  const { el, close } = modal(`
    <h2>给 ${esc(tree.name)} 挂一个圣诞球</h2>
    <p class="hint" style="margin-top:6px">🔒 正文不公开。${esc(tree.name)} 要到平安夜 20:00 才能拆封。</p>
    <form id="hangForm" autocomplete="off" novalidate>
      <div class="field">
        <label>选一个圣诞球</label>
        <div class="styles">${STYLES.map((s, i) => `<input type="radio" name="style" id="st${i}" value="${i}" ${i === 0 ? "checked" : ""}><label for="st${i}" title="${s.name}">${miniBall(i)}</label>`).join("")}</div>
      </div>
      <div class="field">
        <label for="author">写在球上的名字</label>
        <input id="author" type="text" value="${esc(lastName)}" placeholder="大家都看得到">
        <label class="check small" style="margin-top:8px"><input id="anon" type="checkbox"> <span>匿名挂（球上写「匿名朋友」，不保存输入框里的名字）</span></label>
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
    if (btn.disabled) return;
    const err = (m) => ($("#herr", el).textContent = m);
    if (!anon.checked && author.value.length > 256) return err("名字编码过长，请缩短后重试");
    const name = anon.checked ? "" : normalizeText(author.value);
    if (content.value.length > MAX_CODE_UNITS) return err("文字编码过长，请缩短组合字符或空白");
    const text = normalizeText(content.value, { multiline: true });
    if (!anon.checked && !name) return err("写上名字，或者选择匿名");
    if (!anon.checked && (name.length > 256 || countChars(name) > MAX_NAME)) return err(`名字最多 ${MAX_NAME} 个字`);
    if (!text.trim()) return err("留言还是空的");
    if (countChars(text) > MAX_CHARS) return err(`最多 ${formatNumber(MAX_CHARS)} 字`);
    btn.disabled = true; btn.textContent = "正在挂…"; err("");
    const message = { author: anon.checked ? "" : name, anonymous: anon.checked, content: text, style: Number(new FormData(e.target).get("style")) };
    const payload = JSON.stringify(message);
    if (lastPayload !== payload) { lastPayload = payload; requestId = uuid(); }
    const { ok, data } = await api(`/api/trees/${tree.id}/messages`, {
      method: "POST", body: JSON.stringify({ ...message, requestId }),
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

// Keep the full draft visible so users can correct oversized input, including IME composition.
function bindCharLimit(ta, counterEl, lenEl, tipEl) {
  const update = () => {
    const oversized = ta.value.length > MAX_CODE_UNITS;
    const n = oversized ? null : countChars(normalizeText(ta.value, { multiline: true }));
    lenEl.textContent = oversized ? "超长" : n;
    counterEl.classList.toggle("near", n != null && n >= MAX_CHARS - 100 && n < MAX_CHARS);
    counterEl.classList.toggle("full", oversized || n >= MAX_CHARS);
    tipEl.textContent = oversized ? "文字编码过长，请缩短组合字符或空白。" : n > MAX_CHARS ? "超过 1,000 字，请删短后提交。" : "";
    tipEl.hidden = !tipEl.textContent;
    ta.setAttribute("aria-invalid", String(oversized || n > MAX_CHARS));
  };
  ta.addEventListener("input", update);
  ta.addEventListener("compositionend", update);
  update();
}

function openLetter(state, idx) {
  const list = state.owner?.letters || [];
  const m = list[idx];
  if (!m) return;
  const controller = new AbortController();
  const { el, close } = modal(`
    <h2>来自 ${esc(m.author)} 的圣诞球</h2>
    <div class="letter">
      <div class="from">${miniBall(Math.min(m.style, STYLES.length - 1))}<span>${esc(m.author)}</span><small>${formatNumber(m.chars)} 字</small></div>
      <div class="body" role="status"></div>
      <button id="retryLetter" class="linklike" hidden type="button">重新读取这封信</button>
      <div class="date">挂于 ${esc(fmtTime(m.created_at))}</div>
    </div>
    <a class="linklike" href="/report?tree=${esc(state.tree.id)}&msg=${m.id}">这封信有问题？举报</a>
    <div class="nav">
      <button id="prev" ${idx === 0 ? "disabled" : ""}>← 上一封</button>
      <span class="hint" style="margin:8px 0 0">${idx + 1} / ${list.length}</span>
      <button id="next" ${idx === list.length - 1 ? "disabled" : ""}>下一封 →</button>
    </div>`, { onClose: () => controller.abort() });
  const body = $(".letter .body", el), retry = $("#retryLetter", el);
  const load = async () => {
    retry.hidden = true;
    body.textContent = "正在读取来信…";
    const r = await api(`/api/trees/${state.tree.id}/letters/${m.id}`, { ...authed(state.key), signal: controller.signal });
    if (controller.signal.aborted) return;
    if (r.ok && typeof r.data.letter?.content === "string") {
      body.textContent = r.data.letter.content;
    } else {
      body.textContent = r.data.error || "暂时无法读取这封信";
      retry.hidden = false;
    }
  };
  retry.onclick = load;
  if (typeof m.content === "string") body.textContent = m.content;
  else load();
  $("#prev", el).onclick = () => { close(); openLetter(state, idx - 1); };
  $("#next", el).onclick = () => { close(); openLetter(state, idx + 1); };
}

// ---------- 邮件设置（主人） ----------
function openMailSettings(state) {
  const tree = { id: state.tree.id, key: state.key };
  const e = state.owner.email;
  const ownerLink = `${publicLink(tree.id)}#k=${tree.key}`;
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
      <p class="hint">确认后会删除在线树、留言和绑定邮箱；备份及已送达邮件的保留情况见隐私政策。</p>
    </div>`);
  const body = $("#mailBody", el);
  $("#copyOwnerLink", el).onclick = () => copy(ownerLink, "主人链接已复制");
  $("#settingsCard", el).onclick = () => { close(); openShareCard({ id: tree.id, name: state.tree.name, ornaments: state.tree.ornaments }); };
  $("#deleteTree", el).onclick = async () => {
    const typed = prompt(`确定要删除吗？请输入树名「${state.tree.name}」确认。在线页面和来信将停止访问。`);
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
      ${e.pending ? `<p class="hint">待验证邮箱：${esc(e.pending)}。可重新输入地址并发码。</p>` : ""}
      <div class="field"><label for="mEmail">接收邮件的地址</label><input id="mEmail" type="email" placeholder="you@example.com" inputmode="email" autocomplete="email"></div>
      <label class="check small"><input id="mChristmas" type="checkbox" checked> <span>平安夜 20:00 寄给我拆信邮件（来信过多时附查看入口）</span></label>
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
      <label class="switch"><input id="sChristmas" type="checkbox" ${e.christmas ? "checked" : ""}><span></span><b>平安夜拆信邮件</b><small>20:00 寄送来信，内容过长时附查看入口</small></label>
      <label class="switch"><input id="sRealtime" type="checkbox" ${e.realtime ? "checked" : ""}><span></span><b>新来信提醒</b><small>只说是谁、写了多少字，30 分钟内合并成一封</small></label>
      ${e.pending ? `<p class="hint">正在等待验证 ${esc(e.pending)}，验证前继续使用原地址。</p>` : ""}
      <button class="btn ghost" id="resendConfirmation" type="button">重发创建确认邮件</button>
      <div class="row"><button class="btn ghost" id="change" type="button">换个邮箱</button><button class="btn ghost" id="remove" type="button">解绑邮箱</button></div>`;
    const save = async (field, input) => {
      input.disabled = true;
      const r = await api(`/api/trees/${tree.id}/settings`, { method: "POST", ...authed(tree.key), body: JSON.stringify({ [field]: input.checked }) });
      input.disabled = false;
      if (!r.ok) {
        input.checked = !input.checked;
        if (r.status === 409) { await refresh(); close(); openMailSettings(state); }
        toast(r.data.error || "没保存上");
        return;
      }
      e[field] = input.checked;
      toast(input.checked ? "打开了" : "关掉了");
    };
    $("#resendConfirmation", el).onclick = async (ev) => {
      const btn = ev.currentTarget;
      btn.disabled = true;
      const r = await api(`/api/trees/${tree.id}/email/confirmation`, { method: "POST", ...authed(tree.key), body: "{}" });
      btn.disabled = false;
      toast(r.ok ? (r.data.createdMail === "sent" ? "确认邮件已提交发送" : "发送结果待确认，请查看邮箱") : r.data.error || "暂时无法重发");
    };
    $("#sChristmas", el).onchange = (ev) => save("christmas", ev.target);
    $("#sRealtime", el).onchange = (ev) => save("realtime", ev.target);
    $("#change", el).onclick = bindForm;
    $("#remove", el).onclick = async () => {
      const r = await api(`/api/trees/${tree.id}/email/remove`, { method: "POST", ...authed(tree.key), body: "{}" });
      if (!r.ok) return toast(r.data.error || "没解绑成功");
      await refresh(); close(); toast("邮箱已解绑。已提交发送的邮件仍可能到达。");
    };
  };

  if (e.verified) bindVerified(); else bindForm();
  if (e.pending) {
    const verifyBox = document.createElement("div");
    body.prepend(verifyBox);
    const verify = document.createElement("button");
    verify.type = "button"; verify.className = "btn ghost"; verify.textContent = "输入已收到的验证码";
    verifyBox.append(verify);
    verify.onclick = () => verifyStep(verifyBox, tree, null, { email: e.pending }, async () => {
      await refresh(); close(); toast("邮箱验证好了");
    });
    if (!e.verified) {
      const cancel = document.createElement("button");
      cancel.type = "button"; cancel.className = "linklike"; cancel.textContent = "取消待验证邮箱";
      cancel.onclick = async () => {
        const r = await api(`/api/trees/${tree.id}/email/remove`, { method: "POST", ...authed(tree.key), body: "{}" });
        if (!r.ok) return toast(r.data.error || "暂时无法取消");
        await refresh(); close(); toast("已取消待验证邮箱");
      };
      body.append(cancel);
    }
  }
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
  let objectUrl = null, variant = 0;
  const { el } = modal(`
    <h2>分享图</h2>
    <p class="hint">二维码指向公开分享页。微信里也可以打开公开页，点右上角菜单分享。</p>
    <label for="cardStyle">海报样式</label>
    <select id="cardStyle"><option value="0">夜蓝</option><option value="1">壁炉</option><option value="2">松林</option></select>
    <div class="share-preview" id="sharePreview" role="status"></div>
    <div class="row">
      <a class="btn" id="downloadCard" download aria-disabled="true">下载 PNG</a>
      <button class="btn ghost" id="regenCard" type="button">换一种</button>
    </div>
    <p class="hint center">微信中可以长按预览图保存。</p>`, {
    onClose: () => { if (objectUrl) URL.revokeObjectURL(objectUrl); },
  });
  const dl = $("#downloadCard", el), button = $("#regenCard", el), styles = $("#cardStyle", el), preview = $("#sharePreview", el);
  let failed = false;
  const render = async () => {
    button.disabled = styles.disabled = true;
    dl.removeAttribute("href");
    dl.setAttribute("aria-disabled", "true");
    preview.innerHTML = '<div class="placeholder">正在生成…</div>';
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = null;
    try {
      const { renderShareCard } = await import("/share.js");
      const { blob, spec } = await renderShareCard({ origin: siteOrigin, treeId: id, treeName: name, variant, ornaments: ornaments.map(({style}) => ({style})) });
      if (!el.isConnected) return;
      objectUrl = URL.createObjectURL(blob);
      preview.innerHTML = `<img src="${objectUrl}" alt="${esc(name)} 的圣诞树分享图" data-qr="${esc(spec.url)}">`;
      dl.href = objectUrl;
      dl.download = `christmas-tree-${id}.png`;
      dl.removeAttribute("aria-disabled");
      button.textContent = "换一种";
      failed = false;
    } catch {
      preview.innerHTML = '<div class="placeholder">分享图暂时无法生成</div>';
      button.textContent = "重新生成";
      failed = true;
    } finally {
      button.disabled = styles.disabled = false;
    }
  };
  button.onclick = () => { if (!failed) variant = (variant + 1) % styles.length; styles.value = String(variant); render(); };
  styles.onchange = () => { variant = Number(styles.value); render(); };
  await render();
}

// ---------- 私人来信导出 ----------
function openPrivateExport(state) {
  const controller = new AbortController();
  let fileUrl = null, iterator = null;
  const revoke = () => { if (fileUrl) URL.revokeObjectURL(fileUrl); fileUrl = null; };
  const { el } = modal(`<h2>保存私人来信</h2>
    <p class="hint">文件包含完整来信与署名。请保存在自己的设备上，转发前先征得来信者同意。</p>
    <div class="row"><button class="btn" id="exportTxt">生成 TXT</button><button class="btn ghost" id="exportPng">生成分段 PNG</button></div>
    <div class="hint" id="exportStatus" role="status"></div>
    <div class="share-preview" id="exportPreview"></div>
    <a class="btn" id="downloadPrivate" hidden>保存文件</a>
    <button class="btn ghost" id="nextPrivate" hidden>生成下一张</button>`, {
    onClose: () => { controller.abort(); revoke(); iterator?.return(); },
  });
  const status = $("#exportStatus", el), download = $("#downloadPrivate", el), preview = $("#exportPreview", el);
  const txt = $("#exportTxt", el), png = $("#exportPng", el), next = $("#nextPrivate", el);
  const fetchPage = async (after, through) => {
    const query = new URLSearchParams({ after: String(after) });
    if (through != null) query.set("through", String(through));
    const r = await api(`/api/trees/${state.tree.id}/export?${query}`, { ...authed(state.key), signal: controller.signal });
    if (!r.ok) throw new Error(r.data.error || "无法读取来信，请重试");
    return r.data;
  };
  async function generate(kind) {
    txt.disabled = png.disabled = next.disabled = true;
    next.hidden = download.hidden = true;
    download.removeAttribute("href");
    preview.replaceChildren();
    revoke();
    status.textContent = "正在生成…";
    try {
      const { textFile, imageFiles } = await import("/private-export.js");
      let blob, filename = "christmas-letters-" + state.tree.id;
      if (kind === "text") {
        await iterator?.return();
        iterator = null;
        blob = await textFile(state.tree.name, fetchPage);
        filename += ".txt";
        status.textContent = "TXT 已生成，按来信顺序保存了完整正文。";
      } else {
        if (kind === "image") {
          await iterator?.return();
          iterator = imageFiles(state.tree.name, fetchPage);
        }
        const file = (await iterator.next()).value;
        blob = file.blob;
        filename += "-" + String(file.part).padStart(3, "0") + ".png";
        status.textContent = `第 ${file.part} 张${file.last ? "（最后一张）" : "，保存后可生成下一张"}。微信中可长按预览图保存。`;
        next.hidden = file.last;
      }
      if (controller.signal.aborted) return;
      fileUrl = URL.createObjectURL(blob);
      download.href = fileUrl;
      download.download = filename;
      download.hidden = false;
      if (kind !== "text") {
        const img = new Image();
        img.alt = "私人来信图片";
        img.src = fileUrl;
        preview.append(img);
      }
    } catch (error) {
      status.textContent = error.message || "生成失败，请重试";
      await iterator?.return();
      iterator = null;
    } finally {
      txt.disabled = png.disabled = next.disabled = false;
    }
  }
  txt.onclick = () => generate("text");
  png.onclick = () => generate("image");
  next.onclick = () => generate("next");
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
          <input id="rTree" type="text" value="${esc(tree ? publicLink(tree) : "")}" placeholder="树的分享链接">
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
    const field = document.createElement("textarea");
    field.value = text;
    field.readOnly = true;
    field.setAttribute("aria-label", "待复制的链接");
    document.body.appendChild(field);
    field.select();
    let copied = false;
    try { copied = document.execCommand("copy"); } catch {}
    field.remove();
    if (!copied) {
      const { el } = modal('<h2>手动复制链接</h2><p class="hint">长按或选中下方全文复制。</p><div class="field" id="manualCopy"></div>');
      $("#manualCopy", el).append(field);
      field.focus();
      field.select();
      field.setSelectionRange(0, field.value.length);
      return false;
    }
  }
  toast(msg);
  return true;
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
