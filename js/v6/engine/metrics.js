// QIM v6, движок, 2.7 — показатели результата. Спецификация: v6_team/spec/2.7_metrics.md (М).
// Квантиль — ⌈p·S⌉-я наименьшая (как 2.6). Без DOM и случайности.
import { kth, seOfBatches } from "./required.js";

/** Доля сценариев с W_i ≥ G. */
export function shareSuccess(W, G) {
  let k = 0;
  for (const w of W) if (w >= G) k++;
  return k / W.length;
}

/** Среднее W_i/G по k = ⌈0,1·S⌉ наименьшим (§1.3). */
export function worst10GoalShare(W, G) {
  const s = Float64Array.from(W).sort(), k = Math.max(1, Math.ceil(0.1 * s.length - 1e-9));
  let sum = 0;
  for (let i = 0; i < k; i++) sum += s[i];
  return sum / k / G;
}

/** Максимальная просадка индекса без влияния взносов (§1.4).
 *  V — стоимости на конец месяцев 0…H, F — деньги, внесённые в месяце m (F[0] не используется). */
export function mddOfPath(V, F) {
  let I = 1, peak = 1, mdd = 0;
  for (let m = 1; m < V.length; m++) {
    if (!(V[m - 1] > 0)) continue;                         // нет денег → месяц пропускается
    I = I * (V[m] - (F[m] || 0)) / V[m - 1];
    if (I > peak) peak = I;
    mdd = Math.min(mdd, I / peak - 1);
  }
  return mdd;
}

/** Медиана (по правилу ⌈0,5·S⌉-я наименьшая, как все квантили 2.7). */
export function median(xs) {
  return kth(xs, 0.5);
}

/** Итог в сегодняшних ценах: W / Π(1 + π_m). */
export function deflate(W, inflation) {
  let p = 1;
  for (const x of inflation) p *= 1 + x;
  return W / p;
}

/** SE показателя по nb пачкам подряд (§1.8). f — функция от массива пачки. */
export function batchSE(xs, f, nb = 10) {
  const size = Math.floor(xs.length / nb), vals = [];
  for (let b = 0; b < nb; b++) vals.push(f(xs.slice(b * size, (b + 1) * size)));
  return seOfBatches(vals);
}

/** Сводка по сценариям при одном взносе: runs[i] = {W, V, F, fees, infl}. */
export function summarize(runs, G) {
  const W = runs.map((r) => r.W);
  const mdd = runs.map((r) => mddOfPath(r.V, r.F));
  return {
    share_success: shareSuccess(W, G),
    share_success_se: batchSE(W, (x) => shareSuccess(x, G)),
    wealth_p10: kth(W, 0.1), wealth_p50: kth(W, 0.5), wealth_p90: kth(W, 0.9),
    worst10_goal_share: worst10GoalShare(W, G),
    mdd_median: median(mdd), mdd_median_se: batchSE(mdd, median),
    fees_median_kzt: median(runs.map((r) => r.fees || 0)),
    wealth_p50_today: runs[0] && runs[0].infl ? kth(runs.map((r) => deflate(r.W, r.infl)), 0.5) : null,
  };
}
