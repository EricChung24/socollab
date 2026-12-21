#!/usr/bin/env node
// v0.32：介面元件（按鈕、文字框、下拉、分段切換、卡片、標籤）換成 third_party/master-ui/ 的元件樣式
//   - 授權檔、出處都在；樣式存在 repo 裡，不連網、不從 CDN 載入，CSP 不用多開網址
//   - 啟動頁、儀表板、介紹頁都載入同一份，原本的樣式包在最弱的 @layer socollab
//   - 元件的顏色接到 SoCollab 的色票（靛紫主色、深淺色切換照舊）
//   - SoCollab 原本的 class（.btn.primary、.tbtn、.sel > select…）都接到對應的元件上
//   - 名稱、logo、像素角色、Lucide 圖示沒有換
//   node scripts/test-v32.mjs   （不連網路、不叫真的 AI）

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
let bad = 0;
const ok = (c, msg) => { console.log((c ? "✔ " : "✖ ") + msg); if (!c) bad++; };
const read = (f) => readFileSync(path.join(ROOT, f), "utf8");

// ── 1. 授權和出處 ──
const DIR = "third_party/master-ui";
ok(existsSync(path.join(ROOT, DIR, "LICENSE")) && /MIT License[\s\S]*Aoyue Design LLC/.test(read(DIR + "/LICENSE")), "元件樣式附原本的 MIT 授權全文");
ok(existsSync(path.join(ROOT, DIR, "THIRD_PARTY_NOTICES.md")), "元件裡圖示的第三方授權說明也附上");
ok(existsSync(path.join(ROOT, DIR, "README.md")), "third_party/master-ui/README.md 寫出出處、版本、改了什麼");
const css = read(DIR + "/master-ui.css");
ok(/^\/\*! @master\/ui \d+\.\d+\.\d+ .*MIT License.*Aoyue Design LLC/.test(css), "樣式檔開頭留著版本和授權聲明");
for (const f of ["README.md", "README.en.md"]) {
  const t = read(f);
  ok(t.includes("third_party/master-ui") && /MIT/.test(t.slice(t.lastIndexOf("third_party/master-ui") - 600)), `${f} 的授權段落寫了元件樣式的出處和授權`);
}

// ── 2. 不連網：樣式裡沒有外部網址，只有內嵌的 data: 圖 ──
const urls = [...css.matchAll(/url\(\s*["']?([^"')]+)/g)].map((m) => m[1]);
ok(urls.length > 0 && urls.every((u) => u.startsWith("data:")), `樣式裡的圖都是內嵌的（${urls.length} 個 data: 圖，沒有外部網址）`);
ok(!/@import/.test(css), "樣式裡沒有 @import");
ok(!/`|\$\{/.test(css), "樣式可以安全放進頁面樣板（沒有反引號和 ${）");

// ── 3. 用到的元件和對應 ──
for (const c of [".sheet", ".btn", ".btn-brand", ".btn-quiet", ".input", ".select", ".segmented", ".segmented-item", ".badge"]) {
  ok(css.includes(":is(" + c + ","), `元件 ${c} 有接上 SoCollab 原本的 class`);
}
const has = (cls, legacy) => new RegExp(":is\\(\\" + cls + ",[^)]*" + legacy.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).test(css);
ok(has(".btn-brand", ".btn.primary") && has(".btn-brand", ".btn.ok") && has(".btn-brand", "#report.tbtn"), "主要按鈕（開始、送出、下載報告）用主色實心");
ok(has(".btn-quiet", ".tbtn"), "工具列按鈕是幽靈樣式");
ok(has(".btn-danger", "button.stop") && has(".btn-primary", "button.stop"), "緊急停止是紅色實心");
ok(has(".select", ".sel>select"), "下拉選單接上元件");
ok(has(".segmented", ".tabbar") && has(".segmented", ".seg") && has(".segmented-item", ".tabbar>.tab"), "儀表板分頁列、二選一切換用分段切換元件");
ok(/\[aria-pressed=true\],\.on/.test(css) && !/\}\.on[{,:]/.test(css), "分段切換認得 SoCollab 的 .on，但不會變成單獨的 .on 選擇器");
ok(!/(^|[{}])\.field[{,:\s]/.test(css) && !/(^|[{}])\.check[{,:\s]/.test(css), "和 SoCollab 撞名的 class（field、check…）改名，不會誤套");
ok(/@keyframes mui-/.test(css) && !/@keyframes (?!mui-)/.test(css), "元件的動畫都加上 mui- 前綴，不會蓋掉 SoCollab 自己的動畫");

// ── 4. 色票接到 SoCollab ──
const { UI_ADAPTER_CSS, UI_LAYER_OPEN, UI_LAYER_CLOSE } = await import("../lib/master-ui.mjs");
for (const [k, v] of [["--color-brand", "var(--accent)"], ["--color-brand-ink", "var(--on-accent)"], ["--color-surface-raised", "var(--surface)"], ["--color-text-strong", "var(--fg)"], ["--color-text-muted", "var(--fg-2)"], ["--color-surface-inset", "var(--bg-2)"], ["--color-line-divider", "var(--border)"], ["--color-danger", "var(--danger)"], ["--color-focus", "var(--accent)"]]) {
  ok(UI_ADAPTER_CSS.includes(`${k}: ${v}`), `元件的 ${k} 接到 SoCollab 的 ${v}`);
}
ok(/--tone: var\(--danger-solid\); --tone-ink: var\(--on-solid\)/.test(UI_ADAPTER_CSS), "紅色實心按鈕用色票裡給實心用的紅（白字對比過 AA）");
ok(!/#[0-9a-f]{3,8}\b|rgba?\(/i.test(UI_ADAPTER_CSS), "接色票的那一段沒有寫死色碼");
ok(UI_LAYER_OPEN.startsWith("@layer socollab, theme, base, defaults, components, utilities;"), "原本的樣式排在最弱的一層，元件的外觀說了算");

// ── 5. 三個頁面都載入 ──
for (const [name, file] of [["啟動頁", "lib/launcher.mjs"], ["儀表板", "lib/dashboard.mjs"], ["介紹頁", "lib/landing.mjs"]]) {
  const src = read(file);
  ok(src.includes("<style>${UI_LAYER_OPEN}") && src.includes("${UI_LAYER_CLOSE}</style>"), `${name}的樣式包進 @layer socollab，後面接元件樣式`);
}
const { landingHtml } = await import("../lib/landing.mjs");
const html = landingHtml("zh", JSON.parse(read("package.json")).version);
ok(html.includes("@layer socollab {") && html.includes("@master/ui") && html.includes("--color-brand: var(--accent)"), "介紹頁的 HTML 裡有元件樣式和色票對應");
ok(!/<link[^>]+stylesheet/i.test(html), "介紹頁沒有從外面載入樣式表");
for (const f of ["docs/launcher.html", "docs/demo.html", "docs/index.html", "docs/en.html", "docs/demo-en.html"]) {
  const t = read(f);
  ok(t.includes("@layer socollab {") && t.includes("@master/ui"), `${f} 已經重新產生，用新的元件樣式`);
}

// ── 6. 沒有換的東西 ──
const tokens = read("lib/tokens.mjs");
ok(/HUE = \{ neutral: 265, accent: 274/.test(tokens), "色票（靛紫主色）沒變");
ok(!/\.btn \{ background: var\(--surface-2\) !important/.test(tokens), "舊的按鈕樣式（!important）拿掉了，不會蓋掉元件");
for (const f of ["lib/pixel.mjs", "lib/icons.mjs", "lib/brand.mjs"]) ok(!read(f).includes("master-ui"), `${f}（像素角色、Lucide 圖示、logo）沒有動`);

console.log(bad ? `\n✖ ${bad} 項沒過` : "\n✔ 全部通過");
process.exit(bad ? 1 : 0);
