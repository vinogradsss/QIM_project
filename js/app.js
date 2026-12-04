// Сайт v5: показывает готовые числа из data/*.json. Ничего не считает и не округляет (AGENTS.md п. 3).
import { safe, money, years, levelPct } from './format.js';
import { T } from './texts.js';
import { LANG, LOCALE } from './lang.js';
import { translate, METHOD_EN } from './i18n.js';
import { MIN_SUM, MAX_SUM, loadGrid, loadTerm, loadExtras, termCached, gridIndex, parseSum, m0Portfolio, historyTable, rateFigure, PORT_YEARS, PORT_MIN, PORT_MAX, loadPort, portCached, horizonAnySum, historyData, loadAllTerms } from './m0.js';
import { loadStudies, study } from './studies.js';
import { howTo } from './howto.js';
import { fanChart, termCurve, growthChart, drawdownChart, scatterChart } from './charts.js';

const LEVELS = ['0.50', '0.80', '0.90', '0.95'];
const ROUTES = ['home', 'calc', 'result', 'risk', 'method'];
const TIMEOUT_MS = 10000;
const FRESH_DAYS = 7; // ЖДЁТ решения владельца: сколько дней живая цена считается свежей
const MENU_TARGET = 10000000, MENU_YEARS = [2, 3, 5, 10], ALL_YEARS = Array.from({length: 20}, (_, i) => i + 1);
const state = { years: 5, level: '0.90', port: 'M0', target: MENU_TARGET, typed: null, rangeError: false, grid: null, index: null, data: null, error: false };
let FAN = null, STUDIES = null, AVAIL = null, ANALYSIS = null;
function renderAnalysis() {
  const box = document.getElementById('analysis-body');
  if (!ANALYSIS) { loadJson(`data/analysis/${LANG === 'en' ? 'en' : 'ru'}.json`).then(d => { ANALYSIS = d; route(); }, () => { box.innerHTML = `<p role="alert">${safe(T.loadError)}</p>`; }); return; }
  if (!box.dataset.done) { box.innerHTML = ANALYSIS.map((d, i) => study(d, i < 2, 'v5')).join(''); box.dataset.done = '1'; }
}
function renderStudies() {
  const box = document.getElementById('studies-body');
  if (!STUDIES) { loadStudies(loadJson).then(d => { STUDIES = d; route(); }, () => { box.innerHTML = `<p role="alert">${safe(T.loadError)}</p>`; }); return; }
  if (!box.dataset.done) { box.innerHTML = STUDIES.map((d, i) => study(d, i === 0)).join(''); box.dataset.done = '1'; }
}
function dashCharts(p, c, horizonYears) {
  if (!state.grid) return '';
  const i = gridIndex(state.grid, state.target), k = state.level;
  const pts = []; for (let y = 1; y <= 20; y++) { const t = termCached(y); if (t) pts.push([y, t.shown_kzt[k][i]]); }
  const portPoint = p && p.id !== 'M0' && p.available?.[k] && c ? [horizonYears, c.shown, p.id] : null;
  const fan = FAN?.terms?.[String(horizonYears)];
  const parts = [termCurve(pts, k, horizonYears, portPoint), fanChart(fan, k, state.target)].filter(Boolean);
  return parts.length ? `<div class="charts-grid">${parts.join('')}</div>` : '';
}
const historyCharts = () => { const h = historyData(); const parts = [growthChart(h), drawdownChart(h), scatterChart(h)].filter(Boolean); return parts.length ? `<section class="history"><div class="charts-grid">${parts.join('')}</div></section>` : ''; };
const menuMode = () => state.target === MENU_TARGET && MENU_YEARS.includes(state.years);
const $ = sel => document.querySelector(sel);

// Загрузка JSON с таймаутом (идея из frontend/api.js сайта v4; сервера нет, только файлы).
export async function loadJson(url, fetchImpl = fetch, ms = TIMEOUT_MS) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetchImpl(url, { signal: ctrl.signal, cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally { clearTimeout(timer); }
}

// Пара (сумма, срок) посчитана, только если она есть в index.json.
export function horizonFor(index, data, y) {
  if (!index || !data) return null;
  const listed = index.computed.some(c => c.target_kzt === data.target_kzt && c.horizon_years === y);
  return listed ? data.horizons.find(h => h.horizon_years === y) ?? null : null;
}

// Живая цена свежая, если её дата не старше FRESH_DAYS. Иначе показывается замороженная (решение 21:10 п. 9).
export function livePrices(prices, now = new Date()) {
  if (!prices?.price_date) return null;
  const [d, m, y] = prices.price_date.split('.').map(Number);
  const age = (now - new Date(y, m - 1, d)) / 86400000;
  return age >= 0 && age <= FRESH_DAYS ? prices : null;
}

function hasText(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function hasUsablePortfolio(p) {
  if (!/^M[0-5]$/.test(p?.id) ||
      !['deposit', 'etf', 'kase'].every(asset => Number.isInteger(p.weights_pct?.[asset]))) return false;
  return LEVELS.every(level => {
    const available = p.available?.[level];
    if (p.contribution_kzt === null) return available === false;
    if (typeof available !== 'boolean' || (!Number.isInteger(p.contribution_kzt?.[level]?.shown) || !Number.isInteger(p.contribution_kzt?.[level]?.raw))) return false;
    if (!available) {
      const reason = p.unavailable_reason?.[level];
      return ['etf', 'kase'].includes(reason?.block) && Number.isInteger(reason.block_kzt) &&
        Number.isInteger(reason.cheapest_kzt) && hasText(reason.price_date);
    }
    if (p.id === 'M0') return true;
    const interval = p.buy_every_months?.[level];
    return hasText(interval?.basket) && hasText(interval?.VTI);
  });
}

function hasUsableMenu(index, data) {
  const active = index?.horizon_field_years?.active;
  const basis = data?.basis;
  if (!Array.isArray(active) || !active.length || !Array.isArray(index.computed) ||
      index.computed.length !== active.length || new Set(active).size !== active.length ||
      !Array.isArray(data?.horizons) || data.horizons.length !== active.length || !Number.isInteger(data.target_kzt) ||
      index.targets[0].target_kzt !== data.target_kzt || !hasText(basis?.window) ||
      !Number.isInteger(basis.scenarios) || !Number.isInteger(basis.seeds)) return false;
  return active.every(year => {
    const horizon = Number.isInteger(year) && horizonFor(index, data, year);
    return horizon && typeof horizon.deposit_only === 'boolean' && typeof horizon.stress_applicable === 'boolean' &&
      Object.hasOwn(T.badge, horizon.horizon_label) && Array.isArray(horizon.portfolios) &&
      (year !== 10 || Number.isInteger(horizon.range_kzt?.['0.90']?.M0?.shown)) &&
      horizon.portfolios.every(hasUsablePortfolio) &&
      horizon.portfolios.some(p => p.id === 'M0' && LEVELS.every(level => p.available[level]));
  });
}

const portfolioName = id => id.replace('M', 'М');
const link = (page, port = state.port) => `#${page}/${state.years}/${port}/${state.level}/${state.target}`;

function themeSetup() {
  const prefersDark = matchMedia('(prefers-color-scheme: dark)');
  let preference;
  try { preference = localStorage.getItem('qim-theme'); } catch {}
  const apply = () => {
    const dark = preference ? preference === 'dark' : prefersDark.matches;
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    $('#theme').setAttribute('aria-pressed', String(dark));
    $('#theme').title = LANG === 'en' ? (dark ? 'Switch to light theme' : 'Switch to dark theme') : (dark ? 'Включить светлую тему' : 'Включить тёмную тему');
  };
  $('#theme').onclick = () => {
    preference = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem('qim-theme', preference); } catch {}
    apply();
  };
  prefersDark.addEventListener('change', apply);
  apply();
}

function controls(h) {
  const shownGoal = String(state.typed ?? state.target).replace(/\B(?=(\d{3})+(?!\d))/g, LANG === 'en' ? ',' : ' ');
  return `<div class="controls"><div class="goal"><label for="goal-input">${T.m0.goalLabel}</label><input id="goal-input" class="goal-input" inputmode="numeric" autocomplete="off" value="${safe(shownGoal)}" aria-describedby="goal-hint"><small id="goal-hint">${state.rangeError ? `<b role="alert">${T.m0.outOfRange}</b>` : T.m0.goalHint}</small></div>
    <fieldset class="term"><legend id="term-legend">Срок, лет</legend><div class="term-slider"><output id="term-out" for="term-range">${years(state.years)}</output><input id="term-range" aria-labelledby="term-legend" type="range" name="term" min="1" max="20" step="1" value="${state.years}" aria-valuetext="${years(state.years)}" style="--p:${((state.years-1)/19*100).toFixed(2)}%"><div class="term-ticks" id="term-ticks" aria-hidden="true">${[1,5,10,15,20].map(y => `<span style="left:${((y-1)/19*100).toFixed(2)}%">${y}</span>`).join('')}</div></div></fieldset>
    <fieldset><legend>Уровень сценариев</legend><div class="switch">${LEVELS.map(k =>
      `<label><input type="radio" name="level" value="${k}" ${k === state.level ? 'checked' : ''}><span>${levelPct(k)} %</span></label>`).join('')}</div></fieldset></div>`;
}

function chart(portfolio) {
  const contributions = portfolio.contribution_kzt;
  if (!contributions) return '<div class="chart"><p>Для этого портфеля взносы на выбранный срок отсутствуют в меню.</p></div>';
  const peak = Math.max(...LEVELS.map(k => contributions[k].shown));
  const interval = 10 ** Math.max(0, Math.floor(Math.log10(peak)) - 1);
  const mid = Math.ceil(peak / (2 * interval)) * interval;
  return `<figure class="chart"><figcaption>Взнос по уровням</figcaption><div class="axis-label">тыс. ₸ в месяц</div>
    <div class="plot"><div class="ticks">${[2*mid,mid,0].map(v => `<span>${(v/1000).toLocaleString(LOCALE)}</span>`).join('')}</div>
    <div class="bars">${LEVELS.map(k => {
      if (!portfolio.available[k]) {
        return `<button class="column off-column" data-level="${k}" aria-pressed="${k === state.level}" aria-label="Уровень ${levelPct(k)} %, недоступен"><span class="off-marker">×</span><span class="x-label">${levelPct(k)} %</span></button>`;
      }
      const value = contributions[k].shown;
      return `<button class="column" data-level="${k}" aria-pressed="${k === state.level}" aria-label="Уровень ${levelPct(k)} %, взнос ${money(value)}"><span class="bar" style="--height:${value / (2 * mid) * 100}%"><span class="bar-num">${(value/1000).toLocaleString(LOCALE)}</span></span><span class="x-label">${levelPct(k)} %</span></button>`;
    }).join('')}</div></div><div class="x-axis">Доля сценариев модели${LEVELS.some(k => !portfolio.available[k]) ? ' · × недоступно' : ''}</div></figure>`;
}

const assets = [['deposit','Вклад'],['etf','ETF'],['kase','KASE']];
function allocation(p) {
  return `<div class="allocation" aria-hidden="true">${assets.map(([id]) => `<i class="${id}" style="flex:${p.weights_pct[id]}"></i>`).join('')}</div>`;
}
function evidenceURL(port) {
  const params = new URLSearchParams({years: state.years, portfolio: port, level: levelPct(state.level)});
  return './research.html?' + params.toString();
}
function proof(c, port) {
  if (state.synthetic) return `<details class="proof"><summary>Как получена сумма</summary>${Number.isInteger(c.raw) ? `<div><span>Взнос до округления <b>${money(c.raw)}</b></span><span>После округления <b>${money(c.shown)}</b></span></div>` : ''}<p>${safe(T.port.how)}</p></details>`;
  return `<details class="proof"><summary>Как получена сумма</summary><div><span>Исходный взнос <b>${money(c.raw)}</b></span><span>После округления <b>${money(c.shown)}</b></span></div><p>Округление вверх до трёх значащих цифр с шагом не меньше 10 ₸.</p><a href="${evidenceURL(port)}">Исходные данные по прогонам</a></details>`;
}
// Подсказка: с какой цели или на каком сроке портфель становится доступен (поиск по готовым данным, без расчётов).
function availHint(p) {
  const th = AVAIL?.from_kzt?.[state.level]?.[p.id]; if (!th) return null;
  const here = th[String(state.years)];
  const terms = Object.keys(th).map(Number).filter(t => t < state.years && th[t] !== null && state.target >= th[t]);
  const term = terms.length ? Math.max(...terms) : null;
  if (!here && !term) return null;
  return { goal: here && here > state.target && here <= MAX_SUM ? here : null, term };
}
function availLinks(p) {
  const h = availHint(p); if (!h) return '';
  const a = [];
  if (h.goal) a.push(`<a href="#result/${state.years}/${p.id}/${state.level}/${h.goal}">${safe(T.availGoal(money(h.goal)))}</a>`);
  if (h.term) a.push(`<a href="#result/${h.term}/${p.id}/${state.level}/${state.target}">${safe(T.availTerm(years(h.term)))}</a>`);
  return a.length ? `<span class="avail-hint">${safe(T.availLead)} ${a.join(` ${safe(T.availOr)} `)}</span>` : '';
}
function unavailableReason(p) {
  if (!p.contribution_kzt) return T.greyReason;
  const r = p.unavailable_reason[state.level];
  return T.reason(r.block,money(r.block_kzt),money(r.cheapest_kzt),r.price_date);
}
function tickers(w) {
  if (!w) return '';
  const parts = [];
  if (w.etf > 0) parts.push('ETF: VTI, VEA, VWO');
  if (w.kase > 0) parts.push(LANG === 'en' ? 'KASE: HSBK, CCBN, KSPI, KCEL, KEGC, KZAP, KZTO, KMGZ' : 'KASE: HSBK, CCBN, KSPI, KCEL, KEGC, KZAP, KZTO, KMGZ');
  return parts.length ? `<span class="tick">${parts.join(' · ')}</span>` : '';
}
function portfolioRow(p) {
  const k = state.level, available = p.available[k], c = p.contribution_kzt?.[k];
  const why = available ? '' : unavailableReason(p);
  const selected = p.id === state.port;
  return `<tr class="${selected ? 'chosen-row' : ''}" ${available ? `data-result="${link('result',p.id)}"` : ''}><th scope="row">${available ? `<a href="${link('result',p.id)}" ${selected ? 'aria-current="true"' : ''} aria-label="Показать расчёт портфеля ${portfolioName(p.id)}">${portfolioName(p.id)}</a>` : portfolioName(p.id)}${selected ? '<small>Выбран</small>' : ''}</th><td>${allocation(p)}<span class="mix">${safe(T.composition(p.weights_pct))}</span>${tickers(p.weights_pct)}</td>
    <td class="payment">${available ? money(c.shown) : 'Недоступен'}${why ? `<small>${safe(why)}</small>${availLinks(p)}` : ''}</td>
    <td>${available ? `<a class="row-link" href="${link('risk',p.id)}" aria-label="Риски портфеля ${portfolioName(p.id)}">Риски</a>` : '—'}</td></tr>`;
}
export function dashboard(h) {
  const p = h.portfolios.find(p => p.id === state.port) ?? h.portfolios[0];
  const k = state.level, available = p.available[k], name = portfolioName(p.id);
  const c = p.contribution_kzt?.[k];
  const edge = p.id === 'M0' && h.horizon_years === 10 && k === '0.90' ? h.range_kzt?.[k]?.M0 ?? null : null;
  const amount = available
    ? `<h2><span class="context">При уровне ${levelPct(k)} % расчётный взнос —</span><span class="amount">${money(c.shown).slice(0,-2)} <em>₸</em></span><span class="monthly">в месяц</span></h2>`
    : `<h2><span class="context">${LANG === 'en' ? `At the ${levelPct(k)}% level` : `При уровне ${levelPct(k)} %`}</span><span class="closed-title">Портфель недоступен</span></h2><p class="closed-reason">${safe(unavailableReason(p))}</p>${availLinks(p).replace('avail-hint','avail-hint hero-proof')}`;
  return controls(h) + `<section class="hero"><div class="answer"><div class="hero-meta"><span class="indicator"></span>${h.deposit_only ? T.depositOnly : T.badge[h.horizon_label]}<span> / </span>${name} · ${safe(T.composition(p.weights_pct))}</div>
    ${amount}${c && !h.synthetic ? `<a class="hero-proof" href="${evidenceURL(p.id)}">Проверить расчёт</a>` : ''}</div>${chart(p)}</section>
    ${edge ? `<p class="aside-note">${safe(T.range(money(edge.shown)))}</p>` : ''}${h.synthetic ? synthNotes(h) : ''}
    ${dashCharts(p, c, h.horizon_years)}
    <div class="under-hero">${available ? proof(c,p.id) : ''}<span>${name} · ${years(state.years)} · ${levelPct(k)} %</span></div>
    <section id="comparison"><div class="section-title"><h2>Портфели</h2><span>${years(state.years)} · уровень ${levelPct(state.level)} %</span></div>
    <div class="paper">${h.deposit_only ? `<div class="single"><h3>${portfolioName('M0')} · ${safe(T.depositOnly)}</h3><p>${safe(T.depositOnlyNote)}</p><a href="${link('risk','M0')}">Риски вклада</a></div>` :
    `<table><thead><tr><th>Портфель</th><th>Состав</th><th>Взнос в месяц</th><th><span class="sr">Подробности</span></th></tr></thead><tbody>${h.portfolios.map(portfolioRow).join('')}</tbody></table>`}</div></section>${available && c ? howTo(p.id, c.shown, name, p.buy_every_months?.[k]) : ''}${checksView()}`;
}

function checksView() {
  const checks = state.study?.checks;
  if (!checks) return '';
  return `<section class="checks"><div class="section-title"><h2>Что проверили</h2><a href="./research.html">Открыть исследование</a></div><div class="check-grid">
    <div><strong>${checks.menuCells} ячеек</strong><p>Повторный расчёт меню. Максимальное расхождение — ${money(checks.maxDifference)}.</p></div>
    <div><strong>${checks.windowTests} проверки</strong><p>Положение кризисных окон в сценариях.</p></div>
    <div><strong>${checks.months} месяцев</strong><p>История модели с марта 2016 по декабрь 2024 года.</p></div></div></section>`;
}

function stressFigure(h,p) {
  if (!h.stress_applicable) return `<p>${h.synthetic && h.horizon_years > 10 ? 'Для этого срока стресс не рассчитывался.' : T.stressNA}</p>`;
  const rows = p.id === 'M0' ? state.study?.deposit : state.study?.risky;
  if (!rows) return `<p>${T.loadError}</p>`;
  const axis = value => ((value + 5) / 30) * 100;
  const pct = n => (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n).toLocaleString(LOCALE);
  return `<figure class="stress-figure"><figcaption>Изменение взноса при уровне 90 %, %</figcaption>
    ${rows.map(({label,lo,hi}) => `<div class="range-row"><div><span>${safe(label)}</span><b>${pct(lo)}…${pct(hi)} %</b></div><div class="track" aria-hidden="true"><i style="left:${axis(lo)}%;width:${axis(hi)-axis(lo)}%"></i></div></div>`).join('')}
    <div class="risk-axis" aria-hidden="true">${[-5,0,5,10,15,20,25].map(n=>`<span style="left:${axis(n)}%">${pct(n)}</span>`).join('')}</div>
    <p>${p.id === 'M0' ? 'Диапазон для вклада М0' : 'Диапазоны по проверенным портфелям с бумагами'} на сроках 3, 5 и 10 лет. Каждый сценарий сравнивается со своей базой без кризиса.${h.stress_10m_only ? ' ' + T.port.stress10 : ''}</p></figure>`;
}
function riskView(h) {
  const available = h.portfolios.filter(p => p.available[state.level]);
  const p = h.portfolios.find(p => p.id === state.port);
  if (!p.available[state.level]) return `<p class="paper single">${portfolioName(p.id)} · Недоступен. ${safe(unavailableReason(p))} ${availLinks(p)} <a href="${link('result')}">К выбору уровня и портфеля</a></p>`;
  const name = portfolioName(p.id), buy = p.buy_every_months?.[state.level];
  return `<p><a href="${link('result')}">К расчёту</a> · ${years(state.years)} · уровень ${levelPct(state.level)} %</p>
    <nav class="picks" aria-label="Портфель">${available.map(row => `<a href="${link('risk',row.id)}" ${row.id === p.id ? 'aria-current="page"' : ''}>${portfolioName(row.id)}</a>`).join('')}</nav>
    <div class="risk-layout"><article class="paper"><h2>${name} · Состав</h2>${allocation(p)}<p>${safe(T.composition(p.weights_pct))}</p>${proof(p.contribution_kzt[state.level],p.id)}</article>
    <article class="paper stress-card"><h2>${T.stressTitle}</h2>${stressFigure(h,p)}</article>
    <article class="paper"><h2>${T.buyTitle}</h2><p>${safe(buy ? T.buy(name,years(state.years),buy.basket,buy.VTI,levelPct(state.level)) : p.id === 'M0' ? T.buyDeposit : T.port.buyOnly10)}</p></article></div>`;
}

// ---- Режим «только вклад»: любая сумма и сроки 1–20 лет (готовые числа из data/m0/)
function m0Badge(term) {
  return term.horizon_years <= 2 ? T.depositOnly : T.badge[term.horizon_label];
}
function m0Notes(term) {
  const notes = [];
  if (state.typed !== null && state.typed !== state.target) notes.push(T.m0.roundedTo(money(state.target)));
  if (term.horizon_years === 1) notes.push(T.m0.oneYear);
  if (term.beyond_history) notes.push(T.m0.beyond);
  if (term.horizon_years > 5) notes.push(T.projection);
  return notes.map(n => `<p class="aside-note">${safe(n)}</p>`).join('');
}
function m0Dashboard(term) {
  const i = gridIndex(state.grid, state.target), p = m0Portfolio(term, i), k = state.level, c = p.contribution_kzt[k];
  const toMenu = `#result/5/M0/${state.level}/${MENU_TARGET}`;
  return controls() + `<section class="hero"><div class="answer"><div class="hero-meta"><span class="indicator"></span>${safe(m0Badge(term))}<span> / </span>М0 · ${safe(T.composition(p.weights_pct))}</div>
    <h2><span class="context">${safe(money(state.target))} за ${safe(years(state.years))}. При уровне ${levelPct(k)} % расчётный взнос —</span><span class="amount">${money(c.shown).slice(0,-2)} <em>₸</em></span><span class="monthly">в месяц</span></h2></div>${chart(p)}</section>
    ${m0Notes(term)}
    ${dashCharts(p, c, term.horizon_years)}
    <section id="comparison"><div class="section-title"><h2>Портфели</h2><span>${years(state.years)} · уровень ${levelPct(k)} %</span></div>
    <div class="paper single"><p>${safe(T.m0.onlyDeposit)}</p><a href="${toMenu}">${safe(T.m0.toMenu)}</a></div></section>${howTo('M0', c.shown, portfolioName('M0'), null)}${checksView()}`;
}
function m0RiskView(term) {
  const stress = MENU_YEARS.includes(state.years) && state.years >= 3 ? stressFigure({stress_applicable: true}, {id: 'M0'}) : `<p>${safe(state.years < 3 ? T.stressNA : 'Для этого срока стресс не рассчитывался.')}</p>`;
  return `<p><a href="${link('result','M0')}">К расчёту</a> · ${safe(money(state.target))} · ${years(state.years)} · уровень ${levelPct(state.level)} %</p>
    <div class="risk-layout"><article class="paper"><h2>М0 · Состав</h2><p>${safe(T.composition({deposit:100, etf:0, kase:0}))}</p><p>${safe(T.buyDeposit)}</p></article>
    <article class="paper stress-card"><h2>${T.stressTitle}</h2>${stress}</article>${rateFigure(state.years)}</div>${historyCharts()}${historyTable()}`;
}
const portMode = () => !menuMode() && PORT_YEARS.includes(state.years) && state.target >= PORT_MIN && state.target <= PORT_MAX;
function weightsFromMenu() {
  const h = state.data?.horizons?.find(x => x.portfolios.length === 6);
  return h ? Object.fromEntries(h.portfolios.map(p => [p.id, p.weights_pct])) : null;
}
function synthNotes(h) {
  const notes = [];
  if (state.typed !== null && state.typed !== state.target) notes.push(T.m0.roundedTo(money(state.target)));
  if (h.beyond_history) notes.push(T.m0.beyond);
  if (h.horizon_years > 5) notes.push(T.projection);
  return notes.map(n => `<p class="aside-note">${safe(n)}</p>`).join('');
}
function renderPort(page, box) {
  const pt = portCached(state.years), term = termCached(state.years), w = weightsFromMenu();
  if (!pt || !term || !w) {
    if (!keepBusy(box)) box.innerHTML = `<p role="status">${safe(T.m0.loading)}</p>`;
    if (!w) { if (state.error) box.innerHTML = `<p role="alert">${safe(T.loadError)}</p>`; else setTimeout(route, 500); return; }
    Promise.all([loadPort(loadJson, state.years), loadTerm(loadJson, state.years)]).then(route, () => { box.innerHTML = `<p role="alert">${safe(T.loadError)}</p>`; });
    return;
  }
  state.synthetic = true;
  const h = horizonAnySum(pt, term, state.grid, state.target, w);
  if (!h) { box.innerHTML = `<p>${safe(T.noData)}</p>`; return; }
  if (!h.portfolios.some(p => p.id === state.port)) state.port = 'M0';
  box.setAttribute('aria-busy', 'false');
  box.innerHTML = page === 'risk' ? riskView(h) + historyCharts() + historyTable() : dashboard(h);
}
function renderM0(page, box) {
  if (!state.grid) { box.innerHTML = state.error ? `<p role="alert">${safe(T.loadError)}</p>` : '<p role="status">Загрузка расчёта…</p>'; return; }
  const snapped = state.grid.sums_kzt[gridIndex(state.grid, state.target)];
  if (snapped !== state.target) { state.typed = state.target; state.target = snapped; history.replaceState(null,'',link(page === 'risk' ? 'risk' : 'result')); }
  const term = termCached(state.years);
  if (!term) {
    if (!keepBusy(box)) box.innerHTML = `<p role="status">${safe(T.m0.loading)}</p>`;
    loadTerm(loadJson, state.years).then(route, () => { box.innerHTML = `<p role="alert">${safe(T.loadError)}</p>`; });
    return;
  }
  if (portMode()) { renderPort(page, box); return; }
  state.port = 'M0';
  box.setAttribute('aria-busy', 'false');
  box.innerHTML = page === 'risk' ? m0RiskView(term) : m0Dashboard(term);
}
function route() {
  const id = document.activeElement?.id;
  routeInner(); translate(document.querySelector('main'));
  if (id) { const el = document.getElementById(id); if (el && el !== document.activeElement) el.focus({preventScroll:true}); }
  if (document.querySelector('.hero')) setTimeout(() => document.documentElement.classList.add('seen'), 400);
}
function keepBusy(box) { if (!box.querySelector('.controls')) return false; box.setAttribute('aria-busy','true'); return true; }
function routeInner() {
  const [key, year, port, level, target] = location.hash.slice(1).split('/');
  if (/^\d{6,9}$/.test(target ?? '') && +target >= MIN_SUM && +target <= MAX_SUM) state.target = +target;
  if (/^\d{1,2}$/.test(year ?? '')) state.years = +year;
  if (/^M[0-5]$/.test(port ?? '')) state.port = port;
  if (LEVELS.includes(level)) state.level = level;
  const page = ['method','risk','studies','analysis'].includes(key) ? key : 'dashboard';
  for (const id of ['dashboard','risk','method','studies','analysis']) document.getElementById(id).hidden = id !== page;
  document.querySelectorAll('header nav a').forEach(a => {
    const selected = a.hash === '#' + (page === 'dashboard' ? 'calc' : page);
    if (selected) a.setAttribute('aria-current','page'); else a.removeAttribute('aria-current');
  });
  if (page === 'method') return;
  if (page === 'studies') { renderStudies(); return; }
  if (page === 'analysis') { renderAnalysis(); return; }
  const box = document.getElementById(page + '-body');
  if (!ALL_YEARS.includes(state.years)) state.years = 5;
  state.synthetic = false;
  if (!menuMode()) { renderM0(page, box); return; }
  const h = state.data && horizonFor(state.index,state.data,state.years);
  if (h && !h.portfolios.some(p => p.id === state.port)) {
    state.port = 'M0';
    history.replaceState(null,'',link(page === 'risk' ? 'risk' : 'result'));
  }
  box.setAttribute('aria-busy', String(!state.data && !state.error));
  if (state.error) box.innerHTML = `<p role="alert">${safe(T.loadError)}</p>`;
  else if (!state.data) box.innerHTML = '<p role="status">Загрузка расчёта…</p>';
  else if (!h) box.innerHTML = `<p>${safe(T.noData)}</p><a href="#calc/5/M0/0.90">К расчёту</a>`;
  else box.innerHTML = page === 'risk' ? riskView(h) + historyCharts() + historyTable() : dashboard(h);
}
function setGoal(text) {
  const v = parseSum(text);
  if (!state.grid || !Number.isFinite(v) || v < MIN_SUM || v > MAX_SUM) { state.rangeError = true; route(); return; }
  const i = gridIndex(state.grid, v);
  state.rangeError = false; state.typed = v; state.target = state.grid.sums_kzt[i];
  history.replaceState(null,'',link('result'));
  route();
  $('#goal-input')?.focus({preventScroll:true});
}
function selectControl(type, value, focusSelector) {
  if (type === 'term') state.years = Number(value);
  else state.level = value;
  history.replaceState(null,'',link('result'));
  route();
  $(focusSelector)?.focus({preventScroll:true});
}
function langSetup() {
  const a = $('#lang'); if (!a) return;
  const other = LANG === 'en' ? 'ru' : 'en';
  a.textContent = other.toUpperCase(); a.setAttribute('lang', other);
  a.setAttribute('aria-label', other === 'en' ? 'English version' : 'Русская версия');
  const go = () => { a.href = `?lang=${other}${location.hash}`; };
  go(); addEventListener('hashchange', go);
  if (LANG === 'en') {
    document.documentElement.lang = 'en'; document.title = 'QIM — Savings plan';
    const m = document.querySelector('.method-copy'); if (m) m.innerHTML = METHOD_EN;
    translate(document.body);
  }
}
async function start() {
  langSetup();
  themeSetup();
  addEventListener('hashchange', () => { state.rangeError = false; route(); window.scrollTo(0,0); });
  $('#dashboard-body').onchange = ({target}) => {
    if (target.id === 'goal-input') { setGoal(target.value); return; }
    if (target.name === 'term') { selectControl('term',target.value,'#term-range'); return; }
    if (target.name === 'level') selectControl('level',target.value,`input[name="level"][value="${target.value}"]`);
  };
  $('#dashboard-body').oninput = ({target}) => {
    if (target.id !== 'term-range') return;
    const n = Number(target.value), t = years(n);
    target.style.setProperty('--p', ((n-1)/19*100).toFixed(2)+'%'); target.setAttribute('aria-valuetext', t);
    const o = $('#term-out'); if (o) o.textContent = t;
  };
  $('#dashboard-body').onclick = ({target}) => {
    const row = target.closest('tr[data-result]');
    if (row && !target.closest('a')) { location.hash = row.dataset.result; return; }
    const button = target.closest('button[data-level]');
    if (button) selectControl('level',button.dataset.level,`button[data-level="${button.dataset.level}"]`);
  };
  route();
  Promise.all([loadGrid(loadJson), loadExtras(loadJson)]).then(([grid]) => { state.grid = grid; route(); return loadAllTerms(loadJson); }).then(route).catch(() => {});
  loadJson('data/m0_fan.json').then(f => { FAN = f; route(); }).catch(() => {});
  loadJson('data/port/available_from.json').then(a => { AVAIL = a; route(); }).catch(() => {});
  try {
    const index = await loadJson('data/index.json');
    const file = index?.targets?.[0]?.file;
    if (!/^target_\d+\.json$/.test(file)) throw new Error('Invalid menu');
    const data = await loadJson('data/' + file);
    if (!hasUsableMenu(index,data)) throw new Error('Incomplete menu');
    const study = await loadJson('data/study.json').catch(() => null);
    Object.assign(state,{index,data,study});
  } catch { state.error = true; }
  route();
}
if (typeof document !== 'undefined') start();
