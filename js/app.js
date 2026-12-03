// 那曲巴青 M7.0 地震震区承灾体暴露交互图集 —— 主程序
// 技术栈：MapLibre GL JS 4.7（本地 vendor）+ 原生 JS/SVG；全部数据来自 ./data/（见 data/README.md）
import { makeChart, SERIES } from './chart.js';

const CONFIG = {
  author: '易峰（2026W8017110008 · 中国科学院大学）',
  repo: 'https://github.com/Yifeng991/naqu-quake-atlas',
};

const EPI = [93.79, 32.4];
const MAX_KM = 250;
const REF_RINGS = [10, 25, 50, 100, 150];
const BASE = new URL('./', location.href).href; // GitHub Pages 子路径下也能正确拼接相对路径

const ROAD_CLASSES = [
  { k: 'G', name: '国道', w: 2.6 }, { k: 'S', name: '省道', w: 2.1 }, { k: 'X', name: '县道', w: 1.5 },
  { k: 'Y', name: '乡道', w: 1.1 }, { k: 'C', name: '村道', w: 0.9 }, { k: 'O', name: '其他道路', w: 0.6 },
];
const OSM_CLASS = {
  trunk: '干线公路', primary: '主要公路', secondary: '次要公路', tertiary: '三级公路', unclassified: '未分级公路',
  residential: '居住区道路', service: '服务道路', track: '便道 / 土路', track_grade2: '便道（二级）', track_grade3: '便道（三级）',
  path: '小径', footway: '人行道', pedestrian: '步行道',
};
const COLORS = {
  in: '#1d3557', out: '#7d8597', road: '#5b4636', river: '#3f7fb5', lake: '#a8c6df',
  perma: '#dcdaea', seasonal: '#f2eee4', snowEdge: '#3a6f9e', accent: '#b2182b', bridge: '#111111',
};
const FILTERS = {
  all: null,
  perma: ['==', ['coalesce', ['get', 'pf'], -1], 1],
  river: ['<', ['get', 'river'], 200],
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
let settlements; let curve; let overlays; let chart; let map; let dynLabel;

// ------------------------------------------------------------------ 统计面板
function roadAt(i, keys) {
  return Object.entries(curve.roadKm).filter(([k]) => !keys || keys.includes(k)).reduce((s, [, a]) => s + a[i], 0);
}

const pct = (a, b) => (b > 0 ? (a / b) * 100 : null);
const fmtPct = (v) => (v === null ? '—' : fmt(v, v < 10 ? 1 : 0));
const seriesColor = (key) => SERIES.find((s) => s.key === key).color;

function renderStats() {
  const R = state.R; const i = R - 1;
  const inR = settlements.features.filter((f) => f.properties.d <= R);
  const perma = inR.filter((f) => f.properties.pf === 1).length;
  const pfKnown = inR.filter((f) => f.properties.pf !== null).length;
  const nearRiver = inR.filter((f) => f.properties.river < 200).length;
  const remote = inR.filter((f) => f.properties.road > 5).length;
  const items = [
    ['居民点', `${fmt(inR.length)}<small>处</small>`, seriesColor('settlements')],
    ['道路里程', `${fmt(roadAt(i))}<small>km</small>`, seriesColor('road')],
    ['桥梁', `${fmt(curve.bridges[i])}<small>座</small>`, seriesColor('bridges')],
    ['其中国道 + 省道', `${fmt(roadAt(i, ['G', 'S']), 1)}<small>km</small>`, COLORS.road],
    ['多年冻土：面积占比', `${fmtPct(pct(curve.permaAreaKm2[i], curve.permaKnownAreaKm2[i]))}<small>%</small>`, COLORS.snowEdge],
    ['多年冻土上的居民点', `${fmt(perma)}<small>处（${fmtPct(pct(perma, pfKnown))}%）</small>`, COLORS.snowEdge],
    ['居民点：临河｜偏远', `${fmt(nearRiver)}<small>｜</small>${fmt(remote)}<small>处</small>`, COLORS.river],
    ['震前积雪面积', `${fmt(curve.snowAreaKm2[i])}<small>km²</small>`, seriesColor('snow')],
  ];
  $('#stats').innerHTML = items.map(([k, v, c]) => `<div style="border-left-color:${c}"><dt>${k}</dt><dd>${v}</dd></div>`).join('');
  $('#radiusOut').textContent = `${R} km`;
  document.querySelectorAll('.presets button').forEach((b) => b.classList.toggle('on', Number(b.dataset.r) === R));
}

function renderBandTable() {
  const bands = [[0, 10], [10, 25], [25, 50], [50, 100], [100, 150], [150, MAX_KM]];
  const at = (arr, km) => (km <= 0 ? 0 : arr[km - 1]);
  const roadArr = curve.settlements.map((_, i) => roadAt(i));
  const d = (arr, a, b) => at(arr, b) - at(arr, a);
  const setIn = (a, b) => settlements.features.filter((f) => f.properties.d > a && f.properties.d <= b).length;
  const rows = bands.map(([a, b]) => {
    const inside = state.R > a;
    const pf = pct(d(curve.permaAreaKm2, a, b), d(curve.permaKnownAreaKm2, a, b));
    return `<tr class="${inside ? 'in' : ''}"><td>${a}–${b} km</td>
      <td>${fmt(setIn(a, b))}</td><td>${fmt(d(roadArr, a, b))}</td><td>${fmt(d(curve.bridges, a, b))}</td>
      <td>${fmtPct(pf)}%</td><td>${fmt(d(curve.snowAreaKm2, a, b))}</td></tr>`;
  }).join('');
  $('#bandTable').innerHTML = `<thead><tr><th>震中距</th><th>居民点</th><th>道路 km</th><th>桥梁</th><th>冻土面积</th><th>积雪 km²</th></tr></thead><tbody>${rows}</tbody>`;
}

// ------------------------------------------------------------------ 地图样式更新
function applyRadius() {
  const R = state.R;
  if (map.getSource('dynRing')) map.getSource('dynRing').setData(ringFeature(R));
  if (map.getLayer('settlements')) {
    map.setPaintProperty('settlements', 'circle-color', ['case', ['<=', ['get', 'd'], R], COLORS.in, COLORS.out]);
    map.setPaintProperty('settlements', 'circle-opacity', ['case', ['<=', ['get', 'd'], R], 0.95, 0.5]);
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
  const roadSym = `<svg width="26" height="14"><line x1="1" y1="4" x2="25" y2="4" stroke="${COLORS.road}" stroke-width="2.6"/><line x1="1" y1="11" x2="25" y2="11" stroke="${COLORS.road}" stroke-width="1"/></svg>`;
  const items = [
    { layers: ['epi-ring-static'], on: true, sym: '<svg width="26" height="18"><polygon points="13,1 16,7 23,8 18,12 19,18 13,15 7,18 8,12 3,8 10,7" fill="#b2182b" stroke="#fff" stroke-width="1"/></svg>', label: '震中与参考距离环', sub: 'M7.0｜32.40°N 93.79°E｜10/25/50/100/150 km；红圈 = 当前半径' },
    { layers: ['settlements'], on: true, sym: `<svg width="26" height="14"><circle cx="8" cy="7" r="4.5" fill="${COLORS.in}" stroke="#fff"/><circle cx="19" cy="7" r="4" fill="${COLORS.out}" opacity=".6" stroke="#fff"/></svg>`, label: '居民点', sub: '深色：半径内｜浅色：半径外（共 2,672 处）' },
    { layers: ['roads'], on: true, sym: roadSym, label: '交通路网', sub: '线宽：国道 > 省道 > 县道 > 乡道 > 村道' },
    { layers: ['bridges'], on: true, sym: '<svg width="26" height="14"><rect x="9" y="3" width="8" height="8" fill="#fff" stroke="#111" stroke-width="1.5"/></svg>', label: '桥梁', sub: 'OSM bridge 路段中点（778 座），缩放 ≥ 8 显示' },
    { layers: ['rivers', 'lakes'], on: true, sym: `<svg width="26" height="14"><path d="M1 10 Q7 2 13 8 T25 5" fill="none" stroke="${COLORS.river}" stroke-width="1.6"/></svg>`, label: '河流水系与湖泊', sub: '有名称的河流加粗，可点击查看名称' },
    { layers: ['snow'], on: true, sym: `<svg width="26" height="14"><rect x="3" y="1" width="20" height="12" fill="#fff" stroke="${COLORS.snowEdge}" stroke-width="1.5"/></svg>`, label: '震前积雪（2025-10-22）', sub: 'HMRFS-TP 逐日无云积雪，500 m；上年同日，作震前对照' },
    { layers: ['permafrost'], on: true, sym: `<svg width="26" height="14"><rect x="1" y="1" width="12" height="12" fill="${COLORS.perma}" stroke="#aab"/><rect x="13" y="1" width="12" height="12" fill="${COLORS.seasonal}" stroke="#aab"/></svg>`, label: '冻土类型（底图）', sub: '左：多年冻土｜右：季节冻土（2017，≈1 km）；斜线 = 无冻土/积雪数据（那曲市外）' },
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
        ${row('震中距', `${fmt(p.d, 1)} km`)}
        ${row('冻土类型', p.pf === 1 ? '多年冻土' : p.pf === 0 ? '季节冻土' : '无数据（那曲市外）')}
        ${row('距最近道路', `${fmt(p.road, 2)} km`)}
        ${row('距最近河流', p.river < 1000 ? `${fmt(p.river)} m` : `${fmt(p.river / 1000, 1)} km`)}</table></div>`;
    case 'rivers':
    case 'lakes':
      return `<div class="pop"><h3>${p.name || (f.layer.id === 'lakes' ? '湖泊 / 水面' : '河流')}</h3>${p.name ? '' : '原始数据无名称'}</div>`;
    case 'roads': {
      const cls = ROAD_CLASSES.find((c) => c.k === p.cls);
      return `<div class="pop"><h3>${p.name || '未命名道路'}</h3><table>
        ${row('路线编号', p.rn || '—')}${row('等级', cls ? cls.name : '—')}${row('本段长度', `${fmt(p.len, 2)} km`)}</table></div>`;
    }
    case 'bridges':
      // OSM 桥梁路段的 name/ref 是所在道路的名称和编号，不是桥名
      return `<div class="pop"><h3>桥梁</h3><table>
        ${row('所在道路', [p.ref, p.name].filter(Boolean).join(' ') || '未标注')}${row('OSM 道路类型', OSM_CLASS[p.fclass] || p.fclass)}
        ${row('桥长', `${fmt(p.len_m)} m`)}${row('震中距', `${fmt(p.d, 1)} km`)}</table></div>`;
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

// 桥梁符号：白底黑框小方块（与圆点状的居民点区分），按 2 倍像素绘制保证清晰
function bridgeImage() {
  const s = 16; const c = document.createElement('canvas'); c.width = s; c.height = s;
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff'; g.strokeStyle = COLORS.bridge; g.lineWidth = 2.6;
  g.fillRect(3, 3, 10, 10); g.strokeRect(3, 3, 10, 10);
  return { width: s, height: s, data: new Uint8Array(g.getImageData(0, 0, s, s).data.buffer) };
}

function initMap() {
  map = new maplibregl.Map({
    container: 'map',
    style: {
      version: 8,
      sources: {},
      layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#e9e8e4' } }],
    },
    bounds: overlays.aoi,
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
    map.addImage('bridge', bridgeImage(), { pixelRatio: 2 });
    const src = (id, data) => map.addSource(id, { type: 'geojson', data: typeof data === 'string' ? `${BASE}data/${data}` : data });

    // 底图：斜线 = 那曲市外（冻土、积雪栅格无数据）；其上铺冻土类型栅格（不透明），再叠震前积雪
    map.addLayer({ id: 'bg-hatch', type: 'background', paint: { 'background-pattern': 'hatch', 'background-opacity': 0.5 } });
    const img = (id, file, opacity, visible = true) => {
      map.addSource(id, { type: 'image', url: `${BASE}data/${file}`, coordinates: overlays.coordinates });
      map.addLayer({ id, type: 'raster', source: id, layout: { visibility: visible ? 'visible' : 'none' }, paint: { 'raster-opacity': opacity, 'raster-fade-duration': 0, 'raster-resampling': 'nearest' } });
    };
    img('permafrost', 'permafrost.png', 1);
    img('snow', 'snow.png', 0.95);

    src('lakes', 'lakes.geojson');
    map.addLayer({ id: 'lakes', type: 'fill', source: 'lakes', paint: { 'fill-color': COLORS.lake, 'fill-outline-color': COLORS.river } });
    src('rivers', 'rivers.geojson');
    map.addLayer({
      id: 'rivers', type: 'line', source: 'rivers',
      paint: { 'line-color': COLORS.river, 'line-width': ['interpolate', ['linear'], ['zoom'], 7, ['case', ['has', 'name'], 0.9, 0.35], 12, ['case', ['has', 'name'], 2.2, 1.0]], 'line-opacity': ['case', ['has', 'name'], 0.9, 0.6] },
    });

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
      id: 'bridges', type: 'symbol', source: 'bridges', minzoom: 8,
      layout: { 'icon-image': 'bridge', 'icon-size': ['interpolate', ['linear'], ['zoom'], 8, 0.7, 12, 1.2], 'icon-allow-overlap': true, 'icon-ignore-placement': true },
    });

    src('settlements', settlements);
    map.addLayer({
      id: 'settlements', type: 'circle', source: 'settlements',
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 6, 1.5, 7.5, 2.4, 10, 4.2, 13, 6.5],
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
    const PRIORITY = ['settlements', 'bridges', 'roads', 'rivers', 'lakes'];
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
    [settlements, curve, overlays] = await Promise.all([getJSON('settlements.geojson'), getJSON('exposure_curve.json'), getJSON('overlays.json')]);
    const roadTotal = curve.settlements.map((_, i) => roadAt(i));
    chart = makeChart($('#chart'), { settlements: curve.settlements, road: roadTotal, bridges: curve.bridges, snow: curve.snowAreaKm2 }, { maxKm: MAX_KM, onPick: setRadius });
    buildLegend();
    bindUI();
    renderStats(); renderBandTable(); chart.update(state.R);
    initMap();
  } catch (err) {
    console.error(err);
    const l = $('#loading'); l.textContent = `数据加载失败：${err.message}`; l.classList.add('error');
  }
}());
