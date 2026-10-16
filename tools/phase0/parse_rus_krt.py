"""Фаза 0: разбор русско-крымскотатарского словаря в структуру src.* (01-schema.sql).

Источники — редакции, выбранные владельцем по дате (09-owner-decisions.md).
На каждую статью выдаётся запись по образцу src.source_entries → src.entry_senses →
src.lexeme_candidates. Ничего не исправляется: сомнительное получает parse_issues и
parse_status = needs_review. Все записи — кандидаты для редактора, не утверждённые данные.

Правила разметки (проверены на А–Д 2014 и К–Я 2008, см. 10-phase0-findings.md; редакция 2015–2018 —
основная с 2026-10-16):
  жирный                       — русский текст: заглавие, пример, цель отсылки;
  курсив                       — пометка (вне скобок) или пояснение (в скобках);
  обычный                      — крымскотатарский текст;
  одна курсивная гласная,
  вклеенная в слово             — ударение (в заглавии жирный курсив, в тексте часто просто курсив);
  надстрочные цифры / I, II    — индекс омонима;
  «1.», «2.»                   — номер значения;
  <>                           — начало фразеологии;
  ~                            — подстановка заглавия (с «/» в заглавии — подстановка основы);
  (… - И.Г.) / (… - Б.Ч.)       — вариант со ссылкой на словарь Гаспринского / Чобанзаде.

Запуск: python tools/phase0/parse_rus_krt.py [буква-файл ...]
Результат: D:\\новая темка\\phase0\\parsed\\rus-krt\\<файл>.json и SUMMARY.md
"""

import json
import re
import sys
from collections import Counter
from pathlib import Path

import docx

from survey import extract_entries

ROOT = Path(r"D:\новая темка")
DOCX_ROOT = ROOT / "phase0" / "docx"
OUT = ROOT / "phase0" / "parsed" / "rus-krt" / "2015"

# Основная редакция с 2026-10-16 (09-owner-decisions.md): 2015–2018 — «Рус.-крт.св 3тома» и для З, И, К —
# «Рус.-кр сл. перераб» (там они новее). (папка конвертации, имя .docx); дата редакции — дата оригинала.
PRIMARY = [("rus-krt-2015", n) for n in (
    "А.docx", "Б.docx", "В.docx", "Г.docx", "Д.docx", "Е е Ё ё.docx", "Ж ж.docx", "Л л.docx", "М м.docx", "Н н.docx",
    "О о.docx", "П п.docx", "Р р.docx", "С с.docx", "Т т.docx", "У у.docx", "Ф ф.docx", "Х х.docx", "Ц ц.docx",
    "Ч ч.docx", "Ш ш.docx", "Щ щ.docx", "Э э.docx", "Ю ю.docx", "Я я.docx")] + [
    ("rus-krt-2015-perer", n) for n in ("Зз - в печать.docx", "И и Й й.docx", "К к.docx")]
EDITIONS = {}       # имя .docx → дата редакции, заполняется в main() по отчёту конвертации

ACUTE = "\u0301"
VOWELS = set("аеёиоуыэюяАЕЁИОУЫЭЮЯ")
ROMAN = re.compile(r"^(?:I{1,3}|IV|V|VI{1,3}|IX|X)$")
SUPERSCRIPT_DIGITS = str.maketrans("¹²³⁴⁵⁶⁷⁸⁹⁰", "1234567890")
SENSE_NUM = re.compile(r"^\s*(\d{1,2})\.\s*$")
AUTHORITIES = {"И.Г.": "Исмаил Гаспринский", "Б.Ч.": "Бекир Чобанзаде"}
AUTH_RE = re.compile(r"^(.*?)\s*[-–—]\s*(И\.\s?Г|Б\.\s?Ч)\.?\s*$")
# Пометки, после которых жирным идёт цель отсылки на другую статью.
REF_LABELS = ("см.", "то же, что", "страд. от", "по гл.", "несов. к", "сов. к", "ср.",
              "уменьш. от", "увелич. от", "ласк. от", "мн. от", "жен. к", "прич. от")
DIALECT_LABELS = ("диал", "обл")
ARCHAIC_LABELS = ("уст",)


# ---------- 1. Нормализация рунов: ударения внутрь текста, слияние соседей ----------

def fold_stress(runs):
    """Однобуквенная курсивная гласная, вклеенная в слово, — это ударение.
    Превращаем её в «гласная + U+0301» с оформлением соседнего текста."""
    out = []
    for i, (t, k) in enumerate(runs):
        prev = runs[i - 1][0] if i else ""
        nxt = runs[i + 1][0] if i + 1 < len(runs) else ""
        glued = prev[-1:].isalpha() or prev[-1:] == "/" or nxt[:1].isalpha()   # «бед/а» — после «/» тоже
        if len(t) == 1 and t in VOWELS and "I" in k and glued:
            if "B" in k:
                kind = "B"
            else:
                kind = runs[i - 1][1] if prev[-1:].isalpha() or prev[-1:] == "/" else runs[i + 1][1]
                kind = kind.replace("I", "") if "B" not in kind else "B"
            out.append((t + ACUTE, kind.replace("^", "")))
        else:
            out.append((t, k))
    merged = []
    for t, k in out:
        if merged and merged[-1][1] == k:
            merged[-1] = (merged[-1][0] + t, k)
        else:
            merged.append((t, k))
    return merged


def strip_acute(s):
    return s.replace(ACUTE, "")


def stress_positions(s):
    """Позиции ударных гласных в строке без знаков ударения."""
    pos, n = [], 0
    for ch in s:
        if ch == ACUTE:
            pos.append(n - 1)
        else:
            n += 1
    return pos


def plain(spans):
    return "".join(t for t, _ in spans)


# ---------- 2. Заглавие ----------

def parse_head(head_runs, body_runs):
    """Отделяет от заглавия индекс омонима и номер первого значения, если они попали в жирное."""
    head = fold_stress(head_runs)
    issues = []
    homonym = None
    sup = "".join(t for t, k in head if "^" in k).strip()
    if sup:
        homonym = sup.translate(SUPERSCRIPT_DIGITS)
        head = [(t, k) for t, k in head if "^" not in k]
    text_ = plain(head)
    moved = ""
    m = re.search(r"\s(\d{1,2}\.)\s*$", text_)
    if m:                                    # «бережливость 1.» — номер значения в заглавии
        moved = m.group(1)
        text_ = text_[:m.start()]
    tokens = text_.split()
    while tokens and ROMAN.match(strip_acute(tokens[-1]).strip(".,")):
        roman = strip_acute(tokens.pop()).strip(".,")
        homonym = homonym or roman
    text_ = " ".join(tokens)

    lemma_part = re.split(r"[(,:;]", text_, maxsplit=1)[0].strip()
    forms_raw = text_[len(lemma_part):].strip(" ,") or None
    lemma_accented = lemma_part.replace("/", "")
    lemma = strip_acute(lemma_accented)
    stem = strip_acute(lemma_part.split("/")[0]) if "/" in lemma_part else None
    stress = stress_positions(lemma_accented)
    vowels = sum(1 for ch in lemma if ch in VOWELS)
    if not lemma:
        issues.append("missing_headword")
    elif vowels > 1 and not stress and " " not in lemma and "-" not in lemma:
        issues.append("no_stress")
    if moved:
        body_runs = [(moved + " ", "B")] + body_runs
    return {
        "lemma": lemma,
        "display": lemma_accented,
        "stem": stem,
        "stress_positions": stress,
        "homonym": homonym,
        "forms_raw": forms_raw,
    }, body_runs, issues


# ---------- 3. Тело статьи ----------

def split_depth0(spans, sep):
    """Делит список спанов по символу sep вне скобок. Возвращает список списков спанов."""
    parts, cur, depth = [], [], 0
    for t, k in spans:
        buf = ""
        for ch in t:
            if ch in "([":
                depth += 1
            elif ch in ")]":
                depth = max(0, depth - 1)
            if ch == sep and depth == 0:
                if buf:
                    cur.append((buf, k))
                parts.append(cur)
                cur, buf = [], ""
            else:
                buf += ch
        if buf:
            cur.append((buf, k))
    parts.append(cur)
    return [p for p in parts if plain(p).strip()]


def split_senses(spans):
    """[(номер|None, спаны)] по жирным (или отдельным) «N.» вне скобок."""
    senses, cur, num, depth = [], [], None, 0
    for t, k in spans:
        if SENSE_NUM.match(t) and depth == 0:
            if plain(cur).strip():
                senses.append((num, cur))
            cur, num = [], int(SENSE_NUM.match(t).group(1))
            continue
        # Номер, слипшийся с текстом в одном обычном руне: «… ; 2. инкъиляптан …».
        # Глубину скобок проверяем в точке номера, а не в начале руна: руно может начинаться
        # внутри скобки и закрывать её до номера.
        start, d = 0, depth
        if "B" not in k:
            for m in re.finditer(r"(?:(?<=;)|^)\s*(\d{1,2})\.\s", t):
                seg = t[start:m.start()]
                d_at = max(0, d + seg.count("(") - seg.count(")"))
                if d_at == 0:
                    cur.append((seg, k))
                    if plain(cur).strip():
                        senses.append((num, cur))
                    cur, num, start, d = [], int(m.group(1)), m.end(), 0
                else:                         # номер внутри скобок — не значение
                    cur.append((seg + t[m.start():m.end()], k))
                    start, d = m.end(), d_at
        cur.append((t[start:], k))
        depth = max(0, d + t[start:].count("(") - t[start:].count(")"))
    if plain(cur).strip():
        senses.append((num, cur))
    return senses


def split_phraseology(spans):
    """(основная часть, фразеология) по первому «<>»."""
    for i, (t, k) in enumerate(spans):
        if "<>" in t:
            before, after = t.split("<>", 1)
            return spans[:i] + [(before, k)], [(after, k)] + spans[i + 1:]
    return spans, []


def expand_tilde(ru, head):
    """Подставляет заглавие вместо «~». Возвращает (текст, неоднозначно ли)."""
    if "~" not in ru:
        return ru, False
    ambiguous = False

    def sub(m):
        nonlocal ambiguous
        ending = m.group(1)
        if head["stem"] is not None:
            return head["stem"] + ending
        if not ending:
            return head["lemma"]
        # Без «/» основа не указана: восстанавливаем эвристикой и помечаем это.
        ambiguous = True
        lemma = head["lemma"]
        for n in (3, 2):                      # «бабушкин» + «~ины» → «бабушкины»
            if len(lemma) > n and ending.startswith(lemma[-n:]):
                return lemma[:-n] + ending
        if lemma[-1:] in "аяоеьйыиу" and ending[:1] in "аяоеёиуюыэ":
            return lemma[:-1] + ending        # «бабка» + «~и» → «бабки»
        return lemma + ending                 # «абзац» + «~а» → «абзаца»
    return re.sub(r"~([а-яёА-ЯЁ\u0301]*)", sub, ru), ambiguous


def labels_of(spans):
    """Курсив вне скобок — пометки."""
    out, depth = [], 0
    for t, k in spans:
        if "I" in k and "B" not in k and depth == 0:
            lab = t.strip(" ,;:")
            if lab:
                out.append(lab)
        depth = max(0, depth + t.count("(") - t.count(")"))
    return out


def kt_candidates(kt_spans):
    """Разбирает крымскотатарский текст на кандидаты в лексемы.

    Порядок: подзначения «1) … 2) …» → части через запятую → скобки в каждой части.
    Отдельно стоящие скобки:
      (или X)        — X заменяет предыдущее слово: «къазма (или къазув) ишлери» →
                       «къазма ишлери» + альтернатива «къазув ишлери»;
      (диал. X)      — диалектный вариант, (уст. X) — устаревший;
      (X - И.Г.)     — вариант со ссылкой на внешний словарь;
      (курсив)       — русское пояснение → notes;
      (обычный текст)— факультативная часть, остаётся в тексте: «(онынъ) бир шейнен».
    Скобка, вклеенная в слово, — факультативная часть слова: «эт(иль)ме»."""
    raw = plain(kt_spans)
    italic_inside, depth = set(), 0
    for t, k in kt_spans:
        if "I" in k and depth > 0 and t.strip(" ,;"):
            italic_inside.add(t.strip(" ,;"))
        depth = max(0, depth + t.count("(") - t.count(")"))

    cands, notes = [], []

    def add(text_, **extra):
        p = re.sub(r"\s+", " ", text_).strip(" .;:")
        while p.startswith(")"):                                  # «)» без пары в начале — мусор разбиения
            p = p[1:].lstrip(" .;:")
        while p.endswith(")") and p.count(")") > p.count("("):   # хвост разбиения, не пара к «(»
            p = p[:-1].rstrip(" .;:")
        if not p or not re.search(r"[а-яёА-ЯЁ]", p):
            return
        c = {"text": strip_acute(p), "stress_positions": stress_positions(p)}
        if p.endswith("…"):
            c["bound_form"] = True
            c["text"] = c["text"].rstrip("…").strip()
        c.update({k: v for k, v in extra.items() if v is not None})
        cands.append(c)

    chunks = re.split(r"(?:^|\s)(\d{1,2}|[а-е])\)\s*", raw)
    seq = [(None, chunks[0])] + [(int(chunks[j]) if chunks[j].isdigit() else chunks[j], chunks[j + 1])
                                 for j in range(1, len(chunks), 2)]
    for sub, chunk in seq:
        for piece in split_commas(chunk):
            base, groups = detach_groups(piece)
            kept = []                                  # необработанные скобки остаются в тексте
            for pos, g in groups:
                g_s = g.strip()
                m = AUTH_RE.match(g_s)
                if m:
                    key = m.group(2).replace(" ", "") + "."
                    for v in split_commas(m.group(1)):
                        add(v, attribution=AUTHORITIES.get(key, key), subsense=sub)
                elif re.match(r"^или\b", g_s):
                    for v in split_commas(g_s[3:]):
                        v = v.strip()
                        lab = re.match(r"^((?:разг|прост|уст|диал|книжн|перен|шутл|спец)\.\s*)+", v)
                        v_labels = re.findall(r"[а-я]+\.", lab.group(0)) if lab else None
                        v = v[lab.end():] if lab else v
                        # Допущение: «или X» заменяет предыдущее слово. Запоминаем исходный текст,
                        # чтобы редактор видел, от чего образован вариант.
                        add(replace_word_before(base, pos, v), alternative=True, subsense=sub,
                            alternative_of=strip_acute(re.sub(r"\s+", " ", base)).strip(" .;:"), labels=v_labels)
                elif re.match(r"^(диал|обл)\.?\s", g_s):
                    for v in split_commas(re.sub(r"^(диал|обл)\.?\s*", "", g_s)):
                        add(v, usage="dialect", subsense=sub)
                elif re.match(r"^уст\.?\s", g_s):
                    for v in split_commas(re.sub(r"^уст\.?\s*", "", g_s)):
                        add(v, usage="archaic", subsense=sub)
                elif any(seg and seg in g_s for seg in italic_inside):
                    notes.append(g_s)
                else:
                    kept.append((pos, g_s))
            for pos, g_s in sorted(kept, reverse=True):
                left, rest = base[:pos].rstrip(), base[pos:].strip()
                base = (left + " " if left else "") + "(" + g_s + ")" + (" " + rest if rest else "")
            add(base, subsense=sub)
    # основной вариант идёт первым в своей части: переставлять не нужно, но альтернативы
    # добавлялись раньше основы — восстановим порядок «основа, затем её варианты»
    return reorder(cands), notes, sorted(italic_inside)


VARIANT_GROUP = re.compile(r"(или|диал|обл|уст)\b")   # вклеенная скобка с вариантом — тоже вариант


def detach_groups(piece):
    """Вынимает отдельно стоящие скобки. Возвращает (текст без них, [(позиция, содержимое)])."""
    base, groups, buf, depth = "", [], "", 0
    for i, ch in enumerate(piece):
        glued = i > 0 and piece[i - 1].isalpha()
        if depth == 0 and ch == "(" and (not glued or VARIANT_GROUP.match(piece[i + 1:])):
            depth, buf = 1, ""
            continue
        if depth:
            if ch == "(":
                depth += 1
            elif ch == ")":
                depth -= 1
                if depth == 0:
                    groups.append((len(base.rstrip()), buf))
                    continue
            buf += ch
        else:
            base += ch
    if depth:                                   # незакрытая скобка — оставляем как есть
        base += "(" + buf
    return base, groups


def replace_word_before(base, pos, variant):
    left, right = base[:pos].rstrip(), base[pos:]
    head = left.rsplit(" ", 1)[0] + " " if " " in left else ""
    return head + variant + right


def reorder(cands):
    """Основа части (без флагов) перед её альтернативами и вариантами."""
    out, pending = [], []
    for c in cands:
        if any(k in c for k in ("alternative", "attribution", "usage")):
            pending.append(c)
        else:
            out.append(c)
            out += pending
            pending = []
    return out + pending


def split_commas(s):
    out, cur, depth = [], "", 0
    for i, ch in enumerate(s):
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth = max(0, depth - 1)
        if ch == "," and depth == 0 and not (cur[-1:].isdigit() and i + 1 < len(s) and s[i + 1].isdigit()):
            out.append(cur)
            cur = ""
        else:
            cur += ch
    out.append(cur)
    return out


def parse_segment(seg, head):
    """Сегмент между «;»: перевод, пример (жирный рус. + крт.) или отсылка."""
    labels = labels_of(seg)
    bold = [(i, t) for i, (t, k) in enumerate(seg) if "B" in k and t.strip()]
    lab_text = " ".join(labels)
    if bold and any(lab_text.startswith(r.rstrip(".")) or r in lab_text for r in REF_LABELS):
        target = strip_acute(" ".join(t for _, t in bold)).strip(" ,.;")
        ref_type = re.sub(r"\s+", " ", lab_text).strip()
        if not ref_type.endswith((".", "что")):
            ref_type += "."
        return {"kind": "ref", "type": ref_type, "target": target}
    if bold:
        first_bold = bold[0][0]
        last_bold = bold[-1][0]
        ru_raw = "".join(t for t, k in seg[first_bold:last_bold + 1] if "B" in k or not t.strip())
        ru, ambiguous = expand_tilde(strip_acute(ru_raw).strip(), head)
        tail = seg[last_bold + 1:]
        kt_spans = [(t, k) for t, k in tail if not ("I" in k and t.strip(" ,;:") in labels)]
        cands, notes, _ = kt_candidates(kt_spans)
        ex = {"kind": "example", "ru_raw": strip_acute(ru_raw).strip(), "ru": ru,
              "kt": strip_acute(plain(kt_spans)).strip(), "kt_candidates": cands}
        if notes:
            ex["notes"] = notes
        if labels:
            ex["labels"] = labels
        if ambiguous:
            ex["tilde_heuristic"] = True
        return ex
    kt_spans = [(t, k) for t, k in seg if not ("I" in k and t.strip(" ,;:") in labels)]
    cands, notes, italic_inside = kt_candidates(kt_spans)
    return {"kind": "translation", "labels": labels, "kt_text_raw": plain(kt_spans).strip(),
            "candidates": cands, "notes": notes}


def continue_example(ex, r):
    """Сегмент «; салт-сыфыр» после примера — ещё один крымскотатарский вариант того же примера."""
    if r["kind"] == "ref":
        ex.setdefault("refs", []).append({"type": r["type"], "target": r["target"]})
        return
    ex["kt"] = (ex["kt"] + "; " + strip_acute(r["kt_text_raw"])).strip("; ")
    ex["kt_candidates"] = ex.get("kt_candidates", []) + r["candidates"]
    if r["notes"]:
        ex["notes"] = ex.get("notes", []) + r["notes"]
    if r["labels"]:
        ex["labels"] = ex.get("labels", []) + r["labels"]


def parse_entry(e, ordinal, file_name, edition_date=None):
    head, body_runs, issues = parse_head(e["head"], e["body"])
    body = fold_stress(body_runs)
    main, phrase = split_phraseology(body)
    senses = []
    for num, spans in split_senses(main):
        sense = {"number": num, "labels": [], "translations": [], "examples": [], "refs": [], "notes": []}
        for seg in split_depth0(spans, ";"):
            r = parse_segment(seg, head)
            if r["kind"] == "ref":
                sense["refs"].append({"type": r["type"], "target": r["target"]})
            elif r["kind"] == "example":
                ex = {k: v for k, v in r.items() if k != "kind"}
                if "~" not in ex["ru_raw"] and ex["ru"] == head["lemma"] and not sense["translations"]:
                    # «зазубрить I и зазубрить …»: второе написание заглавия (другое ударение), а не пример.
                    head.setdefault("variants", []).append(ex["ru_raw"])
                    sense["translations"] += ex.get("kt_candidates", [])
                    sense["notes"] += ex.get("notes", [])
                else:
                    sense["examples"].append(ex)
            elif sense["examples"]:
                # После примеров сегмент без русского текста продолжает перевод последнего примера.
                continue_example(sense["examples"][-1], r)
            else:
                if not sense["translations"] and not sense["examples"]:
                    sense["labels"] += r["labels"]
                elif r["labels"]:
                    sense.setdefault("segment_labels", []).append(r["labels"])
                sense["translations"] += r["candidates"]
                sense["notes"] += r["notes"]
                sense.setdefault("kt_text_raw", []).append(r["kt_text_raw"])
        senses.append(sense)
    phraseology = []
    for seg in split_depth0(phrase, ";"):
        r = parse_segment(seg, head)
        if r["kind"] == "example":
            phraseology.append({k: v for k, v in r.items() if k != "kind"})
        elif r["kind"] == "ref" and phraseology:
            phraseology[-1].setdefault("refs", []).append({"type": r["type"], "target": r["target"]})
        elif phraseology:
            continue_example(phraseology[-1], r)
        else:
            issues.append("phraseology_segment_without_ru")

    if not any(s["translations"] or s["refs"] or s["examples"] for s in senses) and not phraseology:
        issues.append("no_translation")
    notes = []
    if "no_stress" in issues:
        # Ударение проставлено в исходнике не везде (в К–Я 2008 его нет совсем, в Д и томе 2 —
        # частично). Это свойство источника, а не ошибка разбора: справочная пометка.
        issues.remove("no_stress")
        notes.append("headword_without_stress")
    if any(ex.get("tilde_heuristic") for s in senses for ex in s["examples"]) or \
       any(p.get("tilde_heuristic") for p in phraseology):
        notes.append("tilde_heuristic")
    full = plain(e["head"]) + plain(e["body"])
    if full.count("(") != full.count(")"):
        issues.append("unbalanced_parens")
    if re.search(r"[а-яё][a-z]|[a-z][а-яё]", full, re.I):
        issues.append("mixed_script")

    return {
        "ordinal": ordinal,
        "source_file": file_name,
        "edition_date": edition_date or EDITIONS[file_name],
        "location": e["where"],
        "headword_raw": strip_acute(plain(e["head"])).strip(),
        "body_raw": strip_acute(plain(e["body"])).strip(),
        "headword_spans": [{"text": t, "kind": k} for t, k in e["head"]],
        "body_spans": [{"text": t, "kind": k} for t, k in e["body"]],
        "headword": head,
        "senses": senses,
        "phraseology": phraseology,
        "parse_status": "needs_review" if issues else "auto_parsed",
        "parse_issues": issues,
        "parse_notes": notes,
        "review_status": "imported",
    }


# ---------- 4. Запуск и сводка ----------

def edition_dates():
    import datetime
    report = json.loads((DOCX_ROOT / "conversion-report.json").read_text(encoding="utf-8"))
    by = {(x["group"], Path(x["docx"]).name): x for x in report}
    out = []
    for group, name in PRIMARY:
        x = by[(group, name)]
        EDITIONS[name] = datetime.date.fromtimestamp(Path(x["source"]).stat().st_mtime).isoformat()
        out.append(Path(x["docx"]))
    return out


def main(only):
    OUT.mkdir(parents=True, exist_ok=True)
    summary = []
    for path in edition_dates():
        name = path.name
        if only and name not in only:
            continue
        _, entries, _ = extract_entries(docx.Document(path))
        parsed = [parse_entry(e, i + 1, name) for i, e in enumerate(entries)]
        seen = Counter((p["headword"]["lemma"], p["headword"]["homonym"]) for p in parsed)
        for p in parsed:
            if seen[(p["headword"]["lemma"], p["headword"]["homonym"])] > 1:
                p["parse_issues"].append("dup_headword")
                p["parse_status"] = "needs_review"
        (OUT / (path.stem + ".json")).write_text(
            json.dumps(parsed, ensure_ascii=False, indent=1), encoding="utf-8")
        st = Counter(p["parse_status"] for p in parsed)
        iss = Counter(i for p in parsed for i in p["parse_issues"])
        n_tr = sum(len(s["translations"]) for p in parsed for s in p["senses"])
        n_ex = sum(len(s["examples"]) for p in parsed for s in p["senses"])
        n_ref = sum(len(s["refs"]) for p in parsed for s in p["senses"])
        n_ph = sum(len(p["phraseology"]) for p in parsed)
        n_attr = sum(1 for p in parsed for s in p["senses"] for c in s["translations"] if "attribution" in c)
        unstressed = sum(1 for p in parsed if "headword_without_stress" in p["parse_notes"])
        summary.append((name, len(parsed), st["auto_parsed"], dict(iss.most_common()), n_tr, n_ex, n_ref, n_ph, n_attr,
                        unstressed))
        print(f"{name}: {len(parsed)} статей, автоматически {st['auto_parsed']}, проблемы {dict(iss.most_common())}")
    lines = ["# Разбор рус.-крт. словаря — сводка", "",
             "| Файл | Статей | Разобрано без замечаний | Заглавий без ударения в источнике | Переводов-кандидатов | Примеров | Отсылок | Фразеологизмов | Вариантов И.Г./Б.Ч. | Замечания |",
             "|---|---:|---:|---:|---:|---:|---:|---:|---:|---|"]
    for name, n, ok, iss, tr, ex, ref, ph, at, uns in summary:
        lines.append(f"| {name} | {n} | {ok} ({ok / max(n, 1):.1%}) | {uns} | {tr} | {ex} | {ref} | {ph} | {at} | "
                     + ", ".join(f"{k} {v}" for k, v in iss.items()) + " |")
    (OUT / "SUMMARY.md").write_text("\n".join(lines) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main(set(sys.argv[1:]))
