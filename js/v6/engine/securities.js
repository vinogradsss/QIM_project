// QIM v6, движок, 2.4 — бумаги (ETF и акции) в помесячном учёте. Спецификация: v6_team/spec/2.4_securities.md (М).
// Цены и комиссии — USD, деньги плана — ₸ по курсу сценария. Количество — целое. Без DOM и случайности.

/** Тариф модели — Freedom Investor (2.4 §3, исправление М 07.12, 23:40). */
export const INVESTOR = Object.freeze({ rate: 0.005, per_share: 0.012, per_order: 1.2, min_fee: null });
export const STANDARD = Object.freeze({ rate: 0.0012, per_share: 0, per_order: 1.2, min_fee: null });
export const FIXED_CAP = 0.005;                    // фиксированная часть ≤ 0,5 % сделки (решение владельца)
export const MIN_PRICE = 5;                        // цена ниже $5 — не покупаем: n_min·P растёт взрывом (2.4 §3, Q-М4 08.12)

/** Комиссия сделки, USD: rate·n·P + per_share·n + per_order, не ниже min_fee (§3). */
export function fee(n, P, tariff = INVESTOR) {
  if (n <= 0) return 0;
  const f = tariff.rate * n * P + tariff.per_share * n + tariff.per_order;
  return tariff.min_fee != null ? Math.max(f, tariff.min_fee) : f;
}

/** Фиксированная часть F(n) = per_share·n + per_order. */
export function fixedPart(n, tariff = INVESTOR) {
  return tariff.per_share * n + tariff.per_order;
}

/** Наименьшее n с F(n) ≤ 0,5 %·n·P (равенство разрешено); null — купить нельзя ни при каком n (P ≤ per_share / 0,005).
 *  Считается точно в целых (BigInt, микродоллары и миллионные доли ставки): во float граница даёт n + 1 (ожидания Т, 5.3 S10). */
export function nMin(P, tariff = INVESTOR) {
  const roomF = FIXED_CAP * P - tariff.per_share, x = tariff.per_order / roomF;
  if (roomF > 1e-9 && Math.abs(x - Math.round(x)) > 1e-6 * Math.max(1, x)) return Math.ceil(x);   // далеко от границы — float точен
  const u = (x) => BigInt(Math.round(x * 1e6));
  const ps = u(tariff.per_share), po = u(tariff.per_order), cap = BigInt(Math.round(FIXED_CAP * 1e6)), Pm = u(P);
  const room = cap * Pm - ps * 1000000n;                 // (0,005·P − per_share) · 1e12
  if (room <= 0n) return null;
  const need = po * 1000000n;                            // per_order · 1e12
  return Number((need + room - 1n) / room);
}

/** Стоимость покупки n бумаг в USD с комиссией. */
export function cost(n, P, tariff = INVESTOR) {
  return n * P + fee(n, P, tariff);
}

/** Наибольшее n с (n·P + fee)·FX ≤ K (₸). */
export function affordable(K, P, FX, tariff = INVESTOR) {
  if (!(P > 0 && FX > 0) || K <= 0) return 0;
  let n = Math.floor(K / FX / (P * (1 + tariff.rate)));
  while (n > 0 && cost(n, P, tariff) * FX > K + 1e-9) n--;
  while (cost(n + 1, P, tariff) * FX <= K + 1e-9) n++;
  return n;
}

/** Попытка покупки из копилки K (₸): n = affordable; покупаем, если n ≥ n_min (§4).
 *  Возвращает {n, spentKzt, feeKzt, K} — K после покупки; n = 0 → ждём. */
export function tryBuy(K, P, FX, tariff = INVESTOR) {
  if (P < MIN_PRICE) return { n: 0, spentKzt: 0, feeKzt: 0, K, reason: P > tariff.per_share / FIXED_CAP ? "цена ниже $5 — ждём" : "купить нельзя: цена ≤ $2,40" };
  const n = affordable(K, P, FX, tariff);
  if (n === 0) return { n: 0, spentKzt: 0, feeKzt: 0, K, reason: "ждём" };
  const nm = nMin(P, tariff);
  if (nm === null || n < nm) return { n: 0, spentKzt: 0, feeKzt: 0, K, reason: nm === null ? "купить нельзя: цена ≤ $2,40" : "ждём" };
  const spent = cost(n, P, tariff) * FX;
  return { n, spentKzt: spent, feeKzt: fee(n, P, tariff) * FX, K: K - spent };
}

/** Продажа n бумаг (§5): выручка (n·P − fee)·FX в ₸; условие 0,5 % не проверяется. */
export function sell(n, P, FX, tariff = INVESTOR) {
  if (n <= 0) return { proceedsKzt: 0, feeKzt: 0 };
  const f = fee(n, P, tariff);
  return { proceedsKzt: (n * P - f) * FX, feeKzt: f * FX };
}

/** Множитель расходов фонда за месяц: (1 − ER)^(1/12) (§2). У акций ER = 0 → 1. */
export function erFactor(er) {
  return Math.pow(1 - (er || 0), 1 / 12);
}

/** Цена в сценарии: P(m) = P(m−1)·(1 + r(m)); r — массив месячных доходностей USD длины H (r[0] — месяц 1). */
export function pricePath(P0, r) {
  const out = new Float64Array(r.length + 1);
  out[0] = P0;
  for (let m = 1; m <= r.length; m++) out[m] = out[m - 1] * (1 + r[m - 1]);
  return out;
}

/** KASE/AIX (§6): цена в ₸, комиссия 0,085 % суммы, без конвертации. */
export function feeKase(amountKzt, rate = 0.00085) {
  return amountKzt * rate;
}
