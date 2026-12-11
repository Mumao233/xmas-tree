// 全站页脚和备案信息：唯一的数据来源。HTML 页面里只放 <footer id="site-footer"></footer> 占位，
// 由 Worker 在返回页面时注入。

export const SITE = {
  copyright: "© 2026 MUMAO · Christmas Tree Project",
  links: [
    { href: "/privacy", text: "隐私政策" },
    { href: "/terms", text: "使用须知" },
    { href: "/report", text: "联系 / 举报" },
  ],
  // 广东省要求悬挂 ICP 主体备案号（不带 -1 后缀）
  icp: { text: "粤ICP备2026191714号", url: "https://beian.miit.gov.cn/" },
  psb: {
    text: "粤公网安备44010602017996号",
    url: "https://beian.mps.gov.cn/#/query/webSearch?code=44010602017996",
    // 官方图标需要从全国互联网安全管理服务平台下载后放到这里；文件不存在时页脚只显示文字
    icon: "/img/gongan-beian.png",
  },
};

// 只有 BEIAN_HOSTS 里列出的域名才展示备案号。默认不配置 = 不展示，避免把备案号挂到未备案的域名上
// （*.workers.dev、localhost、预览域名都不会展示）。
export function beianEnabled(env, host) {
  const hosts = String(env.BEIAN_HOSTS || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return hosts.includes(String(host || "").toLowerCase());
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export function footerHtml({ beian, psbIcon }) {
  const ext = 'target="_blank" rel="noopener noreferrer"';
  const links = SITE.links.map((l) => `<a href="${l.href}">${esc(l.text)}</a>`).join('<span class="dot" aria-hidden="true">·</span>');
  const beianRow = beian
    ? `<div class="beian">
        <a href="${esc(SITE.icp.url)}" ${ext}>${esc(SITE.icp.text)}</a>
        <a href="${esc(SITE.psb.url)}" ${ext} class="psb">${psbIcon ? `<img src="${esc(SITE.psb.icon)}" width="16" height="16" alt="">` : ""}${esc(SITE.psb.text)}</a>
      </div>`
    : "";
  return `<div class="footer-links">${links}</div>${beianRow}<div class="copyright">${esc(SITE.copyright)}</div>`;
}
