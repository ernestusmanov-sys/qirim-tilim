"""Фаза 0 (раздел 41 ТЗ, этапы 1–2, 4): обзор структуры первичных источников.

Читает .docx из phase0/docx (результат convert_sources.py) и для каждого
словаря собирает:
  - раскладку статей (таблица / абзацы) и число статей;
  - профиль оформления (жирный, курсив, надстрочный) и способ разметки ударения;
  - инвентарь пометок (курсив вне скобок) и пояснений (курсив в скобках);
  - служебные символы (<>, ~, /, «см.», нумерация значений);
  - подозрительные места (смешение кириллицы и латиницы, пустые статьи, дубли);
  - пересечение заглавных слов между файлами одной группы (поиск дублирующих редакций);
  - сверку заглавных слов со вторичной базой dictionary.db.

Ничего не исправляет и не решает: только собирает факты для редактора.

Запуск: python tools/phase0/survey.py
Результат: D:\\новая темка\\phase0\\survey\\ (REPORT.md + JSON/CSV).
"""

import csv
import json
import re
import sqlite3
import unicodedata
from collections import Counter, defaultdict
from itertools import combinations
from pathlib import Path

import docx

ROOT = Path(r"D:\новая темка")
DOCX_DIR = ROOT / "phase0" / "docx"
OUT = ROOT / "phase0" / "survey"
DB = ROOT / "dictionary.db"

DICT_GROUPS = ["rus-krt", "krt-rus-ukr", "terminology"]
OTHER_GROUPS = ["phraseology", "lessons-1-99", "seyran-dersleri"]

# Сверка с dictionary.db: какая таблица/направление соответствует группе.
DB_MATCH = {
    "rus-krt": ("words", "entry_lang = 'ru'"),
    "krt-rus-ukr": ("words", "entry_lang = 'ct'"),
    "terminology": ("terms", "1 = 1"),
}

VOWELS = set("аеёиоуыэюяaeıiouüö")
CYR = re.compile(r"[а-яёА-ЯЁ]")
LAT = re.compile(r"[a-zA-Z]")
WORD = re.compile(r"[\w\u0301]+")
SENSE = re.compile(r"(?:^|[\s;])(\d{1,2})\.\s")
EXAMPLES_PER_ISSUE = 30


# ---------- чтение документа ----------

def run_kind(r):
    b, i = bool(r.bold), bool(r.italic)
    return ("B" if b else "") + ("I" if i else "") + ("^" if r.font.superscript else "")


def runs_of(paragraphs):
    out = []
    for n, p in enumerate(paragraphs):
        if n:
            out.append(("\n", ""))
        out += [(r.text, run_kind(r)) for r in p.runs if r.text]
    return out


def extract_entries(d):
    """Список статей: dict(head=[(text,kind)], body=[(text,kind)], where=str)."""
    # Словарь в таблице: большая таблица — или любая, если вне таблиц текста нет (буква «ю»
    # терминологического словаря 2014 г. — 21 строка).
    no_text = not any(p.text.strip() for p in d.paragraphs)
    big = [t for t in d.tables if len(t.columns) >= 2 and (len(t.rows) >= 50 or no_text)]
    if big:
        entries = []
        for ti, t in enumerate(big):
            for ri, row in enumerate(t.rows):
                cells = row.cells
                entries.append({
                    "head": runs_of(cells[0].paragraphs),
                    "body": runs_of([p for c in cells[1:] for p in c.paragraphs]),
                    "where": f"таблица {ti + 1}, строка {ri + 1}",
                })
        return "table", entries, 0

    entries, orphans = [], 0
    for pi, p in enumerate(d.paragraphs):
        runs = [(r.text, run_kind(r)) for r in p.runs if r.text]
        if not "".join(t for t, _ in runs).strip():
            continue
        first = next(k for t, k in runs if t.strip())
        if "B" in first:
            head, k = [], 0
            while k < len(runs) and ("B" in runs[k][1] or not runs[k][0].strip()):
                head.append(runs[k])
                k += 1
            entries.append({"head": head, "body": runs[k:], "where": f"абзац {pi + 1}"})
        elif entries:
            entries[-1]["body"] += [("\n", "")] + runs
            orphans += 1
        else:
            orphans += 1
    return "paragraphs", entries, orphans


def text(runs):
    return "".join(t for t, _ in runs)


def norm_head(s):
    """Ключ для сравнения заглавных слов: без ударений, индексов, «/», регистра."""
    s = unicodedata.normalize("NFD", s)
    # Убираем знаки ударения, но не бреве: иначе «й» превращается в «и».
    s = "".join(ch for ch in s if unicodedata.category(ch) != "Mn" or ch == "̆")
    s = unicodedata.normalize("NFC", s)
    s = s.lower().replace("ё", "е").replace("/", "")
    # В заглавие иногда попадают формы и пояснения: «вковать, вкую, вкуёшь», «вмешаться (несов. …)».
    s = re.split(r"[(,:;]", s)[0]
    s = re.sub(r"[\d¹²³⁴⁵⁶⁷⁸⁹⁰]+", "", s)
    # Индекс омонима римскими цифрами в конце заглавия: «вал II».
    s = re.sub(r"(?:\s+[ivx]+)+\s*$", "", s.strip(" ,.;:-–—!?*"))
    s = re.sub(r"\s+", " ", s).strip(" ,.;:-–—!?*")
    return s


# ---------- анализ ----------

def stress_marks(runs):
    """Однобуквенные гласные-руны, вклеенные в слово: так в словарях размечено ударение."""
    found = Counter()
    for i, (t, k) in enumerate(runs):
        if len(t) == 1 and t.lower() in VOWELS and "I" in k:
            prev = runs[i - 1][0] if i else ""
            nxt = runs[i + 1][0] if i + 1 < len(runs) else ""
            if (prev[-1:].isalpha()) or (nxt[:1].isalpha()):
                found[k] += 1
    return found


def italic_fragments(runs):
    """(пометки вне скобок, курсив внутри скобок), без однобуквенных ударений."""
    outside, inside = Counter(), Counter()
    depth = 0
    for t, k in runs:
        if "I" in k and "B" not in k:
            frag = t.strip(" ,;:()[]")
            is_stress = len(t) == 1 and t.lower() in VOWELS
            if frag and not is_stress:
                (inside if depth > 0 else outside)[frag] += 1
        depth += t.count("(") - t.count(")")
        depth = max(depth, 0)
    return outside, inside


def mixed_script_words(s):
    return [w for w in WORD.findall(s) if CYR.search(w) and LAT.search(w)]


def is_latin_i_only(w):
    """Слово, где из латиницы только i/I: так в украинской части набрана буква «і»."""
    return set(LAT.findall(w)) <= {"i", "I"}


def analyse_dict_file(path):
    d = docx.Document(path)
    layout, entries, orphans = extract_entries(d)
    kinds, stress_head, stress_body = Counter(), Counter(), Counter()
    labels, glosses, markers = Counter(), Counter(), Counter()
    issues = defaultdict(list)
    heads = Counter()
    exact = Counter()
    acute = 0
    unformatted = 0

    for e in entries:
        h, b = text(e["head"]).strip(), text(e["body"]).strip()
        for t, k in e["head"] + e["body"]:
            if t.strip():
                kinds[k or "plain"] += 1
        stress_head += stress_marks(e["head"])
        stress_body += stress_marks(e["body"])
        acute += (h + b).count("\u0301")
        o, i = italic_fragments(e["body"])
        labels += o
        glosses += i
        full = h + " " + b
        markers["<>"] += full.count("<>")
        markers["~"] += full.count("~")
        markers["/ в заглавии"] += h.count("/")
        markers[" / (разделитель укр.)"] += b.count(" / ")
        markers["см."] += len(re.findall(r"\bсм\.", b))
        markers["ср."] += len(re.findall(r"\bср\.", b))
        markers["нумерация значений"] += len(SENSE.findall(" " + b))
        markers["надстрочный индекс в заглавии"] += sum(1 for _, k in e["head"] if "^" in k)

        if not any(k for t, k in e["head"] + e["body"] if t.strip()):
            unformatted += 1
        exact[(h, b)] += 1
        if "??" in full:
            issues["пропуск «???» в тексте"].append(f"{e['where']}: «{h[:40]}» — {b[:80]}")
        key = norm_head(h)
        if not key or not CYR.search(key):
            issues["нет заглавного слова"].append(f"{e['where']}: «{full[:80]}»")
        else:
            heads[key] += 1
        if not b:
            issues["пустой текст статьи"].append(f"{e['where']}: «{h[:60]}»")
        mixed = sorted(set(mixed_script_words(full)))
        lat_i = [w for w in mixed if is_latin_i_only(w)]
        other = [w for w in mixed if not is_latin_i_only(w)]
        if lat_i:
            issues["латинская i вместо украинской і"].append(
                f"{e['where']}: {', '.join(lat_i[:5])} — «{h[:40]}»")
        if other:
            issues["латиница внутри кириллического слова"].append(
                f"{e['where']}: {', '.join(other[:5])} — «{h[:40]}»")

    dups = {k: n for k, n in heads.items() if n > 1}
    for (h, b), n in exact.items():
        if n > 1:
            issues["статья повторяется дословно"].append(f"«{h[:40]}» ×{n}")
    return {
        "file": path.name,
        "layout": layout,
        "entries": len(entries),
        "continuation_paragraphs": orphans,
        "run_kinds": dict(kinds.most_common()),
        "stress_in_head": dict(stress_head),
        "stress_in_body": dict(stress_body),
        "combining_acute": acute,
        "markers": {k: v for k, v in markers.items() if v},
        "labels": dict(labels.most_common()),
        "glosses_in_brackets": dict(glosses.most_common()),
        "issues": {k: v for k, v in issues.items()},
        "repeated_heads": len(dups),
        "unformatted_entries": unformatted,
        "heads": sorted(heads),
    }


def analyse_other_file(path):
    d = docx.Document(path)
    paras = [p for p in d.paragraphs if p.text.strip()]
    for t in d.tables:
        for row in t.rows:
            for c in row.cells:
                paras += [p for p in c.paragraphs if p.text.strip()]
    s = "\n".join(p.text for p in paras)
    letters = [ch for ch in s if ch.isalpha()]
    lat = sum(1 for ch in letters if "a" <= ch.lower() <= "z" or ch in "ıüöçşğñâİ")
    kt_digraphs = len(re.findall(r"(?i)къ|гъ|нъ|дж", s))
    mixed = sorted({w for w in mixed_script_words(s)})
    return {
        "file": path.name,
        "paragraphs": len(paras),
        "tables": len(d.tables),
        "chars": len(s),
        "latin_share": round(lat / len(letters), 3) if letters else 0,
        "kt_digraphs_per_1000_chars": round(kt_digraphs * 1000 / len(s), 1) if s else 0,
        "mixed_script_words": mixed[:EXAMPLES_PER_ISSUE],
        "mixed_script_count": len(mixed),
        "first_lines": [p.text.strip()[:120] for p in paras[:3]],
    }


# ---------- сверка ----------

def db_heads(table, where):
    """Заглавные слова из dictionary.db. Колонку определяем по данным, а не по имени:
    в базе Lügat у рус→крт статей заглавие лежит в `russian`, у терминов — в `crimean_tatar`."""
    con = sqlite3.connect(f"file:{DB}?mode=ro", uri=True)
    rows = con.execute(f"SELECT crimean_tatar, russian FROM {table} WHERE {where}").fetchall()
    con.close()
    col_a = Counter(norm_head(a) for a, _ in rows if a)
    col_b = Counter(norm_head(b) for _, b in rows if b)
    # Колонка с заглавием — та, где значения короткие.
    avg = lambda c: sum(len(k) * n for k, n in c.items()) / max(1, sum(c.values()))
    if avg(col_a) <= avg(col_b):
        return set(col_a), "crimean_tatar", len(rows)
    return set(col_b), "russian", len(rows)


def first_letter(k):
    return k[:1].upper() if k else "?"


def compare_with_db(group, src_heads):
    table, where = DB_MATCH[group]
    db_set, column, n_rows = db_heads(table, where)
    only_src, only_db = src_heads - db_set, db_set - src_heads
    by_letter = defaultdict(lambda: [0, 0, 0])
    for k in src_heads & db_set:
        by_letter[first_letter(k)][0] += 1
    for k in only_src:
        by_letter[first_letter(k)][1] += 1
    for k in only_db:
        by_letter[first_letter(k)][2] += 1
    return {
        "db_table": table, "db_head_column": column, "db_rows": n_rows,
        "src_unique_heads": len(src_heads), "db_unique_heads": len(db_set),
        "both": len(src_heads & db_set), "only_in_sources": sorted(only_src),
        "only_in_db": sorted(only_db),
        "by_letter": {l: v for l, v in sorted(by_letter.items())},
    }


# ---------- отчёт ----------

def fmt_counter(d, n=15):
    return ", ".join(f"`{k}` {v}" for k, v in list(d.items())[:n]) or "—"


def write_report(results, others, overlaps, db_cmp):
    L = ["# Фаза 0 — обзор первичных источников", "",
         "Автоматический отчёт `tools/phase0/survey.py`. Только факты для редактора: "
         "ничего не исправлено и не выбрано автоматически.", ""]
    names = {"rus-krt": "Русско-крымскотатарский", "krt-rus-ukr": "Крымскотатарско-русско-украинский",
             "terminology": "Терминологический", "phraseology": "Фразеология",
             "lessons-1-99": "Уроки 1–99", "seyran-dersleri": "Сейран оджанынъ дерслери"}

    for g in DICT_GROUPS:
        files = results[g]
        L += [f"## {names[g]} (`{g}`)", "",
              "| Файл | Раскладка | Статей | Без оформления | Продолж. абзацев | Ударение в заглавии | Ударение в тексте | Повторы заглавий |",
              "|---|---|---:|---:|---:|---|---|---:|"]
        for r in files:
            L.append(f"| {r['file']} | {r['layout']} | {r['entries']} | {r['unformatted_entries']} | {r['continuation_paragraphs']} | "
                     f"{fmt_counter(r['stress_in_head'])} | {fmt_counter(r['stress_in_body'])} | {r['repeated_heads']} |")
        labels, glosses, markers, issues = Counter(), Counter(), Counter(), defaultdict(int)
        for r in files:
            labels.update(r["labels"]); glosses.update(r["glosses_in_brackets"]); markers.update(r["markers"])
            for k, v in r["issues"].items():
                issues[k] += len(v)
        L += ["", f"**Служебные символы:** {fmt_counter(dict(markers.most_common()), 20)}", "",
              f"**Пометки (курсив вне скобок):** {len(labels)} разных. Частые: "
              f"{fmt_counter(dict(labels.most_common()), 30)}", "",
              f"**Курсив в скобках:** {len(glosses)} разных. Частые: {fmt_counter(dict(glosses.most_common()), 15)}", "",
              "**Подозрительные места:** " + (", ".join(f"{k} — {v}" for k, v in issues.items()) or "не найдено"), ""]
        ov = [o for o in overlaps if o["group"] == g and o["common"] >= 50]
        if ov:
            L += ["**Пересечение файлов (возможные дублирующие редакции):**", "",
                  "| Файл A | Файл B | Общих заглавий | Доля от меньшего |", "|---|---|---:|---:|"]
            for o in sorted(ov, key=lambda o: -o["share_of_smaller"]):
                L.append(f"| {o['a']} | {o['b']} | {o['common']} | {o['share_of_smaller']:.0%} |")
            L.append("")
        c = db_cmp.get(g)
        if c:
            L += [f"**Сверка с dictionary.db** (таблица `{c['db_table']}`, заглавие в колонке `{c['db_head_column']}`): "
                  f"уникальных заглавий в источниках {c['src_unique_heads']}, в базе {c['db_unique_heads']}, "
                  f"совпало {c['both']}, только в источниках {len(c['only_in_sources'])}, "
                  f"только в базе {len(c['only_in_db'])}.", "",
                  "| Буква | Совпало | Только в источниках | Только в базе |", "|---|---:|---:|---:|"]
            for l, (b, s, d) in c["by_letter"].items():
                L.append(f"| {l} | {b} | {s} | {d} |")
            L.append("")

    for g in OTHER_GROUPS:
        L += [f"## {names[g]} (`{g}`)", "",
              "| Файл | Абзацев | Таблиц | Символов | Доля латиницы | къ/гъ/нъ/дж на 1000 | Слов со смешением алфавитов |",
              "|---|---:|---:|---:|---:|---:|---:|"]
        for r in others[g]:
            L.append(f"| {r['file']} | {r['paragraphs']} | {r['tables']} | {r['chars']} | "
                     f"{r['latin_share']:.0%} | {r['kt_digraphs_per_1000_chars']} | {r['mixed_script_count']} |")
        L.append("")
    (OUT / "REPORT.md").write_text("\n".join(L), encoding="utf-8")


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    results, others, overlaps, db_cmp = {}, {}, [], {}

    for g in DICT_GROUPS:
        files = sorted((DOCX_DIR / g).rglob("*.docx"))
        results[g] = []
        for f in files:
            print(f"{g}: {f.name}", flush=True)
            results[g].append(analyse_dict_file(f))
        sets = {r["file"]: set(r["heads"]) for r in results[g]}
        for a, b in combinations(sets, 2):
            common = len(sets[a] & sets[b])
            if common:
                overlaps.append({"group": g, "a": a, "b": b, "common": common,
                                 "share_of_smaller": common / max(1, min(len(sets[a]), len(sets[b])))})
        db_cmp[g] = compare_with_db(g, set().union(*sets.values()) if sets else set())

    for g in OTHER_GROUPS:
        others[g] = []
        for f in sorted((DOCX_DIR / g).rglob("*.docx")):
            print(f"{g}: {f.name}", flush=True)
            others[g].append(analyse_other_file(f))

    # Подробности: JSON по группам, CSV пометок, подозрительных мест и расхождений с базой.
    for g in DICT_GROUPS:
        slim = [{k: v for k, v in r.items() if k != "heads"} for r in results[g]]
        (OUT / f"{g}.json").write_text(json.dumps(slim, ensure_ascii=False, indent=1), encoding="utf-8")
    (OUT / "other-sources.json").write_text(json.dumps(others, ensure_ascii=False, indent=1), encoding="utf-8")
    (OUT / "overlaps.json").write_text(json.dumps(overlaps, ensure_ascii=False, indent=1), encoding="utf-8")

    with open(OUT / "labels.csv", "w", newline="", encoding="utf-8-sig") as fh:
        w = csv.writer(fh)
        w.writerow(["группа", "вид", "фрагмент", "кол-во"])
        for g in DICT_GROUPS:
            lab, glo = Counter(), Counter()
            for r in results[g]:
                lab.update(r["labels"]); glo.update(r["glosses_in_brackets"])
            for k, v in lab.most_common():
                w.writerow([g, "пометка", k, v])
            for k, v in glo.most_common():
                w.writerow([g, "в скобках", k, v])

    with open(OUT / "issues.csv", "w", newline="", encoding="utf-8-sig") as fh:
        w = csv.writer(fh)
        w.writerow(["группа", "файл", "проблема", "место и пример"])
        for g in DICT_GROUPS:
            for r in results[g]:
                for kind, items in r["issues"].items():
                    for it in items:
                        w.writerow([g, r["file"], kind, it])

    with open(OUT / "db-diff.csv", "w", newline="", encoding="utf-8-sig") as fh:
        w = csv.writer(fh)
        w.writerow(["группа", "где есть", "заглавное слово (нормализованное)"])
        for g, c in db_cmp.items():
            for k in c["only_in_sources"]:
                w.writerow([g, "только в источниках", k])
            for k in c["only_in_db"]:
                w.writerow([g, "только в dictionary.db", k])

    write_report(results, others, overlaps, db_cmp)
    print(f"\nГотово: {OUT / 'REPORT.md'}")


if __name__ == "__main__":
    main()
