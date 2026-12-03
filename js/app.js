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
    if (typeof available !== 'boolean' || !Number.isInteger(p.contribution_kzt?.[level]?.shown)) return false;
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

function show(route) {
  for (const r of ROUTES) {
    const el = document.getElementById(r);
    el.classList.toggle('on', r === route);
  }
  document.querySelectorAll('.top nav a').forEach(a => {
    const on = (a.dataset.route === 'calc' && ['calc', 'result', 'risk'].includes(route)) || a.dataset.route === route;
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  if (route === 'calc') renderCalc();
  if (route === 'result') renderResult();
  if (route === 'risk') renderRisk();
}

function route() {
  // Адрес вида #result/10/M2 — срок и портфель (для ссылок и проверок).
  const [r, y, p, l] = location.hash.replace('#', '').split('/');
  if (/^\d{1,2}$/.test(y ?? '')) state.years = Number(y);
  if (/^M[0-5]$/.test(p ?? '')) state.port = p;
  if (LEVELS.includes(l)) state.level = l;
  show(ROUTES.includes(r) ? r : 'home');
  window.scrollTo(0, 0);
}

function renderCalc() {
  const f = state.index?.horizon_field_years ?? { active: [2, 3, 5, 10] };
  if (!f.active.includes(state.years)) state.years = 5;
  const chips = f.active.map(y => `<label><input type="radio" name="yrs" value="${y}" ${y === state.years ? 'checked' : ''} aria-label="${safe(years(y))}"><span>${y}</span></label>`);
  $('#yrs').innerHTML = '<legend class="label">За сколько лет</legend>' + chips.join('');
  $('#yrs-hint').textContent = T.hint;
  $('#yrs').onchange = e => { state.years = Number(e.target.value); };
}

function msg(text) {
  return `<div class="msg" role="status"><p>${safe(text)}</p><a class="btn-2" href="#calc">${safe(T.change)}</a></div>`;
}

function head(h) {
  const label = h ? (h.deposit_only ? `<span class="badge">${safe(T.depositOnly)}</span>` : '')
    + `<span class="badge">${safe(T.badge[h.horizon_label] ?? h.horizon_label)}</span>` : '';
  return `<div class="res-head"><p class="what">${safe(money(state.data?.target_kzt ?? 10000000))} за ${safe(years(state.years))}</p><a class="btn-2" href="#calc">${safe(T.change)}</a>${label}</div>`;
}

function caption() {
  const b = state.data.basis;
  return `<p class="caption">Оценено на окне ${safe(b.window)}, по ${b.scenarios.toLocaleString('ru-RU')} сценариев в каждом из ${b.seeds} прогонов. Данные до декабря 2024 года. Не прогноз и не обещание доходности.</p>`;
}

function renderResult() {
  const box = $('#result-body');
  if (state.error) { box.innerHTML = msg(T.loadError); return; }
  if (!state.data) { box.innerHTML = '<div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div>'; return; }
  const h = horizonFor(state.index, state.data, state.years);
  if (!h) { box.innerHTML = head(null) + msg(T.noData); return; }
  if (!h.portfolios.some(p => p.id === state.port)) state.port = 'M0';
  const m0 = h.portfolios.find(p => p.id === 'M0');
  const pct = levelPct(state.level);
  const steps = LEVELS.map(k => `<label class="step"><input type="radio" name="lvl" value="${k}" ${k === state.level ? 'checked' : ''}><span class="box"><b>${levelPct(k)} %</b><span class="v">${safe(money(m0.contribution_kzt[k].shown))}</span><em>${safe(T.chosen)}</em></span></label>`).join('');
  const rows = h.portfolios.map(p => {
    if (!p.contribution_kzt) return `<tr class="unavail"><td><b>${p.id.replace('M', 'М')}</b></td><td>${safe(T.composition(p.weights_pct))}</td><td class="num"></td><td>${safe(T.greyReason)}</td></tr>`;
    const ok = p.available[state.level];
    const pay = ok ? safe(money(p.contribution_kzt[state.level].shown)) : safe(T.unavailable);
    const r = p.unavailable_reason?.[state.level];
    const last = ok ? `<a class="btn-2" href="#risk" data-port="${p.id}">${safe(T.more)}<span class="vh"> о портфеле ${p.id.replace('M', 'М')}</span></a>`
      : safe(T.reason(r.block, money(r.block_kzt), money(r.cheapest_kzt), r.price_date));
    return `<tr class="${ok ? '' : 'unavail'}"><td><b>${p.id.replace('M', 'М')}</b></td><td>${safe(T.composition(p.weights_pct))}</td><td class="num">${pay}</td><td>${last}</td></tr>`;
  }).join('');
  const notes = (h.horizon_label === 'проекция' ? `<p class="caption">${safe(T.projection)}</p>` : '')
    + `<p class="caption">${safe(T.priceFrozen)}</p>`;
  const edge = h.horizon_years === 10 && state.level === '0.90' ? h.range_kzt[state.level].M0 : null;
  const range = edge ? `<p class="quiet">${safe(T.range(money(edge.shown)))}</p>` : '';
  const table = h.deposit_only ? `<div class="panel"><p class="body">${safe(T.depositOnlyNote)}</p>${caption()}</div>`
    : `<div class="panel"><h3>${safe(T.tableTitle(pct))}</h3>
      <table class="ports"><thead><tr><th>${safe(T.colPort)}</th><th></th><th class="num">${safe(T.colPay)}</th><th><span class="vh">${safe(T.more)}</span></th></tr></thead><tbody>${rows}</tbody></table>
      ${notes}${caption()}</div>`;
  box.innerHTML = head(h) + `
    <div class="panel"><p class="phrase" aria-live="polite">${T.phrase(safe(money(m0.contribution_kzt[state.level].shown)), pct)}</p>
      ${range}<p class="quiet">${safe(T.notAdvice)}</p></div>
    <div class="panel"><h3 id="steps-t">${safe(T.stepsTitle)}</h3>
      <fieldset class="steps" aria-labelledby="steps-t">${steps}</fieldset>
      <p class="caption">${safe(T.stepsNote)} ${safe(T.stepsFor)}</p></div>
    ${table}`;
  box.querySelector('.steps').onchange = e => { state.level = e.target.value; renderResult(); box.querySelector(`input[value="${state.level}"]`)?.focus(); };
  box.querySelectorAll('a[data-port]').forEach(a => a.onclick = () => { state.port = a.dataset.port; });
}

function renderRisk() {
  const box = $('#risk-body');
  if (state.error) { box.innerHTML = msg(T.loadError); return; }
  if (!state.data) { box.innerHTML = '<div class="skeleton"></div><div class="skeleton"></div>'; return; }
  const h = horizonFor(state.index, state.data, state.years);
  if (!h) { box.innerHTML = head(null) + msg(T.noData); return; }
  const avail = h.portfolios.filter(p => p.available[state.level]);
  if (!avail.some(p => p.id === state.port)) state.port = 'M0';
  const p = h.portfolios.find(x => x.id === state.port);
  const name = p.id.replace('M', 'М');
  const pick = avail.map(x => `<label><input type="radio" name="port" value="${x.id}" ${x.id === state.port ? 'checked' : ''}><span>${x.id.replace('M', 'М')}</span></label>`).join('');
  const buyEvery = p.buy_every_months?.[state.level];
  const buy = buyEvery ? T.buy(name, years(state.years), buyEvery.basket, buyEvery.VTI, levelPct(state.level)) : T.buyDeposit;
  const stress = !h.stress_applicable ? [T.stressNA]
    : p.id === 'M0' ? [T.stressDeposit] : T.stressRisky;
  box.innerHTML = head(h) + `
    <p><a class="btn-2" href="#result">${safe(T.back)}</a></p>
    <fieldset class="pick"><legend class="label">${safe(T.pickLabel)}</legend>${pick}</fieldset>
    <div class="panel"><h3>${safe(T.buyTitle)}</h3><p class="body">${safe(buy)}</p></div>
    <div class="panel stress"><h3>${safe(T.stressTitle)}</h3>${stress.map(s => `<p class="body">${safe(s)}</p>`).join('')}${caption()}</div>`;
  box.querySelector('.pick').onchange = e => { state.port = e.target.value; renderRisk(); box.querySelector(`input[value="${state.port}"]`)?.focus(); };
}

async function start() {
  document.documentElement.classList.replace('no-js', 'js');
  addEventListener('hashchange', route);
  route();
  try {
    const index = await loadJson('data/index.json');
    const file = index?.targets?.[0]?.file;
    if (typeof file !== 'string' || !/^target_\d+\.json$/.test(file)) throw new Error('Invalid menu index');
    const data = await loadJson('data/' + file);
    if (!hasUsableMenu(index, data)) throw new Error('Incomplete menu data');
    state.index = index;
    state.data = data;
  } catch (e) {
    state.error = true;
  }
  route();
}

if (typeof document !== 'undefined') start();
