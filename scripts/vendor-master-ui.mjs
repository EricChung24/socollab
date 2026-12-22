#!/usr/bin/env node
// 從 @master/ui 的套件裡，挑出 SoCollab 用得到的元件樣式，存成 third_party/master-ui/master-ui.css。
// 比喻：整本型錄只剪下要用的那幾頁，訂在自己的資料夾裡；不連網、不用 build，畫面直接讀這個檔。
//
//   npm pack @master/ui@2.5.0 && tar xzf master-ui-2.5.0.tgz
//   node scripts/vendor-master-ui.mjs package
//
// 做的事：
//   1. 讀套件裡已經編好的純 CSS（dist/standalone.css），切成一段一段
//   2. 留下色票層（theme、theme.tokens）和要用的元件；元件用到的 @keyframes、@property、@position-try 一起留
//   3. 動畫名稱加上 mui- 前綴，免得和 SoCollab 自己的動畫撞名
//   4. SoCollab 畫面上原本的 class（.btn.primary、.tbtn、.sel > select…）接到對應的元件上，
//      不用改每一個按鈕的 HTML；和 SoCollab 撞名、但沒有要用的 class 改名成 mui-…，不會誤套
//   5. 拿掉註解、壓縮空白；LICENSE 和第三方授權說明一起複製過來
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PKG = path.resolve(process.argv[2] || "package");
const OUT = path.join(ROOT, "third_party", "master-ui");
const pkg = JSON.parse(readFileSync(path.join(PKG, "package.json"), "utf8"));
if (pkg.name !== "@master/ui") throw new Error("不是 @master/ui 的套件資料夾：" + PKG);
const src = readFileSync(path.join(PKG, "dist", "standalone.css"), "utf8");

// ── 用到的元件：第一個選擇器用來認出是哪一段 ──
const PICK = [
  ["surface", /^\.sheet\b/],
  ["button", /^:where\(\.btn\)/],
  ["input", /^\.input\b/],
  ["select", /^\.select\b/],
  ["segmented", /^\.segmented\b/],
  ["badge", /^\.badge\b/],
  ["badge-label", /^\.badge-label\b/],
  ["slider", /^\.slider\b/],
];

// ── SoCollab 原本的 class → Master UI 的元件（只在元件段落裡換，色票不動）──
const TEXT_INPUTS = "input:not([type]),input[type=text],input[type=password],input[type=search],input[type=url],input[type=email],input[type=number],textarea";
const ALIAS = {
  // 按鈕：一般（次要）、主要（SoCollab 的靛紫＝btn-brand）、幽靈（工具列）、危險（紅色實心）、大小
  "btn": ".tbtn,.pause,button.stop,.theme-btn,.rawbtn,button.copy,.pbtn",
  "btn-brand": ".btn.primary,.btn.ok,.btn.go,.btn.main,#report.tbtn,.pause.on",
  "btn-quiet": ".tbtn:not(#report),.btn.ib,.theme-btn,button.copy",
  "btn-primary": ".btn.danger,.btn.bad,button.stop",
  "btn-danger": ".btn.danger,.btn.bad,button.stop",
  "btn-sm": ".btn.sm,.btn.small,.tbtn,.theme-btn,.rawbtn,button.copy",
  "btn-xs": ".pbtn",
  "btn-lg": ".btn.big,.btn.go,.btn.main,.stopbar .stop,.stopbar .pause",
  // 卡片、面板：同一種「紙」（平面、半像素邊線、短陰影）
  "sheet": ".panel,.card,.hud-cell,.agent,.pmwrap>section,.nowbar,.line,details.turn,.morepanel,.dock,.modal-in",
  // 浮在畫面上的：「⋯ 更多」選單、底部的開始列、彈出視窗
  "sheet-floating": ".morepanel,.dock,.modal-in",
  // 卡片裡面再分一格的（子代理、帳號、PRD、進階設定、分工表）：凹進去的一格
  "well": ".pod,.acc,.prd.fold,.card details.more,details.cai,.wtab",
  // 標籤：膠囊形，狀態用語意色
  "badge-pill": ".badge",
  "badge-success": ".badge.b-ok,.badge.b-appr",
  "badge-warning": ".badge.b-warn",
  "badge-info": ".badge.b-cool,.badge.b-run",
  "badge-danger": ".badge.b-bad",
  // 拉桿（音量、重播位置）
  "slider": "input[type=range]",
  // 文字框、下拉
  "input": TEXT_INPUTS,
  "input-auto": "textarea",
  "select": ".sel>select",
  // 分段切換：儀表板的分頁列、「編輯／預覽」這種二選一
  "segmented": ".tabbar,.seg,.pmwrap .tabs",
  "segmented-item": ".tabbar>.tab,.seg>button,.pmwrap .tabs>button",
};
// 和 SoCollab 撞名、但這次不用的 class：改名，免得誤套
const RENAME = ["field", "field-hint", "field-caps", "field-error", "field-help", "fieldset", "fieldset-legend", "check", "tray", "toolbar", "group"];

// ── 切成最外層的一段一段（跳過註解和字串）──
function topLevel(s) {
  const out = []; let i = 0, start = 0, depth = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === "/" && s[i + 1] === "*") { i = s.indexOf("*/", i + 2) + 2; continue; }
    if (c === '"' || c === "'") { let j = i + 1; while (s[j] !== c) { if (s[j] === "\\") j++; j++; } i = j + 1; continue; }
    if (c === "{") depth++;
    else if (c === "}") { depth--; if (depth === 0) { out.push(s.slice(start, i + 1).trim()); start = i + 1; } }
    else if (c === ";" && depth === 0) { out.push(s.slice(start, i + 1).trim()); start = i + 1; }
    i++;
  }
  return out;
}
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").trim();
const chunks = topLevel(src).map(strip).filter(Boolean);

const keep = [];
const theme = chunks.filter((c) => /^@layer theme(\.tokens)?\s*\{/.test(c));
if (theme.length < 2) throw new Error("找不到色票層");
const comps = chunks.filter((c) => c.startsWith("@layer components.ui"));
for (const [name, re] of PICK) {
  const c = comps.find((x) => re.test(x.slice(x.indexOf("{") + 1).trim()));
  if (!c) throw new Error("找不到元件：" + name);
  keep.push([name, c]);
}

// 元件用到的動畫、@property、@position-try
const used = keep.map(([, c]) => c).join("\n");
const extras = chunks.filter((c) => {
  const m = c.match(/^@(keyframes|property|position-try)\s+([\w-]+)/);
  return m && new RegExp("(^|[^\\w-])" + m[2] + "(?![\\w-])").test(used);
});

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function alias(css, name) {
  // 先改名撞名的 class
  for (const n of RENAME) css = css.replace(new RegExp("\\." + esc(n) + "(?![\\w-])", "g"), ".mui-" + n);
  // 再把 SoCollab 的 class 接上去：.btn → :is(.btn,.tbtn,…)
  for (const [cls, extra] of Object.entries(ALIAS)) {
    css = css.replace(new RegExp("\\." + esc(cls) + "(?![\\w-])", "g"), ":is(." + cls + "," + extra + ")");
  }
  // 分段切換：SoCollab 用 .on 表示「選中」。只加在 :is(…)、:not(…) 的清單裡，不會變成單獨的 .on 選擇器
  if (name === "segmented") css = css.replace(/([(,])\s*(\[aria-pressed=("?)true\3\])/g, "$1$2,.on");
  return css;
}
const keyframeNames = extras.map((c) => c.match(/^@keyframes\s+([\w-]+)/)?.[1]).filter(Boolean);
// 只改 @keyframes 的名字和 animation／animation-name 裡的名字（像 rotate() 這種函式不能動）
function renameKeyframes(css) {
  const swap = (v) => { for (const k of keyframeNames) v = v.replace(new RegExp("(^|[^\\w-])" + esc(k) + "(?![\\w-])", "g"), "$1mui-" + k); return v; };
  return css
    .replace(/@keyframes\s+([\w-]+)/g, (m, k) => (keyframeNames.includes(k) ? "@keyframes mui-" + k : m))
    .replace(/(animation(?:-name)?\s*:)([^;}]*)/g, (m, p, v) => p + swap(v));
}
const min = (s) => s.replace(/\s+/g, " ").replace(/\s*([{};,>])\s*/g, "$1").replace(/;}/g, "}").trim();

const header = `/*! @master/ui ${pkg.version} (Moonstone / Obsidian) — subset for SoCollab: ${keep.map(([n]) => n).join(", ")} | MIT License | Copyright (c) Aoyue Design LLC. | https://ui.master.co */`;
const body = [
  ...theme,
  ...extras.map(renameKeyframes),
  ...keep.map(([n, c]) => renameKeyframes(alias(c, n))),
].map(min).join("\n");
// 頁面樣板是 String.raw，裡面不能有反引號和「錢字號加大括號」
if (/`|\$\{/.test(body)) throw new Error("樣式裡有反引號或 ${，不能放進頁面樣板");
mkdirSync(OUT, { recursive: true });
writeFileSync(path.join(OUT, "master-ui.css"), header + "\n" + body + "\n", "utf8");
copyFileSync(path.join(PKG, "LICENSE"), path.join(OUT, "LICENSE"));
copyFileSync(path.join(PKG, "THIRD_PARTY_NOTICES.md"), path.join(OUT, "THIRD_PARTY_NOTICES.md"));
console.log(`✔ third_party/master-ui/master-ui.css：${keep.length} 個元件、${extras.length} 段動畫和屬性，${(Buffer.byteLength(body) / 1024).toFixed(0)} KB`);
