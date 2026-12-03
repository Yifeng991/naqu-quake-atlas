// 数据探查脚本：打印各 shapefile 的要素数、几何类型、范围、字段示例，以及栅格元数据
// 用法：node scripts/inspect.mjs data/raw
import * as shapefile from 'shapefile';
import { fromFile } from 'geotiff';
import fs from 'node:fs';

const raw = process.argv[2] || 'data/raw';
const shps = process.argv[3] ? process.argv[3].split(',') : [
  'epicenter/epicenter', 'settlements/settlements', 'roads/roads', 'rivers/rivers_0', 'rivers/rivers_1',
  'population/population_1', 'transport/roads', 'transport/bridge', 'transport/traffic_point',
  'transport/traffic_polygon', 'transport/transport',
];

function encodingOf(s) {
  const cpg = `${raw}/${s}.cpg`;
  return fs.existsSync(cpg) ? fs.readFileSync(cpg, 'utf8').trim().toLowerCase() : 'gbk';
}

// population_1.dbf（那曲市边界）的表头不规范，shapefile 库会异步抛错，只读几何
const NO_DBF = ['population/population_1'];

async function openShp(s) {
  if (NO_DBF.includes(s)) return shapefile.open(`${raw}/${s}.shp`);
  return shapefile.open(`${raw}/${s}.shp`, `${raw}/${s}.dbf`, { encoding: encodingOf(s) });
}

for (const s of shps) {
  const src = await openShp(s);
  let n = 0; let first = null; const types = new Set(); let bbox = [180, 90, -180, -90];
  const keyCount = {};
  for (;;) {
    const r = await src.read();
    if (r.done) break;
    n++;
    if (!first) first = r.value.properties;
    for (const [k, v] of Object.entries(r.value.properties || {})) {
      if (v !== null && v !== '' && v !== 0) keyCount[k] = (keyCount[k] || 0) + 1;
    }
    types.add(r.value.geometry?.type);
    const walk = (c) => (typeof c[0] === 'number'
      ? (bbox = [Math.min(bbox[0], c[0]), Math.min(bbox[1], c[1]), Math.max(bbox[2], c[0]), Math.max(bbox[3], c[1])])
      : c.forEach(walk));
    if (r.value.geometry) walk(r.value.geometry.coordinates);
  }
  console.log('##', s, n, [...types].join(','), bbox.map((v) => v.toFixed(3)).join(','));
  console.log('   first:', JSON.stringify(first).slice(0, 300));
  console.log('   non-empty field counts:', JSON.stringify(keyCount).slice(0, 300));
}

if (!process.argv[3]) {
  for (const t of ['dem/DEM_30m.tif', 'permafrost/permafrost.tif', 'population/population_0.tif',
    'population/chn_pop_2025_CN_1km_R2025A_UA_v1.tif']) {
    const tif = await fromFile(`${raw}/${t}`);
    const im = await tif.getImage();
    console.log('##', t, im.getWidth(), im.getHeight(),
      'bbox', im.getBoundingBox().map((v) => v.toFixed(4)).join(','),
      'res', im.getResolution().map((v) => v.toExponential(3)).join(','),
      'bps', im.getBitsPerSample(), 'fmt', im.getSampleFormat(), 'nodata', im.getGDALNoData(),
      'geokeys', JSON.stringify(im.getGeoKeys()).slice(0, 160));
  }
}
