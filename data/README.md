# 数据说明（data/）

本目录下的数据**全部**来自国家青藏高原科学数据中心（TPDC）发布的
[《那曲市巴青县2026年10月22日地震专题》](https://data.tpdc.ac.cn/zh-hans/topic/naqu)，没有任何 AI 生成、模拟或随机数据。
原始压缩包不入库（`data/raw/` 已在 `.gitignore` 中，约 120 MB）。用下面两条命令可从 TPDC 重新下载并完整复现本目录：

```bash
npm install
npm run fetch-data   # scripts/fetch_data.sh：下载 8 个开放获取数据集，并安全解压
npm run build-data   # scripts/build_data.mjs：清洗、裁剪、简化、计算派生指标，生成本目录文件
```

## 1. 原始数据集

| 本项目用途 | TPDC 数据集（点击查看元数据） | 数据年份 | 格式 / 分辨率 | 坐标系 | 许可 |
| :--- | :--- | :---: | :--- | :--- | :--- |
| 震中 | [2026年10月22日那曲市巴青县震中位置数据](https://data.tpdc.ac.cn/zh-hans/data/ea24555b-c458-44a5-b690-04af077686c7) | 2026 | SHP 点 | WGS84 | CC BY 4.0 |
| 居民点 | [震区居民点数据](https://data.tpdc.ac.cn/zh-hans/data/a1654b5f-c684-4167-8500-45f4e28e3c8e) | 2026 | SHP 点，2,672 个 | CGCS2000 | CC BY 4.0 |
| 交通路网 | [震区交通路网数据](https://data.tpdc.ac.cn/zh-hans/data/ed5c1563-1944-48dd-adcc-aecab47b0a8d) | 2026 | SHP 线，1,881 条（含路线编号 RN、名称） | CGCS2000 | CC BY 4.0 |
| 桥梁 | [西藏那曲市巴青县震区交通设施数据](https://data.tpdc.ac.cn/zh-hans/data/9a9b980f-f08a-4271-8323-4efb18f52273)（bridge 图层） | 2026-10-22 | SHP 线，778 段；源自 OpenStreetMap（经 Geofabrik） | WGS84 | ODbL 1.0 |
| 河流、湖泊 | [震区河流水系数据](https://data.tpdc.ac.cn/zh-hans/data/72caa2b7-29c8-4a6e-b162-31c91a2b0a4e) | 2025 | SHP 线 11,383 条 + 面 780 个 | CGCS2000 | CC BY 4.0 |
| 人口 | [西藏那曲市巴青县震区人口数据](https://data.tpdc.ac.cn/zh-hans/data/91944e5e-06c0-4167-98e1-42443ae9188a) | 2026 | GeoTIFF，30″（≈1 km），LandScan 裁剪至那曲市 | WGS84 | CC BY 4.0 |
| 冻土 | [西藏那曲市巴青县地震灾害区冻土数据](https://data.tpdc.ac.cn/zh-hans/data/305cc732-68f7-4a0f-b7ed-46aa98ee1c7a) | 2017 | GeoTIFF，≈937 m，Albers 等积圆锥 | WGS84 Albers（φ₁=15°, φ₂=65°, λ₀=95°） | CC BY 4.0 |
| 地形底图、坡度 | [震区DEM数据](https://data.tpdc.ac.cn/zh-hans/data/6fedc00a-23d1-46b9-a7b1-463c858e1c83) | 2026 | GeoTIFF，1″（≈30 m），15205×7728 | WGS84 | CC BY 4.0 |

数据引用（TPDC 要求）：各数据集的规范引用格式见上表链接的元数据页，例如
高分辨率对地观测系统甘肃数据与应用中心. (2026). 2026年10月22日那曲市巴青县震区居民点数据. 国家青藏高原科学数据中心.
致谢：数据来源于“国家青藏高原科学数据中心”(http://data.tpdc.ac.cn)。桥梁数据 © OpenStreetMap 贡献者。

**研究区**：TPDC 震区 DEM 的覆盖范围（91.82°–96.05°E，31.68°–33.83°N），与居民点、路网、水系数据范围一致。

## 2. 处理后文件（网页直接读取）

| 文件 | 大小 | 内容与处理 |
| :--- | ---: | :--- |
| `epicenter.geojson` | 0.3 KB | 震中点（93.79°E, 32.40°N），属性为中国地震台网中心正式测定参数：M7.0、深度 10 km、2026-10-22 22:33（北京时间） |
| `settlements.geojson` | 440 KB | 居民点 + 派生属性（见下表）；坐标保留 5 位小数（≈1 m） |
| `roads.geojson` | 770 KB | 按路线编号首字母分级：G 国道、S 省道、X 县道、Y 乡道、C 村道、无编号为其他；Douglas-Peucker 简化（容差 0.0002°≈20 m） |
| `bridges.geojson` | 120 KB | OSM 中 `bridge=T` 路段的中点，属性：名称、所在道路编号、OSM 道路类型、桥长、震中距 |
| `rivers.geojson` / `lakes.geojson` | 2.0 MB / 0.7 MB | 简化（0.0006° / 0.0003°），坐标 4 位小数；删除长度 < 0.3 km 的无名短支流 |
| `pop_grid.geojson` | 300 KB | 人口密度格网：LandScan 30″ 像元按 6×6 聚合为 0.05° 格；`pop` 人口、`area` 有效面积（km²，按纬度计算椭球面积）、`dens` 密度（人/km²）；`nd=1` 表示该格位于那曲市界外、原栅格为 NoData（**不按 0 人处理**） |
| `naqu_boundary.geojson` | 36 KB | 那曲市界，随 TPDC 人口数据集一同发布（`那曲市边界.shp`），仅作位置示意 |
| `permafrost.png` + `permafrost.json` | 13 KB | 多年冻土分布。原始栅格为 Albers 投影，脚本用椭球 Albers 正算公式（Snyder, 1987）逐像元重投影，并按 **Web Mercator 等间距**重采样后作为 image source 叠加（避免经纬度栅格直接贴图造成中部偏移） |
| `exposure_curve.json` | 11 KB | 以震中为圆心、1 km 环带累计的暴露量：人口、居民点、桥梁、分等级道路里程（道路按 100 m 分段、以段中点震中距归带） |
| `tiles/terrain/{z}/{x}/{y}.jpg` | 6 MB / 532 张 | 由 30 m DEM 生成的晕渲 + 低饱和分层设色底图瓦片（z7–z11）。DEM 先建 2×2 均值金字塔，每个缩放级别使用像元尺寸与瓦片像素尺寸相当的一层计算 Horn 法晕渲（光源方位 315°、高度角 45°），再重采样到 Web Mercator 瓦片 |

### settlements.geojson 字段

| 字段 | 含义 | 计算方法 |
| :--- | :--- | :--- |
| `id` | 居民点序号 | 原始要素顺序 |
| `d` | 震中距（km） | 大地线距离（turf.distance，R = 6371.0088 km） |
| `elev` | 海拔（m） | 30 m DEM 最近邻取值 |
| `slope` | 坡度（°） | 30 m DEM，Horn 3×3 算子，按纬度换算经纬度格网的米制间距 |
| `pf` | 冻土类型 | 1 = 多年冻土，0 = 季节冻土，null = 无数据 |
| `pop` | 所在 1 km 像元人口（人） | LandScan 像元值；那曲市界外为 null |
| `road` | 距最近道路（km） | 到“交通路网”线段的最短距离（0.05° 桶索引 + 局部等距投影） |

## 3. 数据质量与使用限制

- **人口仅覆盖那曲市境内。** TPDC 人口栅格在市界外为 NoData；研究区北部（青海玉树州）与东部（昌都市）无人口数据，2,672 个居民点中有 1,304 个落在无人口数据区。网页中人口相关统计均标注“那曲境内”，地图上以斜线标出无数据区。
- **人口数据产品说明存疑。** 元数据称“由 LandScan 2026 版裁剪”，压缩包中另附一个 `chn_pop_2025_CN_1km_R2025A_UA_v1.tif`（WorldPop 2025 中国 1 km 产品），但它在研究区内只有 933 个有效像元，无法使用。本项目只使用元数据描述对应的那曲市栅格。
- **冻土类别判别。** 冻土栅格只有 0/1 两个值，没有类别标注。按 TTOP 模型的物理意义，多年冻土应分布在更高海拔：类别 1 的平均海拔为 4,979 m，类别 0 为 4,658 m，因此判定 **1 = 多年冻土、0 = 季节冻土**（判别结果写在 `permafrost.json` 中）。
- **居民点没有名称属性**，弹窗只显示序号与派生属性。
- **桥梁源自 OSM**，完整性受志愿者贡献程度影响，可能有漏标。
- 原始数据中“灾情研判分析”（PNG 图件，1 GB）和灾前/灾后遥感影像（13–90 GB）体量过大，本作品未使用。
- 压缩包安全：人口数据压缩包内混有 `probe_trav.txt`、`..%2f..%2ftmp%2fzqprobe.txt` 等与数据无关、疑似路径穿越探测的文件。`scripts/unzip_raw.py` 只按扩展名白名单提取 GIS 文件，并丢弃带目录穿越特征的条目。
