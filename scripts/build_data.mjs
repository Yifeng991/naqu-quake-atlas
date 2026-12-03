// 数据预处理：把 data/raw/ 下来自国家青藏高原科学数据中心（TPDC）的 7 个原始数据集
// 清洗、简化、重投影并计算派生指标，输出到 data/ 供网页直接读取。
// 用法：npm run build-data   （原始数据已随仓库存放在 data/raw/；也可 npm run fetch-data 重新下载）
//
// 输出：
//   data/epicenter.geojson        震中（CENC 正式测定参数）
//   data/settlements.geojson      居民点 + 派生属性（震中距 / 冻土 / 距最近道路 / 距最近河流）
//   data/roads.geojson            震区交通路网（按路线编号首字母分级）
//   data/bridges.geojson          桥梁（OSM 道路中 bridge=T 的路段中点）
//   data/rivers.geojson           河流水系（线，简化）
//   data/lakes.geojson            湖泊 / 水面（面，简化）
//   data/permafrost.png           冻土类型底图（Albers → Web Mercator 重采样）
//   data/snow.png                 上年同日（2025-10-22）积雪（UTM 45N → Web Mercator 重采样）
//   data/overlays.json            叠加图四角坐标、研究区范围、类别判别与投影核验结果
//   data/exposure_curve.json      以震中为圆心 1–250 km 逐公里累计暴露量

import fs from 'node:fs';
import path from 'node:path';
import * as shapefile from 'shapefile';
import { fromFile } from 'geotiff';
import { PNG } from 'pngjs';
import * as turf from '@turf/turf';

const RAW = 'data/raw';
const OUT = 'data';
const EPI = [93.79, 32.40]; // 中国地震台网中心（CENC）正式测定：32.40°N, 93.79°E
const MAX_R = 250;
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);
const round = (v, d = 5) => Math.round(v * 10 ** d) / 10 ** d;
const RAD = Math.PI / 180;
const writeJSON = (name, obj) => {
  fs.writeFileSync(path.join(OUT, name), JSON.stringify(obj));
  log('wrote', name, (fs.statSync(path.join(OUT, name)).size / 1024).toFixed(0), 'KB');
};
const distKm = (lon, lat) => turf.distance(EPI, [lon, lat], { units: 'kilometers' });
const linesOf = (g) => (g.type === 'LineString' ? [g.coordinates] : g.coordinates);

async function readShp(rel, encoding = 'gbk') {
  const src = await shapefile.open(`${RAW}/${rel}.shp`, `${RAW}/${rel}.dbf`, { encoding });
  const feats = [];
  for (;;) {
    const r = await src.read();
    if (r.done) break;
    if (r.value.geometry) feats.push(r.value);
  }
  return feats;
}

// ---------------------------------------------------------------- 读取矢量
log('reading vectors ...');
const epiFeat = (await readShp('epicenter/epicenter'))[0];
const setRaw = await readShp('settlements/settlements');
const roadsRaw = await readShp('roads/roads');
const riverRaw = await readShp('rivers/rivers_0');
const lakeRaw = await readShp('rivers/rivers_1');
const brRaw = await readShp('transport/bridge', 'utf-8');

// 研究区 = 居民点、路网、水系的外包矩形（TPDC 震区数据统一裁剪范围）
const AOI = turf.bbox(turf.featureCollection([...setRaw, ...roadsRaw, ...riverRaw]));
log('AOI', AOI.map((v) => v.toFixed(4)).join(', '));

// ---------------------------------------------------------------- 线要素空间索引（最近距离查询）
function lineIndex(features, cell) {
  const segs = []; const buckets = new Map();
  for (const f of features) for (const line of linesOf(f.geometry)) {
    for (let i = 1; i < line.length; i++) segs.push([line[i - 1], line[i]]);
  }
  segs.forEach((s, idx) => {
    const i0 = Math.floor(Math.min(s[0][0], s[1][0]) / cell); const i1 = Math.floor(Math.max(s[0][0], s[1][0]) / cell);
    const j0 = Math.floor(Math.min(s[0][1], s[1][1]) / cell); const j1 = Math.floor(Math.max(s[0][1], s[1][1]) / cell);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const k = `${i},${j}`; if (!buckets.has(k)) buckets.set(k, []); buckets.get(k).push(idx);
    }
  });
  // 局部等距投影下的点到线段距离（km），逐圈扩大搜索直到圈外不可能更近
  return function nearestKm(lon, lat) {
    const kx = 111.32 * Math.cos(lat * RAD); const ky = 110.574;
    const ci = Math.floor(lon / cell); const cj = Math.floor(lat / cell);
    let best = Infinity;
    for (let r = 0; r < 200; r++) {
      for (let i = ci - r; i <= ci + r; i++) for (let j = cj - r; j <= cj + r; j++) {
        if (Math.max(Math.abs(i - ci), Math.abs(j - cj)) !== r) continue;
        for (const idx of buckets.get(`${i},${j}`) || []) {
          const [a, b] = segs[idx];
          const ax = (a[0] - lon) * kx; const ay = (a[1] - lat) * ky; const bx = (b[0] - lon) * kx; const by = (b[1] - lat) * ky;
          const dx = bx - ax; const dy = by - ay; const L2 = dx * dx + dy * dy;
          const t = L2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L2)) : 0;
          best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
        }
      }
      if (best < r * cell * Math.min(kx, ky)) break;
    }
    return best;
  };
}
const nearestRoadKm = lineIndex(roadsRaw, 0.05);
const nearestRiverKm = lineIndex(riverRaw, 0.02);

// ---------------------------------------------------------------- 投影正算
function readGeoKeys(gk) {
  return {
    a: gk.GeogSemiMajorAxisGeoKey || 6378137,
    f: 1 / (gk.GeogInvFlatteningGeoKey || 298.257223563),
  };
}
// 椭球 Albers 等积圆锥正算（Snyder, 1987, Map Projections — A Working Manual, eq. 14-1~14-6）
function makeAlbers(gk) {
  const { a, f } = readGeoKeys(gk);
  const e2 = 2 * f - f * f; const e = Math.sqrt(e2);
  const q = (p) => { const s = Math.sin(p); return (1 - e2) * (s / (1 - e2 * s * s) - (1 / (2 * e)) * Math.log((1 - e * s) / (1 + e * s))); };
  const m = (p) => Math.cos(p) / Math.sqrt(1 - e2 * Math.sin(p) ** 2);
  const p1 = gk.ProjStdParallel1GeoKey * RAD; const p2 = gk.ProjStdParallel2GeoKey * RAD;
  const p0 = gk.ProjNatOriginLatGeoKey * RAD; const l0 = gk.ProjNatOriginLongGeoKey * RAD;
  const n = (m(p1) ** 2 - m(p2) ** 2) / (q(p2) - q(p1)); const C = m(p1) ** 2 + n * q(p1);
  const rho0 = (a * Math.sqrt(C - n * q(p0))) / n;
  return (lon, lat) => {
    const rho = (a * Math.sqrt(C - n * q(lat * RAD))) / n; const th = n * (lon * RAD - l0);
    return [rho * Math.sin(th) + (gk.ProjFalseEastingGeoKey || 0), rho0 - rho * Math.cos(th) + (gk.ProjFalseNorthingGeoKey || 0)];
  };
}
// 横轴墨卡托正算（Krüger n 级数，Karney 2011），用于 WGS84 / UTM zone 45N
function makeUTM(zone, north = true) {
  const a = 6378137; const f = 1 / 298.257223563; const k0 = 0.9996;
  const n = f / (2 - f); const A = (a / (1 + n)) * (1 + n * n / 4 + n ** 4 / 64);
  const al = [n / 2 - (2 * n * n) / 3 + (5 * n ** 3) / 16, (13 * n * n) / 48 - (3 * n ** 3) / 5, (61 * n ** 3) / 240];
  const e = (2 * Math.sqrt(n)) / (1 + n);
  const l0 = (zone * 6 - 183) * RAD;
  return (lon, lat) => {
    const p = lat * RAD; const dl = lon * RAD - l0;
    const t = Math.sinh(Math.atanh(Math.sin(p)) - e * Math.atanh(e * Math.sin(p)));
    const xi = Math.atan2(t, Math.cos(dl)); const eta = Math.atanh(Math.sin(dl) / Math.sqrt(1 + t * t));
    let E = eta; let N = xi;
    al.forEach((aj, j) => { const k = 2 * (j + 1); E += aj * Math.cos(k * xi) * Math.sinh(k * eta); N += aj * Math.sin(k * xi) * Math.cosh(k * eta); });
    return [500000 + k0 * A * E, (north ? 0 : 10000000) + k0 * A * N];
  };
}

async function rasterSampler(file, project, valid) {
  const im = await (await fromFile(file)).getImage();
  const [ox, oy] = im.getOrigin(); const [rx, ry] = im.getResolution();
  const w = im.getWidth(); const h = im.getHeight();
  const [data] = await im.readRasters();
  return (lon, lat) => {
    const [x, y] = project(lon, lat);
    const c = Math.floor((x - ox) / rx); const r = Math.floor((y - oy) / ry);
    if (c < 0 || r < 0 || c >= w || r >= h) return null;
    const v = data[r * w + c];
    return valid(v) ? v : null;
  };
}

// ---------------------------------------------------------------- 冻土（Albers）与积雪（UTM 45N）
log('rasters ...');
const pfImg = await (await fromFile(`${RAW}/permafrost/permafrost.tif`)).getImage();
const pfRaw = await rasterSampler(`${RAW}/permafrost/permafrost.tif`, makeAlbers(pfImg.getGeoKeys()), (v) => v === 0 || v === 1);
const snowImg = await (await fromFile(`${RAW}/snow/snow.tif`)).getImage();
const sgk = snowImg.getGeoKeys();
if (!/UTM zone 45N/.test(sgk.GTCitationGeoKey || '')) throw new Error(`积雪栅格投影不是 UTM 45N：${sgk.GTCitationGeoKey}`);
const snowAt = await rasterSampler(`${RAW}/snow/snow.tif`, makeUTM(45), (v) => v === 1 || v === 2);

// 冻土类别判别：栅格只有 0/1 且无标注。河谷（水系沿线）海拔低、地温高，应以季节冻土为主；
// 比较水系沿线采样点与研究区整体的类别构成，河谷中富集的一类即季节冻土。
const share = { aoi: [0, 0], river: [0, 0] };
for (let lon = AOI[0]; lon < AOI[2]; lon += 0.01) for (let lat = AOI[1]; lat < AOI[3]; lat += 0.01) {
  const v = pfRaw(lon, lat); if (v !== null) share.aoi[v]++;
}
for (const f of riverRaw) for (const line of linesOf(f.geometry)) for (let i = 0; i < line.length; i += 5) {
  const v = pfRaw(line[i][0], line[i][1]); if (v !== null) share.river[v]++;
}
const frac1 = (s) => s[1] / (s[0] + s[1]);
const PERMA = frac1(share.river) < frac1(share.aoi) ? 1 : 0;
log(`permafrost check: class1 share AOI ${(frac1(share.aoi) * 100).toFixed(1)}%, along rivers ${(frac1(share.river) * 100).toFixed(1)}% → permafrost class = ${PERMA}`);
const pfAt = (lon, lat) => { const v = pfRaw(lon, lat); return v === null ? null : (v === PERMA ? 1 : 0); };

// 投影核验：两个栅格都按那曲市界裁剪，若两种投影公式都正确，重投影后的有效范围应高度重合
let both = 0; let either = 0;
for (let lon = 85.2; lon < 95.0; lon += 0.02) for (let lat = 30.0; lat < 36.4; lat += 0.02) {
  const a = pfRaw(lon, lat) !== null; const b = snowAt(lon, lat) !== null;
  if (a && b) both++; if (a || b) either++;
}
const IOU = both / either;
log(`projection check: valid-mask IoU (permafrost Albers vs snow UTM45N) = ${(IOU * 100).toFixed(2)}%`);

// 按 Web Mercator 等间距像元重采样（经纬度/投影栅格直接四角贴图会在中部产生偏移）
const lon2x = (lon) => (lon + 180) / 360;
const lat2y = (lat) => (1 - Math.log(Math.tan(lat * RAD) + 1 / Math.cos(lat * RAD)) / Math.PI) / 2;
const y2lat = (y) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) / RAD;
function mercatorPNG(name, W, colorOf) {
  const X0 = lon2x(AOI[0]); const X1 = lon2x(AOI[2]); const Y0 = lat2y(AOI[3]); const Y1 = lat2y(AOI[1]);
  const H = Math.round((W * (Y1 - Y0)) / (X1 - X0));
  const png = new PNG({ width: W, height: H });
  const grid = new Array(W * H);
  for (let j = 0; j < H; j++) {
    const lat = y2lat(Y0 + ((j + 0.5) / H) * (Y1 - Y0));
    for (let i = 0; i < W; i++) grid[j * W + i] = [AOI[0] + ((i + 0.5) / W) * (AOI[2] - AOI[0]), lat];
  }
  for (let k = 0; k < grid.length; k++) {
    const c = colorOf(grid[k][0], grid[k][1], k, W, grid);
    png.data.set(c || [0, 0, 0, 0], k * 4);
  }
  fs.writeFileSync(path.join(OUT, name), PNG.sync.write(png));
  log('wrote', name, `${W}x${H}`, (fs.statSync(path.join(OUT, name)).size / 1024).toFixed(0), 'KB');
}
mercatorPNG('permafrost.png', 1100, (lon, lat) => {
  const v = pfAt(lon, lat);
  if (v === null) return null;
  return v === 1 ? [220, 218, 234, 255] : [242, 238, 228, 255]; // 多年冻土：浅灰紫（与水体蓝区分）｜季节冻土：暖纸色
});
{
  const snowVals = new Map();
  mercatorPNG('snow.png', 1100, (lon, lat, k, W, grid) => {
    const at = (kk) => { if (!snowVals.has(kk)) snowVals.set(kk, grid[kk] ? snowAt(grid[kk][0], grid[kk][1]) : null); return snowVals.get(kk); };
    if (at(k) !== 1) return null;
    // 斑块边缘描约 2 px 深蓝边：白色在浅色底图上单靠填充看不清
    const edge = [-1, 1, -W, W, -W - 1, -W + 1, W - 1, W + 1, -2, 2, -2 * W, 2 * W].some((o) => at(k + o) !== 1);
    return edge ? [58, 111, 158, 255] : [255, 255, 255, 255];
  });
}

// ---------------------------------------------------------------- 震中
writeJSON('epicenter.geojson', {
  type: 'FeatureCollection',
  features: [{
    type: 'Feature',
    properties: { mag: 7.0, depth_km: 10, time: '2026-10-22 22:33（北京时间）', place: '西藏那曲市巴青县', source: '中国地震台网中心（CENC）正式测定' },
    geometry: { type: 'Point', coordinates: epiFeat.geometry.coordinates.map((v) => round(v, 4)) },
  }],
});

// ---------------------------------------------------------------- 道路 + 逐公里环带里程
log('roads ...');
const CLS = { G: '国道', S: '省道', X: '县道', Y: '乡道', C: '村道' };
const ring = () => new Float64Array(MAX_R + 1);
const roadRing = {}; let roadSnowKm = 0; let roadSnowKnownKm = 0;
const roadFeats = roadsRaw.map((f) => {
  const rn = (f.properties.RN || '').trim(); const name = (f.properties.NAME || '').trim();
  const cls = CLS[rn[0]] ? rn[0] : 'O';
  roadRing[cls] ??= ring();
  let len = 0;
  for (const line of linesOf(f.geometry)) {
    for (let i = 1; i < line.length; i++) {
      const [a, b] = [line[i - 1], line[i]];
      const l = turf.distance(a, b, { units: 'kilometers' }); len += l;
      const n = Math.max(1, Math.ceil(l / 0.1)); // 每 100 m 一段，按段中点归入 1 km 环带
      for (let j = 0; j < n; j++) {
        const t = (j + 0.5) / n; const lon = a[0] + (b[0] - a[0]) * t; const lat = a[1] + (b[1] - a[1]) * t;
        const d = distKm(lon, lat); const s = snowAt(lon, lat);
        if (s !== null) roadSnowKnownKm += l / n; // 只做核验：路段是否落在积雪像元上
        if (s === 1) roadSnowKm += l / n;
        if (d <= MAX_R) roadRing[cls][Math.floor(d)] += l / n;
      }
    }
  }
  const g = turf.truncate(turf.simplify(turf.feature(f.geometry), { tolerance: 0.0002, highQuality: true }), { precision: 5 }).geometry;
  return { type: 'Feature', properties: { rn, name, cls, len: round(len, 2) }, geometry: g };
});
writeJSON('roads.geojson', { type: 'FeatureCollection', features: roadFeats });

// ---------------------------------------------------------------- 居民点
log('settlements ...');
const setRing = ring(); const setPermaRing = ring(); let setSnow = 0; let setSnowKnown = 0;
const setFeats = setRaw.map((f, i) => {
  const [lon, lat] = f.geometry.coordinates;
  const d = distKm(lon, lat); const pf = pfAt(lon, lat); const s = snowAt(lon, lat);
  if (d <= MAX_R) {
    const r = Math.floor(d);
    setRing[r]++; if (pf === 1) setPermaRing[r]++;
  }
  if (s !== null) setSnowKnown++; if (s === 1) setSnow++;
  return {
    type: 'Feature',
    properties: {
      id: i + 1,
      d: round(d, 1),
      pf,
      road: round(nearestRoadKm(lon, lat), 2),
      river: Math.round(nearestRiverKm(lon, lat) * 1000),
    },
    geometry: { type: 'Point', coordinates: [round(lon), round(lat)] },
  };
});
writeJSON('settlements.geojson', { type: 'FeatureCollection', features: setFeats });

// ---------------------------------------------------------------- 桥梁（OSM，经 TPDC 整理发布）
log('bridges ...');
const brRing = ring();
const brFeats = brRaw.map((f) => {
  const line = turf.feature(f.geometry);
  const len = turf.length(line, { units: 'kilometers' });
  const mid = turf.along(line, len / 2, { units: 'kilometers' }).geometry.coordinates;
  const d = distKm(mid[0], mid[1]);
  if (d <= MAX_R) brRing[Math.floor(d)]++;
  return {
    type: 'Feature',
    properties: { name: f.properties.name || '', ref: f.properties.ref || '', fclass: f.properties.fclass, len_m: Math.round(len * 1000), d: round(d, 1) },
    geometry: { type: 'Point', coordinates: mid.map((v) => round(v)) },
  };
});
writeJSON('bridges.geojson', { type: 'FeatureCollection', features: brFeats });

// ---------------------------------------------------------------- 水系
log('rivers ...');
writeJSON('rivers.geojson', {
  type: 'FeatureCollection',
  features: riverRaw.map((f) => ({
    type: 'Feature',
    properties: f.properties.NAME ? { name: f.properties.NAME } : {},
    geometry: turf.truncate(turf.simplify(turf.feature(f.geometry), { tolerance: 0.0006 }), { precision: 4 }).geometry,
  })).filter((f) => f.properties.name || turf.length(f, { units: 'kilometers' }) > 0.3),
});
writeJSON('lakes.geojson', {
  type: 'FeatureCollection',
  features: lakeRaw.map((f) => ({
    type: 'Feature',
    properties: f.properties.NAME ? { name: f.properties.NAME } : {},
    geometry: turf.truncate(turf.simplify(turf.feature(f.geometry), { tolerance: 0.0003 }), { precision: 4 }).geometry,
  })),
});

// ---------------------------------------------------------------- 逐公里环带面积：积雪、多年冻土
// 以 0.005° 经纬网格采样震中 250 km 范围，每个格点按所在纬度计面积（km²），只统计栅格有效（那曲市境内）的格点
log('area rings ...');
const snowArea = ring(); const snowKnown = ring(); const permaArea = ring(); const permaKnown = ring();
{
  const STEP = 0.005; const dLat = MAX_R / 110.574 + 0.05; const dLon = MAX_R / (111.32 * Math.cos((EPI[1] + dLat) * RAD)) + 0.05;
  for (let lat = EPI[1] - dLat; lat <= EPI[1] + dLat; lat += STEP) {
    const cell = STEP * 111.32 * Math.cos(lat * RAD) * STEP * 110.574;
    for (let lon = EPI[0] - dLon; lon <= EPI[0] + dLon; lon += STEP) {
      const d = distKm(lon, lat); if (d > MAX_R) continue;
      const r = Math.floor(d);
      const s = snowAt(lon, lat); if (s !== null) { snowKnown[r] += cell; if (s === 1) snowArea[r] += cell; }
      const p = pfAt(lon, lat); if (p !== null) { permaKnown[r] += cell; if (p === 1) permaArea[r] += cell; }
    }
  }
}

// ---------------------------------------------------------------- 叠加图元数据
writeJSON('overlays.json', {
  aoi: AOI.map((v) => round(v, 4)),
  coordinates: [[AOI[0], AOI[3]], [AOI[2], AOI[3]], [AOI[2], AOI[1]], [AOI[0], AOI[1]]].map((p) => p.map((v) => round(v, 6))),
  permafrost: { permafrostClass: PERMA, class1ShareAOI: round(frac1(share.aoi), 4), class1ShareRivers: round(frac1(share.river), 4) },
  projectionCheckIoU: round(IOU, 4),
});

// ---------------------------------------------------------------- 逐公里累计暴露曲线
const cum = (arr, d = 1) => { const o = []; let s = 0; for (let i = 0; i <= MAX_R; i++) { s += arr[i]; o.push(round(s, d)); } return o; };
const roadKm = {}; for (const [k, v] of Object.entries(roadRing)) roadKm[k] = cum(v);
writeJSON('exposure_curve.json', {
  epicenter: EPI,
  note: '下标 i 表示震中距 < i+1 km 的累计值（1 km 环带）；积雪、冻土面积只统计那曲市境内（栅格有效区）',
  settlements: cum(setRing, 0),
  settlementsPermafrost: cum(setPermaRing, 0),
  bridges: cum(brRing, 0),
  roadKm,
  snowAreaKm2: cum(snowArea, 0),
  snowKnownAreaKm2: cum(snowKnown, 0),
  permaAreaKm2: cum(permaArea, 0),
  permaKnownAreaKm2: cum(permaKnown, 0),
});

// ---------------------------------------------------------------- 控制台汇总（写 README 用）
const at = (arr, r) => cum(arr)[r - 1];
const roadAt = (r, keys) => Object.entries(roadRing).filter(([k]) => !keys || keys.includes(k)).reduce((s, [, a]) => s + at(a, r), 0);
for (const r of [10, 25, 50, 100, MAX_R]) {
  const inR = setFeats.filter((f) => f.properties.d <= r);
  log(`≤${r} km: settlements ${inR.length} (perma ${inR.filter((f) => f.properties.pf === 1).length}, river<200m ${inR.filter((f) => f.properties.river < 200).length}, road>5km ${inR.filter((f) => f.properties.road > 5).length}) | roads ${roadAt(r).toFixed(0)} km (G+S ${roadAt(r, ['G', 'S']).toFixed(1)}) | bridges ${at(brRing, r)} | snow ${at(snowArea, r).toFixed(0)} / ${at(snowKnown, r).toFixed(0)} km² | perma ${at(permaArea, r).toFixed(0)} / ${at(permaKnown, r).toFixed(0)} km²`);
}
const firstSnow = snowArea.findIndex((v) => v > 0);
log(`snow check: settlements on snow ${setSnow} / ${setSnowKnown}, roads on snow ${roadSnowKm.toFixed(1)} / ${roadSnowKnownKm.toFixed(0)} km, nearest snow ring ${firstSnow}-${firstSnow + 1} km`);
log('settlements with pf data', setFeats.filter((f) => f.properties.pf !== null).length);
log('done');
