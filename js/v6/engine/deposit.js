// QIM v6, движок, 2.3 — вклад в помесячном учёте. Спецификация: v6_team/spec/2.3_deposit.md (М).
// Только расчёт: без DOM, без глобального состояния, без случайности. Функции не меняют входные объекты.
// Суммы — ₸ (float, без округления по месяцам); ставки — ГЭСВ (годовые, с капитализацией), доли; время — месяцы плана 0…H.
// Порядок операций в месяце m (§7, как ledger.py v5: доходность → снятия → взнос в конце месяца):
//   1) начисление на остаток начала месяца; 2) конец срока: капитализация, продление / переоткрытие;
//   3) снятия (2.5); 4) взнос.

export const FLOOR = 0.005;                       // пол ставки продления, 0,5 % годовых (curve.py:25 проекта про жильё)

/** i_m = (1 + ГЭСВ)^(1/12) − 1 (§3.1: ежемесячная, ежедневная и неизвестная капитализация — одинаково). */
export function monthlyRate(gesv) {
  return Math.pow(1 + gesv, 1 / 12) - 1;
}

/** Номинал из ГЭСВ, когда банк его не дал (§3.2): 12 · ((1 + ГЭСВ)^(1/12) − 1). */
export function derivedNominal(gesv) {
  return 12 * monthlyRate(gesv);
}

/** Годовой уровень TONIA месяца из месячной доходности индекса TCI: (1 + tci)^12 − 1. */
export function toniaAnnual(tci) {
  return Math.pow(1 + tci, 12) - 1;
}

/** TONIA «на дату» по D57: среднее трёх последних годовых уровней до месяца m включительно.
 *  tci — функция месяц → месячная доходность TCI сценария (или объект {месяц: значение}); нет значения → ошибка. */
export function toniaS(tci, m) {
  const get = typeof tci === "function" ? tci : (k) => tci[k];
  let s = 0;
  for (let k = m - 2; k <= m; k++) {
    const v = get(k);
    if (v === undefined || v === null || !Number.isFinite(v)) throw new Error(`TONIA: нет tci за месяц ${k} (нужны ${m - 2}…${m})`);
    s += toniaAnnual(v);
  }
  return s / 3;
}

/** Ставка нового срока (§4): max(FLOOR, TONIA_s + spread). spread = null → продления нет (null). */
export function renewalRate(toniaSValue, spread, floor = FLOOR) {
  if (spread === null || spread === undefined) return null;
  return Math.max(floor, toniaSValue + spread);
}

/** spread_vs_tonia на срок: словарь по срокам {"12": …} или число; нет срока → null. */
export function spreadFor(product, termMonths) {
  const s = product.spread_vs_tonia;
  if (s === null || s === undefined) return null;
  if (typeof s === "number") return s;
  const v = s[String(termMonths)];
  return v === undefined ? null : v;
}

/** Целое число сроков заканчивается к цели (D45a): (H − m) mod term = 0 и H − m > 0. */
export function fitsTerm(H, m, term) {
  return H - m > 0 && (H - m) % term === 0;
}

/** Сколько денег можно положить во вклад за план (§9, D46): старт + взносы месяцев 1…H−1 (взнос месяца H — сразу на цель). */
export function depositableTotal(start, contribution, H) {
  return start + contribution * Math.max(H - 1, 0);
}

/** Продукт доступен по минимальной сумме: depositableTotal ≥ min_amount_kzt (фильтр 2.5). */
export function availableByMinAmount(minAmount, start, contribution, H) {
  return depositableTotal(start, contribution, H) >= (minAmount || 0);
}

// ---------- транш ----------

/** Открыть транш (§2). capitalization: "monthly" | "daily" | null | "none". nominal нужен только для "none". */
export function openTranche({ product, amount, m, term, rate, nominal = null, log = [] }) {
  const cap = product.capitalization === undefined ? null : product.capitalization;
  let nom = nominal;
  const events = [];
  if (cap === "none" && (nom === null || nom === undefined)) {
    nom = derivedNominal(rate);
    events.push({ m, kind: "data", text: "номинал выведен из ГЭСВ" });
  }
  return {
    tranche: {
      product_id: product.id ?? null, bank: product.bank ?? null, capitalization: cap,
      principal: amount, accrued: 0, rate_eff: rate, nominal: nom,
      term_months: term, opened_m: m, term_start_m: m, term_end_m: m + term,
      term_start_principal: amount, topups: [], prolongations_done: 0,
    },
    events: log.concat(events),
  };
}

/** Начисление за месяц (§3). Возвращает новый транш. */
export function accrue(tr) {
  if (tr.capitalization === "none") {
    return { ...tr, accrued: tr.accrued + tr.principal * tr.nominal / 12 };
  }
  return { ...tr, principal: tr.principal * (1 + monthlyRate(tr.rate_eff)) };
}

/** Стоимость транша сейчас (тело + начисленное, ещё не зачисленное). */
export function trancheValue(tr) {
  return tr.principal + tr.accrued;
}

/** Пополнение действующего транша (top_up = true). Пополнение помнится для досрочного закрытия (§6). */
export function topUp(tr, amount, m) {
  return { ...tr, principal: tr.principal + amount, topups: tr.topups.concat([{ m, amount }]) };
}

/** Конец срока (§4) в месяце m = term_end_m: зачислить проценты, затем продлить, переоткрыть или вывести на ликвидный.
 *  ctx: {product, H, tci, floor}. Возвращает {tranche | null, released, events}. В месяце цели H срок просто заканчивается. */
export function endOfTerm(tr, m, ctx) {
  const { product, H, tci, floor = FLOOR } = ctx;          // ctx.toniaAt(m) — TONIA «на дату» сценария (2.1 §3), иначе по tci
  let t = tr.capitalization === "none" ? { ...tr, principal: tr.principal + tr.accrued, accrued: 0 } : { ...tr };
  const events = [];
  if (m >= H) return { tranche: null, released: t.principal, events: [{ m, kind: "plan", text: "срок вклада закончился к цели" }] };
  const spread = spreadFor(product, t.term_months);
  const ts = ctx.toniaAt ? ctx.toniaAt(m) : toniaS(tci, m);
  const rate = renewalRate(ts, spread, floor);
  if (rate === null) {
    events.push({ m, kind: "data", text: `нет spread_vs_tonia на срок ${t.term_months} мес. — вклад не продлевается, деньги на ликвидный вклад` });
    return { tranche: null, released: t.principal, events };
  }
  const maxP = product.max_prolongations === undefined ? null : product.max_prolongations;
  const canProlong = (product.prolongation ?? "auto") === "auto" && (maxP === null || t.prolongations_done < maxP);
  if (canProlong) {
    t = { ...t, rate_eff: rate, term_start_m: m, term_end_m: m + t.term_months, term_start_principal: t.principal,
          topups: [], prolongations_done: t.prolongations_done + 1,
          nominal: t.capitalization === "none" ? derivedNominal(rate) : t.nominal };
    events.push({ m, kind: "plan", text: "продление", rate, product: product.id });
    return { tranche: t, released: 0, events };
  }
  if (t.principal >= (product.min_amount_kzt || 0) && fitsTerm(H, m, t.term_months)) {
    const o = openTranche({ product, amount: t.principal, m, term: t.term_months, rate });
    events.push({ m, kind: "plan", text: "переоткрыть вклад", rate, product: product.id }, ...o.events);
    return { tranche: o.tranche, released: 0, events };
  }
  events.push({ m, kind: "plan", text: "вклад закрыт — деньги на ликвидный вклад" });
  return { tranche: null, released: t.principal, events };
}

/** Досрочное закрытие в месяце m (§6): ГЭСВ за незаконченный срок не начисляется;
 *  выплата = тело на начало срока · (1 + e·k/12) + Σ пополнение_j · (1 + e·k_j/12). early_rate = null → 0 % + лог. */
export function earlyClosePayout(tr, m, earlyRate) {
  const events = [];
  let e = earlyRate;
  if (e === null || e === undefined) { e = 0; events.push({ m, kind: "data", text: "early_rate не найден → 0 %" }); }
  const k = m - tr.term_start_m;
  let payout = tr.term_start_principal * (1 + e * k / 12);
  for (const p of tr.topups) payout += p.amount * (1 + e * (m - p.m) / 12);
  return { payout, events };
}

/** Комиссия за снятие (§6), LIFO: сначала снимаются деньги, внесённые в этом же месяце; комиссия — с этой части,
 *  удерживается из суммы снятия. fee = {pct, if_days_since_topup_lt}; при месячном шаге «меньше N дней» = этот месяц. */
export function withdrawalFeeLIFO(amount, sameMonthMoney, fee) {
  if (!fee || !fee.pct) return { fee: 0, net: amount };
  const charged = fee.pct * Math.min(amount, Math.max(sameMonthMoney, 0));
  return { fee: charged, net: amount - charged };
}

// ---------- лимит КФГД (§8, интерфейс для 2.5) ----------

/** Лимит КФГД по kdif_type: null → меньший лимит (10 млн) + запись «тип для КФГД банк не указал». */
export function kdifLimit(kdifType, limits) {
  if (kdifType && limits[kdifType] !== undefined) return { limit: limits[kdifType], events: [] };
  const vals = ["nesrochny", "srochny", "sberegatelny"].map((k) => limits[k]).filter((v) => v !== undefined);
  return { limit: Math.min(...vals), events: [{ kind: "data", text: "kdif_type не найден → лимит " + Math.min(...vals) / 1e6 + " млн; на карточке: тип для КФГД банк не указал" }] };
}

/** Жадное деление по детерминированному пути (D42): в банк 1 — всё, что помещается до share·limit к дате цели
 *  (включая часть стартовой суммы), остальное и все дальнейшие деньги — в банк 2.
 *  growth(m) — множитель роста 1 ₸ из месяца m до цели H по постоянной ставке. contributions[m] — взнос месяца m (1…H−1). */
export function kdifSplit({ start, contributions, H, gesv, limit, share = 0.8 }) {
  const threshold = share * limit;
  const growth = (m) => Math.pow(1 + gesv, (H - m) / 12);
  const bank1Start = Math.min(start, threshold / growth(0));
  let room = threshold - bank1Start * growth(0);
  const toBank1 = {}, toBank2 = {};
  for (let m = 1; m < H; m++) {
    const c = contributions[m] || 0;
    const fit = Math.max(0, Math.min(c, room / growth(m)));
    toBank1[m] = fit; toBank2[m] = c - fit; room -= fit * growth(m);
  }
  return { threshold, bank1Start, bank2Start: start - bank1Start, toBank1, toBank2,
           secondBankUsed: start - bank1Start > 1e-9 || Object.values(toBank2).some((v) => v > 1e-9) };
}

// ---------- один продукт + ликвидный вклад на плане ----------

/** План одного продукта вклада с ликвидным вкладом (D45a, D46, §5): возвращает путь стоимости по месяцам и события.
 *  p = {product, rate (ГЭСВ первого срока), term, liquid: {gesv} | null, start, contribution (число или массив по m),
 *       H, tci (для продлений), floor}. Взнос месяца H — сразу на цель. Снятий нет (они в 2.5). */
export function simulatePlan(p) {
  const { product, term, H, liquid = null, floor = FLOOR } = p;
  const contrib = (m) => (Array.isArray(p.contribution) ? (p.contribution[m] || 0) : (p.contribution || 0));
  const minAmt = product.min_amount_kzt || 0;
  let tranches = [], liq = 0, wait0 = 0, toGoal = 0, warned = false;
  const events = [], path = [];
  const place = (m, amount) => {                       // деньги, которые сейчас надо куда-то положить
    if (amount <= 0) return;
    if (product.top_up && tranches.length) { tranches[0] = topUp(tranches[0], amount, m); return; }
    const pool = liq + wait0 + amount;                 // старые деньги ждут на ликвидном (или под 0 %) + деньги этого месяца
    if (pool >= minAmt && fitsTerm(H, m, term)) {
      const o = openTranche({ product, amount: pool, m, term, rate: p.rate, nominal: p.nominal ?? null });
      tranches.push(o.tranche); events.push({ m, kind: "plan", text: "открыть вклад", amount: pool }, ...o.events);
      liq = 0; wait0 = 0; return;
    }
    if (liquid) liq += amount;
    else { wait0 += amount; if (!warned) { events.push({ m, kind: "data", text: "ожидание под 0 %, нет ликвидного вклада" }); warned = true; } }
  };
  place(0, p.start || 0);
  path.push({ m: 0, tranches: tranches.reduce((s, t) => s + trancheValue(t), 0), liquid: liq, waiting: wait0, to_goal: 0 });
  for (let m = 1; m <= H; m++) {
    tranches = tranches.map(accrue);                                         // 1) начисление
    if (liquid) liq *= 1 + monthlyRate(liquid.gesv);
    const kept = [];
    for (const t of tranches) {                                              // 2) конец срока
      if (t.term_end_m !== m) { kept.push(t); continue; }
      const r = endOfTerm(t, m, { product, H, tci: p.tci, floor });
      events.push(...r.events);
      if (r.tranche) kept.push(r.tranche);
      else if (m >= H) toGoal += r.released;
      else if (liquid) liq += r.released; else wait0 += r.released;
    }
    tranches = kept;
    if (m < H) place(m, contrib(m)); else toGoal += contrib(m);             // 4) взнос (3 — снятия — в 2.5)
    if (m === H) {                                                           // цель: всё, что лежит, идёт на цель
      toGoal += tranches.reduce((s, t) => s + trancheValue(t), 0) + liq + wait0;
    }
    path.push({ m, tranches: m === H ? 0 : tranches.reduce((s, t) => s + trancheValue(t), 0),
                liquid: m === H ? 0 : liq, waiting: m === H ? 0 : wait0, to_goal: m === H ? toGoal : 0,
                detail: { tranches: tranches.map((t) => ({ ...t })), liquid: liq, waiting: wait0 } });
  }
  return { path, events, goal_total: toGoal };
}
