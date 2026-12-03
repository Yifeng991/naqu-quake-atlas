#!/usr/bin/env bash
# 从国家青藏高原科学数据中心（TPDC）“那曲市巴青县2026年10月22日地震专题”下载原始数据到 data/raw/
# 专题页：https://data.tpdc.ac.cn/zh-hans/topic/naqu
# 均为“开放获取”数据集，使用 TPDC 网页上的“免登录下载”同一接口；共约 120 MB。
# 用法：bash scripts/fetch_data.sh   （需要 curl 与 python3）
set -euo pipefail
cd "$(dirname "$0")/.."

declare -A DATASETS=(
  [epicenter]=ea24555b-c458-44a5-b690-04af077686c7    # 震中位置数据（2026）
  [settlements]=a1654b5f-c684-4167-8500-45f4e28e3c8e  # 震区居民点数据（2026）
  [roads]=ed5c1563-1944-48dd-adcc-aecab47b0a8d        # 震区交通路网数据（2026）
  [transport]=9a9b980f-f08a-4271-8323-4efb18f52273    # 震区交通设施数据（OSM，2026-10-22）
  [rivers]=72caa2b7-29c8-4a6e-b162-31c91a2b0a4e       # 震区河流水系数据（2025）
  [population]=91944e5e-06c0-4167-98e1-42443ae9188a   # 震区人口数据（LandScan，2026）
  [permafrost]=305cc732-68f7-4a0f-b7ed-46aa98ee1c7a   # 地震灾害区冻土数据（2017）
  [dem]=6fedc00a-23d1-46b9-a7b1-463c858e1c83          # 震区 DEM 数据（30 m，2026）
)

for name in "${!DATASETS[@]}"; do
  id=${DATASETS[$name]}
  mkdir -p "data/raw/$name"
  echo "下载 $name ($id) ..."
  curl -sS --fail -m 900 -X POST -o "data/raw/$name/$name.zip" \
    -H "Referer: https://data.tpdc.ac.cn/zh-hans/data/$id" \
    "https://data.tpdc.ac.cn/file/file/batchDownloadFile?metadataId=$id"
done

PY=$(command -v python3 || command -v python)
"$PY" -I -B scripts/unzip_raw.py data/raw/*/*.zip
echo "完成。下一步：npm run build-data"
