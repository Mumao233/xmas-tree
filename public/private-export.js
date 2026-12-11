import { splitGraphemes } from "./text.js";

// Fetch a bounded, stable range. Only the caller supplies owner authorization.
async function* letters(fetchPage) {
  let after = 0, snapshot = null;
  for (;;) {
    const page = await fetchPage(after, snapshot);
    if (!Array.isArray(page.messages)) throw new Error("来信数据暂时不可用");
    snapshot ??= page.snapshot;
    for (const letter of page.messages) yield letter;
    if (page.nextCursor == null) break;
    if (!Number.isSafeInteger(page.nextCursor) || page.nextCursor <= after) throw new Error("分页未能继续，请重试");
    after = page.nextCursor;
  }
}

const date = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
});
function heading(letter) {
  const author = letter.anonymous ? "匿名朋友（匿名）" : letter.author;
  return author + " · " + date.format(letter.created_at) + "（北京时间）";
}

export async function textFile(name, fetchPage) {
  const parts = ["\uFEFF", name, " 的圣诞来信\r\n"];
  for await (const letter of letters(fetchPage)) {
    parts.push("\r\n", heading(letter), "\r\n", letter.content, "\r\n");
  }
  return new Blob(parts, { type: "text/plain;charset=utf-8" });
}

const WIDTH = 720, MARGIN = 40, LINE = 38, ROWS = 44;
const FONT = '24px "PingFang SC", "Microsoft YaHei", sans-serif';

function* wrap(text, context) {
  for (const para of text.split("\n")) {
    let line = "";
    for (const cluster of splitGraphemes(para)) {
      const next = line + cluster;
      if (line && context.measureText(next).width > WIDTH - 2 * MARGIN) {
        yield line;
        line = cluster;
      } else {
        line = next;
      }
    }
    yield line;
  }
}

async function* imageLines(fetchPage, ctx) {
  for await (const letter of letters(fetchPage)) {
    for (const line of wrap(heading(letter), ctx)) yield { line, heading: true };
    for (const line of wrap(letter.content, ctx)) yield { line };
    yield { line: "" };
  }
}

// Allocate at most one 720 x 1842 canvas. The UI requests the next page after the
// current PNG is saved, and disposes the previous preview URL when it advances.
export async function* imageFiles(name, fetchPage) {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("浏览器无法创建图片，可以改用 TXT");
  ctx.font = FONT;
  const lines = imageLines(fetchPage, ctx);
  try {
    let row = await lines.next(), part = 0;
    do {
      const page = [];
      while (!row.done && page.length < ROWS) {
        page.push(row.value);
        row = await lines.next();
      }
      canvas.width = WIDTH;
      canvas.height = 170 + Math.max(1, page.length) * LINE;
      ctx.fillStyle = "#fffaf0";
      ctx.fillRect(0, 0, WIDTH, canvas.height);
      ctx.fillStyle = "#3b2a1e";
      ctx.font = FONT;
      ctx.fillText(name + " 的圣诞来信", MARGIN, 54, WIDTH - 2 * MARGIN);
      ctx.fillText("第 " + ++part + " 张 · 私人留存", MARGIN, 98);
      page.forEach(({ line, heading }, i) => {
        ctx.fillStyle = heading ? "#9e2a24" : "#3b2a1e";
        ctx.fillText(line, MARGIN, 150 + i * LINE, WIDTH - 2 * MARGIN);
      });
      const blob = await new Promise((resolve, reject) => {
        canvas.toBlob((value) => value ? resolve(value) : reject(new Error("图片生成失败，请重试或选择 TXT")), "image/png");
      });
      yield { blob, part, last: row.done };
    } while (!row.done);
  } finally {
    await lines.return();
    canvas.width = canvas.height = 0;
  }
}
