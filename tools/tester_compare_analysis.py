"""Тестировщик: сравнить новые analysis/*.json с текущими на сайте, ячейка в ячейку. Не подгоняет — печатает расхождения.
Usage: python3 tester_compare_analysis.py <old_dir> <new_dir>"""
import json, sys
from pathlib import Path
old_d, new_d = map(Path, sys.argv[1:3]); total = 0; diffs = []
def walk(a, b, path):
    global total
    if isinstance(a, (int, float)) and not isinstance(a, bool):
        total += 1
        if a != b: diffs.append((path, a, b))
    elif isinstance(a, list):
        for i, (x, y) in enumerate(zip(a, b)): walk(x, y, f"{path}[{i}]")
    elif isinstance(a, dict):
        for k in a:
            if k in ("rows", "values", "tables", "charts", "series") or isinstance(a[k], (list, dict)):
                walk(a[k], b.get(k), f"{path}.{k}")
for lang in ("ru", "en"):
    o = json.loads((old_d / f"{lang}.json").read_text(encoding="utf-8")); n = json.loads((new_d / f"{lang}.json").read_text(encoding="utf-8"))
    for so, sn in zip(o, n):
        if "generated" in sn: walk(so, sn, f"{lang}:{so['id']}")
print("ячеек сравнено:", total, "расхождений:", len(diffs))
for d in diffs: print(d)
