// 那曲巴青 M7.0 地震震区承灾体暴露交互图集 —— 主程序
// 技术栈：MapLibre GL JS 4.7（本地 vendor）+ 原生 JS/SVG；全部数据来自 ./data/（见 data/README.md）
import { makeChart, SERIES } from './chart.js';

const CONFIG = {
  author: '易峰（2026W8017110008 · 中国科学院大学）',
  repo: 'https://github.com/blessaa/naqu-quake-atlas',
};

const EPI = [93.79, 32.4];
const AOI = [91.8249, 31.6788, 96.0485, 33.8254]; // 研究区 = TPDC 震区 DEM 覆盖范围
const MAX_KM = 250;
const REF_RINGS = [10, 25, 50, 100, 150];
const BASE = new URL('./', location.href).href; // GitHub Pages 子路径下也能正确拼接相对路径

// 人口密度分级：长尾分布（中位数 1.15、P90 9.7、最大 576 人/km²）→ 1-2.5-5 对数式断点，7 级
const DENS_BREAKS = [0.25, 1, 2.5, 5, 10, 25];
const DENS_COLORS = ['#fef0d9', '#fdd49e', '#fdbb84', '#fc8d59', '#ef6548', '#d7301f', '#990000']; // ColorBrewer OrRd
const ROAD_CLASSES = [
  { k: 'G', name: '国道', w: 2.6 }, { k: 'S', name: '省道', w: 2.1 }, { k: 'X', name: '县道', w: 1.5 },
  { k: 'Y', name: '乡道', w: 1.1 }, { k: 'C', name: '村道', w: 0.9 }, { k: 'O', name: '其他道路', w: 0.6 },
];
const COLORS = {
  in: '#1d3557', out: '#8d99ae', road: '#5b4636', river: '#5f93bf', lake: '#a8c6df',
  perma: '#31688e', accent: '#b2182b', boundary: '#6f6f6f', bridge: '#111111',
};
const FILTERS = {
  all: null,
  steep: ['>=', ['coalesce', ['get', 'slope'], -1], 25],
  perma: ['==', ['coalesce', ['get', 'pf'], -1], 1],
  remote: ['>', ['get', 'road'], 5],
};

const $ = (s) => document.querySelector(s);
const fmt = (v, d = 0) => (v === null || v === undefined ? '—' : Number(v).toLocaleString('zh-CN', { maximumFractionDigits: d, minimumFractionDigits: d }));
const isMobile = () => window.matchMedia('(max-width: 768px)').matches;

// 大地线圆（球面目的点公式）
function geoCircle([lon, lat], km, n = 180) {
  const R = 6371.0088; const d = km / R; const r = Math.PI / 180;
  const la1 = lat * r; const lo1 = lon * r; const pts = [];
  for (let i = 0; i <= n; i++) {
    const b = (2 * Math.PI * i) / n;
    const la2 = Math.asin(Math.sin(la1) * Math.cos(d) + Math.cos(la1) * Math.sin(d) * Math.cos(b));
    const lo2 = lo1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(la1), Math.cos(d) - Math.sin(la1) * Math.sin(la2));
    pts.push([lo2 / r, la2 / r]);
  }
  return pts;
}
const ringFeature = (km) => ({ type: 'Feature', properties: { km }, geometry: { type: 'LineString', coordinates: geoCircle(EPI, km) } });

async function getJSON(name) {
  const res = await fetch(`${BASE}data/${name}`);
  if (!res.ok) throw new Error(`${name} 加载失败（HTTP ${res.status}）`);
  return res.json();
}

// ------------------------------------------------------------------ 状态
const state = { R: 50, filter: 'all' };
let settlements; let curve; let chart; let map; let dynLabel;

// ------------------------------------------------------------------ 统计面板
function roadAt(i, keys) {
  return Object.entries(curve.roadKm).filter(([k]) => !keys || keys.includes(k)).reduce((s, [, a]) => s + a[i], 0);
}

function renderStats() {
  const R = state.R; const i = R - 1;
  const inR = settlements.features.filter((f) => f.properties.d <= R);
  const perma = inR.filter((f) => f.properties.pf === 1).length;
  const steep = inR.filter((f) => (f.properties.slope ?? 0) >= 25).length;
  const items = [
    ['居民点', `${fmt(inR.length)}<small>处</small>`, COLORS.in],
    ['人口（那曲境内）', `${fmt(curve.pop[i])}<small>人</small>`, SERIES[0].color],
    ['道路里程', `${fmt(roadAt(i))}<small>km</small>`, SERIES[2].color],
    ['桥梁', `${fmt(curve.bridges[i])}<small>座</small>`, SERIES[3].color],
    ['其中国道+省道', `${fmt(roadAt(i, ['G', 'S']))}<small>km</small>`, COLORS.road],
    ['居民点：冻土 / 陡坡', `${fmt(perma)}<small>/</small>${fmt(steep)}<small>处</small>`, COLORS.perma],
  ];
  $('#stats').innerHTML = items.map(([k, v, c]) => `<div style="border-left-color:${c}"><dt>${k}</dt><dd>${v}</dd></div>`).join('');
  $('#radiusOut').textContent = `${R} km`;
  document.querySelectorAll('.presets button').forEach((b) => b.classList.toggle('on', Number(b.dataset.r) === R));
}

function renderBandTable() {
  const bands = [[0, 10], [10, 25], [25, 50], [50, 100], [100, 150], [150, MAX_KM]];
  const at = (arr, km) => (km <= 0 ? 0 : arr[km - 1]);
  const roadArr = curve.pop.map((_, i) => roadAt(i));
  const setIn = (a, b) => settlements.features.filter((f) => f.properties.d > a && f.properties.d <= b).length;
  const rows = bands.map(([a, b]) => {
    const inside = state.R > a;
    return `<tr class="${inside ? 'in' : ''}"><td>${b === MAX_KM ? `≥ ${a} km` : `${a}–${b} km`}</td>
      <td>${fmt(at(curve.pop, b) - at(curve.pop, a))}</td><td>${fmt(setIn(a, b))}</td>
      <td>${fmt(at(roadArr, b) - at(roadArr, a))}</td><td>${fmt(at(curve.bridges, b) - at(curve.bridges, a))}</td></tr>`;
  }).join('');
  $('#bandTable').innerHTML = `<thead><tr><th>震中距</th><th>人口</th><th>居民点</th><th>道路 km</th><th>桥梁</th></tr></thead><tbody>${rows}</tbody>`;
}

// ------------------------------------------------------------------ 地图样式更新
function applyRadius() {
  const R = state.R;
  if (map.getSource('dynRing')) map.getSource('dynRing').setData(ringFeature(R));
  if (map.getLayer('settlements')) {
    map.setPaintProperty('settlements', 'circle-color', ['case', ['<=', ['get', 'd'], R], COLORS.in, COLORS.out]);
    map.setPaintProperty('settlements', 'circle-opacity', ['case', ['<=', ['get', 'd'], R], 0.95, 0.55]);
  }
  if (dynLabel) dynLabel.setLngLat(geoCircle(EPI, R, 4)[1]).getElement().textContent = `R = ${R} km`;
  renderStats();
  renderBandTable();
  chart.update(R);
}

function setRadius(R) {
  state.R = Math.max(1, Math.min(MAX_KM, Math.round(R)));
  $('#radius').value = state.R;
  applyRadius();
}

// ------------------------------------------------------------------ 图例 + 图层开关
function buildLegend() {
  const ramp = DENS_COLORS.map((c) => `<span style="background:${c}"></span>`).join('');
  const rampLabels = ['0', ...DENS_BREAKS.map(String), ''].map((t, i, a) => (i === a.length - 1 ? '<span>人/km²</span>' : `<span>${t}</span>`)).join('');
  const roadSym = `<svg width="26" height="14"><line x1="1" y1="4" x2="25" y2="4" stroke="${COLORS.road}" stroke-width="2.6"/><line x1="1" y1="11" x2="25" y2="11" stroke="${COLORS.road}" stroke-width="1"/></svg>`;
  const items = [
    { layers: ['epi-ring-static'], on: true, sym: '<svg width="26" height="18"><polygon points="13,1 16,7 23,8 18,12 19,18 13,15 7,18 8,12 3,8 10,7" fill="#b2182b" stroke="#fff" stroke-width="1"/></svg>', label: '震中与参考距离环', sub: 'M7.0｜32.40°N 93.79°E｜10/25/50/100/150 km；红圈 = 当前半径' },
    { layers: ['settlements'], on: true, sym: `<svg width="26" height="14"><circle cx="8" cy="7" r="4.5" fill="${COLORS.in}" stroke="#fff"/><circle cx="19" cy="7" r="4" fill="${COLORS.out}" opacity=".6" stroke="#fff"/></svg>`, label: '居民点', sub: '深色：半径内｜浅色：半径外（共 2,672 处）' },
    { layers: ['pop-grid', 'pop-nodata'], on: true, sym: '<svg width="26" height="14"><rect x="3" y="1" width="20" height="12" fill="#fc8d59"/></svg>', label: '人口密度（0.05° 格网）', sub: 'LandScan 2026，人/km²；斜线 = 无人口数据（那曲市外）', extra: `<div class="ramp">${ramp}</div><div class="ramp-labels">${rampLabels}</div>` },
    { layers: ['roads'], on: true, sym: roadSym, label: '交通路网', sub: '线宽：国道 > 省道 > 县道 > 乡道 > 村道' },
    { layers: ['bridges'], on: true, sym: '<svg width="26" height="14"><rect x="9" y="3" width="8" height="8" fill="#fff" stroke="#111" stroke-width="1.5"/></svg>', label: '桥梁', sub: 'OSM bridge 路段中点（778 座），缩放 ≥ 8 显示' },
    { layers: ['rivers', 'lakes'], on: true, sym: `<svg width="26" height="14"><path d="M1 10 Q7 2 13 8 T25 5" fill="none" stroke="${COLORS.river}" stroke-width="1.6"/></svg>`, label: '河流水系与湖泊', sub: '' },
    { layers: ['permafrost'], on: false, sym: `<svg width="26" height="14"><rect x="3" y="1" width="20" height="12" fill="${COLORS.perma}" opacity=".45"/></svg>`, label: '多年冻土', sub: '青藏高原冻土图（2017），其余为季节冻土' },
    { layers: ['boundary'], on: true, sym: `<svg width="26" height="14"><line x1="1" y1="7" x2="25" y2="7" stroke="${COLORS.boundary}" stroke-width="1.2" stroke-dasharray="4 2"/></svg>`, label: '那曲市界（示意）', sub: '随 TPDC 人口数据集发布' },
    { layers: ['terrain'], on: true, sym: '<svg width="26" height="14"><defs><linearGradient id="tg"><stop offset="0" stop-color="#e2e6d6"/><stop offset=".6" stop-color="#e9e1d5"/><stop offset="1" stop-color="#f8f8f8"/></linearGradient></defs><rect x="3" y="1" width="20" height="12" fill="url(#tg)" stroke="#ccc"/></svg>', label: '地形晕渲', sub: 'TPDC 30 m DEM，海拔 3,788–6,252 m' },
  ];
  $('#legend').innerHTML = items.map((it, idx) => `
    <li><label><input type="checkbox" data-idx="${idx}" ${it.on ? 'checked' : ''}>
      <span class="sym">${it.sym}</span><span>${it.label}<span class="sub">${it.sub}</span>${it.extra || ''}</span></label></li>`).join('');
  $('#legend').addEventListener('change', (e) => {
    const it = items[Number(e.target.dataset.idx)];
    const vis = e.target.checked ? 'visible' : 'none';
    for (const id of it.layers) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', vis);
    if (it.layers.includes('epi-ring-static')) {
      document.querySelectorAll('.ring-label:not(.dyn)').forEach((n) => { n.style.display = e.target.checked ? '' : 'none'; });
    }
  });
  return items;
}

// ------------------------------------------------------------------ 弹窗
function popupHTML(f) {
  const p = f.properties;
  const row = (k, v) => `<tr><td>${k}</td><td>${v}</td></tr>`;
  switch (f.layer.id) {
    case 'settlements':
      return `<div class="pop"><h3>居民点 #${p.id}</h3><table>
        ${row('震中距', `${fmt(p.d, 1)} km`)}${row('海拔', `${fmt(p.elev)} m`)}
        ${row('坡度（30 m DEM）', p.slope === null ? '—' : `${fmt(p.slope, 1)}°`)}
        ${row('冻土类型', p.pf === 1 ? '多年冻土' : p.pf === 0 ? '季节冻土' : '—')}
        ${row('所在 1 km 格人口', p.pop === null ? '无数据' : `${fmt(p.pop)} 人`)}
        ${row('距最近道路', `${fmt(p.road, 2)} km`)}</table></div>`;
    case 'pop-grid':
      return `<div class="pop"><h3>人口密度格网（0.05°）</h3><table>
        ${row('人口', `${fmt(p.pop)} 人`)}${row('有效面积', `${fmt(p.area, 1)} km²`)}${row('人口密度', `${fmt(p.dens, 2)} 人/km²`)}</table></div>`;
    case 'pop-nodata':
      return '<div class="pop"><h3>无人口数据</h3>该格位于那曲市界外，TPDC 发布的 LandScan 栅格在此为 NoData，未参与人口统计。</div>';
    case 'roads': {
      const cls = ROAD_CLASSES.find((c) => c.k === p.cls);
      return `<div class="pop"><h3>${p.name || '未命名道路'}</h3><table>
        ${row('路线编号', p.rn || '—')}${row('等级', cls ? cls.name : '—')}${row('本段长度', `${fmt(p.len, 2)} km`)}</table></div>`;
    }
    case 'bridges':
      return `<div class="pop"><h3>${p.name || '桥梁（未命名）'}</h3><table>
        ${row('所在道路', p.ref || '—')}${row('OSM 道路类型', p.fclass)}${row('桥长', `${fmt(p.len_m)} m`)}${row('震中距', `${fmt(p.d, 1)} km`)}</table></div>`;
    default:
      return '';
  }
}

// ------------------------------------------------------------------ 地图
function hatchImage() {
  const s = 8; const c = document.createElement('canvas'); c.width = s; c.height = s;
  const g = c.getContext('2d');
  g.strokeStyle = 'rgba(80,80,80,0.45)'; g.lineWidth = 1;
  g.beginPath(); g.moveTo(0, s); g.lineTo(s, 0); g.moveTo(-1, 1); g.lineTo(1, -1); g.moveTo(s - 1, s + 1); g.lineTo(s + 1, s - 1); g.stroke();
  return { width: s, height: s, data: new Uint8Array(g.getImageData(0, 0, s, s).data.buffer) };
}

function initMap(pf) {
  map = new maplibregl.Map({
    container: 'map',
    style: {
      version: 8,
      sources: {
        terrain: {
          type: 'raster', tiles: [`${BASE}data/tiles/terrain/{z}/{x}/{y}.jpg`], tileSize: 256,
          minzoom: 7, maxzoom: 11, bounds: AOI,
        },
      },
      layers: [
        { id: 'bg', type: 'background', paint: { 'background-color': '#dedcd6' } },
        { id: 'terrain', type: 'raster', source: 'terrain', paint: { 'raster-fade-duration': 0 } },
      ],
    },
    bounds: AOI,
    fitBoundsOptions: { padding: isMobile() ? { top: 70, bottom: window.innerHeight * 0.4, left: 10, right: 10 } : 30 },
    minZoom: 6.5, maxZoom: 14,
    maxBounds: [[88.5, 29.5], [99.5, 36]],
    dragRotate: false, pitchWithRotate: false, touchPitch: false,
    attributionControl: false,
    hash: 'view', // 视图写入 URL（#view=zoom/lat/lon），便于分享与复核
  });
  map.touchZoomRotate.disableRotation();
  map.addControl(new maplibregl.NavigationControl({ showCompass: true, visualizePitch: false }), 'top-right');
  map.addControl(new maplibregl.ScaleControl({ maxWidth: 120, unit: 'metric' }), 'bottom-right');
  map.addControl(new maplibregl.AttributionControl({
    compact: true,
    customAttribution: '数据：<a href="https://data.tpdc.ac.cn/zh-hans/topic/naqu" target="_blank" rel="noopener">国家青藏高原科学数据中心</a>（2026）· 桥梁 © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> 贡献者',
  }), 'bottom-right');

  map.on('load', () => {
    map.addImage('hatch', hatchImage());
    const src = (id, data) => map.addSource(id, { type: 'geojson', data: typeof data === 'string' ? `${BASE}data/${data}` : data });

    map.addSource('permafrost', { type: 'image', url: `${BASE}data/permafrost.png`, coordinates: pf.coordinates });
    map.addLayer({ id: 'permafrost', type: 'raster', source: 'permafrost', layout: { visibility: 'none' }, paint: { 'raster-opacity': 0.42, 'raster-fade-duration': 0, 'raster-resampling': 'nearest' } });

    src('pop', 'pop_grid.geojson');
    map.addLayer({
      id: 'pop-grid', type: 'fill', source: 'pop', filter: ['!', ['has', 'nd']],
      paint: {
        'fill-color': ['step', ['get', 'dens'], DENS_COLORS[0], ...DENS_BREAKS.flatMap((b, i) => [b, DENS_COLORS[i + 1]])],
        // 0.05° 格网在大比例尺下会遮挡地形与道路，随缩放渐隐
        'fill-opacity': ['interpolate', ['linear'], ['zoom'], 7, 0.8, 9.5, 0.6, 12, 0.28],
        'fill-outline-color': 'rgba(255,255,255,0)',
      },
    });
    map.addLayer({ id: 'pop-nodata', type: 'fill', source: 'pop', filter: ['has', 'nd'], paint: { 'fill-pattern': 'hatch', 'fill-opacity': 0.4 } });

    src('lakes', 'lakes.geojson');
    map.addLayer({ id: 'lakes', type: 'fill', source: 'lakes', paint: { 'fill-color': COLORS.lake, 'fill-outline-color': COLORS.river } });
    src('rivers', 'rivers.geojson');
    map.addLayer({
      id: 'rivers', type: 'line', source: 'rivers',
      paint: { 'line-color': COLORS.river, 'line-width': ['interpolate', ['linear'], ['zoom'], 7, ['case', ['has', 'name'], 0.9, 0.35], 12, ['case', ['has', 'name'], 2.2, 1.0]], 'line-opacity': 0.85 },
    });

    src('boundary', 'naqu_boundary.geojson');
    map.addLayer({ id: 'boundary', type: 'line', source: 'boundary', paint: { 'line-color': COLORS.boundary, 'line-width': 1.2, 'line-dasharray': [4, 2] } });

    src('roads', 'roads.geojson');
    const wExpr = ['match', ['get', 'cls'], ...ROAD_CLASSES.flatMap((c) => [c.k, c.w]), 0.6];
    map.addLayer({
      id: 'roads', type: 'line', source: 'roads', layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': COLORS.road,
        'line-width': ['interpolate', ['linear'], ['zoom'], 7, ['*', wExpr, 0.6], 12, ['*', wExpr, 1.6]],
        'line-opacity': ['match', ['get', 'cls'], 'O', 0.55, 0.9],
      },
    });

    src('rings', { type: 'FeatureCollection', features: REF_RINGS.map(ringFeature) });
    map.addLayer({ id: 'epi-ring-static', type: 'line', source: 'rings', paint: { 'line-color': '#3d3d3d', 'line-width': 0.8, 'line-dasharray': [3, 3], 'line-opacity': 0.7 } });
    src('dynRing', ringFeature(state.R));
    map.addLayer({ id: 'dyn-ring', type: 'line', source: 'dynRing', paint: { 'line-color': COLORS.accent, 'line-width': 2.2 } });

    src('bridges', 'bridges.geojson');
    map.addLayer({
      id: 'bridges', type: 'circle', source: 'bridges', minzoom: 8,
      paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, 1.8, 12, 4], 'circle-color': '#ffffff', 'circle-stroke-color': COLORS.bridge, 'circle-stroke-width': 1.3 },
    });

    src('settlements', settlements);
    map.addLayer({
      id: 'settlements', type: 'circle', source: 'settlements',
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 7, 2.4, 10, 4.2, 13, 6.5],
        'circle-color': COLORS.out, 'circle-opacity': 0.6,
        'circle-stroke-color': '#ffffff', 'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 7, 0.5, 12, 1.2],
      },
    });

    // 距离环注记（少量 DOM Marker，避免依赖外部字体服务）
    for (const km of REF_RINGS) {
      const e = document.createElement('div'); e.className = 'ring-label'; e.textContent = `${km} km`;
      new maplibregl.Marker({ element: e, anchor: 'bottom' }).setLngLat(geoCircle(EPI, km, 4)[0]).addTo(map);
    }
    const de = document.createElement('div'); de.className = 'ring-label dyn';
    dynLabel = new maplibregl.Marker({ element: de, anchor: 'left', offset: [4, 0] }).setLngLat(geoCircle(EPI, state.R, 4)[1]).addTo(map);

    const epiEl = document.createElement('div'); epiEl.className = 'epi-marker'; epiEl.title = '震中';
    epiEl.innerHTML = '<svg viewBox="0 0 24 24"><polygon points="12,1.5 14.9,8.3 22.3,8.9 16.7,13.8 18.4,21 12,17.2 5.6,21 7.3,13.8 1.7,8.9 9.1,8.3" fill="#b2182b" stroke="#fff" stroke-width="1.4"/></svg>';
    new maplibregl.Marker({ element: epiEl }).setLngLat(EPI)
      .setPopup(new maplibregl.Popup({ offset: 14 }).setHTML('<div class="pop"><h3>震中 · M7.0</h3><table><tr><td>发震时刻</td><td>2026-10-22 22:33</td></tr><tr><td>位置</td><td>32.40°N, 93.79°E</td></tr><tr><td>震源深度</td><td>10 km</td></tr><tr><td>来源</td><td>中国地震台网中心</td></tr></table></div>'))
      .addTo(map);

    // 点击查询：按优先级取最上层要素
    const PRIORITY = ['settlements', 'bridges', 'roads', 'pop-nodata', 'pop-grid'];
    map.on('click', (e) => {
      const pad = isMobile() ? 8 : 4;
      const feats = map.queryRenderedFeatures([[e.point.x - pad, e.point.y - pad], [e.point.x + pad, e.point.y + pad]], { layers: PRIORITY.filter((id) => map.getLayer(id)) });
      if (!feats.length) return;
      feats.sort((a, b) => PRIORITY.indexOf(a.layer.id) - PRIORITY.indexOf(b.layer.id));
      new maplibregl.Popup({ maxWidth: '260px' }).setLngLat(e.lngLat).setHTML(popupHTML(feats[0])).addTo(map);
    });
    for (const id of PRIORITY) {
      map.on('mouseenter', id, () => { map.getCanvas().style.cursor = 'pointer'; });
      map.on('mouseleave', id, () => { map.getCanvas().style.cursor = ''; });
    }

    applyRadius();
    $('#loading').classList.add('hidden');
  });

  map.on('error', (e) => { console.warn('map error', e && e.error ? e.error.message : e); });
}

// ------------------------------------------------------------------ 交互绑定
function bindUI() {
  $('#radius').addEventListener('input', (e) => setRadius(Number(e.target.value)));
  document.querySelectorAll('.presets button').forEach((b) => b.addEventListener('click', () => setRadius(Number(b.dataset.r))));
  $('#filters').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    state.filter = b.dataset.f;
    document.querySelectorAll('#filters button').forEach((x) => { const on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-checked', on); });
    map.setFilter('settlements', FILTERS[state.filter]);
  });
  const panel = $('#panel'); const tg = $('#drawerToggle');
  tg.addEventListener('click', () => {
    const open = panel.classList.toggle('open');
    tg.setAttribute('aria-expanded', open);
    tg.querySelector('.label').textContent = open ? '收起面板' : '展开面板';
    if (!open) panel.scrollTop = 0;
  });
  $('#author').textContent = CONFIG.author;
  $('#repoLink').href = CONFIG.repo;
}

// ------------------------------------------------------------------ 启动
(async function main() {
  try {
    const [s, c, pf] = await Promise.all([getJSON('settlements.geojson'), getJSON('exposure_curve.json'), getJSON('permafrost.json')]);
    settlements = s; curve = c;
    const roadTotal = curve.pop.map((_, i) => roadAt(i));
    chart = makeChart($('#chart'), { pop: curve.pop, settlements: curve.settlements, road: roadTotal, bridges: curve.bridges }, { maxKm: MAX_KM, onPick: setRadius });
    buildLegend();
    bindUI();
    renderStats(); renderBandTable(); chart.update(state.R);
    initMap(pf);
  } catch (err) {
    console.error(err);
    const l = $('#loading'); l.textContent = `数据加载失败：${err.message}`; l.classList.add('error');
  }
}());
