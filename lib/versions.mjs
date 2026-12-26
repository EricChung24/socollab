// 版本點：每一棒做完，自動把工作資料夾存一個版本，之後可以比較、退回。
// 比喻：遊戲的存檔點。每過一關（一棒）自動存一次檔，玩壞了可以讀回任何一個存檔；
// 讀檔前也會先把「現在」存一份，所以讀錯了還能再讀回來。
//   - 用 git，但存在自己的地方：工作資料夾的 .collab/history.git（「影子倉庫」）。
//     不碰你自己的 .git、分支、遠端，也不會推送到任何地方，只在你的電腦上。
//   - 不存 .collab、.git、node_modules。
//   - 電腦沒有 git 就不存版本點，其他功能照常（健檢會提醒）。
//   - 也可以自己用 git 看：git --git-dir=.collab/history.git --work-tree=. log

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * 每個 git 指令都加上的安全設定（v0.35 資安）：.git/config 是 AI 或別人的專案改得到的，
 * 裡面可以設定「git 跑的時候順便執行某個程式」。這幾個是最常見的入口，一律關掉。
 */
export const SAFE_GIT = ["-c", "core.fsmonitor=false", "-c", "core.hooksPath=" + os.devNull, "-c", "core.pager=cat", "-c", "credential.helper="];
// 用名字設定、沒辦法一個個關掉的：檔案過濾器（filter）、差異轉換（textconv）、外部差異程式
const RISKY_KEY = /^(filter\.[^\n]*\.(clean|smudge|process)|diff\.[^\n]*\.(textconv|command)|diff\.external|core\.fsmonitor|core\.hookspath)$/i;
/**
 * 看某個倉庫自己的設定裡有沒有會執行外部程式的項目。有的話回傳那些設定名稱（git-lfs 的不算）。
 * base：["-C", ws] 或 ["--git-dir", dir]
 */
export function riskyGitConfig(base, { cwd, env } = {}) {
  const r = spawnSync("git", [...base, ...SAFE_GIT, "config", "--local", "--list", "--includes"], { cwd, encoding: "utf8", windowsHide: true, timeout: 10000, env: env ?? process.env });
  if (r.status !== 0) return [];
  const out = [];
  for (const line of String(r.stdout || "").split("\n")) {
    const i = line.indexOf("=");
    if (i < 0) continue;
    const k = line.slice(0, i), val = line.slice(i + 1).trim();
    if (!RISKY_KEY.test(k)) continue;
    if (/^filter\.lfs\./i.test(k) && /^git-lfs (clean|smudge|filter-process)\b/.test(val)) continue; // Git LFS 自己的設定
    if (/^core\.fsmonitor$/i.test(k) && /^(false|0|no|off|)$/i.test(val)) continue;
    out.push(k);
  }
  return out;
}

export const HISTORY_DIR = path.join(".collab", "history.git");
const EXCLUDE = ["/.collab/", ".git", "node_modules/", ".DS_Store", "Thumbs.db"].join("\n") + "\n";

let gitOk = null;
/** 這台電腦有沒有 git */
export function gitAvailable(bin = "git") {
  if (gitOk !== null) return gitOk;
  try {
    const r = spawnSync(bin, ["--version"], { encoding: "utf8", windowsHide: true, timeout: 8000 });
    gitOk = r.status === 0 && /git version/i.test(r.stdout || "");
  } catch {
    gitOk = false;
  }
  return gitOk;
}

function gitEnv() {
  const env = { ...process.env };
  for (const k of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_CEILING_DIRECTORIES"]) delete env[k];
  return {
    ...env,
    GIT_AUTHOR_NAME: "SoCollab", GIT_AUTHOR_EMAIL: "socollab@localhost",
    GIT_COMMITTER_NAME: "SoCollab", GIT_COMMITTER_EMAIL: "socollab@localhost",
    GIT_TERMINAL_PROMPT: "0", LC_ALL: "C",
  };
}
// 同一個影子倉庫的設定檔沒變就不用每次重看（每一棒會跑好幾個 git 指令）
const riskyCache = new Map();
function riskyHistory(ws) {
  const dir = path.join(ws, HISTORY_DIR);
  let stamp = "";
  try { const st = statSync(path.join(dir, "config")); stamp = st.mtimeMs + ":" + st.size; } catch { return false; }
  const hit = riskyCache.get(dir);
  if (hit && hit.stamp === stamp) return hit.risky;
  const risky = riskyGitConfig(["--git-dir", dir], { cwd: ws, env: gitEnv() }).length > 0;
  riskyCache.set(dir, { stamp, risky });
  return risky;
}
/** 在影子倉庫跑 git（永遠指定 --git-dir 和 --work-tree，不會碰到你自己的 .git） */
function g(ws, args, opts = {}) {
  // 影子倉庫的設定是 SoCollab 自己建的；裡面出現會執行外部程式的設定，就是被改過了：不動它（v0.35 資安）
  if (!opts.skipCheck && riskyHistory(ws)) return { ok: false, out: "", err: "unsafe-config" };
  const r = spawnSync("git", ["--git-dir", path.join(ws, HISTORY_DIR), "--work-tree", ws, "-c", "core.autocrlf=false", "-c", "core.quotepath=false", "-c", "commit.gpgsign=false", ...SAFE_GIT, ...args], {
    cwd: ws, encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024, env: gitEnv(), timeout: opts.timeout ?? 120000,
  });
  return { ok: r.status === 0, out: r.stdout || "", err: (r.stderr || "").trim() || (r.error ? String(r.error.message) : "") };
}

/** 準備好影子倉庫（沒有就建立）。回傳 { ok, error } */
export function initVersions(ws) {
  if (!gitAvailable()) return { ok: false, error: "no-git" };
  const dir = path.join(ws, HISTORY_DIR);
  if (!existsSync(path.join(dir, "HEAD"))) {
    mkdirSync(dir, { recursive: true });
    const r = spawnSync("git", ["init", "--quiet", "--bare", dir], { encoding: "utf8", windowsHide: true, env: gitEnv(), timeout: 30000 });
    if (r.status !== 0) return { ok: false, error: (r.stderr || "").trim() || "git init failed" };
    // 這是「有工作資料夾」的倉庫，只是 .git 放在別的地方
    g(ws, ["config", "core.bare", "false"]);
  }
  try {
    mkdirSync(path.join(dir, "info"), { recursive: true });
    writeFileSync(path.join(dir, "info", "exclude"), EXCLUDE, "utf8");
  } catch {}
  return { ok: true };
}

export const hasVersions = (ws) => existsSync(path.join(ws, HISTORY_DIR, "HEAD"));
const head = (ws) => {
  const r = g(ws, ["rev-parse", "--verify", "--quiet", "HEAD"]);
  return r.ok ? r.out.trim() : "";
};

/** 這一版改了哪些檔案：[{ path, add, del, st }]（st 是 A 新增、M 修改、D 刪除） */
function filesOf(ws, sha) {
  const ns = g(ws, ["diff-tree", "--root", "--no-commit-id", "-r", "--numstat", "-M", sha]);
  const st = g(ws, ["diff-tree", "--root", "--no-commit-id", "-r", "--name-status", "-M", sha]);
  const stOf = new Map();
  for (const line of st.out.split("\n")) {
    const p = line.split("\t");
    if (p.length >= 2) stOf.set(p[p.length - 1], p[0][0]);
  }
  const out = [];
  for (const line of ns.out.split("\n")) {
    const p = line.split("\t");
    if (p.length < 3) continue;
    const file = p[p.length - 1].replace(/^.*=> /, "").replace(/[{}]/g, "");
    out.push({ path: file, add: p[0] === "-" ? null : Number(p[0]), del: p[1] === "-" ? null : Number(p[1]), st: stOf.get(file) || "M" });
  }
  return out;
}

/**
 * 存一個版本點。沒有改東西就不存（除非 force，例如第一個起點）。
 * 回傳 { sha, short, files, count } 或 null（沒改、沒 git、出錯）
 */
export function saveVersion(ws, message, { force = false } = {}) {
  if (!hasVersions(ws) && !initVersions(ws).ok) return null;
  const add = g(ws, ["add", "-A", "--", "."]);
  if (!add.ok) return null;
  const prev = head(ws);
  const same = prev ? g(ws, ["diff", "--cached", "--quiet", "HEAD"]).ok : false;
  if (same && !force) return null;
  const c = g(ws, ["commit", "--quiet", "--no-verify", ...(same || !prev ? ["--allow-empty"] : []), "-m", String(message).slice(0, 500)]);
  if (!c.ok) return null;
  const sha = head(ws);
  if (!sha) return null;
  const files = filesOf(ws, sha);
  return { sha, short: sha.slice(0, 7), files: files.slice(0, 60), count: files.length };
}

/** 列出版本點，新的在前面：[{ sha, short, at, message }] */
export function listVersions(ws, max = 200) {
  if (!hasVersions(ws) || !head(ws)) return [];
  const r = g(ws, ["log", "--format=%H%x1f%ct%x1f%s", "-n", String(max)]);
  return r.out.split("\n").filter(Boolean).map((l) => {
    const [sha, ct, message] = l.split("\x1f");
    return { sha, short: sha.slice(0, 7), at: Number(ct) * 1000, message };
  });
}

/** 一個檔案在兩個版本之間的差異（統一格式的文字，太長會截掉） */
export function fileDiff(ws, a, b, file) {
  if (!validSha(a) || !validSha(b)) return null;
  const r = g(ws, ["diff", "--no-color", "-M", a, b, "--", file]);
  return r.ok ? r.out.slice(0, 400000) : null;
}

export const validSha = (s) => /^[0-9a-f]{7,40}$/.test(String(s ?? ""));

/** 找到版本（完整或前幾碼都可以）。回傳完整 sha 或空字串 */
export function resolveVersion(ws, ref) {
  if (!validSha(ref) || !hasVersions(ws)) return "";
  const r = g(ws, ["rev-parse", "--verify", "--quiet", ref + "^{commit}"]);
  return r.ok ? r.out.trim() : "";
}

/**
 * 退回到某個版本：先把現在存一份（退回前備份），再把資料夾變回那個版本的樣子
 * （那個版本之後才新增的檔案會刪掉；.collab、.git、node_modules 不動），最後再存一個「退回到…」的版本點。
 * 回傳 { ok, backup, version, removed, restored } 或 { ok:false, error }
 */
export function restoreVersion(ws, ref, { backupMessage = "Before restore", message = "Restored" } = {}) {
  const sha = resolveVersion(ws, ref);
  if (!sha) return { ok: false, error: "not-found" };
  const backup = saveVersion(ws, backupMessage);
  const now = head(ws);
  // 那個版本之後才有的檔案：刪掉
  const added = g(ws, ["diff", "--name-only", "--diff-filter=A", "--no-renames", sha, now]);
  const removed = [];
  for (const f of added.out.split("\n").filter(Boolean)) {
    const dst = path.resolve(ws, f);
    if (!dst.startsWith(path.resolve(ws) + path.sep)) continue;
    try {
      rmSync(dst, { force: true });
      removed.push(f);
    } catch {}
  }
  const empty = !g(ws, ["ls-tree", "-r", "--name-only", sha]).out.trim();
  if (!empty) {
    const co = g(ws, ["checkout", sha, "--", "."]);
    if (!co.ok) return { ok: false, error: co.err || "checkout failed", backup };
  }
  const changed = g(ws, ["diff", "--name-only", "--no-renames", now, sha]).out.split("\n").filter(Boolean);
  const version = saveVersion(ws, message);
  // before：退回前那一刻的版本（沒存檔的改動會先存成 backup），想反悔就退回到它
  return { ok: true, sha, backup, before: now, version, removed, restored: changed };
}
