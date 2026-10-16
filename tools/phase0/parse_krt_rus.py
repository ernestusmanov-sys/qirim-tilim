"""Фаза 0: разбор крымскотатарско-русско-украинского словаря в структуру src.*.

Редакции (09-owner-decisions.md, 2026-10-16): основная — «КРУ Лемара в печать от Эрнеса»
(2017–2018, 34 файла по буквам). Предыдущая «КРУ Лемара в печать» (2017) разбирается целиком:
её статьи, заглавий которых нет в основной, загрузчик берёт со статусом needs_review («чего не
хватает — взять из предыдущей версии»). Редакция 2012 г. (3 части) разбирается для сверки.

Отличия от рус.-крт. (parse_rus_krt.py), проверены на всех трёх частях:
  жирный   — крымскотатарский текст: заглавие, примеры с «~», цель отсылки;
  обычный  — русский перевод; после « / » до конца сегмента — украинский перевод.
             Украинский в финальной версии не нужен (09-owner-decisions.md): отбрасывается,
             остаётся только в body_raw как часть исходника;
  индекс омонима — жирные цифры, вклеенные в заглавие: «аба2»;
  значения  — «1.» или (если «N.» в статье нет) «1)»;
  «(-чы)» в начале статьи — грамматическая справка (аффикс), не перевод;
  «(диал. X)» — диалектный крымскотатарский вариант заглавия;
  «(К.к. X)», «(X - И.Г.)» — вариант со ссылкой на внешний источник;
  «~» — заглавие целиком + аффикс (агглютинация): «авуч» + «~ынынъ» → «авучынынъ».

Запуск: python tools/phase0/parse_krt_rus.py
Результат: D:\\новая темка\\phase0\\parsed\\krt-rus\\<файл>.json и SUMMARY.md
"""

import json
import re
from collections import Counter
from pathlib import Path

import docx

from survey import extract_entries
from parse_rus_krt import (ACUTE, AUTHORITIES, fold_stress, parse_head, plain, split_commas,
                           split_depth0, split_phraseology, split_senses, stress_positions,
                           strip_acute, labels_of)

ROOT = Path(r"D:\новая темка")
DOCX = ROOT / "phase0" / "docx"
OUT = ROOT / "phase0" / "parsed" / "krt-rus"
# (папка конвертации, подпапка результата, какие файлы разбирать — None = все)
EDITIONS = [("krt-rus-ukr-2017", "2017", None),
            ("krt-rus-ukr-2017-prev", "2017-prev", None),
            ("krt-rus-ukr", "2012", None)]
FILES = {}          # «подпапка/имя .docx» → дата редакции (дата файла-оригинала), заполняется в main()

REF_LABELS = ("см", "ср", "отриц. от", "ант", "гл. имена от", "гл. имя от", "понуд. от", "страд. от",
              "возвр. от", "взаимн. от", "прич. от", "деепр. от", "то же", "диал., см", "уменьш. от")
AUTH_SUFFIX = re.compile(r"^(.*?)\s*[-–—]\s*(И\.\s?Г|Б\.\s?Ч|К\.\s?к)\.?\s*$")
AUTH_PREFIX = re.compile(r"^(И\.\s?Г|Б\.\s?Ч|К\.\s?к)\.?\s+(.+)$")
AUTHORITIES = dict(AUTHORITIES, **{"К.к.": "Codex Cumanicus"})
UKR_SEP = re.compile(r"\s/\s?|\s?/\s")


def authority(key):
    key = key.replace(" ", "") + "."
    return AUTHORITIES.get(key, key)


def head_digits_to_homonym(head_runs):
    """«[B:аба][B:2]» → индекс омонима: превращаем вклеенные цифры в надстрочные."""
    runs = list(head_runs)
    while runs and not runs[-1][0].strip():
        runs.pop()
    if runs and re.fullmatch(r"\s*\d{1,2}\s*", runs[-1][0]):
        runs[-1] = (runs[-1][0].strip(), runs[-1][1] + "^")
    elif runs:
        m = re.fullmatch(r"(.*?[^\d\s])(\d{1,2})\s*", runs[-1][0])
        if m:
            runs[-1:] = [(m.group(1), runs[-1][1]), (m.group(2), runs[-1][1] + "^")]
    return runs


SENSE_NO_TAIL = re.compile(r"^(.*?)(\s+\d{1,2}\.\s*)$", re.S)


def detach_sense_number(head_runs, body_runs):
    """В редакции 2017 г. номер первого значения иногда набран жирным и прилипает к заглавию:
    «[B:аба][B:1][B: 1.]» — это «аба¹, значение 1.», а не заглавие «аба1». Номер значения
    («пробел, цифры, точка» в конце жирного) переносим в начало тела статьи обычным текстом."""
    runs = list(head_runs)
    while runs and not runs[-1][0].strip():
        runs.pop()
    if len(runs) > 1 and re.fullmatch(r"\s*\d{1,2}\.\s*", runs[-1][0]):   # «[B:ав][B:1][ ][B:1.]»
        return runs[:-1], [(runs[-1][0].strip(), "")] + list(body_runs)
    if runs:
        m = SENSE_NO_TAIL.match(runs[-1][0])
        if m and (m.group(1).strip() or len(runs) > 1):
            runs[-1:] = [(m.group(1), runs[-1][1])] if m.group(1) else []
            return runs, [(m.group(2).lstrip(), "")] + list(body_runs)
    return head_runs, body_runs


def expand_tilde_kt(text, lemma):
    return re.sub(r"~", lemma, text)


UKR_WORD = re.compile(r"[\w'’]*(?:[іїєґІЇЄҐ]|[а-яё]i|i[а-яё])[\w'’]*")


def cut_ukrainian(s):
    """Русская часть сегмента: всё до « / ». Если разделителя в исходнике нет, режем
    по первому слову с украинскими буквами (і, ї, є, ґ или латинская i в кириллице)."""
    ru = UKR_SEP.split(s, maxsplit=1)[0]
    m = UKR_WORD.search(ru)
    if m:
        ru = ru[:m.start()]
    return ru


def labels_ru(spans):
    """Пометки для результата — только русская часть, в порядке labels_of, без отброшенных.

    labels_of из рус.-крт. берёт любой курсив, а здесь пометы бывают двуязычными:
    «звукоподр. шуму воды / звуконаслідування шуму води» одним курсивом или «межд. испуга… /
    вигук переляку…» двумя курсивами через « / » в обычном тексте. Курсив после « / » (вне скобок,
    не в жирном) — украинский, отбрасываем; « / » внутри курсива и слово с украинскими буквами
    режем так же, как переводы (cut_ukrainian). В украинском без особых букв («вигук переляку»)
    его выдаёт только позиция после « / ».

    Только для вывода: вырезание помет из текста перевода и распознавание отсылок «см.» идут
    по исходному labels_of, как раньше, — иначе очищенная помета, совпав с переводом, вырезала бы
    сам перевод.
    """
    out, depth, ukr = [], 0, False
    for t, k in spans:
        if "I" in k and "B" not in k and depth == 0 and t.strip(" ,;:"):
            lab = "" if ukr else cut_ukrainian(t).strip(" ,;:/")
            if lab:
                out.append(lab)
        for ch in t:
            depth = max(0, depth + (ch == "(") - (ch == ")"))
            if ch == "/" and depth == 0 and "B" not in k:
                ukr = True
    return out


def kt_variants(groups_text):
    """Скобка с крымскотатарскими вариантами заглавия: (диал. X, Y), (К.к. X), (X - И.Г.)."""
    g = groups_text.strip()
    m = AUTH_SUFFIX.match(g)
    if m:
        return [{"text": strip_acute(v).strip(" .;"), "attribution": authority(m.group(2))}
                for v in split_commas(m.group(1)) if v.strip()]
    m = AUTH_PREFIX.match(g)
    if m:
        return [{"text": strip_acute(v).strip(" .;"), "attribution": authority(m.group(1))}
                for v in split_commas(m.group(2)) if v.strip()]
    m = re.match(r"^(диал|обл)\.?,?\s*(.+)$", g)
    if m and not m.group(2).startswith("см"):
        return [{"text": strip_acute(v).strip(" .;"), "usage": "dialect"}
                for v in split_commas(m.group(2)) if v.strip()]
    return None


CLAUSE_START = {"как", "что", "чтобы", "когда", "если", "пока", "хотя", "будто", "словно", "чем", "где", "куда",
                "который", "которая", "которое", "которые", "а", "но", "да", "и", "или", "ли", "то", "так"}


def join_clause_tails(pieces):
    """Запятая внутри русской фразы — не граница перевода: «не успел рот раскрыть, как»,
    «открыть дверь, чтобы проветрить». Часть, начинающаяся с союза, приклеивается к предыдущей,
    если та — фраза из двух и более слов. Перечень однословных союзов («словно, будто») не трогаем."""
    out = []
    for p in pieces:
        first = re.sub(r"́", "", p.strip()).split(" ")[0].lower() if p.strip() else ""
        if out and first in CLAUSE_START and len(out[-1].split()) >= 2:
            out[-1] = out[-1].rstrip() + ", " + p.strip()
        else:
            out.append(p)
    return out


def ru_translations(spans):
    """Русские переводы сегмента без примера: варианты заглавия, пояснения, сами переводы."""
    labels = labels_of(spans)             # исходные — чтобы вырезать их из текста, как раньше
    raw = cut_ukrainian(plain(spans))
    variants, notes, out, depth, buf, main = [], [], [], 0, "", ""
    for ch in raw:
        if ch == "(":
            depth += 1
            if depth == 1:
                buf = ""
                continue
        if ch == ")" and depth:
            depth -= 1
            if depth == 0:
                v = kt_variants(buf)
                if v is not None:
                    variants += v
                elif buf.strip():
                    notes.append(strip_acute(buf.strip()))
                continue
        if depth:
            buf += ch
        else:
            main += ch
    for lab in labels:                    # пометки уже вынесены, из текста их убираем
        main = main.replace(lab, " ", 1)
    for piece in join_clause_tails(split_commas(main)):
        p = re.sub(r"\s+", " ", strip_acute(piece)).strip(" .;:,")
        while p.startswith(")") and p.count(")") > p.count("("):   # хвост скобки из примера
            p = p[1:].strip(" .;:,")
        if p and re.search(r"[а-яёА-ЯЁ]", p):
            out.append(p)
    return labels_ru(spans), out, variants, notes


def borrow_edge_parens(kt, before, after):
    """Скобка рядом с жирным примером часто набрана обычным шрифтом: «[B:… (или етер])… перевод»,
    «([B:меним) ишим ~]». Недостающую скобку забираем из соседнего текста (и убираем оттуда);
    непарную скобку на краю, которой рядом нет, отрезаем: «(то же: [B:гумфульдеп тюшмек)]»."""
    need = kt.count("(") - kt.count(")")
    if need > 0:
        m = re.match(r"^(?:\s*\)){1,%d}" % need, plain(after))
        if m:
            kt += ")" * m.group(0).count(")")
            after = cut_prefix(after, m.end())
    if kt.count(")") > kt.count("(") and plain(before).rstrip().endswith("("):
        kt = "(" + kt
    while kt.startswith(")") or (kt.endswith(")") and kt.count(")") > kt.count("(")):
        kt = (kt[1:] if kt.startswith(")") else kt[:-1]).strip(" ,;")
    while kt.endswith("(") or (kt.startswith("(") and kt.count("(") > kt.count(")")):
        kt = (kt[:-1] if kt.endswith("(") else kt[1:]).strip(" ,;")
    return kt, after


def cut_prefix(spans, n):
    out = []
    for t, k in spans:
        if n >= len(t):
            n -= len(t)
            continue
        out.append((t[n:], k))
        n = 0
    return out


def parse_segment(seg, lemma):
    labels = labels_of(seg)               # исходные — для распознавания отсылок «см.»
    bold = [(i, t) for i, (t, k) in enumerate(seg) if "B" in k and t.strip(" .,;")]
    lab = re.sub(r"\s+", " ", " ".join(labels)).strip(" .,")
    is_ref = bold and any(lab == r or lab.endswith(r) or lab.startswith(r + ".") for r in REF_LABELS)
    lab_idx = next((i for i, (t, k) in enumerate(seg) if "I" in k and "B" not in k and t.strip(" .,")), None)
    if is_ref and lab_idx is not None and bold[0][0] < lab_idx:
        # «~ оту см. авучоту»: пример, вместо перевода которого отсылка.
        kt_disp = re.sub(r"\s+", " ", "".join(t for t, k in seg[:lab_idx] if "B" in k or not t.strip())).strip(" ,;")
        target = re.sub(r"\s+", " ", strip_acute(" ".join(t for i, t in bold if i > lab_idx))).strip(" ,.;")
        return {"kind": "example", "kt_raw": strip_acute(kt_disp),
                "kt": strip_acute(expand_tilde_kt(kt_disp, lemma)),
                "kt_stress_positions": stress_positions(expand_tilde_kt(kt_disp, lemma)),
                "ru": [], "refs": [{"type": lab + ("" if lab.endswith((".", "от", "то же")) else "."), "target": target}]}
    if is_ref:
        target = strip_acute(" ".join(t for _, t in bold)).strip(" ,.;")
        target = re.sub(r"\s+", " ", target)
        return {"kind": "ref", "type": lab + ("" if lab.endswith((".", "от", "то же")) else "."), "target": target}
    if bold:
        first, last = bold[0][0], bold[-1][0]
        kt_raw = "".join(t for t, k in seg[first:last + 1] if "B" in k or not t.strip() or t.strip() in "()" or "или" in t)
        kt_disp = re.sub(r"\s+", " ", kt_raw).strip(" ,;")
        kt_disp, rest = borrow_edge_parens(kt_disp, seg[:first], seg[last + 1:])
        ex_labels, ru, variants, notes = ru_translations(rest)
        ex = {"kind": "example", "kt_raw": strip_acute(kt_disp),
              "kt": strip_acute(expand_tilde_kt(kt_disp, lemma)),
              "kt_stress_positions": stress_positions(expand_tilde_kt(kt_disp, lemma)),
              "ru": ru}
        clean = labels_ru(seg) + ex_labels   # в результат — без украинской части
        if clean:
            ex["labels"] = sorted(set(clean), key=clean.index)
        if variants:
            ex["kt_variants"] = variants
        if notes:
            ex["notes"] = notes
        return ex
    labels, ru, variants, notes = ru_translations(seg)
    # raw_labels — исходный курсив: по нему parse_entry решает, продолжение ли это перевода примера.
    # Очистка помет от украинского не должна менять разбор, только сами пометы.
    return {"kind": "translation", "labels": labels, "raw_labels": labels_of(seg), "ru": ru,
            "kt_variants": variants, "notes": notes}


def split_paren_senses(spans):
    """Если «N.» нет, значения нумеруются «N)» — переводим их в «N.» для общего разбиения."""
    text_ = plain(spans)
    if re.search(r"(?:^|[\s;])\d{1,2}\.\s", text_):
        return spans
    out = []
    for t, k in spans:
        out.append((re.sub(r"(^|[\s;])(\d{1,2})\)\s", r"\1\2. ", t), k))
    return out


AUTH_LABEL = re.compile(r"(И\.\s?Г|Б\.\s?Ч|К\.\s?к)\.?")


def move_attestations(sense):
    """«алтун — диал., К.к. золото»: К.к./И.Г./Б.Ч. среди пометок или как «(К.к.)» —
    это не пометка употребления, а свидетельство источника для самого заглавия в этом значении."""
    found, labels = [], []
    for lab in sense["labels"]:
        keys = AUTH_LABEL.findall(lab)
        rest = AUTH_LABEL.sub("", lab).strip(" .,")
        found += keys
        if rest:
            labels.append(rest)
    notes = []
    for n in sense["notes"]:
        if AUTH_LABEL.fullmatch(n.strip(" .")):
            found += AUTH_LABEL.findall(n)
        else:
            notes.append(n)
    sense["labels"], sense["notes"] = labels, notes
    if found:
        sense["attested_in"] = sorted({authority(k) for k in found})


def opens_ukrainian(seg):
    """В сегменте начался украинский перевод: « / » в обычном тексте вне скобок."""
    depth = 0
    for t, k in seg:
        for i, ch in enumerate(t):
            depth += (ch == "(") - (ch == ")")
            if ch == "/" and depth <= 0 and "B" not in k:
                return True
    return False


def ukrainian_continuation(seg):
    """Сегмент после « / … ;» — продолжение украинского перевода, если в нём нет жирного
    (пример, цель отсылки), своего « / » (новая пара «рус / укр») и пометы курсивом в начале."""
    if any("B" in k and t.strip(" .,;") for t, k in seg) or opens_ukrainian(seg):
        return False
    first = next(((t, k) for t, k in seg if t.strip()), None)
    if first is None or "I" in first[1]:
        return False
    text_ = plain(seg)
    if re.search(r"[ыэъё]", text_, re.I):      # в украинском этих букв нет: «нужный, необходимый»
        return False
    if re.match(r"\s*(?:\d{1,2}[.)]|[а-ги]\)|ср\.?\s|см\.?\s)", text_):   # «4) …», «б) …», «ср. …»
        return False
    return True


def parse_entry(e, ordinal, file_name):
    head_runs, body_in = detach_sense_number(e["head"], e["body"])
    head, body_runs, issues = parse_head(head_digits_to_homonym(head_runs), body_in)
    lemma = head["lemma"]
    body = fold_stress(body_runs)
    grammar = None
    m = re.match(r"^\s*\((-[^)]{1,30})\)\s*", plain(body))
    if m:                                     # «(-чы)» — аффикс, грамматическая справка
        grammar = m.group(1)
        cut, out = m.end(), []
        for t, k in body:
            if cut >= len(t):
                cut -= len(t)
                continue
            out.append((t[cut:], k))
            cut = 0
        body = out
    main, phrase = split_phraseology(body)
    senses = []
    for num, spans in split_senses(split_paren_senses(main)):
        sense = {"number": num, "labels": [], "translations": [], "kt_variants": [],
                 "examples": [], "refs": [], "notes": []}
        ukr_open = False
        for seg in split_depth0(spans, ";"):
            if ukr_open and ukrainian_continuation(seg):
                continue                      # «… / ворожий; той, що ненавидить» — украинский
            ukr_open = opens_ukrainian(seg)
            r = parse_segment(seg, lemma)
            if r["kind"] == "ref":
                sense["refs"].append({"type": r["type"], "target": r["target"]})
            elif r["kind"] == "example":
                sense["examples"].append({k: v for k, v in r.items() if k != "kind"})
            elif sense["examples"] and r["ru"] and not r["raw_labels"]:
                sense["examples"][-1]["ru"] += r["ru"]   # «; ладонь» — продолжение перевода примера
            else:
                if not sense["translations"] and not sense["examples"]:
                    sense["labels"] += r["labels"]
                sense["translations"] += r["ru"]
                sense["kt_variants"] += r["kt_variants"]
                sense["notes"] += r["notes"]
        move_attestations(sense)
        senses.append(sense)
    phraseology = []
    ukr_open = False
    for seg in split_depth0(phrase, ";"):
        if ukr_open and ukrainian_continuation(seg):
            continue
        ukr_open = opens_ukrainian(seg)
        r = parse_segment(seg, lemma)
        if r["kind"] == "example":
            phraseology.append({k: v for k, v in r.items() if k != "kind"})
        elif r["kind"] == "ref" and phraseology:
            phraseology[-1].setdefault("refs", []).append({"type": r["type"], "target": r["target"]})
        elif phraseology and r["ru"]:
            phraseology[-1]["ru"] += r["ru"]
        elif UKR_WORD.search(plain(seg)):
            pass                              # сегмент целиком из украинского перевода — отбрасываем
        else:
            issues.append("phraseology_segment_without_kt")

    notes = []
    if "no_stress" in issues:
        issues.remove("no_stress")
        notes.append("headword_without_stress")
    if not any(s["translations"] or s["refs"] or s["examples"] for s in senses) and not phraseology:
        issues.append("no_translation")
    if re.search(r"\d", lemma or ""):        # номер омонима или значения не отделился от заглавия
        issues.append("headword_has_digits")
    full = plain(e["head"]) + plain(e["body"])
    if full.count("(") != full.count(")"):
        issues.append("unbalanced_parens")
    if re.search(r"[а-яё][a-hj-z]|[a-hj-z][а-яё]", full, re.I):   # латинская i в украинской части не в счёт
        issues.append("mixed_script")
    head["grammar_raw"] = grammar
    return {
        "ordinal": ordinal, "source_file": file_name, "edition_date": FILES[file_name],
        "location": e["where"],
        "headword_raw": strip_acute(plain(e["head"])).strip(),
        "body_raw": strip_acute(plain(e["body"])).strip(),
        "headword_spans": [{"text": t, "kind": k} for t, k in e["head"]],
        "body_spans": [{"text": t, "kind": k} for t, k in e["body"]],
        "headword": head, "senses": senses, "phraseology": phraseology,
        "parse_status": "needs_review" if issues else "auto_parsed",
        "parse_issues": issues, "parse_notes": notes, "review_status": "imported",
    }


def edition_files():
    """(путь .docx, подпапка результата) по отчёту конвертации; дата редакции — дата оригинала."""
    import datetime
    report = json.loads((DOCX / "conversion-report.json").read_text(encoding="utf-8"))
    out = []
    for group, sub, only in EDITIONS:
        for item in report:
            p = Path(item["docx"])
            if item["group"] == group and (only is None or p.name in only):
                FILES[f"{sub}/{p.name}"] = datetime.date.fromtimestamp(Path(item["source"]).stat().st_mtime).isoformat()
                out.append((p, sub))
    return out


def main():
    rows = []
    for path, sub in edition_files():
        name = f"{sub}/{path.name}"
        (OUT / sub).mkdir(parents=True, exist_ok=True)
        _, entries, _ = extract_entries(docx.Document(path))
        parsed = [parse_entry(e, i + 1, name) for i, e in enumerate(entries)]
        seen = Counter((p["headword"]["lemma"], p["headword"]["homonym"]) for p in parsed)
        for p in parsed:
            if seen[(p["headword"]["lemma"], p["headword"]["homonym"])] > 1:
                p["parse_issues"].append("dup_headword")
                p["parse_status"] = "needs_review"
        (OUT / sub / (path.stem + ".json")).write_text(json.dumps(parsed, ensure_ascii=False, indent=1),
                                                       encoding="utf-8")
        ok = sum(p["parse_status"] == "auto_parsed" for p in parsed)
        c = lambda f: sum(f(p) for p in parsed)
        rows.append((name, len(parsed), ok,
                     c(lambda p: "headword_without_stress" in p["parse_notes"]),
                     c(lambda p: sum(len(s["translations"]) for s in p["senses"])),
                     c(lambda p: sum(len(s["examples"]) for s in p["senses"])),
                     c(lambda p: sum(len(s["refs"]) for s in p["senses"])),
                     c(lambda p: len(p["phraseology"])),
                     c(lambda p: sum(1 for s in p["senses"] for v in s["kt_variants"] if v.get("usage") == "dialect")),
                     c(lambda p: sum(1 for s in p["senses"] for v in s["kt_variants"] if "attribution" in v)),
                     dict(Counter(i for p in parsed for i in p["parse_issues"]).most_common())))
        print(f"{name}: {len(parsed)} статей, без замечаний {ok}, {rows[-1][-1]}", flush=True)
    L = ["# Разбор крт.-рус.-укр. словаря — сводка", "",
         "| Файл | Статей | Без замечаний | Заглавий без ударения | Русских переводов | Примеров | Отсылок | Фразеологизмов | Диал. вариантов | Вариантов И.Г./Б.Ч./К.к. | Замечания |",
         "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|"]
    for n, tot, ok, uns, tr, ex, ref, ph, dia, att, iss in rows:
        L.append(f"| {n} | {tot} | {ok} ({ok / max(tot, 1):.1%}) | {uns} | {tr} | {ex} | {ref} | {ph} | {dia} | {att} | "
                 + ", ".join(f"{k} {v}" for k, v in iss.items()) + " |")
    (OUT / "SUMMARY.md").write_text("\n".join(L) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
