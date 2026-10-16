"""Разбор тематического словаря «Мевзулар боюнджа русча-къырымтатарджа окъув лугъаты»
(С. М. Усеинов, Э. У. Бекиров, 2010–2011) в структуру src.* — ту же, что у рус.-крт. словаря.

Источник (решение владельца 2026-10-16, 16-archive-rescan.md): последний вариант —
`…\\из диска С\\Тематич сл посл вар\\Cловарь\\` (49 тем, по файлу на тему). Разметка:
  первый абзац файла       — название темы (жирным);
  абзац без отступа        — статья: русское слово жирным, « – », крымскотатарские переводы обычным;
  абзац с отступом         — пример к статье выше: «моя бабушка – (меним) битам (или къартанам)»;
  курсив в скобках          — «или», «диал.» и пояснения; курсивная гласная в русском — ударение.
Крымскотатарская часть разбирается теми же правилами, что в рус.-крт. словаре (kt_candidates).

Запуск: python tools/phase0/parse_thematic.py
Результат: D:\\новая темка\\phase0\\parsed\\thematic\\<тема>.json и SUMMARY.md
"""

import datetime
import json
import re
from collections import Counter
from pathlib import Path

import docx

from parse_rus_krt import fold_stress, kt_candidates, plain, split_depth0, stress_positions, strip_acute
from survey import run_kind

ROOT = Path(r"D:\новая темка")
DOCX = ROOT / "phase0" / "docx" / "thematic"
SRC = (ROOT / "Сейран оджа АРХИВ" / "Компьютер" / "Мои документы" / "Все документы со старого компьютера"
       / "из диска С" / "Тематич сл посл вар" / "Cловарь")
OUT = ROOT / "phase0" / "parsed" / "thematic"
DASH = re.compile(r"\s+[–—-]\s*|\s*[–—]\s+")


def split_pair(runs):
    """Руны абзаца → (русская часть, крымскотатарская часть) по первому тире вне скобок."""
    text, depth, pos = plain(runs), 0, None
    for m in DASH.finditer(text):
        depth = text[:m.start()].count("(") - text[:m.start()].count(")")
        if depth == 0:
            pos = m
            break
    if pos is None:
        return None, None
    cut_a, cut_b, out_a, out_b, i = pos.start(), pos.end(), [], [], 0
    for t, k in runs:
        for ch in t:
            if i < cut_a:
                out_a.append((ch, k))
            elif i >= cut_b:
                out_b.append((ch, k))
            i += 1
    join = lambda xs: [(c, k) for c, k in xs]
    return join(out_a), join(out_b)


def merge(chars):
    out = []
    for c, k in chars:
        if out and out[-1][1] == k:
            out[-1] = (out[-1][0] + c, k)
        else:
            out.append((c, k))
    return out


def kt_parts(kt_runs):
    """Кандидаты из крымскотатарской части: «агъа; къардаш» — через «;» и через «,» (kt_candidates)."""
    cands, notes = [], []
    for part in split_depth0(kt_runs, ";"):
        c, n, _ = kt_candidates(part)
        cands += c
        notes += n
    return cands, notes


def ru_text(runs):
    s = plain(fold_stress(merge(runs)))
    return re.sub(r"\s+", " ", s).strip(" ,;:")


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    entries, per_topic = [], Counter()
    for f in sorted(DOCX.glob("*.docx")):
        d = docx.Document(str(f))
        paras = [p for p in d.paragraphs if p.text.strip()]
        if not paras:
            continue
        if "словарь" in paras[0].text.lower() and len(paras) > 1:   # титул книги перед названием темы
            paras = paras[1:]
        topic = re.sub(r"\s+", " ", paras[0].text).strip()
        src = SRC / (f.stem + ".doc")
        date = datetime.date.fromtimestamp(src.stat().st_mtime).isoformat() if src.exists() else None
        cur = None
        for n, p in enumerate(paras[1:], 2):
            runs = [(r.text, run_kind(r).replace("^", "")) for r in p.runs if r.text]
            indented = p.text[:1].isspace() or bool(p.paragraph_format.left_indent)
            ru, kt = split_pair(runs)
            where = f"{f.name}, абзац {n}"
            if ru is None:                                   # строка без тире: заголовок подтемы или пояснение
                if cur is not None:
                    cur["notes_raw"].append(p.text.strip())
                continue
            ru_s, kt_runs = ru_text(ru), merge(kt)
            if indented and cur is not None:
                cands = kt_parts(kt_runs)[0]
                cur["senses"][0]["examples"].append({
                    "ru": strip_acute(ru_s), "ru_stressed": ru_s, "kt_raw": strip_acute(plain(kt_runs)).strip(),
                    "kt_candidates": cands})
                continue
            cands, notes = kt_parts(kt_runs)
            m = re.match(r"^(.*?)\s*\(([^()]*)\)\s*$", ru_s)          # «бабушка (мать одного из родителей)»
            head_s, gloss = (m.group(1), m.group(2)) if m else (ru_s, None)
            issues = []
            if not cands:
                issues.append("no_translation")
            full = plain(runs)
            if full.count("(") != full.count(")"):
                issues.append("unbalanced_parens")
            if re.search(r"[А-ЯЁ]{3,}\s+[А-ЯЁ]{3,}", plain(kt_runs)):   # «ЭТО УЖЕ БЫЛО…» — пометка составителя
                issues.append("editor_note_in_text")
            cur = {
                "ordinal": len(entries) + 1, "source_file": f.name, "edition_date": date, "location": where,
                "section": topic, "headword_raw": strip_acute(ru_s), "body_raw": strip_acute(plain(kt_runs)).strip(),
                "headword_spans": [{"text": t, "kind": k} for t, k in merge(ru)],
                "body_spans": [{"text": t, "kind": k} for t, k in kt_runs],
                "headword": {"lemma": strip_acute(head_s), "homonym": None, "stress_positions": stress_positions(head_s)},
                "senses": [{"number": None, "labels": [gloss] if gloss else [], "translations": cands, "examples": [],
                            "refs": [], "notes": notes, "kt_text_raw": [strip_acute(plain(kt_runs)).strip()]}],
                "phraseology": [], "notes_raw": [], "parse_issues": issues,
                "parse_status": "needs_review" if issues else "auto_parsed", "parse_notes": [], "review_status": "imported",
            }
            entries.append(cur)
            per_topic[topic] += 1
    for e in entries:
        if e["notes_raw"]:
            e["senses"][0]["notes"] += e["notes_raw"]
        del e["notes_raw"]
    by_file = {}
    for e in entries:
        by_file.setdefault(e["source_file"], []).append(e)
    for name, es in by_file.items():                       # по файлу на тему — как файлы источника
        (OUT / (Path(name).stem + ".json")).write_text(json.dumps(es, ensure_ascii=False, indent=1), encoding="utf-8")
    st = Counter(e["parse_status"] for e in entries)
    iss = Counter(i for e in entries for i in e["parse_issues"])
    ex = sum(len(e["senses"][0]["examples"]) for e in entries)
    L = ["# Разбор тематического словаря — сводка", "",
         f"Тем: {len(per_topic)}, статей: {len(entries)}, без замечаний: {st['auto_parsed']}, примеров: {ex}.",
         f"Замечания: {dict(iss.most_common())}.", "", "| Тема | Статей |", "|---|---:|"]
    L += [f"| {t} | {n} |" for t, n in per_topic.most_common()]
    (OUT / "SUMMARY.md").write_text("\n".join(L) + "\n", encoding="utf-8")
    print(f"тем {len(per_topic)}, статей {len(entries)}, без замечаний {st['auto_parsed']}, примеров {ex}, {dict(iss)}")


if __name__ == "__main__":
    main()
