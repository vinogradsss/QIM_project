// QIM v6, движок, 2.6 — нужный взнос C_q. Спецификация: v6_team/spec/2.6_required_contribution.md (М).
// Квантиль — ⌈qS⌉-я наименьшая (metrics.py:64 v5), поиск — бисекция по сетке 10 ₸ (rule_ledger.py:187 v5),
// округление — round_up_r3 (build_site_data.py:56). Прогон портфеля передаётся функцией: движок здесь не знает о 2.5.

export const STEP = 10;
export const CAP = 100_000_000;                    // выше 100 млн ₸/мес. → «недостижимо»

/** k = ⌈p·S⌉ точно: p в целых процентах (0,85 → 85), k = ⌈85·S/100⌉ целочисленно (ожидания Т, 5.4 Q2). */
export function kIndex(p, S) {
  const pp = Math.round(p * 100);
  return Math.min(S, Math.max(1, Math.floor((pp * S + 99) / 100)));
}

/** ⌈p·S⌉-я наименьшая (1-based), без интерполяции. Не меняет вход. */
export function kth(values, p) {
  const s = Float64Array.from(values).sort();
  return s[kIndex(p, s.length) - 1];
}

/** R3: вверх до 3 значащих цифр, шаг не меньше 10 ₸ (целые). */
export function roundUpR3(value) {
  const v = Math.trunc(value);
  if (v <= 0) throw new Error("взнос должен быть положительным");
  const step = Math.max(10, 10 ** (String(v).length - 3));
  return Math.ceil(v / step) * step;
}

/** c_i по быстрой формуле (§2.3): max(0, (G − A)/B) при B > 0; иначе 0 (A ≥ G) или ∞. */
export function cOf(G, A, B) {
  if (B > 0) return Math.max(0, (G - A) / B);
  return A >= G ? 0 : Infinity;
}

/** Быстрая формула: A_i = W_i(0), B_i = (W_i(c0) − A_i)/c0 → C_fast = ⌈qS⌉-я наименьшая c_i. */
export function fastC(G, A, W0, c0, q) {
  const c = A.map((a, i) => cOf(G, a, (W0[i] - a) / c0));
  return kth(c, q);
}

/** Точный поиск (§3). ok(c) → bool: доля сценариев с W_i(c) ≥ G не меньше q (полный прогон 2.5).
 *  Возвращает {exact, r3, reason, log}. */
export function exactC(okRaw, cFast, { step = STEP, cap = CAP } = {}) {
  const log = [], seen = new Map();
  const ok = (c) => { if (!seen.has(c)) seen.set(c, okRaw(c)); return seen.get(c); };     // каждый c считается один раз
  if (ok(0)) return { exact: 0, r3: 0, reason: "цель достигается стартовой суммой", log };
  if (!Number.isFinite(cFast)) return { exact: null, r3: null, reason: "недостижимо при любом взносе", log };
  const grid = (x) => step * Math.floor(x / step);
  // 9·C/10 и 11·C/10, а не 0,9·C и 1,1·C: 1,1·100 = 110,00000000000001 в float → ⌈…⌉ даёт 120 (ловушка Т, B3v2)
  let lo = grid((9 * cFast) / 10), hi = Math.max(step, step * Math.ceil((11 * cFast) / 10 / step));
  while (lo > 0 && ok(lo)) lo = grid(lo / 2);
  while (!ok(hi)) {
    hi = 2 * hi;
    if (hi > cap) return { exact: null, r3: null, reason: "недостижимо: выше 100 млн ₸ в месяц", log };
  }
  while (hi - lo > step) {
    const mid = step * Math.floor((lo + hi) / (2 * step));
    if (ok(mid)) hi = mid; else lo = mid;
  }
  const exact = hi, calls = [...seen];
  // проверка показа (Q-М2): ok(C_q после R3) должно быть истинным, иначе + шаг R3, не больше 10 шагов
  let r3 = roundUpR3(exact), k = 0;
  while (!ok(r3) && k < 10) { r3 = roundUpR3(r3 + Math.max(10, 10 ** (String(Math.trunc(r3)).length - 3))); k++; }
  if (k > 0) log.push(ok(r3) ? `немонотонность: R3 поднят на ${k} шаг(а)` : "немонотонность: 10 шагов R3 без ok — показ с долей по факту");
  return { exact, r3, reason: null, log, calls };
}

/** SE по пачкам (§4): значения по пачкам → sd(пачек)/√n. */
export function seOfBatches(vals) {
  const n = vals.length;
  if (n < 2 || vals.some((v) => !Number.isFinite(v))) return Infinity;
  const mean = vals.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1));
  return sd / Math.sqrt(n);
}

/** C_fast по каждой из nb пачек (по S/nb сценариев подряд) и SE (§4). */
export function fastBatches(G, A, W0, c0, q, nb = 10) {
  const size = Math.floor(A.length / nb), vals = [];
  for (let b = 0; b < nb; b++) vals.push(fastC(G, A.slice(b * size, (b + 1) * size), W0.slice(b * size, (b + 1) * size), c0, q));
  return { vals, se: seOfBatches(vals) };
}

/** Ничья (§4): |C_a − C_b| < 2·√(SE_a² + SE_b²). */
export function isTie(ca, sea, cb, seb) {
  return Math.abs(ca - cb) < 2 * Math.sqrt(sea * sea + seb * seb);
}
