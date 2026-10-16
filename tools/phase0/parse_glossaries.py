"""Разбор небольших словарей С. М. Усеинова, добавленных по решению владельца 2026-10-16
(16-archive-rescan.md, раздел 2). Все они загружаются в src.* как статьи-кандидаты, ничего не исправляется.

| Ключ           | Файл (самая поздняя редакция)                                   | Разметка статьи                               |
|----------------|-----------------------------------------------------------------|-----------------------------------------------|
| speech_units   | `Ноутбук\\рабочий стол\\ФАЙЛЫ\\Реч. единицы.doc` (2017)              | крт. фраза жирным (курсив «или» внутри), рус. обычным |
| math           | `…\\ФАЙЛЫ\\Математика боюнджа къырымтатарджа-русча лугъат.doc` (2016) | «ТЕРМИН (толкование) – рус.; примеры жирным»   |
| economics      | `…\\из диска С\\Сл. экон терм\\Сл. экон терм..doc` (2008)            | «РУС. ТЕРМИН – КРТ. ТЕРМИН жирным (толкование)» |
| religion       | `…\\из диска С\\Мал. энциклоп\\Религ. тармины.doc` (2008)            | «КРТ. ТЕРМИН – русское толкование»             |
| names          | `…\\ФАЙЛЫ\\5318 имён кр. тат.doc` (2017)                            | имя на строку; «Мужские имена» / «Женские имена», буквы |
| oikonyms       | `Компьютер\\Ойконимы Крыма_Усеинов_6.doc` (2010, с И. Белянским)    | «Название (район) варианты см. … этимология»   |

Запуск: python tools/phase0/parse_glossaries.py
Результат: D:\\новая темка\\phase0\\parsed\\glossaries\\<ключ>.json и SUMMARY.md
"""

import datetime
import json
import re
from collections import Counter
from pathlib import Path

import docx

from parse_rus_krt import fold_stress, plain, stress_positions, strip_acute
from survey import run_kind

ROOT = Path(r"D:\новая темка")
DOCX = ROOT / "phase0" / "docx" / "dictionaries-new"
OUT = ROOT / "phase0" / "parsed" / "glossaries"
DASH = re.compile(r"\s+[–—-]\s+|\s*[–—]\s+|\s+[–—]\s*")
MARKER = re.compile(r"^\s*(или|я да|напр\.?|ср\.?)\s*$", re.I)

FILES = {
    "speech_units": "Реч. единицы.docx",
    "math": "Математика боюнджа къырымтатарджа-русча лугъат.docx",
    "economics": "Сл. экон терм..docx",
    "religion": "Религ. тармины.docx",
    "names": "5318 имён кр. тат.docx",
    "oikonyms": "Ойконимы Крыма_Усеинов_6.docx",
}


def find(name):
    hits = list(DOCX.rglob(name))
    return hits[0] if hits else None


def source_date(path):
    report = json.loads((ROOT / "phase0" / "docx" / "conversion-report.json").read_text(encoding="utf-8"))
    for x in report:
        if Path(x["docx"]) == path:
            return datetime.date.fromtimestamp(Path(x["source"]).stat().st_mtime).isoformat()
    return None


def paras(path):
    out = []
    for n, p in enumerate(docx.Document(str(path)).paragraphs, 1):
        runs = [(r.text, run_kind(r).replace("^", "")) for r in p.runs if r.text]
        if plain(runs).strip():
            out.append({"n": n, "runs": runs, "text": re.sub(r"\s+", " ", plain(runs)).strip()})
    return out


def is_letter(t):
    return bool(re.fullmatch(r"[*\s]*[А-ЯЁ][а-яё]?[*\s]*", t))


def entry(key, n, where, head, body, section, *, head_lang, kt=None, notes=(), issues=()):
    head_s = head.strip(" ,;:–-")
    issues = list(issues)
    if not body.strip() and key not in ("names",):
        issues.append("no_translation")
    enum = re.compile(r"(?:^|[\s;,.(])[а-яa-z1-9]\)")         # «а) … б) …», «1) …» — не скобки
    if enum.sub(" ", body).count("(") != enum.sub(" ", body).count(")") or head.count("(") != head.count(")"):
        issues.append("unbalanced_parens")
    return {"ordinal": n, "location": where, "section": section, "headword_raw": strip_acute(head_s),
            "headword": {"lemma": strip_acute(head_s), "stress_positions": stress_positions(head_s), "language": head_lang},
            "body_raw": strip_acute(body).strip(), "kt": kt or [], "parse_notes": list(notes), "parse_issues": issues,
            "parse_status": "needs_review" if issues else "auto_parsed"}


def group(ps, starts):
    """Абзацы → статьи: новая статья с абзаца, где starts(p) истинно; остальные — продолжение."""
    out = []
    for p in ps:
        if starts(p) or not out:
            out.append([p])
        else:
            out[-1].append(p)
    return out


def bold_head(runs):
    """Ведущий жирный кусок (курсивные «или» между жирными — часть фразы) и остаток."""
    head, i = [], 0
    while i < len(runs):
        t, k = runs[i]
        nxt_bold = i + 1 < len(runs) and "B" in runs[i + 1][1]
        if "B" in k or (MARKER.match(t) and nxt_bold) or (not t.strip() and nxt_bold):
            head.append((t, k))
            i += 1
        else:
            break
    return head, runs[i:]


def split_dash(text):
    depth = 0
    for m in DASH.finditer(text):
        depth = text[:m.start()].count("(") - text[:m.start()].count(")")
        if depth == 0:
            return text[:m.start()], text[m.end():]
    return text, ""


def parse_speech_units(ps):
    start = next(i for i, p in enumerate(ps) if is_letter(p["text"]))
    out, section = [], None
    for p in ps[start:]:
        if is_letter(p["text"]):
            section = p["text"].strip(" *")
            continue
        head, rest = bold_head(fold_stress(p["runs"]))
        if not plain(head).strip():
            if out:                                    # продолжение предыдущей статьи
                out[-1]["body_raw"] = (out[-1]["body_raw"] + " " + strip_acute(p["text"])).strip()
            continue
        out.append(entry("speech_units", len(out) + 1, f"абзац {p['n']}", re.sub(r"\s+", " ", plain(head)),
                         re.sub(r"\s+", " ", plain(rest)), section, head_lang="kt"))
    return out


def parse_dash(key, ps, head_lang, start_re, skip_until=None):
    out, section = [], None
    i0 = 0
    if skip_until:
        i0 = next((i for i, p in enumerate(ps) if re.match(skip_until, p["text"])), 0)
    def starts(p):
        if is_letter(p["text"]):
            return True
        if not re.match(start_re, p["text"]):
            return False
        # В экономическом продолжение крымскотатарского термина тоже набрано заглавными — статья
        # начинается только там, где в начале строки есть тире.
        return key != "economics" or bool(DASH.search(p["text"][:120]))

    entries = group([p for p in ps[i0:]], starts)
    for g in entries:
        t = g[0]["text"]
        if is_letter(t) and len(g) == 1:
            section = t.strip(" *")
            continue
        if is_letter(t):
            section, g = t.strip(" *"), g[1:]
        if not g or not re.match(start_re, g[0]["text"]):
            continue
        runs = fold_stress([r for p in g for r in p["runs"] + [(" ", "")]])
        text = re.sub(r"\s+", " ", plain(runs)).strip()
        head, body = split_dash(text)
        kt = []
        if key == "economics" and not body.startswith("см."):
            # Крымскотатарский термин — начало после тире до толкования в скобках: «ТЕРСАНЕ РАСПИСКАСЫ
            # (или СЕНЕТИ) (толкование)» → «ТЕРСАНЕ РАСПИСКАСЫ», «СЕНЕТИ» (вариант заменяет последнее слово).
            main = re.split(r"\s*\((?!или\s)", body, maxsplit=1)[0]
            base = re.sub(r"\s*\(или [^)]*\)", "", main).strip(" ,;")
            kt = [base] if base else []
            for alt in re.findall(r"\(или ([^)]*)\)", main):
                words = base.split()
                kt.append(" ".join(words[:-1] + [alt.strip()]) if len(words) > 1 and " " not in alt.strip() else alt.strip())
            kt = [strip_acute(x) for x in kt if re.search(r"[А-ЯЁа-яё]{2}", x)]
        out.append(entry(key, len(out) + 1, f"абзац {g[0]['n']}", head, body, section, head_lang=head_lang, kt=kt))
    return out


def parse_names(ps):
    out, gender, letter = [], None, None
    for p in ps:
        t = p["text"]
        if re.fullmatch(r"(Мужские|Женские) имена", t):   # не «Алименай» — в нём тоже есть «имена»
            gender = "мужские" if "муж" in t.lower() else "женские"
            continue
        if is_letter(t):
            letter = t.strip(" *")
            continue
        if t.startswith(("Ад –", "Всего", "как оны")) or gender is None:
            continue
        m = re.match(r"^([^()]+?)\s*(?:\((.*)\))?\s*$", t)
        name, gloss = (m.group(1), m.group(2) or "") if m else (t, "")
        out.append(entry("names", len(out) + 1, f"абзац {p['n']}", name, gloss, f"{gender}, {letter}", head_lang="kt",
                         notes=[f"gender:{gender}"]))
    return out


def parse_oikonyms(ps):
    start = next(i for i, p in enumerate(ps) if re.match(r"^А[а-яё\-]+\*?\s*\(", p["text"]))
    end = next((i for i in range(len(ps) - 1, start, -1) if re.match(r"^(ЛИТЕРАТУРА|Литература|СОКРАЩЕНИЯ|Сокращения|ИСТОЧНИКИ)", ps[i]["text"])), len(ps))
    out = []
    for p in ps[start:end]:
        t = p["text"]
        if is_letter(t):
            continue
        m = re.match(r"^([^()]+?)\s*(\(.*)$", t)
        if not m:
            if out:
                out[-1]["body_raw"] += " " + t
            continue
        out.append(entry("oikonyms", len(out) + 1, f"абзац {p['n']}", m.group(1), t, m.group(1)[:1].upper(),
                         head_lang="kt", notes=["place_name"]))
    return out


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    rows = []
    for key, name in FILES.items():
        path = find(name)
        if path is None:
            print("нет файла", name)
            continue
        ps = paras(path)
        if key == "speech_units":
            data = parse_speech_units(ps)
        elif key == "math":
            data = parse_dash(key, ps, "kt", r"^\(?[А-ЯЁ][А-ЯЁЪЬ\- ]{1,}", skip_until=r"^«МАТЕМАТИКА»")[1:] \
                if ps and ps[0]["text"].startswith("«МАТЕМАТИКА»") else parse_dash(key, ps, "kt", r"^\(?[А-ЯЁ][А-ЯЁЪЬ\- ]{1,}")
        elif key == "economics":
            data = parse_dash(key, ps, "ru", r"^[А-ЯЁ][А-ЯЁ\-]{2,}", skip_until=r"^АБАНД")
        elif key == "religion":
            data = parse_dash(key, ps, "kt", r"^[А-ЯЁ][А-ЯЁЪЬ\-]{2,}(\s[А-ЯЁЪЬ\-]+)*\s*(\(|[–—-])", skip_until=r"^\*+\s*А\s*\*+")
        elif key == "names":
            data = parse_names(ps)
        else:
            data = parse_oikonyms(ps)
        date = source_date(path)
        for e in data:
            e["source_file"], e["edition_date"] = path.name, date
        (OUT / f"{key}.json").write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
        st = Counter(e["parse_status"] for e in data)
        iss = Counter(i for e in data for i in e["parse_issues"])
        rows.append((key, path.name, date, len(data), st["auto_parsed"], dict(iss)))
        print(key, len(data), dict(st), dict(iss), flush=True)
    L = ["# Небольшие словари — сводка разбора", "", "| Ключ | Файл | Дата | Статей | Без замечаний | Замечания |",
         "|---|---|---|---:|---:|---|"]
    L += [f"| {k} | {n} | {d} | {t} | {ok} | {iss} |" for k, n, d, t, ok, iss in rows]
    (OUT / "SUMMARY.md").write_text("\n".join(L) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
