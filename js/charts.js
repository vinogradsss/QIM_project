// Графики (SVG). Только рисование готовых чисел из data/*.json; расчётов взноса нет.
import { safe, money, years, levelPct } from './format.js';
import { T } from './texts.js';
import { LOCALE } from './lang.js';

const W = 640, H = 260, L = 56, R = 16, TOP = 14, B = 34;
export const COLORS = { M0: 'var(--c-M0)', M1: 'var(--c-M1)', M2: 'var(--c-M2)', M3: 'var(--c-M3)', M4: 'var(--c-M4)', M5: 'var(--c-M5)' };
const DASH = { M0: '', M1: '6 4', M2: '2 3', M3: '', M4: '8 3 2 3', M5: '4 2' };
const fmt = (v, d = 0) => v.toLocaleString(LOCALE, { minimumFractionDigits: d, maximumFractionDigits: d });
const pct = (v, d = 0) => fmt(v * 100, d) + (LOCALE.startsWith('ru') ? ' %' : '%');
function frame(xmin, xmax, ymin, ymax) {
  const x = v => L + (v - xmin) / (xmax - xmin) * (W - L - R);
  const y = v => TOP + (1 - (v - ymin) / (ymax - ymin)) * (H - TOP - B);
  return { x, y };
}
function niceTicks(min, max, n = 4) {
  const span = max - min, step0 = span / n, mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map(k => k * mag).find(s => s >= step0) ?? step0;
  const out = []; for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) out.push(+v.toFixed(10));
  return out;
}
function axes(f, xt, yt, xl, yl) {
  return `<g class="ax">${yt.map(v => `<line x1="${L}" x2="${W - R}" y1="${f.y(v)}" y2="${f.y(v)}" class="grid"/><text x="${L - 6}" y="${f.y(v) + 4}" text-anchor="end">${yl(v)}</text>`).join('')}
    ${xt.map(v => `<text x="${f.x(v)}" y="${H - B + 18}" text-anchor="middle">${xl(v)}</text>`).join('')}</g>`;
}
const path = (pts, f) => pts.map(([a, b], i) => `${i ? 'L' : 'M'}${f.x(a).toFixed(1)},${f.y(b).toFixed(1)}`).join('');
const card = (title, svg, note, legend = '') => `<figure class="paper chart-card"><figcaption><h2>${safe(title)}</h2></figcaption>${svg}${legend}<p class="caption">${safe(note)}</p></figure>`;
const svgOpen = label => `<svg class="ch" viewBox="0 0 ${W} ${H}" role="img" aria-label="${safe(label)}">`;

// 1. Веер накоплений вклада: доля цели по месяцам (p10–p90, медиана), линия цели.
export function fanChart(fanTerm, level, goal) {
  const d = fanTerm?.[level]; if (!d) return '';
  const pts = [[0, 0, 0, 0], ...d.points], T_ = pts.at(-1)[0], ymax = Math.max(1.05, ...pts.map(p => p[3]));
  const f = frame(0, T_, 0, ymax);
  const band = path(pts.map(p => [p[0], p[3]]), f) + pts.slice().reverse().map(p => `L${f.x(p[0]).toFixed(1)},${f.y(p[1]).toFixed(1)}`).join('') + 'Z';
  const xt = niceTicks(0, T_ / 12, 5).map(v => v * 12).filter(v => v <= T_);
  const svg = svgOpen(T.charts.fanAria) + axes(f, xt, niceTicks(0, ymax, 4), v => fmt(v / 12), v => pct(v))
    + `<path d="${band}" class="band"/><path d="${path(pts.map(p => [p[0], p[2]]), f)}" class="mid"/>`
    + `<line x1="${L}" x2="${W - R}" y1="${f.y(1)}" y2="${f.y(1)}" class="goal"/><text x="${L + 6}" y="${f.y(1) - 6}" text-anchor="start" class="goal-t">${safe(T.charts.goalLine(money(goal)))}</text></svg>`;
  return card(T.charts.fanTitle, svg, T.charts.fanNote(levelPct(level), pct(d.reach)), `<p class="legend"><span class="lg-item"><span class="lg band-sw"></span>${safe(T.charts.band)}</span> <span class="lg-item"><span class="lg mid-sw"></span>${safe(T.charts.median)}</span></p>`);
}

// 2. Взнос по срокам (вклад М0 для выбранной суммы и уровня) + точка выбранного портфеля.
export function termCurve(m0points, level, current, portPoint) {
  if (!m0points || m0points.length < 2) return '';
  const vals = m0points.map(p => p[1]).concat(portPoint ? [portPoint[1]] : []);
  const ymax = Math.max(...vals) * 1.08, f = frame(1, 20, 0, ymax);
  const svg = svgOpen(T.charts.termAria) + axes(f, [1, 5, 10, 15, 20], niceTicks(0, ymax, 4), v => fmt(v), v => fmt(v / 1000))
    + `<path d="${path(m0points, f)}" class="line" style="stroke:${COLORS.M0}"/>`
    + m0points.map(([a, b]) => `<circle cx="${f.x(a)}" cy="${f.y(b)}" r="${a === current ? 5 : 2.5}" class="${a === current ? 'dot cur' : 'dot'}" style="fill:${COLORS.M0}"><title>${years(a)}: ${money(b)}</title></circle>`).join('')
    + (portPoint ? `<circle cx="${f.x(portPoint[0])}" cy="${f.y(portPoint[1])}" r="6" class="dot cur" style="fill:${COLORS[portPoint[2]] ?? '#888'}"><title>${portPoint[2]}: ${money(portPoint[1])}</title></circle>` : '') + '</svg>';
  return card(T.charts.termTitle(levelPct(level)), svg, T.charts.termNote, `<p class="legend"><span class="lg-item"><span class="lg" style="background:${COLORS.M0}"></span>${safe(T.charts.m0line)}</span>${portPoint ? ` <span class="lg-item"><span class="lg" style="background:${COLORS[portPoint[2]]}"></span>${safe(T.charts.portDot(portPoint[2]))}</span>` : ''}</p>`);
}

const legend = ids => `<p class="legend">${ids.map(id => `<span class="lg-item"><span class="lg" style="background:${COLORS[id]}"></span>${id.replace('M', T.charts.M)}</span>`).join(' ')}</p>`;
// 3. Рост 1 ₸ на истории и 4. просадки.
export function growthChart(h) {
  if (!h?.growth) return '';
  const ids = Object.keys(h.growth), n = h.months_list.length, ymax = Math.max(...ids.flatMap(id => h.growth[id])) * 1.05;
  const f = frame(0, n, 0.8, ymax), xs = [0, 22, 46, 70, 94].filter(i => i < n);
  const svg = svgOpen(T.charts.growthAria) + axes(f, xs, niceTicks(1, ymax, 4), i => h.months_list[i].slice(0, 4), v => fmt(v, 1))
    + ids.map(id => `<path d="${path([[0, 1], ...h.growth[id].map((v, i) => [i + 1, v])], f)}" class="line" style="stroke:${COLORS[id]};stroke-dasharray:${DASH[id]}"/>`).join('') + '</svg>';
  return card(T.charts.growthTitle, svg, T.charts.histNote, legend(ids));
}
export function drawdownChart(h) {
  if (!h?.drawdown) return '';
  const ids = Object.keys(h.drawdown), n = h.months_list.length, ymin = Math.min(...ids.flatMap(id => h.drawdown[id])) * 1.1;
  const f = frame(0, n, ymin, 0), xs = [0, 22, 46, 70, 94].filter(i => i < n);
  const svg = svgOpen(T.charts.ddAria) + axes(f, xs, niceTicks(ymin, 0, 4), i => h.months_list[i].slice(0, 4), v => pct(v))
    + ids.map(id => `<path d="${path(h.drawdown[id].map((v, i) => [i + 1, v]), f)}" class="line" style="stroke:${COLORS[id]};stroke-dasharray:${DASH[id]}"/>`).join('') + '</svg>';
  return card(T.charts.ddTitle, svg, T.charts.histNote, legend(ids));
}
// 5. Риск и рост: волатильность против CAGR.
export function scatterChart(h) {
  if (!h?.portfolios) return '';
  const ids = Object.keys(h.portfolios), P = h.portfolios;
  const xmax = Math.max(...ids.map(id => P[id].vol)) * 1.15, ymin = Math.min(...ids.map(id => P[id].cagr)) * 0.95, ymax = Math.max(...ids.map(id => P[id].cagr)) * 1.04;
  const f = frame(0, xmax, ymin, ymax);
  const svg = svgOpen(T.charts.scatterAria) + axes(f, niceTicks(0, xmax, 4), niceTicks(ymin, ymax, 4), v => pct(v), v => pct(v, 0))
    + `<text x="${W - R}" y="${H - 4}" text-anchor="end" class="axt">${safe(T.charts.xVol)}</text><text x="${L + 4}" y="${TOP + 10}" class="axt">${safe(T.charts.yCagr)}</text>`
    + ids.map(id => `<circle cx="${f.x(P[id].vol)}" cy="${f.y(P[id].cagr)}" r="7" style="fill:${COLORS[id]}"/><text x="${f.x(P[id].vol) + 10}" y="${f.y(P[id].cagr) + 4}" class="lbl">${id.replace('M', T.charts.M)}</text>`).join('') + '</svg>';
  return card(T.charts.scatterTitle, svg, T.charts.scatterNote);
}
