// QIM v6, движок, 2.1 — сценарии рынка; 2.2 — доходности ETF в сценарии. Спецификации: v6_team/spec/2.1_scenarios.md,
// 2.2_returns.md (М), эталон spec/ref_2_1_2_2.py. Круговой блочный бутстреп (блок 12), одна строка истории на месяц для всех рядов,
// ГСЧ mulberry32 + Бокс–Мюллер, потоки stream_seed(SEED, k) = SEED + 7919·k. Без DOM и глобального состояния.

export const BLOCK = 12;
export const SEED = 20261124;
export const PATHS = 10000;
export const STREAM = { blocks: 0, z5: 5, z7: 7, z9: 9, stock: (j) => 200 + j, kaseDj: (j) => 100 + j };     // 11/12/13 — блоки остатков KASE (kase_stocks.json)

/** mulberry32(seed) → функция, отдающая uint32 (код 2.1 §2). */
export function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  };
}
export const streamSeed = (seed, k) => (seed + 7919 * k) >>> 0;

/** Генератор: uniform() = u32 / 2^32; normal() — Бокс–Мюллер, одно число на два u32 (косинус). */
export function gen(seed) {
  const u32 = mulberry32(seed);
  return {
    u32,
    uniform: () => u32() / 4294967296,
    normal: () => {
      const u1 = (u32() + 1) / 4294967297, u2 = u32() / 4294967296;
      return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    },
  };
}

/** Строки истории: Int32Array S·H; сценарий s берёт подряд ⌈H/12⌉ начал блоков из потока k (0 — общая строка рядов). */
export function blockRows(n, H, S = PATHS, seed = SEED, block = BLOCK, k = STREAM.blocks) {
  const g = gen(streamSeed(seed, k)), nb = Math.ceil(H / block), rows = new Int32Array(S * H);
  for (let s = 0; s < S; s++) {
    for (let b = 0; b < nb; b++) {
      const start = Math.floor(g.uniform() * n);
      for (let o = 0; o < block; o++) { const t = b * block + o; if (t < H) rows[s * H + t] = (start + o) % n; }
    }
  }
  return rows;
}

/** S нормальных чисел потока k: сценарий s берёт s-е число. */
export function zStream(seed, k, S = PATHS) {
  const g = gen(streamSeed(seed, k)), z = new Float64Array(S);
  for (let s = 0; s < S; s++) z[s] = g.normal();
  return z;
}

const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;

/** Набор сценариев по рядам series.json (build_series.py). opts: {S, seed, ppp — стартовый дрейф курса (по умолчанию PPP v5 2024-12)}.
 *  Возвращает {S, H, rows, z5, z7, z9, path(s)}; path(s) → {bas, fx, Ts, L, infl, row} — Float64Array длины H (месяцы 1…H). */
export function makeScenarios(series, H, { S = PATHS, seed = SEED, ppp = null } = {}) {
  const P = series.params, n = series.n;
  const rows = blockRows(n, H, S, seed);
  const z5 = zStream(seed, STREAM.z5, S), z7 = zStream(seed, STREAM.z7, S), z9 = zStream(seed, STREAM.z9, S);
  const PPP = ppp ?? P.PPP_v5_2024_12;
  const d = new Float64Array(H);
  for (let t = 1; t <= H; t++) d[t - 1] = P.D_Y + (PPP - P.D_Y) * Math.pow(1 - P.kappa, t - 1);
  const shiftBas = P.CEN - P.mhat, mDfx = mean(series.dfx), mDton = mean(series.dton), mDcpi = mean(series.dcpi);
  const L0 = Math.pow(1 + P.T_today / 12, 12) - 1;
  const piBase = Math.log(1.02) / 12;
  function path(s) {
    const bas = new Float64Array(H), fx = new Float64Array(H), Ts = new Float64Array(H), L = new Float64Array(H), infl = new Float64Array(H);
    const row = rows.subarray(s * H, (s + 1) * H);
    let l = L0;
    for (let t = 0; t < H; t++) {
      const r = row[t];
      bas[t] = series.bas_raw[r] + shiftBas + P.SE * z5[s];
      fx[t] = series.dfx[r] - mDfx + d[t] + P.SE_FX * z7[s];
      l = Math.max(0, l + P.kappa * (P.Y1 - l) + (series.dton[r] - mDton));
      L[t] = l; Ts[t] = 12 * (Math.pow(1 + l, 1 / 12) - 1);
      infl[t] = piBase + d[t] + (series.dcpi[r] - mDcpi);
    }
    return { bas, fx, Ts, L, infl, row };
  }
  const zs = {};
  const zStock = (j) => (zs[j] ||= zStream(seed, STREAM.stock(j), S));       // поток 200 + j, сценарий s берёт s-е число
  // KASE-часть (2.2 §4): свои блоки остатков групп (поток 11/12/13 по N_g строкам) и dj бумаг (поток 100 + j) — лениво
  const kr = {}, zk = {};
  const kRows = (g) => (kr[g] ||= blockRows(series.kase8.groups[g].N, H, S, seed, BLOCK, series.kase8.groups[g].stream));
  const zKase = (j) => (zk[j] ||= zStream(seed, STREAM.kaseDj(j), S));
  return { S, H, rows, z5, z7, z9, zStock, kRows, zKase, drift: d, path };
}

/** Одна бумага KASE j (2.2 §4) в сценарии s → out (доходности месяцев 1…H, в тенге). */
export function kaseStock(series, set, s, row, j, out) {
  const K = series.kase8, P = series.params, H = out.length, zK = P.SE_K * set.z9[s] - P.MU0_kase;
  const gr = set.kRows(K.group[j]), e = K.resid[j], base = K.mu[j] + K.sem[j] * set.zKase(j)[s], b = K.beta[j];
  for (let t = 0; t < H; t++) out[t] = base + b * (series.kv[row[t]] + zK) + e[gr[s * H + t]];
  return out;
}

/** KASE-часть сценария s (2.2 §4, как v5-freeze-5 M4/M5): 8 бумаг поровну, r_j = μ_j + β*_j·(kv[r] − MU0 + SE_K·z9) + se_mean_e_j·dj + E_j[ρ_g].
 *  row — строки окна сценария (поток 0); out — Float64Array H. Эталон spec/ref_2_2_kase.py. */
export function kasePart(series, set, s, row, out) {
  const K = series.kase8, P = series.params, H = out.length, n = K.ids.length, zK = P.SE_K * set.z9[s] - P.MU0_kase;
  out.fill(0);
  for (let j = 0; j < n; j++) {
    const gr = set.kRows(K.group[j]), e = K.resid[j], base = K.mu[j] + K.sem[j] * set.zKase(j)[s], b = K.beta[j];
    for (let t = 0; t < H; t++) out[t] += base + b * (series.kv[row[t]] + zK) + e[gr[s * H + t]];
  }
  for (let t = 0; t < H; t++) out[t] /= n;
  return out;
}

/** Доходность ETF в USD (2.2 §1): r_j = bas + dev_j[строка]. */
export function etfReturns(series, ticker, p) {
  const dev = series.etf_dev[ticker];
  if (!dev) throw new Error(`нет ряда отклонений для ${ticker}`);
  return p.bas.map((b, t) => b + dev[p.row[t]]);
}

/** Доходность акции в USD (2.2 §2): μ + β*·(bas − CEN) + dj + e[строка], dj = se_mean_e·z_{200+j}[s]. */
export function stockReturns(series, ticker, p, set, s) {
  const st = series.stocks[ticker];
  if (!st) throw new Error(`нет ряда акции ${ticker}`);
  const dj = st.se_mean_e * set.zStock(st.j)[s], CEN = series.params.CEN;
  return p.bas.map((b, t) => st.mu + st.beta_star * (b - CEN) + dj + st.e[p.row[t]]);
}

/** KASE в тенге (2.2 §4): kv[строка] + SE_K·z9[s]. */
export function kaseReturns(series, p, set, s) {
  const z = series.params.SE_K * set.z9[s];
  return Array.from(p.row, (r) => series.kv[r] + z);
}

/** Перевод в тенге (2.2 §3): r_KZT = (1 + r_USD)·exp(fx) − 1. */
export const toKzt = (rUsd, fxLog) => (1 + rUsd) * Math.exp(fxLog) - 1;

/** Курс по месяцам 0…H: FX(t) = FX0·exp(Σ fx). */
export function fxPath(FX0, fxLog) {
  const out = new Float64Array(fxLog.length + 1);
  out[0] = FX0;
  for (let t = 1; t <= fxLog.length; t++) out[t] = out[t - 1] * Math.exp(fxLog[t - 1]);
  return out;
}

/** TONIA «на дату» (2.3 §4, D57): среднее простой T_s за месяцы m−2…m; месяцы ≤ 0 → T_today. Ts[0] — месяц 1. */
export function toniaOnDate(Ts, Ttoday) {
  return (m) => {
    let s = 0;
    for (let k = m - 2; k <= m; k++) s += k <= 0 ? Ttoday : Ts[k - 1];
    return s / 3;
  };
}
