// 把每一組測試都跑完（不會第一組沒過就停），最後列出哪幾組沒過。
//   node scripts/run-tests.mjs            全部
//   node scripts/run-tests.mjs close v25  只跑名字裡有這些字的
// 每組測試各自用自己的暫存資料夾和連接埠，所以同時跑好幾組（預設跟 CPU 核心數一樣多）。
//   COLLAB_TEST_JOBS=1 node scripts/run-tests.mjs   一組一組照順序跑（找問題時用）
import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SUITES = ["test-server", "test-sfx", "test-smoke", "test-stop", "test-v14", "test-v17", "test-v18", "test-v19", "test-v20", "test-v22", "test-v23", "test-v24", "test-v25", "test-v26", "test-v28", "test-v29", "test-v30", "test-v31", "test-v32", "test-v33", "test-v34", "test-v35", "test-v36", "test-v37", "test-v38", "test-close", "check-timeouts", "test-colors", "test-pagejs", "test-landing"];
// 跑比較久的先開始，整體比較早做完（只影響開始的順序，結果還是照上面的順序列）
const SLOW_FIRST = ["test-close", "test-v20", "test-v30", "test-v25", "test-v26", "test-v28", "test-smoke", "test-v29", "test-v17", "test-v24", "test-v19", "test-v31"];
// 這幾組會實際計時、比兩種做法誰比較快，和別組搶 CPU 時會量不準，所以等其他組都跑完再自己跑
const ALONE = ["test-v26"];
const want = process.argv.slice(2);
const list = want.length ? SUITES.filter((s) => want.some((w) => s.includes(w))) : SUITES;
const order = list.filter((s) => !ALONE.includes(s)).sort((a, b) => rank(a) - rank(b));
const alone = list.filter((s) => ALONE.includes(s));
function rank(s) { const i = SLOW_FIRST.indexOf(s); return i < 0 ? SLOW_FIRST.length : i; }
const cpus = typeof os.availableParallelism === "function" ? os.availableParallelism() : os.cpus().length;
const jobs = Math.max(1, Math.min(list.length, Number(process.env.COLLAB_TEST_JOBS) || cpus));
const serial = jobs === 1;

/** 跑一組：一組一組跑時直接印出來；同時跑時先收著，做完一次印出，不會混在一起 */
function run(s) {
  const t0 = Date.now();
  return new Promise((resolve) => {
    // 測試預設用中文跑（macOS 的系統語言是英文時也一樣）；要測英文的測試自己會加 --lang en
    const child = spawn(process.execPath, [path.join(ROOT, "scripts", s + ".mjs")], { stdio: serial ? "inherit" : ["ignore", "pipe", "pipe"], cwd: ROOT, env: { ...process.env, COLLAB_LANG: process.env.COLLAB_LANG || "zh" } });
    let out = "";
    if (!serial) { child.stdout.on("data", (d) => (out += d)); child.stderr.on("data", (d) => (out += d)); }
    if (serial) console.log(`\n━━ ${s} ━━`);
    // 一組測試最多 15 分鐘：卡住就算失敗，不會讓整個檢查無聲掛著
    const timer = setTimeout(() => { out += `✖ ${s} 超過 15 分鐘，強制結束\n`; if (serial) console.log(`✖ ${s} 超過 15 分鐘，強制結束`); child.kill(); }, 15 * 60 * 1000);
    let done = false;
    const finish = (code) => {
      if (done) return; done = true; clearTimeout(timer);
      if (!serial) process.stdout.write(`\n━━ ${s} ━━\n${out}${out.endsWith("\n") || !out ? "" : "\n"}`);
      console.log(`── ${s}：${code === 0 ? "通過" : "沒過"}（${((Date.now() - t0) / 1000).toFixed(0)} 秒）`);
      resolve(code);
    };
    child.on("close", finish);
    child.on("error", () => finish(-1));
  });
}

const t0 = Date.now();
if (!serial) console.log(`同時跑 ${jobs} 組（共 ${list.length} 組${alone.length ? "，" + alone.join("、") + " 等其他組跑完再自己跑" : ""}；COLLAB_TEST_JOBS=1 可以一組一組跑）`);
const codes = new Map();
let next = 0;
await Promise.all(Array.from({ length: jobs }, async () => {
  while (next < order.length) { const s = order[next++]; codes.set(s, await run(s)); }
}));
// 要計時的那幾組：其他組都跑完了，一組一組自己跑
for (const s of alone) codes.set(s, await run(s));
const failed = list.filter((s) => codes.get(s) !== 0);
console.log(`\n總共 ${((Date.now() - t0) / 1000).toFixed(0)} 秒`);
console.log(failed.length ? `✖ 沒過的：${failed.join("、")}` : `✔ ${list.length} 組全部通過`);
process.exit(failed.length ? 1 : 0);
