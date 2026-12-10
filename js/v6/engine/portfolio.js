// QIM v6, движок, 2.5 — портфель целиком: помесячный учёт одного сценария. Спецификация: v6_team/spec/2.5_portfolio.md (М).
// Собирает 2.3 (вклад: deposit.js) и 2.4 (бумаги: securities.js). Без DOM и случайности: сценарий приходит готовым (2.1/2.2).
// Порядок в месяце (§3): 1) начисления и цены → 2) переход за 13 мес. → 3) ребалансировка раз в год → 4) взнос в недобор
// → 5) покупки из копилок → 6) запись пути. Месяц цели H: взнос сразу на цель (D46), W_H = все остатки + взнос.
// Транши здесь меняются на месте (скорость: 10 000 сценариев); правила начисления и конца срока — из deposit.js.
import { monthlyRate, endOfTerm, openTranche, fitsTerm, kdifSplit, earlyClosePayout, FLOOR } from "./deposit.js";
import * as Sec from "./securities.js";

export const TRANSITION = 13;          // переход во вклад за 13 месяцев до цели (C1 v5)
export const REBALANCE_BAND = 0.05;
export const CLASSES = ["dep", "etf", "stk", "kase"];
export const KASE_FEE = 0.00085;      // KASE (2.4 §6): 8 акций целыми лотами (лот 1, М 22:32), комиссия Freedom 0,085 % при покупке и продаже    // ребалансировка раз в год при отклонении доли > 5 п.п. (решение владельца 07.12)

// ---------- вклады одного банка + общий ликвидный вклад ----------
class Bank {
  constructor(spec, H, tci, floor, events, toniaAt = null) {
    this.spec = spec; this.H = H; this.tci = tci; this.floor = floor; this.events = events; this.toniaAt = toniaAt;
    this.tr = [];
    this.early = !!spec.allowEarly;                        // «Выберу сам»: можно открыть срок, который не кончается к цели
  }
  value() { let s = 0; for (const t of this.tr) s += t.principal + t.accrued; return s; }
  accrue() {
    for (const t of this.tr) {
      if (t.capitalization === "none") t.accrued += t.principal * t.nominal / 12;
      else {
        if (t._r !== t.rate_eff) { t._r = t.rate_eff; t._i = monthlyRate(t.rate_eff); }   // кэш месячной ставки (скорость)
        t.principal *= 1 + t._i;
      }
    }
  }
  /** Конец срока в месяце m: продлить / переоткрыть (deposit.js endOfTerm) или вернуть деньги. */
  endTerms(m) {
    let any = false;                                       // без замыкания: вызывается каждый месяц для каждого банка
    for (let k = 0; k < this.tr.length; k++) if (this.tr[k].term_end_m === m) { any = true; break; }
    if (!any) return 0;
    let released = 0;
    const kept = [];
    for (const t of this.tr) {
      if (t.term_end_m !== m) { kept.push(t); continue; }
      const r = endOfTerm(t, m, { product: this.spec.product, H: this.H, tci: this.tci, toniaAt: this.toniaAt, floor: this.floor });
      if (this.events) this.events.push(...r.events);
      if (r.tranche) kept.push({ ...r.tranche, topups: [] }); else released += r.released;
    }
    this.tr = kept;
    return released;
  }
  /** «Выберу сам» (3.5): срок не кончается к цели → досрочное закрытие по 2.3 §6 в месяце m (переход H − 13 или цель).
   *  В месяц перехода закрываются транши, чей срок не кончается ровно к цели (3.5, пример 4: H = 30, срок 13 с месяца 0 → 26 ≠ 30 →
   *  закрыть в месяц 17); в месяц цели — все оставшиеся. Выплата — early_rate за незаконченный срок. Возвращает выплату. */
  closeEarly(m) {
    let paid = 0;
    const kept = [];
    for (const t of this.tr) {
      if (m < this.H ? t.term_end_m === this.H : t.term_end_m <= m) { kept.push(t); continue; }
      const r = earlyClosePayout(t, m, this.spec.product.early_rate ?? null);
      paid += r.payout;
      if (this.events) this.events.push({ m, kind: "early", product: this.spec.product.id, bank: this.spec.product.bank ?? null, amount: r.payout,
                                          lost: t.principal + t.accrued - r.payout, early_rate: this.spec.product.early_rate ?? null }, ...r.events);
    }
    this.tr = kept;
    this.early = false;                                     // после закрытия — обычные правила (целые сроки, D45a)
    return paid;
  }
  /** Положить деньги: пополнение (top_up) или новый транш, если проходит мин. сумму и целый срок к цели (D45a).
   *  Возвращает, сколько не удалось положить (идёт на ликвидный вклад). */
  place(m, amount) {
    if (amount <= 0) return 0;
    const { product, term, rate, nominal = null } = this.spec;
    if (product.top_up && this.tr.length) {
      this.tr[0].principal += amount;
      if (this.early) this.tr[0].topups.push({ m, amount });         // для досрочного закрытия (2.3 §6) пополнения помнятся
      return 0;
    }
    if (amount >= (product.min_amount_kzt || 0) && (fitsTerm(this.H, m, term) || this.early)) {
      const o = openTranche({ product, amount, m, term, rate, nominal });
      this.tr.push(o.tranche);
      if (this.events) this.events.push({ m, kind: "plan", text: "открыть вклад", bank: product.bank ?? null, amount }, ...o.events);
      return 0;
    }
    return amount;
  }
}

/** Класс для взноса (§3.4): наибольший недобор до целевой доли после взноса. v = {dep, etf, stk, total}. */
export function pickClass(v, w, c) {
  let best = "dep", bestGap = -Infinity;
  for (const k of CLASSES) {
    if (!(w[k] > 0)) continue;
    const gap = (v.total + c) * w[k] - v[k];
    if (gap > bestGap + 1e-9) { bestGap = gap; best = k; }
  }
  return best;
}

/** Ребалансировка нужна (§3.3): хоть одна доля отклонилась от цели больше чем на 5 п.п. */
export function outOfBand(v, w, band = REBALANCE_BAND) {
  return CLASSES.some((k) => Math.abs((v[k] || 0) / v.total - (w[k] || 0)) > band + 1e-12);
}

/** m* для КФГД (§4): детерминированный путь по ставке основного вклада, деньги вклада = A0·w_dep и c·w_dep в месяц.
 *  Первый месяц, с которого новые деньги вклада идут во второй банк; null — второй банк не нужен. */
export function kdifSwitchMonth({ A0, c, wDep, H, gesv, limit, share = 0.8 }) {
  const contributions = {};
  for (let m = 1; m < H; m++) contributions[m] = c * wDep;
  const s = kdifSplit({ start: A0 * wDep, contributions, H, gesv, limit, share });
  if (s.bank2Start > 1e-9) return 0;
  for (let m = 1; m < H; m++) if (s.toBank2[m] > 1e-9) return m;
  return null;
}

/** Один сценарий. cfg — кандидат и справочники, sc — сценарий, c — взнос ₸/мес.
 *  cfg = {H, A0, w: {dep, etf, stk}, secs: [{id, cls: "etf"|"stk", share, P0, er}], tariff,
 *         bank1: {product, rate, term, nominal?}, bank2: {…}|null, transition: {…}|null, liquid: {gesv, withdrawal_fee}|null,
 *         kdifSwitch: m*|null, floor, trace}
 *  sc = {fx: [H+1] (fx[0] — курс сегодня), r: [[H]] по бумагам (r[j][m−1] — доходность месяца m, USD),
 *        toniaAt: (m) → TONIA «на дату» (scenarios.toniaOnDate) или tci: (k) → TCI месяца k (старый базис 5.2),
 *        infl: [H] (необязательно)}
 *  Возвращает {W, V[0…H], F[0…H], fees, feesBroker, feesWithdraw, bought: {id: n}, events}. */
export function runScenario(cfg, sc, c) {
  const { H, A0 = 0, tariff = Sec.INVESTOR, floor = FLOOR } = cfg;
  const events = cfg.trace ? [] : null;
  const hasKase = (cfg.w.kase || 0) > 0 && (!!sc.rKase || (cfg.secs || []).some((s) => s.cls === "kase"));
  const depOnly = H - TRANSITION < 1 || cfg.w.dep >= 1 || ((!cfg.secs || cfg.secs.length === 0) && !hasKase);
  let w = depOnly ? { dep: 1, etf: 0, stk: 0, kase: 0 } : { kase: 0, ...cfg.w };
  let kaseVal = 0;
  // цепочка банков КФГД (2.5 §4): cfg.chain = [{spec, from}] — с месяца from новые деньги вклада идут в этот банк;
  // без chain — прежний вид bank1 / bank2 + kdifSwitch
  const chain = cfg.chain && cfg.chain.length ? cfg.chain : null;
  const b1 = new Bank(chain ? chain[0].spec : cfg.bank1, H, sc.tci, floor, events, sc.toniaAt);
  const bc = chain ? chain.slice(1).map((x) => ({ from: x.from, bank: new Bank(x.spec, H, sc.tci, floor, events, sc.toniaAt) })) : [];
  const b2 = !chain && cfg.bank2 ? new Bank(cfg.bank2, H, sc.tci, floor, events, sc.toniaAt) : null;
  const bt = cfg.transition ? new Bank(cfg.transition, H, sc.tci, floor, events, sc.toniaAt) : null;
  // вклады перехода внутри цепочки КФГД (2.5 §4): cfg.trAlloc = [{spec, share}] — доли денег перехода по банкам; без него — «Копилка»
  const btx = cfg.trAlloc && cfg.trAlloc.length ? cfg.trAlloc.map((a) => ({ share: a.share, bank: new Bank(a.spec, H, sc.tci, floor, events, sc.toniaAt) })) : null;
  const banks = [b1, ...bc.map((x) => x.bank), b2, bt, ...(btx ? btx.map((x) => x.bank) : [])].filter(Boolean);
  const isTr = (b) => b === bt || (btx !== null && btx.some((x) => x.bank === b));
  const placeTr = (m, cash) => {
    if (btx) { let left = 0; for (const x of btx) left += x.bank.place(m, cash * x.share); return left; }
    return bt ? bt.place(m, cash) : depBank(m).place(m, cash);
  };
  const flows = cfg.flows || null;                         // деньги во вклад по месяцам — для ожидаемого пути КФГД (calc.js)
  // ликвидный вклад (2.3 §5): плавающая ставка max(FLOOR, TONIA_s(m − 1) + spread) помесячно — TONIA, известная на начало
  // месяца m (при m = 1 — T_today); без TONIA сценария — постоянная gesv. sc.liqMonthly[m] — готовая месячная ставка (calc.js).
  const liqFloat = cfg.liquid && sc.toniaAt && cfg.liquid.spread !== undefined && cfg.liquid.spread !== null;
  const liqConst = cfg.liquid && !liqFloat ? monthlyRate(cfg.liquid.gesv) : 0;
  const liqRateAt = (m) => (!cfg.liquid ? 0 : sc.liqMonthly ? sc.liqMonthly[m] : liqFloat ? monthlyRate(Math.max(floor, sc.toniaAt(m - 1) + cfg.liquid.spread)) : liqConst);
  const wfee = cfg.liquid && cfg.liquid.withdrawal_fee && cfg.liquid.withdrawal_fee.pct ? cfg.liquid.withdrawal_fee.pct : 0;
  let liq = 0, liqThisMonth = 0, feesBroker = 0, feesWithdraw = 0, toGoal = 0;
  // одна форма объекта для всех бумаг (ETF и акции приходят с разными полями) — горячий цикл остаётся мономорфным
  // KASE (2.4 §6): цена в ₸ (курс не нужен — fxOf = 1), покупка целыми лотами, комиссия KASE_FEE от суммы
  const secs = depOnly ? [] : cfg.secs.map((s, j) => ({ id: s.id, cls: s.cls, share: s.share, P0: s.P0, er: s.er || 0, j, n: 0, K: 0, P: s.P0, erf: Sec.erFactor(s.er), erCum: 1,
                                                         kzt: s.cls === "kase", lot: s.lot || 1 }));
  const kaseLots = secs.some((s) => s.kzt);
  let kK = 0;                                               // одна копилка KASE-части (М 22:32, как v5 D1): на ликвидном вкладе
  const V = new Float64Array(H + 1), F = new Float64Array(H + 1);
  const fx0 = sc.fx[0];

  const depBank = (m) => {
    if (chain) { let b = b1; for (const x of bc) if (m >= x.from) b = x.bank; return b; }
    return b2 && cfg.kdifSwitch !== null && cfg.kdifSwitch !== undefined && m >= cfg.kdifSwitch ? b2 : b1;
  };
  let mainOpen = false;
  const toDeposit = (m, amount) => {
    if (flows && amount > 0) flows.push({ m, amount });
    const bank = depBank(m), had = bank.tr.length > 0;
    const left = bank.place(m, amount); liq += left; liqThisMonth += left;
    // 2.5 §8 п. 1 (М, владелец 10.12, R10): пока основной вклад не открыт (мин. сумма, D45a), доля вклада ждёт на ликвидном;
    // в месяц открытия вся она (с процентами) переводится в открытый вклад. Комиссия снятия — как у покупок (LIFO, деньги этого месяца).
    if (!mainOpen && !had && bank.tr.length > 0) {
      mainOpen = true;
      if (liq > 0 && m < H - TRANSITION) {
        const fee = wfee ? wfee * Math.min(liq, liqThisMonth) : 0, mv = liq - fee;
        bank.tr[bank.tr.length - 1].principal += mv; feesWithdraw += fee; liq = 0; liqThisMonth = 0;
        if (events) events.push({ m, kind: "plan", text: "перевести с ликвидного", amount: mv, bank: bank.spec.product.bank ?? null, product: bank.spec.product.id });
      }
    } else if (had || bank.tr.length > 0) mainOpen = true;
  };
  const secValue = (s, fx) => s.n * s.P * s.erCum * (s.kzt ? 1 : fx);
  const classValues = (fx) => {
    let dep = liq, etf = 0, stk = 0; const kase = kaseVal;
    for (const b of banks) dep += b.value();
    let kz = kK;
    for (const s of secs) { const v = secValue(s, fx) + s.K; if (s.cls === "etf") etf += v; else if (s.kzt) kz += v; else stk += v; }
    return { dep, etf, stk, kase: kase + kz, total: dep + etf + stk + kase + kz };
  };
  /** Деньги в рыночный класс: в копилку бумаги с наибольшим недобором (внутри класса, по целевым долям бумаг). */
  const toMarket = (cls, amount, fx) => {
    if (amount <= 0) return;
    if (cls === "kase") {
      if (kaseLots) kK += amount; else { kaseVal += amount * (1 - KASE_FEE); feesBroker += amount * KASE_FEE; }
      return;
    }
    let best = null, bestGap = -Infinity, clsVal = 0;
    for (const s of secs) if (s.cls === cls) clsVal += secValue(s, fx) + s.K;
    for (const s of secs) {
      if (s.cls !== cls) continue;
      const gap = (clsVal + amount) * s.share - (secValue(s, fx) + s.K);
      if (gap > bestGap) { bestGap = gap; best = s; }
    }
    if (best) best.K += amount; else toDeposit(0, amount);
  };
  const buyAll = (m, fx) => {
    if (kaseLots && kK > 0) {                                        // KASE: бумага с max(V·доля − n·P), n лотов = ⌊K / (lot·P·(1 + fee))⌋
      let V = kK, best = null, gap = -Infinity;
      for (const s of secs) if (s.kzt) V += s.n * s.P;
      for (const s of secs) { if (!s.kzt) continue; const g = V * s.share - s.n * s.P; if (g > gap) { gap = g; best = s; } }
      const lotKzt = best.P * best.lot, nl = Math.floor(kK / (lotKzt * (1 + KASE_FEE)));
      if (nl > 0) {
        const amt = nl * lotKzt, f = amt * KASE_FEE, wf = wfee ? wfee * Math.min(amt + f, liqThisMonth) : 0;
        best.n += nl * best.lot; kK -= amt + f + wf; feesBroker += f; feesWithdraw += wf;
        if (events) events.push({ m, kind: "buy", id: best.id, n: nl * best.lot, kzt: amt + f });
      }
    }
    for (const s of secs) {
      if (s.kzt) continue;
      const unit = s.P * s.erCum * fx;
      if (s.K <= 0 || s.K < unit) continue;                         // не хватает даже на одну бумагу без комиссии (быстрый пропуск)
      const nm = s.P * s.erCum >= Sec.MIN_PRICE ? Sec.nMin(s.P * s.erCum, tariff) : null;
      if (nm !== null && s.K < nm * unit) continue;                 // n_min бумаг без комиссии дороже копилки → tryBuy всё равно «ждём»
      const r = Sec.tryBuy(s.K, s.P * s.erCum, fx, tariff);
      if (r.n > 0) {
        const fee = wfee ? wfee * Math.min(r.spentKzt, liqThisMonth) : 0;      // 2.3 §6: снятие с ликвидного, LIFO
        s.n += r.n; s.K = r.K - fee; feesBroker += r.feeKzt; feesWithdraw += fee;
        if (events) events.push({ m, kind: "buy", id: s.id, n: r.n, kzt: r.spentKzt });
      }
    }
  };
  const sellShares = (s, n, fx) => {
    if (s.kzt) { const amt = n * s.P, f = amt * KASE_FEE; s.n -= n; feesBroker += f; return amt - f; }
    const r = Sec.sell(n, s.P * s.erCum, fx, tariff);
    s.n -= n; feesBroker += r.feeKzt;
    return r.proceedsKzt;
  };

  // ---------- месяц 0 ----------
  if (A0 > 0) {
    if (chain && cfg.start0) {                             // стартовая часть вклада делится между банками цепочки (2.5 §4)
      const all = [b1, ...bc.map((x) => x.bank)];
      cfg.start0.forEach((f, k) => { if (f > 0 && all[k]) { const left = all[k].place(0, A0 * w.dep * f); liq += left; } });
      if (flows) flows.push({ m: 0, amount: A0 * w.dep });
    } else toDeposit(0, A0 * w.dep);
    if (!depOnly) { toMarket("etf", A0 * w.etf, fx0); toMarket("stk", A0 * w.stk, fx0); toMarket("kase", A0 * w.kase, fx0); buyAll(0, fx0); }
  }
  V[0] = classValues(fx0).total;

  for (let m = 1; m <= H; m++) {
    const fx = sc.fx[m];
    liqThisMonth = 0;
    // 1) начисления и цены
    for (const b of banks) b.accrue();
    const liqRate = liqRateAt(m);
    liq *= 1 + liqRate;
    for (const s of secs) { s.K *= 1 + liqRate; s.P *= 1 + sc.r[s.j][m - 1]; s.erCum *= s.erf; }
    kK *= 1 + liqRate;
    if (kaseVal > 0) kaseVal *= 1 + sc.rKase[m - 1];
    for (const b of banks) { const rel = b.endTerms(m); if (rel > 0) { if (m >= H) toGoal += rel; else liq += rel; } }
    // 2) переход за 13 месяцев
    if (depOnly && m === H - TRANSITION && banks.some((b) => b.early && !isTr(b))) {      // «Выберу сам», только вклад: тот же месяц перехода
      let cash = 0;
      for (const b of banks) if (b.early && !isTr(b)) cash += b.closeEarly(m);
      if (flows && cash > 0) flows.push({ m, amount: cash, transition: true });
      liq += placeTr(m, cash);
      if (events) events.push({ m, kind: "plan", text: "переход во вклад за 13 месяцев до цели", amount: cash });   // R12 а: строка плана
    }
    if (!depOnly && m === H - TRANSITION) {
      let cash = liq; liq = 0;
      for (const b of banks) if (b.early && !isTr(b)) cash += b.closeEarly(m);
      for (const s of secs) { if (s.n > 0) cash += sellShares(s, s.n, fx); cash += s.K; s.K = 0; }
      cash += kK; kK = 0;
      if (kaseVal > 0) { cash += kaseVal * (1 - KASE_FEE); feesBroker += kaseVal * KASE_FEE; kaseVal = 0; }
      w = { dep: 1, etf: 0, stk: 0, kase: 0 };
      if (flows && cash > 0) flows.push({ m, amount: cash, transition: true });
      liq += placeTr(m, cash);
      if (events) events.push({ m, kind: "plan", text: "переход во вклад за 13 месяцев до цели", amount: cash });
    }
    // 3) ребалансировка раз в год (только пока есть рыночные доли)
    if (!depOnly && m % 12 === 0 && m < H - TRANSITION) {
      const v = classValues(fx);
      if (outOfBand(v, w)) {
        let cash = 0;
        for (const cls of kaseLots ? ["etf", "stk", "kase"] : ["etf", "stk"]) {     // продать перевес бумаг
          let excess = v[cls] - v.total * w[cls];
          if (cls === "kase" && kK > 0) { const k = Math.min(kK, excess); kK -= k; cash += k; excess -= k; }
          for (const s of secs) {
            if (s.cls !== cls || excess <= 0) continue;
            if (s.K > 0) { const k = Math.min(s.K, excess); s.K -= k; cash += k; excess -= k; }
            const unit = s.P * s.erCum * (s.kzt ? 1 : fx);
            let n = Math.min(s.n, Math.floor(excess / unit));
            if (s.kzt) n = Math.floor(n / s.lot) * s.lot;                     // KASE — целыми лотами
            if (n > 0) { cash += sellShares(s, n, fx); excess -= n * unit; }
          }
        }
        const kExcess = kaseLots ? 0 : v.kase - v.total * w.kase;
        if (kExcess > 0) { kaseVal -= kExcess; cash += kExcess * (1 - KASE_FEE); feesBroker += kExcess * KASE_FEE; }
        const depExcess = v.dep - v.total * w.dep;                             // снять перевес — только с ликвидного
        if (depExcess > 0) { const k = Math.min(liq, depExcess); liq -= k; cash += k; }
        const v2 = classValues(fx);
        const gaps = CLASSES.map((k) => [k, Math.max(0, (v2.total + cash) * (w[k] || 0) - v2[k])]);
        const gsum = gaps.reduce((a, [, g]) => a + g, 0);
        for (const [k, g] of gaps) {
          const amt = gsum > 0 ? cash * g / gsum : 0;
          if (k === "dep") toDeposit(m, amt); else toMarket(k, amt, fx);
        }
        if (events) events.push({ m, kind: "plan", text: "ребалансировка" });
      }
    }
    // 4) взнос
    F[m] = c;
    if (m < H) {
      if (c > 0) {
        if (w.dep >= 1) toDeposit(m, c);
        else {
          const best = pickClass(classValues(fx), w, c);
          if (best === "dep") toDeposit(m, c); else toMarket(best, c, fx);
        }
      }
      // 5) покупки
      if (!depOnly && m < H - TRANSITION) buyAll(m, fx);
      V[m] = classValues(fx).total;
    } else {
      // месяц цели: всё, что лежит (бумаги проданы при переходе), + взнос месяца H — на цель
      for (const b of banks) if (b.early) toGoal += b.closeEarly(m);
      toGoal += classValues(fx).total + c;
      V[m] = toGoal;
    }
  }
  return { W: toGoal, V, F, fees: feesBroker + feesWithdraw, feesBroker, feesWithdraw,
           bought: Object.fromEntries(secs.map((s) => [s.id, s.n])), events };
}
