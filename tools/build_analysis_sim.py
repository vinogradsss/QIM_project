"""Расширение build_site_data.py: разделы «Анализ портфелей» на сценариях (cost_of_reliability, vs_deposit)
из выходов движка v5-freeze-5 (прогон «любая сумма» 02.12). Только чтение источников.
Usage: py -3 -I -X utf8 scripts/build_analysis_sim.py <parts_dir> <analysis_dir_in> <analysis_dir_out>
Тексты берутся из текущих ru.json / en.json (утверждены владельцем), числа — из parts. Вердикт проверяется, не правится."""
import csv, json, re, sys
from collections import defaultdict
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path

TERMS = ((36, "3 года", "3 years"), (60, "5 лет", "5 years"), (120, "10 лет", "10 years"), (240, "20 лет", "20 years"))
PORTS = ("M0", "M1", "M2", "M3", "M4", "M5")
QS = ("0.500000", "0.800000", "0.900000", "0.950000")
GOAL, GOAL_SMALL = 100_000_000, 10_000_000
# Подпись к сравнению с вкладом — утверждена владельцем 07.12 (правка формулировки владельца).
CAPTION = {"ru": "Для сравнения портфелей взяты цель 100 млн ₸ и срок 20 лет. На главной странице срока 20 лет нет.",
           "en": "The 100 million ₸ goal and the 20-year horizon are used to compare portfolios. The main page has no 20-year horizon."}


def r(x, nd=0):
    return int(Decimal(str(x)).quantize(Decimal(1), ROUND_HALF_UP)) if nd == 0 else float(Decimal(str(x)).quantize(Decimal("0.1") if nd == 1 else Decimal(10) ** -nd, ROUND_HALF_UP))


def load(parts: Path) -> dict:
    acc = defaultdict(list)
    for T, *_ in TERMS:
        for seed in range(10):
            f = parts / f"aa_{seed}_{T}.csv"
            for row in csv.DictReader(f.read_text(encoding="utf-8").splitlines()):
                if row["Cq"] not in ("", "nan"):
                    acc[(T, int(float(row["amount"])), row["port"], row["q"])].append(float(row["Cq"]))
    bad = {k: len(v) for k, v in acc.items() if len(v) != 10}
    if bad:
        raise SystemExit(f"не 10 seed в ячейках: {list(bad.items())[:5]}")
    return {k: sum(v) / 10 for k, v in acc.items()}


def lab(port, lang):
    return port.replace("M", "М") if lang == "ru" else port


def build_sections(C: dict, lang: str) -> dict:
    li = 1 if lang == "ru" else 2
    c = lambda T, p, q, a=GOAL: C.get((T, a, p, q))
    rows = []
    for t in TERMS:
        for p in PORTS:
            v = [c(t[0], p, q) for q in QS]
            vv = [None if x is None else r(x) for x in v]
            prem = None if None in v else r((v[3] / v[0] - 1) * 100, 1)
            rows.append([t[li], lab(p, lang)] + vv + [prem])
    line = {p: [None if c(120, p, q) is None else r(c(120, p, q) / 1000, 1) for q in QS] for p in PORTS}
    prem = {p: [None if None in (c(t[0], p, QS[3]), c(t[0], p, QS[0])) else r((c(t[0], p, QS[3]) / c(t[0], p, QS[0]) - 1) * 100, 1) for t in TERMS] for p in PORTS}
    vs = lambda T, p, a=GOAL: None if None in (c(T, p, QS[2], a), c(T, "M0", QS[2], a)) else r((c(T, p, QS[2], a) / c(T, "M0", QS[2], a) - 1) * 100, 1)
    vs_rows = [[t[li]] + [vs(t[0], p) for p in PORTS[1:]] + [vs(t[0], "M3", GOAL_SMALL)] for t in TERMS]
    vs_bar = {p: [vs(t[0], p) for t in TERMS] for p in PORTS[1:]}
    return dict(cost_rows=rows, cost_line=line, cost_prem=prem, vs_rows=vs_rows, vs_bar=vs_bar)


def apply(sections: list, gen: dict, lang: str) -> list:
    by = {s["id"]: s for s in sections}
    cr, vd = by["cost_of_reliability"], by["vs_deposit"]
    cr["tables"][0]["rows"] = gen["cost_rows"]
    for s in cr["charts"][0]["series"]:
        s["values"] = gen["cost_line"][s["name"].replace("М", "M")]
    for s in cr["charts"][1]["series"]:
        s["values"] = gen["cost_prem"][s["name"].replace("М", "M")]
    vd["tables"][0]["rows"] = gen["vs_rows"]
    vd["tables"][0]["note"] = CAPTION[lang]
    for s in vd["charts"][0]["series"]:
        s["values"] = gen["vs_bar"][s["name"].replace("М", "M")]
    for s in (cr, vd):
        s["generated"] = {"by": "scripts/build_analysis_sim.py", "source": "any_amount_2026-12-02/out/parts/aa_<seed>_<T>.csv, 10 seed"}
    return sections


def verdict_check(sections: list) -> list:
    """Каждое число вида 12,3 % / −16,6 % в вердикте должно встречаться среди чисел таблиц раздела."""
    out = []
    for s in sections:
        if "generated" not in s:
            continue
        nums = {abs(x) for t in s["tables"] for row in t["rows"] for x in row if isinstance(x, (int, float))}
        for m in re.finditer(r"[−-]?(\d+[.,]\d)\s?%", s["verdict"]):
            v = float(m.group(1).replace(",", "."))
            if v not in nums:
                out.append((s["id"], m.group(0)))
    return out


def main(argv):
    parts, src, dst = map(Path, argv[1:4])
    C = load(parts); dst.mkdir(parents=True, exist_ok=True); issues = []
    for lang in ("ru", "en"):
        sec = json.loads((src / f"{lang}.json").read_text(encoding="utf-8"))
        sec = apply(sec, build_sections(C, lang), lang)
        issues += [(lang,) + x for x in verdict_check(sec)]
        (dst / f"{lang}.json").write_text(json.dumps(sec, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print("вердикт: числа без пары в таблицах:", issues or "нет")
    print("не сгенерировано (нужны месячные ряды блоков): risk_contribution, correlations, frontier, rolling12, significance, fx_effect, calendar")


if __name__ == "__main__":
    main(sys.argv)
