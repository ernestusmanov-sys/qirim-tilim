"""Разбор орфоэпического словаря (С. М. Усеинов, Д. С. Усеинов, 2013–2014) в структуру src.*.

Источник (решение владельца 2026-10-16, 16-archive-rescan.md): самая поздняя редакция —
`Компьютер\\раб стол\\От Дилявера  - всё вычитано\\орфоэп_разбивка\\` (2014): 28 частей и «Вступление».
Каждая часть — таблица из трёх колонок:
  1 — слово (жирным) с пояснением в скобках: «ачыкъ (~гъы) (1. открытый, …; 2. …)»; ударная гласная —
      жирным курсивом; в русском пояснении ударение — курсивом (не переносится);
  2 — произношение по слогам: «[ а - чыӄ ]» (особые знаки: ӄ, ғ, ɵ, ў, смягчение «кь»); ударная —
      жирным курсивом надстрочно;
  3 — запись латиницей: «açıq»; ударная — жирным курсивом.
Ничего не исправляется: сомнительное получает parse_issues и parse_status = needs_review.

Запуск: python tools/phase0/parse_orthoepic.py
Результат: D:\\новая темка\\phase0\\parsed\\orthoepic\\<часть>.json, front-matter.json и SUMMARY.md
"""

import datetime
import json
import re
from collections import Counter
from pathlib import Path

import docx

from parse_rus_krt import ACUTE, stress_positions, strip_acute
from survey import run_kind

ROOT = Path(r"D:\новая темка")
DOCX = ROOT / "phase0" / "docx" / "orthoepic"
SRC = ROOT / "Сейран оджа АРХИВ" / "Компьютер" / "раб стол" / "От Дилявера  - всё вычитано" / "орфоэп_разбивка"
OUT = ROOT / "phase0" / "parsed" / "orthoepic"
VOWELS = set("аеёиоуыэюяАЕЁИОУЫЭЮЯaeıioöuüâAEIİOÖUÜÂ")
LATIN_VOWELS = set("aeıioöuüâAEIİOÖUÜÂ")


def cell_runs(cell):
    out = []
    for n, p in enumerate(cell.paragraphs):
        if n and out:
            out.append(("\n", ""))
        out += [(r.text, run_kind(r)) for r in p.runs if r.text]
    return out


def stressed(runs, vowels=VOWELS):
    """Текст со знаком ударения (U+0301) после ударной гласной: она набрана жирным курсивом
    (в транскрипции — ещё и надстрочно), остальное слово — просто жирным."""
    out = []
    for t, k in runs:
        for ch in t:
            out.append(ch + (ACUTE if "B" in k and "I" in k and ch in vowels else ""))
    return re.sub(r"\s+", " ", "".join(out)).strip()


def split_head(text):
    """«ачыкъ (~гъы) (1. открытый; 2. …)» → заглавие, формы («~гъы»), пояснение."""
    text = re.sub(r"\s+", " ", text).strip()
    m = re.match(r"^([^()]+?)\s*(\(.*)?$", text)
    head, rest = (m.group(1).strip(), m.group(2) or "") if m else (text, "")
    groups, depth, buf = [], 0, ""
    for ch in rest:
        if ch == "(":
            depth += 1
            if depth == 1:
                buf = ""
                continue
        elif ch == ")":
            depth -= 1
            if depth == 0:
                groups.append(buf.strip())
                continue
        if depth >= 1:
            buf += ch
    forms = [g for g in groups if g.startswith(("~", "-"))]
    gloss = [g for g in groups if g not in forms]
    return head, forms, "; ".join(gloss), depth == 0


def parse_row(row, ordinal, file_name, where):
    cells = row.cells
    issues = []
    head_text = stressed(cell_runs(cells[0]))
    head_s, forms, gloss, balanced = split_head(head_text)
    gloss = strip_acute(gloss)                     # курсивные гласные пояснения — русское ударение, не наше
    forms = [strip_acute(f) for f in forms]
    head, head_stress = strip_acute(head_s), stress_positions(head_s)
    tr = stressed(cell_runs(cells[1])) if len(cells) > 1 else ""
    lat_s = stressed(cell_runs(cells[2]), LATIN_VOWELS) if len(cells) > 2 else ""
    lat_text, lat_stress = strip_acute(lat_s), stress_positions(lat_s)
    m = re.match(r"^\[\s*(.*?)\s*\]$", tr)
    if not m:
        issues.append("no_transcription")
    elif not m.group(1):
        issues.append("empty_transcription")
    if not lat_text.strip():
        issues.append("no_latin")
    if not head_stress:
        issues.append("no_stress")
    if not balanced:
        issues.append("unbalanced_parens")
    if not re.fullmatch(r"[а-яёъьА-ЯЁ\- ’'!]+", head):
        issues.append("headword_unexpected_chars")
    notes = []
    if "no_stress" in issues:                  # ударение в словаре размечено не у всех слов — не ошибка разбора
        issues.remove("no_stress")
        notes.append("headword_without_stress")
    return {
        "ordinal": ordinal, "source_file": file_name, "location": where,
        "headword_raw": strip_acute(head_text), "headword": {"lemma": head, "display": head_s, "stress_positions": head_stress},
        "forms_raw": forms, "gloss_ru": gloss,
        "transcription": strip_acute(m.group(1)) if m else strip_acute(tr), "transcription_stressed": m.group(1) if m else tr,
        "latin": lat_text, "latin_stressed": lat_s, "latin_stress_positions": lat_stress,
        "parse_status": "needs_review" if issues else "auto_parsed", "parse_issues": issues, "parse_notes": notes,
        "review_status": "imported",
    }


def edition_date(name):
    src = SRC / (Path(name).stem + ".doc")
    return datetime.date.fromtimestamp(src.stat().st_mtime).isoformat() if src.exists() else None


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    rows, total = [], Counter()
    for f in sorted(DOCX.glob("орфоэп_*.docx")):
        d = docx.Document(str(f))
        entries = []
        for ti, t in enumerate(d.tables):
            for ri, r in enumerate(t.rows):
                if not "".join(c.text for c in r.cells).strip():
                    continue
                e = parse_row(r, len(entries) + 1, f.name, f"таблица {ti + 1}, строка {ri + 1}")
                e["edition_date"] = edition_date(f.name)
                entries.append(e)
        seen = Counter(e["headword"]["lemma"] for e in entries)
        for e in entries:
            if seen[e["headword"]["lemma"]] > 1:
                e["parse_issues"].append("dup_headword")
                e["parse_status"] = "needs_review"
        (OUT / (f.stem + ".json")).write_text(json.dumps(entries, ensure_ascii=False, indent=1), encoding="utf-8")
        st = Counter(e["parse_status"] for e in entries)
        iss = Counter(i for e in entries for i in e["parse_issues"])
        total.update(st)
        rows.append((f.name, len(entries), st["auto_parsed"], sum("headword_without_stress" in e["parse_notes"] for e in entries),
                     dict(iss.most_common())))
        print(f"{f.name}: {len(entries)} статей, без замечаний {st['auto_parsed']}, {dict(iss.most_common())}", flush=True)
    # Вступление: правила произношения и таблицы форм — одна запись «front_matter» на абзац-блок.
    intro = DOCX / "Вступление.docx"
    blocks = []
    if intro.exists():
        d = docx.Document(str(intro))
        texts = [p.text.strip() for p in d.paragraphs if p.text.strip()]
        for t in d.tables:
            for r in t.rows:
                texts.append(" | ".join(c.text.strip() for c in r.cells))
        blocks = [{"location": f"абзац {i + 1}", "text": t} for i, t in enumerate(texts)]
    (OUT / "front-matter.json").write_text(json.dumps(blocks, ensure_ascii=False, indent=1), encoding="utf-8")
    L = ["# Разбор орфоэпического словаря — сводка", "",
         f"Всего статей: {sum(r[1] for r in rows)}, без замечаний: {total['auto_parsed']}. Вступление: {len(blocks)} абзацев.", "",
         "| Файл | Статей | Без замечаний | Без ударения | Замечания |", "|---|---:|---:|---:|---|"]
    for n, tot, ok, uns, iss in rows:
        L.append(f"| {n} | {tot} | {ok} | {uns} | " + ", ".join(f"{k} {v}" for k, v in iss.items()) + " |")
    (OUT / "SUMMARY.md").write_text("\n".join(L) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
