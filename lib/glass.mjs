// ── 玻璃和彈簧：卡片像一片霧面玻璃，按鈕和切換用彈的 ─────────
// 比喻：原本的卡片是一張白紙貼在桌上；現在是一片霧面玻璃，透出底下淡淡的顏色，
// 邊緣有一道光。按鈕按下去像按一顆軟軟的鍵，放開會「彈」一下回到原位，不是「喀」一聲跳回去。
//
// 做了哪些事：
//   1. 底色：頁面最底下多一層很淡的光（Claude 橘、Codex 藍、Gemini 紫三團），卡片才有東西可以透
//   2. 卡片：半透明 + 霧化 + 上緣一道亮邊（像玻璃的反光）；浮起來的東西（底下的按鈕列、選單、
//      視窗、停止列）霧化多一點
//   3. 彈簧：按鈕、分頁、開發方式的卡片、勾選框按下去會縮一點，放開用彈簧曲線回來；
//      分頁底下那塊滑動的底色、展開的區塊，用比較軟、幾乎不回彈的曲線停下來
//   4. 數字（輪數、秒數、統計）用等寬數字，跳動時寬度不變
//
// 安全網：
//   - 系統設定「減少透明度」：卡片變回不透明、不霧化
//   - 系統設定「減少動態效果」或畫面上把「動態」關掉：不縮、不彈
//   - 瀏覽器不支援霧化（backdrop-filter）：卡片照原本的不透明樣子
//   - 只動 transform 類的屬性（scale、translate）和陰影，不動版面
//
// 注意：這些字串會被塞進 String.raw 的頁面樣板，裡面不能出現反引號和「錢字號加大括號」。

/** 用阻尼彈簧的公式算出 CSS linear() 曲線（zeta 越小越彈） */
export function springCurve(zeta, n = 32) {
  const w = 7.2 / zeta, wd = w * Math.sqrt(1 - zeta * zeta);
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const x = 1 - Math.exp(-zeta * w * t) * (Math.cos(wd * t) + ((zeta * w) / wd) * Math.sin(wd * t));
    pts.push(i === n ? 1 : +x.toFixed(3));
  }
  return "linear(" + pts.join(", ") + ")";
}

/** 按鈕：彈一下（約 12% 過頭再回來）；分頁、展開：軟軟停下（約 1.5%） */
export const SPRING = springCurve(0.55);
export const SPRING_SOFT = springCurve(0.8);

// 會被按的東西（按鈕、分頁、分段切換、開發方式卡片、範本卡片）
const PRESS = ":is(.btn, .tbtn, .pause, button.stop, .theme-btn, .rawbtn, button.copy, .pbtn, .tabbar > .tab, .seg > *, .tabs > *, .chip, .line, .tpl)";
// 一般的卡片
const SHEET = ":is(.panel, .card, .hud-cell, .agent, .pmwrap > section, .nowbar, .line, details.turn)";
// 有顏色的卡片：玻璃帶那個顏色（base 是不透明時的底色）
const tint = (sel, base, extra = "") => `${sel} { --glass-base: ${base}; --color-surface-raised: color-mix(in oklab, var(--glass-base) var(--glass-fill), transparent); --color-surface-raised-low: color-mix(in oklab, var(--glass-base) var(--glass-fill-low), transparent);${extra} }`;
// 浮在內容上面的東西
const FLOAT = ":is(.morepanel, .dock, .modal-in, .stopbar, .toast)";

export const GLASS_CSS = `
  /* ── 玻璃和彈簧（lib/glass.mjs）── */
  :root, :root[data-x] {
    --spring: ${SPRING};
    --spring-soft: ${SPRING_SOFT};
    --glass-fill: 66%; --glass-fill-low: 58%; --glass-float: 66%;
    --glass-blur: 18px; --glass-blur-float: 26px; --glass-sat: 1.5;
    --glass-rim: color-mix(in oklab, white 75%, transparent);
    --glass-glow: 18%;
    --glass-sheen: color-mix(in oklab, white 55%, transparent);
  }
  :root[data-theme="dark"], :root[data-x][data-theme="dark"] { --glass-fill: 60%; --glass-fill-low: 52%; --glass-float: 62%; --glass-rim: color-mix(in oklab, white 14%, transparent); --glass-sheen: color-mix(in oklab, white 6%, transparent); --glass-glow: 24%; }
  @media (prefers-color-scheme: dark) { :root:not([data-theme="light"]), :root[data-x]:not([data-theme="light"]) { --glass-fill: 60%; --glass-fill-low: 52%; --glass-float: 62%; --glass-rim: color-mix(in oklab, white 14%, transparent); --glass-sheen: color-mix(in oklab, white 6%, transparent); --glass-glow: 24%; } }
  /* 不支援 linear() 的瀏覽器：用一般的緩出 */
  @supports not (transition-timing-function: linear(0, 1)) { :root, :root[data-x] { --spring: cubic-bezier(.34, 1.4, .64, 1); --spring-soft: cubic-bezier(.16, 1, .3, 1); } }

  /* 1. 底色：三團很淡的光，固定在畫面上（由 lib/scene.mjs 疊在像素風景後面） */
  :root, :root[data-x] {
    --glass-glow-1: radial-gradient(52vmax 40vmax at 8% 58%, color-mix(in oklab, var(--claude) var(--glass-glow), transparent), transparent 70%);
    --glass-glow-2: radial-gradient(50vmax 40vmax at 94% 34%, color-mix(in oklab, var(--codex) var(--glass-glow), transparent), transparent 70%);
    --glass-glow-3: radial-gradient(60vmax 34vmax at 50% 100%, color-mix(in oklab, var(--gemini) var(--glass-glow), transparent), transparent 70%);
  }

  /* 2. 卡片：半透明 + 霧化 + 上緣亮邊 */
  @supports ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
    ${SHEET} {
      --glass-base: var(--surface);
      --color-surface-raised: color-mix(in oklab, var(--glass-base) var(--glass-fill), transparent);
      --color-surface-raised-low: color-mix(in oklab, var(--glass-base) var(--glass-fill-low), transparent);
      /* 底色只鋪一層（元件原本是漸層疊在同色上，透明的話會變兩倍濃），左上角多一道斜斜的反光 */
      background: linear-gradient(155deg, var(--glass-sheen), transparent 34%), linear-gradient(180deg, var(--color-surface-raised), var(--color-surface-raised-low));
      -webkit-backdrop-filter: blur(var(--glass-blur)) saturate(var(--glass-sat));
      backdrop-filter: blur(var(--glass-blur)) saturate(var(--glass-sat));
      box-shadow: inset 0 1px 0 var(--glass-rim), var(--shadow-lifted), 0 10px 30px -18px color-mix(in oklab, var(--shadow-color) 30%, transparent);
    }
    /* 每一棒的卡片很多：只透、不霧化（省效能） */
    details.turn { -webkit-backdrop-filter: none; backdrop-filter: none; --glass-fill: 86%; --glass-fill-low: 80%; }
    /* 有顏色的卡片：玻璃帶那個顏色 */
    ${tint(".agent.active", "color-mix(in oklab, var(--tint, var(--accent)) 9%, var(--surface))", " box-shadow: inset 0 1px 0 var(--glass-rim), var(--shadow-lifted), 0 0 0 1px color-mix(in oklab, var(--tint, var(--accent)) 55%, transparent), 0 14px 34px -20px color-mix(in oklab, var(--tint, var(--accent)) 60%, transparent);")}
    ${tint(".panel.warn", "color-mix(in oklab, var(--warning) 9%, var(--surface))")}
    ${tint(".panel.cool", "color-mix(in oklab, var(--accent) 7%, var(--surface))")}
    ${tint(".line.on", "color-mix(in oklab, var(--accent) 10%, var(--surface))", " box-shadow: inset 0 1px 0 var(--glass-rim), var(--shadow-lifted), 0 0 0 1.5px var(--accent);")}
    /* 浮起來的：霧化多一點 */
    ${FLOAT} {
      --color-surface-floating: color-mix(in oklab, var(--surface) var(--glass-float), transparent);
      -webkit-backdrop-filter: blur(var(--glass-blur-float)) saturate(var(--glass-sat));
      backdrop-filter: blur(var(--glass-blur-float)) saturate(var(--glass-sat));
    }
    :is(.morepanel, .dock, .modal-in) { box-shadow: inset 0 1px 0 var(--glass-rim), var(--shadow-floating); }
    .stopbar { background: color-mix(in oklab, var(--bg) var(--glass-float), transparent); box-shadow: inset 0 1px 0 var(--glass-rim); }
    .toast { background: color-mix(in oklab, var(--surface) 82%, transparent); box-shadow: inset 0 1px 0 var(--glass-rim), 0 10px 30px -14px color-mix(in oklab, var(--shadow-color) 40%, transparent); }
  }

  /* 3. 彈簧：按下去縮一點，放開彈回來 */
  @media (prefers-reduced-motion: no-preference) {
    body:not(.still) ${PRESS} {
      transition-property: box-shadow, translate, scale, color;
      transition-duration: .5s, .5s, .5s, .16s;
      transition-timing-function: var(--spring), var(--spring), var(--spring), ease;
    }
    body:not(.still) ${PRESS}:active:not(:disabled, [aria-disabled="true"], [aria-busy="true"]) { scale: .965; transition-duration: 70ms; }
    body:not(.still) :is(.line, .tpl):active { scale: .985; }
    /* 開發方式的卡片：滑過去浮起來一點 */
    @media (hover: hover) { body:not(.still) .line:hover:not(:active) { translate: 0 -2px; } }
    /* 勾選框：勾下去的那一下彈一點 */
    body:not(.still) input:is([type="checkbox"], [type="radio"]) { transition: scale .45s var(--spring); }
    body:not(.still) input:is([type="checkbox"], [type="radio"]):active { scale: .86; transition-duration: 70ms; }
    /* 輸入框拿到焦點：光圈用軟的曲線出現 */
    body:not(.still) :is(input, textarea, select) { transition-timing-function: var(--spring-soft); }
  }

  /* 4. 數字：等寬數字，跳動時不會左右晃 */
  :is(.num b, .gauge, .tid, .wt-th, .hud-cell b, time, .clock, .elapsed) { font-variant-numeric: tabular-nums; }

  /* 減少透明度：卡片變回不透明、不霧化；底下的光也拿掉 */
  @media (prefers-reduced-transparency: reduce) {
    :root, :root[data-x] { --glass-fill: 100%; --glass-fill-low: 100%; --glass-float: 100%; --glass-glow-1: none; --glass-glow-2: none; --glass-glow-3: none; }
    ${SHEET}, ${FLOAT} { --glass-fill: 100% !important; --glass-fill-low: 100% !important; --glass-float: 100% !important; -webkit-backdrop-filter: none !important; backdrop-filter: none !important; }
  }
`;
