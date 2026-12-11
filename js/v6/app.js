// QIM v6 — экраны калькулятора цели (4.2–4.7). Все тексты — из data/v6/texts/calc_{ru,en}.json (М);
// все числа — из движка (js/v6/engine, расчёт в Web Worker). Здесь только ввод, показ и план.
import { LANG, LOCALE } from "../lang.js";
import { calculate, localPool, checkInput } from "./engine/calc.js";
import { workerPool } from "./engine/pool.js";
import { SERIES_FILES } from "./engine/data.js";
import { riskCap } from "./engine/candidates.js";

const $ = (s, r = document) => r.querySelector(s);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const S_PATHS = 10000;
const GOAL = { housing: "housing", education: "education", other: "any" };
let T = {}, RAW = null, state = load();

// ---------- оформление ----------
const t = (key, vars = {}) => String(T[key] ?? key).replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? `{${k}}`));
const sep = LANG === "en" ? "," : " ";
const int = (v) => (Number.isFinite(v) ? String(Math.round(v)).replace(/\B(?=(\d{3})+(?!\d))/g, sep) : "—");
const kzt = (v) => (Number.isFinite(v) ? `${int(v)} ₸` : "—");
const pct = (x, d = 0) => (Number.isFinite(x) ? (x * 100).toFixed(d).replace(".", LANG === "en" ? "." : ",") : "—");
const monthName = (m) => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + m); return d.toLocaleDateString(LOCALE, { month: "long", year: "numeric" }); };
const dateStr = (iso) => { if (!iso) return "—"; const [y, m, d] = iso.split("-"); return d ? `${d}.${m}.${y}` : `${m}.${y}`; };
const parseNum = (s) => { const x = String(s ?? "").replace(/[\s ,₸]/g, ""); return x === "" ? null : Number(x); };

function load() { try { return JSON.parse(localStorage.getItem("qim-v6-input")) || {}; } catch { return {}; } }
function save() { try { localStorage.setItem("qim-v6-input", JSON.stringify(state)); } catch {} }

// ---------- старт ----------
init().catch((e) => { document.querySelector("main").insertAdjacentHTML("beforeend", `<p class="v6-err">${esc(String(e.message || e))}</p>`); });

async function init() {
  theme();
  T = await (await fetch(`data/v6/texts/calc_${LANG}.json`)).json();
  document.documentElement.lang = LANG;
  document.title = `QIM — ${t("app.title")}`;
  const ln = $("#lang"); ln.textContent = LANG === "en" ? "RU" : "EN"; 
  // меню (владелец 11.12): ссылок в v5 нет («Анализ» убран 02:00, страница — по прямой ссылке); язык — в адресе каждой ссылки
  for (const a of document.querySelectorAll("header a[href^='./calc.html']")) a.href = `./calc.html?lang=${LANG}`;
  if (LANG === "en") {                                      // приёмка Т 5.5 №7: подписи для экранного диктора
    const nav = $("header nav"); if (nav) nav.setAttribute("aria-label", "Sections");
    $("nav a[data-tab='proof']").textContent = "Calculation checks";
    const th = $("#theme"); if (th) { th.setAttribute("aria-label", "Toggle theme"); th.title = "Toggle theme"; }
  }
  for (const el of document.querySelectorAll("[data-t]")) el.textContent = t(el.dataset.t);
  addEventListener("hashchange", openTab); addEventListener("popstate", openTab); openTab();   // до загрузки данных калькулятора: вкладке они не нужны
  RAW = await loadRaw();
  banner();
  renderStep1();
  showStep(1);
  $("nav a[href='#method']").onclick = (e) => { e.preventDefault(); if (openTabName) { history.pushState(null, "", location.pathname + location.search); openTab(); } const m = $("#method"); m.hidden = !m.hidden; if (!m.hidden) m.scrollIntoView({ behavior: "smooth" }); };
  // «Методика» (М 11.12): готовый текст method_{ru,en}.html — наш файл из репозитория, не ввод пользователя; нет файла — остаются короткие строки
  const methodHtml = await fetch(`data/v6/texts/method_${LANG}.html`).then((r) => (r.ok ? r.text() : "")).catch(() => "");
  $("#method").innerHTML = `<h2>${esc(t("nav.method"))}</h2>${methodHtml}<p>${esc(t("disclaimer.full"))}</p><p class="v6-help">${esc(t("gesv.help"))}</p>`;
  if (location.hash === "#method") { $("#method").hidden = false; $("#method").scrollIntoView(); }
}

// ---------- вкладки по адресу (#risk): показать раздел вместо калькулятора; в меню — только после «зелёного» Т (владелец 11.12 02:00) ----------
let openTabName = null;
const TABS = {
  risk: (el) => studyTab(el, "risk", t("nav.risk"), "", true),
  analysis: (el) => studyTab(el, "analysis", t("nav.analysis"), t("an.intro"), false),
  proof: async (el) => {                                     // «Проверка расчёта»: готовый текст М, наш файл
    const r = await fetch(`data/v6/texts/proof_${LANG}.html`); if (!r.ok) throw new Error(`proof: ${r.status}`);
    el.innerHTML = await r.text();
  },
};
// раздел из готового JSON (М) отрисовкой v5 (studies.js); open = все блоки раскрыты, иначе только первый
async function studyTab(el, name, title, intro, open) {
  const [{ study }, data] = await Promise.all([import("../studies.js"), fetch(`data/v6/tabs/${name}_${LANG}.json`).then((r) => { if (!r.ok) throw new Error(`${name}: ${r.status}`); return r.json(); })]);
  for (const c of data.flatMap((d) => d.charts ?? [])) if (c.x) c.x = c.x.map((s) => String(s).replace(" / ", "/"));   // подпись столбца ≤ 12 знаков: длиннее обрежет studies.js (v5)
  el.innerHTML = `<div class="page-title"><h1>${esc(title)}</h1></div>${intro ? `<p class="studies-intro">${esc(intro)}</p>` : ""}${data.map((d, i) => study(d, open || i === 0, "v6")).join("")}`;
}
function openTab() {
  const name = location.hash.slice(1);
  openTabName = Object.hasOwn(TABS, name) ? name : null;
  $("#lang").href = (LANG === "en" ? "?lang=ru" : "?lang=en") + location.hash;   // язык сохраняет открытую вкладку
  $("main").classList.toggle("v6-tabbed", !!openTabName);
  for (const k of Object.keys(TABS)) $(`#${k}`).hidden = k !== openTabName;
  for (const a of document.querySelectorAll("header nav a")) {                                  // активный пункт меню = открытая вкладка (Т 11.12)
    if (openTabName ? a.dataset.tab === openTabName : a.dataset.t === "app.title") a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  }
  if (!openTabName) return;
  window.scrollTo(0, 0);
  const el = $(`#${openTabName}`);
  if (el.dataset.done) return;
  el.dataset.done = "1";
  TABS[openTabName](el).catch((err) => { console.error(err); delete el.dataset.done; el.innerHTML = `<p role="alert" class="v6-note">${LANG === "en" ? "Could not load this section. Reload the page." : "Раздел не загрузился. Обновите страницу."}</p>`; });
}

async function loadRaw() {
  const j = async (f) => (await fetch(`data/v6/${f}`)).json();
  const series = {};
  await Promise.all(SERIES_FILES.map(async (k) => { series[k] = await j(`series/${k}.json`); }));
  const [deposits, etfs, stocks] = await Promise.all([j("deposits.json"), j("etfs.json"), j("stocks.json")]);
  return { series, deposits, etfs, stocks };
}

function theme() {
  let pref = null;
  try { pref = localStorage.getItem("qim-theme"); } catch {}
  const apply = () => {
    const dark = pref ? pref === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    $("#theme").setAttribute("aria-pressed", String(dark));
  };
  apply();
  $("#theme").onclick = () => { pref = document.documentElement.dataset.theme === "dark" ? "light" : "dark"; try { localStorage.setItem("qim-theme", pref); } catch {} apply(); };
}

// ---------- 4.7: даты и свежесть данных ----------
function banner() {
  const s = RAW.series, d = RAW.deposits;
  const fxMonth = s.fx_usdkzt.fx0_month || s.fx_usdkzt.as_of;
  const endOf = (ym) => { const [y, m] = ym.split("-").map(Number); return new Date(y, m, 0); };
  const age = (dt) => (Date.now() - dt.getTime()) / 864e5;
  const msgs = [];
  if (age(endOf(fxMonth)) > 45) msgs.push(t("stale.fx", { date: dateStr(fxMonth) }));   // М 10.12 22:15: курс месячный — порог как у stale.series
  if (age(endOf(s.etf_usd.as_of)) > 45) msgs.push(t("stale.series", { date: dateStr(s.etf_usd.as_of) }));
  if (d.as_of && age(new Date(d.as_of)) > 30) msgs.push(t("stale.rates", { date: dateStr(d.as_of) }));
  const b = $("#banner");
  b.innerHTML = msgs.map((m) => `<p>${esc(m)}</p>`).join("");
  b.hidden = !msgs.length;
  // шапка дат (М 10.12 22:15): курс — месяц ряда; цены акций — диапазон price_date из stocks.json (08–09.12.2026; одна дата — одна)
  const pds = ((RAW.stocks && RAW.stocks.stocks) || []).map((x) => x.price_date).filter(Boolean).sort();
  let pd = null;
  if (pds.length) {
    const lo = pds[0], hi = pds[pds.length - 1];
    pd = lo === hi ? dateStr(lo) : lo.slice(0, 7) === hi.slice(0, 7) ? `${lo.slice(8, 10)}–${dateStr(hi)}` : `${dateStr(lo)}–${dateStr(hi)}`;
  }
  $("#stamp").innerHTML = esc(t("data.fx", { date: dateStr(fxMonth) }) + (pd ? "; " + t("data.stocks", { date: pd }) : ""));
  $("#foot-date").textContent = `${t("data.checked", { date: dateStr(d.as_of) })} · ${t("data.source", { source: LANG === "en" ? "NBK, KASE, BNS, Vanguard, Kazakhstan banks, Freedom" : "НБК, KASE, БНС, Vanguard, банки РК, Freedom" })}`;
}

// ---------- шаги ----------
function showStep(n) {
  for (const k of [1, 2, 3]) $(`#step${k}`).hidden = k !== n;
  for (const li of document.querySelectorAll("#steps li")) li.toggleAttribute("aria-current", Number(li.dataset.step) === n);
  if (n <= 3) { $("#result").hidden = true; $("#plan").hidden = true; $("#progress").hidden = true; }
}

const radio = (name, value, label, help, checked) =>
  `<label class="v6-choice"><input type="radio" name="${name}" value="${esc(value)}"${checked ? " checked" : ""}><span><b>${esc(label)}</b>${help ? `<span>${esc(help)}</span>` : ""}</span></label>`;

function renderStep1() {
  const s = state;
  $("#step1").innerHTML = `<h2 id="s1h">${esc(t("s1.title"))}</h2>
  <div class="v6-grid">
    <div class="v6-field"><label for="g">${esc(t("s1.goal"))}</label><input id="g" class="v6-input" inputmode="numeric" autocomplete="off" value="${s.G ? int(s.G) : ""}"><small data-help="s1.goal.help">${esc(t("s1.goal.help"))}</small></div>
    <div class="v6-field"><label for="ty">${esc(t("s1.term"))}</label><div class="v6-term"><input id="ty" class="v6-input" inputmode="numeric" value="${s.years ?? ""}" aria-label="${esc(t("s1.term.years"))}"><span>${esc(t("s1.term.years"))}</span><input id="tm" class="v6-input" inputmode="numeric" value="${s.months ?? ""}" aria-label="${esc(t("s1.term.months"))}"><span>${esc(t("s1.term.months"))}</span></div><small id="term-help">${esc(t("s1.term.help"))}</small></div>
    <div class="v6-field"><label for="a0">${esc(t("s1.start"))}</label><input id="a0" class="v6-input" inputmode="numeric" value="${s.A0 != null ? int(s.A0) : "0"}"><small>${esc(t("s1.start.help"))}</small></div>
    <div class="v6-field"><label for="cu">${esc(t("s1.contrib"))}</label><input id="cu" class="v6-input" inputmode="numeric" value="${s.cUser != null ? int(s.cUser) : ""}"><small>${esc(t("s1.contrib.help"))}</small></div>
    <fieldset class="v6-field"><legend>${esc(t("s1.type"))}</legend><div class="v6-row">${["housing", "education", "other"].map((k) => radio("type", k, t(`s1.type.${k}`), "", (s.type || "other") === k)).join("")}</div><small>${esc(t("s1.type.help"))}</small></fieldset>
    <fieldset class="v6-field"><legend>${esc(t("s1.q"))}</legend><div class="v6-row">${[0.9, 0.85, 0.8].map((q) => radio("q", q, t("s1.q.opt", { q: Math.round(q * 100) }), "", (s.q || 0.9) === q)).join("")}</div><small>${esc(t("s1.q.help", { q: Math.round((s.q || 0.9) * 100) }))}</small></fieldset>
    <fieldset class="v6-field" style="grid-column:1/-1"><legend>${esc(t("s1.crit"))}</legend><div class="v6-choices">${["k1", "k2", "k3"].map((k) => radio("crit", k.toUpperCase(), t(`s1.crit.${k}`), t(`s1.crit.${k}.help`), (s.crit || "K1") === k.toUpperCase())).join("")}</div></fieldset>
  </div>
  <p id="s1-msg" class="v6-note" hidden></p>
  <div class="v6-actions"><span></span><button class="v6-btn" id="s1-next">${esc(t("nav.next"))}</button></div>`;
  for (const id of ["g", "a0", "cu"]) $(`#${id}`).addEventListener("blur", (e) => { const v = parseNum(e.target.value); if (v !== null && Number.isFinite(v)) e.target.value = int(v); });
  $("#step1").addEventListener("change", (e) => { if (e.target.name === "q") $("#step1 fieldset:nth-of-type(2) small").textContent = t("s1.q.help", { q: Math.round(Number(e.target.value) * 100) }); });
  $("#s1-next").onclick = () => { if (readStep1()) { save(); if (H() < 13) { renderStep3(); showStep(3); } else { renderStep2(); showStep(2); } } };
}

const H = () => (state.years || 0) * 12 + (state.months || 0);
function readStep1() {
  const s = state;
  s.G = parseNum($("#g").value); s.A0 = parseNum($("#a0").value) ?? 0; s.cUser = parseNum($("#cu").value);
  s.years = parseNum($("#ty").value) ?? 0; s.months = parseNum($("#tm").value) ?? 0;
  s.type = $("input[name=type]:checked").value; s.q = Number($("input[name=q]:checked").value); s.crit = $("input[name=crit]:checked").value;
  const msg = $("#s1-msg");
  const termOk = Number.isInteger(s.years) && Number.isInteger(s.months) && s.years >= 0 && s.months >= 0;
  const err = !termOk ? "s1.err.term" : checkInput({ G: s.G ?? 0, H: H(), A0: s.A0, cUser: s.cUser, criterion: s.crit });
  for (const id of ["g", "ty", "tm", "a0", "cu"]) $(`#${id}`).removeAttribute("aria-invalid");
  $("#term-help").classList.toggle("err", err === "s1.err.term");
  if (err) {
    const neg = [...(!(s.A0 >= 0) ? ["a0"] : []), ...(s.cUser !== null && !(s.cUser >= 0) ? ["cu"] : [])];      // только поле с ошибкой (Т 5.5 №6)
    const field = { "s1.err.term": ["ty", "tm"], "s1.err.goal": ["g"], "s1.err.negative": neg, "s1.err.contrib_needed": ["cu"] }[err] || [];
    for (const id of field) $(`#${id}`).setAttribute("aria-invalid", "true");
    msg.textContent = t(err); msg.hidden = false;
    return false;
  }
  if (s.G > 0 && s.A0 >= s.G) { msg.textContent = t("s1.info.start_covers"); msg.hidden = false; msg.classList.add("info"); }    // Т 5.5 №5
  else { msg.hidden = true; msg.classList.remove("info"); }
  return true;
}

function renderStep2() {
  const s = state, a = s.answers || {};
  const qs = [[1, ["a", "b", "c", "d"]], [2, ["a", "b", "c"]], [3, ["a", "b", "c"]], [4, ["a", "b"]]];
  $("#step2").innerHTML = `<h2 id="s2h">${esc(t("s2.title"))}</h2><p class="v6-help" style="margin:-8px 0 16px">${esc(t("s2.intro"))}</p>
  ${qs.map(([n, opts]) => `<fieldset class="v6-q"><legend>${esc(t(`s2.q${n}`))}</legend><div class="v6-choices">${opts.map((o, i) => radio(`q${n}`, i, t(`s2.q${n}.${o}`), "", a[n] === i)).join("")}</div></fieldset>`).join("")}
  <p class="v6-help">${esc(t("s2.caption"))}</p>${H() <= 36 ? `<p class="v6-note">${esc(t("s2.mid"))}</p>` : ""}<p class="v6-cap" id="cap"></p>
  <div class="v6-actions"><button class="v6-btn ghost" id="s2-back">${esc(t("nav.back"))}</button><button class="v6-btn" id="s2-next" disabled>${esc(t("nav.next"))}</button></div>`;
  const upd = () => {
    for (const [n] of qs) { const x = $(`input[name=q${n}]:checked`); if (x) a[n] = Number(x.value); }
    s.answers = a;
    const all = qs.every(([n]) => a[n] !== undefined);
    $("#s2-next").disabled = !all;
    $("#cap").textContent = all ? t("s2.cap", { cap: Math.round(cap() * 100) }) : "";
  };
  $("#step2").addEventListener("change", upd); upd();
  $("#s2-back").onclick = () => showStep(1);
  $("#s2-next").onclick = () => { save(); renderStep3(); showStep(3); };
}

/** Потолок доли рынка (3.2): H < 13 → 0; иначе самый осторожный ответ; H ≤ 36 → не больше 0,3. */
function cap() {
  const a = state.answers || {};
  return riskCap(H(), [1, 2, 3, 4].map((n) => a[n]));
}

function renderStep3() {
  const mode = state.mode || "auto";
  $("#step3").innerHTML = `<h2 id="s3h">${esc(t("s3.title"))}</h2>${H() < 13 ? `<p class="v6-note">${esc(t("s2.short"))}</p>` : ""}
  <div class="v6-cards">
    <button class="v6-card" data-mode="auto" aria-pressed="${mode === "auto"}"><b>${esc(t("s3.auto"))}</b><span>${esc(t("s3.auto.help"))}</span></button>
    <button class="v6-card" data-mode="self" aria-pressed="${mode === "self"}"><b>${esc(t("s3.self"))}</b><span>${esc(t("s3.self.help"))}</span></button>
  </div>
  <div id="self-box"></div>
  <div class="v6-actions"><button class="v6-btn ghost" id="s3-back">${esc(t("nav.back"))}</button><button class="v6-btn" id="s3-go">${esc(t("nav.calc"))}</button></div>`;
  for (const b of document.querySelectorAll("#step3 .v6-card")) b.onclick = () => {
    state.mode = b.dataset.mode; save();
    for (const x of document.querySelectorAll("#step3 .v6-card")) x.setAttribute("aria-pressed", String(x === b));
    renderSelf();
  };
  renderSelf();
  $("#s3-back").onclick = () => showStep(H() < 13 ? 1 : 2);
  $("#s3-go").onclick = () => run();
}

// «Выберу сам» (3.5) — подключается модулем self.js; без него — только расчёт модели
let selfModule = null;
async function renderSelf() {
  const box = $("#self-box");
  const go = $("#s3-go");
  if (state.mode !== "self") { box.innerHTML = ""; if (go) go.disabled = false; return; }
  try { selfModule ||= await import("./self.js"); selfModule.render(box, { t, esc, RAW, state, save, kzt, pct, cap }); }
  catch (e) { box.innerHTML = `<p class="v6-err">${esc(e.message || e)}</p>`; }
}

// ---------- расчёт ----------
let POOL = null, RUN = 0;                                  // RUN — номер расчёта: ответы старого расчёта не рисуются (Т 5.5 №4)
const LOCAL_SHARED = { sets: new Map(), bases: new Map() };
async function run() {
  const s = state;
  const input = { G: s.G, H: H(), A0: s.A0 || 0, cUser: s.cUser ?? null, goalType: GOAL[s.type || "other"], q: s.q || 0.9, criterion: s.crit || "K1", cap: cap() };
  if (s.mode === "self" && selfModule && selfModule.portfolio) input.self = selfModule.portfolio(state);
  for (const k of [1, 2, 3]) $(`#step${k}`).hidden = true;
  for (const li of document.querySelectorAll("#steps li")) li.toggleAttribute("aria-current", li.dataset.step === "4");
  const pr = $("#progress"); pr.hidden = false; $("#result").hidden = true; $("#plan").hidden = true;
  const my = ++RUN;
  $("#progress-text").textContent = t("progress", { i: 1, n: "…" }).replace(/……$/, "…");
  let pool;
  try {                                                       // потоки и сценарии — на всю сессию страницы (пересчёт быстрее)
    if (POOL && POOL.reinit) pool = POOL.reinit(input);
    else pool = POOL = typeof Worker !== "undefined" ? workerPool(RAW, input, { S: S_PATHS }) : null;
    if (!pool) pool = localPool(RAW, input, { S: S_PATHS, shared: LOCAL_SHARED });
  } catch { POOL = null; pool = localPool(RAW, input, { S: S_PATHS, shared: LOCAL_SHARED }); }
  try {
    const res = await calculate(pool, input, {
      onProgress: (p) => {
        if (my !== RUN) return;
        const i = Math.min(p.n, Math.max(1, Math.ceil((p.done / p.total) * p.n)));
        $("#progress-text").textContent = t("progress", { i, n: p.n });
        $("#progress-bar").style.width = `${Math.min(100, (100 * p.done) / p.total)}%`;
      },
      onPartial: (r) => { if (my === RUN) render(r, input); },
    });
    if (my !== RUN) return;
    if (!res.ok) throw new Error(res.error ? t(res.error) : res.reason);
    pr.hidden = true;
    render(res, input);
  } catch (e) {
    if (my !== RUN) return;
    const part = document.querySelector("#result .partial"); if (part) part.remove();
    pr.hidden = false;
    $("#progress-text").textContent = t("error.generic", { reason: e.message || String(e) });
    if (pool === POOL) { POOL.close(); POOL = null; }          // поток упал — в следующий раз новые потоки
  }
}

// ---------- 4.5 результат ----------
const prodOf = (id) => {                                   // названия вкладов — как у банка, без перевода (владелец 09.12 23:30);
  const p = RAW.deposits.products.find((x) => x.id === id) || { name: id };   // в EN — официальное name_en банка, если М его внесла (М 23:34)
  return LANG === "en" && p.name_en ? { ...p, name: p.name_en } : p;
};
const earlyText = (rate) => (rate !== null && rate !== undefined ? t("self.early.rate", { rate: pct(rate, 2) }) : t("self.early.none"));
const mixText = (w) => (w.kase > 0 ? t("r.mix.kase", { dep: Math.round(w.dep * 100), etf: Math.round(w.etf * 100), kase: Math.round(w.kase * 100) })
                                   : t("r.mix", { dep: Math.round(w.dep * 100), etf: Math.round(w.etf * 100), stk: Math.round(w.stk * 100) }));
const nameOf = (c) => (c.candidate_id === "SELF" ? `${t("s3.self")}: ${mixText(c.weights).replace(/^[^:]*:\s*/, "")}` : c.candidate_id === "D100" ? t("r.alt.deposit") : c.kind === "v5" ? `${c.candidate_id} · ${t("r.alt.v5")}` : mixText(c.weights).replace(/^[^:]*:\s*/, ""));

function render(res, input) {
  const w = res.self || res.winner, q = input.q, qk = q.toFixed(2), cq = w.c_q[qk] || {};
  const crit = res.criterion_used;
  const portfolio = nameOf(w);
  let lead;
  if (res.self) lead = `${portfolio} — ${t("r.alt.c").toLowerCase()} ${int(cq.r3)} ₸, ${t("s1.q.opt", { q: Math.round(q * 100) })}`;
  else if (crit === "K2") lead = t("r.card.k2", { portfolio, cu: int(input.cUser), share: pct(w.share_success) });
  else if (crit === "K3") lead = t("r.card.k3", { portfolio, cu: int(input.cUser), q: Math.round(q * 100), mdd: pct(-w.mdd_median) });
  else lead = t("r.card.k1", { portfolio, c: int(cq.r3), q: Math.round(q * 100) });
  const big = crit === "K2" && !res.self ? `${pct(w.share_success)}<em>&nbsp;%</em>` : `${int(crit === "K1" ? cq.r3 : input.cUser)}<em>&nbsp;₸</em>`;
  const W = w.weights, seg = [["dep", "#4b9376"], ["etf", "#b4cc73"], ["stk", "#e7a940"], ["kase", "#b391c5"]];
  const r = $("#result");
  r.hidden = false;
  r.innerHTML = `<div class="page-title"><h1 style="font-size:clamp(28px,3.5vw,44px)">${esc(t("r.title"))}</h1><button class="v6-btn ghost" id="edit">${esc(t("nav.edit"))}</button></div>
  ${input.A0 >= input.G ? `<p class="v6-note">${esc(t("s1.info.start_covers"))}</p>` : ""}
  ${res.k3_none ? `<p class="v6-note">${esc(t("r.k3.none", { q: Math.round(q * 100) }))}</p>` : ""}
  <section class="v6-ev" aria-labelledby="ev-lead">
    <div class="ev-top"><div><p class="ev-lead" id="ev-lead">${esc(lead)}</p><span class="ev-amount">${big}</span></div>${evMix(W)}</div>
    ${evBand(w, input)}
    <ul class="ev-facts"><li>${esc(t("r.bad", { c: int(w.c_shown || 0), p10: int(w.wealth_p10) }))}</li><li>${esc(t("r.mid", { p50: int(w.wealth_p50) }))}</li>
    <li>${esc(t("r.worst", { w: pct(w.worst10_goal_share) }))}</li><li>${esc(t("r.real", { real: int(w.wealth_p50_today) }))}</li><li>${esc(t("taxes"))}</li></ul>
    ${res.tie ? `<p class="tie">${esc(t("r.tie"))}</p>` : ""}${res.partial ? `<p class="partial">${esc(t("progress", { i: "…", n: (res.candidates || []).length || "…" }))}</p>` : ""}
  </section>
  <div class="v6-meta">${depositCard(w)}${secsCard(w)}</div>
  <div class="section-title"><h2>${esc(t("r.alt.title"))}</h2></div>
  ${res.self ? `<p class="aside-note">${esc(modelLead(res, input))}</p>` : ""}
  ${evDots(uniqRows([w, ...(res.self ? [res.winner] : []), ...res.alternatives, res.d100]), qk, w)}
  <div class="paper"><table class="v6-table v6-alt"><thead><tr><th>${esc(t("r.alt.option"))}</th><th>${esc(t("r.alt.c"))}</th><th>${esc(t("r.alt.share"))}</th><th>${esc(t("r.alt.mdd"))}</th><th>${esc(t("r.alt.fees"))}</th><th>${esc(t("r.alt.real"))}</th></tr></thead>
  <tbody>${uniqRows([w, ...(res.self ? [res.winner] : []), ...res.alternatives, res.d100]).map((c) => altRow(c, qk, c === w)).join("")}</tbody></table></div>
  ${res.self && res.self.not_bought && res.self.not_bought.length ? res.self.not_bought.map((x) => `<p class="v6-note">${esc(t("self.not_bought", { ticker: x }))}</p>`).join("") : ""}
  ${res.self && res.self.early ? `<p class="v6-note">${esc(t("self.warn.term", { term: res.self.early.term, early: earlyText(res.self.early.early_rate) }))}</p>` : ""}`;
  $("#edit").onclick = () => { renderStep1(); showStep(1); };
  renderPlan(res, input);
}


// ---------- графики результата (QIM Evidence): только поля, которые экран уже получает ----------
const edge = (pc) => (pc < 14 ? " l" : pc > 86 ? " r" : "");   // подписи у краёв не обрезаются
const SEG = [["dep", "ev-dep"], ["etf", "ev-etf"], ["stk", "ev-stk"], ["kase", "ev-kase"]];
function evMix(W) {
  const parts = mixText(W).replace(/^[^:]*:\s*/, "").split(/,\s*/);           // те же слова, что в строке «Состав: …»
  const keys = SEG.filter(([k]) => (k === "kase" ? W.kase > 0 : k === "stk" ? !(W.kase > 0) : true));
  return `<figure class="ev-mix"><figcaption>${esc(mixText(W).split(":")[0])}</figcaption>
    <div class="ev-mixbar" aria-hidden="true">${keys.map(([k, cl]) => (W[k] > 0 ? `<i class="${cl}" style="flex-basis:${W[k] * 100}%"></i>` : "")).join("")}</div>
    <ul class="ev-mixlegend">${keys.map(([k, cl], i) => `<li class="${W[k] > 0 ? "" : "zero"}"><i class="${cl}"></i>${esc(parts[i] || "")}</li>`).join("")}</ul></figure>`;
}
function evBand(w, input) {
  const G = input.G, p10 = w.wealth_p10, p50 = w.wealth_p50, p90 = w.wealth_p90;
  if (![p10, p50, p90].every(Number.isFinite)) return "";
  const lo0 = Math.min(p10, G), hi0 = Math.max(p90, G), pad = (hi0 - lo0) * 0.12 || hi0 * 0.05;
  const lo = lo0 - pad, hi = hi0 + pad, x = (v) => ((v - lo) / (hi - lo)) * 100;
  const quantiles = [[p10, "lo"], [p50, "mid"], [p90, "hi"]]
    .filter(([value, label]) => label === "mid" || value !== p50);
  const crowded = quantiles.some(([value], i) => i > 0 && x(value) - x(quantiles[i - 1][0]) < 32);
  const lab = (v, cls, txt) => `<span class="ev-lab ${cls}${edge(x(v))}" style="left:${x(v).toFixed(2)}%">${txt}</span>`;
  return `<figure class="ev-band"><figcaption>${esc(t("r.band", { p10: int(p10), p90: int(p90) }))}</figcaption>
    <div class="ev-track" role="img" aria-label="${esc(t("r.band", { p10: int(p10), p90: int(p90) }))}. ${esc(t("r.mid", { p50: int(p50) }))}">
      <svg viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true">
        <line x1="0" x2="100" y1="20" y2="20" class="ev-axis" vector-effect="non-scaling-stroke"/>
        <rect x="${x(p10).toFixed(2)}" y="10" width="${(x(p90) - x(p10)).toFixed(2)}" height="20" class="ev-range"/>
        <line x1="${x(p50).toFixed(2)}" x2="${x(p50).toFixed(2)}" y1="6" y2="34" class="ev-med" vector-effect="non-scaling-stroke"/>
        <line x1="${x(G).toFixed(2)}" x2="${x(G).toFixed(2)}" y1="0" y2="40" class="ev-goal" vector-effect="non-scaling-stroke"/>
      </svg>
      ${lab(G, "goal", `${esc(t("r.ev.goal"))} ${int(G)}`)}
    </div>
    <div class="ev-ticks${crowded ? " crowded" : ""}">${quantiles.map(([value, label]) => lab(value, label, int(value))).join("")}</div></figure>`;
}
function evDots(rows, qk, win) {
  const points = rows.flatMap((candidate) => {
    const quote = candidate.c_q[qk];
    if (!quote || !Number.isFinite(quote.r3)) return [];
    const estimate = quote.approx ? quote.fast : quote.exact;
    if (!Number.isFinite(estimate)) return [];
    const radius = !quote.approx && Number.isFinite(quote.se) && quote.se > 0 ? 2 * quote.se : 0;
    return [{ candidate, estimate, shown: quote.r3, radius }];
  });
  if (points.length < 2) return "";

  const lo0 = Math.min(...points.map(({ estimate, radius }) => estimate - radius));
  const hi0 = Math.max(...points.map(({ estimate, radius }) => estimate + radius));
  const pad = Math.max((hi0 - lo0) * 0.08, 1);
  const lo = lo0 - pad, hi = hi0 + pad;
  const x = (value) => (((value - lo) / (hi - lo)) * 100).toFixed(3);
  const targetStep = (hi - lo) / 3;
  const magnitude = 10 ** Math.floor(Math.log10(targetStep));
  const step = Math.max(1, [1, 2, 5, 10].find((n) => n * magnitude >= targetStep) * magnitude);
  const firstTick = Math.ceil(lo / step);
  const lastTick = Math.floor(hi / step);
  const ticks = Array.from({ length: lastTick - firstTick + 1 }, (_, i) => (firstTick + i) * step);
  const grid = ticks.map((value) => `<b class="ev-grid" style="left:${x(value)}%"></b>`).join("");
  const note = points.some(({ radius }) => radius > 0)
    ? `<small>${esc(t("r.ev.se"))}</small>`
    : "";

  return `<figure class="ev-dots"><figcaption>${esc(t("r.alt.c"))} ${note}</figcaption>
    <div class="ev-dgrid">
    ${points.map(({ candidate, estimate, shown, radius }) => {
      const whiskers = radius > 0
        ? `<i class="ev-wh" style="left:${x(estimate - radius)}%;width:${((2 * radius / (hi - lo)) * 100).toFixed(3)}%"></i>`
        : "";
      return `<div class="ev-drow${candidate === win ? " win" : ""}${candidate.candidate_id === "D100" ? " dep" : ""}">
      <span class="ev-dname">${esc(nameOf(candidate))}</span>
      <span class="ev-dplot" aria-hidden="true">${grid}${whiskers}<i class="ev-dot" style="left:${x(estimate)}%" title="${kzt(estimate)}"></i></span>
      <span class="ev-dval">${kzt(shown)}</span></div>`;
    }).join("")}</div>
    <div class="ev-dticks" aria-hidden="true"><span></span><span class="ev-dplot">${ticks.map((value) =>
      `<span class="${edge(Number(x(value))).trim()}" style="left:${x(value)}%">${int(value)}</span>`).join("")}</span><span></span></div></figure>`;
}

function modelLead(res, input) {
  const m = res.winner, q = input.q, x = m.c_q[q.toFixed(2)] || {}, portfolio = nameOf(m);
  if (res.criterion_used === "K2") return t("r.card.k2", { portfolio, cu: int(input.cUser), share: pct(m.share_success) });
  if (res.criterion_used === "K3") return t("r.card.k3", { portfolio, cu: int(input.cUser), q: Math.round(q * 100), mdd: pct(-m.mdd_median) });
  return t("r.card.k1", { portfolio, c: int(x.r3), q: Math.round(q * 100) });
}
const uniqRows = (list) => { const s = new Set(); return list.filter((c) => c && !s.has(c.candidate_id) && s.add(c.candidate_id)); };
function depositCard(w) {
  if (!w.deposit) return "";
  const p = prodOf(w.deposit.product), chain = w.kdif_chain || [], lim = RAW.deposits.kdif_limits_kzt || {};
  const limit = p.kdif_type && lim[p.kdif_type] ? lim[p.kdif_type] : Math.min(lim.nesrochny ?? Infinity, lim.srochny ?? Infinity);
  const fee = p.withdrawal_fee && p.withdrawal_fee.pct ? t("card.dep.fee", { pct: pct(p.withdrawal_fee.pct, 2), days: p.withdrawal_fee.if_days_since_topup_lt ?? "—" }) : null;
  const line = (s) => `<p class="v6-help" style="color:var(--text)">${esc(s)}</p>`;
  return `<article class="paper"><h3>${esc(p.name || p.id)} · ${esc(p.bank || "")}</h3><dl>
    <dt>${esc(t("card.dep.bank"))}</dt><dd>${esc(p.bank || "—")}</dd>
    <dt>${esc(t("card.dep.name"))}</dt><dd>${esc(p.name || p.id)}</dd>
    <dt>${esc(t("card.dep.topup"))}</dt><dd>${esc(t(p.top_up ? "card.yes" : "card.no"))}</dd>
    <dt>${esc(t("card.dep.withdraw"))}</dt><dd>${esc(t(p.withdrawal ? "card.yes" : "card.no"))}</dd></dl>
    ${line(t("card.dep.rate", { term: w.deposit.term, rate: pct(w.deposit.rate, 2), date: dateStr(p.verified_at) }))}
    ${p.min_amount_kzt ? line(t("card.dep.min", { amount: int(p.min_amount_kzt) })) : ""}${fee ? line(fee) : ""}
    ${line(t(p.kdif_type ? "card.dep.kdif" : "card.dep.kdif.unknown", { limit: int(limit) }))}${chain.length > 1 ? line(chain.map((x) => x.bank).join(" → ")) : ""}
    <p class="v6-help">${esc(t("card.dep.prolong.model"))}</p><p class="v6-help">${esc(t("gesv.help"))}</p>
    ${p.source_url ? `<p class="v6-help"><a href="${esc(p.source_url)}" rel="noopener" target="_blank">${esc(t("data.checked", { date: dateStr(p.verified_at) }))}</a></p>` : ""}</article>`;
}

function secsCard(w) {
  if (!w.secs || !w.secs.length) return "";
  return `<article class="paper"><h3>Freedom · Investor</h3><div class="v6-secs">${w.secs.map((s) => `<span title="${esc(s.note || "")}">${esc(s.id)} · ${pct(s.share * (s.cls === "etf" ? w.weights.etf : s.cls === "kase" ? w.weights.kase : w.weights.stk))} %</span>`).join("")}</div>
  ${w.secs.some((s) => s.note) ? `<p class="v6-help">${esc(t("card.stk.freedom.unconfirmed"))}</p>` : ""}</article>`;
}

const mddTxt = (x) => (Math.round(-x * 100) === 0 ? "0 %" : `−${pct(-x)} %`);
function altRow(c, qk, win) {
  const x = c.c_q[qk] || {};
  const cShow = x.approx ? x.r3 : x.r3;
  return `<tr class="${win ? "win" : ""}"><th>${esc(nameOf(c))}${win ? `<small>${esc(t("r.title"))}</small>` : ""}</th><td class="payment" data-label="${esc(t("r.alt.c"))}"><span>${kzt(cShow)}${x.approx ? `<small title="${esc(t("r.approx"))}">≈</small>` : ""}</span></td>
  <td data-label="${esc(t("r.alt.share"))}">${pct(c.share_success)} %</td><td data-label="${esc(t("r.alt.mdd"))}">${mddTxt(c.mdd_median)}</td><td data-label="${esc(t("r.alt.fees"))}">${kzt(c.fees_median_kzt)}</td><td data-label="${esc(t("r.alt.real"))}">${kzt(c.wealth_p50_today)}</td></tr>`;
}

// ---------- 4.6 план ----------
function renderPlan(res, input) {
  const w = res.self || res.winner, rows = [], c = w.c_shown || 0, Hm = input.H;
  const dep = w.deposit ? prodOf(w.deposit.product) : null;
  const src = (p) => (p ? `${esc(p.bank || "")}, ${esc(t("data.checked", { date: dateStr(p.verified_at) }))}` : `Freedom, ${esc(t("data.checked", { date: dateStr(RAW.etfs.as_of) }))}`);
  const ev = ((res.self ? res.self.plan : res.plan) || {}).events || [];
  const market = w.weights.dep < 1 && w.secs && w.secs.length;
  const LIQ = prodOf("kaspi_deposit");                       // ликвидный вклад портфеля (2.3 §5)
  const openEv = dep ? ev.find((e) => e.kind === "plan" && e.text === "открыть вклад" && e.bank === dep.bank) : null;
  if (input.A0 > 0 && dep && (!openEv || openEv.m === 0)) rows.push([t("p.m0"), t("p.m0.dep", { product: dep.name, bank: dep.bank, term: w.deposit.term, amount: int(input.A0 * w.weights.dep) }), src(dep), 0]);
  // R10 (2.5 §8 п. 1): основной вклад открывается позже (мин. сумма, срок к цели — D45a) → до этого доля вклада ждёт на ликвидном;
  // в месяц открытия — перевести туда всё накопленное (событие движка «перевести с ликвидного») вместе со взносом месяца
  const open1 = openEv && openEv.m > 0 ? openEv : null;
  if (open1 && dep) {
    const mv = ev.find((e) => e.kind === "plan" && e.text === "перевести с ликвидного" && e.m === open1.m);
    if (open1.m > 1) rows.push([t("p.liq", { m: open1.m - 1 }), t("p.liq.do", { amount: int(market ? c * w.weights.dep : c), product: LIQ.name, bank: LIQ.bank, main: dep.name }), src(LIQ), 0.9]);
    const doTxt = mv ? t("p.open.move", { product: dep.name, bank: dep.bank, term: w.deposit.term, amount: int(open1.amount + mv.amount), liq: LIQ.name })
                     : t("p.m0.dep", { product: dep.name, bank: dep.bank, term: w.deposit.term, amount: int(open1.amount) });
    rows.push([t("p.buy", { m: `${open1.m} (${monthName(open1.m)})` }), doTxt, src(dep), open1.m - 0.5]);
  }
  for (const e of ev.filter((e) => e.kind === "buy" && e.m === 0)) rows.push([t("p.m0"), t("p.m0.broker", { n: e.n, ticker: e.id }), src(null), 0]);
  if (c > 0 && dep) {
    rows.push([t("p.monthly"), t("p.monthly.dep", { product: dep.name, amount: int(market ? c * w.weights.dep : c) }), src(dep), open1 ? open1.m : 1, "monthly"]);
    if (market) rows.push([t("p.monthly"), t("p.monthly.save", { product: LIQ.name, amount: int(c * (1 - w.weights.dep)), ticker: w.secs.map((s) => s.id).join(", ") }), src(LIQ), 1, "monthly"]);
  }
  const buys = ev.filter((e) => e.kind === "buy" && e.m > 0).slice(0, 6);
  for (const e of buys) rows.push([t("p.buy", { m: `${e.m} (${monthName(e.m)})` }), t("p.buy.do", { n: e.n, ticker: e.id, amount: int(e.kzt) }), src(null), e.m]);
  // концы срока (Т 5.5 №2): все «продление» и «переоткрыть вклад»; больше 4 — одна строка со списком месяцев
  // R11 (решение владельца, 2.5 §8 п. 2, М 10.12 21:08): после месяца перехода концы срока ОСТАЮТСЯ у основного вклада со сроком
  // ровно к цели и у вкладов, открытых в H − 13 и позже; убираются только у вкладов, закрытых в месяц перехода. Строки — по вкладу.
  const swM = market && Hm >= 14 ? Hm - 13 : null;
  const closedAtSw = new Set(ev.filter((e) => e.kind === "early" && swM !== null && e.m === swM).map((e) => e.product));
  const ends = ev.filter((e) => e.kind === "plan" && (e.text === "продление" || e.text === "переоткрыть вклад") && e.m <= Hm - 1 &&
                                !(swM !== null && e.m > swM && closedAtSw.has(e.product ?? (dep ? dep.id : null))));
  const byProd = new Map();
  for (const e of ends) { const k = e.product ?? (dep ? dep.id : null); if (!byProd.has(k)) byProd.set(k, []); byProd.get(k).push(e); }
  for (const [pid, list] of byProd) {
    const main = !pid || (dep && pid === dep.id), pp = main ? dep : prodOf(pid);
    const rate = main ? w.deposit.rate : ((w.transition || []).find((x) => x.product === pid) || {}).rate ?? list[0].rate;
    const endMs = [...new Set(list.map((e) => e.m))].sort((a, b) => a - b), name = pp ? pp.name : "";
    if (endMs.length > 4) rows.push([t("p.term_end", { product: name, month: endMs.map(monthName).join(", ") }), t("p.term_end.do", { rate: pct(rate, 2) }), src(pp), endMs[0]]);
    else for (const m of endMs) rows.push([t("p.term_end", { product: name, month: monthName(m) }), t("p.term_end.do", { rate: pct(rate, 2) }), src(pp), m]);
  }
  // смена банка КФГД (Т 5.5 №3): источник — новый банк
  for (const e of ev.filter((e) => e.kind === "kdif")) rows.push([t("p.kdif", { bank: e.bank }), t("p.kdif.do", { bank2: e.bank2, product2: e.product2 }), src(e.product2_id ? prodOf(e.product2_id) : dep), e.m]);
  // «Выберу сам», срок не к цели (Т 5.5 №8): строка досрочного закрытия в месяц события (текст М — p.early, пока его нет — self.warn.term)
  if (res.self && res.self.early) {
    const se = res.self.early, early = earlyText(se.early_rate);
    // М 10.12 21:08: закрытие в месяц перехода — деньги идут во вклад перехода (p.early.do.switch); «направить на цель» — только в месяц цели
    const eKey = se.m < Hm && T["p.early.do.switch"] ? "p.early.do.switch" : "p.early.do";
    const doTxt = T[eKey] ? t(eKey, { product: dep ? dep.name : "", early }) : t("self.warn.term", { term: se.term, early });
    rows.push([T["p.early"] ? t("p.early", { month: monthName(se.m) }) : t("p.buy", { m: `${se.m} (${monthName(se.m)})` }), doTxt, src(dep), se.m]);
  }
  for (const x of (w.warnings || []).filter((x) => x.key === "p.kdif.short")) rows.push([t("p.m0"), t("p.kdif.short", { amount: int(x.amount) }), "kdif.kz", -1]);      // R12 б: первая строка плана (2.5 §8 п. 4)
  if (market && Hm - 13 > 12) rows.push([t("p.rebal", { month: monthName(12) }), t("p.rebal.do"), "", 12, "yearly"]);
  rows.push([t("p.nbk"), t("p.nbk.do"), "nationalbank.kz", 1]);
  if (market && Hm >= 14) {
    // вклад перехода — внутри цепочки КФГД (2.5 §4); несколько банков — через «», «» с долями
    const trs = (w.transition && w.transition.length ? w.transition : [{ product: "freedom_moneybox", share: 1 }]).map((x) => ({ ...x, p: prodOf(x.product) })).filter((x) => x.p);
    const name = trs.length === 1 ? trs[0].p.name : trs.map((x) => `${x.p.name} (${x.p.bank}, ${pct(x.share)} %)`).join("», «");
    // R11 (2.5 §8 п. 2): основной вклад со сроком ровно к цели не закрывается — так и сказать
    const closed = ev.some((e) => e.kind === "early" && dep && e.product === dep.id);
    const keep = dep && !closed ? ` ${t("p.switch.keep", { main: dep.name })}` : "";
    rows.push([t("p.switch", { month: monthName(Hm - 13) }), t("p.switch.do", { product: name }) + keep, trs.map((x) => src(x.p)).join("; "), Hm - 13]);
  } else if (!market) {
    // R12 а (2.5 §8 п. 3): «только вклад» — если в H − 13 деньги переходят во вклад перехода, строка с суммой; иначе строки нет
    const te = ev.find((e) => e.kind === "plan" && e.text === "переход во вклад за 13 месяцев до цели" && e.amount > 0);
    const tp = te && w.transition && w.transition.length ? prodOf(w.transition[0].product) : null;
    if (te && tp) rows.push([t("p.switch", { month: monthName(te.m) }), t("p.switch.dep", { product: tp.name, bank: tp.bank, amount: int(te.amount) }), src(tp), te.m + 0.1]);
  }
  rows.push([t("p.goal", { month: monthName(Hm) }), t("p.goal.do"), "", Hm]);
  rows.sort((a, b) => a[3] - b[3]);
  const cqx = w.c_q && w.c_q[input.q.toFixed(2)], cqv = cqx ? cqx.r3 : null;
  const planC = input.cUser !== null && input.cUser !== undefined
    ? t("plan.c_user", { c: int(input.cUser), cq: cqv !== null && cqv !== undefined ? int(cqv) : "—" })
    : t("plan.c_req", { c: int(c) });
  const p = $("#plan");
  p.hidden = false;
  p.innerHTML = `<div class="section-title"><h2>${esc(t("p.title"))}</h2></div><p class="aside-note">${esc(t("p.basis"))}</p><p class="v6-note">${esc(planC)}</p>
  <div class="paper"><table class="v6-table v6-plan"><thead><tr><th>${esc(t("p.when"))}</th><th>${esc(t("p.action"))}</th><th>${esc(t("p.src"))}</th></tr></thead>
  <tbody>${rows.map(([a, b, s]) => `<tr><td>${esc(a)}</td><td>${esc(b)}</td><td>${s}</td></tr>`).join("")}</tbody></table></div>
  <div class="v6-dl"><button class="v6-btn ghost" id="pdf">${esc(t("p.download.pdf"))}</button><button class="v6-btn ghost" id="ics">${esc(t("p.download.ics"))}</button></div><p class="v6-help">${esc(t("p.saved"))}</p>`;
  $("#pdf").onclick = () => window.print();
  $("#ics").onclick = () => ics(rows, Hm);
  try { localStorage.setItem("qim-v6-plan", JSON.stringify({ at: new Date().toISOString(), input, rows: rows.map(([a, b]) => [a, b]) })); } catch {}
}

/** Напоминания (.ics): одна запись на строку плана; «каждый месяц» — повтор на срок цели. Файл собирается в браузере. */
function ics(rows, Hm) {
  const d0 = new Date(); d0.setDate(1);
  const day = (m) => { const d = new Date(d0); d.setMonth(d.getMonth() + m); return d.toISOString().slice(0, 10).replace(/-/g, ""); };
  const clean = (s) => String(s).replace(/[\\;,]/g, (c) => "\\" + c).replace(/\n/g, " ");
  const ev = rows.map(([a, b, , m, rep], i) => ["BEGIN:VEVENT", `UID:qim-v6-${Date.now()}-${i}@local`, `DTSTAMP:${day(0)}T090000Z`, `DTSTART;VALUE=DATE:${day(m)}`,
    rep === "monthly" ? `RRULE:FREQ=MONTHLY;COUNT=${Math.max(1, Hm - 1)}` : rep === "yearly" ? `RRULE:FREQ=YEARLY;COUNT=${Math.max(1, Math.floor((Hm - 13) / 12))}` : null,
    `SUMMARY:${clean(b).slice(0, 180)}`, `DESCRIPTION:${clean(a)}`, "END:VEVENT"].filter(Boolean).join("\r\n"));
  const blob = new Blob([["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//QIM//v6//RU", ...ev, "END:VCALENDAR"].join("\r\n")], { type: "text/calendar" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "qim-plan.ics"; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
