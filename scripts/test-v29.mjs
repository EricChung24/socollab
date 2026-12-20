#!/usr/bin/env node
// v0.29：聰明合併（預設關閉）
//   node scripts/test-v29.mjs
// 不連網路、不叫真的 AI（用 --mock）。

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const tmp = mkdtempSync(path.join(os.tmpdir(), "collab-v29-"));
let bad = 0;
const ok = (c, msg) => { console.log((c ? "✔ " : "✖ ") + msg); if (!c) bad++; };
const CLEAN = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/KEY|TOKEN|SECRET|PASSWORD/i.test(k)));
const SHARED = "line-1\nline-2\nline-3\nline-4\nline-5\n";

function run(flags, env = {}) {
  return new Promise((resolve) => {
    const ws = path.join(tmp, "w" + Math.random().toString(36).slice(2));
    mkdirSync(ws, { recursive: true });
    writeFileSync(path.join(ws, "shared.txt"), SHARED);
    let out = "";
    const child = spawn(process.execPath, [path.join(ROOT, "collab.mjs"), "--mock", "--no-dashboard", "--auto-close", "-r", "2", "--lang", "zh", "--codex-workers", "3", "--pipeline", ...flags, "-w", ws, "hello page"], {
      env: { ...CLEAN, COLLAB_MOCK_DELAY: "40", NO_COLOR: "1", COLLAB_ACCOUNTS_DIR: path.join(tmp, "home", "accounts"), COLLAB_HOME: path.join(tmp, "home"), ...env }, stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    const timer = setTimeout(() => child.kill(), 180000); // no-timeout: 整個測試的上限
    child.on("close", (code) => {
      clearTimeout(timer);
      const f = path.join(ws, ".collab", "journal.jsonl");
      const ev = existsSync(f) ? readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
      resolve({ code, out, ws, ev, end: ev.find((e) => e.type === "workers_end") });
    });
  });
}

try {
  const { merge3, asText } = await import("../lib/merge3.mjs");
  const w = await import("../lib/workers.mjs");
  const { snapshot } = await import("../lib/journal.mjs");

  // ── 1. 三方合併本身 ──
  const base = "a\nb\nc\nd\ne\nf\ng\n";
  let m = merge3(base, "A\nb\nc\nd\ne\nf\ng\n", "a\nb\nc\nd\ne\nf\nG\n");
  ok(m.clean && m.text === "A\nb\nc\nd\ne\nf\nG\n", "兩份改不同的地方：兩邊的修改都留下來");
  m = merge3("1\n2\n3\n4\n", "1\n2x\n3\n4\n", "1\n2\n3x\n4\n");
  ok(m.clean && m.text === "1\n2x\n3x\n4\n", "改的是相鄰但不同的兩行，也合得起來（git 會當成衝突）");
  m = merge3(base, "a\nB1\nc\nd\ne\nf\ng\n", "a\nB2\nc\nd\ne\nf\ng\n");
  ok(!m.clean && m.reason === "overlap" && m.conflicts[0].line === 2 && m.conflicts[0].ours[0] === "B1" && m.conflicts[0].theirs[0] === "B2", "改到同一行、改得不一樣：算真的衝突，標出第幾行");
  m = merge3(base, "a\nB\nc\nd\ne\nf\ng\n", "a\nB\nc\nd\ne\nf\ng\n");
  ok(m.clean && m.text === "a\nB\nc\nd\ne\nf\ng\n", "兩份改得一模一樣：不算衝突");
  m = merge3(base, base + "function a() {}\n", base + "function b() {}\n");
  ok(m.clean && m.text === base + "function a() {}\nfunction b() {}\n" && m.both.length === 1, "兩份都在檔案最後加新的東西：兩段都留，並記下來請審查看");
  m = merge3("", "<h1>A</h1>\n", "<h1>B</h1>\n");
  ok(!m.clean, "兩份各自新增同一個檔案、內容不同：不硬接在一起，算衝突");
  m = merge3("1\r\n2\r\n3\r\n4\r\n", "x\r\n2\r\n3\r\n4\r\n", "1\r\n2\r\n3\r\ny\r\n");
  ok(m.clean && m.text === "x\r\n2\r\n3\r\ny\r\n", "Windows 換行（CRLF）合併後照樣是 CRLF");
  m = merge3("1\n2\n3\n", "1\nA\n2\n3\n", "1\n2x\n3\n");
  ok(!m.clean, "在別人改的那一行旁邊插入新的行：不知道誰排前面，保守算衝突");
  ok(asText(Buffer.from([0x89, 0x50, 0x00, 0x01])) === null && asText(Buffer.from("中文")) === "中文", "二進位檔不逐行合併，文字檔可以");

  // ── 2. 放回正本（直接呼叫 mergeBack）──
  const setup = (name, files) => {
    const dir = path.join(tmp, name);
    const main = path.join(dir, "main");
    const blobs = path.join(dir, "blobs");
    mkdirSync(main, { recursive: true });
    mkdirSync(blobs, { recursive: true });
    for (const [f, t] of Object.entries(files)) writeFileSync(path.join(main, f), t);
    const snap = snapshot(main, blobs);
    const worker = (i, edit, extra = {}) => {
      const d = path.join(dir, String(i));
      mkdirSync(d, { recursive: true });
      for (const [f, t] of Object.entries(files)) writeFileSync(path.join(d, f), t);
      edit(d);
      return { i, ok: true, dir: d, files: [], ...extra };
    };
    const opts = (writers = new Map()) => ({ smart: true, writers, keepDir: path.join(dir, "conflicts"), baseBuffer: (rel) => { try { return readFileSync(path.join(blobs, snap[rel])); } catch { return undefined; } } });
    return { main, snap, worker, opts, dir };
  };
  const edit = (f, from, to) => (d) => writeFileSync(path.join(d, f), readFileSync(path.join(d, f), "utf8").replace(from, to));

  // 2a 預設（關閉）：照原本，兩份改同一個檔案只留一份
  {
    const S = setup("off", { "app.js": SHARED });
    const r = [S.worker(1, edit("app.js", "line-1", "one")), S.worker(2, edit("app.js", "line-5", "five"))];
    const got = w.mergeBack(S.main, r, S.snap);
    const txt = readFileSync(path.join(S.main, "app.js"), "utf8");
    ok(got.conflicts.length === 1 && txt.includes("one") && !txt.includes("five") && !got.merged, "沒打開聰明合併：跟原本一樣只留先交的那份（流程不變）");
  }
  // 2b 打開：各改各的都放回
  {
    const S = setup("on", { "app.js": SHARED });
    const r = [S.worker(1, edit("app.js", "line-1", "one")), S.worker(2, edit("app.js", "line-5", "five"))];
    const got = w.mergeBack(S.main, r, S.snap, S.opts());
    const txt = readFileSync(path.join(S.main, "app.js"), "utf8");
    ok(!got.conflicts.length && txt === "one\nline-2\nline-3\nline-4\nfive\n" && got.merged.length === 1 && got.merged[0].from === 2 && got.merged[0].with === 1, "打開聰明合併：兩份各改各的地方都放回，記下是哪兩份合在一起");
  }
  // 2c 真的衝突：留負責的那份，沒採用的那份存起來
  {
    const S = setup("clash", { "app.js": SHARED });
    const r = [S.worker(1, edit("app.js", "line-2", "first")), S.worker(2, edit("app.js", "line-2", "owner"), { files: ["app.js"] })];
    const got = w.mergeBack(S.main, r, S.snap, S.opts());
    const txt = readFileSync(path.join(S.main, "app.js"), "utf8");
    const c = got.conflicts[0];
    ok(got.conflicts.length === 1 && c.kept === 2 && c.dropped === 1 && c.why === "overlap" && txt.includes("owner") && !txt.includes("first"), "真的衝突：有說負責這個檔案的那份贏（就算它後交）");
    ok(Boolean(c.saved) && readFileSync(c.saved, "utf8").includes("first") && c.lines?.[0]?.line === 2, "沒採用的那份整份存起來，並標出衝突在第幾行附近");
  }
  // 2d 流水線：一份一份合併，後做完的不會蓋掉先放回的
  {
    const S = setup("pipe", { "app.js": SHARED });
    const writers = new Map();
    const a = S.worker(1, edit("app.js", "line-1", "one"));
    const b = S.worker(2, edit("app.js", "line-4", "four"));
    w.mergeBack(S.main, [a], S.snap, S.opts(writers));
    const got = w.mergeBack(S.main, [b], S.snap, S.opts(writers));
    const txt = readFileSync(path.join(S.main, "app.js"), "utf8");
    ok(txt.includes("one") && txt.includes("four") && got.merged.length === 1, "流水線一份一份合併：後做完的那份不會把先放回的蓋掉");
    // 同一件事沒打開時：後面那份直接蓋過去（原本的行為，這也是打開的理由）
    const S2 = setup("pipe-off", { "app.js": SHARED });
    w.mergeBack(S2.main, [S2.worker(1, edit("app.js", "line-1", "one"))], S2.snap);
    w.mergeBack(S2.main, [S2.worker(2, edit("app.js", "line-4", "four"))], S2.snap);
    ok(!readFileSync(path.join(S2.main, "app.js"), "utf8").includes("one"), "（對照）沒打開時，流水線後做完的那份會蓋掉先放回的");
  }
  // 2e 一份刪掉、一份有改；二進位檔
  {
    const S = setup("del", { "app.js": SHARED, "logo.bin": Buffer.from([1, 0, 2, 3]) });
    const r = [
      S.worker(1, (d) => { rmSync(path.join(d, "app.js")); writeFileSync(path.join(d, "logo.bin"), Buffer.from([9, 0, 9])); }),
      S.worker(2, (d) => { edit("app.js", "line-3", "three")(d); writeFileSync(path.join(d, "logo.bin"), Buffer.from([7, 0, 7])); }),
    ];
    const got = w.mergeBack(S.main, r, S.snap, S.opts());
    ok(got.conflicts.some((c) => c.path === "app.js" && c.why === "deleted") && got.conflicts.some((c) => c.path === "logo.bin" && c.why === "binary"), "一份刪掉一份有改、二進位檔：沒辦法逐行合併，照原本的規則並說明原因");
  }
  // 2f 分工紀錄寫出自動合併和存起來的那份
  {
    const doc = w.subtasksDoc({ n: 3, at: "now", workers: [{ i: 1, status: "ok" }], merged: { conflicts: [{ path: "x.js", kept: 1, dropped: 2, saved: ".collab/conflicts/turn-3/2/x.js" }], auto: [{ path: "y.js", from: 2, with: 1 }] }, en: false });
    ok(/自動合併：y\.js（1 號＋2 號）/.test(doc) && /沒採用的那份存在 \.collab\/conflicts\/turn-3\/2\/x\.js/.test(doc), "分工紀錄（SUBTASKS.md）寫出自動合併的檔案和沒採用的那份存在哪");
  }

  // ── 3. 整個流程（假 AI）──
  const on = await run(["--smart-merge"], { COLLAB_MOCK_SHARED: "1" });
  const sh = readFileSync(path.join(on.ws, "shared.txt"), "utf8");
  ok(on.code === 0 && sh.includes("line-2 edited by #2") && sh.includes("line-3 edited by #3"), "打開聰明合併跑一次：兩個分身改 shared.txt 不同行，兩邊都放回");
  ok(on.end?.smartMerge === true && on.end?.autoMerged?.some((a) => a.path === "shared.txt") && !on.end?.conflicts?.length, "收據簿記著這一棒用聰明合併、哪個檔案是自動合併的");
  ok(/個自動合併/.test(on.out), "終端機寫出「幾個自動合併」");
  const turnFiles = readdirSafe(path.join(on.ws, ".collab", "turns"));
  ok(turnFiles.some((f) => /review-prompt/.test(f) && /自動合併 1 個檔案/.test(readFileSync(path.join(on.ws, ".collab", "turns", f), "utf8"))), "審查拿到的工單寫著哪個檔案是兩份合在一起的");

  const clash = await run(["--smart-merge"], { COLLAB_MOCK_SHARED: "clash" });
  const cc = clash.end?.conflicts?.find((c) => c.path === "shared.txt");
  ok(clash.code === 0 && cc?.smart && cc.why === "overlap" && cc.saved && existsSync(path.join(clash.ws, cc.saved)), "兩個分身改同一行：算真的衝突，沒採用的那份存在 .collab/conflicts");
  ok(turnFilesHave(clash.ws, /review-prompt/, /審查請打開沒採用的那份/), "審查拿到的工單寫著衝突在哪、沒採用的那份存在哪");

  const off = await run([], { COLLAB_MOCK_SHARED: "1" });
  ok(off.code === 0 && !off.end?.smartMerge && !off.end?.autoMerged && !existsSync(path.join(off.ws, ".collab", "conflicts")), "沒打開（預設）：流程和原本一樣，沒有自動合併、不存衝突檔");

  // ── 4. 說明、啟動頁 ──
  const help = await new Promise((resolve) => {
    let o = "";
    const c = spawn(process.execPath, [path.join(ROOT, "collab.mjs"), "--help", "--lang", "zh"], { env: { ...CLEAN, NO_COLOR: "1", COLLAB_HOME: path.join(tmp, "home") } });
    c.stdout.on("data", (d) => (o += d));
    const t = setTimeout(() => c.kill(), 20000); // no-timeout: --help 最多等 20 秒
    c.on("close", () => { clearTimeout(t); resolve(o); });
  });
  ok(/--smart-merge\s+聰明合併/.test(help) && /預設關閉/.test(help.split("--smart-merge")[1] ?? ""), "--help 有 --smart-merge，寫著預設關閉");
  const L = readFileSync(path.join(ROOT, "lib", "launcher.mjs"), "utf8");
  ok(/id="mergemode"/.test(L) && /<select id="mergemode">\s*<option value="off">關閉（預設）<\/option>/.test(L) && /body\.smartMerge === true\) args\.push\("--smart-merge"\)/.test(L), "啟動頁有「聰明合併」，預設關閉，打開才加 --smart-merge");
  ok(/smartMerge: \/\^\(true\|false\)\$\//.test(readFileSync(path.join(ROOT, "lib", "home.mjs"), "utf8")) && /setSel\("mergemode"/.test(readFileSync(path.join(ROOT, "lib", "auth-ui.mjs"), "utf8")), "這個選擇會記住，下次打開啟動頁照上次");
  const EN = readFileSync(path.join(ROOT, "lib", "i18n-en.mjs"), "utf8");
  ok(/^聰明合併 => Smart merge$/m.test(EN) && /^🔀 打開：各改各的都放回 => /m.test(EN) && /^個自動合併（兩份各改各的都放回了） => /m.test(EN), "英文模式：啟動頁和儀表板的新字都有翻譯");
} catch (err) {
  console.log("✖ 測試本身出錯：" + (err?.stack ?? err));
  bad++;
}

function readdirSafe(d) {
  try { return readdirSync(d); } catch { return []; }
}
function turnFilesHave(ws, nameRe, textRe) {
  const d = path.join(ws, ".collab", "turns");
  return readdirSafe(d).some((f) => nameRe.test(f) && textRe.test(readFileSync(path.join(d, f), "utf8")));
}

try { rmSync(tmp, { recursive: true, force: true }); } catch {}
console.log(bad ? `\n✖ ${bad} 項沒過` : "\n✔ v0.29 全部通過");
process.exit(bad ? 1 : 0);
