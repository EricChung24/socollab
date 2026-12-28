#!/usr/bin/env node
// 真的開瀏覽器，把啟動頁、儀表板、PM 面板、結案後的每一個按鈕都按一次：
// 每一個按下去都要有反應（畫面變了、送出請求、跳出視窗或下載），而且頁面不能有程式錯誤。
//   npm i --no-save playwright && npx playwright install chromium
//   node scripts/test-browser.mjs            （沒裝 Playwright 會跳過）
//   COLLAB_REQUIRE_BROWSER=1 node scripts/test-browser.mjs   （CI 用：沒裝就算失敗）
// 不連網路、不叫真的 AI（用假 AI）。失敗時的截圖放在 test-artifacts/。

import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const ART = path.join(ROOT, "test-artifacts");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0;
const ok = (c, msg) => { console.log((c ? "✔ " : "✖ ") + msg); if (!c) bad++; };

let pw = null;
try { pw = await import("playwright"); } catch {}
if (!pw) {
  if (process.env.COLLAB_REQUIRE_BROWSER) { console.log("✖ 這裡要求一定要跑瀏覽器測試，但沒有裝 Playwright"); process.exit(1); }
  console.log("- 跳過瀏覽器測試：沒有裝 Playwright（npm i --no-save playwright && npx playwright install chromium）");
  process.exit(0);
}

// 中文、英文兩輪互不相干；CI 把它們分給兩台機器同時跑（COLLAB_BROWSER_LANGS=zh 或 en），平常兩輪都跑
const LANGS = (process.env.COLLAB_BROWSER_LANGS || "zh,en").split(",").map((s) => s.trim()).filter((s) => s === "zh" || s === "en");
if (!LANGS.length) { console.log("✖ COLLAB_BROWSER_LANGS 只能是 zh、en 或 zh,en"); process.exit(1); }

const CLEAN = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/KEY|TOKEN|SECRET|PASSWORD/i.test(k)));
const tmp = mkdtempSync(path.join(os.tmpdir(), "collab-browser-"));
mkdirSync(ART, { recursive: true });
const browser = await pw.chromium.launch();
const procs = [];

// 這些按鈕另外測，或按了會離開這一頁／開系統視窗／停掉任務
const SKIP = new Set(["start", "stop", "pause", "ms-close", "ms-new", "newproj", "ws-browse", "job-stop", "replay-start", "lang-toggle"]);
const skipEl = (id) => SKIP.has(id) || /^acc-/.test(id);

/** 開一頁，記下頁面錯誤、彈出視窗、下載、對話框 */
async function openPage(url) {
  const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const ev = { errors: [], popups: 0, downloads: 0, dialogs: 0, choosers: 0, requests: 0 };
  page.on("pageerror", (e) => ev.errors.push(String(e?.message ?? e)));
  page.on("console", (m) => { if (m.type() === "error" && !/favicon|Failed to load resource|ERR_ABORTED|net::/i.test(m.text())) ev.errors.push(m.text()); });
  page.on("dialog", (d) => { ev.dialogs++; d.dismiss().catch(() => {}); });
  page.on("download", () => ev.downloads++);
  page.on("filechooser", () => ev.choosers++);
  page.on("request", (r) => { if (!/\/api\/(events|state)/.test(r.url())) ev.requests++; });
  ctx.on("page", (p) => { ev.popups++; p.close().catch(() => {}); });
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => {
    window.__mut = 0;
    new MutationObserver((m) => (window.__mut += m.length)).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  });
  return { ctx, page, ev };
}

/** 元件樣式（v0.32）真的套上去了：按鈕、下拉、卡片用元件的外觀，顏色從色票來 */
async function checkComponents(page, label, sel) {
  const r = await page.evaluate((sel) => {
    const cs = (q) => { const el = document.querySelector(q); return el ? getComputedStyle(el) : null; };
    const root = getComputedStyle(document.documentElement);
    const probe = document.createElement("i"); probe.style.color = "var(--accent)"; document.body.appendChild(probe);
    const accent = getComputedStyle(probe).color; probe.remove();
    const brand = cs(sel.brand), field = cs(sel.field), sheet = cs(sel.sheet);
    return {
      brandToken: root.getPropertyValue("--color-brand").trim(),
      accent, brandBg: brand && brand.backgroundColor, brandShadow: brand && brand.boxShadow,
      fieldShadow: field && field.boxShadow, fieldBorder: field && field.borderTopWidth,
      sheetShadow: sheet && sheet.boxShadow,
    };
  }, sel);
  ok(r.brandToken === "var(--accent)" || /^#|^rgb|^oklch/.test(r.brandToken), `${label}：元件的主色接到 SoCollab 的色票`);
  ok(r.brandBg === r.accent && r.brandShadow && r.brandShadow !== "none", `${label}：主要按鈕是主色實心、有立體陰影（${r.brandBg}）`);
  ok(r.fieldShadow && r.fieldShadow !== "none" && r.fieldBorder === "0px", `${label}：輸入欄位是凹進去的樣子（元件畫的，不是舊的邊框）`);
  ok(r.sheetShadow && r.sheetShadow !== "none", `${label}：卡片是元件的紙張樣子（有輪廓和短陰影）`);
}

/** 玻璃和彈簧（v0.33）：卡片半透明會霧化、按鈕按下去會縮、固定在畫面上的東西沒有被霧化的卡片困住；減少動態效果時不縮 */
async function checkGlass(page, label, sel) {
  const r = await page.evaluate(async (sel) => {
    const card = document.querySelector(sel.sheet), btn = document.querySelector(sel.press);
    const cs = card && getComputedStyle(card);
    const blur = cs ? (cs.backdropFilter || cs.webkitBackdropFilter || "") : "";
    // 卡片自己的底色是透明的，鋪在上面的漸層顏色帶透明度（例如 oklab(... / 0.66)）
    const bgImg = cs ? cs.backgroundImage : "", last = bgImg.slice(bgImg.lastIndexOf("linear-gradient("));
    const am = /\/ (0?\.\d+|0)\)/.exec(last) || /rgba\([^)]*, (0?\.\d+)\)/.exec(last);
    const alpha = cs && /rgba\(0, 0, 0, 0\)|transparent/.test(cs.backgroundColor) && am ? parseFloat(am[1]) : 1;
    // 固定在畫面上的東西（視窗、提示、停止列）不能放在有霧化的卡片裡面，不然會被卡片框住
    const trapped = [];
    for (const el of document.querySelectorAll("body *")) {
      if (getComputedStyle(el).position !== "fixed") continue;
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) { const f = getComputedStyle(a).backdropFilter; if (f && f !== "none") { trapped.push((el.id || el.className || el.tagName) + " in " + (a.id || a.className)); break; } }
    }
    const solid = !!(window.matchMedia && matchMedia("(prefers-reduced-transparency: reduce)").matches);
    const sup = !!(window.CSS && (CSS.supports("backdrop-filter", "blur(1px)") || CSS.supports("-webkit-backdrop-filter", "blur(1px)")));
    return { blur, alpha, trapped, solid, sup, tf: btn ? getComputedStyle(btn).transitionProperty : "", spring: getComputedStyle(document.documentElement).getPropertyValue("--spring").trim() };
  }, sel);
  if (r.solid) {
    // 這台電腦的系統設定要求「減少透明度」（有些 macOS 機器預設開著）：卡片要是不透明、不霧化
    ok(!/blur\(/.test(r.blur) && r.alpha === 1, `${label}：系統要求減少透明度，卡片不透明、不霧化（${r.blur}）`);
  } else {
    ok(/blur\(/.test(r.blur) || !r.sup, `${label}：卡片是霧面玻璃（${r.blur}${r.sup ? "" : "，這個瀏覽器不支援霧化，照原本的樣子"}）`);
    ok(r.alpha < 1 || !r.sup, `${label}：卡片半透明，透出底下的光`);
  }
  ok(r.trapped.length === 0, `${label}：固定在畫面上的東西沒有被霧化的卡片框住${r.trapped.length ? "：" + r.trapped.join("、") : ""}`);
  ok(/scale/.test(r.tf) && /^linear\(/.test(r.spring), `${label}：按鈕按下去會縮、放開用彈簧曲線回來`);
  // 按住按鈕：真的縮一點
  await page.$eval(sel.press, (el) => el.scrollIntoView({ block: "center", behavior: "instant" })).catch(() => {});
  await sleep(300);
  const box = await page.$(sel.press).then((h) => h && h.boundingBox()).catch(() => null);
  if (box) {
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    // 等它縮好（最多 1.5 秒）
    let sc = "";
    for (let i = 0; i < 15; i++) { await sleep(100); sc = await page.$eval(sel.press, (el) => getComputedStyle(el).scale).catch(() => ""); if (parseFloat(sc) < 1) break; }
    const dbg = await page.evaluate(({ x, y, q }) => { const e = document.elementFromPoint(x, y), t = document.querySelector(q); return (e ? (e.id || e.className || e.tagName) : "-") + " active=" + (t && t.matches(":active")) + " body=" + document.body.className; }, { x: box.x + box.width / 2, y: box.y + box.height / 2, q: sel.press }).catch(() => "");
    if (!(parseFloat(sc) < 1)) console.log("   debug:", dbg, JSON.stringify(box));
    await page.mouse.move(box.x + box.width / 2, box.y + box.height + 400);
    await page.mouse.up();
    ok(sc && sc !== "none" && parseFloat(sc) < 1, `${label}：按住按鈕時縮一點（scale ${sc}）`);
  }
  await page.emulateMedia({ reducedMotion: "reduce" });
  const still = await page.$eval(sel.press, (el) => getComputedStyle(el).transitionProperty).catch(() => "");
  ok(!/scale/.test(still), `${label}：系統設定減少動態效果時，按鈕不縮不彈`);
  await page.emulateMedia({ reducedMotion: "no-preference" });
}

/** 手機寬度（v0.34）：上方按鈕全部看得到、「更多」選單不超出螢幕、PM 沒對話時有說明 */
async function checkNarrow(url, label) {
  const ctx = await browser.newContext({ viewport: { width: 375, height: 812 } });
  const page = await ctx.newPage();
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await sleep(1500);
  const r = await page.evaluate(() => {
    const vw = innerWidth;
    const btns = [...document.querySelectorAll("header .tools .tbtn, header .tools .more > summary")].filter((e) => e.offsetWidth && !e.closest(".morepanel"));
    const out = btns.filter((e) => { const b = e.getBoundingClientRect(); return b.left < -1 || b.right > vw + 1; }).map((e) => e.id || e.innerText.trim());
    const rows = new Set(btns.map((e) => Math.round(e.getBoundingClientRect().top / 8))).size;
    return { n: btns.length, out, rows, hscroll: document.documentElement.scrollWidth - vw };
  });
  ok(r.n > 3 && r.out.length === 0, `${label}：手機寬度上方 ${r.n} 個按鈕全部在畫面內${r.out.length ? "（超出：" + r.out.join("、") + "）" : ""}`);
  ok(r.rows <= 3, `${label}：手機寬度上方按鈕最多排三排（${r.rows} 排）`);
  ok(r.hscroll <= 1, `${label}：手機寬度整頁不會左右滑（多出 ${r.hscroll}px）`);
  await page.click("#more > summary").catch(() => {});
  await sleep(500);
  const m = await page.$eval(".morepanel", (el) => { const b = el.getBoundingClientRect(); const s = el.querySelector("#sfx-btn"); return { l: b.left, r: b.right, vw: innerWidth, sfxH: s ? s.getBoundingClientRect().height : 0, themeH: el.querySelector("#theme-toggle").getBoundingClientRect().height }; }).catch(() => null);
  ok(m && m.l >= 0 && m.r <= m.vw + 1, `${label}：手機寬度「更多」選單整個在畫面內${m ? `（${Math.round(m.l)}～${Math.round(m.r)}）` : ""}`);
  ok(m && m.sfxH <= m.themeH * 1.5, `${label}：「更多」選單裡「音效」不折成好幾行`);
  await page.keyboard.press("Escape").catch(() => {});
  await page.click("#more > summary").catch(() => {});
  // PM 對話框：沒有對話時一直有說明（隔一下再看一次，不會被重畫拿掉）
  const empty = async () => page.$eval("#pm-log", (l) => ({ real: l.querySelectorAll("li:not(.empty)").length, empty: !!l.querySelector("li.empty"), vis: !l.closest("[hidden]") })).catch(() => null);
  const e1 = await empty(); await sleep(1600); const e2 = await empty();
  if (e1 && e2 && e1.vis && !e1.real && !e2.real) ok(e1.empty && e2.empty, `${label}：PM 對話框還沒有對話時，一直顯示說明`);
  await ctx.close();
}

/** v0.37 排版：照幾個固定寬度量版面（手機、平板、筆電、桌機），不能左右滑；並排的東西要對齊 */
const WIDTHS = [375, 768, 1024, 1440];
async function noSideScroll(url, label, ready) {
  for (const w of WIDTHS) {
    const ctx = await browser.newContext({ viewport: { width: w, height: 900 } });
    const page = await ctx.newPage();
    await page.goto(url, { waitUntil: "domcontentloaded" });
    if (ready) await page.waitForSelector(ready, { timeout: 15000 }).catch(() => {});
    await sleep(900);
    const x = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth).catch(() => 99);
    ok(x <= 1, `${label}：${w}px 寬整頁不會左右滑（多出 ${x}px）`);
    await ctx.close();
  }
}

async function checkLauncherLayout(url, label) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#start", { timeout: 15000 });
  await sleep(900);
  const r = await page.evaluate(() => {
    const top = (el) => Math.round(el.getBoundingClientRect().top);
    // 兩欄並排的欄位：同一排的下拉選單在同一條線上
    const rows = new Map();
    [...document.querySelectorAll(".grid2, .grid3")].forEach((g, gi) => {
      for (const f of g.querySelectorAll(":scope > .field")) {
        if (!f.offsetWidth || f.closest("details:not([open])")) continue;
        // 標題後面的第一個控制項（選單、輸入框）
        const sel = [...f.children].slice(1).find((c) => c.offsetWidth && !c.classList.contains("hint"));
        if (!sel) continue;
        const key = gi + "|" + top(f);
        if (!rows.has(key)) rows.set(key, []);
        rows.get(key).push(top(sel));
      }
    });
    const misaligned = [...rows.values()].filter((t) => t.length > 1 && Math.max(...t) - Math.min(...t) > 2).length;
    const paired = [...rows.values()].filter((t) => t.length > 1).length;
    // 說明在選單下面
    const hintBelow = [...document.querySelectorAll(".grid2 > .field .hint, .grid3 > .field .hint")].filter((h) => h.offsetWidth && h.textContent.trim()).every((h) => { const s = h.closest(".field").querySelector(":scope > .sel"); return !s || !s.offsetWidth || h.getBoundingClientRect().top >= s.getBoundingClientRect().bottom - 1; });
    // 帳號卡：「登入」那一排在同一高度
    const auths = [...document.querySelectorAll(".acc")].filter((a) => a.offsetWidth).map((a) => a.querySelector(":scope > .row")).filter(Boolean).map(top);
    // 子代理：分身卡分滿一整排
    const pool = document.querySelector("#pool"), pods = [...pool.querySelectorAll(":scope > .pod")].filter((p) => p.offsetWidth);
    const used = pods.reduce((n, p) => n + p.getBoundingClientRect().width, 0) / pool.getBoundingClientRect().width;
    return { misaligned, paired, hintBelow, authSpread: auths.length > 1 ? Math.max(...auths) - Math.min(...auths) : 0, auths: auths.length, used };
  });
  ok(r.paired > 0 && r.misaligned === 0, `${label}：並排欄位的下拉選單都在同一條線上（${r.paired} 排）`);
  ok(r.hintBelow, `${label}：並排欄位的說明在選單下面`);
  ok(r.auths >= 2 && r.authSpread <= 2, `${label}：帳號卡的「登入／登出」那一排對齊（差 ${r.authSpread}px）`);
  ok(r.used > 0.9, `${label}：子代理分身卡分滿一整排（用了 ${Math.round(r.used * 100)}%）`);
  await ctx.close();
}

async function checkDashLayout(url, label) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await sleep(1500);
  const r = await page.evaluate(() => {
    const b = (q) => document.querySelector(q)?.getBoundingClientRect();
    const st = b("#status"), md = b("#modes");
    const h = [...document.querySelectorAll("#mspanel .md-doc > .md-h")].slice(1).map((e) => { const c = getComputedStyle(e); return parseFloat(c.marginTop) > parseFloat(c.marginBottom); });
    const li = [...document.querySelectorAll(".pmlog li li")].map((e) => parseFloat(getComputedStyle(e).paddingLeft));
    return { pills: st && md && md.width ? Math.abs(st.top - md.top) <= 2 : true, heads: h.length ? h.every(Boolean) : null, nested: li.length ? Math.max(...li) : 0, nli: li.length };
  });
  ok(r.pills, `${label}：上方的狀態膠囊排成一排`);
  ok(r.heads !== false, `${label}：成果說明的小標題上面空得比下面多${r.heads === null ? "（這次沒有小標題）" : ""}`);
  ok(r.nested === 0, `${label}：PM 對話框裡的清單項目不套對話泡泡的內距（${r.nli} 項）`);
  await page.setViewportSize({ width: 375, height: 812 });
  await sleep(700);
  const m = await page.evaluate(() => { const a = document.querySelector("#card-lead").getBoundingClientRect(), c = document.querySelector("#card-coder").getBoundingClientRect(), g = document.querySelector(".gauge-wrap").getBoundingClientRect(); return { same: Math.abs(a.top - c.top) <= 2 && c.left >= a.right - 1, gx: Math.abs((g.left + g.right) / 2 - innerWidth / 2), gTop: g.bottom <= a.top + 1 }; });
  ok(m.same, `${label}：手機上兩位 AI 並排`);
  ok(m.gx <= 24 && m.gTop, `${label}：手機上回合儀表在兩位 AI 上面、置中（偏 ${Math.round(m.gx)}px）`);
  await ctx.close();
}

/** 啟動頁在手機寬度：「開始」是最大顆、自己一整排 */
async function checkLauncherNarrow(url, label) {
  const ctx = await browser.newContext({ viewport: { width: 375, height: 812 } });
  const page = await ctx.newPage();
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#start", { timeout: 15000 });
  await sleep(800);
  const r = await page.evaluate(() => { const w = (q) => document.querySelector(q).getBoundingClientRect(); const s = w("#start"), d = w("#doctor"), k = w("#dock"); return { s: s.width, d: d.width, k: k.width, sTop: s.top, dTop: d.top, hscroll: document.documentElement.scrollWidth - innerWidth }; });
  ok(r.s > r.d && r.s >= r.k * 0.7 && r.dTop > r.sTop, `${label}：手機寬度「開始」自己一整排、比其他按鈕大（${Math.round(r.s)}px）`);
  ok(r.hscroll <= 1, `${label}：手機寬度啟動頁不會左右滑（多出 ${r.hscroll}px）`);
  await ctx.close();
}

/** 把畫面上看得到、可以按的每一個按鈕都按一次，檢查有沒有反應 */
async function sweep(p, label) {
  const { page, ev } = p;
  const home = page.url();
  const seen = new Set();
  let pressed = 0;
  for (let round = 0; round < 3; round++) {
    const list = await page.$$eval("button, a.btn, a.tbtn, summary, [role=button], .tabs > *", (els) => els.map((el, i) => {
      el.setAttribute("data-sweep", String(i));
      const r = el.getBoundingClientRect();
      const st = getComputedStyle(el);
      return { i, id: el.id || "", text: (el.innerText || el.getAttribute("aria-label") || el.title || "").trim().slice(0, 40), vis: r.width > 0 && r.height > 0 && st.visibility !== "hidden" && st.display !== "none", dis: el.disabled || el.getAttribute("aria-disabled") === "true" };
    }));
    let fresh = 0;
    for (const b of list) {
      const key = b.id || b.text;
      if (!b.vis || b.dis || !key || seen.has(key) || skipEl(b.id)) continue;
      seen.add(key);
      fresh++;
      const before = { mut: await page.evaluate(() => window.__mut).catch(() => 0), req: ev.requests, pop: ev.popups, dl: ev.downloads, dg: ev.dialogs, fc: ev.choosers };
      try {
        await page.click(`[data-sweep="${b.i}"]`, { timeout: 3000 });
      } catch (e) {
        if (/not attached|detached|not visible|outside of the viewport|intercepts pointer/i.test(String(e))) continue; // 畫面剛好重畫或被蓋住，不算
        ok(false, `${label}：「${b.text || b.id}」按不到：${String(e).split("\n")[0]}`);
        continue;
      }
      await sleep(700);
      const mut = await page.evaluate(() => window.__mut).catch(() => before.mut + 1);
      const moved = page.url() !== home;
      const reacted = mut > before.mut || ev.requests > before.req || ev.popups > before.pop || ev.downloads > before.dl || ev.dialogs > before.dg || ev.choosers > before.fc || moved;
      pressed++;
      if (!reacted) {
        ok(false, `${label}：「${b.text || b.id}」${b.id ? `（#${b.id}）` : ""}按下去沒有任何反應`);
        await page.screenshot({ path: path.join(ART, `${label}-${(b.id || "btn").replace(/\W/g, "")}.png`) }).catch(() => {});
      }
      if (moved) {
        await page.goto(home, { waitUntil: "domcontentloaded" });
        await page.evaluate(() => { window.__mut = 0; new MutationObserver((m) => (window.__mut += m.length)).observe(document, { subtree: true, childList: true, attributes: true, characterData: true }); });
      }
      await page.keyboard.press("Escape").catch(() => {});
      await sleep(150);
    }
    if (!fresh) break; // 按了以後才出現的按鈕，下一輪再按
  }
  ok(pressed > 0, `${label}：按了 ${pressed} 個按鈕，每個都有反應`);
  ok(ev.errors.length === 0, `${label}：頁面沒有程式錯誤${ev.errors.length ? "：" + ev.errors.slice(0, 3).join(" | ") : ""}`);
}

async function waitFor(fn, ms, what) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (await fn().catch(() => false)) return true; await sleep(200); }
  ok(false, `等不到：${what}`);
  return false;
}

try {
  for (const lang of LANGS) {
    const home = path.join(tmp, "home-" + lang);
    const port = 21000 + Math.floor(Math.random() * 20000);
    const ui = spawn(process.execPath, [path.join(ROOT, "collab.mjs"), "ui", "--no-open", "--port", String(port), "--lang", lang], {
      cwd: tmp,
      env: { ...CLEAN, COLLAB_TEST_MOCK: "1", COLLAB_ACCOUNTS_DIR: path.join(home, "accounts"), COLLAB_MOCK_DELAY: "60", COLLAB_DASH_LINGER_MS: "300", COLLAB_CLOSE_LINGER_MS: "30000", NO_COLOR: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    procs.push(ui);
    let out = "";
    ui.stdout.on("data", (d) => (out += d));
    ui.stderr.on("data", (d) => (out += d));
    let url;
    for (let i = 0; i < 150 && !url; i++) { url = /http:\/\/127\.0\.0\.1:\d+\/\?t=[0-9a-f]+/.exec(out)?.[0]; await sleep(100); }
    ok(Boolean(url), `${lang}：啟動頁開起來了`);
    if (!url) { console.log(out.slice(-1500)); continue; }

    // ── 啟動頁 ──
    const L = await openPage(url);
    await L.page.waitForSelector("#goal", { timeout: 15000 });
    await sleep(800);
    for (const scheme of ["dark", "light"]) {
      await L.page.emulateMedia({ colorScheme: scheme });
      await checkComponents(L.page, `${lang}：啟動頁（${scheme === "dark" ? "深色" : "淺色"}）`, { brand: "#start", field: ".sel > select", sheet: ".card.reveal" });
    }
    await L.page.emulateMedia({ colorScheme: "dark" });
    await checkGlass(L.page, `${lang}：啟動頁`, { sheet: ".card.reveal", press: "#doctor" });
    // 元件不能蓋掉原本的位置和隱藏：開始列黏在底部、PRD 收起時不露出「編輯／排版預覽」
    ok(await L.page.$eval("#dock", (el) => getComputedStyle(el).position) === "sticky", `${lang}：底部的開始列還是黏在畫面底部`);
    ok(await L.page.$eval("#prd-box", (box) => !box.classList.contains("fold") || getComputedStyle(box.querySelector(".seg")).display === "none"), `${lang}：PRD 收起時不露出「編輯／排版預覽」`);
    await sweep(L, `${lang}-launcher`);
    await checkLauncherNarrow(url, `${lang}：啟動頁`);
    await checkLauncherLayout(url, `${lang}：啟動頁`);
    await noSideScroll(url, `${lang}：啟動頁`, "#start");

    // 按「開始」：用假 AI 跑（測試時把請求加上 mock）
    await L.page.goto(url, { waitUntil: "domcontentloaded" });
    await L.page.route("**/api/start*", (route) => {
      let b = {};
      try { b = JSON.parse(route.request().postData() || "{}"); } catch {}
      route.continue({ postData: JSON.stringify({ ...b, mock: true, lang, milestoneWait: true }) }); // 直接做預設自動結案；這裡要停在階段成果把按鈕都按一次
    });
    // 開發方式：兩條線兩張卡；PRD 開發才有「做到一個段落時」
    await L.page.click("#line-spec");
    ok(await L.page.$eval("#devmode", (el) => el.value) === "spec" && await L.page.$eval("#line-spec", (el) => el.getAttribute("aria-checked")) === "true", `${lang}：按「PRD 開發」那張卡就選到 PRD 開發`);
    await sleep(500);
    ok(await L.page.$eval("#close-field", (el) => !el.hidden && getComputedStyle(el).display !== "none"), `${lang}：PRD 開發才出現「做到一個段落時」`);
    await L.page.click("#line-direct");
    await sleep(500);
    ok(await L.page.$eval("#devmode", (el) => el.value) === "direct" && await L.page.$eval("#close-field", (el) => el.hidden && getComputedStyle(el).display === "none"), `${lang}：換回「直接做」，「做到一個段落時」收起來`);
    ok(await L.page.$eval("#devmode", (el) => getComputedStyle(el.closest(".sel")).display === "none"), `${lang}：兩張卡底下沒有多一個下拉選單`);
    await L.page.fill("#goal", "hello page");
    await L.page.fill("#ws", path.join(tmp, "ws-" + lang));
    await L.page.selectOption("#guardmode", { index: 1 }).catch(() => {});
    await L.page.selectOption("#skillmode", { index: 1 }).catch(() => {});
    // 內建 skill 包：打開 skill 才出現三張卡，每張標出處；勾 Grill Me（直接做會被排除）和 Superpowers
    await sleep(500);
    ok(await L.page.$eval("#packs-field", (el) => !el.hidden && getComputedStyle(el).display !== "none").catch(() => false), `${lang}：打開「AI 自己挑 skill」後出現「內建 skill 包」`);
    for (const id of ["grill-me", "superpowers", "ecc"]) await L.page.click("#pack-" + id).catch(() => {});
    await L.page.click("#pack-ecc").catch(() => {}); // 再按一次取消
    ok(JSON.stringify(await L.page.$$eval("#packs .pack-tg[aria-checked=true]", (els) => els.map((e) => e.dataset.pack)).catch(() => [])) === JSON.stringify(["grill-me", "superpowers"]), `${lang}：按卡片可以勾、再按取消`);
    const packText = await L.page.$eval("#packs-field", (el) => el.innerText).catch(() => "");
    ok(/github\.com\/mattpocock\/skills/.test(packText) && /github\.com\/obra\/superpowers/.test(packText) && /github\.com\/affaan-m\/ECC/.test(packText) && /Matt Pocock/.test(packText) && /Jesse Vincent/.test(packText) && /Affaan Mustafa/.test(packText) && /MIT/.test(packText), `${lang}：三張卡都寫出處（倉庫、作者、授權）`);
    if (lang === "en") ok(!/[\u4e00-\u9fff]/.test(packText), "en：內建 skill 包的卡片全是英文");
    await L.page.selectOption("#pipemode", { index: lang === "en" ? 1 : 0 }).catch(() => {}); // 英文那次用流水線
    await L.page.selectOption("#mergemode", { index: lang === "en" ? 1 : 0 }).catch(() => {}); // 英文那次開聰明合併
    await L.page.selectOption("#swarmmode", { index: lang === "en" ? 0 : 1 }).catch(() => {}); // 中文那次開蜂群
    await L.page.selectOption("#securemode", { index: lang === "en" ? 0 : 1 }).catch(() => {}); // 中文那次開資安防護
    await L.page.click("#start");
    const went = await waitFor(async () => /\/\?t=/.test(L.page.url()) && L.page.url() !== url, 30000, `${lang}：按「開始」以後跳到儀表板`);
    if (!went) { await L.page.screenshot({ path: path.join(ART, `${lang}-start.png`) }).catch(() => {}); continue; }
    const dashUrl = L.page.url();
    await L.ctx.close();

    // ── 儀表板：等到「階段成果」，把每個按鈕按一次 ──
    const D = await openPage(dashUrl);
    const base = dashUrl.split("/?")[0], tok = new URL(dashUrl).searchParams.get("t");
    const state = () => fetch(`${base}/api/state?t=${tok}`, { signal: AbortSignal.timeout(10000) }).then((r) => r.json());
    await waitFor(async () => { const s = await state(); return s.status === "milestone" && s.milestone && !s.milestone.busy; }, 90000, `${lang}：跑到階段成果`);
    await D.page.waitForSelector("#ms-close", { timeout: 15000 });

    // Skill 視窗：內建 skill 包標出處；直接做時 Grill Me 標「直接做不用」
    if (await D.page.$("#skill-open:not([hidden])")) {
      await D.page.click("#skill-open").catch(() => {});
      await sleep(500);
      const skText = await D.page.$eval("#diff-body", (el) => el.innerText).catch(() => "");
      ok(/github\.com\/obra\/superpowers/.test(skText) && /Jesse Vincent/.test(skText) && /github\.com\/mattpocock\/skills/.test(skText), `${lang}：儀表板 Skill 視窗寫出內建 skill 的出處`);
      ok(lang === "en" ? /not used on Direct/.test(skText) : /直接做不用/.test(skText), `${lang}：直接做時 Grill Me 標「直接做不用」`);
      if (lang === "en") ok(!/[\u4e00-\u9fff]/.test(skText), "en：Skill 視窗全是英文");
      await D.page.keyboard.press("Escape").catch(() => {});
      await sleep(200);
    } else ok(false, `${lang}：儀表板有 Skill 按鈕`);
    await checkComponents(D.page, `${lang}：儀表板`, { brand: "#ms-close", field: "#note-text", sheet: ".agent" });
    await checkGlass(D.page, `${lang}：儀表板`, { sheet: ".agent", press: ".tabbar > .tab" });
    ok(await D.page.$eval(".morepanel", (el) => getComputedStyle(el).position) === "absolute", `${lang}：「⋯ 更多」選單浮在畫面上，不會把版面撐開`);
    ok(await D.page.$$eval(".turn .rawbtn", (els) => els.every((el) => getComputedStyle(el).position === "absolute")), `${lang}：每一棒的「原文」鈕在右上角`);
    // 冷卻和繼續：不在階段成果時才有；這裡只檢查按鈕存在
    await checkNarrow(dashUrl, `${lang}：儀表板`);
    await checkDashLayout(dashUrl, `${lang}：儀表板`);
    await noSideScroll(dashUrl, `${lang}：儀表板`);
    await sweep(D, `${lang}-dashboard`);

    // ── 結案：按下去馬上有進度，做好自動下載 PDF ──
    const dl = D.page.waitForEvent("download", { timeout: 60000 }).catch(() => null);
    const t0 = Date.now();
    await D.page.click("#ms-close");
    const progress = await waitFor(() => D.page.$eval("#mspanel", (el) => /正在結案|Closing out/.test(el.innerText)), 2000, `${lang}：按結案 2 秒內出現「正在結案」進度`);
    if (progress) ok(Date.now() - t0 < 2000, `${lang}：按結案馬上換成進度（${Date.now() - t0} ms）`);
    const d = await dl;
    ok(Boolean(d), `${lang}：結案好了自動下載 PDF`);
    if (d) ok(/\.pdf$/.test(d.suggestedFilename()), `${lang}：下載的是 PDF（${d.suggestedFilename()}）`);
    const doneText = await D.page.$eval("#mspanel", (el) => el.innerText).catch(() => "");
    ok(/PDF 報告做好了|PDF report ready/.test(doneText), `${lang}：結案面板寫出 PDF 存在哪`);
    if (lang === "en") ok(!/[\u4e00-\u9fff]/.test(doneText.replace(/[\u4e00-\u9fff]+\.pdf/g, "")), "en：結案面板全是英文");
    const open = await D.page.$("#ms-open");
    ok(Boolean(open), `${lang}：有「在瀏覽器打開 PDF」`);
    if (open) {
      const href = await open.getAttribute("href");
      const r = await fetch(new URL(href, base).href, { signal: AbortSignal.timeout(20000) });
      ok(r.status === 200 && r.headers.get("content-type") === "application/pdf", `${lang}：「在瀏覽器打開 PDF」拿得到 PDF`);
    }
    await sweep(D, `${lang}-closed`);
    await D.page.screenshot({ path: path.join(ART, `${lang}-closed.png`) }).catch(() => {});
    await D.ctx.close();
    ui.kill();
  }
} catch (e) {
  ok(false, "測試出錯：" + (e?.stack ?? e));
} finally {
  await browser.close().catch(() => {});
  for (const p of procs) try { p.kill(); } catch {}
  try { rmSync(tmp, { recursive: true, force: true }); } catch {}
}
console.log(bad ? `\n✖ ${bad} 項沒過（截圖在 test-artifacts/）` : "\n✔ 全部通過");
process.exit(bad ? 1 : 0);
