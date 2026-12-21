# J-Cosmos V1.0 — 即時宇宙探索與沉浸式動態螢保系統

線上體驗：https://jimmy-508.github.io/J-Cosmos/

## 核心特色

- **真實天文時間同步**：以 UTC 為基準，整合 `astronomy-engine`（VSOP87 行星理論、ELP/MPP02 月球理論、IAU 2006/2000A 地球自轉 GAST、Meeus 伽利略衛星理論）及 IAU 2018 軸向自轉參數，精準呈現地球晝夜、夜間城市燈光、月相與行星軌道位置。
- **電影級即時 3D 渲染**：原創 GLSL 著色器實現地球海洋反光、晨昏散射、獨立雲層、南北極動態極光、太陽對流與遮蔽日冕、月球微地形陰影、木星雲帶與衛星凌影、土星與環帶雙向陰影及逆光散射。
- **自由探索與 10 秒閒置自動漫遊**：支援滑鼠／觸控自由探索、點選飛行、觀賞／天文雙比例切換；閒置 10 秒後平滑淡出介面進入 12 種電影式運鏡漫遊，操作瞬間無縫歸還控制權且不改變真實時間模式。
- **精品時間模式**：獨立可調的細襯線香檳金時鐘，支援 12/24 小時制、動態背景亮度對比調節與 OLED 防烙印微幅位移。

## 開發與建置

```bash
npm install
npm run dev
npm run build
```

## 天文精度與耐久驗證

```bash
npx tsx scripts/verify-astronomy.ts
npx tsx scripts/verify-soak.ts
```

## 素材授權說明

本專案採用的高解析度天文貼圖均為合法公開授權資源，完整來源與 CC BY 4.0 授權標示請見 [public/textures/LICENSES.md](./public/textures/LICENSES.md)。

© Designed by Jimmy Lin
