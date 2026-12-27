// 分支圖：把 git 的提交紀錄畫成「一列一個提交、左邊彩色分支線」的圖。
// 比喻：地鐵路線圖。每條分支是一條有顏色的路線，每個提交是一個站，分岔和合併就是轉乘站。
//   - 兩個來源：專案自己的 git（工作資料夾的 .git），和 SoCollab 的版本點（.collab/history.git）。
//   - 全部「只讀」：只跑 log、show、diff-tree、status 這類看的指令，不切分支、不提交、不推送，
//     也加了 --no-optional-locks，連 git 自己順手更新索引都不做。
//   - 電腦沒有 git、資料夾不是 git 專案，都只回一句原因，不會出錯。

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileDiff } from "./diff.mjs";
import { gitAvailable, HISTORY_DIR, riskyGitConfig, SAFE_GIT, validSha } from "./versions.mjs";

export const GIT_SOURCES = ["project", "versions"];
const MAX_FILE = 512 * 1024;
const MAX_OUT = 64 * 1024 * 1024; // 一個 git 指令最多收多少輸出

function gitEnv() {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^GIT_/.test(k)) delete env[k];
  return { ...env, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" };
}

/** 跑一個只讀的 git 指令。src = "project"（專案自己的 git）或 "versions"（SoCollab 版本點） */
let callCap = 0; // 做報告時：每次 git 最多等多久（毫秒），0 = 照各自的設定
function g(ws, src, args, { buffer = false, timeout = 20000, input } = {}) {
  if (callCap > 0) timeout = Math.min(timeout, callCap);
  const base = src === "versions" ? ["--git-dir", path.join(ws, HISTORY_DIR), "--work-tree", ws] : ["-C", ws];
  const r = spawnSync("git", [...base, "--no-optional-locks", "-c", "core.quotepath=false", "-c", "log.showSignature=false", "-c", "color.ui=false", ...SAFE_GIT, ...args], {
    cwd: ws, encoding: buffer ? "buffer" : "utf8", windowsHide: true, maxBuffer: MAX_OUT, env: gitEnv(), timeout, input,
  });
  return { ok: r.status === 0, out: r.stdout ?? (buffer ? Buffer.alloc(0) : ""), err: String(r.stderr || "").trim(), full: r.error?.code === "ENOBUFS" };
}

// 做報告（gitSnapshot）時的暫存：同一份報告裡，同一個來源只檢查一次、同一個提交只讀一次。
// 比喻：查資料時把翻過的那頁夾上書籤，不用每次都從目錄重新找。報告做完就清掉，平常的 /api/git 不受影響。
let snap = null;

/** 這個來源能不能看：回傳 { ok, reason, root } */
function check(ws, src) {
  if (!snap) return checkNow(ws, src);
  const k = ws + "\0" + src;
  if (!snap.checks.has(k)) snap.checks.set(k, checkNow(ws, src));
  return snap.checks.get(k);
}
function checkNow(ws, src) {
  if (!GIT_SOURCES.includes(src)) return { ok: false, reason: "bad-source" };
  if (!ws || !existsSync(ws)) return { ok: false, reason: "no-folder" };
  if (!gitAvailable()) return { ok: false, reason: "no-git" };
  if (src === "versions") {
    if (!existsSync(path.join(ws, HISTORY_DIR, "HEAD"))) return { ok: false, reason: "no-versions" };
    return { ok: true, root: ws };
  }
  const r = g(ws, src, ["rev-parse", "--is-inside-work-tree", "--show-toplevel"]);
  if (!r.ok || !/^true/.test(r.out)) return { ok: false, reason: "not-repo" };
  // 專案的 git 設定裡有會執行外部程式的項目（過濾器、差異轉換…）：不替它跑 git（v0.35 資安）
  const risky = riskyGitConfig(["-C", ws], { cwd: ws, env: gitEnv() });
  if (risky.length) return { ok: false, reason: "unsafe-config", keys: risky };
  return { ok: true, root: r.out.split("\n")[1]?.trim() || ws };
}

/** 把 %D（像「HEAD -> main, origin/main, tag: v1.0」）拆成一個個標籤 */
export function parseRefs(d, remotes = []) {
  const out = [];
  for (let s of String(d || "").split(", ").map((x) => x.trim()).filter(Boolean)) {
    if (s.startsWith("HEAD -> ")) {
      out.push({ t: "head", n: "HEAD" });
      out.push({ t: "branch", n: s.slice(8), cur: true });
    } else if (s === "HEAD") out.push({ t: "head", n: "HEAD", detached: true });
    else if (s.startsWith("tag: ")) out.push({ t: "tag", n: s.slice(5) });
    else if (/\/HEAD$/.test(s)) continue;
    else if (remotes.some((r) => s.startsWith(r + "/"))) out.push({ t: "remote", n: s });
    else out.push({ t: "branch", n: s });
  }
  return out;
}

/**
 * 分支圖的資料：最新的在前面。
 * 回傳 { ok, src, repo, head, branch, commits: [{ h, p, an, at, refs, s }], more, dirty }
 * 或 { ok:false, src, reason }（no-git／not-repo／no-versions）
 */
export function readGraph(ws, src = "project", { max = 300 } = {}) {
  const c = check(ws, src);
  if (!c.ok) return { ok: false, src, reason: c.reason, keys: c.keys };
  const repo = src === "versions" ? ".collab/history.git" : path.basename(c.root);
  const head = g(ws, src, ["rev-parse", "--verify", "--quiet", "HEAD"]).out.trim();
  const branch = g(ws, src, ["symbolic-ref", "--short", "--quiet", "HEAD"]).out.trim();
  let dirty = 0;
  if (src === "project") {
    const st = g(ws, src, ["status", "--porcelain=v1", "--untracked-files=normal"]);
    dirty = st.out.split("\n").filter((l) => l.trim() && !/^.. "?\.collab\//.test(l)).length;
  }
  if (!head) return { ok: true, src, repo, head: "", branch, commits: [], more: false, dirty };
  const remotes = src === "project" ? g(ws, src, ["remote"]).out.split("\n").map((x) => x.trim()).filter(Boolean) : [];
  const n = Math.max(1, Math.min(2000, Number(max) || 300));
  const log = g(ws, src, ["log", "--exclude=refs/stash", "--all", "--date-order", "-n", String(n + 1), "--format=%H%x1f%P%x1f%an%x1f%at%x1f%D%x1f%s%x1e"]);
  if (!log.ok) return { ok: false, src, reason: "read-failed", error: log.err.slice(0, 200) };
  const commits = log.out.split("\x1e").map((x) => x.replace(/^\n/, "")).filter(Boolean).map((line) => {
    const [h, p, an, at, d, s] = line.split("\x1f");
    return { h, p: (p || "").split(" ").filter(Boolean), an: an || "", at: Number(at) * 1000, refs: parseRefs(d, remotes), s: (s || "").slice(0, 300) };
  });
  const more = commits.length > n;
  return { ok: true, src, repo, head, branch, commits: commits.slice(0, n), more, dirty };
}

const resolve = (ws, src, ref) => {
  if (!validSha(ref)) return "";
  const r = g(ws, src, ["rev-parse", "--verify", "--quiet", ref + "^{commit}"]);
  return r.ok ? r.out.trim() : "";
};

/** -z 格式的 name-status／numstat：拆成 [{ st, path, old }] 和 { path: [add, del] } */
function parseNameStatus(buf) {
  const parts = String(buf).split("\0");
  const out = [];
  for (let i = 0; i < parts.length; ) {
    const st = parts[i++];
    if (!st) continue;
    if (/^[RC]/.test(st)) { const old = parts[i++], p = parts[i++]; out.push({ st: st[0], path: p, old }); }
    else out.push({ st: st[0], path: parts[i++] });
  }
  return out;
}
function parseNumstat(buf) {
  const parts = String(buf).split("\0");
  const out = {};
  for (let i = 0; i < parts.length; ) {
    const head = parts[i++];
    if (!head) continue;
    const m = /^(-|\d+)\t(-|\d+)\t(.*)$/.exec(head);
    if (!m) continue;
    let p = m[3];
    if (!p) { i++; p = parts[i++]; } // 改名：路徑分兩段（舊、新）
    out[p] = [m[1] === "-" ? null : Number(m[1]), m[2] === "-" ? null : Number(m[2])];
  }
  return out;
}

/**
 * 讀 diff-tree --raw --numstat -z 的一個提交（從第 i 段開始）。
 * 前半是 raw（每個檔案「:舊權限 新權限 舊內容編號 新內容編號 狀態」＋路徑），後半是 numstat（加減幾行）。
 * raw 的狀態和路徑跟 --name-status 是 git 同一段程式印的，只是前面多了權限和內容編號。
 * 回傳 { files（跟 parseNameStatus 一樣）, ids（路徑 → 前後兩版的內容編號）, num（numstat 那段，給 parseNumstat）, next }；
 * 格式看不懂就回 null（呼叫的人會照舊分兩次跑）
 */
function parseRawAt(parts, i) {
  const files = [], ids = new Map(), num = [];
  while (i < parts.length && parts[i].startsWith(":")) {
    const m = /^:([0-7]{6}) ([0-7]{6}) ([0-9a-f]{40}) ([0-9a-f]{40}) ([A-Z])\d*$/.exec(parts[i++]);
    if (!m) return null;
    const rc = m[5] === "R" || m[5] === "C"; // 改名／複製：路徑有兩段（舊、新）
    const f = rc ? { st: m[5], path: parts[i + 1], old: parts[i] } : { st: m[5], path: parts[i] };
    i += rc ? 2 : 1;
    if (f.path === undefined) return null;
    files.push(f);
    if (!ids.has(f.path)) ids.set(f.path, { a: m[3], am: m[1], b: m[4], bm: m[2] });
  }
  while (i < parts.length) {
    const m = /^(-|\d+)\t(-|\d+)\t([\s\S]*)$/.exec(parts[i]);
    if (!m) break;
    num.push(parts[i++]);
    if (m[3] === "") { // 改名：路徑分兩段（舊、新）
      if (i + 2 > parts.length) return null;
      num.push(parts[i++], parts[i++]);
    }
  }
  return { files, ids, num: num.join("\0"), next: i };
}

// 提交細節 → 每個檔案前後兩版的內容編號（只給做報告時一次讀好多個檔案用，不放進回傳的資料裡）
const blobIds = new WeakMap();
const SHOW_FMT = "--format=%H%x1f%P%x1f%an%x1f%at%x1f%B";
const parentsOf = (info) => (info.split("\x1f")[1] || "").split(" ").filter(Boolean);

/** 把 show 和 diff-tree 讀到的東西組成提交細節（逐一讀、一次讀好幾個，都走這裡，格式才會一模一樣） */
function toDetail(info, list, counts, ids) {
  const [h, p, an, at, ...rest] = info.split("\x1f");
  const parents = (p || "").split(" ").filter(Boolean);
  const all = list.map((f) => ({ ...f, add: counts[f.path]?.[0] ?? null, del: counts[f.path]?.[1] ?? null }));
  const out = { ok: true, h, p: parents, an: an || "", at: Number(at) * 1000, msg: rest.join("\x1f").trim().slice(0, 8000), files: all.slice(0, 300), more: Math.max(0, all.length - 300) };
  if (ids) blobIds.set(out, ids);
  return out;
}

/** 一個提交的細節：訊息、作者、時間、改了哪些檔案（跟第一個上一版比） */
export function commitDetail(ws, src, ref) {
  return detail(ws, src, ref, false);
}
/** known = 這個編號是剛從 git log 拿到的完整提交編號（做報告時），不用再問 git 一次它在不在 */
function detail(ws, src, ref, known) {
  if (!snap) return readDetail(ws, src, ref, known);
  const k = ws + "\0" + src + "\0" + ref;
  if (!snap.details.has(k)) snap.details.set(k, readDetail(ws, src, ref, known));
  return snap.details.get(k);
}
function readDetail(ws, src, ref, known) {
  const c = check(ws, src);
  if (!c.ok) return { ok: false, error: c.reason };
  const sha = known && /^[0-9a-f]{40}$/.test(ref) ? ref : resolve(ws, src, ref);
  if (!sha) return { ok: false, error: "not-found" };
  const info = g(ws, src, ["show", "-s", SHOW_FMT, sha]);
  if (!info.ok) return { ok: false, error: "read-failed" };
  const parents = parentsOf(info.out);
  const base = parents[0] ? [parents[0], sha] : ["--root", sha];
  // 一次 diff-tree 拿到「改了哪些檔案」和「加減幾行」（以前分兩次跑）；看不懂輸出就照舊分兩次
  const both = g(ws, src, ["diff-tree", "-r", "-M", "--no-commit-id", "--no-abbrev", "--raw", "--numstat", "-z", ...base]);
  const parts = both.ok ? String(both.out).split("\0") : null;
  const raw = parts && parseRawAt(parts, 0);
  if (raw && parts.slice(raw.next).every((x) => x === "")) return toDetail(info.out, raw.files, parseNumstat(raw.num), raw.ids);
  const ns = g(ws, src, ["diff-tree", "-r", "-M", "--no-commit-id", "--name-status", "-z", ...base]);
  const num = g(ws, src, ["diff-tree", "-r", "-M", "--no-commit-id", "--numstat", "-z", ...base]);
  return toDetail(info.out, parseNameStatus(ns.out), parseNumstat(num.out), null);
}

function blob(ws, src, rev, file) {
  const r = g(ws, src, ["show", rev + ":" + file], { buffer: true });
  if (r.full) return undefined; // 超過 64 MB 的輸出上限：一定太大（以前看 git 結束得快不快，有時會被當成空檔案）
  if (!r.ok) return "";
  const b = r.out;
  if (b.length > MAX_FILE || b.includes(0)) return undefined; // 太大或二進位：不逐行比較
  return b.toString("utf8");
}

/** 某個提交裡一個檔案的差異。got = 先一次讀好的檔案內容（沒有的就照舊一個一個讀） */
function diffOf(ws, src, d, file, got) {
  const f = d.files.find((x) => x.path === file);
  if (!f) return { ok: false, error: "not-in-commit" };
  const id = got ? blobIds.get(d)?.get(f.path) : null;
  const read = (rev, p, oid) => (oid && got.has(oid) ? got.get(oid) : blob(ws, src, rev, p));
  const before = f.st === "A" || !d.p[0] ? "" : read(d.p[0], f.old || f.path, id?.a);
  const after = f.st === "D" ? "" : read(d.h, f.path, id?.b);
  const status = f.st === "A" ? "added" : f.st === "D" ? "deleted" : "modified";
  return { ok: true, ...fileDiff(f.path, before, after, status) };
}

/** 一個提交裡某個檔案的逐行差異（格式跟每一棒的差異一樣，可以直接用同一個視窗看） */
export function commitFileDiff(ws, src, ref, file) {
  const d = commitDetail(ws, src, ref);
  if (!d.ok) return d;
  return diffOf(ws, src, d, file, null);
}

// ── 做報告時一次讀好多個（每跑一次 git 在 Windows 上都要幾十毫秒，報告有時間上限）──
// 比喻：以前是每要一本書就跑一趟圖書館；現在先把書單列好，一趟借回來。
// 每一步都會檢查 git 的輸出對不對得上；對不上的就不放，照舊一個一個讀，結果一樣。

/** 好幾個提交的訊息、作者、時間：一個 git show 讀完。回傳 Map(編號 → 跟逐一讀時一樣的那段文字) */
function readInfos(ws, src, shas) {
  const out = new Map();
  for (let k = 0; k < shas.length; k += 100) { // 一次最多 100 個，指令列才不會太長（Windows 有上限）
    const part = shas.slice(k, k + 100);
    const r = g(ws, src, ["show", "-s", SHOW_FMT + "%x00", ...part]);
    if (!r.ok) return out;
    const recs = String(r.out).split("\0");
    if (recs.pop() !== "\n" || recs.length !== part.length) return out; // 每個提交後面是 \0 加換行；數量要對
    const got = new Map();
    for (let j = 0; j < recs.length; j++) {
      let x = recs[j];
      if (j) { if (x[0] !== "\n") return out; x = x.slice(1); }
      const h = x.slice(0, x.indexOf("\x1f"));
      if (!part.includes(h) || got.has(h)) return out;
      got.set(h, x + "\n"); // 逐一讀時最後有一個換行
    }
    for (const [h, x] of got) out.set(h, x);
  }
  return out;
}

/** 好幾個提交改了哪些檔案、加減幾行：一個 git diff-tree --stdin 讀完（跟第一個上一版比，跟逐一讀一樣） */
function readTrees(ws, src, items) {
  const out = new Map();
  if (!items.length) return out;
  const input = items.map(({ h, p0 }) => (p0 ? h + " " + p0 : h)).join("\n") + "\n";
  const r = g(ws, src, ["diff-tree", "--stdin", "--always", "-r", "-M", "--root", "--no-abbrev", "--raw", "--numstat", "-z"], { input: Buffer.from(input) });
  // 時間到被停掉時，已經印出來的前幾個提交還是可以用：一個提交要「後面接著下一個提交的編號」才算讀完整
  const parts = String(r.out).split("\0");
  let i = 0;
  for (let j = 0; j < items.length; j++) {
    if (parts[i] !== items[j].h) break; // 每個提交前面是它的編號，順序跟問的一樣
    const raw = parseRawAt(parts, i + 1);
    if (!raw) break;
    const next = items[j + 1]?.h;
    if (next ? parts[raw.next] !== next : !(r.ok && parts.slice(raw.next).every((x) => x === ""))) break;
    out.set(items[j].h, raw);
    i = raw.next;
  }
  return out; // 沒放進來的提交，照舊一個一個讀
}

/**
 * 好幾個檔案內容：先 cat-file --batch-check 看大小和種類，再用一個 cat-file --batch 只讀要逐行比較的。
 * 用內容編號讀，拿到的位元組跟 git show 提交:路徑 一模一樣（都不做換行或過濾的轉換）。
 * 超過 512 KB 的根本不讀（反正不逐行比較）。回傳 Map(編號 → 文字／undefined（太大或二進位））
 */
function readBlobs(ws, src, ids) {
  const out = new Map();
  const want = [...new Set(ids)];
  if (!want.length) return out;
  const chk = g(ws, src, ["cat-file", "--batch-check"], { input: Buffer.from(want.join("\n") + "\n") });
  if (!chk.ok) return out;
  const lines = String(chk.out).split("\n");
  const small = [];
  for (let j = 0; j < want.length; j++) {
    const m = /^([0-9a-f]{40}) (\S+) (\d+)$/.exec(lines[j] ?? "");
    if (!m || m[1] !== want[j] || m[2] !== "blob") continue; // 讀不到或不是一般檔案：照舊讀
    const size = Number(m[3]);
    if (size <= MAX_FILE) small.push([want[j], size]);
    else out.set(want[j], undefined); // 太大：不逐行比較，也就不用讀
  }
  if (!small.length) return out;
  const r = g(ws, src, ["cat-file", "--batch"], { buffer: true, input: Buffer.from(small.map(([id]) => id).join("\n") + "\n") });
  if (!r.ok) return out;
  const b = r.out;
  let pos = 0;
  for (const [id, size] of small) {
    const nl = b.indexOf(10, pos);
    if (nl < 0 || b.toString("latin1", pos, nl) !== id + " blob " + size) break;
    const end = nl + 1 + size;
    if (end >= b.length || b[end] !== 10) break;
    const body = b.subarray(nl + 1, end);
    pos = end + 1;
    out.set(id, body.includes(0) ? undefined : body.toString("utf8")); // 跟 blob() 的判斷一樣
  }
  return out;
}

/** 一個來源的前幾個提交：細節放進暫存（之後 detail() 直接拿），要看差異的檔案內容一次讀好 */
function prefetch(ws, src, commits, left, late) {
  const shas = commits.map((c) => c.h).filter((h) => /^[0-9a-f]{40}$/.test(h));
  const infos = readInfos(ws, src, shas);
  if (!infos.size || late()) return null;
  const items = shas.filter((h) => infos.has(h)).map((h) => ({ h, p0: parentsOf(infos.get(h))[0] }));
  const trees = readTrees(ws, src, items);
  for (const [h, raw] of trees) snap.details.set(ws + "\0" + src + "\0" + h, toDetail(infos.get(h), raw.files, parseNumstat(raw.num), raw.ids));
  if (!trees.size || late()) return null;
  // 照下面迴圈的順序，算出哪些檔案會看差異（每個提交最多 20 個、全部最多 left 個）
  const NONE = /^0+$/, LINK = "160000"; // 全是 0 = 那一邊沒有這個檔案；160000 = 子模組（不是檔案，照舊讀）
  const want = [];
  for (const c of commits) {
    const d = snap.details.get(ws + "\0" + src + "\0" + c.h), ids = d && blobIds.get(d);
    if (!d?.ok) continue;
    for (const { path: p } of d.files.slice(0, 20)) {
      if (left-- <= 0) break;
      const f = d.files.find((x) => x.path === p), id = ids?.get(p);
      if (!id) continue;
      if (!(f.st === "A" || !d.p[0]) && !NONE.test(id.a) && id.am !== LINK) want.push(id.a);
      if (f.st !== "D" && !NONE.test(id.b) && id.bm !== LINK) want.push(id.b);
    }
  }
  return readBlobs(ws, src, want);
}

/** 儀表板的 /api/git 用：op = graph／commit／diff */
export function gitApi(ws, { op, src, sha, f } = {}) {
  const s = GIT_SOURCES.includes(src) ? src : "project";
  try {
    if (op === "graph") return readGraph(ws, s);
    if (op === "commit") return commitDetail(ws, s, sha);
    if (op === "diff") return commitFileDiff(ws, s, sha, String(f ?? ""));
  } catch (e) {
    return { ok: false, error: String(e?.message ?? e).slice(0, 200) };
  }
  return { ok: false, error: "bad-op" };
}

/** 存成報告（離線重播）時一起帶上：兩個來源的圖、前幾個提交的細節和差異（有上限，報告不會太大） */
export function gitSnapshot(ws, { max = 60, diffs = 120, budgetMs = 0 } = {}) {
  const graphs = {}, commits = {}, fileDiffs = {};
  let left = diffs;
  // 時間上限：Windows 上每跑一次 git 都要一點時間，報告不能為了 git 圖卡住
  const deadline = budgetMs > 0 ? Date.now() + budgetMs : Infinity;
  let cut = false;
  const late = () => {
    if (Date.now() > deadline) return (cut = true);
    if (budgetMs > 0) callCap = Math.max(500, deadline - Date.now());
    return false;
  };
  snap = { checks: new Map(), details: new Map() };
  try {
  for (const src of GIT_SOURCES) {
    if (late()) break;
    let gr;
    try { gr = readGraph(ws, src, { max }); } catch { gr = { ok: false, src, reason: "read-failed" }; }
    graphs[src] = gr;
    if (!gr.ok) continue;
    const got = gr.commits.length && !late() ? prefetch(ws, src, gr.commits, left, late) : null;
    for (const c of gr.commits) {
      // 已經一次讀好的提交不用再跑 git：時間到了也照樣放進報告（只是不再看差異）
      if (late() && !snap.details.has(ws + "\0" + src + "\0" + c.h)) break;
      const d = detail(ws, src, c.h, true);
      if (!d.ok) continue;
      commits[src + "|" + c.h] = d;
      for (const f of d.files.slice(0, 20)) {
        if (left <= 0 || late()) break;
        const x = diffOf(ws, src, d, f.path, got);
        if (x.ok) { const { ok, ...rest } = x; fileDiffs[src + "|" + c.h + "|" + f.path] = rest; left--; }
      }
    }
  }
  } finally {
    callCap = 0;
    snap = null;
  }
  return { graphs, commits, diffs: fileDiffs, cut };
}
