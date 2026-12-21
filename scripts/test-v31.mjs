#!/usr/bin/env node
// v0.31：內建三套 skill 包（Grill Me、Superpowers、ECC），每一份都標出處
//   - 原文照抄、附原本的 LICENSE（三套都是 MIT）
//   - 預設關閉；--skill-packs（啟動頁勾）才用，會一起打開 skill 功能
//   - 會停下來問你的（Grill Me、brainstorming）只用在 PRD 開發；直接做不因為 skill 停下來問你
//   node scripts/test-v31.mjs   （不連網路、不叫真的 AI）

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const tmp = mkdtempSync(path.join(os.tmpdir(), "collab-v31-"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0;
const ok = (c, msg) => { console.log((c ? "✔ " : "✖ ") + msg); if (!c) bad++; };
const CLEAN = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/KEY|TOKEN|SECRET|PASSWORD/i.test(k)));

function start(name, flags, { lang = "zh", goal = "hello page", ws: wsIn } = {}) {
  const ws = wsIn ?? path.join(tmp, name);
  mkdirSync(ws, { recursive: true });
  const port = 21000 + Math.floor(Math.random() * 18000);
  const child = spawn(process.execPath, [path.join(ROOT, "collab.mjs"), "--mock", "--no-open", "--lang", lang, "--port", String(port), ...flags, "-w", ws, goal], {
    env: { ...CLEAN, COLLAB_MOCK_DELAY: "20", COLLAB_MOCK_PM_DELAY: "50", NO_COLOR: "1", COLLAB_DASH_LINGER_MS: "300", COLLAB_CLOSE_LINGER_MS: "0", COLLAB_ACCOUNTS_DIR: path.join(tmp, "home", "accounts"), COLLAB_HOME: path.join(tmp, "home") },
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
const turnFiles = (ws) => {
  const dir = path.join(ws, ".collab", "turns");
  return existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith("-prompt.md") && !/-ack-prompt/.test(f)).map((f) => ({ f, t: readFileSync(path.join(dir, f), "utf8") })) : [];
};

try {
  const P = await import("../lib/skill-packs.mjs");
  const S = await import("../lib/skills.mjs");

  // ── 1. 三套都在、原文附原本的授權、出處寫清楚 ──
  {
    const want = { "grill-me": ["mattpocock-skills", "https://github.com/mattpocock/skills", "Matt Pocock"], superpowers: ["superpowers", "https://github.com/obra/superpowers", "Jesse Vincent"], ecc: ["ecc", "https://github.com/affaan-m/ECC", "Affaan Mustafa"] };
    ok(P.PACKS.map((p) => p.id).join(",") === "grill-me,superpowers,ecc", "內建三套：Grill Me、Superpowers、ECC");
    for (const p of P.PACKS) {
      const [dir, repo, who] = want[p.id];
      const lic = readFileSync(path.join(P.PACK_ROOT, dir, "LICENSE"), "utf8");
      ok(p.repo === repo && p.license === "MIT" && /^MIT License/.test(lic) && lic.includes(who) && p.author.includes(who), `${p.name}：出處 ${repo}、作者 ${who}、附原本的 MIT 授權`);
      ok(p.skills.every((n) => existsSync(path.join(P.PACK_ROOT, dir, n, "SKILL.md"))), `${p.name}：清單上的 ${p.skills.length} 個 skill 都有放進來`);
      ok(p.askFirst.every((n) => p.skills.includes(n)), `${p.name}：會問人的 skill 都在清單裡`);
    }
    const notice = readFileSync(path.join(P.PACK_ROOT, "README.md"), "utf8");
    ok(["mattpocock/skills", "obra/superpowers", "affaan-m/ECC", "Matt Pocock", "Jesse Vincent", "Affaan Mustafa", "MIT"].every((t) => notice.includes(t)), "third_party/skills/README.md 列出三套的倉庫、作者、授權");
    ok(readFileSync(path.join(P.PACK_ROOT, "mattpocock-skills", "grill-me", "SKILL.md"), "utf8").includes('Call the Skill tool with "grilling"'), "Grill Me 原文照抄（grill-me 轉介到 grilling）");
    ok(JSON.stringify(P.parsePacks("ECC, grill-me，nope")) === JSON.stringify(["grill-me", "ecc"]) && P.parsePacks("all").length === 3 && P.parsePacks("").length === 0 && P.parsePacks(undefined).length === 0, "--skill-packs 只收認得的名字，all 是三套、空的就是不用");
    ok(P.packSources(["ecc"])[0].url === "https://github.com/affaan-m/ECC", "勾了 ECC：規劃者建議時也會到 ECC 的 GitHub 找（裝之前一樣先問）");
  }

  // ── 2. 清單：內建的排最後，你自己有同名的用你的；每份標出處 ──
  {
    const proj = path.join(tmp, "ws-list", ".claude", "skills");
    mkdirSync(path.join(proj, "tdd-workflow"), { recursive: true });
    writeFileSync(path.join(proj, "tdd-workflow", "SKILL.md"), "---\nname: tdd-workflow\ndescription: 我自己的版本\n---\n");
    const list = S.listSkills({ dirs: [{ dir: proj, scope: "project" }, ...P.packDirs(["grill-me", "superpowers", "ecc"])] });
    ok(list.find((s) => s.name === "tdd-workflow")?.scope === "project", "同名的 skill 用你專案裡的，不用內建的");
    ok(list.filter((s) => s.scope === "builtin").length === 19 && list.find((s) => s.name === "grill-me")?.pack === "grill-me", "內建的 19 份（20 份扣掉同名的 1 份）都在清單裡，記得屬於哪一套");
    ok(S.listSkills({ dirs: [{ dir: proj, scope: "project" }] }).length === 1, "沒勾任何一套：清單和原本一樣");

    const prd = S.skillAsk(list, false, { direct: false });
    const direct = S.skillAsk(list, false, { direct: true });
    ok(/^- grill-me：.*［內建，出處：Grill Me・github\.com\/mattpocock\/skills・作者 Matt Pocock・MIT 授權］$/m.test(prd), "PRD 開發：規劃看得到 grill-me，後面標出處");
    ok(/^- brainstorming：.*出處：Superpowers・github\.com\/obra\/superpowers・作者 Jesse Vincent \(obra\)・MIT 授權/m.test(prd) && /^- search-first：.*出處：ECC \(Everything Claude Code\)・github\.com\/affaan-m\/ECC・作者 Affaan Mustafa/m.test(prd), "Superpowers、ECC 的每一份也標出處");
    ok(!/^- (grill-me|grilling|brainstorming)：/m.test(direct) && /^- writing-plans：/m.test(direct), "直接做：會問你的（grill-me、grilling、brainstorming）不列，其他照列");
    ok(/^- grill-me[:：].*\[built in, from Grill Me · github\.com\/mattpocock\/skills · by Matt Pocock · MIT\]$/m.test(S.skillAsk(list, true)), "英文：出處也是英文");

    const g = S.skillBodies(["grill-me"], list, false, { direct: false });
    ok(g.includes("<<<skill grill-me") && g.includes("<<<skill grilling") && g.includes("Interview the user relentlessly"), "PRD 開發：grill-me 只是轉介，動手的 AI 也拿到它指到的 grilling 全文");
    ok(g.includes("（SoCollab 內建，出處：Grill Me・github.com/mattpocock/skills・作者 Matt Pocock・MIT 授權；原文照抄沒改）"), "交給 AI 的 skill 也註明出處和「原文照抄」");
    ok(S.skillBodies(["grill-me"], list, false, { direct: true }) === "", "直接做：就算任務標了 grill-me，也不會交給 AI");
    const sp = S.skillBodies(["writing-plans"], list, false, { direct: true });
    ok(sp.includes("<<<skill writing-plans") && sp.includes("不要停下來問使用者") && sp.includes("我自己決定的事"), "直接做：Superpowers 裡叫 AI 去問人的地方，改成自己決定、寫在回報");
    ok(!S.skillBodies(["writing-plans"], list, false, { direct: false }).includes("不要停下來問使用者"), "PRD 開發：不加「不要問」那段");
    ok(S.skillBodies(["writing-plans"], list, true, { direct: true }).includes('This run is on the "Direct" line: never stop to ask the user'), "英文：直接做那段也是英文");
  }

  // ── 3. PRD 開發的 PM 細問：勾了 Grill Me 就照它的問法（格式不變） ──
  {
    const { clarifyPrompt } = await import("../lib/pm.mjs");
    const base = { agentName: "Claude", goal: "打卡工具", qa: [], round: 0, extra: "", draft: "", prd: "" };
    const grill = readFileSync(path.join(P.PACK_ROOT, "mattpocock-skills", "grilling", "SKILL.md"), "utf8");
    const on = clarifyPrompt({ ...base, grill });
    ok(on.includes("「Grill Me」skill（出處：github.com/mattpocock/skills，作者 Matt Pocock，MIT 授權）") && on.includes("<<<grill-me") && on.includes("```clarify"), "PM 細問：勾了 Grill Me 會照它的問法、標出處，輸出格式不變");
    ok(!clarifyPrompt(base).includes("Grill Me"), "PM 細問：沒勾就和原本一樣");
    ok(!clarifyPrompt({ ...base, grill, round: 99 }).includes("<<<grill-me"), "PM 細問：最後一次不問問題，就不放 Grill Me");
  }

  // ── 4. 直接做 + 三套都勾：中間不停下來；工單標出處；Grill Me 不出現 ──
  {
    const r = start("direct-packs", ["--skill-packs", "all"]);
    await r.url();
    const s = await r.waitFor((x) => x.skills && x.skills.packs && x.skills.packs.length === 3, 30000);
    ok(Boolean(s), "直接做：--skill-packs 會一起打開 skill 功能，儀表板拿得到三套的資料");
    if (s) {
      const pk = s.skills.packs.find((p) => p.id === "grill-me");
      ok(pk?.repo === "https://github.com/mattpocock/skills" && pk.author === "Matt Pocock" && pk.license === "MIT" && s.skills.direct === true, "儀表板資料：每一套有倉庫、作者、授權；知道這次是直接做");
      ok(s.skills.list.some((x) => x.scope === "builtin" && x.pack === "ecc"), "儀表板資料：內建的 skill 標著屬於哪一套");
    }
    const seen = new Set();
    for (;;) { const x = await r.state(); if (!x) break; seen.add(x.status === "milestone" && x.milestone && !x.milestone.auto ? "waiting" : x.status); if (r.code !== undefined) break; await sleep(100); }
    await r.done;
    ok(r.code === 0 && !seen.has("waiting") && !seen.has("clarifying"), `直接做：跑完沒有停下來問你（結束碼 ${r.code}）`);
    const ev = journal(r.ws);
    ok(JSON.stringify(ev.find((e) => e.type === "run_start")?.skillPacks) === JSON.stringify(["grill-me", "superpowers", "ecc"]) && ev.some((e) => e.type === "closed"), "收據記下用了哪幾套，驗收通過自動結案");
    const ts = turnFiles(r.ws);
    const plan = ts.find((x) => /SKILL-SUGGEST/.test(x.t));
    ok(Boolean(plan) && /^- verification-before-completion：/m.test(plan.t) && !/^- grill-me：/m.test(plan.t), "規劃工單：有 Superpowers 的 skill，沒有 Grill Me");
    const impl = ts.find((x) => x.t.includes("<<<skill verification-before-completion"));
    ok(Boolean(impl) && impl.t.includes("出處：Superpowers・github.com/obra/superpowers") && impl.t.includes("不要停下來問使用者"), "實作工單：拿到 verification-before-completion，標出處，也說直接做不問你");
    ok(!ts.some((x) => x.t.includes("<<<skill grill-me") || x.t.includes("<<<skill grilling")), "直接做：沒有任何工單帶 Grill Me");
  }

  // ── 5. PRD 開發 + Grill Me：規劃清單有 grill-me，標了的任務拿到 grilling 全文 ──
  {
    const prdWs = path.join(tmp, "prd-grill");
    mkdirSync(prdWs, { recursive: true });
    const prd = path.join(tmp, "PRD.md");
    writeFileSync(prd, "# 打卡小工具\n\n- 顯示今天日期\n- 按鈕打卡\n");
    const r = start("prd-grill", ["--prd", prd, "--skill-packs", "grill-me"], { ws: prdWs, goal: "" });
    await r.url();
    const q = await r.waitFor((x) => x.status === "clarifying" && x.spec && !x.spec.busy && (x.spec.draft || "").trim());
    ok(q?.line === "prd" && q.skills?.packs?.[0]?.id === "grill-me" && q.skills.direct === false, "PRD 開發：先停在規格書；儀表板知道勾了 Grill Me");
    let st = null;
    for (let i = 0; i < 6 && q; i++) {
      const res = await r.post("/api/spec", { action: "start", markdown: q.spec.draft });
      if (res.ok) { st = res; break; }
      await sleep(300);
    }
    ok(st?.ok === true, "PRD 開發：照規格書開工");
    const m = await r.waitFor((x) => x.status === "milestone" && x.milestone && !x.milestone.busy);
    ok(m?.status === "milestone", "PRD 開發：做到一個段落停下來等你");
    await r.post("/api/milestone", { action: "close" });
    await r.done;
    ok(r.code === 0, `PRD 開發：結案後正常結束（結束碼 ${r.code}）`);
    const ts = turnFiles(prdWs);
    ok(ts.some((x) => /^- grill-me：.*出處：Grill Me/m.test(x.t)), "PRD 開發：規劃清單有 grill-me，標出處");
    const g = ts.find((x) => x.t.includes("<<<skill grilling"));
    ok(Boolean(g) && g.t.includes("<<<skill grill-me") && !g.t.includes("不要停下來問使用者"), "PRD 開發：標了 grill-me 的任務拿到 grilling 全文，沒有「不要問」那段");
  }

  // ── 6. 英文模式：工單的出處、直接做那段都是英文 ──
  {
    const r = start("direct-en", ["--skill-packs", "superpowers"], { lang: "en" });
    await r.url();
    await r.done;
    ok(r.code === 0, `English: Direct run with Superpowers finished (exit ${r.code})`);
    const impl = turnFiles(r.ws).find((x) => x.t.includes("<<<skill verification-before-completion"));
    ok(Boolean(impl) && impl.t.includes("(Built into SoCollab, from Superpowers · github.com/obra/superpowers · by Jesse Vincent (obra) · MIT; unmodified copy)") && impl.t.includes('This run is on the "Direct" line'), "English: the work ticket names the source and the Direct rule in English");
  }

  // ── 7. 啟動頁、指令、英文字 ──
  {
    const src = readFileSync(path.join(ROOT, "lib", "launcher.mjs"), "utf8");
    ok(/id="packs-field" hidden/.test(src) && /showAdapt\(\$\("packs-field"\), \$\("skillmode"\)\.value === "on"\)/.test(src), "啟動頁：「內建 skill 包」打開 skill 功能才出現");
    ok(/body\.skills === true \? parsePacks\(body\.skillPacks\) : \[\]/.test(src) && /args\.push\("--skill-packs", packs\.join\(","\)\)/.test(src), "啟動頁：skill 功能打開、有勾，才加 --skill-packs");
    ok(/role="checkbox" aria-checked="false" data-pack=/.test(src) && /出處：<a href=/.test(src), "啟動頁：每一套是一張可以勾的卡，卡上有出處連結");
    const home = readFileSync(path.join(ROOT, "lib", "home.mjs"), "utf8");
    ok(/skillPacks: \/\^\[a-z,-\]\{0,60\}\$\//.test(home), "啟動頁：勾了哪幾套會記住");
    const { parseDict } = await import("../lib/i18n.mjs");
    const { EN_DICT } = await import("../lib/i18n-en.mjs");
    const d = parseDict(EN_DICT);
    ok(d.exact["內建 skill 包"] === "Built-in skill packs" && d.exact["只用在 PRD 開發"] === "PRD line only" && P.PACKS.every((p) => d.exact[p.zh] === p.en), "啟動頁：卡片的字都有英文");
    const help = await new Promise((res) => { const c = spawn(process.execPath, [path.join(ROOT, "collab.mjs"), "skill", "packs"], { env: { ...CLEAN, NO_COLOR: "1", COLLAB_HOME: path.join(tmp, "home") } }); let o = ""; c.stdout.on("data", (x) => (o += x)); const t = setTimeout(() => c.kill(), 30000); c.on("close", () => { clearTimeout(t); res(o); }); });
    ok(help.includes("https://github.com/mattpocock/skills") && help.includes("https://github.com/obra/superpowers") && help.includes("https://github.com/affaan-m/ECC") && help.includes("MIT"), "node collab.mjs skill packs 列出三套和出處");
  }
} catch (e) {
  ok(false, "測試出錯：" + (e?.stack ?? e));
} finally {
  try { rmSync(tmp, { recursive: true, force: true }); } catch {}
}
console.log(bad ? `\n✖ ${bad} 項沒過` : "\n✔ v0.31 內建 skill 包全部通過");
process.exit(bad ? 1 : 0);
