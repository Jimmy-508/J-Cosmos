# J-Cosmos V1.4 — Aurora Dawn & Optical Lens Flare Edition

即時宇宙探索與沉浸式動態螢保系統

線上體驗：https://jimmy-508.github.io/J-Cosmos/

## V1.4 改版重點

- **擬真電影級鏡頭耀光（`SolarLensFlare`）與局部日出大氣散射**：太陽越過地球邊緣時於接觸點聚焦呈現局部金橙色散射光帶、細膩衍射光芒、水平變形光束、克制鏡片內部反射與平滑自動光圈曝光適應，並消除整圈均勻白邊；太陽完全被遮蔽時直射耀光嚴格歸零，僅保留合理大氣微光。
- **徹底修復觀賞場景結束後的太陽比例突變（36.5s–37s）與跨比例平滑轉場**：以空間連續距離＋時間平滑阻尼取代焦點突跳判定，並於觀賞模式與探索模式間獨立管理距離比例（支援對數空間連續比例插值與自然拉遠回切），保留使用者原始設定且全程零突變。
- **新增「極光晨曦」電影級觀賞場景（`earth-aurora-dawn`）**：於真實天文位置條件下以低角度極地切線視角將立體翠綠極光光幕、深藍大氣層與金橙色軌道日出融於同一構圖，與純日出、純極光並列為三大獨立地球精選場景並納入自動漫遊序列。
- **完整保留既有核心功能**：獨立電影級攝影導演系統、軌道線預設關閉與漫遊自動隱藏、真實 UTC 天文星曆（29/29 精度驗證）、自託管字型與完整離線 PWA。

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
