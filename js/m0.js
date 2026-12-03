// Вклад М0 на любую сумму и сроки 1–20 лет + исторические показатели портфелей + ставка вклада в сценариях.
// Все числа готовые (data/m0/*.json, data/history_metrics.json, data/deposit_rate.json); здесь только поиск и оформление.
import { safe, money, years, levelPct } from './format.js';
import { T } from './texts.js';
import { LOCALE } from './lang.js';

export const MIN_SUM = 500000, MAX_SUM = 500000000;
const cache = { grid: null, terms: {}, history: null, rate: null };

export async function loadGrid(loadJson) { return cache.grid ??= await loadJson('data/m0/grid.json'); }
export async function loadTerm(loadJson, y) { return cache.terms[y] ??= await loadJson(`data/m0/term_${y}.json`); }
export async function loadExtras(loadJson) {
  cache.history ??= await loadJson('data/history_metrics.json').catch(() => null);
  cache.rate ??= await loadJson('data/deposit_rate.json').catch(() => null);
  return cache;
}
export const termCached = y => cache.terms[y] ?? null;
export const historyData = () => cache.history;
export async function loadAllTerms(loadJson) { await Promise.all(Array.from({length: 20}, (_, i) => loadTerm(loadJson, i + 1).catch(() => null))); }

// Поиск в готовой сетке: первая сумма сетки не меньше введённой (бинарный поиск, без расчёта взноса).
export function gridIndex(grid, value) {
  const g = grid.sums_kzt; let lo = 0, hi = g.length - 1;
  if (value > g[hi]) return -1;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (g[mid] >= value) hi = mid; else lo = mid + 1; }
  return lo;
}
export const parseSum = text => { const d = String(text).replace(/[^\d]/g, ''); return d ? Number(d) : NaN; };

export function m0Portfolio(term, i) {
  const c = {}, a = {};
  for (const k of ['0.50','0.80','0.90','0.95']) { c[k] = { shown: term.shown_kzt[k][i] }; a[k] = true; }
  return { id: 'M0', contribution_kzt: c, available: a, weights_pct: { deposit: 100, etf: 0, kase: 0 } };
}

const pct = (v, d = 1) => v === null || v === undefined ? '—' : (v * 100).toLocaleString(LOCALE, { minimumFractionDigits: d, maximumFractionDigits: d }) + ' %';
const num = (v, d = 2) => v === null || v === undefined ? '—' : (Math.abs(v) < 0.005 ? 0 : v).toLocaleString(LOCALE, { minimumFractionDigits: d, maximumFractionDigits: d });
const loss = v => v === null || v === undefined ? '—' : v <= 0 ? T.hist.noLoss : pct(v);

export function historyTable() {
  const h = cache.history; if (!h) return '';
  const rows = [
    ['cagr', T.hist.cagr, v => pct(v)], ['vol', T.hist.vol, v => pct(v)], ['mdd', T.hist.mdd, v => v === 0 ? T.hist.noLoss : pct(v)],
    ['calmar', T.hist.calmar, v => num(v, 1)], ['sharpe', T.hist.sharpe, (v, p) => v === null ? '—' : `${num(v)} ± ${num(p.sharpe_se)}`],
    ['sortino', T.hist.sortino, v => num(v)], ['var95_m', T.hist.var, loss], ['cvar95_m', T.hist.cvar, loss],
    ['beta_vti', T.hist.beta, v => num(v)], ['corr_vti', T.hist.corr, v => num(v)],
  ];
  const ports = Object.keys(h.portfolios);
  return `<section class="history"><div class="section-title"><h2>${T.hist.title}</h2><span>${safe(h.window)} · ${h.months} ${T.hist.months}</span></div>
    <div class="paper history-wrap"><table class="history-table"><thead><tr><th>${T.hist.metric}</th>${ports.map(p => `<th>${p.replace('M','М')}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(([key, label, f]) => `<tr><th scope="row">${safe(label)}</th>${ports.map(p => `<td>${f(h.portfolios[p][key], h.portfolios[p])}</td>`).join('')}</tr>`).join('')}</tbody></table>
    <p class="caption">${safe(T.hist.caption)}</p><details class="proof"><summary>${T.hist.howTitle}</summary><ul>${T.hist.how.map(x => `<li>${safe(x)}</li>`).join('')}</ul></details></div></section>`;
}

export function rateFigure(maxYear = 20) {
  const r = cache.rate; if (!r) return '';
  const ys = r.years.filter(y => y.year <= maxYear);
  const top = Math.max(...ys.map(y => y.p90)), w = 100 / ys.length;
  const y = v => 100 - v / top * 100;
  const band = ys.map((p, i) => `${(i + .5) * w},${y(p.p90)}`).join(' ') + ' ' + ys.slice().reverse().map((p, i) => `${(ys.length - i - .5) * w},${y(p.p10)}`).join(' ');
  const mid = ys.map((p, i) => `${(i + .5) * w},${y(p.p50)}`).join(' ');
  return `<article class="paper rate-card"><h2>${T.rate.title}</h2>
    <svg class="rate-svg" viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label="${safe(T.rate.aria)}"><polygon points="${band}" class="rate-band"/><polyline points="${mid}" class="rate-mid"/></svg>
    <div class="rate-scale"><span>${pct(top, 0)}</span><span>0 %</span></div><div class="rate-axis"><span>${years(1)}</span><span>${years(ys.length)}</span></div>
    <p>${safe(T.rate.text(pct(ys[0].p50), ys.length, pct(ys.at(-1).p50), pct(ys.at(-1).p10), pct(ys.at(-1).p90)))}</p>
    <p class="caption">${safe(T.rate.caption)}</p></article>`;
}

// ---- Портфели М1–М5 на любую сумму 1–100 млн ₸ (сроки 3, 5, 10, 20 лет): data/port/term_Y.json
export const PORT_YEARS = [3, 5, 10, 20], PORT_MIN = 1000000, PORT_MAX = 100000000;
const ports = {};
export async function loadPort(loadJson, y) { return ports[y] ??= await loadJson(`data/port/term_${y}.json`); }
export const portCached = y => ports[y] ?? null;
// Собирает «горизонт» в том же виде, что меню 10 млн, из готовых чисел (поиск по индексу, без расчёта).
export function horizonAnySum(pt, m0term, grid, target, weights) {
  const i = pt.sums_kzt.indexOf(target); if (i < 0) return null;
  const LV = ['0.50','0.80','0.90','0.95'];
  const m0 = m0Portfolio(m0term, gridIndex(grid, target));
  for (const k of LV) m0.contribution_kzt[k].raw = null;
  m0.weights_pct = weights.M0;
  const list = [m0, ...Object.entries(pt.ports).map(([id, q]) => {
    const p = { id, weights_pct: weights[id], contribution_kzt: {}, available: {}, unavailable_reason: {}, buy_every_months: null };
    for (const k of LV) {
      p.contribution_kzt[k] = { raw: q[k].raw[i], shown: q[k].shown[i] };
      p.available[k] = q[k].available[i];
      const b = q[k].block[i];
      if (b) p.unavailable_reason[k] = { block: b[0], block_kzt: b[1], cheapest_kzt: b[0] === 'kase' ? pt.cheapest_kase_kzt : pt.cheapest_etf_kzt, price_date: pt.price_date };
    }
    return p;
  })];
  return { horizon_years: pt.horizon_years, horizon_label: pt.horizon_years <= 5 ? 'оценка' : 'проекция', deposit_only: false,
           stress_applicable: [3, 5, 10].includes(pt.horizon_years), stress_10m_only: true, portfolios: list, range_kzt: null, synthetic: true, is_node: pt.is_node[i], beyond_history: pt.horizon_months > 106 };
}
