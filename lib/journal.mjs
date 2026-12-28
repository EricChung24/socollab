// ── 操作收據（journal）和檔案快照 ─────────────────────────────
// 比喻：每一棒開工、收工都蓋一次章，寫在 .collab/journal.jsonl（一行一筆，只會往後加）。
// 電腦當機、視窗被關、按了緊急停止，收據都還在，下次用 --resume 就知道停在哪。

import { createHash } from "node:crypto";
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

const SKIP_DIRS = new Set([".collab", ".git", "node_modules"]);
const MAX_FILES = 20000;
const HASH_LIMIT = 5 * 1024 * 1024; // 5MB 以下的檔案算雜湊，比較準
const BLOB_LIMIT = 512 * 1024; // 512KB 以下的文字檔另存一份內容，用來逐行比較和還原

// 收據檔在專案資料夾裡，別人給的專案、或 AI 都可能改過它（v0.35 資安）。
// 讀進來時把會直接顯示在畫面上的欄位整理乾淨：數字一定是數字，角色只收認得的字，名字拿掉 HTML 特殊符號。
const NUM_KEYS = ["n", "round", "secs", "exitCode", "maxRounds", "status", "loadMs"];
const NAME_KEYS = ["agent", "lead", "coder", "by", "from", "pm", "kind", "tool", "browser"];
// 收據裡記的「存在 .collab 裡的檔名」：只能是單純的檔名，不能帶 / 或 ..，不然被改過的收據能叫 SoCollab 去讀專案外的檔案
const FILE_KEYS = ["textFile", "promptFile", "snapshotFile", "diffFile"];
const FILE_NAME_OK = /^[\w.-]{1,200}$/;
export const safeFileName = (v) => typeof v === "string" && FILE_NAME_OK.test(v) && !/^\.+$/.test(v);
const ROLE_OK = /^[a-z][a-z_-]{0,19}$/;
const cleanName = (v) => String(v).replace(/[\u0000-\u001f\u007f<>"'`&]/g, "").slice(0, 60);
export function cleanEvent(e) {
  if (!e || typeof e !== "object" || Array.isArray(e)) return null;
  if (typeof e.type !== "string") return null;
  for (const k of NUM_KEYS) {
    if (!(k in e) || e[k] == null) continue;
    // status 也拿來放「approved」這類文字：只有原本看起來像數字的才轉
    if (k === "status" && typeof e[k] === "string" && !/^\d+$/.test(e[k])) { e[k] = cleanName(e[k]); continue; }
    if (typeof e[k] === "object") { delete e[k]; continue; }
    const v = typeof e[k] === "number" ? e[k] : Number(e[k]);
    if (Number.isFinite(v)) e[k] = v;
    else delete e[k];
  }
  for (const k of NAME_KEYS) if (k in e && e[k] != null && typeof e[k] !== "object") e[k] = cleanName(e[k]);
  if ("role" in e && e.role != null && !ROLE_OK.test(String(e.role))) delete e.role;
  for (const k of FILE_KEYS) if (k in e && e[k] != null && !safeFileName(e[k])) delete e[k];
  return e;
}

export class Journal {
  constructor(collabDir) {
    this.dir = collabDir;
    this.file = path.join(collabDir, "journal.jsonl");
    this.turnsDir = path.join(collabDir, "turns");
    this.snapDir = path.join(collabDir, "snapshots");
    this.blobDir = path.join(collabDir, "blobs");
    this.diffDir = path.join(collabDir, "diffs");
    // 別人給的專案裡，這幾個資料夾可能是指到別處的捷徑（symlink）：拿掉捷徑，換成真的資料夾
    for (const d of [this.turnsDir, this.snapDir, this.blobDir, this.diffDir]) {
      try { if (!lstatSync(d).isDirectory()) unlinkSync(d); } catch { /* 還沒有這個資料夾 */ }
      mkdirSync(d, { recursive: true });
    }
  }

  /**
   * 讀 .collab 某個資料夾裡的一個檔案（v0.36 資安）。
   * 檔名只能是單純的名字；檔案本身、它所在的資料夾、.collab 都不能是捷徑，
   * 實際位置一定要在這個專案的 .collab 裡面。不符合就當作沒有這個檔案。
   */
  readInside(dir, name, encoding) {
    if (!safeFileName(name)) return undefined;
    const full = path.join(dir, name);
    try {
      if (!lstatSync(full).isFile()) return undefined;
      this.realRoot ??= realpathSync(path.dirname(this.dir));
      const want = path.join(this.realRoot, path.basename(this.dir), path.basename(dir), name);
      const real = realpathSync(full);
      const same = process.platform === "win32" ? real.toLowerCase() === want.toLowerCase() : real === want;
      if (!same) return undefined;
      return readFileSync(full, encoding);
    } catch {
      return undefined;
    }
  }

  /** 寫 .collab 裡的檔案：同名的捷徑先拿掉，不會順著捷徑寫到專案外面 */
  writeInside(dir, name, data) {
    const full = path.join(dir, name);
    try { if (!lstatSync(full).isFile()) unlinkSync(full); } catch { /* 還沒有這個檔案 */ }
    writeFileSync(full, data, "utf8");
  }

  /** 讀一份存起來的檔案內容（文字）；沒有存（二進位或太大）就回傳 undefined */
  readBlob(hash) {
    if (!/^[0-9a-f]{40}$/.test(String(hash))) return undefined;
    return this.readInside(this.blobDir, hash, "utf8");
  }

  /** 讀一份存起來的檔案內容（原始位元組，還原時用，不會弄壞非 UTF-8 的檔案） */
  readBlobBuffer(hash) {
    if (!/^[0-9a-f]{40}$/.test(String(hash))) return undefined;
    return this.readInside(this.blobDir, hash);
  }

  saveDiff(name, data) {
    this.writeInside(this.diffDir, name, JSON.stringify(data));
  }

  readDiff(name) {
    const t = this.readInside(this.diffDir, name, "utf8");
    if (t === undefined) return null;
    try {
      return JSON.parse(t);
    } catch {
      return null;
    }
  }

  write(event) {
    const rec = { at: new Date().toISOString(), ...event };
    appendFileSync(this.file, JSON.stringify(rec) + "\n", "utf8");
    return rec;
  }

  readAll() {
    if (!existsSync(this.file)) return [];
    const out = [];
    for (const line of readFileSync(this.file, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try {
        const e = cleanEvent(JSON.parse(line));
        if (e) out.push(e);
      } catch {
        /* 寫到一半就當機的最後一行，略過 */
      }
    }
    return out;
  }

  /** 最近一次任務的所有收據 */
  lastRun() {
    const all = this.readAll();
    let start = -1;
    for (let i = all.length - 1; i >= 0; i--) {
      if (all[i].type === "run_start") {
        start = i;
        break;
      }
    }
    if (start < 0) return null;
    const events = all.slice(start).filter((e) => e.runId === all[start].runId);
    return { start: all[start], events };
  }

  saveTurnText(runId, turnNo, agent, role, text) {
    const name = `${runId}-${String(turnNo).padStart(3, "0")}-${agent}-${role}.md`;
    this.writeInside(this.turnsDir, name, text);
    return name;
  }

  /** 讀一棒的文字。名字來自收據（可能被改過），所以只讀得到 .collab/turns 裡的檔案（v0.36 資安） */
  readTurnText(name) {
    return this.readInside(this.turnsDir, name, "utf8") ?? "";
  }

  saveSnapshot(runId, turnNo, snap) {
    const name = `${runId}-${String(turnNo).padStart(3, "0")}-before.json`;
    this.writeInside(this.snapDir, name, JSON.stringify(snap));
    return name;
  }

  /** 讀一張快照。同樣只讀得到 .collab/snapshots 裡的檔案（v0.36 資安） */
  readSnapshot(name) {
    const t = this.readInside(this.snapDir, name, "utf8");
    if (t === undefined) return null;
    try {
      return JSON.parse(t);
    } catch {
      return null;
    }
  }
}

// ── 快照加速：記住「上次看到的檔案長相」，沒變的檔案不用再讀一次 ──
// 比喻：像管理員巡倉庫，箱子的重量、封條時間、箱號都跟上次一樣，就不用每箱拆開重新點貨。
// 每一棒前後各拍一次照片，兩萬個檔案的專案以前每次都要全部重讀、重算指紋（0.3～0.6 秒，畫面會卡住）。
// 只記在這個程式的記憶體裡，不寫到硬碟；程式重開就全部重算，照片內容跟以前一模一樣。
const STAT_CACHE = new Map(); // 資料夾 → Map(相對路徑 → { size, mtimeNs, ctimeNs, ino, dev, hash, text })
const MAX_CACHED_ROOTS = 8; // 子代理的工作資料夾也會拍照，只留最近用過的幾個，避免越記越多
// 「剛剛才改過」的檔案不信任記錄，一律重讀：有些硬碟的時間只精確到 1～2 秒（FAT 是 2 秒），
// 同一秒內改了內容但大小不變，時間看起來會一樣。做法跟 git 處理「racy clean」一樣保守。
const RACY_NS = 2000n * 1000000n;
const BLOB_NAMES = new Map(); // blobDir → { names: Set, sig }：已經存過哪些內容，不用每個檔案都去問硬碟
const sameStat = (a, st) => a.size === st.size && a.mtimeNs === st.mtimeNs && a.ctimeNs === st.ctimeNs && a.ino === st.ino && a.dev === st.dev;
// 和一般 statSync 算出來的 mtimeMs 完全一樣（超過 5MB 的檔案，照片裡記的是這個數字）
const msOf = (ns, full) => (ns >= 0n ? Number(ns / 1000000000n) * 1000 + Number(ns % 1000000000n) / 1e6 : statSync(full).mtimeMs);
const dirSig = (dir) => {
  try {
    const st = statSync(dir, { bigint: true });
    return `${st.mtimeNs}:${st.ctimeNs}:${st.ino}`;
  } catch {
    return "";
  }
};

/** 已經存過的內容名單。存放的資料夾被別的東西動過（多了或少了檔案，資料夾時間會變）就重新讀一次 */
function blobNames(blobDir) {
  const sig = dirSig(blobDir);
  let rec = BLOB_NAMES.get(blobDir);
  if (!rec || !sig || rec.sig !== sig) {
    let names = [];
    try {
      names = readdirSync(blobDir);
    } catch {
      /* 讀不到就當作空的，寫的時候會再確認 */
    }
    rec = { names: new Set(names), sig };
    BLOB_NAMES.set(blobDir, rec);
  }
  return rec;
}

/** 拍一張工作資料夾的「照片」：每個檔案的大小和指紋。
 *  有給 blobDir 的話，小的文字檔會另存一份內容（同樣內容只存一次），之後可以逐行比較、也能還原。
 *  大小、修改時間、變更時間、檔案編號都跟上次一樣的檔案，直接用上次算好的指紋（剛改過的除外）。 */
export function snapshot(root, blobDir) {
  const files = {};
  let count = 0;
  const nowNs = BigInt(Date.now()) * 1000000n;
  const rootKey = path.resolve(root);
  const prev = STAT_CACHE.get(rootKey) || new Map();
  const next = new Map(); // 這次看到的檔案；拍完就取代舊的，被刪掉的檔案自然就不記了
  const blobs = blobDir ? blobNames(blobDir) : null;
  let wroteBlob = false;
  // relDir：這一層相對於 root 的路徑（用 / 分隔），一路帶下去，不用每個檔案都算一次 path.relative
  const walk = (dir, relDir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (count >= MAX_FILES) return;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) walk(full, relDir + e.name + "/");
      } else if (e.isFile()) {
        const rel = relDir + e.name;
        try {
          const st = statSync(full, { bigint: true });
          if (st.size <= HASH_LIMIT) {
            const fresh = st.mtimeNs >= nowNs - RACY_NS || st.ctimeNs >= nowNs - RACY_NS;
            const old = prev.get(rel);
            // 記錄可信、而且（需要另存內容的話）內容已經存過，才跳過讀檔
            if (!fresh && old && sameStat(old, st) && !(blobs && old.text && !blobs.names.has(old.hash))) {
              files[rel] = old.hash;
              next.set(rel, old);
            } else {
              const buf = readFileSync(full);
              const h = createHash("sha1").update(buf).digest("hex");
              files[rel] = h;
              const text = st.size <= BLOB_LIMIT && !buf.subarray(0, 8000).includes(0);
              // 剛改過的檔案先不記，下次照樣重讀；放超過 2 秒才記
              if (!fresh) next.set(rel, { size: st.size, mtimeNs: st.mtimeNs, ctimeNs: st.ctimeNs, ino: st.ino, dev: st.dev, hash: h, text });
              if (blobs && text && !blobs.names.has(h)) {
                const bp = path.join(blobDir, h);
                if (!existsSync(bp)) {
                  writeFileSync(bp, buf);
                  wroteBlob = true;
                }
                blobs.names.add(h);
              }
            }
          } else files[rel] = `${st.size}:${msOf(st.mtimeNs, full)}`;
          count++;
        } catch {
          /* 檔案剛好被刪掉，略過 */
        }
      }
    }
  };
  walk(root, "");
  STAT_CACHE.delete(rootKey);
  STAT_CACHE.set(rootKey, next);
  while (STAT_CACHE.size > MAX_CACHED_ROOTS) STAT_CACHE.delete(STAT_CACHE.keys().next().value);
  // 自己剛寫進去的內容會讓資料夾時間變新：記下寫完後的樣子，下次才不會誤以為被別人動過
  if (wroteBlob) blobs.sig = dirSig(blobDir);
  return files;
}

/** 比較兩張照片：新增、修改、刪除了哪些檔案 */
export function diffSnapshots(before, after) {
  const added = [];
  const modified = [];
  const deleted = [];
  for (const [f, h] of Object.entries(after)) {
    if (!(f in before)) added.push(f);
    else if (before[f] !== h) modified.push(f);
  }
  for (const f of Object.keys(before)) if (!(f in after)) deleted.push(f);
  return { added: added.sort(), modified: modified.sort(), deleted: deleted.sort() };
}

export function describeChanges(ch) {
  const parts = [];
  const en = process.env.SOCOLLAB_LANG === "en";
  // 一次多出幾千個檔（例如虛擬環境）時只列前 12 個，終端機和給 AI 的說明才不會被洗版
  const list = (a) => (a.length > 12 ? `${a.slice(0, 12).join(", ")}${en ? ` and ${a.length - 12} more` : ` 等共 ${a.length} 個`}` : a.join(", "));
  if (ch.added.length) parts.push(`${en ? "added" : "新增"} ${list(ch.added)}`);
  if (ch.modified.length) parts.push(`${en ? "changed" : "修改"} ${list(ch.modified)}`);
  if (ch.deleted.length) parts.push(`${en ? "deleted" : "刪除"} ${list(ch.deleted)}`);
  return parts.join(en ? "; " : "；") || (en ? "no files changed" : "沒有改動檔案");
}
