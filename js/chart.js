// 累计暴露曲线（SVG，无第三方依赖）
// 纵轴为“占震中 250 km 内总量的百分比”——把居民点、道路、桥梁、积雪面积四种量纲不同的指标
// 标准化到同一尺度，对比它们随震中距累积的快慢。配色：Okabe-Ito 色盲友好色板。

export const SERIES = [
  { key: 'settlements', label: '居民点', color: '#0072B2' },
  { key: 'road', label: '道路里程', color: '#009E73' },
  { key: 'bridges', label: '桥梁', color: '#CC79A7' },
  { key: 'snow', label: '震前积雪面积', color: '#E69F00' },
];

const NS = 'http://www.w3.org/2000/svg';
const el = (tag, attrs = {}, parent) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (parent) parent.appendChild(e);
  return e;
};

export function makeChart(container, series, { maxKm = 250, onPick } = {}) {
  const W = 340; const H = 190; const m = { l: 34, r: 10, t: 10, b: 28 };
  const iw = W - m.l - m.r; const ih = H - m.t - m.b;
  const x = (km) => m.l + (km / maxKm) * iw;
  const y = (p) => m.t + ih - (p / 100) * ih;

  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': '累计暴露曲线' });
  container.innerHTML = '';
  container.appendChild(svg);

  const grid = el('g', { class: 'grid' }, svg);
  const axis = el('g', { class: 'axis' }, svg);
  for (const p of [0, 25, 50, 75, 100]) {
    el('line', { x1: m.l, x2: m.l + iw, y1: y(p), y2: y(p) }, grid);
    const t = el('text', { x: m.l - 6, y: y(p) + 3, 'text-anchor': 'end' }, axis); t.textContent = `${p}%`;
  }
  for (let km = 0; km <= maxKm; km += 50) {
    const t = el('text', { x: x(km), y: H - 12, 'text-anchor': 'middle' }, axis); t.textContent = km;
  }
  const xl = el('text', { x: m.l + iw, y: H - 1, 'text-anchor': 'end' }, axis); xl.textContent = '震中距 / km';

  // 曲线：series[key] 为长度 maxKm+1 的累计数组，下标 i 表示 ≤ i+1 km
  const totals = {};
  for (const s of SERIES) {
    const arr = series[s.key]; const tot = arr[arr.length - 1] || 1; totals[s.key] = tot;
    const d = ['M', x(0), y(0)];
    arr.forEach((v, i) => { if (i + 1 <= maxKm) d.push('L', x(i + 1).toFixed(1), y((v / tot) * 100).toFixed(1)); });
    el('path', { d: d.join(' '), fill: 'none', stroke: s.color, 'stroke-width': 2, 'stroke-linejoin': 'round' }, svg);
  }

  const cursor = el('g', {}, svg);
  const vline = el('line', { y1: m.t, y2: m.t + ih, stroke: '#b2182b', 'stroke-width': 1.5, 'stroke-dasharray': '3 2' }, cursor);
  const dots = SERIES.map((s) => el('circle', { r: 3.2, fill: s.color, stroke: '#fff', 'stroke-width': 1 }, cursor));
  const label = el('text', { y: m.t + 10, 'font-size': 10.5, 'font-weight': 600, fill: '#b2182b' }, cursor);

  const legend = document.createElement('div');
  legend.className = 'chart-legend';
  container.appendChild(legend);

  function update(R) {
    const i = Math.max(0, Math.min(maxKm, R) - 1);
    vline.setAttribute('x1', x(R)); vline.setAttribute('x2', x(R));
    SERIES.forEach((s, k) => {
      dots[k].setAttribute('cx', x(R));
      dots[k].setAttribute('cy', y((series[s.key][i] / totals[s.key]) * 100));
    });
    const right = R > maxKm * 0.7;
    label.setAttribute('x', x(R) + (right ? -4 : 4));
    label.setAttribute('text-anchor', right ? 'end' : 'start');
    label.textContent = `${R} km`;
    legend.innerHTML = SERIES.map((s) => {
      const pct = (series[s.key][i] / totals[s.key]) * 100;
      return `<span><i style="background:${s.color}"></i>${s.label} ${pct.toFixed(pct < 10 ? 1 : 0)}%</span>`;
    }).join('');
  }

  // 点击 / 拖动曲线设定半径
  const pick = (ev) => {
    const r = svg.getBoundingClientRect();
    const sx = ((ev.clientX - r.left) / r.width) * W;
    const km = Math.round(((sx - m.l) / iw) * maxKm);
    if (onPick) onPick(Math.max(1, Math.min(maxKm, km)));
  };
  let dragging = false;
  svg.addEventListener('pointerdown', (e) => { dragging = true; svg.setPointerCapture(e.pointerId); pick(e); });
  svg.addEventListener('pointermove', (e) => { if (dragging) pick(e); });
  svg.addEventListener('pointerup', () => { dragging = false; });
  svg.addEventListener('pointercancel', () => { dragging = false; });

  return { update, totals };
}
