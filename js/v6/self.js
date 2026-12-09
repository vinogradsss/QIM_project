// QIM v6 — режим «Выберу сам» (spec 3.5) и карточки 4.4 с поиском тикера. Тексты — calc_{ru,en}.json (М).
// Здесь только сбор портфеля, проверки и предупреждения; расчёт — тот же движок (calc.js, кандидат SELF).
import { nMin, MIN_PRICE } from "./engine/securities.js";

let ctx = null;

export function render(box, c) {
  ctx = c;
  const s = ctx.state;
  s.self ||= { rows: [] };
  draw(box);
}

/** Портфель для движка: доли — от взноса, сумма 1. */
export function portfolio(state) {
  const rows = (state.self && state.self.rows) || [];
  const f = (r) => r.share / 100;
  return {
    deps: rows.filter((r) => r.kind === "dep").map((r) => ({ product: r.id, term: r.term, share: f(r) })),
    etfs: rows.filter((r) => r.kind === "etf").map((r) => ({ ticker: r.id, share: f(r) })),
    stocks: rows.filter((r) => r.kind === "stk").map((r) => ({ ticker: r.id, share: f(r) })),
  };
}

// ---------- данные ----------
const fx0 = () => ctx.RAW.series.fx_usdkzt.fx0;
const dStr = (iso) => { if (!iso) return "—"; const [y, m, d] = String(iso).split("-"); return d ? `${d}.${m}.${y}` : `${m}.${y}`; };
const etfInfo = (tk) => {
  const e = (ctx.RAW.etfs.etfs || []).find((x) => x.ticker === tk), lv = ctx.RAW.series.etf_usd.etfs[tk];
  if (!e) return null;
  return { ...e, kind: "etf", price: e.price_usd ?? (lv && lv.available ? lv.last_level_usd : null), priceDate: e.price_date ?? (lv ? lv.last_level_month : null) };
};
const stockInfo = (tk) => {
  const all = [...(ctx.RAW.stocks.stocks || []), ...(ctx.RAW.stocks.extended || [])];
  const s = all.find((x) => x.ticker === tk), sr = ctx.RAW.series.stocks_usd.stocks[tk];
  if (!s && !sr) return null;
  const ok = sr && sr.available;
  return { ...(s || { ticker: tk }), kind: "stk", price: s?.price_usd ?? (ok ? sr.last_level_usd : null), priceDate: s?.price_date ?? (ok ? sr.last_level_month : null),
           first: s?.history_start ?? (ok ? sr.first : null), modeled: !!ok, extended: !!(ctx.RAW.stocks.extended || []).find((x) => x.ticker === tk) };
};
const goalOk = (p) => { const g = p.goal_types || [], k = { housing: "housing", education: "education", other: "any" }[ctx.state.type || "other"]; return g.includes("any") || g.includes(k); };
const H = () => (ctx.state.years || 0) * 12 + (ctx.state.months || 0);

// ---------- экран ----------
function draw(box) {
  const { t, esc } = ctx, rows = ctx.state.self.rows;
  const deps = ctx.RAW.deposits.products.filter((p) => goalOk(p) && (p.terms || []).some((x) => x.gesv));
  box.innerHTML = `<div class="v6-self">
    <h3 style="margin:22px 0 10px">${esc(t("s3.self"))}</h3>
    <div class="paper" style="padding:14px 16px"><table class="v6-table"><tbody id="self-rows">${rows.map((r, i) => rowHtml(r, i)).join("")}</tbody></table></div>
    <div class="v6-grid" style="margin-top:14px">
      <div class="v6-field"><label for="dep-pick">${esc(t("card.dep.name"))}</label>
        <select id="dep-pick" class="v6-input" style="font-size:15px">${deps.map((p) => (p.terms || []).filter((x) => x.gesv).map((x) =>
          `<option value="${esc(p.id)}|${x.months}">${esc(p.bank)} · ${esc(p.name)} · ${x.months} · ${ctx.pct(x.gesv, 2)} %</option>`).join("")).join("")}</select>
        <button class="v6-btn ghost" id="dep-add" style="margin-top:8px">+</button></div>
      ${H() >= 13 ? `<div class="v6-field"><label for="tk">${esc(t("search.placeholder"))}</label><input id="tk" class="v6-input" autocomplete="off" placeholder="${esc(t("search.placeholder"))}" style="text-transform:uppercase">
        <div class="v6-secs" style="margin-top:8px">${["VTI", "VEA", "VWO", "VT", "VOO"].map((x) => `<button class="v6-btn ghost" data-quick="${x}" style="padding:4px 10px">${x}</button>`).join("")}</div>
        <div id="tk-card"></div></div>` : ""}
    </div>
    <div id="self-msgs" style="margin-top:12px"></div></div>`;
  box.querySelector("#dep-add").onclick = () => { const [id, term] = box.querySelector("#dep-pick").value.split("|"); add({ kind: "dep", id, term: Number(term), share: 0 }); };
  const tk = box.querySelector("#tk");
  if (tk) {
    tk.oninput = () => card(box, tk.value.trim().toUpperCase());
    for (const b of box.querySelectorAll("[data-quick]")) b.onclick = () => { tk.value = b.dataset.quick; card(box, b.dataset.quick); };
  }
  box.querySelector("#self-rows").addEventListener("input", (e) => {
    const i = Number(e.target.dataset.i);
    if (Number.isInteger(i)) { rows[i].share = Math.max(0, Math.round(Number(e.target.value) || 0)); ctx.save(); checks(box); }
  });
  box.querySelector("#self-rows").addEventListener("click", (e) => {
    const i = Number(e.target.dataset.del);
    if (Number.isInteger(i) && e.target.dataset.del !== undefined) { rows.splice(i, 1); ctx.save(); draw(box); }
  });
  checks(box);
}

function rowHtml(r, i) {
  const { esc, t } = ctx;
  const label = r.kind === "dep" ? (() => { const p = ctx.RAW.deposits.products.find((x) => x.id === r.id); return `${p.bank} · ${p.name} · ${r.term}`; })() : r.id;
  return `<tr><th>${esc(label)}</th><td style="width:130px"><input class="v6-input" style="font-size:16px;padding:4px 8px;max-width:80px" inputmode="numeric" data-i="${i}" value="${r.share}" aria-label="${esc(label)}"> %</td>
  <td style="width:40px"><button class="v6-btn ghost" data-del="${i}" aria-label="×" style="padding:4px 10px">×</button></td></tr>`;
}

function add(r) {
  const rows = ctx.state.self.rows;
  if (!rows.some((x) => x.kind === r.kind && x.id === r.id && x.term === r.term)) rows.push(r);
  ctx.save();
  draw(document.getElementById("self-box"));
}

/** Карточка бумаги (4.4): поле → источник; без цены бумага не участвует; цена < $5 — не считаем (2.4 §3). */
function card(box, tk) {
  const { t, esc, pct } = ctx, out = box.querySelector("#tk-card");
  if (!tk) { out.innerHTML = ""; return; }
  const x = etfInfo(tk) || stockInfo(tk);
  if (!x) { out.innerHTML = `<p class="v6-help">${esc(t("search.none"))}</p>`; return; }
  const nf = t("card.not_found"), lines = [];
  lines.push(`<b>${esc(x.ticker)}</b> · ${esc(x.name || "")}`);
  if (x.kind === "etf") lines.push(`${esc(t("card.etf.inside"))}: ${esc(x.inside || nf)}`);
  else lines.push(`${esc(t("card.stk.sector"))}: ${esc(x.sector || nf)}`, x.first ? esc(t("card.stk.history", { date: dStr(x.first) })) : `${esc(t("card.stk.history", { date: "—" }))} (${esc(nf)})`);
  lines.push(x.price ? esc(t("card.etf.price", { price: x.price.toFixed(2), date: dStr(x.priceDate) })) : `${esc(t("card.etf.price", { price: "—", date: "—" }))} (${esc(nf)})`);
  if (x.kind === "etf") lines.push(x.expense_ratio != null ? esc(t("card.etf.expense", { pct: pct(x.expense_ratio, 2) })) : esc(nf));
  lines.push(esc(t("card.fee")));
  let can = !!x.price && (x.kind === "etf" || x.modeled);
  if (x.price && x.price < MIN_PRICE) { lines.push(`<span class="err">${esc(t("search.cheap"))}</span>`); can = false; }
  else if (x.price) { const n = nMin(x.price); if (n) lines.push(esc(t("card.min_buy", { n, amount: ctx.kzt(n * x.price * fx0()).replace(/ ₸$/, "") }))); }
  if (x.kind === "stk" && !x.modeled && x.price) { lines.push(esc(t("search.short"))); can = false; }
  if (x.kind === "stk") lines.push(esc(x.freedom_checked_at ? t("card.stk.freedom", { date: dStr(x.freedom_checked_at) }) : t("card.stk.freedom.unconfirmed")));
  if (x.source_url) lines.push(`<a href="${esc(x.source_url)}" target="_blank" rel="noopener">${esc(t("data.checked", { date: dStr(x.verified_at) }))}</a>`);
  out.innerHTML = `<div class="paper" style="padding:12px 14px;margin-top:10px"><p class="v6-help" style="color:var(--text);display:grid;gap:4px">${lines.map((l) => `<span>${l}</span>`).join("")}</p>
    ${can ? `<button class="v6-btn ghost" id="tk-add" style="margin-top:8px">+ ${esc(x.ticker)}</button>` : ""}</div>`;
  const b = out.querySelector("#tk-add");
  if (b) b.onclick = () => add({ kind: x.kind, id: x.ticker, share: 0 });
}

/** Проверки и предупреждения 3.5 §2; сумма ≠ 100 % — кнопка «Рассчитать» неактивна. */
function checks(box) {
  const { t, esc } = ctx, rows = ctx.state.self.rows, msgs = [];
  const sum = rows.reduce((a, r) => a + r.share, 0), dep = rows.filter((r) => r.kind === "dep").reduce((a, r) => a + r.share, 0);
  const stk = rows.filter((r) => r.kind === "stk").reduce((a, r) => a + r.share, 0), market = 100 - dep;
  const cap = Math.round((ctx.cap ? ctx.cap() : 0.8) * 100);
  const err = sum !== 100;
  if (err) msgs.push(["err", t("self.err.sum", { sum })]);
  for (const r of rows) if (r.kind === "stk" && r.share > 20) msgs.push(["", t("self.warn.single", { share: r.share })]);
  if (!err && market > cap) msgs.push(["", t("self.warn.cap", { share: market, cap })]);
  if (market > 0 && stk > market / 2) msgs.push(["", t("self.warn.stk50", { share: Math.round((100 * stk) / market) })]);
  if (!err && dep < 20) msgs.push(["", t("self.warn.dep_min", { share: dep })]);
  const depRows = rows.filter((r) => r.kind === "dep");
  if (depRows.length > 1) {                                   // решение владельца 09.12: считается один вклад — с наибольшей долей
    const main = [...depRows].sort((a, b) => b.share - a.share)[0], p = ctx.RAW.deposits.products.find((x) => x.id === main.id);
    msgs.push(["", t("self.one_deposit", { product: p ? p.name : main.id })]);
  }
  for (const r of rows.filter((r) => r.kind === "dep")) {
    if (H() % r.term !== 0) {
      const p = ctx.RAW.deposits.products.find((x) => x.id === r.id);
      msgs.push(["", t("self.warn.term", { term: r.term, early: p.early_rate != null ? t("self.early.rate", { rate: ctx.pct(p.early_rate, 2) }) : t("self.early.none") })]);
    }
  }
  const c = ctx.state.cUser;
  if (c && H() > 13) for (const r of rows.filter((r) => r.kind !== "dep" && r.share > 0)) {
    const x = r.kind === "etf" ? etfInfo(r.id) : stockInfo(r.id);
    const n = x && x.price ? nMin(x.price) : null;
    if (!n) continue;
    const min = n * x.price * fx0(), amt = (c * r.share) / 100;
    if (Math.ceil(min / amt) > H() - 13) msgs.push(["", t("self.warn.never_buy", { ticker: r.id, amount: ctx.kzt(amt).replace(/ ₸$/, ""), min: ctx.kzt(min).replace(/ ₸$/, "") })]);
  }
  box.querySelector("#self-msgs").innerHTML = msgs.map(([k, m]) => `<p class="v6-note"${k ? ' style="border:1px solid #b3261e"' : ""}>${esc(m)}</p>`).join("");
  const go = document.getElementById("s3-go");
  if (go) go.disabled = err || !rows.length;
}
