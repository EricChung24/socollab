# Master UI（元件樣式）

SoCollab 的按鈕、文字框、下拉選單、分段切換、卡片和標籤，外觀用的是 **Master UI**（[@master/ui](https://www.npmjs.com/package/@master/ui) 2.5.0，https://ui.master.co ，原始碼 https://github.com/master-co/ui ）。

- 授權：MIT，Copyright (c) Aoyue Design LLC.，全文在 [LICENSE](LICENSE)
- 元件裡畫的小圖示（例如下拉的箭頭）來自 Master Icons，授權說明在 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)
- Master 的商標、logo 和品牌素材不在 MIT 授權範圍內，SoCollab 沒有使用

## 這個資料夾裡有什麼

| 檔案 | 內容 |
| --- | --- |
| `master-ui.css` | 從套件的 `dist/standalone.css`（已經編好的純 CSS）剪下的一部分：色票層和 7 段元件（surface、button、input、select、segmented、badge、badge-label） |
| `LICENSE` | Master UI 的 MIT 授權全文 |
| `THIRD_PARTY_NOTICES.md` | 元件裡圖示的授權說明 |

## 改了什麼

`master-ui.css` 是用 `node scripts/vendor-master-ui.mjs <解開的套件資料夾>` 產生的，做了這些修改：

1. 只留 SoCollab 用到的元件，拿掉註解、壓縮空白
2. 選擇器多接上 SoCollab 原本的 class（例如 `.btn-brand` 也套到 `.btn.primary`、`.select` 也套到 `.sel > select`），不用改每個按鈕的 HTML
3. 和 SoCollab 撞名、但沒有用到的 class 改名成 `mui-…`（例如 `.field`、`.check`）
4. 動畫名稱加上 `mui-` 前綴

顏色接到 SoCollab 自己的色票是在 `lib/master-ui.mjs` 做的，這個檔案沒有改顏色。

## 更新到新版

```sh
npm pack @master/ui@<版本> && tar xzf master-ui-<版本>.tgz
node scripts/vendor-master-ui.mjs package
node scripts/test-v32.mjs
node scripts/build-pages.mjs
```

Master UI 的小版本也可能改外觀，所以版本號寫死；升級後要重新截圖對照。
