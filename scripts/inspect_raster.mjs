// 栅格元数据探查：node scripts/inspect_raster.mjs data/raw
import { fromFile } from 'geotiff';
const raw = process.argv[2] || 'data/raw';
for (const t of ['dem/DEM_30m.tif', 'permafrost/permafrost.tif', 'population/population_0.tif', 'population/chn_pop_2025_CN_1km_R2025A_UA_v1.tif']) {
  const tif = await fromFile(`${raw}/${t}`);
  const im = await tif.getImage();
  console.log('##', t, im.getWidth(), 'x', im.getHeight(), '| bbox', im.getBoundingBox().map((v) => v.toFixed(4)).join(','),
    '| res', im.getResolution().slice(0, 2).map((v) => v.toExponential(4)).join(','), '| bps', im.getBitsPerSample(),
    '| fmt', im.getSampleFormat(), '| nodata', im.getGDALNoData(), '| compression', im.fileDirectory.Compression,
    '| tiled', im.isTiled, '\n   geokeys', JSON.stringify(im.getGeoKeys()).slice(0, 220));
}
