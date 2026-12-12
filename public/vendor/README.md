# 第三方代码

- `qrcode.mjs`：qrcode-generator 2.0.4（https://github.com/kazuhikoarase/qrcode-generator），MIT License，Copyright (c) 2009 Kazuhiko Arase。原样复制自 npm 包 `dist/qrcode.mjs`，未修改。只在生成分享图时按需加载。

- `unicode-segmenter/` 为 npm 包 [unicode-segmenter 0.17.3](https://www.npmjs.com/package/unicode-segmenter/v/0.17.3) 的 grapheme.js、core.js、_grapheme_data.js 及 MIT LICENSE 原件。Worker 和浏览器使用同一份 Unicode 字素规则，包含未提供 Intl.Segmenter 的 WebView。升级时同步替换三个模块并运行字素边界回归。
