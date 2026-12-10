// QIM v6, движок, 3.1 — сетка кандидатов из конфига, 3.3 — акционная часть, 3.4 — критерии и ничья.
// Спецификации: v6_team/spec/3.1_grid.md, 3.3_stocks.md, 3.4_criteria.md (М). Без DOM и случайности.
import { nMin, INVESTOR } from "./securities.js";
import { seOfBatches } from "./required.js";

export const DEFAULT_GRID = {
  dep_levels: [1.0, 0.9, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3, 0.2],
  market_splits: [[1, 0], [0.75, 0.25], [0.5, 0.5]],
  v5_menu: { M1: [0.8, 0.2, 0], M2: [0.6, 0.4, 0], M3: [0.5, 0.5, 0], M4: [1 / 3, 1 / 3, 1 / 3], M5: [0.6, 0.2, 0.2] },
};
export const N_MAX = 50;
export const N_MIN = 5;                 // предложение М, ждёт владельца
export const MIN_HISTORY = 36;

/** 3.2 анкета: потолки по ответам (индекс 0 = «а»), утверждено владельцем. H < 13 → 0; иначе самый осторожный ответ; H ≤ 36 → не больше 0,3. */
export const CAPS = Object.freeze({ 1: [0.1, 0.4, 0.6, 0.8], 2: [0.3, 0.6, 0.8], 3: [0.5, 0.7, 0.8], 4: [0.3, 0.8] });
export function riskCap(H, answers) {
  if (H < 13) return 0;
  let c = Math.min(...[1, 2, 3, 4].map((n) => CAPS[n][answers[n - 1]] ?? 0));
  if (H <= 36) c = Math.min(c, 0.3);
  return c;
}

const pct = (x) => Math.round(x * 100);
const pctName = (x) => String(Math.round(x * 1000) / 10);        // десятые через точку: D90_E7.5_S2.5 (Q-М3)
export const nameOf = (d, e, s) => `D${pctName(d)}_E${pctName(e)}_S${pctName(s)}`;

// ---------- 3.1 сетка ----------
/** Кандидаты сетки + M4, M5 (KASE). M1–M3 — метки на совпадающих точках. Фильтры: H < 13 → D100; потолок рынка cap;
 *  stocksToEtf — акционная часть сливается в ETF (3.3 «пока широкий ETF»), дубликаты удаляются. */
export function buildGrid({ H, cap = 1, stocksToEtf = false, grid = DEFAULT_GRID }) {
  const list = [];
  const add = (c) => { if (!list.some((x) => x.id === c.id)) list.push(c); };
  for (const d of grid.dep_levels) {
    if (d >= 1) { add({ id: "D100", w: { dep: 1, etf: 0, stk: 0, kase: 0 }, labels: [], kind: "grid" }); continue; }
    for (const [e, s] of grid.market_splits) add({ id: nameOf(d, (1 - d) * e, (1 - d) * s), w: { dep: d, etf: (1 - d) * e, stk: (1 - d) * s, kase: 0 }, labels: [], kind: "grid" });
  }
  for (const [m, [d, e, k]] of Object.entries(grid.v5_menu)) {
    const id = nameOf(d, e, 0);
    const point = k === 0 ? list.find((x) => x.id === id) : null;
    if (point) point.labels.push(`как ${m} в v5`);
    else list.push({ id: m, w: { dep: d, etf: e, stk: 0, kase: k }, labels: ["портфель v5"], kind: "v5" });
  }
  if (H < 13) return list.filter((c) => c.id === "D100");
  let out = list.filter((c) => pct(c.w.etf + c.w.stk + c.w.kase) <= pct(cap));
  if (stocksToEtf) {
    const merged = [];
    for (const c of out) {
      if (c.kind === "grid" && c.w.stk > 0) {
        const id = nameOf(c.w.dep, c.w.etf + c.w.stk, 0);
        const ex = merged.find((x) => x.id === id) || out.find((x) => x.id === id);
        if (ex) { if (!ex.labels.includes("акций на этот бюджет пока нет")) ex.labels.push("акций на этот бюджет пока нет"); continue; }
        merged.push({ ...c, id, w: { ...c.w, etf: c.w.etf + c.w.stk, stk: 0 }, labels: [...c.labels, "акций на этот бюджет пока нет"] });
      } else if (!merged.some((x) => x.id === c.id)) merged.push(c);
    }
    out = merged;
  }
  return out;
}

/** Основной вклад (3.1 §3): goal_types включает тип или any; top_up; min_amount ≤ первой суммы вклада; срок по D45a
 *  (H mod term = 0) или со снятием; in_default_variants ≠ false. Наибольшая ГЭСВ; ничья → больший лимит КФГД → Freedom «Копилка».
 *  Возвращает {product, term, rate} или null. */
export function pickDeposit(products, { H, goalType = "any", firstAmount, kdifLimits = {} }) {
  const lim = (p) => (p.kdif_type && kdifLimits[p.kdif_type]) || 0;
  let best = null;
  for (const p of products) {
    if (p.in_default_variants === false || !p.top_up) continue;
    const g = p.goal_types || [];
    if (!(g.includes("any") || g.includes(goalType))) continue;
    if ((p.min_amount_kzt || 0) > firstAmount) continue;
    for (const t of p.terms || []) {
      if (!(H % t.months === 0 || p.withdrawal)) continue;
      const cand = { product: p, term: t.months, rate: t.gesv, nominal: t.nominal ?? null };
      if (!best || t.gesv > best.rate + 1e-12 ||
          (Math.abs(t.gesv - best.rate) <= 1e-12 && (lim(p) > lim(best.product) || (lim(p) === lim(best.product) && p.id === "freedom_moneybox" && t.months === 13)))) best = cand;
    }
  }
  return best;
}

/** ETF-часть (3.1 §3): VTI/VEA/VWO поровну, если взнос в ETF за месяц ≥ 3 минимальных покупок каждого фонда; иначе один широкий ETF. */
export function etfSet(etfs, { etfMonthlyKzt, fx0, tariff = INVESTOR, three = ["VTI", "VEA", "VWO"], broad = "VT" }) {
  const by = Object.fromEntries(etfs.map((e) => [e.ticker, e]));
  const ok = three.every((t) => by[t] && by[t].price_usd && nMin(by[t].price_usd, tariff) !== null &&
                               etfMonthlyKzt / 3 >= 3 * nMin(by[t].price_usd, tariff) * by[t].price_usd * fx0);
  const pick = ok ? three : [broad];
  return pick.filter((t) => by[t]).map((t) => ({ id: t, cls: "etf", share: 1 / pick.length, P0: by[t].price_usd, er: by[t].expense_ratio || 0 }));
}

// ---------- 3.3 акции ----------
/** Допуск (§1): история ≥ 36 мес., есть цена, n_min существует. Возвращает [{…, m_kzt, note}]. */
export function admitStocks(stocks, { fx0, asOf, tariff = INVESTOR }) {
  const months = (a, b) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7));
  const out = [];
  for (const s of stocks) {
    if (!s.price_usd || !s.history_start || months(s.history_start, asOf) < MIN_HISTORY) continue;
    const nm = nMin(s.price_usd, tariff);
    if (nm === null) continue;
    out.push({ ...s, n_min: nm, m_kzt: nm * s.price_usd * fx0,
               note: s.on_kase_global || s.available_freedom ? null : "Наличие у брокера на дату проверки не подтверждено — проверьте перед покупкой" });
  }
  return out;
}

/** N (§3): B = A0·w_stk + 12·c·w_stk; N = min(50, ⌊B/m̄⌋); N < N_min → «пока широкий ETF» (N = 0). */
export function stockCount({ A0, c, wStk, mBar, nMax = N_MAX, nMinCount = N_MIN }) {
  const B = A0 * wStk + 12 * c * wStk;
  const N = Math.min(nMax, Math.floor(B / mBar + 1e-9));
  return { B, N: N < nMinCount ? 0 : N, raw: N, broadEtf: N < nMinCount };
}

/** Выбор N бумаг (§4): сектора по суммарной капитализации; круги по одной крупнейшей в секторе. Доли равные. */
export function pickStocks(admitted, N) {
  const cap = (s) => s.market_cap_usd ?? (s.market_cap_usd_b != null ? s.market_cap_usd_b * 1e9 : 0);
  const sectors = {};
  for (const s of admitted) (sectors[s.sector] ||= []).push(s);
  const order = Object.entries(sectors).map(([k, v]) => [k, v.sort((a, b) => cap(b) - cap(a)), v.reduce((a, s) => a + cap(s), 0)])
    .sort((a, b) => b[2] - a[2]);
  const out = [];
  for (let round = 0; out.length < N; round++) {
    let added = false;
    for (const [, list] of order) {
      if (out.length >= N) break;
      if (list[round]) { out.push(list[round]); added = true; }
    }
    if (!added) break;
  }
  return out.map((s) => ({ id: s.ticker, cls: "stk", share: 1 / out.length, P0: s.price_usd, er: 0, sector: s.sector, note: s.note }));
}

// ---------- 3.4 критерии ----------
/** Порядок разрешения ничьей: больше вклада → меньше акций → сетка раньше v5. */
export function tieOrder(a, b) {
  if (Math.abs(a.w.dep - b.w.dep) > 1e-9) return b.w.dep - a.w.dep;
  if (Math.abs(a.w.stk - b.w.stk) > 1e-9) return a.w.stk - b.w.stk;
  return (a.kind === "v5") - (b.kind === "v5");
}

/** Парная SE по пачкам: xa[k], xb[k] — показатель по пачке k. */
export function pairedSE(xa, xb) {
  return seOfBatches(xa.map((x, k) => x - xb[k]));
}

/** Победитель (§2). cands: [{id, w, kind, X, batches}] — X показатель, batches — по пачкам; better(a, b) > 0, если a лучше.
 *  seOverride(a, b) — для ручных примеров. Возвращает {winner, best, tied}. */
export function chooseWinner(cands, { higherIsBetter = false, seOverride = null } = {}) {
  const ok = cands.filter((c) => Number.isFinite(c.X));
  if (!ok.length) return { winner: null, best: null, tied: [] };
  const best = ok.reduce((a, c) => ((higherIsBetter ? c.X > a.X : c.X < a.X) ? c : a));
  const tied = ok.filter((c) => {
    if (c === best) return true;
    const se = seOverride ? seOverride(c, best) : pairedSE(c.batches, best.batches);
    const d = Math.abs(c.X - best.X);
    return d === 0 || d < 2 * se;             // равные X — ничья при любом SE (Q-Т4, владелец 23:30 / 10.12)
  });
  const winner = [...tied].sort(tieOrder)[0];
  return { winner, best, tied };
}

/** K3: допустимы кандидаты с C_q ≤ c_u; среди них — наибольшая медиана MDD (ближе к нулю). */
export function k3Pool(cands, cUser) {
  return cands.filter((c) => c.cq !== null && c.cq <= cUser);
}

/** Альтернативы (§3): по одному на уровень вклада, кроме уровня победителя, ближайшие по X; до 3. D100 — отдельно. */
export function alternatives(cands, winner, { higherIsBetter = false, n = 3 } = {}) {
  const byLevel = {};
  for (const c of cands) {
    if (!Number.isFinite(c.X) || c.id === "D100" || Math.abs(c.w.dep - winner.w.dep) < 1e-9) continue;
    const k = Math.round(c.w.dep * 100);
    if (!byLevel[k] || (higherIsBetter ? c.X > byLevel[k].X : c.X < byLevel[k].X)) byLevel[k] = c;
  }
  return Object.values(byLevel).sort((a, b) => Math.abs(a.X - winner.X) - Math.abs(b.X - winner.X)).slice(0, n);
}
