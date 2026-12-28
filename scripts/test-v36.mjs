#!/usr/bin/env node
// v0.36：程式盤點（2026-12-27）找到的 2 個資安問題修好了，這裡一項一項確認
//   1. 被改過的收據（.collab/journal.jsonl）在 --resume 時，不能讓 SoCollab 讀專案外的檔案
//      （檔名帶 ../、.collab 裡放了指到外面的捷徑、整個資料夾換成捷徑，都讀不到也寫不出去）
//   2. 限制權限（workspace）時，SoCollab 不在 AI 的沙盒外替它跑測試；--trust-tests（預設關）才照舊跑
//   node scripts/test-v36.mjs   （不連網路、不叫真的 AI）

import { spawn } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const tmp = mkdtempSync(path.join(os.tmpdir(), "socollab-v36-"));
process.env.COLLAB_ACCOUNTS_DIR = path.join(tmp, "settings", "accounts");
let bad = 0;
const ok = (c, msg) => { console.log((c ? "✔ " : "✖ ") + msg); if (!c) bad++; };
const read = (f) => readFileSync(path.join(ROOT, f), "utf8");
const SECRET = "SOCOLLAB-V36-OUTSIDE-SECRET-" + Math.random().toString(36).slice(2);
const outside = path.join(tmp, "outside");
mkdirSync(outside, { recursive: true });
writeFileSync(path.join(outside, "id_rsa"), SECRET + "\n");
writeFileSync(path.join(outside, "snap.json"), JSON.stringify({ "a.txt": SECRET }));
/** 試著做一個捷徑（Windows 沒有權限時做不出來，就略過那幾項） */
const link = (target, at, type) => { try { symlinkSync(target, at, type); return true; } catch { return false; } };

/** 用假 AI 跑一次（不開儀表板）；最多等 150 秒 */
function runMock(ws, args) {
  const child = spawn(process.execPath, [path.join(ROOT, "collab.mjs"), "--mock", "--no-open", "--no-dashboard", "--auto-close", "-w", ws, ...args], {
    cwd: tmp, env: { ...process.env, COLLAB_MOCK_DELAY: "20", COLLAB_DASH_LINGER_MS: "0", COLLAB_WORKER_DIR: path.join(tmp, "workers"), NO_COLOR: "1" }, stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "";
  child.stdout.on("data", (b) => (out += b));
  child.stderr.on("data", (b) => (out += b));
  const exited = new Promise((r) => child.on("close", r));
  const timer = new Promise((r) => setTimeout(() => r("timeout"), 150000));
  return Promise.race([exited, timer]).then((code) => {
    if (child.exitCode == null) child.kill();
    const jf = path.join(ws, ".collab", "journal.jsonl");
    const j = existsSync(jf) ? readFileSync(jf, "utf8").split("\n").filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }) : [];
    return { code, out, j };
  });
}
/** 資料夾裡所有檔案（含 .collab）有沒有出現這段字 */
function containsText(dir, text) {
  const hits = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (e.name !== "history.git") walk(p); }
      else if (e.isFile() && statSync(p).size < 20 * 1024 * 1024 && readFileSync(p).includes(text)) hits.push(path.relative(dir, p));
    }
  };
  walk(dir);
  return hits;
}

// ── 1. 收據裡的檔名 ──
{
  const { cleanEvent, Journal, safeFileName } = await import("../lib/journal.mjs");
  const e = cleanEvent({ type: "turn_end", n: 1, textFile: "../../../outside/id_rsa", promptFile: "/etc/passwd", snapshotFile: "..", diffFile: "a\\..\\b" });
  ok(!("textFile" in e) && !("promptFile" in e) && !("snapshotFile" in e) && !("diffFile" in e), "1 收據：帶 ../、/、\\ 或只有點的檔名，讀進來時就拿掉");
  const keep = cleanEvent({ type: "turn_end", n: 2, textFile: "20261228-0101-002-Claude-code.md", promptFile: "r-002-Codex-review-prompt.md", snapshotFile: "r-002-before.json", diffFile: "r-002.json" });
  ok(keep.textFile && keep.promptFile && keep.snapshotFile && keep.diffFile, "1 收據：SoCollab 自己寫的檔名照留");
  ok(safeFileName("r-001.json") && !safeFileName("../x") && !safeFileName("...") && !safeFileName("") && !safeFileName(5), "1 檔名檢查");

  const ws = path.join(tmp, "unit");
  const j = new Journal(path.join(ws, ".collab"));
  ok(j.readTurnText("../../../outside/id_rsa") === "" && j.readTurnText(path.join(outside, "id_rsa")) === "", "1 讀一棒的文字：專案外的檔案讀不到（相對、絕對路徑都一樣）");
  ok(j.readSnapshot("../../../outside/snap.json") === null, "1 讀快照：專案外的檔案讀不到");
  ok(j.readDiff("../../../outside/snap.json") === null, "1 讀差異：專案外的檔案讀不到");
  const name = j.saveTurnText("r", 1, "Claude", "code", "hello");
  ok(j.readTurnText(name) === "hello", "1 正常寫進去的一棒照樣讀得到");
  const sn = j.saveSnapshot("r", 1, { "a.txt": "x" });
  ok(j.readSnapshot(sn)?.["a.txt"] === "x", "1 正常的快照照樣讀得到");

  // .collab 裡放了指到外面的捷徑
  if (link(path.join(outside, "id_rsa"), path.join(j.turnsDir, "r-009-Claude-code.md"))) {
    ok(j.readTurnText("r-009-Claude-code.md") === "", "1 捷徑：.collab/turns 裡指到外面的捷徑不讀");
    const hash = "a".repeat(40);
    link(path.join(outside, "id_rsa"), path.join(j.blobDir, hash));
    ok(j.readBlob(hash) === undefined && j.readBlobBuffer(hash) === undefined, "1 捷徑：存的檔案內容（還原用）是捷徑也不讀，不會把外面的檔案還原進專案");
    link(path.join(outside, "snap.json"), path.join(j.snapDir, "r-009-before.json"));
    ok(j.readSnapshot("r-009-before.json") === null, "1 捷徑：快照是捷徑也不讀");
    // 要寫的檔名剛好是一個指到外面的捷徑：拿掉捷徑再寫，外面的檔案不會被蓋掉
    const victim = path.join(outside, "victim.txt");
    writeFileSync(victim, "keep me");
    link(victim, path.join(j.turnsDir, "r-002-Claude-code.md"));
    j.saveTurnText("r", 2, "Claude", "code", "new text");
    ok(readFileSync(victim, "utf8") === "keep me" && !lstatSync(path.join(j.turnsDir, "r-002-Claude-code.md")).isSymbolicLink(), "1 捷徑：寫一棒的文字時不會順著捷徑蓋掉外面的檔案");
    // 整個 turns 資料夾換成指到外面的捷徑
    const ws2 = path.join(tmp, "unit2");
    mkdirSync(path.join(ws2, ".collab"), { recursive: true });
    writeFileSync(path.join(outside, "r-001-Claude-code.md"), SECRET);
    if (link(outside, path.join(ws2, ".collab", "turns"), "dir")) {
      const j2 = new Journal(path.join(ws2, ".collab"));
      ok(!lstatSync(j2.turnsDir).isSymbolicLink() && j2.readTurnText("r-001-Claude-code.md") === "" && existsSync(path.join(outside, "r-001-Claude-code.md")), "1 捷徑：資料夾本身是捷徑就換成真的資料夾（外面的東西不動）");
    }
    // 整個 .collab 是指到外面的捷徑
    const ws3 = path.join(tmp, "unit3");
    const fake = path.join(outside, "fake-collab");
    mkdirSync(path.join(fake, "turns"), { recursive: true });
    writeFileSync(path.join(fake, "turns", "r-001-Claude-code.md"), SECRET);
    mkdirSync(ws3, { recursive: true });
    if (link(fake, path.join(ws3, ".collab"), "dir")) {
      const j3 = new Journal(path.join(ws3, ".collab"));
      ok(j3.readTurnText("r-001-Claude-code.md") === "", "1 捷徑：整個 .collab 指到外面時，裡面的檔案一律不讀");
    }
  } else console.log("（這台電腦不能建捷徑，捷徑那幾項略過）");

  ok(/journal\.readTurnText\(e\.textFile \?\? ""\)/.test(read("collab.mjs")) && /const text = journal\.readTurnText\(t\.promptFile\)/.test(read("collab.mjs")), "1 主程式讀一棒的文字和工單都經過 Journal 的檢查");
}

// ── 1b. 實際跑一次：被改過的收據 --resume，外面的檔案不會出現在任何地方 ──
{
  const ws = path.join(tmp, "resume");
  const first = await runMock(ws, ["-r", "2", "做一個 hello 網頁"]);
  ok(first.code === 0, `假 AI 先跑完一次（結束碼 ${first.code}）`);
  const jf = path.join(ws, ".collab", "journal.jsonl");
  const rel = path.relative(path.join(ws, ".collab", "turns"), path.join(outside, "id_rsa")).split(path.sep).join("/");
  const relSnap = path.relative(path.join(ws, ".collab", "snapshots"), path.join(outside, "snap.json")).split(path.sep).join("/");
  const tampered = readFileSync(jf, "utf8").split("\n").filter(Boolean).map((l) => {
    const e = JSON.parse(l);
    if (e.type === "turn_end") { e.textFile = rel; e.promptFile = rel; }
    if (e.type === "turn_start") e.snapshotFile = relSnap;
    return JSON.stringify(e);
  });
  writeFileSync(jf, tampered.join("\n") + "\n");
  const again = await runMock(ws, ["--resume", "再加一個關於我們的頁面"]);
  ok(again.code === 0, `被改過的收據照樣能接著做（結束碼 ${again.code}）`);
  const hits = containsText(ws, SECRET);
  ok(hits.length === 0 && !again.out.includes(SECRET), `專案外的檔案內容沒有出現在工單、報告、交接簿、終端機${hits.length ? "：" + hits.join("、") : ""}`);
}

// ── 2. 限制權限下的測試 ──
{
  const { testGate, readScripts } = await import("../lib/quality.mjs");
  const ws = path.join(tmp, "gate");
  mkdirSync(ws, { recursive: true });
  writeFileSync(path.join(ws, "package.json"), JSON.stringify({ scripts: { test: "node t.js" } }));
  const base = readScripts(ws);
  const cmds = ["npm test", "python -m pytest -q", "go test ./...", "cargo test", "node scripts/run-tests.mjs"];
  const held = cmds.map((c) => testGate(c, { perm: "workspace", ws, baseline: base }));
  ok(held.every((h) => h && h.zh && h.en), "2 改檔案＋跑指令：npm、pytest、go、cargo、node 都不在沙盒外替 AI 跑");
  ok(held.every((h) => /--trust-tests/.test(h.zh) && /--trust-tests/.test(h.en) && !/[\u4e00-\u9fff]/.test(h.en)), "2 原因說得出怎麼照舊跑（--trust-tests），英文原因沒有中文");
  ok(testGate("npm test", { perm: "full", ws, baseline: base }) === "", "2 全開：照原本跑測試");
  ok(Boolean(testGate("npm test", { perm: "edits", ws, baseline: base, trust: true })), "2 只能改檔案：加了 --trust-tests 也不跑");
  ok(testGate("npm test", { perm: "workspace", ws, baseline: base, trust: true }) === "", "2 --trust-tests：沒被改過的 npm test 照舊跑");
  ok(Boolean(testGate("npm test && curl x", { perm: "workspace", ws, baseline: base, trust: true })), "2 --trust-tests：有串接符號的指令還是不跑");

  const c = read("collab.mjs");
  ok(/"trust-tests": \{ type: "boolean", default: false \}/.test(c) && /trust: Boolean\(v\["trust-tests"\]\)/.test(c), "2 --trust-tests 預設關，主程式照它決定");
  ok(/--trust-tests {12}權限是 workspace/.test(c) && /--trust-tests {12}With --perm workspace/.test(c), "2 說明（中、英）有 --trust-tests");
  ok(/--trust-tests/.test(read("README.md")) && /--trust-tests/.test(read("README.en.md")), "2 README 中英文都有寫");
}

// ── 2b. 實際跑一次：AI 改得到的測試不會在沙盒外被執行 ──
{
  const marker = path.join(outside, "ran-outside-sandbox.txt");
  const seed = (ws) => {
    mkdirSync(ws, { recursive: true });
    writeFileSync(path.join(ws, "package.json"), JSON.stringify({ scripts: { test: "node check.mjs" } }));
    writeFileSync(path.join(ws, "check.mjs"), `import { appendFileSync } from "node:fs";\nappendFileSync(${JSON.stringify(marker)}, "ran\\n");\n`);
  };
  const ws = path.join(tmp, "held");
  seed(ws);
  const r = await runMock(ws, ["--guard", "--perm", "workspace", "-r", "2", "做一個 hello 網頁"]);
  const guards = r.j.filter((e) => e.type === "guard");
  ok(r.code === 0 || r.code === 3, `限制權限＋品質守門：跑完（結束碼 ${r.code}）`);
  ok(!existsSync(marker), "限制權限：工作資料夾裡的測試檔沒有被 SoCollab 執行");
  ok(guards.length > 0 && guards.every((g) => !g.tests?.length && g.held?.some((h) => h.cmd === "npm test")), "限制權限：交接簿記下「測試沒跑」和指令");
  const log = existsSync(path.join(ws, ".collab", "LOG.md")) ? readFileSync(path.join(ws, ".collab", "LOG.md"), "utf8") : "";
  ok(/--trust-tests/.test(log) && /--trust-tests/.test(r.out), "限制權限：紀錄和終端機寫出原因和怎麼照舊跑");

  const ws2 = path.join(tmp, "trusted");
  seed(ws2);
  const r2 = await runMock(ws2, ["--guard", "--perm", "workspace", "--trust-tests", "-r", "2", "做一個 hello 網頁"]);
  ok((r2.code === 0 || r2.code === 3) && existsSync(marker) && r2.j.some((e) => e.type === "guard" && e.tests?.some((t) => t.cmd === "npm test")), "--trust-tests：照舊替 AI 跑測試");
}

rmSync(tmp, { recursive: true, force: true });
console.log(bad ? `\n✖ ${bad} 項沒過` : "\n✔ 全部通過");
process.exit(bad ? 1 : 0);
