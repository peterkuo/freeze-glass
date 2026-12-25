# freeze-glass 專案規則

此為獨立的 GitHub Pages Web App。先讀全域指示指定的共用庫，或相鄰的 `../webapp-kit/AGENTS.md` 及其共用章節。無法存取時，讀 [完整規則快照](docs/WEBAPP-RULES.md)。本專案的具體例外優先。用繁體中文溝通。

- 每次施工先依共用開工流程檢查規範更新。再按固定順序查本專案的 `README.md`、`docs/HANDOFF.md`、`docs/KNOWLEDGE.md`（**必先完整讀完第一層與第二層，絕不擅改真人原話與憲法**）、`docs/RIGHTS.md` 和 Git 工作區；預設嚴格隔離不讀其他專案。
- 只有本產品負責窗口可依授權改本產品。使用者說「`收尾`」時依共用庫標準收尾 SOP 完成交接、知識更新、未提交盤點、釋鎖與共通規範建議。
- App 交付內容修改後先核對 `origin/main`，第一次預覽前執行 `node tools/prepare-preview.mjs` 編下一版並建置單檔，再跑 `node --test tools/verify.mjs tools/optics.test.mjs`，確認離線檔與來源同步。
- 明確同意 Git 與 GH 後才依共用流程存檔並發布。公開工具同步優先透過投遞箱：`node tools/publish-app.mjs freeze-glass --publish --queue`。

## 本專案特有規格與護欄

- **產品定位**：穩定定格閱讀鏡（W2-B #30），專為長輩看藥袋／IC 小字設計。純光學 Canvas Laplacian 銳利度估算與穩定自動定格，搭配雙指縮放、單手 `−`/`+` 步進縮放、積分圖自適應白底黑字／黑底黃字高對比反白濾鏡與補光（LED torch 優先，退回螢幕柔光補光框）。
- **明確工程護欄**：
  - 不塞入龐大繁中 OCR 朗讀包，專注極速清晰的純光學定格與閱讀體驗。
  - **不存相簿、零上傳**：不提供「存入相簿」或上傳功能；影像僅暫存於瀏覽器記憶體。
  - **無鏡頭／HTTP 備援**：保留「讀取照片」純記憶體本機檢視入口，讓無鏡頭桌機與離線單檔也能套用縮放與高對比濾鏡。
  - **純文字 Beta 標記**：`version.js` 維持嚴格 `const RELEASE = 'v001';`，畫面頁首由 `app.js` 顯示 `v001 · Beta`（同列純文字 `by TaiOne` 不可點擊）。
  - **分享依動機二分（R053）**：純個人即時工具，分享按鈕收在「？」說明頁頂端，不佔主頁空間。
