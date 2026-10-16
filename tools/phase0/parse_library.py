"""Разбор материалов библиотеки, добавленных по решению владельца 2026-10-16 («самоучитель и
остальное тоже берём в проект»; 16-archive-rescan.md, раздел 2): пособия и самоучители С. М. Усеинова,
стихи, сказки и тексты Сейрана оджи. Это библиотека, а не готовые уроки (решение 7 этапа 4): текст
делится на разделы и хранится как есть, крымскотатарский текст не размечается и не исправляется.

Раздел — от заголовка до заголовка. Заголовок: абзац целиком жирным или заглавными (до 120 знаков),
либо «N-й урок», «Урок N», «N-нджи дерс».

Запуск: python tools/phase0/parse_library.py
Результат: D:\\новая темка\\phase0\\parsed\\library\\<файл>.json и SUMMARY.md
"""

import datetime
import json
import re
from pathlib import Path

from parse_lessons import paragraphs

ROOT = Path(r"D:\новая темка")
DOCX = ROOT / "phase0" / "docx" / "library-new"
OUT = ROOT / "phase0" / "parsed" / "library"

# имя .docx → (вид материала, название книги)
BOOKS = {
    "Самоучителькрт. языка-2.docx": ("textbook", "Самоучитель крымскотатарского (крымского) языка (2014)"),
    "Самоучитель,75 ур..docx": ("textbook", "75 уроков крымскотатарского языка (2009)"),
    "Пособие для не влад.docx": ("textbook", "Пособие для не владеющих крымскотатарским языком (2008)"),
    "Пособие для слабо влад.docx": ("textbook", "Пособие для слабо владеющих крымскотатарским языком (2008)"),
    "программа для не влад.docx": ("textbook", "Программа для не владеющих языком (2008)"),
    "программа для слабо влад.docx": ("textbook", "Программа для слабо владеющих языком (2008)"),
    "с1 по 24 урок.docx": ("textbook", "Изучайте крымскотатарский язык: уроки 1–24 (2003)"),
    "с 25 по 40 урок.docx": ("textbook", "Изучайте крымскотатарский язык: уроки 25–40 (2003)"),
    "Бала. шиирлер-1.docx": ("reading", "Бала шиирлери, 1 (2015)"),
    "Бала. шиирлер - 2.docx": ("reading", "Бала шиирлери, 2 (2015)"),
    "Бала шиирлери - 3.docx": ("reading", "Бала шиирлери, 3 (2015)"),
    "Балаларгъа шиирлер.docx": ("reading", "Балаларгъа шиирлер (2015)"),
    "Ресимли  элифбе.docx": ("reading", "Ресимли элифбе (2011)"),
    "Масаллар.docx": ("reading", "Масаллар (2012)"),
    "Сейран Усеинов Хайырлавлар.docx": ("reading", "Хайырлавлар китабы (2011)"),
    "Табиат - звери (2).docx": ("reading", "Табиат — звери (2017)"),
    "Чивиль чипчелер.docx": ("reading", "Чивиль-чивиль чипчелер (2011)"),
}
# Ранние редакции тех же книг — только для сверки, не разбираются: «Бала шиирлер» 1 и 2 — текст тот же,
# что в «- 3» (2015-04-16, отличие в 2 знака); «75 уроков» (2009) переработан в самоучитель 2014 г. (77 тем).
EARLIER = {"Бала. шиирлер-1.docx", "Бала. шиирлер - 2.docx", "Самоучитель,75 ур..docx"}
LESSON = re.compile(r"^\s*(\d{1,3}\s*-?\s*(й|ый|ий|ой|инджи|нджи|юнджи|ынджы|унджы|нджы)?\s*(урок|дерс)|урок\s+\d{1,3}|ДЕРС\s+\d)", re.I)


def is_heading(p):
    t = p["text"].strip()
    if not t or len(t) > 120:
        return False
    if LESSON.match(t):
        return True
    letters = [c for c in t if c.isalpha()]
    if len(letters) < 3 or re.search(r"[.…]{3,}\s*\d*$", t):     # строка оглавления — не заголовок
        return False
    bold = all("B" in k for x, k in p["runs"] if x.strip())
    upper = sum(c.isupper() for c in letters) / len(letters) > 0.8
    return bold or upper


def source_date(path):
    report = json.loads((ROOT / "phase0" / "docx" / "conversion-report.json").read_text(encoding="utf-8"))
    for x in report:
        if Path(x["docx"]) == path:
            return datetime.date.fromtimestamp(Path(x["source"]).stat().st_mtime).isoformat()
    return None


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    L = ["# Материалы библиотеки — сводка разбора", "", "| Книга | Вид | Разделов | Абзацев |", "|---|---|---:|---:|"]
    for f in sorted(DOCX.rglob("*.docx")):
        if f.name in EARLIER:
            (OUT / (f.stem + ".json")).unlink(missing_ok=True)
            continue
        kind, book = BOOKS.get(f.name, ("reading", f.stem))
        date = source_date(f)
        sections, sec = [], None
        for p in paragraphs(f):
            t = re.sub(r"\s+", " ", p["text"]).strip()
            if not t:
                continue
            if is_heading(p):
                if sec is not None and not sec["text"]:
                    sec["title"] = (sec["title"] + " " + t).strip()[:300]
                    continue
                sec = {"title": t[:300], "location": f"абзац {p['n']}", "text": []}
                sections.append(sec)
                continue
            if sec is None:
                sec = {"title": "", "location": f"абзац {p['n']}", "text": []}
                sections.append(sec)
            sec["text"].append(t)
        out = [{"ordinal": i + 1, "kind": kind, "book": book, "source_file": f.name, "edition_date": date,
                "title": s["title"], "location": s["location"], "text": s["text"], "type": "text"}
               for i, s in enumerate(x for x in sections if x["text"])]
        (OUT / (f.stem + ".json")).write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
        L.append(f"| {book} | {kind} | {len(out)} | {sum(len(s['text']) for s in out)} |")
        print(f"{f.name}: {kind}, разделов {len(out)}", flush=True)
    (OUT / "SUMMARY.md").write_text("\n".join(L) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
