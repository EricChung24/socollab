#!/usr/bin/env node
// v0.33：霧面玻璃卡片、底下三色光、按鈕和分頁的彈簧手感、等寬數字（lib/glass.mjs）
//   - 啟動頁、儀表板、介紹頁都吃到（疊在元件樣式和色票後面）
//   - 減少透明度：不透明、不霧化；減少動態效果／動態：關：不縮不彈；不支援霧化的瀏覽器照舊
//   - 只動外觀：不寫死色碼、不動版面屬性、字串可以放進頁面樣板
//   node scripts/test-v33.mjs   （不連網路、不叫真的 AI）

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
let bad = 0;
const ok = (c, msg) => { console.log((c ? "✔ " : "✖ ") + msg); if (!c) bad++; };
const read = (f) => readFileSync(path.join(ROOT, f), "utf8");

const G = await import("../lib/glass.mjs");
const css = G.GLASS_CSS;

// ── 1. 彈簧曲線 ──
const pts = (c) => c.slice(7, -1).split(",").map(Number);
const sp = pts(G.SPRING), soft = pts(G.SPRING_SOFT);
ok(/^linear\(/.test(G.SPRING) && sp[0] === 0 && sp.at(-1) === 1, "按鈕的彈簧曲線從 0 開始、停在 1");
ok(Math.max(...sp) > 1.05 && Math.max(...sp) < 1.2, `按鈕的彈簧會過頭一點再回來（最高 ${Math.max(...sp)}）`);
ok(Math.max(...soft) > 1 && Math.max(...soft) < 1.03, `分頁、展開用的曲線幾乎不回彈（最高 ${Math.max(...soft)}）`);
ok(/@supports not \(transition-timing-function: linear\(0, 1\)\)/.test(css), "不支援 linear() 的瀏覽器有備用曲線");

// ── 2. 玻璃 ──
ok(/backdrop-filter: blur\(var\(--glass-blur\)\)/.test(css) && /-webkit-backdrop-filter/.test(css), "卡片霧化（含 Safari 的寫法）");
ok(/@supports \(\(backdrop-filter: blur\(1px\)\) or \(-webkit-backdrop-filter: blur\(1px\)\)\)/.test(css), "不支援霧化的瀏覽器照原本不透明的樣子");
ok(/inset 0 1px 0 var\(--glass-rim\)/.test(css), "卡片上緣有一道亮邊");
ok(/details\.turn \{ -webkit-backdrop-filter: none; backdrop-filter: none;/.test(css), "每一棒的卡片很多：只透不霧化（省效能）");
ok(/\.agent\.active \{ --glass-base:/.test(css) && /\.line\.on \{ --glass-base:/.test(css), "輪到誰、選到的開發方式：玻璃帶那個顏色");
ok(/var\(--claude/.test(css) && /var\(--codex/.test(css) && /var\(--gemini/.test(css), "底下的三團光是三位 AI 的顏色（從色票拿）");
ok(!/#[0-9a-f]{3,8}\b/i.test(css), "沒有寫死色碼：顏色都從色票拿");

// ── 3. 照顧設定 ──
ok(/@media \(prefers-reduced-transparency: reduce\)[\s\S]*backdrop-filter: none !important/.test(css) && /--glass-glow-1: none/.test(css), "減少透明度：不霧化、不透明、拿掉底下的光");
ok(/@media \(prefers-reduced-motion: no-preference\)/.test(css) && /body:not\(\.still\)/.test(css), "彈簧只在沒有要求減少動態、「動態」開著時才有");
ok(!/transition(-property)?:[^;]*\b(top|left|right|bottom|margin|padding|width|height)\b/.test(css), "彈簧只動 scale、translate、陰影、顏色，不動版面");
ok(/font-variant-numeric: tabular-nums/.test(css), "會跳動的數字用等寬數字");

// ── 4. 接到每一頁 ──
const mu = read("lib/master-ui.mjs");
ok(/import \{ GLASS_CSS \} from "\.\/glass\.mjs"/.test(mu) && /UI_ADAPTER_CSS \+ GLASS_CSS/.test(mu), "玻璃疊在元件樣式和色票後面（啟動頁、儀表板、介紹頁都吃到）");
ok(!/`|\$\{/.test(css), "玻璃的樣式可以放進頁面樣板（沒有反引號）");
const sc = (await import("../lib/scene.mjs")).SCENE_JS;
ok(/var\(--glass-glow-1, none\)/.test(sc) && /"fixed, fixed, fixed, scroll, scroll"/.test(sc), "三團光疊在頁首風景上面、固定在畫面上（不會在風景底下切出一條線）");
const sm = read("lib/smooth.mjs");
ok(/tab-ind\.go \{ transition: transform \.55s var\(--spring-soft/.test(sm), "分頁底下的滑動底色用軟軟停下的曲線");
ok(/CSS\.supports\("transition-timing-function", soft\)/.test(sm), "面板出現：支援的瀏覽器用軟彈簧，不支援照舊");

// ── 5. 文件 ──
for (const [f, re] of [["README.md", /霧面玻璃/], ["README.en.md", /[Ff]rosted/], ["CHANGELOG.md", /## v0\.33\.0[\s\S]*霧面玻璃/], ["CHANGELOG.en.md", /## v0\.33\.0[\s\S]*[Ff]rosted/]]) ok(re.test(read(f)), `${f} 寫了玻璃和彈簧`);
ok(!/[\u4e00-\u9fff]/.test(read("CHANGELOG.en.md").split("## v0.33.0")[1].split("## v0.32.0")[0]), "英文更新紀錄這一版全是英文");

console.log(bad ? `\n✖ ${bad} 項沒過` : "\n✔ 全部通過");
process.exit(bad ? 1 : 0);
