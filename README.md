# J-Cosmos V2.0 — Web, Windows Desktop & Native Screen Saver Edition

即時宇宙探索與沉浸式動態螢保系統

**同一套宇宙引擎，三種使用體驗：**
- **Web Edition（線上 PWA）**：https://jimmy-508.github.io/J-Cosmos/
- **Windows Desktop Edition（`J-Cosmos.exe`）**：100% 離線原生桌面探索版（WebView2 硬體加速、無瀏覽器邊框、完整探索與設定）
- **Windows Screen Saver Edition（`J-Cosmos.scr`）**：真正符合 Windows `.scr` 規格（`/s`、`/p`、`/c`）之純粹沉浸式動態螢保

Windows 安裝包下載（`J-Cosmos-Setup.exe`）：https://github.com/jimmy-508/J-Cosmos/releases/latest

## V2.0 核心亮點

- **三目標統一核心架構**：Web、Windows 桌面版與 Windows 螢幕保護版共用相同的 `astronomy-engine` 真實時間星曆、Three.js WebGL2 渲染管線、地球大氣散射、立體極光、太陽有機鏡頭耀光與 `CinematicDirector` 電影運鏡系統。
- **純粹沉浸式 Windows 螢幕保護程式（`J-Cosmos.scr`）**：
  - 獨立精簡入口（`ScreenSaverEngine` + `ScreenSaverApp`），不初始化任何工具列、按鈕、設定面板、效能監測、浮水印或通知。
  - 啟動即刻進入自動漫遊，顯示畫面正中央 XL 香檳金精品時鐘（自動同步 Windows 系統 12／24 小時制與地區日期）、真實時間 1×、極致畫質、自動 FPS、90 秒 OLED 防螢幕烙印位移與自然流星。
  - 支援 `/s`（全螢幕＋滑鼠微抖動過濾）、`/p <HWND>`（Windows 系統預覽框）、`/c`（簡潔資訊視窗）；多螢幕模式以主螢幕渲染 3D、副螢幕深黑護眼以節省 GPU 資源，並完全配合 Windows 鎖定與休眠機制。
- **原創地球軌道日出多解析度圖示（`J-Cosmos.ico`）**：以 J-Cosmos 引擎渲染之地球軌道日出為基底，內含 16／24／32／48／64／128／256 px，正式嵌入 `J-Cosmos.exe`、`J-Cosmos.scr`、`J-Cosmos-Setup.exe`、捷徑、工作列與系統解除安裝清單。
- **Windows 完整安裝程式（`J-Cosmos-Setup.exe`）**：支援選擇安裝桌面版、螢幕保護程式或兩者同時安裝，內建 WebView2 執行階段檢測與離線安裝指引，絕不未經同意覆蓋系統既有螢幕保護程式與等待時間。

## 開發、建置與打包

```bash
npm install
npm run dev
npm run build:all-web    # 建置 Web (dist/) + Desktop (dist-desktop/) + Screen Saver (dist-screensaver/)
npm run build:icon       # 產生多解析度 windows/assets/J-Cosmos.ico
npm run build:windows    # 打包 J-Cosmos-Setup.exe 與可攜式壓縮檔（需先 dotnet publish）
npx tsx scripts/verify-astronomy.ts
npx tsx scripts/verify-soak.ts
```

## 數位簽章與授權說明

- **簽章狀態**：目前 Windows 執行檔與安裝程式為未簽章版本（Unsigned），首次執行時 Windows SmartScreen 可能顯示「未知發行者」提示；請核對 GitHub Releases 提供的 `SHA256SUMS.txt`，切勿停用 Windows 安全防護。
- 天文貼圖授權見 [public/textures/LICENSES.md](./public/textures/LICENSES.md)（Solar System Scope / INOVE, CC BY 4.0）
- 自託管字型授權見 [public/fonts/LICENSES.md](./public/fonts/LICENSES.md)（Italiana, Noto Serif TC, Cormorant Garamond & Inter, SIL OFL 1.1）

© Designed by Jimmy Lin
