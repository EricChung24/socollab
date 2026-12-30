#!/usr/bin/env node
// v0.38：程式盤點（2026-12-27）找到的 5 個中等 bug 修好了，這裡一項一項確認
//   1. agents.json 打錯一個字（讀不懂）時，新增、拿掉自訂 AI 不會把整個檔案蓋掉；看不懂的項目存檔時原樣留著
//   2. 停止時拿不到程序清單：不再照舊名單亂關，號碼被別的程式重複用了也不會誤關
//   3. account login codex <名字> --device-auth（和 --console）可以用了，不會報「參數有誤」
//   4. 直接做 + 沒額度：隊伍裡沒人可換時，找電腦上有裝的其他 AI；都沒有就等一下再試，不停下來問你
//   5. 子代理複製資料夾時，指向主資料夾的絕對路徑捷徑改指向自己那一份，不會直接寫進主資料夾
//   node scripts/test-v38.mjs   （不連網路、不叫真的 AI）

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const tmp = mkdtempSync(path.join(os.tmpdir(), "socollab-v38-"));
process.env.COLLAB_ACCOUNTS_DIR = path.join(tmp, "settings", "accounts");
const isWin = process.platform === "win32";
let bad = 0;
const ok = (c, msg) => { console.log((c ? "✔ " : "✖ ") + msg); if (!c) bad++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CLEAN = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/KEY|TOKEN|SECRET|PASSWORD/i.test(k)));

/** 跑 collab.mjs 一次；最多等 limitMs */
function collab(args, { env = {}, limitMs = 150000 } = {}) {
  const child = spawn(process.execPath, [path.join(ROOT, "collab.mjs"), ...args], { cwd: tmp, env: { ...CLEAN, COLLAB_ACCOUNTS_DIR: process.env.COLLAB_ACCOUNTS_DIR, NO_COLOR: "1", ...env }, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  child.stdout.on("data", (b) => (out += b));
  child.stderr.on("data", (b) => (out += b));
  const exited = new Promise((r) => child.on("close", r));
  const timer = new Promise((r) => setTimeout(() => r("timeout"), limitMs)); // no-timeout: 這就是上限
  return Promise.race([exited, timer]).then((code) => {
    if (child.exitCode == null) child.kill();
    return { code, out };
  });
}
const journal = (ws) => {
  const f = path.join(ws, ".collab", "journal.jsonl");
  return existsSync(f) ? readFileSync(f, "utf8").split("\n").filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }) : [];
};
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e?.code === "EPERM"; } };
/** 開一個會一直睡的 node 程序 */
const sleeper = (opts = {}) => spawn(process.execPath, ["-e", "setTimeout(() => {}, 120000)"], { stdio: "ignore", ...opts });
const waitGone = async (pid, ms = 8000) => { const t0 = Date.now(); while (alive(pid) && Date.now() - t0 < ms) await sleep(100); return !alive(pid); };

// ── 1. agents.json 打錯字 ──
{
  const { agentsFile, loadAgents, readAgentsFile, removeAgent, upsertAgent } = await import("../lib/custom-agents.mjs");
  const f = agentsFile();
  mkdirSync(path.dirname(f), { recursive: true });
  const broken = '[\n  { "name": "OpenCode", "command": "opencode run" }\n  { "name": "Qwen", "command": "qwen" }\n]\n'; // 少一個逗號
  writeFileSync(f, broken);
  ok(readAgentsFile().error !== null && loadAgents().length === 0, "1 讀不懂的 agents.json：看得出是檔案壞了，不是空的");
  const r = upsertAgent("Aider=aider --yes-always");
  ok(r.ok === false && r.broken === true && /沒有動你的檔案/.test(r.error), "1 新增：檔案壞了就不寫，說明要先修好");
  ok(readFileSync(f, "utf8") === broken, "1 新增：原本的 agents.json 一個字都沒變（原本會被蓋成只剩新的一位）");
  const rm = removeAgent("OpenCode");
  ok(rm.ok === false && rm.broken === true && readFileSync(f, "utf8") === broken, "1 拿掉：檔案壞了也不寫");
  const en = upsertAgent("Aider=aider", { lang: "en" });
  ok(/left as it is/.test(en.error) && !/[\u4e00-\u9fff]/.test(en.error.replace(f, "")), "1 英文模式的說明是英文");
  const cli = await collab(["agent", "add", "Aider=aider"]);
  ok(cli.code === 2 && readFileSync(f, "utf8") === broken, `1 指令列 agent add：檔案壞了就退出、不寫（結束碼 ${cli.code}）`);
  const list = await collab(["agent", "list"]);
  ok(list.code === 2 && /看不懂/.test(list.out), "1 指令列 agent list：說檔案看不懂，不是假裝沒有登記");
  const run = await collab(["--mock", "--no-open", "--no-dashboard", "--auto-close", "-r", "1", "-w", path.join(tmp, "ws-agents"), "hello"], { env: { COLLAB_MOCK_DELAY: "20", COLLAB_DASH_LINGER_MS: "0" } });
  ok(/⚠ 自訂 AI：/.test(run.out) && readFileSync(f, "utf8") === broken, "1 開始任務時：提醒自訂 AI 的檔案讀不懂，檔案不動");

  // 看得懂的檔案裡有一項這版不認得（例如名字不合規則）：存檔時原樣留著，不會默默刪掉
  writeFileSync(f, JSON.stringify([{ name: "OpenCode", command: "opencode run" }, { name: "9bad", command: "x" }, { name: "Qwen", command: "qwen" }], null, 2));
  const r2 = upsertAgent("Aider=aider");
  const saved = JSON.parse(readFileSync(f, "utf8"));
  ok(r2.ok && saved.length === 4 && saved.some((x) => x.name === "9bad") && saved.some((x) => x.name === "Aider"), "1 新增：其他人和看不懂的那一項都留著");
  ok(removeAgent("Qwen").ok && JSON.parse(readFileSync(f, "utf8")).some((x) => x.name === "9bad"), "1 拿掉：看不懂的那一項還是留著");
  writeFileSync(f, "");
  ok(upsertAgent("Aider=aider").ok === false && readFileSync(f, "utf8") === "", "1 空白檔案也算讀不懂，不寫");
}

// ── 2. 停止時拿不到程序清單 ──
{
  const { ProcTree, listProcsFor } = await import("../lib/proctree.mjs");
  // 一個已經結束的程序號碼（不在了）
  const gone = sleeper();
  gone.kill();
  await new Promise((r) => gone.on("close", r));
  const m = await listProcsFor([process.pid, gone.pid]);
  ok(m instanceof Map && m.get(process.pid) === process.ppid && !m.has(gone.pid), "2 只查幾個號碼：查得到自己的上司，不在的號碼不列");

  // 名單上記著一個號碼，但它現在是別的程式（上司不一樣）
  const root = sleeper({ detached: !isWin });
  const other = sleeper();
  await sleep(300);
  const t = new ProcTree(root, { intervalMs: 0, list: async () => null });
  t.known.set(other.pid, 1); // 記錄裡的上司是 1，現在的上司是這個測試
  await t.kill({ graceMs: 300 });
  ok(await waitGone(root.pid), "2 整張清單拿不到：AI 本身照樣關掉");
  ok(alive(other.pid), "2 整張清單拿不到：號碼被別的程式重複用了，不會誤關（原本照舊名單全部關）");

  // 連只查幾個號碼也查不到：名單上的一個都不碰
  const root2 = sleeper({ detached: !isWin });
  await sleep(300);
  const t2 = new ProcTree(root2, { intervalMs: 0, list: async () => null, listFor: async () => null });
  t2.known.set(other.pid, process.pid); // 就算記錄看起來對得上，也查不到現在的狀況
  await t2.kill({ graceMs: 300 });
  ok(await waitGone(root2.pid) && alive(other.pid), "2 什麼都查不到：只關 AI 本身，名單上的不碰");

  // 查得到、上司也對得上的：照樣關（AI 叫出來、自己跑掉的小工）
  const root3 = sleeper({ detached: !isWin });
  const kid = sleeper({ detached: !isWin });
  await sleep(300);
  const t3 = new ProcTree(root3, { intervalMs: 0, list: async () => null });
  t3.known.set(kid.pid, process.pid);
  await t3.kill({ graceMs: 300 });
  ok(await waitGone(kid.pid), "2 整張清單拿不到時，名單上上司對得上的小工照樣關掉");
  try { other.kill(); } catch {}
}

// ── 3. account login 的 --device-auth、--console ──
{
  const { checkName, loginArgs } = await import("../lib/accounts.mjs");
  ok(!checkName("--device-auth").ok && !checkName("-x").ok && checkName("個人").ok, "3 帳號名字不能用 - 開頭");
  ok(loginArgs("codex", { deviceAuth: true }).includes("--device-auth") && loginArgs("claude", { console: true }).includes("--console"), "3 登入參數有帶上");
  const missing = path.join(tmp, "no-such-codex");
  const r = await collab(["account", "login", "codex", "personal", "--device-auth"], { env: { COLLAB_CODEX_BIN: missing } });
  ok(!/參數有誤|Invalid options/.test(r.out), "3 account login codex personal --device-auth：不再報「參數有誤」");
  ok(/登入 Codex：帳號「personal」/.test(r.out), "3 有走到登入那一步（這裡故意給一個不存在的 codex）");
  const r2 = await collab(["account", "login", "claude", "work", "--console"], { env: { COLLAB_CLAUDE_BIN: missing } });
  ok(!/參數有誤|Invalid options/.test(r2.out), "3 account login claude work --console：不再報「參數有誤」");
  if (!isWin) {
    // 用一個假的 codex 記下收到的參數
    const fake = path.join(tmp, "fake-codex");
    const argsFile = path.join(tmp, "codex-args.txt");
    writeFileSync(fake, `#!/bin/sh\necho "$@" >> "${argsFile}"\n`, { mode: 0o755 });
    await collab(["account", "login", "codex", "personal", "--device-auth"], { env: { COLLAB_CODEX_BIN: fake } });
    ok(existsSync(argsFile) && /login --device-auth/.test(readFileSync(argsFile, "utf8")), "3 Codex 真的收到 login --device-auth");
    writeFileSync(argsFile, "");
    const r3 = await collab(["account", "login", "codex", "--device-auth"], { env: { COLLAB_CODEX_BIN: fake } });
    ok(/login --device-auth/.test(readFileSync(argsFile, "utf8")) && /代碼/.test(r3.out), "3 不寫名字也可以（用目前選的帳號），畫面說明改成輸入代碼");
  }
}

// ── 4. 直接做 + 沒額度 + 隊伍裡沒人可換 ──
{
  // 另一個設定資料夾：第 3 項登入時建了 Claude 的「work」帳號，這裡要測「沒有別的帳號可換」
  const env = { COLLAB_ACCOUNTS_DIR: path.join(tmp, "settings-4", "accounts"), COLLAB_MOCK_DELAY: "20", COLLAB_MOCK_PM_DELAY: "30", COLLAB_DASH_LINGER_MS: "0", COLLAB_CLOSE_LINGER_MS: "0", COLLAB_MOCK_QUOTA: "Claude:3", COLLAB_WORKER_DIR: path.join(tmp, "workers") };
  const base = ["--mock", "--no-open", "--no-dashboard", "--lead", "claude", "--coder", "claude", "-r", "2"];
  const ws = path.join(tmp, "ws-solo");
  const r = await collab([...base, "-w", ws, "hello page"], { env });
  const ev = journal(ws);
  ok(!/儀表板上選要怎麼做/.test(r.out), "4 只有 Claude 上場、Claude 沒額度：沒有停下來問你要換誰（原本會一直等）");
  ok(ev.some((e) => e.type === "auto_decision" && /沒額度/.test(e.text) && /Codex/.test(e.text)), "4 自動換電腦上有的 Codex 接手，記在收據");
  ok(r.code === 0, `4 換人後照樣跑完（結束碼 ${r.code}）`);

  const ws2 = path.join(tmp, "ws-none");
  const t0 = Date.now();
  const r2 = await collab([...base, "-w", ws2, "hello page"], { env: { ...env, COLLAB_MOCK_MISSING: "Codex,Gemini", COLLAB_QUOTA_WAIT_MS: "500" } });
  const ev2 = journal(ws2);
  ok(!/儀表板上選要怎麼做/.test(r2.out), "4 別的 AI 都沒裝：也不停下來問你");
  ok(ev2.some((e) => e.type === "auto_decision" && /等 1 分鐘再試|再試/.test(e.text)), "4 等一下再試同一位，記在收據");
  ok(r2.code === 0 && Date.now() - t0 < 140000, `4 額度回來後接著跑完（結束碼 ${r2.code}）`);

  const ws3 = path.join(tmp, "ws-en");
  const r3 = await collab([...base, "--lang", "en", "-w", ws3, "hello page"], { env });
  const ev3 = journal(ws3);
  ok(r3.code === 0 && ev3.some((e) => e.type === "auto_decision" && /ran out of quota; picked/.test(e.text)), "4 英文模式：收據寫英文");

  // PRD 開發不受影響：照原本停下來問你（這裡只看程式碼，PRD 的流程 test-v30 有跑）
  const src = readFileSync(path.join(ROOT, "collab.mjs"), "utf8");
  ok(/if \(!decision && isDirect\(\)\) decision = installedOutside\(/.test(src) && /status = "needs_switch"/.test(src), "4 只有直接做會自己找人、等一下再試；PRD 開發照原本問你");
}

// ── 5. 子代理複製資料夾時的捷徑 ──
{
  const { copyWorkspaceAsync, linkForCopy } = await import("../lib/workers.mjs");
  ok(linkForCopy("/w/main", "/tmp/k/1", "/w/main/a/l", "/w/main/src/x.js") === path.join("..", "src", "x.js"), "5 指向主資料夾裡面的絕對路徑：改成相對路徑");
  ok(linkForCopy("/w/main", "/tmp/k/1", "/w/main/l", "../x") === "../x", "5 相對路徑的捷徑照原樣");
  ok(linkForCopy("/w/main", "/tmp/k/1", "/w/main/l", "/etc/hosts") === "/etc/hosts", "5 指到外面的照原樣（資安檢查另外處理）");
  const src = path.join(tmp, "main-ws");
  mkdirSync(path.join(src, "src"), { recursive: true });
  mkdirSync(path.join(src, "lib"), { recursive: true });
  writeFileSync(path.join(src, "src", "app.js"), "original\n");
  let made = false;
  try { symlinkSync(path.join(src, "src", "app.js"), path.join(src, "lib", "app-link.js")); made = true; } catch {}
  if (!made) console.log("（這台電腦不能做捷徑，略過第 5 項的實際複製）");
  else {
    const dst = path.join(tmp, "worker-copy");
    await copyWorkspaceAsync(src, dst);
    const l = path.join(dst, "lib", "app-link.js");
    ok(!path.isAbsolute(readlinkSync(l)), "5 分身裡的捷徑是相對路徑");
    ok(realpathSync(l) === realpathSync(path.join(dst, "src", "app.js")), "5 分身裡的捷徑指向分身自己那一份");
    writeFileSync(l, "changed by worker\n");
    ok(readFileSync(path.join(src, "src", "app.js"), "utf8") === "original\n", "5 子代理透過捷徑寫檔，主資料夾的檔案沒變（要經過合併才會放回）");
  }
}

console.log(bad ? `\n✖ ${bad} 項沒過` : "\n✔ v0.38 全部通過");
process.exit(bad ? 1 : 0);
