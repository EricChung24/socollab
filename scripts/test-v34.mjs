#!/usr/bin/env node
// v0.34：極端資料和空狀態檢查（手機寬度、超長文字、還沒有內容的時候）
//   - 儀表板上方按鈕在手機上全部看得到，不藏在左右滑的那一列
//   - 「更多」選單往左長，不超出螢幕；音效那一排字不折行
//   - 啟動頁「開始」在窄螢幕自己一整排，不被另外兩顆擠小
//   - PM 對話框沒有對話時固定顯示說明，不會一下有一下沒有
//   - 狀態標籤底色不透明、字夠深，在像素風景上也看得清楚
//   - 帳號狀態的長指令名稱只在放不下時才斷，不會把一個字切兩半
//   node scripts/test-v34.mjs   （不連網路、不叫真的 AI；實際畫面在 test-browser.mjs 量）

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
let bad = 0;
const ok = (c, msg) => { console.log((c ? "✔ " : "✖ ") + msg); if (!c) bad++; };
const read = (f) => readFileSync(path.join(ROOT, f), "utf8");

const dash = read("lib/dashboard.mjs"), design = read("lib/design.mjs"), mui = read("lib/master-ui.mjs"), launcher = read("lib/launcher.mjs"), pm = read("lib/pmui.mjs"), polish = read("lib/polish.mjs");

ok(/header \.tgrp\.acts, header \.tgrp\.prefs \{ display: contents; \}/.test(dash) && !/header \.tgrp\.acts \{[^}]*overflow-x: auto/.test(dash), "手機上方按鈕自動換行、全部看得到（不再左右滑）");
ok(/\.morepanel \{ min-width: 240px; max-width: calc\(100vw - 24px\); \}/.test(design) && !/\.morepanel \{ left: 0; right: auto; \}/.test(design), "「更多」選單不超出螢幕");
ok(/\.morepanel \.sfx \.tbtn \{ white-space: nowrap;/.test(mui), "「更多」選單裡「音效」不折成好幾行");
ok(/@media \(max-width: 520px\) \{ \.dock \.btns \{ display: grid; grid-template-columns: 1fr 1fr;[^}]*\} \.dock \.btn\.go \{ grid-column: 1 \/ -1; \}/.test(launcher), "窄螢幕「開始」自己一整排");
ok(/\.acc \.st \.t \{ overflow-wrap: anywhere; \}/.test(launcher) && !/\.acc \.st \.t \{ word-break: break-all; \}/.test(launcher), "帳號狀態的長字只在放不下時才斷");
ok(/if \(!log\.querySelector\("li:not\(\.empty\)"\)\) \{ if \(!emptyLi\)/.test(pm) && !/first\.classList\.contains\("empty"\)\) first\.remove\(\)/.test(pm), "PM 對話框沒有對話時，說明不會被下一次重畫拿掉");
ok(/\.pill \{[^}]*color: color-mix\(in srgb, var\(--st, var\(--muted\)\) 62%, var\(--text, var\(--fg\)\)\); background: color-mix\(in srgb, var\(--st, var\(--muted\)\) 14%, var\(--surface, var\(--bg\)\)\);/.test(polish), "狀態標籤底色不透明、字用內文的深色");
ok(/^0\.(3[4-9]|[4-9]\d)\./.test(JSON.parse(read("package.json")).version), "版本是 0.34.0 以後");

console.log(bad ? `\n✖ ${bad} 項沒過` : "\n✔ 全部通過");
process.exit(bad ? 1 : 0);
