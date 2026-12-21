# J-Cosmos V1.2 — Cinematic & Offline PWA Edition

即時宇宙探索與沉浸式動態螢保系統

線上體驗：https://jimmy-508.github.io/J-Cosmos/

## V1.2 改版重點

- **電影級國際太空站地球軌道日出**：6 段連續情緒運鏡（夜面城市燈火 → 接近弧形地平線 → 8 步雙尺度 Rayleigh/Mie 晨曦大氣預亮 → 合理視直徑太陽初露鑽石環 → 陽光漫過雲海與大氣層 → 最美構圖靜謐停留），搭配動態曝光與 Bloom 適應，並針對桌機、平板、手機直向與橫向分別最佳化構圖。
- **直接選取精選觀賞場景與自然斷行星體導覽**：星體導覽內可直接選擇「地球日出」與「地球極光」；伽利略衛星主名稱與別名獨立區塊呈現（如 `木衛二` / `（歐羅巴）`），括號別名絕不拆字，並依螢幕寬度自動切換 2 欄／3 欄。
- **完整離線運作與 PWA 支援**：內建版控 Service Worker、自動產出 `precache-manifest.json`、Web App Manifest、App 圖示與自託管 OFL 1.1 字型（無外部 CDN 依賴），提供下載進度與「已可離線使用」提示，完全斷網重開仍可正常渲染、運算真實天文位置與執行所有模式。

## 開發、建置與驗證

```bash
npm install
npm run dev
npm run build
npx tsx scripts/verify-astronomy.ts
npx tsx scripts/verify-soak.ts
```

## 素材與字型授權說明

- 天文貼圖授權見 [public/textures/LICENSES.md](./public/textures/LICENSES.md)（Solar System Scope / INOVE, CC BY 4.0）
- 自託管字型授權見 [public/fonts/LICENSES.md](./public/fonts/LICENSES.md)（Cormorant Garamond & Inter, SIL OFL 1.1）

© Designed by Jimmy Lin
