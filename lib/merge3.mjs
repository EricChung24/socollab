// ── 三方合併（像 git merge 合併同一個檔案）────────────────────
// 比喻：兩位實習生各拿一份影印的講義，一位改第 3 頁、一位改第 10 頁。
// 拿原稿對照兩份，各自改過的地方都抄回正本；只有兩人改到同一段、而且改得不一樣，才算真的衝突。
//   base   原稿（兩份都是從它複製出去的）
//   ours   正本現在的樣子（已經放回去的那份）
//   theirs 這一份交回來的樣子
// 逐行比較用 lib/diff.mjs（自己寫的 Myers diff，不用套件）。
// git 連「相鄰的兩行」也當成衝突；這裡只要兩邊改的是不同的行就合併，只有在同一個接縫「插入」新的行才保守交給人看。
// 比 git 多做一件事：兩邊都只是在同一個位置「加」新的行（像各自在檔案最後加一個函式），兩段都留下來，
// 並記在 both 裡請審查看一下（git 會把這種當成衝突）。

import { diffLines, splitLines } from "./diff.mjs";

/** 把逐行比較的結果變成「原稿第 start 行到 end 行（不含）換成 lines」的一段一段 */
function hunksOf(ops) {
  const out = [];
  let at = 0;
  let cur = null;
  for (const [op, line] of ops) {
    if (op === " ") {
      if (cur) { out.push(cur); cur = null; }
      at++;
    } else {
      if (!cur) cur = { start: at, end: at, lines: [] };
      if (op === "-") { cur.end++; at++; }
      else cur.lines.push(line);
    }
  }
  if (cur) out.push(cur);
  return out;
}

/** 在原稿的 [s, e) 這一段套上某一邊的修改，回傳那一段改完的樣子 */
function applyIn(baseLines, s, e, hunks) {
  const out = [];
  let at = s;
  for (const h of hunks) {
    out.push(...baseLines.slice(at, h.start), ...h.lines);
    at = h.end;
  }
  out.push(...baseLines.slice(at, e));
  return out;
}

/**
 * 三方合併。回傳：
 *   { clean: true, text, merged: 合進來的段數, both: [兩邊在同一處各加了新的行、兩段都留下來的地方] }
 *   { clean: false, conflicts: [{ line, base, ours, theirs }], reason }   line 是正本裡大約第幾行（從 1 開始）
 * 太大（逐行比較放棄）回傳 { clean: false, reason: "too-big", conflicts: [] }
 */
export function merge3(base, ours, theirs) {
  base = String(base ?? "");
  ours = String(ours ?? "");
  theirs = String(theirs ?? "");
  if (ours === theirs) return { clean: true, text: ours, merged: 0 };
  if (ours === base) return { clean: true, text: theirs, merged: 0 };
  if (theirs === base) return { clean: true, text: ours, merged: 0 };
  const B = splitLines(base), O = splitLines(ours), T = splitLines(theirs);
  const dO = diffLines(B, O), dT = diffLines(B, T);
  if (!dO || !dT) return { clean: false, reason: "too-big", conflicts: [] };
  const hO = hunksOf(dO).map((h) => ({ ...h, side: "o" }));
  const hT = hunksOf(dT).map((h) => ({ ...h, side: "t" }));
  // 照原稿的位置排好，重疊或相鄰的歸成一組
  const all = [...hO, ...hT].sort((a, b) => a.start - b.start || a.end - b.end);
  const groups = [];
  for (const h of all) {
    const g = groups.at(-1);
    // 重疊才算同一組；剛好接在一起（上一段改到第 5 行、這段從第 6 行開始）的各改各的，不算衝突。
    // 但在接縫的地方「插入」新的行，就不知道誰該排前面，還是算同一組
    const touch = g && h.start === g.end && (h.start === h.end || g.items.some((x) => x.start === x.end && x.start === g.end));
    if (g && (h.start < g.end || touch)) { g.items.push(h); g.end = Math.max(g.end, h.end); }
    else groups.push({ start: h.start, end: h.end, items: [h] });
  }
  const out = [];
  const conflicts = [];
  const both = [];
  let at = 0;
  for (const g of groups) {
    out.push(...B.slice(at, g.start));
    const os = g.items.filter((h) => h.side === "o");
    const ts = g.items.filter((h) => h.side === "t");
    if (!ts.length) out.push(...applyIn(B, g.start, g.end, os));
    else if (!os.length) out.push(...applyIn(B, g.start, g.end, ts));
    else {
      const a = applyIn(B, g.start, g.end, os);
      const b = applyIn(B, g.start, g.end, ts);
      const same = a.join("\n") === b.join("\n");
      // 兩邊都只是在同一個地方「加」新的行（沒有改、沒有刪原本的行），例如各自在檔案最後加一個函式、一段樣式：
      // 兩段都留，正本的在前。一邊加的完全包含另一邊的，就只留多的那份。新檔案（原稿是空的）不這樣做
      const onlyAdd = B.length && g.start === g.end && g.items.every((h) => h.start === h.end);
      if (same) out.push(...a);
      else if (onlyAdd) {
        const ja = a.join("\n"), jb = b.join("\n");
        both.push({ line: out.length + 1, ours: a.length, theirs: b.length });
        out.push(...(ja.includes(jb) ? a : jb.includes(ja) ? b : [...a, ...b]));
      } else {
        conflicts.push({ line: out.length + 1, base: B.slice(g.start, g.end), ours: a, theirs: b });
        out.push(...a);
      }
    }
    at = g.end;
  }
  out.push(...B.slice(at));
  if (conflicts.length) return { clean: false, reason: "overlap", conflicts };
  // 換行符號跟著正本走；檔案結尾有沒有換行，看正本或交回來的那份
  const eol = /\r\n/.test(ours) ? "\r\n" : "\n";
  const tail = /\n$/.test(ours) || /\n$/.test(theirs) ? eol : "";
  return { clean: true, text: out.length ? out.join(eol) + tail : "", merged: groups.length, both };
}

/** 文字檔才合併：有 NUL 位元組，或 UTF-8 轉不回原樣的，當成二進位檔 */
export function asText(buf) {
  if (buf == null) return null;
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(String(buf));
  if (b.subarray(0, 8000).includes(0)) return null;
  const s = b.toString("utf8");
  return Buffer.from(s, "utf8").equals(b) ? s : null;
}

/** 衝突那一段的簡短說明（給審查和報告看）：最多幾行，太長就截掉 */
export function conflictSnippet(c, max = 6) {
  const cut = (a) => (a.length > max ? [...a.slice(0, max), `… (+${a.length - max})`] : a);
  return { line: c.line, ours: cut(c.ours).map((l) => String(l).slice(0, 160)), theirs: cut(c.theirs).map((l) => String(l).slice(0, 160)) };
}
