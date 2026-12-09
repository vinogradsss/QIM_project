// QIM v6, движок — оркестратор расчёта (очередь v6, п. 2; DECISIONS 08.12): быстрый C_q (2.6 §2) по всем кандидатам 3.1,
// точный поиск (2.6 §3) — только для финалистов (победитель, ничьи, альтернативы 3.4 §3, D100), показатели 2.7 — для показанных.
// Без DOM. «Мир» одного ввода (makeWorld) детерминирован по номеру сценария s, поэтому его можно резать по потокам (worker.js):
// каждый поток считает свой срез сценариев [s0, s1), оркестратор склеивает массивы W и считает квантили на всех S.
import { makeScenarios, fxPath, toniaOnDate, PATHS } from "./scenarios.js";
import { runScenario, TRANSITION } from "./portfolio.js";
import { monthlyRate, spreadFor, kdifLimit, FLOOR } from "./deposit.js";
import { INVESTOR, MIN_PRICE } from "./securities.js";
import { buildGrid, pickDeposit, etfSet, admitStocks, stockCount, pickStocks, chooseWinner, alternatives, k3Pool, tieOrder } from "./candidates.js";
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
export function makeWorld(raw, input, { S = PATHS, s0 = 0, s1 = S } = {}) {
  const series = raw.series.params ? raw.series : fromSeriesFiles(raw.series);
  const { H, A0 = 0, goalType = "any" } = input;
  const P = series.params, FX0 = series.state.FX0, Tt = P.T_today;
  const set = makeScenarios(series, H, { S, ppp: P.PPP_now });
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

  // ожидаемый путь без шоков (2.5 §4): TONIA = сегодня, ETF — центр CEN, акции — μ, KASE — MU0, курс — только дрейф
  const expSc = (() => {
    const fxLog = Float64Array.from(set.drift);
    const liqM = new Float64Array(H + 1);
    for (let m = 1; m <= H; m++) liqM[m] = liquid ? monthlyRate(Math.max(FLOOR, Tt + liquid.spread)) : 0;
    return { fx: fxPath(FX0, fxLog), toniaAt: () => Tt, liqMonthly: liqM, rKase: new Float64Array(H).fill(P.MU0_kase),
             ret: (sec) => new Float64Array(H).fill(sec.cls === "stk" ? series.stocks[sec.id].mu : P.CEN) };
  })();

  /** Цепочка банков КФГД по ожидаемому пути (2.5 §4). Возвращает {chain, start0, events, warnings}. */
  function kdifChain(base, c) {
    const bank1 = base.bank1;
    const flows = [];
    runScenario({ ...base, chain: [{ spec: bank1, from: 0 }], flows }, { ...expSc, r: base.secs.map(expSc.ret) }, c);
    const byM = new Map();
    for (const f of flows) byM.set(f.m, (byM.get(f.m) || 0) + f.amount);
    const months = [...byM.keys()].sort((a, b) => a - b);
    const chain = [{ spec: bank1, from: 0 }], used = new Set([bank1.product.bank]), events = [], warnings = [];
    let cur = bank1, curFrom = 0, room = KDIF_SHARE * limitOf(bank1.product), peak = 0;
    // рост 1 ₸ из месяца m до H на ожидаемом пути: первый срок — ГЭСВ продукта, дальше — продление max(FLOOR, T_today + спред)
    const renew = (spec) => { const sp = spreadFor(spec.product, spec.term); return sp === null ? (liquid ? Math.max(FLOOR, Tt + liquid.spread) : 0) : Math.max(FLOOR, Tt + sp); };
    const gMemo = new Map();
    const g = (spec, m) => {
      const key = `${spec.product.id}|${spec.term}|${curFrom}|${m}`;
      if (gMemo.has(key)) return gMemo.get(key);
      const r1 = monthlyRate(spec.rate), r2 = monthlyRate(renew(spec));
      let x = 1;
      for (let k = m + 1; k <= H; k++) x *= 1 + (k - curFrom <= spec.term ? r1 : r2);
      gMemo.set(key, x);
      return x;
    };
    const next = (m, amt) => {
      const free = products.filter((p) => !used.has(p.bank) && goalOk(p) && p.top_up && p.in_default_variants !== false);
      return free.length ? pickDeposit(free, { H: H - m, goalType, firstAmount: amt, kdifLimits: limits }) : null;
    };
    const start0 = [1];
    for (const m of months) {
      let amt = byM.get(m);
      while (amt > 1e-6) {
        const fit = Math.max(0, Math.min(amt, room / g(cur, m)));
        if (fit >= amt - 1e-6 || m >= H) { room -= amt * g(cur, m); peak += amt * g(cur, m); break; }
        const nx = next(m, amt - fit);
        if (!nx) { room -= amt * g(cur, m); peak += amt * g(cur, m); break; }        // банков не хватает: остаток в последнем
        if (m === 0) start0[chain.length - 1] = fit / byM.get(0);
        peak += fit * g(cur, m); amt -= fit;
        events.push({ m, kind: "kdif", bank: cur.product.bank, bank2: nx.product.bank, product2: nx.product.name || nx.product.id });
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
    if (peak > cap + 1) warnings.push({ key: "p.kdif.short", amount: roundUpR3(peak - cap) });
    return { chain, start0: chain.length > 1 && chain[1].from === 0 ? start0 : null, events, warnings, peak, cap };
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
    const base = { H, A0, w, secs: [...etfPart, ...stocks], tariff: INVESTOR, bank1, transition, liquid, floor: FLOOR };
    const k = bank1 ? kdifChain(base, c) : { chain: [], start0: null, events: [], warnings: [] };
    const cfg = { ...base, chain: k.chain, start0: k.start0, labels, kdif: k, warnings: [...warnings, ...k.warnings],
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
    const bank1 = tm ? { product: prod, rate: tm.gesv, term: tm.months } : (liqP ? { product: liqP, rate: liqP.terms[0].gesv, term: liqP.terms[0].months } : null);
    const base = { H, A0, w, secs, tariff: INVESTOR, bank1, transition, liquid, floor: FLOOR };
    const k = bank1 ? kdifChain(base, c) : { chain: [], start0: null, events: [], warnings: [] };
    return { ...base, chain: k.chain, start0: k.start0, labels: ["self"], kdif: k, warnings: k.warnings, sig: "self" };
  }

  /** База сценария s (кэш на мир): курс, TONIA «на дату», ставка ликвидного вклада (TONIA_s(m − 1), 2.3 §5), инфляция. */
  const bases = new Array(Math.max(0, s1 - s0));
  function baseOf(s) {
    let x = bases[s - s0];
    if (x) return x;
    const p = set.path(s);
    const ta = toniaOnDate(p.Ts, Tt), tArr = new Float64Array(H + 1), liqM = new Float64Array(H + 1);
    for (let m = 0; m <= H; m++) tArr[m] = ta(m);
    for (let m = 1; m <= H; m++) liqM[m] = liquid ? monthlyRate(Math.max(FLOOR, tArr[m - 1] + liquid.spread)) : 0;
    let infl = 1;
    for (let t = 0; t < H; t++) infl *= 1 + p.infl[t];
    x = { bas: p.bas, row: p.row, fx: fxPath(FX0, p.fx), toniaAt: (m) => tArr[m], liqMonthly: liqM, infl };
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
      } else {
        const st = series.stocks[sec.id], dj = st.se_mean_e * set.zStock(st.j)[s];
        for (let t = 0; t < H; t++) out[t] = st.mu + st.beta_star * (b.bas[t] - CEN) + dj + st.e[b.row[t]];
      }
    });
    let rKase = null;
    if (cfg.w.kase > 0) {
      const z = P.SE_K * set.z9[s];
      for (let t = 0; t < H; t++) buf.k[t] = series.kv[b.row[t]] + z;
      rKase = buf.k;
    }
    return { fx: b.fx, toniaAt: b.toniaAt, liqMonthly: b.liqMonthly, r: buf.r, rKase, infl: b.infl };
  }

  return { series, input, S, s0, s1, H, FX0, set, cfgFor, scenario, products, liquid, transition, admitted, etfs, as_of: series.as_of };
}

/** Прогон одного задания на срезе сценариев мира. job = {cand, c, cfgC (взнос для конфигурации), metrics, trace: s|null}.
 *  Возвращает {W, fees?, mdd?, today?, events?} — Float64Array длины s1 − s0. */
export function runBatch(world, job) {
  const cfg = world.cfgFor(job.cand, job.cfgC ?? job.c);
  const n = world.s1 - world.s0, W = new Float64Array(n);
  const fees = job.metrics ? new Float64Array(n) : null, mdd = job.metrics ? new Float64Array(n) : null, today = job.metrics ? new Float64Array(n) : null;
  for (let i = 0; i < n; i++) {
    const sc = world.scenario(world.s0 + i, cfg);
    const r = runScenario(cfg, sc, job.c);
    W[i] = r.W;
    if (job.metrics) { fees[i] = r.fees; mdd[i] = mddOf(r.V, r.F); today[i] = r.W / sc.infl; }
  }
  return { W, fees, mdd, today };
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
export function localPool(raw, input, { S = PATHS } = {}) {
  const world = makeWorld(raw, input, { S });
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
  const grid = buildGrid({ H, cap });
  const d100 = grid.find((c) => c.id === "D100");
  let done = 0, total = 2 * grid.length + 6 * 14;
  const tick = (phase) => onProgress({ phase, done: ++done, total: Math.max(total, done + 1), n: grid.length });
  // (кандидат, c, cfgC) → обещание прогона на всех S; независимые прогоны подаются сразу — потоки не простаивают
  const cache = new Map();
  const slim = (c) => ({ id: c.id, w: c.w, labels: c.labels || [], kind: c.kind, self: c.self || null });
  const zeros = { W: new Float64Array(pool.S) };
  const run = (cand, c, cfgC = c, metrics = false) => {
    if (c === 0 && A0 === 0 && !metrics) return Promise.resolve(zeros);     // без денег W ≡ 0 — прогон не нужен
    const key = `${cand.id}|${c}|${cfgC}`;
    if (cache.has(key + "|1")) return cache.get(key + "|1");                 // прогон с показателями закрывает обычный
    if (!metrics && cache.has(key)) return cache.get(key);
    const pr = pool.run({ cand: slim(cand), c, cfgC, metrics }).then((r) => { tick(metrics ? "metrics" : "run"); return r; });
    cache.set(key + (metrics ? "|1" : ""), pr);
    return pr;
  };

  // 1) быстрая формула для D100 при c₀ = 100 000 → c₀ для остальных = C_fast(D100)
  const fast = async (cand, c0) => {
    const [rA, rC] = await Promise.all([run(cand, 0, c0), run(cand, c0, c0)]);
    const A = rA.W, Wc = rC.W;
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
  const c0 = Number.isFinite(fD.cq[q]) && fD.cq[q] > 0 ? Math.ceil(fD.cq[q] / 10) * 10 : C0_DEFAULT;
  const cands = [];
  const seen = new Map();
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
  let crit = criterion, k3none = false;
  const pick = (list, higher) => chooseWinner(list, { higherIsBetter: higher });
  let sel;
  if (crit === "K2" && cUser !== null) {
    for (const c of cands) { c.X = c.fast.share; c.batches = c.fast.bs; }
    sel = pick(cands, true);
  } else if (crit === "K3" && cUser !== null) {
    const poolK3 = k3Pool(cands, cUser);
    if (!poolK3.length) { k3none = true; crit = "K1"; sel = pick(cands, false); }
    else {
      await Promise.all(poolK3.map(async (c) => {
        const r = await run(c, cUser, cUser, true);
        c.X = median(r.mdd); c.batches = batchesOf(r.mdd, median);
      }));
      sel = pick(poolK3, true);
    }
  } else { crit = "K1"; sel = pick(cands, false); }
  if (!sel.winner) return { ok: false, reason: "недостижимо при любом взносе", candidates: cands.map(brief), log, ms: Date.now() - t0 };
  const higher = crit !== "K1";
  const pool3 = crit === "K3" ? cands.filter((c) => Number.isFinite(c.X) && c.cq <= cUser) : cands;
  const alts0 = alternatives(pool3, sel.winner, { higherIsBetter: higher });
  const finalists = uniq([...sel.tied, ...alts0, d100].map((c) => cands.find((x) => x.id === c.id) || c));
  total = done + finalists.length * 14 + finalists.length + 3 * 14;

  // 3) точный поиск C_q (2.6 §3) для финалистов при выбранном q; ok(c) — полный прогон 2.5 на всех S
  // exactC синхронный: повторяем его, досчитывая недостающее ok(c) одним полным прогоном; порядок вызовов — как в 2.6 §3
  const exactFor = async (cand, qq) => {
    const okMap = new Map();
    for (let guard = 0; guard < 200; guard++) {
      let missing = null;
      try { return exactC((c) => { if (okMap.has(c)) return okMap.get(c); missing = c; throw STOP; }, cand.fast.cq[qq]); }
      catch (err) { if (err !== STOP) throw err; }
      okMap.set(missing, shareOk((await run(cand, missing)).W, G, qq));
    }
    throw new Error("точный поиск C_q: больше 200 шагов");
  };
  await Promise.all(finalists.map(async (c) => {
    const e = await exactFor(c, q);
    c.exact = { [q]: e };
    c.X = crit === "K1" ? (e.exact ?? Infinity) : c.X;
  }));
  // победитель на точных C (K1); SE — по пачкам быстрой формулы (2.6 §4); K2 — доля при c_u точным прогоном
  if (crit === "K2") {
    await Promise.all(finalists.map(async (c) => {
      const W = (await run(c, cUser)).W;
      c.X = shareSuccess(W, G); c.batches = batchesOf(W, (x) => shareSuccess(x, G));
    }));
  }
  const sel2 = chooseWinner(finalists, { higherIsBetter: higher });
  const winner = sel2.winner;
  const alts = alternatives(finalists, winner, { higherIsBetter: higher }).filter((c) => c.id !== "D100");
  // 4) остальные q — точно для победителя; для остальных показанных — быстрая оценка (пометка approx)
  // 4) остальные q победителя — после первого показа (onPartial), см. шаг 7

  // 5) показатели 2.7 при c_u (или C_q победителя после R3) + доля при C_q после R3
  const shown = uniq([winner, ...alts, cands.find((c) => c.id === "D100")]);
  const card = async (c) => {
    const cShow = cUser ?? (c.exact[q]?.r3 ?? null);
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
      ...(m ? summary(m, G) : {}), c_q: cq,
      secs: cfg ? cfg.secs.map((s) => ({ id: s.id, cls: s.cls, share: s.share, P0: s.P0, note: s.note || null })) : null,
      deposit: cfg && cfg.bank1 ? { product: cfg.bank1.product.id, bank: cfg.bank1.product.bank, term: cfg.bank1.term, rate: cfg.bank1.rate } : null,
      kdif_chain: cfg ? cfg.chain.map((x) => ({ from: x.from, product: x.spec.product.id, bank: x.spec.product.bank })) : null,
      kdif_switch_month: cfg && cfg.chain.length > 1 ? cfg.chain[1].from : null,
      warnings: cfg ? cfg.warnings : [],
    };
  };
  let out = await Promise.all(shown.map(card));

  // 6) план: трасса победителя на «среднем» сценарии (W ближе всего к медиане при показанном взносе)
  const wOut = out[0];
  let plan = null;
  if (wOut.c_shown !== null && pool.trace) {
    const W = (await run(winner, wOut.c_shown, wOut.c_shown, true)).W;
    const med = kth(W, 0.5);
    let sMed = 0;
    for (let i = 0; i < W.length; i++) if (Math.abs(W[i] - med) < Math.abs(W[sMed] - med)) sMed = i;
    const tr = await pool.trace(winner, wOut.c_shown, sMed);
    const cfg = pool.world.cfgFor(winner, wOut.c_shown);
    plan = { scenario: sMed, W: tr.W, events: [...(cfg ? cfg.kdif.events : []), ...tr.events], bought: tr.bought };
  }
  // «Выберу сам» (3.5): портфель человека — тот же учёт, C_q и показатели; рядом D100 и лучший вариант модели
  let selfOut = null;
  if (input.self) {
    const sp = input.self, sum = (a) => (a || []).reduce((x, y) => x + y.share, 0);
    const sc = { id: "SELF", w: { dep: sum(sp.deps), etf: sum(sp.etfs), stk: sum(sp.stocks), kase: 0 }, kind: "self", labels: [], self: sp };
    sc.fast = await fast(sc, c0);
    sc.exact = { [q]: await exactFor(sc, q) };
    selfOut = await card(sc);
    if (pool.trace && selfOut.c_shown !== null) {
      const Ws = (await run(sc, selfOut.c_shown, selfOut.c_shown, true)).W, med = kth(Ws, 0.5);
      let sMed = 0;
      for (let i = 0; i < Ws.length; i++) if (Math.abs(Ws[i] - med) < Math.abs(Ws[sMed] - med)) sMed = i;
      const tr = await pool.trace(sc, selfOut.c_shown, sMed);
      selfOut.plan = { scenario: sMed, W: tr.W, events: [...pool.world.cfgFor(sc, selfOut.c_shown).kdif.events, ...tr.events], bought: tr.bought };
      const boughtIds = new Set(tr.events.filter((e) => e.kind === "buy").map((e) => e.id));
      selfOut.not_bought = Object.keys(tr.bought).filter((id) => !boughtIds.has(id));   // по событиям покупки: к цели бумаги уже проданы (переход)   // 2.4 §6: «не куплена ни разу»
    }
  }
  const result = () => ({
    self: selfOut,
    ok: true, input: { G, H, A0, cUser, q, criterion, cap, goalType: input.goalType || "any" }, criterion_used: crit, k3_none: k3none,
    S: pool.S, c0, winner: out[0], tie: sel2.tied.length > 1 && sel2.best !== winner, alternatives: out.filter((x) => x.candidate_id !== out[0].candidate_id && x.candidate_id !== "D100"),
    d100: out.find((x) => x.candidate_id === "D100") || null,
    candidates: cands.map(brief), plan, warnings, log, as_of: pool.world.as_of, ms: Date.now() - t0,
  });
  // 7) первый показ; затем точные C_q победителя для остальных q (2.7 §1.7) — второй этап, страница уже показывает результат
  if (onPartial) onPartial({ ...result(), partial: true });
  await Promise.all(QS.filter((qq) => qq !== q).map(async (qq) => { winner.exact[qq] = await exactFor(winner, qq); }));
  out[0] = await card(winner);
  onProgress({ phase: "done", done: total, total, n: grid.length });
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
  return { id: c.id, kind: c.kind, labels: c.labels, w: c.w, c_fast: Object.fromEntries(QS.map((qq) => [qq.toFixed(2), finite(c.fast.cq[qq])])),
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
