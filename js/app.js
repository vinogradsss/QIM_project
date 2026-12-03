// Сайт v5: показывает готовые числа из data/*.json. Ничего не считает и не округляет (AGENTS.md п. 3).
import { safe, money, years, levelPct } from './format.js';
import { T } from './texts.js';

const LEVELS = ['0.50', '0.80', '0.90', '0.95'];
const ROUTES = ['home', 'calc', 'result', 'risk', 'method'];
const TIMEOUT_MS = 10000;
const FRESH_DAYS = 7; // ЖДЁТ решения владельца: сколько дней живая цена считается свежей
const state = { years: 5, level: '0.90', port: 'M0', index: null, data: null, error: false };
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
const link = (page, port = state.port) => `#${page}/${state.years}/${port}/${state.level}`;

function themeSetup() {
  const prefersDark = matchMedia('(prefers-color-scheme: dark)');
  let preference;
  try { preference = localStorage.getItem('qim-theme'); } catch {}
  const apply = () => {
    const dark = preference ? preference === 'dark' : prefersDark.matches;
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    $('#theme').setAttribute('aria-pressed', String(dark));
    $('#theme').title = dark ? 'Включить светлую тему' : 'Включить тёмную тему';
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
  return `<div class="controls"><div class="goal"><span>Цель накоплений</span><strong>${money(state.data.target_kzt)}</strong></div>
    <fieldset><legend>Срок, лет</legend><div class="switch">${state.index.horizon_field_years.active.map(y =>
      `<label><input type="radio" name="term" value="${y}" ${y === state.years ? 'checked' : ''}><span>${y}</span></label>`).join('')}</div></fieldset>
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
    <div class="plot"><div class="ticks">${[2*mid,mid,0].map(v => `<span>${(v/1000).toLocaleString('ru-RU')}</span>`).join('')}</div>
    <div class="bars">${LEVELS.map(k => {
      if (!portfolio.available[k]) {
        return `<button class="column off-column" data-level="${k}" aria-pressed="${k === state.level}" aria-label="Уровень ${levelPct(k)} %, недоступен"><span class="off-marker">×</span><span class="x-label">${levelPct(k)} %</span></button>`;
      }
      const value = contributions[k].shown;
      return `<button class="column" data-level="${k}" aria-pressed="${k === state.level}" aria-label="Уровень ${levelPct(k)} %, взнос ${money(value)}"><span class="bar" style="--height:${value / (2 * mid) * 100}%"><span class="bar-num">${(value/1000).toLocaleString('ru-RU')}</span></span><span class="x-label">${levelPct(k)} %</span></button>`;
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
  return `<details class="proof"><summary>Как получена сумма</summary><div><span>Исходный взнос <b>${money(c.raw)}</b></span><span>После округления <b>${money(c.shown)}</b></span></div><p>Округление вверх до трёх значащих цифр с шагом не меньше 10 ₸.</p><a href="${evidenceURL(port)}">Исходные данные по прогонам</a></details>`;
}
function unavailableReason(p) {
  if (!p.contribution_kzt) return T.greyReason;
  const r = p.unavailable_reason[state.level];
  return T.reason(r.block,money(r.block_kzt),money(r.cheapest_kzt),r.price_date);
}
function portfolioRow(p) {
  const k = state.level, available = p.available[k], c = p.contribution_kzt?.[k];
  const why = available ? '' : unavailableReason(p);
  const selected = p.id === state.port;
  return `<tr class="${selected ? 'chosen-row' : ''}" ${available ? `data-result="${link('result',p.id)}"` : ''}><th scope="row">${available ? `<a href="${link('result',p.id)}" ${selected ? 'aria-current="true"' : ''} aria-label="Показать расчёт портфеля ${portfolioName(p.id)}">${portfolioName(p.id)}</a>` : portfolioName(p.id)}${selected ? '<small>Выбран</small>' : ''}</th><td>${allocation(p)}<span class="mix">${safe(T.composition(p.weights_pct))}</span></td>
    <td class="payment">${available ? money(c.shown) : 'Недоступен'}${why ? `<small>${safe(why)}</small>` : ''}</td>
    <td>${available ? `<a class="row-link" href="${link('risk',p.id)}" aria-label="Риски портфеля ${portfolioName(p.id)}">Риски</a>` : '—'}</td></tr>`;
}
export function dashboard(h) {
  const p = h.portfolios.find(p => p.id === state.port) ?? h.portfolios[0];
  const k = state.level, available = p.available[k], name = portfolioName(p.id);
  const c = p.contribution_kzt?.[k];
  const edge = p.id === 'M0' && h.horizon_years === 10 && k === '0.90' ? h.range_kzt[k].M0 : null;
  const amount = available
    ? `<h2><span class="context">При уровне ${levelPct(k)} % расчётный взнос —</span><span class="amount">${money(c.shown).slice(0,-2)} <em>₸</em></span><span class="monthly">в месяц</span></h2>`
    : `<h2><span class="context">При уровне ${levelPct(k)} %</span><span class="closed-title">Портфель недоступен</span></h2><p class="closed-reason">${safe(unavailableReason(p))}</p>`;
  return controls(h) + `<section class="hero"><div class="answer"><div class="hero-meta"><span class="indicator"></span>${h.deposit_only ? T.depositOnly : T.badge[h.horizon_label]}<span> / </span>${name} · ${safe(T.composition(p.weights_pct))}</div>
    ${amount}${c ? `<a class="hero-proof" href="${evidenceURL(p.id)}">Проверить расчёт</a>` : ''}</div>${chart(p)}</section>
    ${edge ? `<p class="aside-note">${safe(T.range(money(edge.shown)))}</p>` : ''}
    <div class="under-hero">${available ? proof(c,p.id) : ''}<span>${name} · ${years(state.years)} · ${levelPct(k)} %</span></div>
    <section id="comparison"><div class="section-title"><h2>Портфели</h2><span>${years(state.years)} · уровень ${levelPct(state.level)} %</span></div>
    <div class="paper">${h.deposit_only ? `<div class="single"><h3>М0 · Только вклад</h3><p>${safe(T.depositOnlyNote)}</p><a href="${link('risk','M0')}">Риски вклада</a></div>` :
    `<table><thead><tr><th>Портфель</th><th>Состав</th><th>Взнос в месяц</th><th><span class="sr">Подробности</span></th></tr></thead><tbody>${h.portfolios.map(portfolioRow).join('')}</tbody></table>`}</div></section>${checksView()}`;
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
  if (!h.stress_applicable) return `<p>${T.stressNA}</p>`;
  const rows = p.id === 'M0' ? state.study?.deposit : state.study?.risky;
  if (!rows) return `<p>${T.loadError}</p>`;
  const axis = value => ((value + 5) / 30) * 100;
  const pct = n => (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n).toLocaleString('ru-RU');
  return `<figure class="stress-figure"><figcaption>Изменение взноса при уровне 90 %, %</figcaption>
    ${rows.map(({label,lo,hi}) => `<div class="range-row"><div><span>${safe(label)}</span><b>${pct(lo)}…${pct(hi)} %</b></div><div class="track" aria-hidden="true"><i style="left:${axis(lo)}%;width:${axis(hi)-axis(lo)}%"></i></div></div>`).join('')}
    <div class="risk-axis" aria-hidden="true">${[-5,0,5,10,15,20,25].map(n=>`<span style="left:${axis(n)}%">${pct(n)}</span>`).join('')}</div>
    <p>${p.id === 'M0' ? 'Диапазон для вклада М0' : 'Диапазоны по проверенным портфелям с бумагами'} на сроках 3, 5 и 10 лет. Каждый сценарий сравнивается со своей базой без кризиса.</p></figure>`;
}
function riskView(h) {
  const available = h.portfolios.filter(p => p.available[state.level]);
  const p = h.portfolios.find(p => p.id === state.port);
  if (!p.available[state.level]) return `<p class="paper single">${portfolioName(p.id)} · Недоступен. ${safe(unavailableReason(p))} <a href="${link('result')}">К выбору уровня и портфеля</a></p>`;
  const name = portfolioName(p.id), buy = p.buy_every_months?.[state.level];
  return `<p><a href="${link('result')}">К расчёту</a> · ${years(state.years)} · уровень ${levelPct(state.level)} %</p>
    <nav class="picks" aria-label="Портфель">${available.map(row => `<a href="${link('risk',row.id)}" ${row.id === p.id ? 'aria-current="page"' : ''}>${portfolioName(row.id)}</a>`).join('')}</nav>
    <div class="risk-layout"><article class="paper"><h2>${name} · Состав</h2>${allocation(p)}<p>${safe(T.composition(p.weights_pct))}</p>${proof(p.contribution_kzt[state.level],p.id)}</article>
    <article class="paper stress-card"><h2>${T.stressTitle}</h2>${stressFigure(h,p)}</article>
    <article class="paper"><h2>${T.buyTitle}</h2><p>${safe(buy ? T.buy(name,years(state.years),buy.basket,buy.VTI,levelPct(state.level)) : T.buyDeposit)}</p></article></div>`;
}
function route() {
  const [key, year, port, level] = location.hash.slice(1).split('/');
  if (/^\d{1,2}$/.test(year ?? '')) state.years = +year;
  if (/^M[0-5]$/.test(port ?? '')) state.port = port;
  if (LEVELS.includes(level)) state.level = level;
  const page = ['method','risk'].includes(key) ? key : 'dashboard';
  for (const id of ['dashboard','risk','method']) document.getElementById(id).hidden = id !== page;
  document.querySelectorAll('header nav a').forEach(a => {
    const selected = a.hash === '#' + (page === 'dashboard' ? 'calc' : page);
    if (selected) a.setAttribute('aria-current','page'); else a.removeAttribute('aria-current');
  });
  if (page === 'method') return;
  const box = document.getElementById(page + '-body');
  const h = state.data && horizonFor(state.index,state.data,state.years);
  if (h && !h.portfolios.some(p => p.id === state.port)) {
    state.port = 'M0';
    history.replaceState(null,'',link(page === 'risk' ? 'risk' : 'result'));
  }
  box.setAttribute('aria-busy', String(!state.data && !state.error));
  if (state.error) box.innerHTML = `<p role="alert">${safe(T.loadError)}</p>`;
  else if (!state.data) box.innerHTML = '<p role="status">Загрузка расчёта…</p>';
  else if (!h) box.innerHTML = `<p>${safe(T.noData)}</p><a href="#calc/5/M0/0.90">К расчёту</a>`;
  else box.innerHTML = page === 'risk' ? riskView(h) : dashboard(h);
}
function selectControl(type, value, focusSelector) {
  if (type === 'term') state.years = Number(value);
  else state.level = value;
  history.replaceState(null,'',link('result'));
  route();
  $(focusSelector)?.focus({preventScroll:true});
}
async function start() {
  themeSetup();
  addEventListener('hashchange', () => { route(); window.scrollTo(0,0); });
  $('#dashboard-body').onchange = ({target}) => {
    if (['term','level'].includes(target.name)) selectControl(target.name,target.value,`input[name="${target.name}"][value="${target.value}"]`);
  };
  $('#dashboard-body').onclick = ({target}) => {
    const row = target.closest('tr[data-result]');
    if (row && !target.closest('a')) { location.hash = row.dataset.result; return; }
    const button = target.closest('button[data-level]');
    if (button) selectControl('level',button.dataset.level,`button[data-level="${button.dataset.level}"]`);
  };
  route();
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
