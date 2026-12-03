// 数据预处理：把 data/raw/ 下从国家青藏高原科学数据中心（TPDC）下载的原始数据
// 清洗、裁剪、简化并计算派生指标，输出到 data/ 供网页直接读取。
// 用法：npm run fetch-data && npm run build-data
//
// 输出：
//   data/epicenter.geojson        震中（CENC 正式测定参数）
//   data/settlements.geojson      居民点 + 派生属性（震中距/高程/坡度/冻土/所在格网人口/距最近道路）
//   data/roads.geojson            震区交通路网（按路线编号首字母分级）
//   data/bridges.geojson          桥梁（OSM 道路中 bridge=T 的路段中点）
//   data/rivers.geojson           河流水系（线，拓扑简化）
//   data/lakes.geojson            湖泊/水面（面，拓扑简化）
//   data/pop_grid.geojson         人口密度格网（0.05°，人/km²；含“无人口数据”格）
//   data/naqu_boundary.geojson    那曲市界（随 TPDC 人口数据集发布，仅作位置示意）
//   data/permafrost.png + .json   冻土分布（Albers → Web Mercator 重采样后的叠加图）
//   data/exposure_curve.json      以震中为圆心 1–250 km 逐公里累计暴露量
//   data/tiles/terrain/{z}/{x}/{y}.jpg  由 30 m DEM 生成的晕渲 + 分层设色底图瓦片（z7–z11）

import fs from 'node:fs';
import path from 'node:path';
import * as shapefile from 'shapefile';
import { fromFile } from 'geotiff';
import { PNG } from 'pngjs';
import jpeg from 'jpeg-js';
import * as turf from '@turf/turf';

const RAW = 'data/raw';
const OUT = 'data';
const EPI = [93.79, 32.40]; // 中国地震台网中心（CENC）正式测定：32.40°N, 93.79°E
const MAX_R = 250; // 逐公里统计的最大半径（km）
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);
const round = (v, d = 5) => Math.round(v * 10 ** d) / 10 ** d;
const writeJSON = (name, obj) => {
  fs.writeFileSync(path.join(OUT, name), JSON.stringify(obj));
  log('wrote', name, (fs.statSync(path.join(OUT, name)).size / 1024).toFixed(0), 'KB');
};
const distKm = (lon, lat) => turf.distance(EPI, [lon, lat], { units: 'kilometers' });

async function readShp(rel, { encoding = 'gbk', dbf = true } = {}) {
  const shp = `${RAW}/${rel}.shp`;
  const src = dbf
    ? await shapefile.open(shp, `${RAW}/${rel}.dbf`, { encoding })
    : await shapefile.open(shp, null); // null = 不读 dbf（默认会自动去找同名 dbf）
  const feats = [];
  for (;;) {
    const r = await src.read();
    if (r.done) break;
    if (r.value.geometry) feats.push(r.value);
  }
  return feats;
}

// ---------------------------------------------------------------- DEM
log('reading DEM (30 m) ...');
const demImg = await (await fromFile(`${RAW}/dem/DEM_30m.tif`)).getImage();
const [DOX, DOY] = demImg.getOrigin();
const DRES = demImg.getResolution()[0];
const DEM_ND = demImg.getGDALNoData() ?? -32768;
const [dem0] = await demImg.readRasters();
const AOI = demImg.getBoundingBox(); // [w, s, e, n]
log('DEM', demImg.getWidth(), 'x', demImg.getHeight(), 'AOI', AOI.map((v) => v.toFixed(4)).join(','));

// 金字塔：每级 2×2 均值（忽略 NoData），用于不同缩放级别的晕渲，避免降采样走样
const levels = [{ data: dem0, w: demImg.getWidth(), h: demImg.getHeight(), res: DRES }];
for (let k = 1; k <= 5; k++) {
  const s = levels[k - 1];
  const w = Math.ceil(s.w / 2); const h = Math.ceil(s.h / 2);
  const out = new Int16Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0; let n = 0;
      for (let dy = 0; dy < 2; dy++) {
        const yy = 2 * y + dy; if (yy >= s.h) continue;
        for (let dx = 0; dx < 2; dx++) {
          const xx = 2 * x + dx; if (xx >= s.w) continue;
          const v = s.data[yy * s.w + xx];
          if (v !== DEM_ND) { sum += v; n++; }
        }
      }
      out[y * w + x] = n ? Math.round(sum / n) : DEM_ND;
    }
  }
  levels.push({ data: out, w, h, res: s.res * 2 });
}
log('DEM pyramid built');

function demAt(L, lon, lat) { // 最近邻取值
  const x = Math.floor((lon - DOX) / L.res); const y = Math.floor((DOY - lat) / L.res);
  if (x < 0 || y < 0 || x >= L.w || y >= L.h) return null;
  const v = L.data[y * L.w + x];
  return v === DEM_ND ? null : v;
}

// Horn 法坡度（度），按纬度换算经纬度格网的米制间距
function slopeAt(L, lon, lat) {
  const x = Math.floor((lon - DOX) / L.res); const y = Math.floor((DOY - lat) / L.res);
  if (x < 1 || y < 1 || x >= L.w - 1 || y >= L.h - 1) return null;
  const c = L.data[y * L.w + x]; if (c === DEM_ND) return null;
  const g = (dx, dy) => { const v = L.data[(y + dy) * L.w + x + dx]; return v === DEM_ND ? c : v; };
  const latc = DOY - (y + 0.5) * L.res;
  const mx = L.res * 111320 * Math.cos((latc * Math.PI) / 180); const my = L.res * 110574;
  const dzdx = ((g(1, -1) + 2 * g(1, 0) + g(1, 1)) - (g(-1, -1) + 2 * g(-1, 0) + g(-1, 1))) / (8 * mx);
  const dzdy = ((g(-1, 1) + 2 * g(0, 1) + g(1, 1)) - (g(-1, -1) + 2 * g(0, -1) + g(1, -1))) / (8 * my);
  return (Math.atan(Math.hypot(dzdx, dzdy)) * 180) / Math.PI;
}

// ---------------------------------------------------------------- 晕渲 + 分层设色瓦片
function hillshade(L, zf) {
  const { data, w, h, res } = L;
  const out = new Uint8Array(w * h); // 0 = NoData，1..255 = 光照强度
  const zen = (45 * Math.PI) / 180; const az = ((360 - 315 + 90) % 360) * (Math.PI / 180);
  for (let y = 0; y < h; y++) {
    const lat = DOY - (y + 0.5) * res;
    const mx = res * 111320 * Math.cos((lat * Math.PI) / 180); const my = res * 110574;
    for (let x = 0; x < w; x++) {
      const c = data[y * w + x];
      if (c === DEM_ND) continue;
      const g = (dx, dy) => {
        const xx = Math.min(w - 1, Math.max(0, x + dx)); const yy = Math.min(h - 1, Math.max(0, y + dy));
        const v = data[yy * w + xx]; return v === DEM_ND ? c : v;
      };
      const dzdx = ((g(1, -1) + 2 * g(1, 0) + g(1, 1)) - (g(-1, -1) + 2 * g(-1, 0) + g(-1, 1))) / (8 * mx);
      const dzdy = ((g(-1, 1) + 2 * g(0, 1) + g(1, 1)) - (g(-1, -1) + 2 * g(0, -1) + g(1, -1))) / (8 * my);
      const slope = Math.atan(zf * Math.hypot(dzdx, dzdy));
      const aspect = Math.atan2(dzdy, -dzdx);
      const hs = Math.cos(zen) * Math.cos(slope) + Math.sin(zen) * Math.sin(slope) * Math.cos(az - aspect);
      out[y * w + x] = Math.max(1, Math.min(255, Math.round(hs * 255)));
    }
  }
  return out;
}

// 低饱和分层设色（3800 → 6200 m），保证“图底分离”：底图退后，专题要素突出
const TINT = [[3800, [226, 230, 214]], [4300, [234, 234, 219]], [4700, [238, 233, 220]],
  [5100, [233, 225, 213]], [5500, [228, 222, 214]], [5900, [240, 240, 238]], [6300, [250, 250, 250]]];
function tint(e) {
  if (e <= TINT[0][0]) return TINT[0][1];
  for (let i = 1; i < TINT.length; i++) {
    if (e <= TINT[i][0]) {
      const [e0, c0] = TINT[i - 1]; const [e1, c1] = TINT[i]; const t = (e - e0) / (e1 - e0);
      return c0.map((v, j) => v + (c1[j] - v) * t);
    }
  }
  return TINT[TINT.length - 1][1];
}
const BG = [222, 220, 214]; // 与页面 background 图层同色，研究区外像元填此色

function sampleBilinear(arr, L, lon, lat, nd) {
  const fx = (lon - DOX) / L.res - 0.5; const fy = (DOY - lat) / L.res - 0.5;
  const x0 = Math.floor(fx); const y0 = Math.floor(fy);
  if (x0 < 0 || y0 < 0 || x0 + 1 >= L.w || y0 + 1 >= L.h) return null;
  const tx = fx - x0; const ty = fy - y0;
  let s = 0; let ws = 0;
  for (const [dx, dy, wt] of [[0, 0, (1 - tx) * (1 - ty)], [1, 0, tx * (1 - ty)], [0, 1, (1 - tx) * ty], [1, 1, tx * ty]]) {
    const v = arr[(y0 + dy) * L.w + x0 + dx];
    if (v !== nd) { s += v * wt; ws += wt; }
  }
  return ws > 0.5 ? s / ws : null;
}

const lon2x = (lon, z) => ((lon + 180) / 360) * 2 ** z;
const lat2y = (lat, z) => ((1 - Math.log(Math.tan((lat * Math.PI) / 180) + 1 / Math.cos((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** z;
const px2lon = (px, z) => (px / (256 * 2 ** z)) * 360 - 180;
const px2lat = (py, z) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * py) / (256 * 2 ** z)))) * 180) / Math.PI;

const ZOOM_LEVEL = { 7: 5, 8: 4, 9: 3, 10: 2, 11: 1 }; // 缩放级别 → DEM 金字塔层（像元尺寸≈瓦片像素尺寸）
const tileDir = path.join(OUT, 'tiles', 'terrain');
fs.rmSync(tileDir, { recursive: true, force: true });
let tileCount = 0; let tileBytes = 0; let emptyTiles = 0;
for (const [zs, k] of Object.entries(ZOOM_LEVEL)) {
  const z = Number(zs); const L = levels[k];
  const hs = hillshade(L, k >= 3 ? 1.6 : 1.2);
  const tx0 = Math.floor(lon2x(AOI[0], z)); const tx1 = Math.floor(lon2x(AOI[2], z));
  const ty0 = Math.floor(lat2y(AOI[3], z)); const ty1 = Math.floor(lat2y(AOI[1], z));
  for (let tx = tx0; tx <= tx1; tx++) {
    for (let ty = ty0; ty <= ty1; ty++) {
      const buf = Buffer.alloc(256 * 256 * 4); let any = false;
      for (let py = 0; py < 256; py++) {
        const lat = px2lat(ty * 256 + py + 0.5, z);
        for (let px = 0; px < 256; px++) {
          const lon = px2lon(tx * 256 + px + 0.5, z);
          const i = (py * 256 + px) * 4;
          const e = sampleBilinear(L.data, L, lon, lat, DEM_ND);
          const s = e === null ? null : sampleBilinear(hs, L, lon, lat, 0);
          let rgb = BG;
          if (e !== null && s !== null) {
            any = true;
            const light = s / 255; // 平地≈0.707
            const f = Math.min(1.12, Math.max(0.42, 0.3 + 0.98 * light));
            rgb = tint(e).map((v) => Math.min(255, v * f));
          }
          buf[i] = rgb[0]; buf[i + 1] = rgb[1]; buf[i + 2] = rgb[2]; buf[i + 3] = 255;
        }
      }
      // 全是研究区外的瓦片也写出（纯背景色，体积极小），否则前端在 bounds 内请求会 404、Console 出红字
      if (!any) emptyTiles++;
      const dir = path.join(tileDir, String(z), String(tx));
      fs.mkdirSync(dir, { recursive: true });
      const jpg = jpeg.encode({ data: buf, width: 256, height: 256 }, 82).data;
      fs.writeFileSync(path.join(dir, `${ty}.jpg`), jpg);
      tileCount++; tileBytes += jpg.length;
    }
  }
  log(`terrain tiles z${z} done (level ${k}, ${L.w}x${L.h})`);
}
log('terrain tiles total', tileCount, `(${emptyTiles} outside AOI)`, (tileBytes / 1048576).toFixed(1), 'MB');

// ---------------------------------------------------------------- 冻土（Albers 等积圆锥 → Web Mercator）
log('permafrost ...');
const pfImg = await (await fromFile(`${RAW}/permafrost/permafrost.tif`)).getImage();
const gk = pfImg.getGeoKeys();
const [POX, POY] = pfImg.getOrigin();
const PRES = pfImg.getResolution()[0];
const PW = pfImg.getWidth(); const PH = pfImg.getHeight();
const [pf] = await pfImg.readRasters();
const albers = (() => { // Snyder (1987) 椭球 Albers 正算，参数取自 GeoTIFF GeoKeys
  const a = gk.GeogSemiMajorAxisGeoKey || 6378137; const f = 1 / (gk.GeogInvFlatteningGeoKey || 298.257223563);
  const e2 = 2 * f - f * f; const e = Math.sqrt(e2); const rad = Math.PI / 180;
  const q = (p) => { const s = Math.sin(p); return (1 - e2) * (s / (1 - e2 * s * s) - (1 / (2 * e)) * Math.log((1 - e * s) / (1 + e * s))); };
  const m = (p) => Math.cos(p) / Math.sqrt(1 - e2 * Math.sin(p) ** 2);
  const p1 = gk.ProjStdParallel1GeoKey * rad; const p2 = gk.ProjStdParallel2GeoKey * rad;
  const p0 = gk.ProjNatOriginLatGeoKey * rad; const l0 = gk.ProjNatOriginLongGeoKey * rad;
  const n = (m(p1) ** 2 - m(p2) ** 2) / (q(p2) - q(p1)); const C = m(p1) ** 2 + n * q(p1);
  const rho0 = (a * Math.sqrt(C - n * q(p0))) / n;
  return (lon, lat) => {
    const rho = (a * Math.sqrt(C - n * q(lat * rad))) / n; const th = n * (lon * rad - l0);
    return [rho * Math.sin(th) + (gk.ProjFalseEastingGeoKey || 0), rho0 - rho * Math.cos(th) + (gk.ProjFalseNorthingGeoKey || 0)];
  };
})();
const pfAt = (lon, lat) => {
  const [x, y] = albers(lon, lat);
  const c = Math.floor((x - POX) / PRES); const r = Math.floor((POY - y) / PRES);
  if (c < 0 || r < 0 || c >= PW || r >= PH) return null;
  const v = pf[r * PW + c];
  return v === 0 || v === 1 ? v : null;
};
// 判别哪一类为多年冻土：多年冻土应分布在更高海拔（与 TTOP 模型物理意义一致）
const elevByClass = { 0: [0, 0], 1: [0, 0] };
{
  const L = levels[3];
  for (let y = 0; y < L.h; y += 2) {
    for (let x = 0; x < L.w; x += 2) {
      const e = L.data[y * L.w + x]; if (e === DEM_ND) continue;
      const v = pfAt(DOX + (x + 0.5) * L.res, DOY - (y + 0.5) * L.res);
      if (v === null) continue;
      elevByClass[v][0] += e; elevByClass[v][1]++;
    }
  }
}
const meanE = (v) => elevByClass[v][0] / elevByClass[v][1];
const PERMA = meanE(1) > meanE(0) ? 1 : 0;
log(`permafrost class check: class0 mean ${meanE(0).toFixed(0)} m (n=${elevByClass[0][1]}), class1 mean ${meanE(1).toFixed(0)} m (n=${elevByClass[1][1]}) → permafrost = ${PERMA}`);
{
  const z = 12; // 以 z12 像素网格（≈32 m）为参考，按 Mercator 等间距重采样
  const X0 = lon2x(AOI[0], z) * 256; const X1 = lon2x(AOI[2], z) * 256;
  const Y0 = lat2y(AOI[3], z) * 256; const Y1 = lat2y(AOI[1], z) * 256;
  const W = 1100; const H = Math.round((W * (Y1 - Y0)) / (X1 - X0));
  const png = new PNG({ width: W, height: H });
  for (let j = 0; j < H; j++) {
    const lat = px2lat(Y0 + ((j + 0.5) / H) * (Y1 - Y0), z);
    for (let i = 0; i < W; i++) {
      const lon = px2lon(X0 + ((i + 0.5) / W) * (X1 - X0), z);
      const o = (j * W + i) * 4;
      const v = demAt(levels[2], lon, lat) === null ? null : pfAt(lon, lat);
      if (v === PERMA) { png.data[o] = 49; png.data[o + 1] = 104; png.data[o + 2] = 142; png.data[o + 3] = 255; }
      else { png.data[o + 3] = 0; }
    }
  }
  fs.writeFileSync(path.join(OUT, 'permafrost.png'), PNG.sync.write(png));
  writeJSON('permafrost.json', {
    coordinates: [[AOI[0], AOI[3]], [AOI[2], AOI[3]], [AOI[2], AOI[1]], [AOI[0], AOI[1]]],
    permafrostClass: PERMA,
    meanElevation: { class0: Math.round(meanE(0)), class1: Math.round(meanE(1)) },
  });
}

// ---------------------------------------------------------------- 人口（LandScan，TPDC 裁剪至那曲市）
log('population ...');
const popImg = await (await fromFile(`${RAW}/population/population_0.tif`)).getImage();
const [QOX, QOY] = popImg.getOrigin(); const QRES = popImg.getResolution()[0];
const POP_ND = popImg.getGDALNoData();
const qx0 = Math.floor((AOI[0] - QOX) / QRES); const qx1 = Math.min(popImg.getWidth(), Math.ceil((AOI[2] - QOX) / QRES));
const qy0 = Math.floor((QOY - AOI[3]) / QRES); const qy1 = Math.min(popImg.getHeight(), Math.ceil((QOY - AOI[1]) / QRES));
const [popWin] = await popImg.readRasters({ window: [qx0, qy0, qx1, qy1] });
const QW = qx1 - qx0; const QH = qy1 - qy0;
const popAt = (lon, lat) => {
  const c = Math.floor((lon - QOX) / QRES) - qx0; const r = Math.floor((QOY - lat) / QRES) - qy0;
  if (c < 0 || r < 0 || c >= QW || r >= QH) return null;
  const v = popWin[r * QW + c];
  return v === POP_ND || v < 0 ? null : v;
};
const popRing = new Float64Array(MAX_R + 1);
const AGG = 6; // 6×6 个 30″ 像元 → 0.05° 格网
const gridFeats = [];
let popTotal = 0; let popCells = 0;
for (let gy = 0; gy < QH; gy += AGG) {
  for (let gx = 0; gx < QW; gx += AGG) {
    let pop = 0; let area = 0; let validCells = 0; let aoiCells = 0;
    for (let y = gy; y < Math.min(QH, gy + AGG); y++) {
      for (let x = gx; x < Math.min(QW, gx + AGG); x++) {
        const lon = QOX + (qx0 + x + 0.5) * QRES; const lat = QOY - (qy0 + y + 0.5) * QRES;
        if (demAt(levels[3], lon, lat) === null) continue; // 研究区（DEM 覆盖范围）之外不统计
        aoiCells++;
        const v = popWin[y * QW + x];
        if (v === POP_ND || v < 0) continue; // NoData（那曲市界外）≠ 0 人
        validCells++;
        const a = QRES * 111.32 * Math.cos((lat * Math.PI) / 180) * QRES * 110.574;
        area += a; pop += v; popTotal += v; if (v > 0) popCells++;
        const d = distKm(lon, lat);
        if (d <= MAX_R) popRing[Math.floor(d)] += v;
      }
    }
    if (!aoiCells) continue;
    const w = QOX + (qx0 + gx) * QRES; const n = QOY - (qy0 + gy) * QRES;
    const e = w + Math.min(AGG, QW - gx) * QRES; const s = n - Math.min(AGG, QH - gy) * QRES;
    const ring = [[w, s], [e, s], [e, n], [w, n], [w, s]].map(([a, b]) => [round(a, 4), round(b, 4)]);
    if (validCells === 0) {
      gridFeats.push({ type: 'Feature', properties: { nd: 1 }, geometry: { type: 'Polygon', coordinates: [ring] } });
    } else if (pop > 0) {
      gridFeats.push({
        type: 'Feature',
        properties: { pop: Math.round(pop), area: round(area, 1), dens: round(pop / area, 2) },
        geometry: { type: 'Polygon', coordinates: [ring] },
      });
    }
  }
}
writeJSON('pop_grid.geojson', { type: 'FeatureCollection', features: gridFeats });
const densities = gridFeats.filter((f) => !f.properties.nd).map((f) => f.properties.dens).sort((a, b) => a - b);
const qtl = (p) => densities[Math.min(densities.length - 1, Math.floor(p * densities.length))];
log(`population total in AOI (Naqu part) = ${Math.round(popTotal)}, non-zero 1km cells = ${popCells}, grid cells = ${densities.length}`);
log('density quantiles', [0.1, 0.25, 0.5, 0.75, 0.9, 0.95, 0.99, 1].map((p) => `${p}:${qtl(p)}`).join(' '));

// ---------------------------------------------------------------- 震中
const epiFeat = (await readShp('epicenter/epicenter'))[0];
log('epicenter from shp', epiFeat.geometry.coordinates);
writeJSON('epicenter.geojson', {
  type: 'FeatureCollection',
  features: [{
    type: 'Feature',
    properties: { mag: 7.0, depth_km: 10, time: '2026-10-22 22:33（北京时间）', place: '西藏那曲市巴青县', source: '中国地震台网中心（CENC）正式测定' },
    geometry: { type: 'Point', coordinates: epiFeat.geometry.coordinates.map((v) => round(v, 4)) },
  }],
});

// ---------------------------------------------------------------- 道路（震区交通路网）
log('roads ...');
const CLS = { G: '国道', S: '省道', X: '县道', Y: '乡道', C: '村道' };
const roadsRaw = await readShp('roads/roads');
const roadFeats = [];
const roadRing = {}; // cls → Float64Array(km)
const segs = []; // 用于最近道路距离
for (const f of roadsRaw) {
  const rn = (f.properties.RN || '').trim(); const name = (f.properties.NAME || '').trim();
  const cls = CLS[rn[0]] ? rn[0] : 'O';
  roadRing[cls] ??= new Float64Array(MAX_R + 1);
  const lines = f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.coordinates;
  let len = 0;
  for (const line of lines) {
    for (let i = 1; i < line.length; i++) {
      const [a, b] = [line[i - 1], line[i]];
      const l = turf.distance(a, b, { units: 'kilometers' });
      len += l; segs.push([a, b]);
      const n = Math.max(1, Math.ceil(l / 0.1)); // 每 100 m 一段，按段中点震中距归入 1 km 环
      for (let j = 0; j < n; j++) {
        const t = (j + 0.5) / n;
        const d = distKm(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t);
        if (d <= MAX_R) roadRing[cls][Math.floor(d)] += l / n;
      }
    }
  }
  const simp = turf.truncate(turf.simplify(turf.feature(f.geometry), { tolerance: 0.0002, highQuality: true }), { precision: 5 });
  roadFeats.push({ type: 'Feature', properties: { rn, name, cls, len: round(len, 2) }, geometry: simp.geometry });
}
writeJSON('roads.geojson', { type: 'FeatureCollection', features: roadFeats });

// 最近道路距离：0.05° 桶索引 + 局部等距投影点到线段距离
const BK = 0.05; const buckets = new Map();
const bkey = (i, j) => `${i},${j}`;
segs.forEach((s, idx) => {
  const i0 = Math.floor(Math.min(s[0][0], s[1][0]) / BK); const i1 = Math.floor(Math.max(s[0][0], s[1][0]) / BK);
  const j0 = Math.floor(Math.min(s[0][1], s[1][1]) / BK); const j1 = Math.floor(Math.max(s[0][1], s[1][1]) / BK);
  for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
    const k = bkey(i, j); if (!buckets.has(k)) buckets.set(k, []); buckets.get(k).push(idx);
  }
});
function nearestRoadKm(lon, lat) {
  const kx = 111.32 * Math.cos((lat * Math.PI) / 180); const ky = 110.574;
  const ci = Math.floor(lon / BK); const cj = Math.floor(lat / BK);
  let best = Infinity;
  for (let r = 0; r < 60; r++) {
    for (let i = ci - r; i <= ci + r; i++) for (let j = cj - r; j <= cj + r; j++) {
      if (Math.max(Math.abs(i - ci), Math.abs(j - cj)) !== r) continue;
      for (const idx of buckets.get(bkey(i, j)) || []) {
        const [a, b] = segs[idx];
        const ax = (a[0] - lon) * kx; const ay = (a[1] - lat) * ky; const bx = (b[0] - lon) * kx; const by = (b[1] - lat) * ky;
        const dx = bx - ax; const dy = by - ay; const L2 = dx * dx + dy * dy;
        const t = L2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L2)) : 0;
        best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
      }
    }
    if (best < (r * BK) * Math.min(kx, ky)) break;
  }
  return best;
}

// ---------------------------------------------------------------- 居民点
log('settlements ...');
const setRaw = await readShp('settlements/settlements');
const setRing = new Float64Array(MAX_R + 1);
const setFeats = setRaw.map((f, i) => {
  const [lon, lat] = f.geometry.coordinates;
  const d = distKm(lon, lat);
  if (d <= MAX_R) setRing[Math.floor(d)]++;
  const elev = demAt(levels[0], lon, lat); const slope = slopeAt(levels[0], lon, lat);
  const pfc = pfAt(lon, lat); const pop = popAt(lon, lat);
  return {
    type: 'Feature',
    properties: {
      id: i + 1,
      d: round(d, 1),
      elev: elev,
      slope: slope === null ? null : round(slope, 1),
      pf: pfc === null ? null : (pfc === PERMA ? 1 : 0),
      pop: pop === null ? null : pop,
      road: round(nearestRoadKm(lon, lat), 2),
    },
    geometry: { type: 'Point', coordinates: [round(lon), round(lat)] },
  };
});
writeJSON('settlements.geojson', { type: 'FeatureCollection', features: setFeats });

// ---------------------------------------------------------------- 桥梁（OSM，经 TPDC 整理发布）
log('bridges ...');
const brRaw = await readShp('transport/bridge', { encoding: 'utf-8' });
const brRing = new Float64Array(MAX_R + 1);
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
const rv = await readShp('rivers/rivers_0');
writeJSON('rivers.geojson', {
  type: 'FeatureCollection',
  features: rv.map((f) => {
    const g = turf.truncate(turf.simplify(turf.feature(f.geometry), { tolerance: 0.0006 }), { precision: 4 }).geometry;
    return { type: 'Feature', properties: f.properties.NAME ? { name: f.properties.NAME } : {}, geometry: g };
  }).filter((f) => turf.length(f, { units: 'kilometers' }) > 0.3 || f.properties.name),
});
const lk = await readShp('rivers/rivers_1');
writeJSON('lakes.geojson', {
  type: 'FeatureCollection',
  features: lk.map((f) => ({
    type: 'Feature',
    properties: f.properties.NAME ? { name: f.properties.NAME } : {},
    geometry: turf.truncate(turf.simplify(turf.feature(f.geometry), { tolerance: 0.0003 }), { precision: 4 }).geometry,
  })),
});

// ---------------------------------------------------------------- 那曲市界
const bd = await readShp('population/population_1', { dbf: false });
writeJSON('naqu_boundary.geojson', {
  type: 'FeatureCollection',
  features: bd.map((f) => ({
    type: 'Feature', properties: { name: '那曲市' },
    geometry: turf.truncate(turf.simplify(turf.feature(f.geometry), { tolerance: 0.002 }), { precision: 4 }).geometry,
  })),
});

// ---------------------------------------------------------------- 逐公里累计暴露曲线
const cum = (arr) => { const o = []; let s = 0; for (let i = 0; i <= MAX_R; i++) { s += arr[i]; o.push(s); } return o; };
const roadCum = {}; for (const [k, v] of Object.entries(roadRing)) roadCum[k] = cum(v).map((x) => round(x, 1));
writeJSON('exposure_curve.json', {
  epicenter: EPI,
  note: '下标 i 表示震中距 ≤ i+1 km 的累计值（按 1 km 环带统计）；人口仅含那曲市境内（LandScan 栅格 NoData 区不计）',
  pop: cum(popRing).map((x) => Math.round(x)),
  settlements: cum(setRing),
  bridges: cum(brRing),
  roadKm: roadCum,
});

// 汇总到控制台（写 README / 作业正文用）
const within = (arr, r) => cum(arr)[r - 1];
for (const r of [10, 25, 50, 100]) {
  log(`≤${r} km: pop ${Math.round(within(popRing, r))}, settlements ${within(setRing, r)}, bridges ${within(brRing, r)}, roads ${Object.values(roadRing).reduce((s, a) => s + within(a, r), 0).toFixed(0)} km`);
}
const sl = setFeats.map((f) => f.properties.slope).filter((v) => v !== null);
log('settlement slope ≥25°:', sl.filter((v) => v >= 25).length, '/', sl.length,
  '; on permafrost:', setFeats.filter((f) => f.properties.pf === 1).length,
  '; elev range', Math.min(...setFeats.map((f) => f.properties.elev ?? 9999)), '-', Math.max(...setFeats.map((f) => f.properties.elev ?? 0)));
log('done');
