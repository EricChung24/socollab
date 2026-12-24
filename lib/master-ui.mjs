// ── 元件外觀：Master UI（MIT，third_party/master-ui/）─────────
// 比喻：房子的格局（排版、哪裡放什麼）還是 SoCollab 自己的；門、窗、把手（按鈕、輸入框、下拉、
// 分段切換、卡片、標籤）換成一套做工一致的現成五金：同一種立體感、半像素邊線、短陰影、按下會沉下去。
//
// 怎麼接上去：
//   1. 整頁原本的樣式包進一層 @layer socollab，排在最前面（最弱）
//   2. 後面放 Master UI 的元件樣式（自己的 @layer components.ui），同一個元素上，元件的外觀說了算；
//      原本寫的位置、寬度、間距這些元件沒寫的，照舊
//   3. 最後一小段（不在任何 layer 裡，最強）：把 Master UI 的色票接到 SoCollab 的色票（lib/tokens.mjs），
//      所以靛紫主色、深淺色切換、對比檢查都照舊
//
// 樣式檔是 scripts/vendor-master-ui.mjs 從 @master/ui 套件剪下來的，存在 repo 裡：
// 不連網、不用 build、CSP 不用多開任何網址。
//
// 注意：這些字串會被塞進 String.raw 的頁面樣板，裡面不能出現反引號和「錢字號加大括號」。

import { readFileSync } from "node:fs";
import { GLASS_CSS } from "./glass.mjs";

export const MASTER_UI_VERSION = "2.5.0";
export const MASTER_UI_CSS = readFileSync(new URL("../third_party/master-ui/master-ui.css", import.meta.url), "utf8");

const mix = (v, p, to = "transparent") => `color-mix(in oklab, var(--${v}) ${p}%, ${to})`;

/** Master UI 的色票 → SoCollab 的色票；再加上幾個 SoCollab 自己的狀態（輪到誰、提醒面板） */
export const UI_ADAPTER_CSS = `
  /* ── Master UI 色票接到 SoCollab 色票（lib/master-ui.mjs）── */
  :root, :root[data-x] {
    --font-sans: "CollabSans", "CollabHuninn", "jf-openhuninn-2.1", "Huninn", "Segoe UI Variable Text", "Segoe UI", "Noto Sans TC", "Microsoft JhengHei", system-ui;
    --font-mono: "CollabMono", "Cascadia Code", "Cascadia Mono", Consolas, ui-monospace;
    --color-surface-base: var(--bg); --color-surface-tray: var(--bg-2);
    --color-surface-raised: var(--surface); --color-surface-raised-low: var(--surface);
    --color-surface-floating: var(--surface); --color-surface-chip: var(--surface-2);
    --color-surface-inset: var(--bg-2); --color-surface-inset-hover: ${mix("fg", 5, "var(--bg-2)")};
    --color-text-strong: var(--fg); --color-text-body: var(--fg); --color-text-muted: var(--fg-2); --color-text-disabled: var(--fg-3);
    --color-text-muted-more-contrast: var(--fg-2); --color-text-disabled-more-contrast: var(--fg-2);
    --color-line-divider: var(--border); --color-line-hair: var(--border); --color-line-subtle: ${mix("border", 60)};
    --color-line-control: var(--border-strong); --color-line-strong: var(--border-strong); --color-line-mark: var(--accent);
    --color-brand: var(--accent); --color-brand-ink: var(--on-accent);
    --color-focus: var(--accent); --color-focus-halo: ${mix("accent", 30)};
    --color-danger: var(--danger); --color-success: var(--success); --color-warning: var(--warning); --color-info: var(--info);
  }
  /* ── 質感：米白的紙、細線卡片、等寬小字、大數字、留白多一點 ── */
  :root, :root[data-x] {
    /* 英文和數字用等寬字，中文照樣用粉圓 */
    --font-label: "CollabMono", "CollabHuninn", "jf-openhuninn-2.1", "Huninn", "Noto Sans TC", "Microsoft JhengHei", ui-monospace, monospace;
    /* 卡片：一條細線，陰影幾乎看不到 */
    --shadow-lifted: 0 0 0 1px var(--border), 0 1px 2px ${mix("shadow-color", 5)};
    --gap: 28px; --pad: 24px;
  }
  @media (max-width: 680px) { :root, :root[data-x] { --gap: 16px; --pad: 16px; } }
  /* 小字（標籤、說明、時間、表頭、分頁）用等寬字，比較像儀表 */
  :is(.tabbar > .tab, .badge, .lb, .conn, .num small, .hud-cell > h3, table th, .hint, .pill.usage, .wt-th, .tid, .gg-kv, .msg small) { font-family: var(--font-label); letter-spacing: 0; }
  .tabbar > .tab { font-size: 13px; }
  /* 數字：大、等寬、細一點 */
  .num b { font-family: var(--font-label); font-size: 28px; font-weight: 500; letter-spacing: -.01em; }
  .num small { font-size: 11.5px; color: var(--fg-3); margin-top: 6px; }
  /* 儀表板分頁列：選到的那一格是主色實心 */
  .tabbar { --color-surface-raised: var(--accent); --color-surface-raised-low: var(--accent); --segmented-current-color: var(--on-accent); }
  /* 紅色實心（緊急停止、刪除）：用色票裡給實心用的紅，字是白的 */
  :is(.btn.danger, .btn.bad, button.stop) { --tone: var(--danger-solid); --tone-ink: var(--on-solid); }
  /* 工具列上「現在亮著」的按鈕（例如有新東西的 Skill）：字用主色 */
  .tbtn.hot:not(#report) { color: var(--accent-text); }
  /* 輪到誰：卡片底色帶一點那位 AI 的顏色 */
  .agent.active { --color-surface-raised: color-mix(in oklab, var(--tint, var(--accent)) 9%, var(--surface)); --color-surface-raised-low: color-mix(in oklab, var(--tint, var(--accent)) 6%, var(--surface)); }
  .agent.active { box-shadow: var(--shadow-lifted), 0 0 0 1px color-mix(in oklab, var(--tint, var(--accent)) 55%, transparent); }
  /* 提醒、資訊面板：淡淡一層提示色 */
  .panel.warn { --color-surface-raised: color-mix(in oklab, var(--warning) 9%, var(--surface)); --color-surface-raised-low: color-mix(in oklab, var(--warning) 6%, var(--surface)); }
  .panel.cool { --color-surface-raised: color-mix(in oklab, var(--accent) 7%, var(--surface)); --color-surface-raised-low: color-mix(in oklab, var(--accent) 5%, var(--surface)); }
  /* 文字框：等寬字的欄位照舊用等寬字；多行的框照原本的高度起跳，打多了會自己長高 */
  :is(input, textarea).mono { font-family: var(--font-mono); }
  #prd { font-family: var(--font-mono); --input-font-size: 13px; --input-height: 150px; }
  textarea { --input-height: 104px; }
  .pmbox textarea { --input-height: 44px; } .ms textarea { --input-height: 70px; } .spec textarea.draft { --input-height: 360px; }
  .notebox textarea { --input-height: 64px; } .dnote-form textarea { --input-height: 52px; }
  /* 卡片的邊線改由元件畫（半像素的輪廓），原本 1px 的邊框拿掉 */
  :is(.panel, .card, .hud-cell, .agent, .nowbar, .line, .morepanel, .dock, .modal-in, .prd.fold, .card details.more, details.cai, .wtab) { border-color: transparent; }
  /* 子代理、帳號的小格：凹進去，頂端留一條那位 AI 的顏色 */
  :is(.pod, .acc) { border-left-color: transparent; border-right-color: transparent; border-bottom-color: transparent; }
  /* 開發方式的兩張卡：選到的那張帶一點主色、外面一圈主色線 */
  .line.on { --color-surface-raised: color-mix(in oklab, var(--accent) 10%, var(--surface)); --color-surface-raised-low: color-mix(in oklab, var(--accent) 7%, var(--surface)); }
  .line.on { box-shadow: var(--shadow-lifted), 0 0 0 1.5px var(--accent); }
  /* 元件會把自己設成 position: relative、display: flex；SoCollab 原本要浮起來、黏住或藏起來的地方照舊 */
  .turn .rawbtn { position: absolute; }
  .morepanel { position: absolute; } .morepanel .tbtn { justify-content: flex-start; }
  .dock { position: sticky; }
  .prd.fold .seg { display: none; }
  .sfx .sfxvol { width: 78px; } @media (max-width: 560px) { .sfx .sfxvol { width: 60px; } }
  /* 手機上方按鈕排兩排：按鈕收窄一點，全部看得到（v0.34） */
  @media (max-width: 680px) { header .tools .tbtn { padding-inline: 7px; gap: 4px; } }
  /* 「更多」選單裡的音效那一排：字不折行，音量條補剩下的空間（v0.34） */
  .morepanel .sfx .tbtn { white-space: nowrap; flex: 0 0 auto; width: auto; } .morepanel .sfx .sfxvol { flex: 1 1 auto; width: auto; min-width: 48px; }
  /* 每一棒卡片上的小按鈕（測試、重複）：過了是綠字，沒過是紅字 */
  .pbtn.s-ok { color: var(--success); } .pbtn.s-bad { color: var(--danger); }
`;

/** 包在每一頁 <style> 最前面和最後面 */
export const UI_LAYER_OPEN = "@layer socollab, theme, base, defaults, components, utilities;\n@layer socollab {\n";
// 最後再疊玻璃和彈簧（lib/glass.mjs）
export const UI_LAYER_CLOSE = "\n}\n" + MASTER_UI_CSS + UI_ADAPTER_CSS + GLASS_CSS;
