// QIM v6, движок — приведение рядов М (qim-v6/data/series/*.json: etf_usd, fx_usdkzt, tonia, cpi, kase, stocks_usd)
// к одному объекту для scenarios.makeScenarios. Только перекладка полей, без расчётов (кроме D_Y = ln(1,05/1,02)/12 из 2.1 §3).

export const SERIES_FILES = ["etf_usd", "fx_usdkzt", "tonia", "cpi", "kase", "stocks_usd", "kase_stocks"];

/** 8 бумаг KASE (2.2 §4) из kase_stocks.json — массивы по позиции j в stocks. */
export function kase8Of(ks) {
  const ids = ks.stocks, p = (id) => ks.params[id];
  return { ids, mu: ids.map((id) => p(id).mu_j), beta: ids.map((id) => p(id).beta_star), sem: ids.map((id) => p(id).se_mean_e),
           group: ids.map((id) => p(id).group), resid: ids.map((id) => ks.resid[id]), groups: ks.groups, mu_bar: ks.mu_bar_monthly,
           p0: ids.map((id) => p(id).p0_kzt_v6 ?? null), p0_v5: ids.map((id) => p(id).p0_kzt_2024_12 ?? null),
           lot: ids.map(() => (ks.trading && ks.trading.lot_shares) || 1), fee: (ks.trading && ks.trading.fee_pct) ?? 0.00085, ticker: ids.map((id) => p(id).ticker ?? id.replace(/^kz_/, "").toUpperCase()) };
}

export function fromSeriesFiles(f) {
  const bas = f.etf_usd.basket;
  const etf_dev = {}, etf_p0 = {};
  for (const [tk, e] of Object.entries(f.etf_usd.etfs)) {
    if (!e.available) continue;
    etf_dev[tk] = e.dev_window; etf_p0[tk] = { usd: e.last_level_usd, month: e.last_level_month };
  }
  const stocks = {};
  for (const [tk, s] of Object.entries(f.stocks_usd.stocks || {})) {
    if (!s.available) continue;
    stocks[tk] = { j: s.j, mu: s.mu, beta_star: s.beta_star, se_mean_e: s.se_mean_e, e: s.e_window,
                   p0: { usd: s.last_level_usd, month: s.last_level_month }, filled: s.filled_months || [] };
  }
  return {
    n: bas.bas_raw_window.length, window: f.etf_usd.window,
    bas_raw: bas.bas_raw_window, etf_dev, etf_p0, stocks,
    dfx: f.fx_usdkzt.dfx_window, dton: f.tonia.dL_eff_window, dcpi: f.cpi.dlogcpi_kz_window, kv: f.kase.kv_window, kase8: kase8Of(f.kase_stocks),
    params: {
      mhat: bas.mhat, sigma: bas.sigma, SE: bas.SE, CEN: bas.CEN, SE_FX: f.fx_usdkzt.SE_FX,
      kappa: f.tonia.kappa, Y1: f.tonia.Y1, D_Y: Math.log(1.05 / 1.02) / 12,
      PPP_now: f.cpi.ppp_now.value, PPP_v5_2024_12: 0.0046303799784,
      MU0_kase: f.kase.MU0, SE_K: f.kase.SE_K, R_USD: f.stocks_usd.R_USD, T_today: f.tonia.today.simple_annual,
    },
    state: { FX0: f.fx_usdkzt.fx0, FX0_month: f.fx_usdkzt.fx0_month },
    as_of: Object.fromEntries(SERIES_FILES.map((k) => [k, f[k].as_of])),
  };
}
