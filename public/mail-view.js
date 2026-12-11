const token = new URLSearchParams(location.hash.slice(1)).get("v");
const tree = location.pathname.split("/").at(-1);
const status = document.querySelector("#state");
const letters = document.querySelector("#letters");
const more = document.querySelector("#more");
let after = 0;

async function showPage() {
  more.disabled = true;
  try {
    const response = await fetch(`/api/trees/${encodeURIComponent(tree)}/mail-view?after=${after}`, {
      method: "POST",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token || ""}` },
      body: "{}",
    });
    const data = await response.json();
    if (!response.ok) {
      status.textContent = data.error || "暂时无法读取来信。";
      more.hidden = response.status < 500;
      return;
    }
    document.querySelector("h1").textContent = `${data.name} 的圣诞来信`;
    status.textContent = data.letters.length
      ? data.scope === "digest"
        ? "这封提醒只提供来信动态。"
        : "来信已拆封，请留意私人内容。"
      : "树上还没有来信。";
    const fragment = document.createDocumentFragment();
    for (const item of data.letters) {
      const p = document.createElement("p");
      const header = document.createElement("strong");
      header.textContent = `${item.author} · ${item.chars} 字 · ${new Date(item.created_at).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}（北京时间）`;
      p.append(header);
      if (data.scope === "christmas") {
        p.style.whiteSpace = "pre-wrap";
        p.append(document.createElement("br"), document.createTextNode(item.content));
      }
      fragment.append(p);
    }
    letters.replaceChildren(fragment);
    after = data.next;
    more.textContent = "下一页";
    more.hidden = after === null;
  } catch {
    status.textContent = "网络连接失败，可以重试。";
    more.textContent = "重试";
    more.hidden = false;
  } finally {
    more.disabled = false;
  }
}
more.addEventListener("click", showPage);
showPage();
