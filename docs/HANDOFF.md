# freeze-glass 接手紀錄

## 目標與使用情境
- **穩定定格閱讀鏡**（`freeze-glass`，W2-B #30）：專為長輩看藥袋小字與工程師檢視 IC 晶片絲印設計的純光學放大鏡。靠過去畫面穩定半秒即以 Canvas Laplacian 銳利度估算與 MAD 動態差自動挑選最清晰的一幀定格（亦提供一鍵手動定格），拿回舒服距離慢慢雙指縮放（或使用 `−` / `+` 大鈕）閱讀，內建高對比白底黑字／黑底黃字自適應反白濾鏡與補光（硬體 LED torch 優先，否則啟用螢幕柔光邊框）。
- **明確工程護欄**：不塞龐大繁中 OCR 朗讀包、不存相簿、零上傳、100% 離線可用、零外部執行期 CDN。

## 施工前查核與適用條件
- 查核日期：2026-12-25。依 `C:\projects\AGENTS.md`、`webApp/AGENTS.md`、`webapp-kit/AGENTS.md`、`docs/TASTE.md`、`languages.md`、`legal.md`、`publishing.md`、`docs/LOCKING.md` 建置。
- 主要裝置：偏行動裝置（後置鏡頭＋單手拇指操作），兼顧平板與電腦（無鏡頭或純 HTTP 環境提供「讀取照片」純記憶體備援）。
- 公開範圍：公開 GitHub Pages（`peterkuo/freeze-glass`），版本標記 `v001 · Beta`（`version.js` 嚴格保持 `'v001'`，頁首附加 `· Beta`）。
- 分享二分（R053）：純個人即時工具，複製工具連結按鈕收於「？」說明頁頂端。

## 檔案分工、資料保存、版本與快取機制
- `index.html` / `style.css`：極簡暗室光學介面、安全區頂部留白（`--top-gap`）、螢幕補光光圈、統一線條 SVG 圖示、固定高度雙列底部操控區（快門座標鎖定不抖動）。
- `optics.js`：純數學核心（Rec.601 灰階、4-鄰域 Laplacian 變異數銳利度、MAD 手抖檢測、穩定自動定格狀態機、Bradley-Roth 積分圖自適應閾值高對比濾鏡、縮放邊界夾限）。
- `app.js`：鏡頭生命週期（`visibilitychange`/`pagehide`/`track.stop()`）、滾動清晰幀緩衝區、雙指縮放／單指拖曳／雙擊放大／滾輪縮放、90° 旋轉、本機照片純記憶體讀取、硬體 torch 優先與螢幕補光切換、18 語系切換與偏好記憶。
- `locales.js`：完整 18 語系介面文案。
- `sw.js` / `site.js` / `download.js` / `versions.js`：瀏覽器自動查版與主畫面手動更新隔離、GoatCounter（僅正式站 `/freeze-glass/`）、離線單檔下載（Ctrl+S / ⌘S / ? 說明）、歷史版本按需載入。
- 資料保存：僅保存 `freeze-glass.language` 與 `freeze-glass.prefs` 於 `localStorage`（全部以 `getItem/setItem/removeItem` 封裝於 `try/catch`）；影像一律只留在暫存 RAM。

## 單檔離線版產生與驗收、授權和素材來源
- `node tools/icons.mjs` 產生 4×4 抗鋸齒原創 PNG 圖示（180/192/512）。
- `node tools/prepare-preview.mjs` 重建 `offline.html`（單檔內嵌樣式、演算法、18 語系與完整 MIT `LICENSE`）。
- 全原創實作與系統字型，詳見 `docs/RIGHTS.md`。

## 本機預覽、測試、建置及發布指令
```sh
node tools/icons.mjs
node tools/prepare-preview.mjs
node --test tools/verify.mjs tools/optics.test.mjs
node tools/preview.mjs
# 從 C:\projects\webApp\webapp-kit 執行：
node tools/stability-lint.mjs freeze-glass
node tools/stability-smoke.mjs freeze-glass
node tools/publish-app.mjs freeze-glass --publish --queue
```

## GitHub 儲存庫、分支、Pages 來源、正式網址
- 儲存庫：`https://github.com/peterkuo/freeze-glass`（`main` 根目錄，待 `gh-throttle` 冷卻解除後建立推送與啟用 Pages）。
- 預計正式網址：`https://peterkuo.github.io/freeze-glass/`
- 公開目錄（`webApps`）同步方式：走投遞箱佇列（`--queue`）。

## 已測項目與結果、實機待測項目
- `node --test tools/verify.mjs tools/optics.test.mjs`：24/24 PASS（含 Laplacian、MAD、穩定半秒選最清晰幀、自適應陰影濾鏡、18 語系、離線單檔、SW 快取隔離、GoatCounter 隱私、歷史隔離、零孤兒控件）。
- `node tools/stability-lint.mjs freeze-glass`：PASS（0 error, 0 warn）。
- `node tools/stability-smoke.mjs freeze-glass`：PASS（5/5 gates）。
- 無頭瀏覽器 E2E 驗證：PASS（`1280×800` 桌面、`390×844` 手機、`de` 最長字、`ar` RTL、`file://` 單檔離線實開、合成陰影圖濾鏡／縮放／旋轉／螢幕補光、即時 ↔ 定格快門 Y 座標鎖定 ≤ 2px、0 console.error、0 pageerror）。
- 實機待測（需真實手機與 HTTPS）：iOS Safari / Android Chrome 即時後置鏡頭對焦速度與實拍藥袋／IC 清晰度、硬體 LED `torch` 支援度、雙指捏合手感、主畫面安裝與手動更新。

## 已知限制與下一步
- 等待 `webapp-kit` `gh-throttle` 的 GitHub secondary rate limit 冷卻（`2026-12-25T09:08:29.923Z`）解除後，依規取得建倉許可、建倉 `peterkuo/freeze-glass`、推送 `main`、啟用 GitHub Pages、驗收正式站並投遞公開目錄佇列。
- 轉正（移除 `Beta`）前需跑 5 角色黑盒假人驗貨（Persona QA）。
