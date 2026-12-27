#!/usr/bin/env node
// v0.30：直接做和 PRD／規格書開發拆成兩條線
//   直接做：一路做到驗收通過，中間不停下來問你（驗收通過自動結案、沒額度自動換人、AI 自己決定並寫下來）
//   PRD 開發：照原本先問、確認規格書、做到一個段落等你
//   node scripts/test-v30.mjs
// 不連網路、不叫真的 AI（用 --mock）。

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const tmp = mkdtempSync(path.join(os.tmpdir(), "collab-v30-"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0;
const ok = (c, msg) => { console.log((c ? "✔ " : "✖ ") + msg); if (!c) bad++; };
const CLEAN = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/KEY|TOKEN|SECRET|PASSWORD/i.test(k)));
const DIRECT_ZH = "這次是「直接做」";
const DIRECT_EN = 'This run is "Direct"';

/** 跑一次假 AI（開儀表板）；during(run) 可以在跑的時候看狀態、按按鈕 */
function start(name, flags, { lang = "zh", env = {}, goal = "hello page", ws: wsIn } = {}) {
  const ws = wsIn ?? path.join(tmp, name);
  mkdirSync(ws, { recursive: true });
  const port = 21000 + Math.floor(Math.random() * 18000);
  const child = spawn(process.execPath, [path.join(ROOT, "collab.mjs"), "--mock", "--no-open", "--lang", lang, "--port", String(port), ...flags, "-w", ws, goal], {
    env: { ...CLEAN, COLLAB_MOCK_DELAY: "20", COLLAB_MOCK_PM_DELAY: "50", NO_COLOR: "1", COLLAB_DASH_LINGER_MS: "300", COLLAB_CLOSE_LINGER_MS: "0", COLLAB_ACCOUNTS_DIR: path.join(tmp, "home", "accounts"), COLLAB_HOME: path.join(tmp, "home"), ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const run = { ws, child, out: "", code: undefined };
  child.stdout.on("data", (d) => (run.out += d));
  child.stderr.on("data", (d) => (run.out += d));
  const timer = setTimeout(() => child.kill(), 180000); // no-timeout: 整個測試的上限
  run.done = new Promise((res) => child.on("close", (c) => { clearTimeout(timer); run.code = c; res(c); }));
  run.url = async () => {
    for (let i = 0; i < 150 && !run.base; i++) {
      const u = /http:\/\/127\.0\.0\.1:\d+\/\?t=[0-9a-f]+/.exec(run.out)?.[0];
      if (u) { run.base = u.split("/?")[0]; run.tok = u.split("t=")[1]; } else await sleep(100);
    }
    return run.base;
  };
  run.state = () => fetch(`${run.base}/api/state?t=${run.tok}`, { signal: AbortSignal.timeout(20000) }).then((r) => r.json()).catch(() => null);
  run.post = (p, body) => fetch(`${run.base}${p}?t=${run.tok}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) }).then((r) => r.json()).catch((e) => ({ err: String(e) }));
  run.waitFor = async (test, ms = 90000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms && run.code === undefined) { const s = await run.state(); if (s && test(s)) return s; await sleep(150); }
    return null;
  };
  return run;
}
const journal = (ws) => { const f = path.join(ws, ".collab", "journal.jsonl"); return existsSync(f) ? readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []; };
const prompts = (ws, runId) => {
  const dir = path.join(ws, ".collab", "turns");
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith("-prompt.md") && (!runId || f.startsWith(runId)) && !/-ack-prompt/.test(f)).map((f) => readFileSync(path.join(dir, f), "utf8"));
};

try {
  // ── 1. 直接做（開儀表板、沒加 --auto-close）：驗收通過就自動結案，不停在「階段成果」等你 ──
  {
    const r = start("direct", []);
    await r.url();
    ok(Boolean(r.base), "直接做：儀表板開起來了");
    const seen = new Set();
    const s0 = await r.waitFor((s) => { seen.add(s.status === "milestone" && s.milestone && !s.milestone.auto ? "waiting" : s.status); return s.line === "direct"; }, 30000);
    ok(s0?.line === "direct", "直接做：儀表板狀態寫著這次走直接做");
    for (;;) { const s = await r.state(); if (!s) break; seen.add(s.status === "milestone" && s.milestone && !s.milestone.auto ? "waiting" : s.status); if (r.code !== undefined) break; await sleep(100); }
    await r.done;
    ok(r.code === 0, `直接做：自己跑完、程式正常結束（結束碼 ${r.code}）`);
    ok(!seen.has("waiting") && !seen.has("needs_switch") && !seen.has("clarifying"), `直接做：中間沒有停下來等你（看到的狀態：${[...seen].join("、")}）`);
    const ev = journal(r.ws);
    ok(ev.find((e) => e.type === "run_start")?.line === "direct", "直接做：收據記下這次走直接做");
    ok(ev.some((e) => e.type === "closed"), "直接做：驗收通過後自動結案");
    ok(ev.some((e) => e.type === "auto_decision" && /自動結案/.test(e.text)), "直接做：替你決定的事（自動結案）記在收據");
    const ps = prompts(r.ws);
    ok(ps.length >= 3 && ps.every((p) => p.includes(DIRECT_ZH) && p.includes("我自己決定的事：")), `直接做：規劃、實作、審查的工單都說「不要問使用者，自己決定並寫下來」（${ps.length} 份）`);
    const log = readFileSync(path.join(r.ws, ".collab", "LOG.md"), "utf8");
    ok(/⚡ 直接做（沒有停下來問你）：/.test(log), "直接做：交接簿記下替你決定的事");
    const ho = readFileSync(path.join(r.ws, ".collab", "HANDOFF.md"), "utf8");
    ok(/## 直接做（中間沒有停下來問你）/.test(ho) && /SoCollab 替你決定的事/.test(ho), "直接做：交接文件有「直接做」那一段");
    ok(/## 沒問你、自己決定的事/.test(ho), "直接做：PM 的成果說明整理了 AI 自己決定的事");
    ok(/⚡ 直接做：一路做到驗收通過/.test(r.out), "直接做：終端機一開始就說這次走直接做");
  }

  // ── 2. 直接做 + 沒額度：不問你換誰，自動換（沒加 --auto-switch） ──
  {
    const r = start("direct-quota", ["-r", "2"], { env: { COLLAB_MOCK_QUOTA: "Claude:5" } });
    await r.url();
    const seen = new Set();
    for (;;) { const s = await r.state(); if (s) seen.add(s.status); if (r.code !== undefined || !s) break; await sleep(100); }
    await r.done;
    const ev = journal(r.ws);
    ok(ev.some((e) => e.type === "quota_switch" || e.type === "quota_decision" || (e.type === "auto_decision" && /沒額度/.test(e.text))), "直接做：沒額度時自動換人，記在收據");
    ok(!seen.has("needs_switch"), "直接做：沒額度時沒有停下來問你要換誰");
    ok(r.code === 0, `直接做：換人後照樣跑完（結束碼 ${r.code}）`);
  }

  // ── 3. 直接做 + --milestone-wait：test-close 的「zh」那次就是這個流程（停在階段成果、按結案、結束），不再另外跑一次 ──

  // ── 4. PRD 開發（--prd）：先問、確認規格書才開工；做到一個段落停下來等你；工單沒有「直接做」那段 ──
  const prdWs = path.join(tmp, "prd");
  {
    mkdirSync(prdWs, { recursive: true });
    const prd = path.join(tmp, "PRD.md");
    writeFileSync(prd, "# 打卡小工具\n\n- 顯示今天日期\n- 按鈕打卡\n");
    const r = start("prd", ["--prd", prd], { ws: prdWs, goal: "" });
    await r.url();
    const q = await r.waitFor((x) => x.status === "clarifying" && x.spec && !x.spec.busy && (x.spec.draft || "").trim());
    ok(q?.status === "clarifying" && q.line === "prd", "PRD 開發：先停在規格書，PM 在問你");
    // 照規格書開發（最後一輪才有按鈕；直接帶上規格書內容也可以開工）
    let st = null;
    for (let i = 0; i < 6; i++) {
      const res = await r.post("/api/spec", { action: "start", markdown: q.spec.draft });
      if (res.ok) { st = res; break; }
      await sleep(300);
    }
    ok(st?.ok === true, "PRD 開發：按「照規格書開發」開工");
    const m = await r.waitFor((x) => x.status === "milestone" && x.milestone && !x.milestone.busy);
    ok(m?.status === "milestone", "PRD 開發：做到一個段落停下來等你結案或交代下一步");
    await r.post("/api/milestone", { action: "close" });
    await r.done;
    ok(r.code === 0, `PRD 開發：按結案後正常結束（結束碼 ${r.code}）`);
    const ev = journal(prdWs);
    ok(ev.find((e) => e.type === "run_start")?.line === "prd", "PRD 開發：收據記下這次走 PRD 開發");
    ok(!ev.some((e) => e.type === "auto_decision"), "PRD 開發：沒有替你自動決定任何事");
    const ps = prompts(prdWs);
    ok(ps.length >= 3 && ps.every((p) => !p.includes(DIRECT_ZH)), "PRD 開發：工單沒有「直接做」那段，照原本可以問你");
    ok(!/## 直接做/.test(readFileSync(path.join(prdWs, ".collab", "HANDOFF.md"), "utf8")), "PRD 開發：交接文件沒有「直接做」那段");
  }

  // ── 5. PRD 開發的專案用 --resume 接著做：還是 PRD 開發那條線 ──
  {
    const r = start("prd-resume", ["--resume", "--auto-close"], { ws: prdWs, goal: "再加一個清除按鈕" });
    await r.url();
    await r.done;
    const ev = journal(prdWs);
    const runId = ev.find((e) => e.type === "run_start")?.runId;
    const resumed = ev.findLast((e) => e.type === "run_resume");
    ok(r.code === 0 && resumed, `PRD 開發接著做：跑完（結束碼 ${r.code}）`);
    const fresh = prompts(prdWs, runId).filter((p) => p.includes("再加一個清除按鈕"));
    ok(fresh.length >= 1 && fresh.every((p) => !p.includes(DIRECT_ZH)), "PRD 開發接著做：新的工單也沒有「直接做」那段");
  }

  // ── 6. 英文模式：直接做的工單、交接文件全是英文 ──
  {
    // 同一次也帶 Superpowers，檢查工單寫的出處是英文（原本在 test-v31 另外跑一次）
    const r = start("direct-en", ["--skill-packs", "superpowers"], { lang: "en" });
    await r.url();
    await r.done;
    ok(r.code === 0, `English Direct run finished (exit ${r.code})`);
    const ps = prompts(r.ws);
    const impl = ps.find((t) => t.includes("<<<skill verification-before-completion"));
    ok(Boolean(impl) && impl.includes("(Built into SoCollab, from Superpowers · github.com/obra/superpowers · by Jesse Vincent (obra) · MIT; unmodified copy)") && impl.includes('This run is on the "Direct" line'), "English: the work ticket names the skill's source and the Direct rule in English");
    ok(ps.length >= 3 && ps.every((p) => p.includes(DIRECT_EN) && p.includes("Decided myself:")), "English: every work ticket carries the Direct rule");
    const ho = readFileSync(path.join(r.ws, ".collab", "HANDOFF.md"), "utf8");
    ok(/## Direct \(nothing stopped to ask you\)/.test(ho) && !/[\u4e00-\u9fff]/.test(ho.replace(/hello page/g, "")), "English: the handoff's Direct section is all English");
  }

  // ── 7. 啟動頁：兩條線兩張卡；PRD 開發才有「做到一個段落時」；--milestone-wait 只在 API 帶了才加 ──
  {
    const src = readFileSync(path.join(ROOT, "lib", "launcher.mjs"), "utf8");
    ok(/id="line-direct"/.test(src) && /id="line-spec"/.test(src) && /role="radiogroup"/.test(src), "啟動頁：開發方式是兩張卡（直接做、PRD 開發）");
    ok(/\.field\[hidden\], \.sel\[hidden\] \{ display: none; \}/.test(src), "啟動頁：藏起來的欄位和選單真的不顯示（hidden 蓋過 display）");
    ok(/id="close-field" hidden/.test(src) && /showAdapt\(\$\("close-field"\), spec\)/.test(src), "啟動頁：「做到一個段落時」只在 PRD 開發出現");
    ok(/body\.milestoneWait === true\) args\.push\("--milestone-wait"\)/.test(src), "啟動頁：milestoneWait 對到 --milestone-wait");
    const { parseDict } = await import("../lib/i18n.mjs");
    const { EN_DICT } = await import("../lib/i18n-en.mjs");
    const d = parseDict(EN_DICT);
    ok(d.exact["直接做"] === "Direct" && d.exact["PRD／規格書開發"] === "PRD / spec" && d.exact["中間不問你"] && d.exact["先問清楚再開工"], "啟動頁：兩張卡的字有英文");
  }
} catch (e) {
  ok(false, "測試出錯：" + (e?.stack ?? e));
} finally {
  try { rmSync(tmp, { recursive: true, force: true }); } catch {}
}
console.log(bad ? `\n✖ ${bad} 項沒過` : "\n✔ v0.30 兩條線全部通過");
process.exit(bad ? 1 : 0);
