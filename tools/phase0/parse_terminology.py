"""Фаза 0: разбор терминологического словаря (рус. → крт., 27 файлов а–я, таблица).

Редакция (09-owner-decisions.md, 2026-10-16): основная — папка «ТЕРМИНОЛОГИЧЕСКИЙ ОТ ДИЛЯВЕРА» на
ноутбуке (`Ноутбук\рабочий стол\Сейран Усеинов`), 2014 г.: а, б, в и с–я в ней отредактированы
(июль–август 2014), г–р совпадают с прежней папкой в `Мои документы`. Черновой части, описанной ниже,
в этой редакции нет — пометка draft_section ставится, только если разбирается старая папка.

Разметка та же, что в рус.-крт. словаре (заглавие жирным с ударением жирным курсивом,
пометка области курсивом, крт. перевод обычным, примеры с «~» жирным), поэтому статьи
разбирает parse_rus_krt.parse_entry. Специфика этого словаря:

  - черновая часть: от «селекция» в букве С до конца Я (файлы т–я не менялись с 2013-12-23)
    — без оформления, с дословными повторами и «???». По решению владельца импортируется
    как есть со статусом needs_review и пометкой draft_section (09-owner-decisions.md);
  - дословно повторённые строки не схлопываются, а помечаются exact_duplicate;
  - «???» в тексте — пропуск, помечается placeholder.

Запуск: python tools/phase0/parse_terminology.py
Результат: D:\\новая темка\\phase0\\parsed\\terminology\\<буква>.json и SUMMARY.md
"""

import datetime as dt
import re
import json
from collections import Counter
from pathlib import Path

import docx

from survey import extract_entries
from parse_rus_krt import parse_entry

ROOT = Path(r"D:\новая темка")
DOCX_DIR = ROOT / "phase0" / "docx" / "terminology-2014"
SRC_DIR = ROOT / "Сейран оджа АРХИВ" / "Ноутбук" / "рабочий стол" / "Сейран Усеинов" / "ТЕРМИНОЛОГИЧЕСКИЙ ОТ ДИЛЯВЕРА"
OLD_EDITION = DOCX_DIR.name == "terminology"     # 2013 г.: с «селекция» до конца Я — черновик
OUT = ROOT / "phase0" / "parsed" / "terminology"
DRAFT_FROM = ("с.docx", "селекция") if OLD_EDITION else (None, None)     # первая неоформленная статья
DRAFT_FILES = set("туфхцчшэюя") if OLD_EDITION else set()


def edition_date(name):
    src = SRC_DIR / (Path(name).stem + ".doc")
    return dt.date.fromtimestamp(src.stat().st_mtime).isoformat() if src.exists() else None


def split_plain_labels(p, known):
    """В черновой части пометка области не выделена курсивом: «зоол. тарантул».
    Отделяем её, только если она есть в списке пометок отредактированной части словаря."""
    for s in p["senses"]:
        if not s["translations"]:
            continue
        first = s["translations"][0]
        while True:
            m = re.match(r"^([а-яё]+)\.?,?\s+", first["text"])
            if not m or m.group(1) not in known:
                break
            s["labels"].append(m.group(1))
            first["text"] = first["text"][m.end():]
            first["stress_positions"] = []
            if "label_from_plain_text" not in p["parse_notes"]:
                p["parse_notes"].append("label_from_plain_text")


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    rows = []
    known_labels = set()                        # пометки областей из оформленной части (курсив)
    for f in sorted(DOCX_DIR.glob("*.docx"), key=lambda p: p.stem):
        _, entries, _ = extract_entries(docx.Document(str(f)))
        date = edition_date(f.name)
        parsed, in_draft = [], f.stem in DRAFT_FILES
        for i, e in enumerate(entries):
            p = parse_entry(e, i + 1, f.name, edition_date=date)
            if f.name == DRAFT_FROM[0] and p["headword"]["lemma"] == DRAFT_FROM[1]:
                in_draft = True
            if in_draft:
                p["parse_notes"].append("draft_section")
                p["parse_status"] = "needs_review"
                split_plain_labels(p, known_labels)
            else:
                known_labels.update(l.strip(" .,") for s in p["senses"] for l in s["labels"]
                                    if re.fullmatch(r"[а-яё]+\.?", l.strip(" ,")))
            if "??" in p["body_raw"]:
                p["parse_issues"].append("placeholder")
                p["parse_status"] = "needs_review"
            parsed.append(p)
        exact = Counter((p["headword_raw"], p["body_raw"]) for p in parsed)
        heads = Counter((p["headword"]["lemma"], p["headword"]["homonym"]) for p in parsed)
        for p in parsed:
            if exact[(p["headword_raw"], p["body_raw"])] > 1:
                p["parse_issues"].append("exact_duplicate")
            elif heads[(p["headword"]["lemma"], p["headword"]["homonym"])] > 1:
                p["parse_issues"].append("dup_headword")
            if p["parse_issues"]:
                p["parse_status"] = "needs_review"
        (OUT / (f.stem + ".json")).write_text(json.dumps(parsed, ensure_ascii=False, indent=1), encoding="utf-8")
        ok = sum(p["parse_status"] == "auto_parsed" for p in parsed)
        draft = sum("draft_section" in p["parse_notes"] for p in parsed)
        tr = sum(len(s["translations"]) for p in parsed for s in p["senses"])
        ex = sum(len(s["examples"]) for p in parsed for s in p["senses"])
        dom = Counter(l for p in parsed for s in p["senses"] for l in s["labels"])
        iss = Counter(i for p in parsed for i in p["parse_issues"])
        rows.append((f.name, date, len(parsed), ok, draft, tr, ex, dict(iss.most_common()), dom))
        print(f"{f.name} ({date}): {len(parsed)} статей, без замечаний {ok}, черновик {draft}, {dict(iss.most_common())}",
              flush=True)

    L = ["# Разбор терминологического словаря — сводка", "",
         "| Файл | Дата редакции | Статей | Без замечаний | Черновая часть | Переводов | Примеров | Замечания |",
         "|---|---|---:|---:|---:|---:|---:|---|"]
    domains = Counter()
    for n, d, tot, ok, dr, tr, ex, iss, dom in rows:
        domains.update(dom)
        L.append(f"| {n} | {d} | {tot} | {ok} | {dr} | {tr} | {ex} | " + ", ".join(f"{k} {v}" for k, v in iss.items()) + " |")
    L += ["", "## Пометки областей (первые 40)", "",
          ", ".join(f"`{k}` {v}" for k, v in domains.most_common(40))]
    (OUT / "SUMMARY.md").write_text("\n".join(L) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
