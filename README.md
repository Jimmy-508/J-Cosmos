# J-Cosmos V1.5 — Optical Realism & Performance Edition

即時宇宙探索與沉浸式動態螢保系統

線上體驗：https://jimmy-508.github.io/J-Cosmos/

## V1.5 改版重點

- **亮度加權可見日輪中心定位（修正前景發光錯覺）**：於 [SolarSystem.ts](src/engine/scene/SolarSystem.ts) 採用 29 點 Eddington-Barbier 肢體昏暗加權日盤積分，對太陽系所有潛在遮蔽星體統一進行遮蔽判定；太陽部分露出時耀光核心精準鎖定於實際可見的發光日牙外側、絕不出現在前景暗面，完全露出後平滑收斂至太陽投影中心。
- **電影級有機鏡頭耀光與大氣／極光精修**：移除規則星芒，改為非諧波微光衍射、柔和逆次方衰減光暈、微幅光學色散水平光束與隨視角變化的克制鏡片反射；優化 6 步自適應大氣散射與 2 階極光光幕 Shader，呈現深藍夜緣→淡藍→橙紅→金暖白漸層與更具絲帶層次的立體極光。
- **深度效能與長時間穩定性優化**：導入 `AdaptiveQualityManager`（自適應動態解析度 DRS、P95 幀時間遲滯保護、行動端合理 DPR 上限）、半解析度 Bloom、遠距星體與圖層 LOD 剔除、10 Hz 解耦星曆運算（CPU 耗時降 81%）、8K 貼圖嚴格限定桌機極致模式，並提供 **自動（預設）／極致／平衡／省電** 四種畫質模式、場景預熱與 WebGL Context 遺失自動恢復。
- **完整驗證**：通過 29/29 天文精度、60 分鐘（216,000 幀）連續穩定性測試、優化前後幀時間對比，以及完整 PWA 飛航模式真離線重啟驗證。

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
