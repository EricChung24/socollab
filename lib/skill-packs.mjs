// ── 內建 skill 包：Grill Me、Superpowers、ECC ─────────────────
// 比喻：skill 是「某件事該怎麼做」的小手冊；skill 包是別人整理好、放上 GitHub 的一整套手冊。
// 這三套很多人收藏，作者都用 MIT 授權（可以重新散布，但要附原本的授權和著作權），
// 所以 SoCollab 把它們「原封不動」放在 third_party/skills/ 底下，每一套都附原本的 LICENSE。
//
// 怎麼用：預設關閉。要先打開「AI 自己挑 skill」（--skills），再勾要用哪幾套（--skill-packs grill-me,superpowers,ecc）。
//   - 勾了的那幾套會出現在規劃那一棒的 skill 清單裡，每一份都標出處（倉庫、作者、授權）
//   - 會停下來問使用者的 skill（Grill Me、Superpowers 的 brainstorming）只用在「PRD／規格書開發」；
//     「直接做」那條線中間不問你，所以直接做時它們不會出現，其他 skill 裡叫 AI 去問人的地方，改成 AI 自己決定、列在回報裡
//   - Grill Me 在 PRD 開發時也會用在 PM 的細問：一題一題排好、每題附建議答案
//   - ECC 有三百多個 skill，只內建跟寫程式最相關的 10 個；其他的在規劃者建議時可以從 ECC 的 GitHub 找，你按了才裝

import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const PACK_ROOT = path.join(ROOT, "third_party", "skills");

/** 三套內建 skill 包（commit 是放進來時對方倉庫的版本） */
export const PACKS = [
  {
    id: "grill-me",
    name: "Grill Me",
    dir: "mattpocock-skills",
    repo: "https://github.com/mattpocock/skills",
    author: "Matt Pocock",
    license: "MIT",
    commit: "6634aff",
    skills: ["grill-me", "grilling"],
    askFirst: ["grill-me", "grilling"],
    zh: "開工前一題一題問你、每題附建議答案，你同意了才動手。只用在 PRD 開發（PM 細問時也照這個方式）",
    en: "Asks you one question at a time, each with a suggested answer, and builds only after you agree. PRD line only (the PM's questions follow it too)",
  },
  {
    id: "superpowers",
    name: "Superpowers",
    dir: "superpowers",
    repo: "https://github.com/obra/superpowers",
    author: "Jesse Vincent (obra)",
    license: "MIT",
    commit: "522986d",
    skills: ["brainstorming", "writing-plans", "executing-plans", "test-driven-development", "systematic-debugging", "verification-before-completion", "requesting-code-review", "receiving-code-review"],
    askFirst: ["brainstorming"],
    zh: "資深工程師的習慣：先釐清、拆成 2 到 5 分鐘的小任務、先寫測試、做完自己檢查（內建 8 個）",
    en: "Senior-engineer habits: clarify first, split work into 2 to 5 minute tasks, test first, check your own work (8 bundled)",
  },
  {
    id: "ecc",
    name: "ECC (Everything Claude Code)",
    dir: "ecc",
    repo: "https://github.com/affaan-m/ECC",
    author: "Affaan Mustafa",
    license: "MIT",
    commit: "58749dc",
    skills: ["tdd-workflow", "verification-loop", "coding-standards", "security-review", "search-first", "api-design", "error-handling", "e2e-testing", "backend-patterns", "frontend-patterns"],
    askFirst: [],
    zh: "三百多個現成 skill 裡，內建跟寫程式最相關的 10 個（測試、驗證、程式風格、資安、API、前後端）；其他的可以從 ECC 找、你按了才裝",
    en: "Of 300+ ready-made skills, the 10 most useful for coding are bundled (tests, verification, code style, security, APIs, front and back end); others can be found in ECC and installed when you press Install",
  },
];

const BY_ID = new Map(PACKS.map((p) => [p.id, p]));

/** 「grill-me,superpowers」→ 有效的 id（不認得的略過、不重複，照 PACKS 的順序） */
export function parsePacks(value) {
  const want = new Set(
    String(value ?? "")
      .toLowerCase()
      .split(/[\s,，、]+/)
      .map((s) => s.trim())
      .filter(Boolean),
  );
  if (want.has("all")) return PACKS.map((p) => p.id);
  return PACKS.filter((p) => want.has(p.id)).map((p) => p.id);
}

/** listSkills 要找的資料夾（排在最後：專案或你自己有同名的，用你的） */
export function packDirs(ids) {
  return parsePacks(Array.isArray(ids) ? ids.join(",") : ids).map((id) => ({ dir: path.join(PACK_ROOT, BY_ID.get(id).dir), scope: "builtin", pack: id }));
}

/** 規劃者建議要找 skill 時，多找這幾套的 GitHub（裝之前一樣先掃描、等你按） */
export function packSources(ids) {
  return parsePacks(Array.isArray(ids) ? ids.join(",") : ids).map((id) => ({ name: BY_ID.get(id).name, url: BY_ID.get(id).repo }));
}

export const packById = (id) => BY_ID.get(id) ?? null;

/** 這份 skill 屬於哪一套內建包（只看內建清單） */
export function packOfSkill(name) {
  const n = String(name ?? "").toLowerCase();
  return PACKS.find((p) => p.skills.includes(n)) ?? null;
}

/** 會停下來問使用者的 skill：只在 PRD 開發用 */
export function isAskFirst(name) {
  const n = String(name ?? "").toLowerCase();
  return PACKS.some((p) => p.askFirst.includes(n));
}

/** 出處，一行：「Grill Me · github.com/mattpocock/skills · Matt Pocock · MIT」 */
export function credit(pack, en) {
  if (!pack) return "";
  const repo = pack.repo.replace(/^https:\/\//, "");
  return en ? `${pack.name} · ${repo} · by ${pack.author} · ${pack.license}` : `${pack.name}・${repo}・作者 ${pack.author}・${pack.license} 授權`;
}

/** 給儀表板和報告：選了的包 */
export function packInfo(ids) {
  return parsePacks(Array.isArray(ids) ? ids.join(",") : ids).map((id) => {
    const p = BY_ID.get(id);
    return { id: p.id, name: p.name, repo: p.repo, author: p.author, license: p.license, commit: p.commit, skills: [...p.skills], askFirst: [...p.askFirst], zh: p.zh, en: p.en };
  });
}
