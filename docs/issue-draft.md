<!--
提交位置：https://github.com/Jianghao/ucasmap/issues → New Issue
Issue 标题：2026-2026W8017110008-易峰-那曲巴青M7.0地震震区承灾体暴露交互图集
（以下为 Issue 正文；截图链接在仓库推送到 GitHub 之后才能显示）
-->

## 1. 作品链接
- **在线访问地址（GitHub Pages）**：https://blessaa.github.io/naqu-quake-atlas/
- **开源代码仓库**：https://github.com/blessaa/naqu-quake-atlas
- **作者信息**：易峰（2026W8017110008 / 中国科学院大学），个人独立完成

## 2. 作品简介与科学问题
- **核心地理问题**：2026 年 10 月 22 日那曲巴青 M7.0 地震后，人口、居民点、道路和桥梁如何随震中距衰减？应急通道是否可靠？作品以“影响半径”联动地图、累计暴露曲线与分带统计。结果：50 km 内有 433 处居民点、19,339 人（那曲境内人口的 22.6%）、199 座桥梁，但没有国道和省道，主要依赖县道 X604；人口在 25–50 km 环带陡增；全区 22.8% 的居民点位于多年冻土区。
- **数据来源与年份**：国家青藏高原科学数据中心[《那曲市巴青县2026年10月22日地震专题》](https://data.tpdc.ac.cn/zh-hans/topic/naqu)：震中、居民点、路网、30 m DEM（2026），水系（2025），LandScan 人口（2026），冻土图（2017），OSM 桥梁（2026）。
- **核心技术栈**：MapLibre GL JS 4.7 + TPDC DEM 自渲染晕渲瓦片（无境外底图）+ Node.js / Turf.js 预处理 + SVG 图表。

## 3. 作品核心截图
![总览](https://raw.githubusercontent.com/blessaa/naqu-quake-atlas/main/docs/screenshots/01-overview.png)
![震中区放大与多年冻土](https://raw.githubusercontent.com/blessaa/naqu-quake-atlas/main/docs/screenshots/02-epicenter-permafrost.png)
<img src="https://raw.githubusercontent.com/blessaa/naqu-quake-atlas/main/docs/screenshots/03-mobile.png" alt="手机竖屏" width="300">

## 4. Vibe Mapping 实践日志
- **使用的 AI 工具**：Claude Code（Claude Opus 5.5）
- **关键 Prompt 设计思路**：先约束数据边界（只用 TPDC 那曲专题真实数据，先探查字段、坐标系、范围和 NoData 再设计图层）；再约束底图与合规（不用境外底图和政治边界，地形底图由 DEM 自渲染）；最后约束制图与交互（密度标准化、长尾分级、ColorBrewer / Okabe-Ito 配色、点击查看、手机竖屏底部抽屉，交互围绕“暴露随震中距衰减”展开）。
- **纠偏记录**：
  1. **人口 NoData 被当成 0**：LandScan 栅格只覆盖那曲市，市界外为 NoData。直接求和会把青海、昌都部分当成无人区，低估暴露。修正为 NoData 单独标记、不参与统计，地图用斜线标出无数据区，人口统计标注“那曲境内”；同时核对了附带的 WorldPop 文件（研究区内仅 933 个有效像元，不能补缺）。
  2. **栅格叠加的投影偏移**：冻土为 Albers 投影，若把经纬度栅格直接以四角贴到 Web Mercator，研究区中部会偏移约 5.5 km。修正为椭球 Albers 正算逐像元重投影，再按 Mercator 等间距重采样；DEM 直接切成 XYZ 瓦片。z11 抽检河流位于晕渲谷底、道路沿河谷、居民点贴合道路。
  3. **冻土类别无标注**：栅格只有 0/1，用 DEM 判别：类别 1 平均海拔 4,979 m，类别 0 为 4,658 m，判定 1 = 多年冻土，叠加后分布于山脊和高原面，符合 TTOP 模型物理意义。

## 5. 提交前 10 项制图规范自查
- [x] **1. 国家版图严格合规（红线项）**：局部区域专题图，不涉及国界，无境外边界与在线底图
- [x] **2. 数据真实可溯源，无 AI 编造 mockData 且非涉密（红线项）**
- [x] **3. 坐标系与底图基准严格一致，抽检地标无漂移**
- [x] **4. 投影选择合理（全球面积专题不滥用 Web Mercator）**
- [x] **5. 分级统计采用标准化指标与合理断点（5–7 级）**：人/km²，7 级
- [x] **6. 图底分离，配色科学克制且色盲友好**
- [x] **7. 辅助要素齐全（主副标题、带单位图例、比例尺、来源年份、署名）**
- [x] **8. 交互服务于内容，支持点击查看，兼容手机竖屏**
- [x] **9. 数据体积已优化，首屏加载流畅，浏览器 Console 无红字报错**
- [x] **10. 公网链接可稳定访问，源码仓库含清晰 README 与数据说明**
