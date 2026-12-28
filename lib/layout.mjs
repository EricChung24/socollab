// ── 排版：間距、對齊、層次、分組（v0.37）─────────
// 比喻：家具和顏色都不換，只是重新擺：同一類的東西放在一起、該對齊的對齊、
// 標題離它底下的內容近一點、離上一段遠一點，空出來的位置補滿或收掉。
//
// 只動排版，不動配色、商標、像素角色、毛玻璃和動態（那些都是之前選好的）。
//
// 做了哪些事：
//   啟動頁
//     1. 每個欄位改成「標題 → 選單 → 說明」：說明放到選單下面、用內文字體，
//        兩欄並排的下拉選單會在同一條線上，不會被上面長短不一的說明推得高高低低
//     2. 子代理的分身卡平均分滿一整排，不再擠在左邊留一大塊空白
//     3. 三張帳號卡的「登入／登出」那一排都貼在卡片底部，三張對齊
//   儀表板
//     4. 上方的狀態膠囊（階段成果、直接做、即時更新中）排成一排，和 SoCollab 名稱同高
//     5. PM 的成果說明、文件：小標題離上一段遠、離自己的內容近，段落一眼分得出來
//     6. PM 對話框裡的清單：清單項目不再套用對話泡泡的內距，行距恢復正常
//     7. 手機：上面是置中的回合儀表、下面兩位 AI 並排，不再一張卡一整排、儀表孤零零靠在左邊
//
// 注意：這些字串會被塞進 String.raw 的頁面樣板，裡面不能出現反引號和「錢字號加大括號」。
// 放在 <style> 的最後面（Master UI 元件層的後面），所以它說了算。

/** 啟動頁 */
export const LAUNCHER_LAYOUT_CSS = `
  /* ── 排版（lib/layout.mjs）：啟動頁 ── */
  /* 1. 欄位：標題 → 控制項 → 說明。標題那一層拆開（display: contents），說明排到最後 */
  .field > span:first-child:not(.sel), .field > label:first-child { display: contents; }
  .field > span:first-child > .hint, .field > label:first-child > .hint { display: block; margin: -2px 0 2px; }
  /* 兩欄、三欄並排的欄位：說明排到控制項下面，選單才會在同一條線上 */
  :is(.grid2, .grid3) > .field > span:first-child > .hint, :is(.grid2, .grid3) > .field > label:first-child > .hint { order: 9; margin: 2px 0 0; }
  .field .hint, p.hint { font-family: var(--font-sans); font-size: var(--fs-sm, 13px); font-weight: 400; line-height: 1.55; letter-spacing: 0; color: var(--fg-2); max-width: 72ch; text-wrap: pretty; }
  .field .hint:empty { display: none; }
  /* 欄位之間：同一排的欄位從頂端對齊；欄與欄之間多留一點，排與排之間更多 */
  .grid2, .grid3 { align-items: start; column-gap: 20px; row-gap: 22px; }
  /* 標題：一行、不換行時不被說明擠到 */
  
  /* 帳號底下的說明、進階設定的摘要也用內文字體 */
  details.more.adv > summary .hint { font-family: var(--font-sans); }
  /* 2. 子代理：有幾位 AI 就分幾格，平均分滿一整排 */
  .pool { display: flex; flex-wrap: wrap; }
  .pool > .pod { flex: 1 1 190px; min-width: 0; }
  .pool > .pool-sum { flex: 1 1 100%; }
  /* 3. 帳號卡：同一排一樣高，「登入／登出」貼在底部 */
  .accts { align-items: stretch; }
  .acc > .auth { margin-top: auto; }
`;

/** 儀表板 */
export const DASH_LAYOUT_CSS = `
  /* ── 排版（lib/layout.mjs）：儀表板 ── */
  /* 4. 狀態膠囊排成一排，靠右、和名稱同一高度 */
  @media (min-width: 681px) {
    header > div:nth-child(2) { display: flex; flex-direction: row; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px; align-self: start; padding-top: 4px; }
    header > div:nth-child(2) > .conn { order: 9; flex-basis: 100%; text-align: right; }
  }
  /* 5. 成果說明和文件：小標題上面空多、下面空少（標題屬於底下那一段） */
  .md-doc > .md-h { margin: 1.5em 0 .5em; }
  .md-doc > .md-h:first-child { margin-top: 0; }
  .md-doc > :is(p, ul, ol) { margin-top: .35em; margin-bottom: .35em; }
  .ms .mdbox { max-width: 76ch; }
  .pmlog .md-doc > .md-h { margin: .9em 0 .3em; }
  .pmlog .md-doc > .md-h:first-child { margin-top: 0; }
  /* 6. PM 對話框：只有最外層的一則訊息是泡泡，訊息裡面的清單項目照一般清單 */
  .pmlog li li { max-width: none; padding: 0; margin: .2em 0; border: 0; border-radius: 0; background: none; animation: none; align-self: auto; }
  .pmlog .md-doc :is(ul, ol) { padding-left: 1.3em; margin: .3em 0; }
  /* 7. 手機：儀表在上、兩位 AI 並排 */
  @media (max-width: 680px) {
    .track { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) !important; gap: 10px !important; }
    .track > .baton { grid-column: 1 / -1; grid-row: 1; justify-content: center; }
    /* 兩張卡並排時，中間那條傳球的光束沒有地方放：只留圓形儀表，置中 */
    .track > .baton > .lane { display: none; }
    .track > .agent { flex-direction: column !important; align-items: center; text-align: center; padding: 12px 10px; gap: 6px; min-width: 0; }
    .track > .agent .info { display: flex; flex-direction: column; align-items: center; min-width: 0; }
    .track > .agent .name { font-size: var(--fs-lg, 17px); justify-content: center; }
    .track > .agent .emb-wrap { width: 72px; height: 72px; flex: 0 0 auto; }
    .track > .agent .emb-wrap > svg { width: 100%; height: 100%; }
    .track > .agent .now { margin-top: 4px; font-size: var(--fs-sm, 13px); }
  }
`;
