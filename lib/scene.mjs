// ── 頁首的像素風景條（原創，全部用程式畫，沒有圖檔）─────────
// 儀表板和啟動頁最上面一條：像素天空、慢慢飄的雲、遠山和小樹；淺色是白天（有太陽），深色是夜晚（月亮和星星）。
// 比喻：窗外的風景。好看、安靜、不搶戲，底部慢慢淡進頁面底色，上面的字照樣清楚。
//
// 怎麼畫：
//   - 先用很小的解析度（一格 4px）畫，再不模糊地放大，貼成 body 的背景圖（在所有內容下面，不會擋到任何東西）
//   - 上面再疊一層漸層，底部慢慢淡進頁面底色
//   - 顏色都從色票拿（--bg、--surface、--accent、--cat-*…），在程式裡混色；換深淺色時重畫
//   - 雲每秒往右移一格；「動態：關」或系統設定「減少動態效果」時只畫一張靜止的
//   - 分頁看不到時不畫
//
// 注意：這些字串會被塞進 String.raw 的頁面樣板，裡面不能出現反引號和「錢字號加大括號」。

export const SCENE_HTML = "";

export const SCENE_CSS = `
  /* ── 頁首的像素風景條（lib/scene.mjs）：圖由程式畫好貼在 body 的背景，這裡只定高度 ── */
  :root { --scene-h: 168px; }
  body.intro { --scene-h: 300px; }
  @media (max-width: 680px) { :root { --scene-h: 132px; } body.intro { --scene-h: 220px; } }
`;

export const SCENE_JS = `
(function () {
  var cv = document.createElement("canvas"), big = document.createElement("canvas");
  if (!cv.getContext) return;
  var ctx = cv.getContext("2d"), bctx = big.getContext("2d");
  if (!ctx || !bctx) return;
  var PX = 4, W = 0, H = 0, shift = 0, timer = 0, key = "";
  var mq = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
  function still() { return document.body.classList.contains("still") || !!(mq && mq.matches); }
  function light() { var t = document.documentElement.getAttribute("data-theme"); if (t === "light") return true; if (t === "dark") return false; return !!(window.matchMedia && matchMedia("(prefers-color-scheme: light)").matches); }
  function tok(name, fb) { var v = getComputedStyle(document.documentElement).getPropertyValue(name).trim(); return /^#[0-9a-f]{6}$/i.test(v) ? v : (fb ? tok(fb) : ""); }
  function rgb(hex) { return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)]; }
  function mix(a, b, t) { var p = rgb(a), q = rgb(b); return "rgb(" + Math.round(p[0] + (q[0] - p[0]) * t) + "," + Math.round(p[1] + (q[1] - p[1]) * t) + "," + Math.round(p[2] + (q[2] - p[2]) * t) + ")"; }
  // 固定的亂數（每次畫出來的山和雲都一樣）
  function rnd(seed) { return function () { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; }; }
  var CLOUDS = null;
  function clouds(w) {
    var r = rnd(7), out = [];
    for (var i = 0; i < 7; i++) out.push({ x: Math.floor(r() * (w + 60)) - 30, y: 3 + Math.floor(r() * 11), n: 3 + Math.floor(r() * 4), big: r() < 0.4 });
    return out;
  }
  function cloud(c, x, y, n, big, top, shade) {
    // 一朵雲＝幾塊疊起來的方塊，下面一排比較暗
    var w = n * 4 + (big ? 6 : 0);
    c.fillStyle = top;
    c.fillRect(x + 3, y, w - 6, 1); c.fillRect(x + 1, y + 1, w - 2, 1); c.fillRect(x, y + 2, w, 2);
    for (var k = 0; k < n; k++) c.fillRect(x + 2 + k * 4, y - 1 - (k % 2), 3, 1);
    if (big) { c.fillRect(x + 4, y - 2, w - 10, 2); }
    c.fillStyle = shade; c.fillRect(x + 1, y + 4, w - 2, 1);
  }
  function draw() {
    var cssH = parseFloat(getComputedStyle(document.body).getPropertyValue("--scene-h")) || 168;
    var w = Math.max(1, Math.ceil(document.documentElement.clientWidth / PX)), h = Math.max(1, Math.round(cssH / PX));
    var isL = light();
    var k = w + "x" + h + (isL ? "L" : "D") + shift;
    if (k === key) return;
    key = k;
    if (w !== W || h !== H) { W = w; H = h; cv.width = w; cv.height = h; big.width = w * PX; big.height = h * PX; CLOUDS = clouds(w); }
    var bg = tok("--bg"), acc = tok("--accent"), sur = tok("--surface");
    var fg = tok("--fg"), warm = tok("--warning"), green = tok("--cat-4", "--success"), teal = tok("--cat-8", "--info");
    if (!bg || !acc || !sur || !fg || !warm || !green || !teal) return; // 色票還沒載入：先不畫
    // 天空：五段，交界用棋盤格點混過去（像素風的漸層）
    var bands = 5;
    for (var y = 0; y < h; y++) {
      var t = Math.min(1, y / (h * 0.85)), b = Math.floor(t * bands), f = t * bands - b;
      for (var x = 0; x < w; x++) {
        var bb = b + ((f > 0.66 && (x + y) % 2 === 0) ? 1 : 0);
        ctx.fillStyle = bandColor(bb);
        ctx.fillRect(x, y, 1, 1);
      }
    }
    function bandColor(i) { var tt = Math.min(1, i / bands); return isL ? mixRgb(acc, sur, 0.72, acc, bg, 0.93, tt) : mixRgb(acc, bg, 0.82, bg, bg, 0, tt); }
    // 太陽或月亮、星星
    var sx = Math.round(w * 0.78), sy = Math.round(h * 0.22);
    if (isL) {
      ctx.fillStyle = mix(warm, sur, 0.72); disc(sx, sy, 4);
      ctx.fillStyle = mix(warm, sur, 0.45); disc(sx, sy, 3);
    } else {
      ctx.fillStyle = mix(fg, bg, 0.15); disc(sx, sy, 3);
      ctx.fillStyle = mix(acc, bg, 0.82); disc(sx + 1, sy - 1, 2);
      var sr = rnd(11); ctx.fillStyle = mix(fg, bg, 0.35);
      for (var s = 0; s < Math.round(w / 9); s++) ctx.fillRect(Math.floor(sr() * w), Math.floor(sr() * h * 0.55), 1, 1);
    }
    // 雲
    var ct = isL ? sur : mix(fg, bg, 0.78), cs = isL ? mix(acc, sur, 0.84) : mix(acc, bg, 0.7);
    for (var i = 0; i < CLOUDS.length; i++) {
      var cl = CLOUDS[i], cx = ((cl.x + shift * (cl.big ? 1 : 2)) % (w + 60)) - 30;
      cloud(ctx, cx, cl.y, cl.n, cl.big, ct, cs);
    }
    // 遠山兩層、近處一排小樹
    hills(rnd(3), Math.round(h * 0.5), isL ? mix(teal, bg, 0.78) : mix(teal, bg, 0.86), 8);
    hills(rnd(5), Math.round(h * 0.6), isL ? mix(green, bg, 0.68) : mix(green, bg, 0.78), 6);
    // 小樹：尖尖的三角形，稀稀落落
    var tr = rnd(9); ctx.fillStyle = isL ? mix(green, bg, 0.45) : mix(green, bg, 0.62);
    for (var q = 0; q < Math.round(w / 14); q++) { var tx = Math.floor(tr() * w), ty = Math.round(h * 0.6) + Math.floor(tr() * 3); ctx.fillRect(tx, ty - 3, 1, 1); ctx.fillRect(tx - 1, ty - 2, 3, 2); ctx.fillRect(tx, ty, 1, 1); }
    // 不模糊地放大，貼成 body 的背景：上面一層漸層讓底部淡進底色
    bctx.imageSmoothingEnabled = false;
    bctx.clearRect(0, 0, big.width, big.height);
    bctx.drawImage(cv, 0, 0, big.width, big.height);
    var url = big.toDataURL("image/png");
    var st = document.body.style;
    // 最上面再疊三團很淡的光（lib/glass.mjs），固定在畫面上，讓玻璃卡片有東西可以透；疊在風景上面才不會在風景底下切出一條線
    st.setProperty("background-image", "var(--glass-glow-1, none), var(--glass-glow-2, none), var(--glass-glow-3, none), linear-gradient(180deg, transparent 45%, var(--bg) " + Math.round(h * PX) + "px), url(" + url + ")", "important");
    st.setProperty("background-repeat", "no-repeat", "important");
    st.setProperty("background-position", "0 0", "important");
    st.setProperty("background-attachment", "fixed, fixed, fixed, scroll, scroll", "important");
    st.setProperty("background-size", "100% 100%, 100% 100%, 100% 100%, 100% " + Math.round(h * PX) + "px, " + (w * PX) + "px " + (h * PX) + "px", "important");
  }
  function mixRgb(a1, b1, t1, a2, b2, t2, t) {
    var p = rgb(a1), q = rgb(b1), u = rgb(a2), v = rgb(b2);
    var c1 = [p[0] + (q[0] - p[0]) * t1, p[1] + (q[1] - p[1]) * t1, p[2] + (q[2] - p[2]) * t1];
    var c2 = [u[0] + (v[0] - u[0]) * t2, u[1] + (v[1] - u[1]) * t2, u[2] + (v[2] - u[2]) * t2];
    return "rgb(" + Math.round(c1[0] + (c2[0] - c1[0]) * t) + "," + Math.round(c1[1] + (c2[1] - c1[1]) * t) + "," + Math.round(c1[2] + (c2[2] - c1[2]) * t) + ")";
  }
  function disc(cx, cy, rr) { for (var y = -rr; y <= rr; y++) for (var x = -rr; x <= rr; x++) if (x * x + y * y <= rr * rr + rr) ctx.fillRect(cx + x, cy + y, 1, 1); }
  function hills(r, base, col, amp) {
    ctx.fillStyle = col;
    var y = base, dir = 0;
    for (var x = 0; x < W; x++) {
      if (x % 3 === 0) { dir = r() < 0.5 ? -1 : 1; if (y < base - amp) dir = 1; if (y > base + 2) dir = -1; y += dir; }
      ctx.fillRect(x, y, 1, H - y);
    }
  }
  function tick() {
    clearTimeout(timer);
    if (!document.hidden && !still()) shift = (shift + 1) % 100000;
    draw();
    timer = setTimeout(tick, still() ? 3000 : 1000);
  }
  window.addEventListener("resize", function () { key = ""; draw(); });
  window.addEventListener("sotheme", function () { key = ""; draw(); });
  if (window.matchMedia) { var m2 = matchMedia("(prefers-color-scheme: light)"); if (m2.addEventListener) m2.addEventListener("change", function () { key = ""; draw(); }); }
  document.addEventListener("visibilitychange", function () { if (!document.hidden) tick(); });
  tick();
})();
`;
