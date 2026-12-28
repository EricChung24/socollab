#!/usr/bin/env node
// v0.37：排版（間距、對齊、層次、分組），配色和角色都不動
//   - 啟動頁：欄位是「標題 → 選單 → 說明」，並排的選單在同一條線上；說明用內文字體
//   - 啟動頁：子代理分身卡分滿一整排；帳號卡的「登入／登出」貼在底部
//   - 儀表板：狀態膠囊排成一排；成果說明的小標題上面空多、下面空少；PM 對話框裡的清單不套泡泡
//   - 儀表板手機：儀表置中在上、兩位 AI 並排
//   - 介紹頁：功能格不留空洞；「要用再打開的選項」自己一組，卡片標題不再重複寫「要用再打開」
//   node scripts/test-v37.mjs   （不連網路、不叫真的 AI；實際畫面在 test-browser.mjs 量）

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { landingHtml } from "../lib/landing.mjs";
import { LAUNCHER_LAYOUT_CSS, DASH_LAYOUT_CSS } from "../lib/layout.mjs";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
let bad = 0;
const ok = (c, msg) => { console.log((c ? "✔ " : "✖ ") + msg); if (!c) bad++; };
const read = (f) => readFileSync(path.join(ROOT, f), "utf8");
const launcher = read("lib/launcher.mjs"), dash = read("lib/dashboard.mjs");

// 排版那一層放在 <style> 的最後面（元件層後面），才說了算
ok(/\$\{UI_LAYER_CLOSE\}\$\{LAUNCHER_LAYOUT_CSS\}<\/style>/.test(launcher), "啟動頁的排版放在樣式最後面");
ok(/\$\{UI_LAYER_CLOSE\}\$\{DASH_LAYOUT_CSS\}<\/style>/.test(dash), "儀表板的排版放在樣式最後面");
for (const [n, css] of [["啟動頁", LAUNCHER_LAYOUT_CSS], ["儀表板", DASH_LAYOUT_CSS]]) {
  ok(!/#[0-9a-f]{3,8}\b|rgba?\(/i.test(css), `${n}的排版沒有寫死顏色（只用色票變數）`);
  ok(!/`|\$\{/.test(css), `${n}的排版字串裡沒有反引號和樣板符號`);
}
ok(/:is\(\.grid2, \.grid3\) > \.field > span:first-child > \.hint[^{]*\{ order: 9;/.test(LAUNCHER_LAYOUT_CSS), "並排欄位的說明排到選單下面");
ok(/\.field \.hint, p\.hint \{ font-family: var\(--font-sans\)/.test(LAUNCHER_LAYOUT_CSS), "長說明用內文字體，不用等寬字");
ok(/\.pool > \.pod \{ flex: 1 1 190px;/.test(LAUNCHER_LAYOUT_CSS) && /\.acc > \.auth \{ margin-top: auto; \}/.test(LAUNCHER_LAYOUT_CSS), "子代理分滿一排、帳號卡登入列貼底");
ok(/\.md-doc > \.md-h \{ margin: 1\.5em 0 \.5em; \}/.test(DASH_LAYOUT_CSS), "成果說明的小標題上面空多、下面空少");
ok(/\.pmlog li li \{[^}]*padding: 0;[^}]*animation: none;/.test(DASH_LAYOUT_CSS), "PM 對話框裡的清單項目不套對話泡泡");
ok(/@media \(max-width: 680px\) \{[\s\S]*\.track \{ grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1fr\)/.test(DASH_LAYOUT_CSS), "手機上兩位 AI 並排");
// 沒有動到配色、角色和玻璃
ok(!/--(accent|bg|fg|surface)[\w-]*\s*:/.test(LAUNCHER_LAYOUT_CSS + DASH_LAYOUT_CSS), "排版沒有改任何色票");
ok(!/backdrop-filter|animation-name|@keyframes/.test(LAUNCHER_LAYOUT_CSS + DASH_LAYOUT_CSS), "排版沒有改毛玻璃和動畫");

// 介紹頁：兩組功能，中英文一樣多；選用的那組 6 張，標題不再重複寫「要用再打開」
for (const lang of ["zh", "en"]) {
  const h = landingHtml(lang, "0.0.0");
  const grids = [...h.matchAll(/<div class="grid( optin)?"[^>]*>([\s\S]*?)<\/div>\s*(?:<h3|<\/div>)/g)];
  const optin = /<div class="grid optin"[^>]*>([\s\S]*?)<\/div>\s*<\/div>\s*<\/section>/.exec(h)?.[1] ?? "";
  const nOpt = (optin.match(/<article class="feat/g) || []).length;
  ok(/<h3 class="grp" id="feat-opt-h">/.test(h) && nOpt === 6, `${lang}：介紹頁「要用再打開的選項」自己一組（${nOpt} 張）`);
  ok(!/（要用再(打開|勾)）|\((opt-in|tick to use)\)<\/h3>/.test(optin), `${lang}：選用功能的卡片標題不再重複寫「要用再打開」`);
  ok(!/>預設關閉，流程不變；|>Off by default, so the flow doesn't change\. /.test(optin), `${lang}：選用功能的卡片不再每張重複「預設關閉」`);
  ok(grids.length >= 1 && /grid-auto-flow: row dense/.test(h), `${lang}：功能格會補滿空格，不留洞`);
}
const zh = landingHtml("zh", "0.0.0"), en = landingHtml("en", "0.0.0");
ok(!/[\u4e00-\u9fff]/.test(/<h3 class="grp"[\s\S]*?<\/p>/.exec(en)?.[0] ?? "x"), "en：選用功能那一組的標題和說明全是英文");
ok((zh.match(/<article class="feat/g) || []).length === (en.match(/<article class="feat/g) || []).length, "中英文功能卡一樣多");

console.log(bad ? `\n✖ ${bad} 項沒過` : "\n✔ 全部通過");
process.exit(bad ? 1 : 0);
