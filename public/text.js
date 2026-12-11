// 前后端共用的文本规则：输入框计数、后端校验、主人页字数、邮件字数都走这里，保证同一个数。
// 计数单位是 Unicode 字素簇（用户感知的一个字符）：中文、英文、数字、标点、空格各算 1，
// 👨‍👩‍👧 这类组合 Emoji 也只算 1。

export const MAX_CHARS = 1000;
export const MAX_NAME = 12;
export const ANON_NAME = "匿名朋友";
// 字素簇可以由很多码点组成（比如叠满组合符的「Zalgo」文字），再加一道 UTF-16 长度的硬上限
export const MAX_CODE_UNITS = 8000;

const segmenter =
  typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter("zh", { granularity: "grapheme" })
    : null;

// 去掉控制字符和会把文字方向搞乱的双向控制符；多行文本保留换行和制表符
const CTRL_SINGLE = /[\u0000-\u001F\u007F‪-‮⁦-⁩]/g;
const CTRL_MULTI = /[\u0000-\u0008\u000B-\u001F\u007F‪-‮⁦-⁩]/g;

export function normalizeText(s, { multiline = false } = {}) {
  if (typeof s !== "string") return "";
  return s.replace(/\r\n?/g, "\n").replace(multiline ? CTRL_MULTI : CTRL_SINGLE, "").trim();
}

export function countChars(s) {
  if (!s) return 0;
  if (segmenter) {
    let n = 0;
    for (const _ of segmenter.segment(s)) n++;
    return n;
  }
  return Array.from(s).length; // 极老的浏览器没有 Segmenter，退化为按码点计
}

export function formatNumber(n) {
  return Number(n || 0).toLocaleString("en-US");
}
