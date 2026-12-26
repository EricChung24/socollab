// ── 部署預覽 ─────────────────────────────────────────────────
// 網頁專案驗收通過後：
//   1. 本機預覽：在 127.0.0.1 開一個只讀的小伺服器，放工作資料夾裡的網站（不會連到外面）。
//   2. 發佈到網路：只有使用者在儀表板上自己按才做，用使用者自己登入好的 Vercel CLI
//      （或已經連結好的 Netlify CLI）發一個「預覽」網址。程式不碰任何金鑰或權杖，
//      也不把它們寫進專案、紀錄或報告。

import { createServer } from "node:http";
import { existsSync, readFileSync, statSync, lstatSync, createReadStream, realpathSync, readdirSync, mkdirSync, mkdtempSync, copyFileSync, cpSync, rmSync } from "node:fs";
import os from "node:os";
import { spawn } from "node:child_process";
import path from "node:path";
import { spawnPlan, resolveLauncher } from "./launch.mjs";

const ROOTS = ["", "dist", "build", "out", "public", "site", "www", "docs", "frontend/dist", "client/dist", "web/dist", "app/dist"];

/** 找出網站的資料夾（裡面有 index.html 的那個）；也看專案是不是要先 build */
export function findWebRoot(workspace) {
  const has = (rel) => {
    try { return statSync(path.join(workspace, rel, "index.html")).isFile(); } catch { return false; }
  };
  const rel = ROOTS.find(has);
  let pkg = null;
  try { pkg = JSON.parse(readFileSync(path.join(workspace, "package.json"), "utf8")); } catch {}
  const scripts = pkg?.scripts ?? {};
  return {
    root: rel == null ? null : rel,
    dir: rel == null ? null : path.join(workspace, rel),
    hasBuild: typeof scripts.build === "string",
    // 有 build 指令、但還沒有 build 出來的資料夾：提醒使用者先 build
    needsBuild: rel == null && typeof scripts.build === "string",
    isWeb: rel != null || Boolean(pkg && (scripts.build || scripts.dev || scripts.start) && /react|vue|svelte|vite|next|nuxt|astro|angular|express|fastify/i.test(JSON.stringify(pkg.dependencies ?? {}) + JSON.stringify(pkg.devDependencies ?? {}))),
  };
}

const TYPES = {
  ".html": "text/html; charset=utf-8", ".htm": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8", ".webmanifest": "application/manifest+json", ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp",
  ".avif": "image/avif", ".ico": "image/x-icon", ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".otf": "font/otf",
  ".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg", ".mp4": "video/mp4", ".webm": "video/webm", ".wasm": "application/wasm", ".pdf": "application/pdf",
};
// 不給看的：點開頭的檔案或資料夾（.env、.git、.collab…）、node_modules、規格和紀錄
const HIDDEN = /(^|\/)(\.[^/]*|node_modules|__pycache__|venv)(\/|$)/i;

/** 開本機預覽伺服器；回傳 { url, close } */
export function startPreview(dir, { port = 0 } = {}) {
  const base = realpathSync(dir);
  return new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      const deny = (code, msg) => {
        res.writeHead(code, { "content-type": "text/plain; charset=utf-8", "x-content-type-options": "nosniff" });
        res.end(msg);
      };
      const p = server.address()?.port;
      const h = String(req.headers.host ?? "");
      if (h !== `127.0.0.1:${p}` && h !== `localhost:${p}`) return deny(403, "local only");
      if (req.method !== "GET" && req.method !== "HEAD") return deny(405, "read only");
      let rel;
      try { rel = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname).replace(/^\/+/, ""); } catch { return deny(400, "bad path"); }
      if (rel.includes("\0") || HIDDEN.test(rel)) return deny(404, "not found");
      let file = path.resolve(base, rel);
      try { if (statSync(file).isDirectory()) file = path.join(file, "index.html"); } catch {}
      // 單頁應用：找不到的路徑、又沒有副檔名，就回 index.html
      if (!existsSync(file) && !path.extname(rel)) file = path.join(base, "index.html");
      let real;
      try { real = realpathSync(file); } catch { return deny(404, "not found"); }
      if (real !== base && !real.startsWith(base + path.sep)) return deny(404, "not found");
      const type = TYPES[path.extname(real).toLowerCase()];
      if (!type) return deny(404, "not found");
      res.writeHead(200, { "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff" });
      if (req.method === "HEAD") return res.end();
      createReadStream(real).on("error", () => res.end()).pipe(res);
    });
    server.on("error", reject);
    server.listen(port, "127.0.0.1", () => resolve({ url: `http://127.0.0.1:${server.address().port}/`, close: () => server.close() }));
  });
}

/** 看使用者有沒有裝可以發佈的工具（只看有沒有裝，不讀任何登入資料） */
export function publishTools(workspace) {
  const out = [];
  if (resolveLauncher("vercel").file) out.push("vercel");
  if (resolveLauncher("netlify").file && existsSync(path.join(workspace, ".netlify", "state.json"))) out.push("netlify");
  return out;
}

// 發佈時不放上網路的（v0.35 資安）：點開頭的檔案或資料夾（.collab 交接紀錄、.env、.git…）、node_modules，
// 還有看起來像金鑰或憑證的檔案。公開慣例的 .well-known 例外照放。
const NO_PUBLISH_FILE = /\.(pem|key|p12|pfx|crt|cer|der|keystore|jks)$|^id_(rsa|dsa|ecdsa|ed25519)/i;
const PUBLISH_MAX_FILES = 20000;
const PUBLISH_MAX_BYTES = 500 * 1024 * 1024;

/**
 * 把網站資料夾複製一份到暫存資料夾，只留可以公開的檔案，再拿暫存的那份去發佈（v0.35 資安）。
 * 原本直接發佈網站資料夾；網站就在工作資料夾最上層時，.collab（交接簿、工單、PRD、附件）會一起上傳。
 * 暫存資料夾的名字跟原本的資料夾一樣，Vercel 用資料夾名字當專案名稱，所以還是發到同一個專案。
 * 回傳 { dir, files, skipped, cleanup() }；放不下（太多檔案或太大）回 { error }
 */
export function stagePublishDir(dir, { tmpRoot = os.tmpdir() } = {}) {
  const base = realpathSync(dir);
  const holder = mkdtempSync(path.join(tmpRoot, "socollab-publish-"));
  const out = path.join(holder, path.basename(base) || "site");
  mkdirSync(out, { recursive: true });
  const cleanup = () => { try { rmSync(holder, { recursive: true, force: true }); } catch {} };
  let files = 0, bytes = 0, skipped = 0;
  const walk = (rel) => {
    let names;
    try { names = readdirSync(path.join(base, rel)); } catch { return; }
    for (const name of names) {
      const r = rel ? rel + "/" + name : name;
      // 最上層的 .well-known 是公開慣例，照放（裡面的東西照一樣的規則檢查）
      const check = r === ".well-known" ? "" : r.startsWith(".well-known/") ? r.slice(12) : r;
      if ((check && HIDDEN.test(check)) || NO_PUBLISH_FILE.test(name)) { skipped++; continue; }
      const src = path.join(base, r);
      let st;
      try { st = lstatSync(src); } catch { continue; }
      // 捷徑（symlink）：只有指到網站資料夾裡面的才跟著複製，指到外面的不放
      if (st.isSymbolicLink()) {
        let real;
        try { real = realpathSync(src); st = statSync(real); } catch { skipped++; continue; }
        if (real !== base && !real.startsWith(base + path.sep)) { skipped++; continue; }
        if (st.isDirectory()) { skipped++; continue; } // 指到資料夾的捷徑不跟，避免繞圈
      }
      if (st.isDirectory()) {
        mkdirSync(path.join(out, r), { recursive: true });
        walk(r);
        continue;
      }
      if (!st.isFile()) continue;
      files++;
      bytes += st.size;
      if (files > PUBLISH_MAX_FILES || bytes > PUBLISH_MAX_BYTES) throw new Error("too big");
      copyFileSync(src, path.join(out, r));
    }
  };
  try {
    walk("");
  } catch (err) {
    cleanup();
    return { error: String(err?.message) === "too big" ? "too big" : String(err?.message ?? err) };
  }
  // Vercel 的專案連結（.vercel/project.json）不會被上傳，但要帶過去才會發到同一個專案
  try { if (existsSync(path.join(base, ".vercel"))) cpSync(path.join(base, ".vercel"), path.join(out, ".vercel"), { recursive: true }); } catch {}
  return { dir: out, files, skipped, cleanup };
}

const URL_RE = /https:\/\/[a-z0-9][a-z0-9.-]*\.(?:vercel\.app|netlify\.app)\S*/gi;

/** 用使用者自己登入好的 CLI 發一個預覽網址。只在使用者按下按鈕時呼叫。 */
export async function publishPreview(tool, siteDir, { cwd, timeoutMs = 5 * 60 * 1000, signal } = {}) {
  if (tool !== "vercel" && tool !== "netlify") return { ok: false, error: "unknown tool" };
  // 只發佈複製出來、去掉隱藏檔和金鑰的那一份（v0.35 資安）
  let stage;
  try { stage = stagePublishDir(siteDir); } catch (err) { return { ok: false, error: String(err?.message ?? err) }; }
  if (stage.error) return { ok: false, tooBig: stage.error === "too big", error: stage.error };
  if (!stage.files) { stage.cleanup(); return { ok: false, empty: true, error: "no files" }; }
  try {
    const r = await runPublish(tool, stage.dir, { cwd, timeoutMs, signal });
    // Vercel 第一次發佈會在資料夾裡建 .vercel 連結；搬回原本的資料夾，下次才會發到同一個專案（和以前一樣）
    if (tool === "vercel") {
      try {
        const made = path.join(stage.dir, ".vercel");
        if (existsSync(made) && !existsSync(path.join(siteDir, ".vercel"))) cpSync(made, path.join(siteDir, ".vercel"), { recursive: true });
      } catch {}
    }
    return { ...r, files: stage.files, skipped: stage.skipped };
  } finally {
    stage.cleanup();
  }
}

function runPublish(tool, dir, { cwd, timeoutMs, signal }) {
  const args = tool === "vercel" ? ["deploy", dir, "--yes"] : ["deploy", "--dir", dir];
  return new Promise((resolve) => {
    let child, plan;
    try {
      plan = spawnPlan(tool, args);
      child = spawn(plan.cmd, plan.args, { cwd, shell: plan.shell, env: plan.env({ ...process.env, CI: "1" }), windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    } catch (err) {
      return resolve({ ok: false, error: String(err?.message ?? err) });
    }
    let text = "";
    const timer = setTimeout(() => child.kill(), timeoutMs);
    signal?.addEventListener?.("abort", () => child.kill(), { once: true });
    child.stdout.on("data", (d) => (text += d));
    child.stderr.on("data", (d) => (text += d));
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({ ok: false, error: String(err?.message ?? err) });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const urls = [...new Set(text.match(URL_RE) ?? [])].map((u) => u.replace(/[)\]"'.,]+$/, ""));
      // Vercel 會先印檢查網址（inspect）再印預覽網址；挑不是 inspect 的那個
      const url = urls.find((u) => !/inspect|\/_logs|app\.netlify\.com/.test(u)) ?? null;
      if (code === 0 && url) return resolve({ ok: true, url });
      const last = text.trim().split("\n").filter(Boolean).slice(-3).join(" ").replace(/\s+/g, " ").slice(0, 300);
      const login = /log ?in|not authorized|no existing credentials|token/i.test(text);
      resolve({ ok: false, login, error: last || `exit ${code}` });
    });
  });
}
