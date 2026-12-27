// 大的回應壓縮後再送：儀表板頁面約 1 MB、啟動頁約 0.7 MB、中文字型 4.7 MB，
// 用手機走 Wi-Fi（--lan）或網路慢的時候，每次打開、重新整理都要等它們傳完。
// 瀏覽器在 Accept-Encoding 說看得懂才壓（br 優先，再來 gzip），看不懂就照原樣送。
// 內容固定的（頁面、字型）壓好就記起來，同樣的內容不重壓；壓縮在背景執行緒做，不會卡住儀表板。
// 只多加 content-encoding／content-length／vary 三個標頭，其他標頭（CSP、no-store…）原封不動。

import zlib from "node:zlib";

const { BROTLI_PARAM_QUALITY, BROTLI_PARAM_SIZE_HINT } = zlib.constants;
// br 品質 5、gzip 等級 6：1 MB 的頁面各約 25 ms，再往上壓只小 1～2%，第一次打開卻要等很久（br 11 要一秒多）
const BR_QUALITY = 5;
const GZIP_LEVEL = 6;

/** 從 Accept-Encoding 挑一種：br 優先，再來 gzip；q=0 表示不要；都不收就回 null（照原樣送） */
export function pickEncoding(header) {
  const q = new Map();
  for (const part of String(header ?? "").toLowerCase().split(",")) {
    const [name, ...params] = part.split(";");
    const n = name.trim();
    if (!n) continue;
    let w = 1;
    for (const p of params) {
      const m = /^\s*q\s*=\s*([0-9.]+)\s*$/.exec(p);
      if (m) w = Number(m[1]);
    }
    q.set(n, Number.isFinite(w) ? w : 0);
  }
  // 只認明寫的名字（不理 *），保守一點
  if (q.get("br") > 0) return "br";
  if (q.get("gzip") > 0) return "gzip";
  return null;
}

/** 在背景執行緒壓縮，回傳 Promise<Buffer> */
export function compress(buf, enc) {
  return new Promise((resolve, reject) => {
    const cb = (err, out) => (err ? reject(err) : resolve(out));
    if (enc === "br") zlib.brotliCompress(buf, { params: { [BROTLI_PARAM_QUALITY]: BR_QUALITY, [BROTLI_PARAM_SIZE_HINT]: buf.length } }, cb);
    else zlib.gzip(buf, { level: GZIP_LEVEL }, cb);
  });
}

/**
 * 記住「內容固定」的回應：key 一樣，內容就一定一樣（由呼叫的人保證）。
 * 最多記 max 份（例如中文／英文、只能看的手機網址各一份），超過就丟掉最久沒用的。
 */
export function zipCache(max = 6) {
  const map = new Map();
  return {
    /** 拿 key 對應的那份；沒有就用 build() 做一份（build 可以回字串或 Buffer） */
    get(key, build) {
      let e = map.get(key);
      if (e) {
        map.delete(key);
      } else {
        const raw = build();
        e = { raw: Buffer.isBuffer(raw) ? raw : Buffer.from(String(raw), "utf8"), zipped: {} };
      }
      map.set(key, e);
      while (map.size > max) map.delete(map.keys().next().value);
      return e;
    },
    get size() { return map.size; },
  };
}

/** 這個 entry 壓成 enc 的結果（同一份同時有好幾個請求，也只壓一次）；壓失敗下次再試 */
function zippedOf(e, enc) {
  if (!e.zipped[enc]) {
    e.zipped[enc] = compress(e.raw, enc);
    e.zipped[enc].catch(() => { delete e.zipped[enc]; });
  }
  return e.zipped[enc];
}

/**
 * 送出回應。body 是字串或 Buffer；有 entry（zipCache 拿到的）就用它記住的那份。
 * zip=false 時照原樣送（只多一個 vary）。正在壓縮的期間 res.__zipping 為 true，避免同一個回應被送兩次。
 */
export function sendMaybeZipped(req, res, code, headers, body, { entry = null, zip = true } = {}) {
  const enc = zip ? pickEncoding(req.headers["accept-encoding"]) : null;
  const raw = entry ? entry.raw : body;
  const plain = () => {
    if (res.headersSent || res.destroyed) return;
    res.writeHead(code, { ...headers, vary: "Accept-Encoding" });
    res.end(raw);
  };
  if (!enc) return plain();
  res.__zipping = true;
  const job = entry ? zippedOf(entry, enc) : compress(Buffer.isBuffer(raw) ? raw : Buffer.from(String(raw), "utf8"), enc);
  job.then(
    (buf) => {
      // 壓好之前瀏覽器已經關掉連線：什麼都不做，記住的那份留給下一次
      if (res.headersSent || res.destroyed) return;
      res.writeHead(code, { ...headers, "content-encoding": enc, "content-length": buf.length, vary: "Accept-Encoding" });
      res.end(buf);
    },
    // 萬一壓縮失敗，照原樣送，頁面還是打得開
    () => { try { plain(); } catch {} },
  ).catch(() => {});
}
