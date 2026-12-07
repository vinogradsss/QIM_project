"""Шаг 1.6 + генератор 7 исторических разделов Analysis (черновик, проверка источника).
Ряды: вклад, ETF в тенге, ETF в USD, курс — data/monthly.csv пакета правила (выгрузка из движка v5-freeze-5);
KASE — kase_index из app_copy.sqlite3 (только чтение, URI mode=ro). База никуда не копируется.
Usage: python3 -I build_hist_sections.py <monthly.csv> <app_copy.sqlite3> <out.json>"""
import csv, json, sqlite3, sys
import numpy as np

monthly, db, out = sys.argv[1:4]
rows = list(csv.DictReader(open(monthly)))
M = [r["month"] for r in rows]
dep = np.array([float(r["dep"]) for r in rows]); etf = np.array([float(r["etf_kzt"]) for r in rows])
etf_usd = np.array([float(r["etf_usd"]) for r in rows]); fx = np.array([float(r["fx"]) for r in rows])
c = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
rev = c.execute("select revision from series_revisions where series_id='kase_index' order by retrieved_at desc limit 1").fetchone()[0]
lv = {d[:7]: v for d, v in c.execute("select date, value from observations where revision=? order by date", (rev,))}
prev = lambda m: f"{int(m[:4]) - (m[5:] == '01')}-{(int(m[5:]) - 2) % 12 + 1:02d}"
kase = np.array([lv[m] / lv[prev(m)] - 1 for m in M])
W = {"M0": (1, 0, 0), "M1": (.8, .2, 0), "M2": (.6, .4, 0), "M3": (.5, .5, 0), "M4": (1/3, 1/3, 1/3), "M5": (.6, .2, .2)}
B = np.vstack([dep, etf, kase]).T
port = {p: B @ np.array(w) for p, w in W.items()}
n = len(M)
cagr = lambda r: (np.prod(1 + r) ** (12 / len(r)) - 1) * 100
vol = lambda r: r.std(ddof=1) * np.sqrt(12) * 100
res = {}
# calendar
years = sorted({m[:4] for m in M})
res["calendar"] = [[y] + [round((np.prod(1 + port[p][[i for i, m in enumerate(M) if m[:4] == y]]) - 1) * 100, 1) for p in W] for y in years]
# frontier table: vol, cagr
res["frontier"] = [[p, round(vol(port[p]), 2), round(cagr(port[p]), 2)] for p in W]
# correlations: diversification ratio
S = np.cov(B.T, ddof=1); sd = np.sqrt(np.diag(S))
res["correlations"] = [[p, round(float(np.array(w) @ sd / np.sqrt(np.array(w) @ S @ np.array(w))), 2) if p != "M0" else 1.0, round(vol(port[p]), 1)] for p, w in W.items()]
# risk contribution
rc = []
for p, w in W.items():
    w = np.array(w); tot = w @ S @ w; c_ = w * (S @ w) / tot * 100
    rc.append([p] + [round(float(x) * 100, 1) for x in w] + [round(x, 1) for x in c_])
res["risk_contribution"] = rc
# rolling 12
roll = []
for p in W:
    a = np.array([np.prod(1 + port[p][i:i + 12]) - 1 for i in range(n - 11)]) * 100
    d = np.array([np.prod(1 + dep[i:i + 12]) - 1 for i in range(n - 11)]) * 100
    roll.append([p, round(a.min(), 1), round(a.max(), 1), round((a < 0).mean() * 100, 1), round((a < d).mean() * 100, 1), round(float(np.median(a - d)), 1)])
res["rolling12"] = roll
# fx effect
res["fx_effect"] = [["usd", round(cagr(etf_usd), 2)], ["fx", round(cagr(fx), 2)], ["kzt", round(cagr(etf), 2)]]
json.dump(res, open(out, "w"), ensure_ascii=False, indent=1, default=float)
print("kase rev", rev, "окно", M[0], M[-1], n)
