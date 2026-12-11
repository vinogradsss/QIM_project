// QIM v6, движок — оркестратор расчёта (очередь v6, п. 2; DECISIONS 08.12): быстрый C_q (2.6 §2) по всем кандидатам 3.1,
// точный поиск (2.6 §3) — только для финалистов (победитель, ничьи, альтернативы 3.4 §3, D100), показатели 2.7 — для показанных.
// Без DOM. «Мир» одного ввода (makeWorld) детерминирован по номеру сценария s, поэтому его можно резать по потокам (worker.js):
// каждый поток считает свой срез сценариев [s0, s1), оркестратор склеивает массивы W и считает квантили на всех S.
import { makeScenarios, fxPath, toniaOnDate, kasePart, kaseStock, PATHS } from "./scenarios.js";
import { runScenario, TRANSITION } from "./portfolio.js";
import { monthlyRate, spreadFor, kdifLimit, fitsTerm, FLOOR } from "./deposit.js";
import { INVESTOR, MIN_PRICE } from "./securities.js";
import { buildGrid, nameOf, pickDeposit, etfSet, admitStocks, stockCount, pickStocks, chooseWinner, alternatives, k3Pool, tieOrder } from "./candidates.js";
import { fastC, cOf, kth, kIndex, exactC, roundUpR3, seOfBatches } from "./required.js";
import { shareSuccess, worst10GoalShare, median } from "./metrics.js";
import { fromSeriesFiles } from "./data.js";

export const QS = [0.9, 0.85, 0.8];
export const C0_DEFAULT = 100000;           // 2.6 §2: c₀, пока C_q вклада-только не посчитан
export const NB = 10;                       // пачки для SE (2.6 §4)
const LIQUID_ID = "kaspi_deposit";          // ликвидный вклад и второй банк по умолчанию (2.3 §5, 3.1 §3)
const TRANSITION_ID = "freedom_moneybox";   // вклад перехода за 13 мес. (2.5 §3.2)
const KDIF_SHARE = 0.8;                     // D42

// ---------- мир одного ввода ----------
/** raw = {series: объект fromSeriesFiles или файлы рядов М, deposits, etfs, stocks}; input = {G, H, A0, goalType, cap}.
 *  Возвращает мир: сценарии, справочники, cfgFor(cand, c), scenario(s, cfg). */
export function makeWorld(raw, input, { S = PATHS, s0 = 0, s1 = S, shared = null } = {}) {
  const series = raw.series.params ? raw.series : fromSeriesFiles(raw.series);
  const { H, A0 = 0, goalType = "any" } = input;
  const P = series.params, FX0 = series.state.FX0, Tt = P.T_today;
  // shared — кэш на сессию (решение владельца 09.12): сценарии и их базы зависят только от H и S (ряды и справочники те же),
  // поэтому при пересчёте с тем же сроком не строятся заново
  const keyHS = `${H}|${S}`;
  if (shared && !shared.sets.has(keyHS)) shared.sets.set(keyHS, makeScenarios(series, H, { S, ppp: P.PPP_now }));
  const set = shared ? shared.sets.get(keyHS) : makeScenarios(series, H, { S, ppp: P.PPP_now });
  if (shared && shared.sets.size > 4) shared.sets.delete(shared.sets.keys().next().value);       // не больше 4 сроков в памяти
  const products = raw.deposits.products, limits = raw.deposits.kdif_limits_kzt || {};
  const goalOk = (p) => (p.goal_types || []).includes("any") || (p.goal_types || []).includes(goalType);
  const liqP = products.find((p) => p.id === LIQUID_ID) || null;
  const liqSpread = liqP ? spreadFor(liqP, liqP.terms[0].months) : null;
  const liquid = liqP ? { gesv: liqP.terms[0].gesv, spread: liqSpread, withdrawal_fee: liqP.withdrawal_fee || null } : null;
  const trP = products.find((p) => p.id === TRANSITION_ID);
  const trT = trP && (trP.terms || []).find((t) => t.months === TRANSITION);
  const transition = trT ? { product: trP, rate: trT.gesv, term: TRANSITION } : null;
  // цены: из справочника, а пока цен нет (prices_<дата>.json) — последний уровень ряда М (etf_usd / stocks_usd)
  const etfs = (raw.etfs.etfs || raw.etfs).map((e) => ({ ...e, price_usd: e.price_usd ?? series.etf_p0[e.ticker]?.usd ?? null }))
    .filter((e) => series.etf_dev[e.ticker]);
  const info = Object.fromEntries((raw.stocks.stocks || []).map((s) => [s.ticker, s]));
  const stockList = Object.entries(series.stocks).map(([tk, s]) => ({
    ...(info[tk] || { ticker: tk, sector: "—" }), ticker: tk,
    price_usd: info[tk]?.price_usd ?? s.p0.usd, history_start: info[tk]?.history_start ?? series.window[0],
  }));
  const asOf = Object.values(series.stocks)[0]?.p0.month || series.window[1];
  const admitted = admitStocks(stockList.filter((s) => s.price_usd >= MIN_PRICE), { fx0: FX0, asOf });
  const mBar = admitted.length ? admitted.reduce((a, s) => a + s.m_kzt, 0) / admitted.length : Infinity;
  const limitOf = (p) => Math.min(kdifLimit(p.kdif_type, limits).limit, limits.total_per_bank ?? Infinity);

  // ожидаемый путь без шоков (2.5 §4): TONIA — медианный путь (решение владельца 09.12: медиана TONIA «на дату» по всем S
  // сценариям в каждом месяце; текст 2.3 §8 — М), ETF — центр CEN, акции — μ, KASE — μ̄ восьми бумаг (2.2 §4), курс — только дрейф.
  // Медиана — по всем S, а не по срезу потока: цепочка банков одинакова во всех потоках (пул = локальный).
  const medTonia = (() => {
    const key = keyHS + "|med";
    if (shared && shared.meds && shared.meds.has(key)) return shared.meds.get(key);
    const cols = Array.from({ length: H + 1 }, () => new Float64Array(S));
    for (let s = 0; s < S; s++) {
      const ta = toniaOnDate(set.path(s).Ts, Tt);
      for (let m = 0; m <= H; m++) cols[m][s] = ta(m);
    }
    const med = Float64Array.from(cols, (c) => median(c));
    if (shared) (shared.meds ||= new Map()).set(key, med);
    return med;
  });
  let expScMemo = null;
  const expScOf = () => {
    if (expScMemo) return expScMemo;
    const med = medTonia(), fxLog = Float64Array.from(set.drift), liqM = new Float64Array(H + 1);
    for (let m = 1; m <= H; m++) liqM[m] = liquid ? monthlyRate(Math.max(FLOOR, med[m - 1] + liquid.spread)) : 0;
    expScMemo = { med, fx: fxPath(FX0, fxLog), toniaAt: (m) => med[Math.max(0, Math.min(H, m))], liqMonthly: liqM, rKase: new Float64Array(H).fill(series.kase8.mu_bar),
                  ret: (sec) => new Float64Array(H).fill(sec.cls === "stk" ? series.stocks[sec.id].mu : sec.cls === "kase" ? series.kase8.mu[sec.k] : P.CEN) };
    return expScMemo;
  };

  /** Цепочка банков КФГД по ожидаемому пути (2.5 §4). Возвращает {chain, start0, events, warnings}. */
  function kdifChain(base, c) {
    const bank1 = base.bank1, expSc = expScOf(), med = expSc.med;
    const flows = [];
    runScenario({ ...base, chain: [{ spec: bank1, from: 0 }], flows }, { ...expSc, r: base.secs.map(expSc.ret) }, c);
    const byM = new Map(), trM = H - TRANSITION;
    let trAmt = 0;
    for (const f of flows) { if (f.transition) trAmt += f.amount; else byM.set(f.m, (byM.get(f.m) || 0) + f.amount); }
    const months = [...new Set([...byM.keys(), ...(trAmt > 0 ? [trM] : [])])].sort((a, b) => a - b);
    const chain = [{ spec: bank1, from: 0 }], used = new Set([bank1.product.bank]), events = [], warnings = [];
    let cur = bank1, curFrom = 0, room = KDIF_SHARE * limitOf(bank1.product), peak = 0;
    // рост 1 ₸ из месяца m до H на ожидаемом пути: первый срок — ГЭСВ продукта, дальше — продление max(FLOOR, TONIA_med(месяц продления) + спред)
    const renewAt = (spec, rm) => { const sp = spreadFor(spec.product, spec.term); return sp === null ? (liquid ? Math.max(FLOOR, med[rm] + liquid.spread) : 0) : Math.max(FLOOR, med[rm] + sp); };
    const gMemo = new Map();
    const gAt = (spec, from, m) => {
      const key = `${spec.product.id}|${spec.term}|${from}|${m}`;
      if (gMemo.has(key)) return gMemo.get(key);
      const r1 = monthlyRate(spec.rate);
      let x = 1;
      for (let k = m + 1; k <= H; k++) {
        const j = Math.floor((k - from - 1) / spec.term);                   // номер срока: 0 — первый, по ГЭСВ
        x *= 1 + (j <= 0 ? r1 : monthlyRate(renewAt(spec, Math.min(H, from + j * spec.term))));
      }
      gMemo.set(key, x);
      return x;
    };
    const g = (spec, m) => gAt(spec, curFrom, m);
    // вклад перехода H − 13 (2.5 §4, ответ Р 09.12): в банке цепочки — продукт со сроком, кончающимся к цели (D45a),
    // с пополнением, по типу цели и мин. сумме; наибольшая ГЭСВ (ничья — «Копилка» 13 мес.)
    const trOf = (bank, amt) => {
      let best = null;
      for (const p of products) {
        if (p.bank !== bank || !goalOk(p) || !p.top_up || p.in_default_variants === false || (p.min_amount_kzt || 0) > amt) continue;
        for (const t of p.terms || []) {
          if (!fitsTerm(H, trM, t.months) || !t.gesv) continue;
          if (!best || t.gesv > best.rate + 1e-12 || (Math.abs(t.gesv - best.rate) <= 1e-12 && p.id === TRANSITION_ID)) best = { product: p, rate: t.gesv, term: t.months };
        }
      }
      return best;
    };
    const trAlloc = [];
    let trOver = 0;                                         // деньги перехода сверх 0,8·лимита банков с таким продуктом (на дату H)
    const placeTransition = () => {
      let amt = trAmt;
      while (amt > 1e-6) {
        const sp = trOf(cur.product.bank, amt);
        if (sp && room > 1) {
          const gg = gAt(sp, trM, trM), fit = Math.min(amt, room / gg);
          trAlloc.push({ spec: sp, amount: fit }); room -= fit * gg; peak += fit * gg; amt -= fit;
          if (amt <= 1e-6) break;
        }
        // следующий банк цепочки с таким продуктом (наибольшая ГЭСВ на этот срок)
        let nx = null;
        for (const b of new Set(products.map((p) => p.bank))) {
          if (used.has(b)) continue;
          const sb = trOf(b, amt);
          if (sb && (!nx || sb.rate > nx.rate + 1e-12)) nx = sb;
        }
        if (!nx) {                                         // банков не хватает: остаток — в последний вклад перехода (или «Копилку»)
          const sp2 = trAlloc.length ? trAlloc[trAlloc.length - 1].spec : sp || transition;
          if (!sp2) break;
          trAlloc.push({ spec: sp2, amount: amt }); room -= amt * gAt(sp2, trM, trM); peak += amt * gAt(sp2, trM, trM); trOver += amt * gAt(sp2, trM, trM); amt = 0;
          break;
        }
        events.push({ m: trM, kind: "kdif", bank: cur.product.bank, bank2: nx.product.bank, product2: nx.product.name || nx.product.id, product2_id: nx.product.id });
        chain.push({ spec: nx, from: trM }); used.add(nx.product.bank);
        cur = nx; curFrom = trM; room = KDIF_SHARE * limitOf(nx.product);
      }
    };
    const next = (m, amt) => {
      const free = products.filter((p) => !used.has(p.bank) && goalOk(p) && p.top_up && p.in_default_variants !== false);
      return free.length ? pickDeposit(free, { H: H - m, goalType, firstAmount: amt, kdifLimits: limits }) : null;
    };
    const start0 = [1];
    for (const m of months) {
      if (m === trM && trAmt > 0) placeTransition();
      let amt = byM.get(m) || 0;
      while (amt > 1e-6) {
        const fit = Math.max(0, Math.min(amt, room / g(cur, m)));
        if (fit >= amt - 1e-6 || m >= H) { room -= amt * g(cur, m); peak += amt * g(cur, m); break; }
        const nx = next(m, amt - fit);
        if (!nx) { room -= amt * g(cur, m); peak += amt * g(cur, m); break; }        // банков не хватает: остаток в последнем
        if (m === 0) start0[chain.length - 1] = fit / byM.get(0);
        peak += fit * g(cur, m); amt -= fit;
        events.push({ m, kind: "kdif", bank: cur.product.bank, bank2: nx.product.bank, product2: nx.product.name || nx.product.id, product2_id: nx.product.id });
        chain.push({ spec: nx, from: m === 0 ? 0 : m }); used.add(nx.product.bank);
        if (m === 0) start0.push(1);                       // доля последнего банка уточняется на следующем круге
        cur = nx; curFrom = m; room = KDIF_SHARE * limitOf(nx.product);
      }
      if (m === 0 && start0.length > 1) {                  // нормировка долей старта: последний банк берёт остаток
        const s = start0.slice(0, -1).reduce((a, b) => a + b, 0);
        start0[start0.length - 1] = Math.max(0, 1 - s);
      }
    }
    // все подходящие банки: Σ 0,8·лимит; пик ожидаемого остатка больше → p.kdif.short (R3)
    const byBank = {};
    for (const p of products) if (goalOk(p) && p.top_up && p.in_default_variants !== false && (p.terms || []).some((x) => x.gesv)) byBank[p.bank] = Math.max(byBank[p.bank] || 0, limitOf(p));
    const cap = Object.values(byBank).reduce((a, l) => a + KDIF_SHARE * l, 0);
    const short = Math.max(peak - cap, trOver);           // переход не поместился в банки с вкладом к цели — тоже без гарантии
    if (short > 1) warnings.push({ key: "p.kdif.short", amount: roundUpR3(short) });
    const merged = [];
    for (const a of trAlloc) { const x = merged.find((y) => y.spec.product.id === a.spec.product.id && y.spec.term === a.spec.term); if (x) x.amount += a.amount; else merged.push({ ...a }); }
    const trShares = trAmt > 0 && merged.length ? merged.map((a) => ({ spec: a.spec, share: a.amount / trAmt })) : null;
    return { chain, start0: chain.length > 1 && chain[1].from === 0 ? start0 : null, events, warnings, peak, cap, trOver, trAlloc: trShares };
  }

  /** Конфигурация кандидата при взносе c (3.3 §3: N акций и набор ETF зависят от c). */
  const cfgMemo = new Map();
  function cfgFor(cand, c) {
    const key = cand.id + "|" + c;
    if (cfgMemo.has(key)) return cfgMemo.get(key);
    if (cand.self) { const cfg = selfCfg(cand.self, c); cfgMemo.set(key, cfg); return cfg; }
    const w = { dep: cand.w.dep, etf: cand.w.etf, stk: cand.w.stk, kase: cand.w.kase || 0 };
    const labels = [...(cand.labels || [])], warnings = [];
    let stocks = [];
    if (w.stk > 0) {
      const n = Number.isFinite(mBar) ? stockCount({ A0, c, wStk: w.stk, mBar }) : { N: 0 };
      if (n.N === 0) { w.etf += w.stk; w.stk = 0; labels.push("stocks_to_etf"); }
      else stocks = pickStocks(admitted, n.N);
    }
    const etfPart = w.etf > 0 ? etfSet(etfs, { etfMonthlyKzt: c * w.etf, fx0: FX0 }) : [];
    const bank1 = pickDeposit(products, { H, goalType, firstAmount: Math.max(A0 * w.dep, c * w.dep), kdifLimits: limits }) ||
                  (liqP ? { product: liqP, rate: liqP.terms[0].gesv, term: liqP.terms[0].months } : null);
    // KASE-часть M4/M5 (2.2 §4, 2.4): 8 бумаг поровну, целыми лотами через копилки, цена в ₸ (p0 М), комиссия KASE
    const kaseSecs = w.kase > 0 ? series.kase8.ids.map((id, k) => ({ id: series.kase8.ticker[k], cls: "kase", k, share: 1 / series.kase8.ids.length,
                                                                       P0: series.kase8.p0[k], lot: series.kase8.lot[k], er: 0 })) : [];
    const base = { H, A0, w, secs: [...etfPart, ...stocks, ...kaseSecs], tariff: INVESTOR, bank1, transition, liquid, floor: FLOOR };
    const k = bank1 ? kdifChain(base, c) : { chain: [], start0: null, events: [], warnings: [] };
    const cfg = { ...base, chain: k.chain, start0: k.start0, trAlloc: k.trAlloc || null, labels, kdif: k, warnings: [...warnings, ...k.warnings],
                  sig: JSON.stringify([w, base.secs.map((s) => s.id), bank1 && bank1.product.id]) };
    cfgMemo.set(key, cfg);
    return cfg;
  }

  /** «Выберу сам» (3.5): доли человека как есть — акции не сливаются в ETF, срок вклада любой из terms[].
   *  sp = {deps: [{product, term, share}], etfs: [{ticker, share}], stocks: [{ticker, share}]}, доли — от взноса, сумма 1.
   *  Упрощение Р (ждёт М): несколько вкладов → в модели основной вклад — с наибольшей долей; срок не кончается к цели →
   *  деньги, для которых срок не подходит, ждут на ликвидном вкладе (2.3 §5), досрочное закрытие (2.3 §6) не моделируется. */
  function selfCfg(sp, c) {
    const sum = (a) => (a || []).reduce((x, y) => x + y.share, 0);
    const w = { dep: sum(sp.deps), etf: sum(sp.etfs), stk: sum(sp.stocks), kase: 0 };
    const byE = Object.fromEntries(etfs.map((e) => [e.ticker, e])), byS = Object.fromEntries(stockList.map((s) => [s.ticker, s]));
    const secs = [
      ...(sp.etfs || []).filter((e) => byE[e.ticker] && e.share > 0).map((e) => ({ id: e.ticker, cls: "etf", share: e.share / w.etf, P0: byE[e.ticker].price_usd, er: byE[e.ticker].expense_ratio || 0 })),
      ...(sp.stocks || []).filter((s) => byS[s.ticker] && s.share > 0).map((s) => ({ id: s.ticker, cls: "stk", share: s.share / w.stk, P0: byS[s.ticker].price_usd, er: 0 })),
    ];
    const main = [...(sp.deps || [])].sort((a, b) => b.share - a.share)[0];
    const prod = main ? products.find((p) => p.id === main.product) : null;
    const tm = prod && (prod.terms || []).find((x) => x.months === main.term);
    const bank1 = tm ? { product: prod, rate: tm.gesv, term: tm.months, allowEarly: true } : (liqP ? { product: liqP, rate: liqP.terms[0].gesv, term: liqP.terms[0].months } : null);
    const base = { H, A0, w, secs, tariff: INVESTOR, bank1, transition, liquid, floor: FLOOR };
    const k = bank1 ? kdifChain(base, c) : { chain: [], start0: null, events: [], warnings: [] };
    return { ...base, chain: k.chain, start0: k.start0, trAlloc: k.trAlloc || null, labels: ["self"], kdif: k, warnings: k.warnings, sig: "self" };
  }

  /** База сценария s (кэш на мир): курс, TONIA «на дату», ставка ликвидного вклада (TONIA_s(m − 1), 2.3 §5), инфляция. */
  // 2.8 стресс «как в 2015»: к лог-курсу каждого сценария в месяцы 1…12 прибавляется ln(1,9)/12 (D59); вклад, TONIA, KASE,
  // инфляция и ожидаемый путь КФГД не шокируются; строки и сид те же (парное сравнение со счётом без стресса)
  const stress = !!input.stress, SHOCK = Math.log(1.9) / 12;
  const keyB = `${keyHS}|${s0}|${s1}|${stress ? "stress" : ""}`;
  if (shared && !shared.bases.has(keyB)) shared.bases.set(keyB, new Array(Math.max(0, s1 - s0)));
  const bases = shared ? shared.bases.get(keyB) : new Array(Math.max(0, s1 - s0));
  function baseOf(s) {
    let x = bases[s - s0];
    if (x) return x;
    const p = set.path(s);
    const ta = toniaOnDate(p.Ts, Tt), tArr = new Float64Array(H + 1), liqM = new Float64Array(H + 1);
    for (let m = 0; m <= H; m++) tArr[m] = ta(m);
    for (let m = 1; m <= H; m++) liqM[m] = liquid ? monthlyRate(Math.max(FLOOR, tArr[m - 1] + liquid.spread)) : 0;
    let infl = 1;
    for (let t = 0; t < H; t++) infl *= 1 + p.infl[t];
    let fxLog = p.fx;
    if (stress) { fxLog = Float64Array.from(p.fx); for (let t = 0; t < Math.min(12, H); t++) fxLog[t] += SHOCK; }
    x = { bas: p.bas, row: p.row, fx: fxPath(FX0, fxLog), toniaAt: (m) => tArr[m], liqMonthly: liqM, infl };
    bases[s - s0] = x;
    return x;
  }
  /** Сценарий s для конфигурации: доходности бумаг (2.2) — в буферы конфигурации, без новых массивов. */
  const CEN = P.CEN;
  function scenario(s, cfg) {
    const b = baseOf(s);
    const buf = cfg._buf || (cfg._buf = { r: cfg.secs.map(() => new Float64Array(H)), k: new Float64Array(H) });
    cfg.secs.forEach((sec, j) => {
      const out = buf.r[j];
      if (sec.cls === "etf") {
        const dev = series.etf_dev[sec.id];
        for (let t = 0; t < H; t++) out[t] = b.bas[t] + dev[b.row[t]];
      } else if (sec.cls === "kase") {
        kaseStock(series, set, s, b.row, sec.k, out);
      } else {
        const st = series.stocks[sec.id], dj = st.se_mean_e * set.zStock(st.j)[s];
        for (let t = 0; t < H; t++) out[t] = st.mu + st.beta_star * (b.bas[t] - CEN) + dj + st.e[b.row[t]];
      }
    });
    const rKase = cfg.w.kase > 0 && !cfg.secs.some((x) => x.cls === "kase") ? kasePart(series, set, s, b.row, buf.k) : null;     // без лотов — часть целиком
    return { fx: b.fx, toniaAt: b.toniaAt, liqMonthly: b.liqMonthly, r: buf.r, rKase, infl: b.infl };
  }

  return { series, input, S, s0, s1, H, FX0, set, cfgFor, scenario, products, liquid, transition, admitted, etfs, as_of: series.as_of,
           medTonia, medKey: keyHS + "|med" };
}

/** Прогон одного задания на срезе сценариев мира. job = {cand, c, cfgC (взнос для конфигурации), metrics, idx?: номера сценариев среза}.
 *  Возвращает {W, fees?, mdd?, today?, events?} — Float64Array длины s1 − s0. */
export function runBatch(world, job) {
  const cfg = world.cfgFor(job.cand, job.cfgC ?? job.c);
  const idx = job.idx || null, n = idx ? idx.length : world.s1 - world.s0, W = new Float64Array(n);
  const W2 = job.c2 !== undefined && job.c2 !== null ? new Float64Array(n) : null;   // второй взнос на тех же сценариях (быстрая формула: 0 и c₀)
  const fees = job.metrics ? new Float64Array(n) : null, mdd = job.metrics ? new Float64Array(n) : null, today = job.metrics ? new Float64Array(n) : null;
  for (let i = 0; i < n; i++) {
    const sc = world.scenario(idx ? idx[i] : world.s0 + i, cfg);
    const r = runScenario(cfg, sc, job.c);
    W[i] = r.W;
    if (W2) W2[i] = runScenario(cfg, sc, job.c2).W;
    if (job.metrics) { fees[i] = r.fees; mdd[i] = mddOf(r.V, r.F); today[i] = r.W / sc.infl; }
  }
  return { W, W2, fees, mdd, today };
}

/** Трасса одного сценария (план по среднему сценарию, 4.6). */
export function traceOne(world, cand, c, s) {
  const cfg = world.cfgFor(cand, c);
  const r = runScenario({ ...cfg, trace: true }, world.scenario(s, cfg), c);
  return { W: r.W, events: r.events, bought: r.bought };
}

function mddOf(V, F) {                                     // = metrics.mddOfPath, без лишних проверок (горячий цикл)
  let I = 1, peak = 1, mdd = 0;
  for (let m = 1; m < V.length; m++) {
    if (!(V[m - 1] > 0)) continue;
    I = I * (V[m] - (F[m] || 0)) / V[m - 1];
    if (I > peak) peak = I;
    const d = I / peak - 1;
    if (d < mdd) mdd = d;
  }
  return mdd;
}

// ---------- исполнители ----------
/** Локальный исполнитель (тот же поток): для тестов и как запасной путь без Worker. */
export function localPool(raw, input, { S = PATHS, shared = null } = {}) {
  const world = makeWorld(raw, input, { S, shared });
  return { world, S, run: async (job) => runBatch(world, job), trace: async (cand, c, s) => traceOne(world, cand, c, s), close() {} };
}

// ---------- оркестратор ----------
const batchesOf = (arr, f, nb = NB) => {
  const size = Math.floor(arr.length / nb), out = [];
  for (let b = 0; b < nb; b++) out.push(f(arr.subarray(b * size, (b + 1) * size)));
  return out;
};
const shareOk = (W, G, q) => shareSuccess(W, G) >= q - 1e-12;

/** Полный расчёт. input = {G, H, A0, cUser|null, goalType, q, criterion: "K1"|"K2"|"K3", cap}.
 *  pool — localPool или workerPool (worker.js); onProgress({phase, done, total}). Возвращает JSON результата (2.7 §3, 3.4 §3). */
export async function calculate(pool, input, { onProgress = () => {}, onPartial = null } = {}) {
  const t0 = Date.now();
  const { G, H, A0 = 0, q = 0.9, criterion = "K1", cap = 1 } = input;
  const cUser = input.cUser ?? null;
  const bad = checkInput(input);
  if (bad) return { ok: false, error: bad, reason: bad };                 // защита от обхода формы (SPEC_input_and_cards)
  const log = [], warnings = [];
  const grid = buildGrid({ H, cap, ...(input.grid ? { grid: input.grid } : {}) });     // 3.6: другая сетка — только пакетный прогон
  const d100 = grid.find((c) => c.id === "D100");
  let done = 0, total = 2 * grid.length + 6 * 14, nShown = grid.length;
  const tick = (phase) => onProgress({ phase, done: ++done, total: Math.max(total, done + 1), n: nShown });
  // (кандидат, c, cfgC) → обещание прогона на всех S; независимые прогоны подаются сразу — потоки не простаивают
  const cache = new Map();
  let phase = "fast";
  const stats = { runs: {}, ms: {}, busy: {} }, mark = (ph) => { stats.ms[phase] = Date.now() - t0; stats.busy[phase] = Math.round(pool.busy || 0); phase = ph; };
  const slim = (c) => ({ id: c.id, w: c.w, labels: c.labels || [], kind: c.kind, self: c.self || null });
  const zeros = { W: new Float64Array(pool.S) };
  const run = (cand, c, cfgC = c, metrics = false) => {
    if (c === 0 && A0 === 0 && !metrics) return Promise.resolve(zeros);     // без денег W ≡ 0 — прогон не нужен
    const key = `${cand.id}|${c}|${cfgC}`;
    if (cache.has(key + "|1")) return cache.get(key + "|1");                 // прогон с показателями закрывает обычный
    if (!metrics && cache.has(key)) return cache.get(key);
    stats.runs[phase] = (stats.runs[phase] || 0) + 1;
    const pr = pool.run({ cand: slim(cand), c, cfgC, metrics }).then((r) => { tick(metrics ? "metrics" : "run"); return r; });
    cache.set(key + (metrics ? "|1" : ""), pr);
    return pr;
  };

  // 1) быстрая формула для D100 при c₀ = 100 000 → c₀ для остальных = C_fast(D100)
  const fast = async (cand, c0) => {
    let A, Wc;
    if ((A0 === 0) || cache.has(`${cand.id}|0|${c0}`)) [A, Wc] = (await Promise.all([run(cand, 0, c0), run(cand, c0, c0)])).map((r) => r.W);
    else {                                                   // оба прогона одним заданием: доходности сценария строятся один раз
      stats.runs[phase] = (stats.runs[phase] || 0) + 2;
      const pr = pool.run({ cand: slim(cand), c: 0, c2: c0, cfgC: c0, metrics: false }).then((r) => { tick("run"); tick("run"); return r; });
      cache.set(`${cand.id}|0|${c0}`, pr.then((r) => ({ W: r.W })));
      cache.set(`${cand.id}|${c0}|${c0}`, pr.then((r) => ({ W: r.W2 })));
      const r = await pr; A = r.W; Wc = r.W2;
    }
    const ci = new Float64Array(A.length);
    for (let i = 0; i < A.length; i++) ci[i] = cOf(G, A[i], (Wc[i] - A[i]) / c0);
    const cq = {};
    for (const qq of QS) cq[qq] = kth(ci, qq);
    const bq = batchesOf(ci, (x) => kth(x, q));
    const share = cUser !== null ? ci.reduce((a, x) => a + (x <= cUser ? 1 : 0), 0) / ci.length : null;
    const bs = cUser !== null ? batchesOf(ci, (x) => x.reduce((a, y) => a + (y <= cUser ? 1 : 0), 0) / x.length) : null;
    return { ci, cq, bq, se: seOfBatches(bq), share, bs, c0 };
  };
  const fD = await fast(d100, C0_DEFAULT);
  mark("fast_rest");
  const c0 = Number.isFinite(fD.cq[q]) && fD.cq[q] > 0 ? Math.ceil(fD.cq[q] / 10) * 10 : C0_DEFAULT;
  const cands = [];
  const seen = new Map();
  if (pool.medReady) await pool.medReady;                   // медиана TONIA считается в потоке (пул), главный поток не замирает (2.9)
  for (const cand of grid) {
    const cfg = pool.world.cfgFor(cand, c0);
    if (seen.has(cfg.sig)) { seen.get(cfg.sig).labels.push(`= ${cand.id}`); continue; }   // слился с другим (акции → ETF)
    const row = { ...cand, labels: [...cand.labels] };
    cands.push(row); seen.set(cfg.sig, row);
  }
  await Promise.all(cands.map(async (row) => {
    const f = row.id === "D100" && c0 === C0_DEFAULT ? fD : await fast(row, c0);
    Object.assign(row, { fast: f, cq: f.cq[q], X: f.cq[q], batches: f.bq });
  }));

  // 2) отбор финалистов по критерию на быстрых числах
  mark("select");
  let crit = criterion, k3none = false;
  const pick = (list, higher) => chooseWinner(list, { higherIsBetter: higher });
  let sel;
  const selectAll = async () => {
    crit = criterion; k3none = false;
    if (crit === "K2" && cUser !== null) {
      for (const c of cands) { c.X = c.fast.share; c.batches = c.fast.bs; }
      sel = pick(cands, true);
    } else if (crit === "K3" && cUser !== null) {
      const poolK3 = k3Pool(cands, cUser);
      if (!poolK3.length) { k3none = true; crit = "K1"; for (const c of cands) { c.X = c.cq; c.batches = c.fast.bq; } sel = pick(cands, false); }
      else {
        await Promise.all(poolK3.map(async (c) => {
          const r = await run(c, cUser, cUser, true);
          c.X = median(r.mdd); c.batches = batchesOf(r.mdd, median);
        }));
        sel = pick(poolK3, true);
      }
    } else { crit = "K1"; for (const c of cands) { c.X = c.cq; c.batches = c.fast.bq; } sel = pick(cands, false); }
  };
  await selectAll();
  if (!sel.winner) return { ok: false, reason: "недостижимо при любом взносе", candidates: cands.map(brief), log, ms: Date.now() - t0 };
  const higher = crit !== "K1";
  const pool3 = crit === "K3" ? cands.filter((c) => Number.isFinite(c.X) && c.cq <= cUser) : cands;
  const alts0 = alternatives(pool3, sel.winner, { higherIsBetter: higher });
  // финалисты (решение владельца 09.12): до первого показа точный поиск — только у 3 (все ничьи, если их больше);
  // остальные альтернативы и D100 — с быстрой оценкой (approx), их точные C_q — вторым этапом, вместе с другими q победителя
  const ensure = (c) => cands.find((x) => x.id === c.id) || c;
  const ranked = uniq([...sel.tied, ...alts0].map(ensure));
  const first = ranked.slice(0, Math.max(3, sel.tied.length));
  const later = uniq([...ranked.slice(first.length), d100].map(ensure)).filter((c) => !first.includes(c));
  for (const c of [...first, ...later]) c.exact ||= {};
  total = done + (first.length + later.length + 2) * 15 + 6;

  // 3) точный поиск C_q (2.6 §3) для финалистов при выбранном q; ok(c) — полный прогон 2.5 на всех S
  // exactC синхронный: повторяем его, досчитывая недостающее ok(c) одним полным прогоном; порядок вызовов — как в 2.6 §3
  // ok(c) с ранней остановкой (решение владельца 09.12): сценарии — от трудных к лёгким (c_i быстрой формулы по убыванию),
  // пачками; счёт прекращается, как только исход известен: неудач > S − n или успехов ≥ n, где n — наименьшее число успехов
  // с n/S ≥ q. Это тот же ответ, что shareOk на всех S, — без допущений; бисекция 2.6 §3 и её вызовы не меняются.
  const needOf = (qq) => { const S = pool.S; let n = Math.ceil(qq * S); while (n > 0 && (n - 1) / S >= qq - 1e-12) n--; while (n / S < qq - 1e-12) n++; return n; };
  const orders = new Map(), okCache = new Map();
  const hardOrder = (cand) => {
    if (!orders.has(cand.id)) {
      const ci = cand.fast.ci, o = Int32Array.from({ length: ci.length }, (_, k) => k);
      o.sort((a, b2) => (ci[b2] - ci[a]) || (a - b2));                 // Infinity — первыми; NaN не бывает (cOf)
      orders.set(cand.id, o);
    }
    return orders.get(cand.id);
  };
  const CHUNKS = [0.12, 0.2, 0.35, 1];                                 // доли S нарастающим итогом
  const okAt = (cand, c, qq) => {
    const key = `${cand.id}|${c}|${qq}`;
    if (okCache.has(key)) return okCache.get(key);
    const pr = (async () => {
      if (cache.has(`${cand.id}|${c}|${c}|1`) || cache.has(`${cand.id}|${c}|${c}`) || (c === 0 && A0 === 0)) return shareOk((await run(cand, c)).W, G, qq);
      const S = pool.S, need = needOf(qq), maxFail = S - need, order = hardOrder(cand);
      let succ = 0, fail = 0, pos = 0;
      for (const f of CHUNKS) {
        const end = Math.min(S, Math.ceil(f * S)), idx = order.slice(pos, end);
        pos = end;
        stats.runs[phase] = (stats.runs[phase] || 0) + idx.length / S;
        const W = (await pool.run({ cand: slim(cand), c, cfgC: c, metrics: false, idx })).W;
        for (let k = 0; k < W.length; k++) if (W[k] >= G) succ++; else fail++;
        if (fail > maxFail) return false;
        if (succ >= need) return true;
      }
      return succ >= need;
    })();
    okCache.set(key, pr);
    return pr;
  };
  const exactFor = async (cand, qq) => {
    const okMap = new Map();
    for (let guard = 0; guard < 200; guard++) {
      let missing = null;
      try { return exactC((c) => { if (okMap.has(c)) return okMap.get(c); missing = c; throw STOP; }, cand.fast.cq[qq]); }
      catch (err) { if (err !== STOP) throw err; }
      okMap.set(missing, await okAt(cand, missing, qq));
      tick("exact");
    }
    throw new Error("точный поиск C_q: больше 200 шагов");
  };
  const exactAt = async (c, qq) => {
    if (!c.exact[qq]) c.exact[qq] = await exactFor(c, qq);
    if (qq === q && crit === "K1") c.X = c.exact[q].exact ?? Infinity;
  };
  // K2 — доля при c_u точным прогоном; SE — по пачкам (2.6 §4)
  const k2For = (list) => Promise.all(list.map(async (c) => {
    const W = (await run(c, cUser)).W;
    c.X = shareSuccess(W, G); c.batches = batchesOf(W, (x) => shareSuccess(x, G)); c.k2exact = true;
  }));
  const fastR3 = (c) => { const v = c.fast.cq[q]; return Number.isFinite(v) && v > 0 ? roundUpR3(v) : (v === 0 ? 0 : null); };

  // показатели 2.7 при c_u (или C_q после R3; пока точного нет — быстрая оценка после R3) + доля при C_q после R3
  const card = async (c) => {
    const cShow = cUser ?? (c.exact[q] ? c.exact[q].r3 : fastR3(c));
    const m = cShow !== null ? await run(c, cShow, cShow, true) : null;
    const cq = {};
    for (const qq of QS) {
      const e = c.exact[qq];
      if (e) {
        const atR3 = e.r3 !== null ? shareSuccess((await run(c, e.r3)).W, G) : null;
        cq[qq.toFixed(2)] = { exact: e.exact, r3: e.r3, share_at_r3: atR3, se: c.fast.se, reason: e.reason, log: e.log };
      } else {
        const v = c.fast.cq[qq];
        cq[qq.toFixed(2)] = { approx: true, fast: Number.isFinite(v) ? v : null, r3: Number.isFinite(v) && v > 0 ? roundUpR3(v) : (v === 0 ? 0 : null) };
      }
    }
    const cfg = pool.world.cfgFor(c, cShow ?? c0);
    return {
      candidate_id: c.id, weights: cfg ? cfg.w : c.w, kind: c.kind, labels: c.labels, c_user: cUser, c_shown: cShow,
      approx: !c.exact[q] || (crit === "K2" && !c.k2exact),
      ...(m ? summary(m, G) : {}), c_q: cq,
      secs: cfg ? cfg.secs.map((s) => ({ id: s.id, cls: s.cls, share: s.share, P0: s.P0, note: s.note || null })) : null,
      deposit: cfg && cfg.bank1 ? { product: cfg.bank1.product.id, bank: cfg.bank1.product.bank, term: cfg.bank1.term, rate: cfg.bank1.rate } : null,
      transition: cfg && cfg.trAlloc ? cfg.trAlloc.map((a) => ({ product: a.spec.product.id, bank: a.spec.product.bank, term: a.spec.term, rate: a.spec.rate, share: a.share })) : null,
      kdif_chain: cfg ? cfg.chain.map((x) => ({ from: x.from, product: x.spec.product.id, bank: x.spec.product.bank })) : null,
      kdif_switch_month: cfg && cfg.chain.length > 1 ? cfg.chain[1].from : null,
      warnings: cfg ? cfg.warnings : [],
    };
  };
  // план: трасса на «среднем» сценарии (W ближе всего к медиане при показанном взносе)
  const planOf = async (c, cShow) => {
    if (cShow === null || !pool.trace) return null;
    const W = (await run(c, cShow, cShow, true)).W, med = kth(W, 0.5);
    let sMed = 0;
    for (let i = 0; i < W.length; i++) if (Math.abs(W[i] - med) < Math.abs(W[sMed] - med)) sMed = i;
    const tr = await pool.trace(c, cShow, sMed);
    const cfg = pool.world.cfgFor(c, cShow);
    return { scenario: sMed, W: tr.W, events: [...(cfg ? cfg.kdif.events : []), ...tr.events], bought: tr.bought };
  };
  // «Выберу сам» (3.5): портфель человека — тот же учёт, C_q и показатели; считается параллельно с финалистами
  const selfP = !input.self ? Promise.resolve(null) : (async () => {
    const sp = input.self, sum = (a) => (a || []).reduce((x, y) => x + y.share, 0);
    const sc = { id: "SELF", w: { dep: sum(sp.deps), etf: sum(sp.etfs), stk: sum(sp.stocks), kase: 0 }, kind: "self", labels: [], self: sp };
    sc.fast = await fast(sc, c0);
    sc.exact = { [q]: await exactFor(sc, q) };
    const so = await card(sc);
    so.plan = await planOf(sc, so.c_shown);
    if (so.plan) {
      const boughtIds = new Set(so.plan.events.filter((e) => e.kind === "buy").map((e) => e.id));
      so.not_bought = Object.keys(so.plan.bought).filter((id) => !boughtIds.has(id));   // 2.4 §6 «не куплена ни разу» — по событиям покупки
    }
    // срок вклада не кончается к цели → досрочное закрытие (3.5, 2.3 §6): что закрыто в среднем сценарии, по какой ставке
    const ev = so.plan ? so.plan.events.filter((e) => e.kind === "early") : [];
    const bk = pool.world.cfgFor(sc, so.c_shown ?? c0).bank1;
    so.early = ev.length ? { product: ev[0].product, term: bk ? bk.term : null, early_rate: ev[0].early_rate, m: ev[0].m, lost_kzt: ev.reduce((a, e) => a + e.lost, 0) } : null;
    return so;
  })();

  // 3) точный поиск у первых финалистов; победитель — среди посчитанных точно
  mark("exact");
  await Promise.all(first.map((c) => exactAt(c, q)));
  if (crit === "K2") await k2For(first);
  // второй проход сетки (3.1, конец; правило плана 3.6, подтверждено владельцем 10.12): вокруг победителя после точного C_q —
  // D_win ± 5 п.п. вклада с той же пропорцией ETF/акции, в границах 20…95 % вклада (D100 уже есть) и потолка анкеты;
  // считаются как все (быстрая оценка, точный C_q, показатель критерия) и выбор заново с той же ничьей 3.4.
  // Нет прохода для D100, M4, M5 и для пакетного прогона с другой сеткой (input.grid, 3.6).
  const exactOk = (c) => c.exact[q] && (crit !== "K2" || c.k2exact);
  const w0 = chooseWinner(first.filter(exactOk), { higherIsBetter: higher }).winner;
  if (w0 && w0.kind === "grid" && w0.w.dep < 1 && !input.grid && input.pass2 !== false) {
    const mk = w0.w.etf + w0.w.stk, fe = mk > 0 ? w0.w.etf / mk : 1, extra = [];
    for (const dd of [-0.05, 0.05]) {
      const d = Math.round((w0.w.dep + dd) * 100) / 100;
      if (d < 0.2 - 1e-9 || d > 0.95 + 1e-9 || Math.round((1 - d) * 100) > Math.round(cap * 100)) continue;
      const cand = { id: nameOf(d, (1 - d) * fe, (1 - d) * (1 - fe)), w: { dep: d, etf: (1 - d) * fe, stk: (1 - d) * (1 - fe), kase: 0 }, labels: ["второй проход"], kind: "grid", pass2: true };
      if (cands.some((x) => x.id === cand.id)) continue;
      const cfg = pool.world.cfgFor(cand, c0);
      if (seen.has(cfg.sig)) continue;                      // слился с имеющимся (акции → ETF)
      seen.set(cfg.sig, cand); extra.push(cand);
    }
    if (extra.length) {
      nShown = grid.length + extra.length; total += 17 * extra.length;
      await Promise.all(extra.map(async (row) => {
        const f = await fast(row, c0);
        Object.assign(row, { fast: f, cq: f.cq[q], X: f.cq[q], batches: f.bq, exact: {} });
        if (crit === "K3") {                                  // K3: в пуле — при C_q ≤ c_u (быстрая оценка, как у всех)
          if (row.cq !== null && row.cq <= cUser) { const r = await run(row, cUser, cUser, true); row.X = median(r.mdd); row.batches = batchesOf(r.mdd, median); }
          else row.X = NaN;
        }
        await exactAt(row, q);
      }));
      if (crit === "K2") await k2For(extra);
      cands.push(...extra); first.push(...extra);
      log.push(`второй проход: ${extra.map((x) => x.id).join(", ")} вокруг ${w0.id}`);
    }
  }
  const view = async () => {
    const all = uniq([...first, ...later]);
    // R13 (Т 10.12): при K3 выбор и альтернативы — только из пула (C_q ≤ c_u, как k3Pool); вне пула (в т. ч. D100) X = C_q, не MDD,
    // и «больше лучше» вытащило бы их наверх. D100 показывается отдельной строкой «просто вклад».
    const inPool = (c) => crit !== "K3" || (Number.isFinite(c.X) && c.cq !== null && c.cq <= cUser);
    const sel2 = chooseWinner(all.filter((c) => c.exact[q] && (crit !== "K2" || c.k2exact) && inPool(c)), { higherIsBetter: higher });
    const winner = sel2.winner;
    const alts = alternatives(all.filter(inPool), winner, { higherIsBetter: higher }).filter((c) => c.id !== "D100");
    const shown = uniq([winner, ...alts, d100].map(ensure));
    const out = await Promise.all(shown.map(card));
    return { sel2, winner, out, plan: await planOf(winner, out[0].c_shown) };
  };
  mark("cards");
  let v = await view();
  mark("self");
  const selfOut = await selfP;
  const result = () => ({
    self: selfOut,
    ok: true, input: { G, H, A0, cUser, q, criterion, cap, goalType: input.goalType || "any" }, criterion_used: crit, k3_none: k3none,
    S: pool.S, c0, winner: v.out[0], tie: v.sel2.tied.length > 1 && v.sel2.best !== v.winner,
    alternatives: v.out.filter((x) => x.candidate_id !== v.out[0].candidate_id && x.candidate_id !== "D100"),
    d100: v.out.find((x) => x.candidate_id === "D100") || null,
    candidates: cands.map(brief), plan: v.plan, warnings, log, as_of: pool.world.as_of, ms: Date.now() - t0, stats,
  });
  // 4) первый показ; затем второй этап: точные C_q остальных показанных и D100, другие q победителя (2.7 §1.7)
  mark("stage2"); stats.ms_partial = Date.now() - t0;
  if (onPartial) onPartial({ ...result(), partial: true });
  await Promise.all([...later.map((c) => exactAt(c, q)), ...QS.filter((qq) => qq !== q).map((qq) => exactAt(v.winner, qq))]);
  if (crit === "K2") await k2For(later);
  v = await view();
  // «только вклад» строкой сравнения (владелец 11.12): у D100 доля не монотонна по взносу (смена последнего банка КФГД),
  // и бисекция может дать верхнюю из границ → ищем ниже: шаг 1 000 ₸ до −10 %, нижний с долей ≥ q (устойчивая граница, не абсолютный минимум: узкие зубцы < 1 000 ₸ пропускаются), затем до 10 ₸.
  // Только если победитель — не D100 и в цепочке больше одного банка; выбор победителя не меняется.
  const dE = d100 && cands.find((x) => x.id === "D100"), eD = dE && dE.exact && dE.exact[q];
  if (eD && eD.exact > 0 && v.winner.id !== "D100" && (pool.world.cfgFor(dE, eD.exact)?.chain.length || 0) > 1) {
    const hiK = Math.ceil(eD.exact / 1000) - 1, loK = Math.ceil((0.9 * eD.exact) / 1000);
    let low = null;
    for (let k = loK; k <= hiK; k++) if (await okAt(dE, k * 1000, q)) { low = k * 1000; break; }
    if (low !== null) {
      let a = low - 1000, b = low;                          // ok(b), !ok(a) — граница этого участка до 10 ₸
      while (b - a > 10) { const m = 10 * Math.floor((a + b) / 20); if (await okAt(dE, m, q)) b = m; else a = m; }
      let r3 = roundUpR3(b);
      for (let k = 0; k < 10 && !(await okAt(dE, r3, q)); k++) r3 = roundUpR3(r3 + Math.max(10, 10 ** (String(r3).length - 3)));
      const winC = v.winner.exact[q] ? v.winner.exact[q].exact : null;
      if (winC !== null && b < winC) log.push(`D100: ниже ${eD.exact} найден ${b}, но он меньше взноса победителя ${winC} — не заменён`);   // М 11.12
      else if (r3 < eD.r3) {
        dE.exact[q] = { ...eD, exact: b, r3, log: [...eD.log, `немонотонность D100: ниже ${eD.exact} — устойчивая граница ${b}`] };
        v = await view();
      }
    }
  }
  if (QS.some((qq) => !v.winner.exact[qq])) { await Promise.all(QS.map((qq) => exactAt(v.winner, qq))); v = await view(); }   // победитель сменился
  mark("done");
  onProgress({ phase: "done", done: Math.max(done, total), total: Math.max(done, total), n: nShown });
  return result();
}

const STOP = { stop: true };
/** Проверка ввода: ключ текста ошибки (calc_*.json) или null. Срок — целое 1…360 мес. */
export function checkInput({ G, H, A0 = 0, cUser = null, criterion = "K1" }) {
  if (!(Number.isInteger(H) && H >= 1 && H <= 360)) return "s1.err.term";
  if (!(G > 0)) return "s1.err.goal";
  if (!(A0 >= 0) || (cUser !== null && !(cUser >= 0))) return "s1.err.negative";
  if ((criterion === "K2" || criterion === "K3") && cUser === null) return "s1.err.contrib_needed";
  return null;
}
function uniq(list) { const s = new Set(); return list.filter((c) => c && !s.has(c.id) && s.add(c.id)); }
function brief(c) {
  return { id: c.id, kind: c.kind, labels: c.labels, w: c.w, bq: c.fast.bq, c_fast: Object.fromEntries(QS.map((qq) => [qq.toFixed(2), finite(c.fast.cq[qq])])),
           se: finite(c.fast.se), share_fast: c.fast.share, exact: c.exact ? Object.fromEntries(Object.entries(c.exact).map(([k, e]) => [k, e.exact])) : null };
}
const finite = (x) => (Number.isFinite(x) ? x : null);
function summary(m, G) {
  const W = m.W;
  return {
    share_success: shareSuccess(W, G), share_success_se: seOfBatches(batchesOf(W, (x) => shareSuccess(x, G))),
    wealth_p10: kth(W, 0.1), wealth_p50: kth(W, 0.5), wealth_p90: kth(W, 0.9), worst10_goal_share: worst10GoalShare(W, G),
    mdd_median: median(m.mdd), mdd_median_se: seOfBatches(batchesOf(m.mdd, median)),
    fees_median_kzt: median(m.fees), wealth_p50_today: kth(m.today, 0.5),
  };
}
export { tieOrder, kIndex, fastC };
