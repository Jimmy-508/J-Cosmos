# J-Cosmos V1.3 — Cinematic Director Edition

即時宇宙探索與沉浸式動態螢保系統

線上體驗：https://jimmy-508.github.io/J-Cosmos/

## V1.3 改版重點

- **獨立電影級攝影導演系統（`CinematicDirector`）**：與自由探索攝影機完全分離，為 11 個觀賞場景分別設計攝影路徑、獨立對焦點（不再固定鎖定星體球心）、專屬鏡頭焦距 FOV、前後景空間層次、偏心留白，以及桌機／手機直向／橫向獨立構圖策略。
- **重新定義「地球日出邊緣」**：捨棄晨昏線俯視，攝影機精準對準地球弧形輪廓與太陽接觸點（Sun-Atmosphere Contact Point），採偏心構圖讓地球弧線自然延伸出畫面邊緣，確保手機直向亦能完整捕捉太陽自冷色大氣邊緣緩緩升起與細膩水平變形光暈。
- **低角度切線「極光光幕側影」**：移出極地正上方俯視，自極光環外側以接近地球切線的低軌道側視視角沿極光環緩慢掠行，立體呈現多層極光光幕的高度、摺疊波浪與翡翠／青藍／紫紅色彩變化。
- **軌道線預設關閉與沉浸自動隱藏**：所有行星與衛星軌道線預設關閉，手動切換後記憶使用者設定；進入自動漫遊、精選觀賞或螢幕保護模式時自動隱藏軌道線，返回手動探索後自動恢復原先設定。
- **完整保留既有核心功能**：真實 UTC 天文星曆（29/29 精度驗證）、自託管字型與完整離線 PWA、自然斷行星體導覽、10 秒閒置自動漫遊與精品時鐘模式。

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
