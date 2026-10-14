"""Фаза 0: разбор фразеологического словаря (рус.-крт.-укр., 2 части) в структуру src.*.

Четыре файла фразеологии — один и тот же набор троек «русский // крымскотатарский //
украинский», в двух частях и в двух порядках колонок. Записи в обоих вариантах идут в одном
порядке (по алфавиту украинской части, разделы — украинские буквы). Основной источник —
вариант «рус-крт-укр»: в варианте «крт-рус-укр» при перестановке колонок у крымскотатарской
фразы часто потеряна открывающая скобка («бир шейни) башламасы кучь»). Вариант «крт-рус-укр»
используется только для сверки (CROSSCHECK.md).

Правила разметки (раздел «Структура словаря» в начале части 1, проверены на данных):
  « // »                        — разделитель колонок (в образцах автора иногда « / »);
  жирный                        — русская фраза;  жирный курсив внутри неё:
      одна гласная              — ударение,
      слово («кому», «на что»)  — вопрос, показывающий связь с другими словами,
      пояснение в скобках       — толкование («о надоедливом человеке»);
  обычный                       — крымскотатарская фраза; курсивная гласная — ударение;
      курсив «или»/«я да»/«або» — «или» внутри скобок: (или X) — вариант;
      прочий курсив             — пометка («ве ил.», «лакъ.») или пояснение в скобках;
  курсив                        — украинская часть (в финальной версии не нужна,
                                  09-owner-decisions.md: отбрасывается, остаётся в body_raw);
  «;»                           — близкие по значению варианты;  «1) … 2) …» — значения;
  ( … )                         — факультативные слова (хранятся как есть).

Запуск: python tools/phase0/parse_phraseology.py
Результат: D:\\новая темка\\phase0\\parsed\\phraseology\\<файл>.json, SUMMARY.md, CROSSCHECK.md
"""

import difflib
import json
import random
import re
from collections import Counter
from pathlib import Path

import docx

from parse_rus_krt import ACUTE, fold_stress, plain, split_depth0, stress_positions, strip_acute
from survey import run_kind

ROOT = Path(r"D:\новая темка")
DOCX_DIR = ROOT / "phase0" / "docx" / "phraseology"
OUT = ROOT / "phase0" / "parsed" / "phraseology" / "2012"   # сравнительная редакция; основная — parse_phraseology_2015.py

# Дата редакции — дата изменения исходного .doc в архиве.
PRIMARY = {"рус-крт-укр фраз-1.docx": "2012-06-27", "рус-крт-укр фраз-2.docx": "2012-07-01"}
MIRROR = {"рус-крт-укр фраз-1.docx": "крт-рус.-укр фраз -1.docx",
          "рус-крт-укр фраз-2.docx": "крт-рус-укр фраз-2.docx"}
# В части 1 до этого абзаца — обложки, предисловия, «Структура словаря», алфавиты.
BODY_START = "Дальше весь текст"

ALT_MARKERS = {"или", "я да", "яда", "або", "ёки"}
KT_ALT = "я да"
GOVERNMENT = re.compile(r"^(?:(?:у|с|к|на|в|о|от|для|за|над|под|перед|по|из|до)\s+)?"
                        r"(?:кто|кого|кому|кем|ком|что|чего|чему|чем|чём|чей|чья|чьё|чьи|чьего|"
                        r"чьей|чьим|какой|каком|куда|где|когось|кому-то|кого-то|чего-то|что-то)"
                        r"(?:[,;]?\s*(?:(?:у|с|к|на|в|о|от)\s+)?(?:кого|кому|чего|чему|что|чем|чей|чьего))*"
                        r"[\s,;.]*$")
SEP = re.compile(r"//")
SENSE_SPLIT = re.compile(r"(?:^|(?<=[\s;:,.]))(\d)\)\s*")


# ---------- 1. Абзацы → записи ----------

def paragraph_runs(p):
    runs = [(r.text, run_kind(r).replace("^", "")) for r in p.runs if r.text]
    # «[I: э]гер» → «[I: ][I:э]гер»: пробел, слипшийся с курсивной гласной, мешает
    # распознать ударение.
    out = []
    for t, k in runs:
        if "I" in k:
            m = re.fullmatch(r"(\s*)(.*?)(\s*)", t, re.S)
            out += [(x, k) for x in m.groups() if x]
        else:
            out.append((t, k))
    return out


def records(path, start_marker, section=None):
    """[(абзацы, раздел, руны)] — запись начинается абзацем без отступа,
    продолжается абзацами с отступом."""
    d = docx.Document(path)
    started = start_marker is None
    out, notes = [], Counter()
    for pi, p in enumerate(d.paragraphs, 1):
        text = p.text
        if not started:
            started = start_marker in text
            continue
        if not text.strip():
            continue
        style = p.style.name if p.style is not None else ""
        letter = text.strip()
        if (len(letter) == 1 and letter.isupper()) or (style.startswith("Heading") and len(letter) <= 2):
            # заголовок раздела (иногда без стиля заголовка)
            section = text.strip().upper()
            continue
        if style.startswith("Heading"):
            notes["heading_style_on_entry"] += 1
        runs = paragraph_runs(p)
        first = next((k for t, k in runs if t.strip()), "")
        indented = text[:1].isspace()
        # Абзац с отступом — продолжение записи, кроме случая, когда запись уже полна
        # (три колонки) и абзац начинается жирным, как новая русская фраза.
        complete = out and len(SEP.findall(plain(out[-1]["runs"]))) >= 2 and             plain(out[-1]["runs"]).rsplit("//", 1)[1].strip()
        if indented and out and not (complete and "B" in first and "//" in text):
            out[-1]["paras"].append(pi)
            out[-1]["runs"] += [(" ", "")] + runs
        else:
            out.append({"paras": [pi], "section": section, "runs": runs,
                        "heading_style": style.startswith("Heading")})
    return out, notes


# ---------- 2. Колонки ----------

def char_split(runs, pattern):
    """Делит руны по регулярному выражению в склеенном тексте."""
    text = plain(runs)
    cuts = [(m.start(), m.end()) for m in pattern.finditer(text)]
    parts, pos, cur, ci = [], 0, [], 0
    bounds = [0] + [b for c in cuts for b in c] + [len(text)]
    segs = [(bounds[i], bounds[i + 1]) for i in range(0, len(bounds), 2)]
    for a, b in segs:
        cur, pos = [], 0
        for t, k in runs:
            lo, hi = max(a, pos), min(b, pos + len(t))
            if lo < hi:
                cur.append((t[lo - pos:hi - pos], k))
            pos += len(t)
        parts.append(cur)
    return parts


def columns(runs):
    parts = char_split(runs, SEP)
    if len(parts) == 3:
        return parts, []
    if len(parts) < 3:
        alt = char_split(runs, re.compile(r"(?<![/\w])/(?![/\w])|(?<=\s)/(?=\w)|(?<=\w)/(?=\s)"))
        if len(alt) == 3:
            return alt, []
        if len(parts) == 2:
            last = char_split(parts[1], re.compile(r"\s/\s"))
            if len(last) == 2:
                return [parts[0]] + last, []
            return parts + [[]], ["two_columns_only"]
        return parts + [[]] * (3 - len(parts)), ["columns_not_found"]
    # Больше трёх: лишние «//» почти всегда внутри украинской части или пустые.
    nonempty = [p for p in parts if plain(p).strip()]
    if len(nonempty) == 3:
        return nonempty, ["extra_separator"]
    return parts[:2] + [sum(parts[2:], [])], ["extra_separator"]


# ---------- 3. Русская часть ----------

def clean(s):
    s = re.sub(r"\s+", " ", s).strip(" ;,")
    return s


def merge_italic_gaps(spans):
    """«[I:и] т[I:. п].» → один курсивный кусок: пробелы и точки между курсивом — курсив."""
    out = list(spans)
    for i in range(1, len(out) - 1):
        t, k = out[i]
        if k == "" and re.fullmatch(r"[\s.,]+", t) and out[i - 1][1] == "I" and out[i + 1][1] == "I":
            out[i] = (t, "I")
    merged = []
    for t, k in out:
        if merged and merged[-1][1] == k:
            merged[-1] = (merged[-1][0] + t, k)
        else:
            merged.append((t, k))
    return merged


def glued(spans, t):
    """Жирный курсив, вклеенный в слово, — сбой оформления, а не вопрос или толкование."""
    i = next(n for n, (x, _) in enumerate(spans) if x is t)
    prev = spans[i - 1][0] if i else ""
    nxt = spans[i + 1][0] if i + 1 < len(spans) else ""
    return prev[-1:].isalpha() or nxt[:1].isalpha()


def parse_ru(runs):
    spans = merge_italic_gaps(fold_stress(runs))
    government, glosses, labels, keep = [], [], [], []
    depth = 0
    for t, k in spans:
        stripped = t.strip()
        if "B" in k and "I" in k and stripped:
            if GOVERNMENT.match(stripped.strip("()")):
                government.append(stripped.strip("(), "))
                keep.append((t, "B"))
            elif glued(spans, t):
                keep.append((t, "B"))
            elif depth > 0 or stripped.startswith("("):
                glosses.append(strip_acute(stripped.strip("() ")))
                keep.append(("", "B"))
            else:
                keep.append((t, "B"))
        elif "I" in k and "B" not in k and stripped:
            if re.sub(r"[\s.]", "", stripped) == "итп":
                keep.append((t, "B"))
            else:
                labels.append(stripped.strip("(),"))
                keep.append(("", ""))
        else:
            keep.append((t, k))
        depth = max(0, depth + t.count("(") - t.count(")"))
    raw = clean(plain(keep))
    raw = re.sub(r"\(\s*\)", "", raw)
    variants = []
    for piece in split_depth0([(raw, "")], ";"):
        txt = clean(plain(piece))
        if txt:
            variants.append({"text": strip_acute(txt), "stress_positions": stress_positions(txt)})
    return {"text_raw": clean(plain(runs)), "variants": variants,
            "government": government, "glosses": glosses, "labels": labels}


# ---------- 4. Крымскотатарская часть ----------

KT_GOVERNMENT = re.compile(r"^(?:бир(?:и|ине|ини|ининъ|инен|инден|исине|исини|ер|ерини|еринен|ерине)|"
                           r"бир шей\w*|ким\w*|не\w*|бирининъ ве ил\.?|бири(?:лер)?\w*)"
                           r"(?:\s*[,;]\s*(?:бир шей\w*|бири\w*|ким\w*))*$")
KT_LABEL = re.compile(r"(?:лакъ|мес|авам халкъ(?: тилинде)?|шакъа|ирония|эскирген|шиведе|диал|"
                      r"книжн|ирон|шутл|уст)\.?(?:,? (?:лакъ|шакъа|ирония|эскирген)\.?)*")
USAGE = {"шиведе": "dialect", "диал": "dialect", "лакъ": "colloquial",
         "авам халкъ тилинде": "vernacular", "эскирген": "archaic"}


def bridge_italic(flags, text):
    """Пробелы и точки между двумя курсивными кусками — тоже курсив: «[I:ве] [I:ил].»."""
    n = len(text)
    for i, c in enumerate(text):
        if flags[i] == 0 and c in " .,\t":
            l = i - 1
            while l >= 0 and text[l] in " .,\t":
                l -= 1
            r = i + 1
            while r < n and text[r] in " .,\t":
                r += 1
            if l >= 0 and flags[l] and (r >= n or flags[r]):
                flags[i] = 1
    return flags


def parse_kt(runs):
    """Посимвольно: курсив = пометка, пояснение или маркер «или»; ударения уже свёрнуты.
    Флаги символов: 0 — обычный, 1 — курсив, 2 — маркер альтернативы («я да»)."""
    spans = fold_stress(runs)
    text = "".join(t for t, _ in spans)
    flags = [1 if "I" in k else 0 for t, k in spans for _ in t]
    labels, glosses, notes, government = [], [], [], []

    # 1. Маркеры альтернативы («или», «я да», «або») → «я да».
    for m in reversed(list(re.finditer(r"(?<![\w])(или|я да|яда|або|ёки)(?![\w])", text))):
        if all(flags[m.start():m.end()]):
            if m.group(1) != KT_ALT:
                notes.append("alt_marker_normalized")
            text = text[:m.start()] + KT_ALT + text[m.end():]
            flags[m.start():m.end()] = [2] * len(KT_ALT)
    flags = bridge_italic(flags, text)

    # 2. Помеченный вариант: «(шиведе: X)», «(лакъ. X)», «(я да Y, лакъ. X)» — вариант с
    #    пометой употребления; из фразы убирается.
    drop, labelled = set(), []
    pat = re.compile(r"(\(|,\s*)(" + "|".join(USAGE) + r")\.?\s*:?\s*([^(),]*(?:\([^()]*\)[^(),]*)*)(\))?")
    for m in pat.finditer(text):
        if flags[m.start(2)] != 1 or not m.group(3).strip():
            continue
        labelled.append({"text": clean(strip_acute(m.group(3))), "usage": USAGE[m.group(2)]})
        if m.group(1) == "(" and m.group(4):
            drop.update(range(m.start(), m.end()))
        else:                                       # «, лакъ. X» внутри чужой скобки
            drop.update(range(m.start(), m.end(3)))

    # 3. Скобки, целиком набранные курсивом (внешние раньше вложенных): «(бирине)» — вопрос,
    #    остаётся в тексте; прочее — пояснение: «(эвленеджек яш акъкъында)». Курсивная скобка,
    #    приклеенная к слову, — факультативный аффикс «сёз(лер)», остаётся.
    pairs, stack = [], []
    for i, c in enumerate(text):
        if c == "(":
            stack.append(i)
        elif c == ")" and stack:
            pairs.append((stack.pop(), i))
    plainify = set()
    for j, i in sorted(pairs, key=lambda x: (x[0], -x[1])):
        if j in drop or j in plainify:
            continue
        inner = [f for n, (ch, f) in enumerate(zip(text[j + 1:i], flags[j + 1:i]), j + 1)
                 if not ch.isspace() and ch not in ".,;:" and n not in drop]
        if not inner or not all(inner):
            continue
        content = clean(strip_acute("".join(text[n] for n in range(j + 1, i) if n not in drop)))
        if j and text[j - 1].isalpha():
            plainify.update(range(j, i + 1))
        elif KT_GOVERNMENT.match(content):
            government.append(content)
            plainify.update(range(j, i + 1))
        else:
            glosses.append(content)
            drop.update(range(j, i + 1))
    for i in plainify:
        flags[i] = 0
    keep = [n for n in range(len(text)) if n not in drop]
    text, flags = "".join(text[n] for n in keep), [flags[n] for n in keep]

    # 4. Остальной курсив: «ве ил.» остаётся в тексте, прочее — пометки.
    out, buf = [], ""
    for c, f in list(zip(text, flags)) + [("", 0)]:
        if f == 1:
            buf += c
            continue
        if buf:
            lab = re.sub(r"\s+", " ", buf).strip(" ,;:()")
            before = "".join(out)[-1:]
            in_word = not re.search(r"\s", buf.strip()) and (before.isalpha() or c.isalpha())
            if re.fullmatch(r"ве ?ил(яхре)?\.?", lab) or not lab or in_word:
                out.append(buf)
            else:
                if KT_LABEL.fullmatch(lab):
                    labels.append(lab)
                else:                               # курсивное пояснение без своих скобок
                    glosses.append(strip_acute(lab))
                    notes.append("italic_text_outside_parens")
                out.append(" " if buf[:1].isspace() or buf[-1:].isspace() else "")
            buf = ""
        out.append(c)
    text = clean("".join(out))
    text = re.sub(r"\(\s*\)", "", text)
    text = re.sub(r"\s+([,;)])", r"\1", text)
    text = re.sub(r"\(\s+", "(", text)
    text = clean(text)

    senses = []
    pieces = SENSE_SPLIT.split(text)
    if len(pieces) > 1:
        if pieces[0].strip(" ;:"):
            notes.append("text_before_sense_number")
            senses.append((None, pieces[0]))
        senses += [(int(pieces[j]), pieces[j + 1]) for j in range(1, len(pieces) - 1, 2)]
    else:
        senses = [(None, text)]

    out_senses = []
    for num, stext in senses:
        variants = []
        for piece in split_depth0([(stext, "")], ";"):
            v = clean(plain(piece)).rstrip(":")
            if not v:
                continue
            item = {"text": strip_acute(v), "stress_positions": stress_positions(v)}
            m = re.findall(r"\(" + KT_ALT + r" ([^()]+)\)", strip_acute(v))
            if m:
                item["alternatives"] = m
            variants.append(item)
        out_senses.append({"number": num, "variants": variants})
    return {"text_raw": clean(plain(runs)), "senses": out_senses, "labels": labels,
            "glosses": glosses, "government": government, "labelled_variants": labelled}, sorted(set(notes))


# ---------- 5. Запись ----------

def balanced(s):
    s = re.sub(r"(?<![\w(])\d\)", "", s)          # «1) … 2) …» — номера значений
    d = 0
    for ch in s:
        d += (ch == "(") - (ch == ")")
        if d < 0:
            return False
    return d == 0


def restore_leading_paren(runs):
    """«этот) номер не пройдёт» → «(этот) номер не пройдёт». При сортировке у фразы,
    начинавшейся со скобки, открывающая скобка потерялась (во всех четырёх файлах).
    Восстанавливаем, только если первая непарная «)» стоит до любой «(»."""
    text = plain(runs)
    close = text.find(")")
    if close < 0 or "(" in text[:close] or not text.strip():
        return runs, False
    if re.search(r"(?<![\w(])\d\)", text[:close + 1]):     # «1) …» — номер значения
        return runs, False
    out, done = [], False
    for t, k in runs:
        if not done and t.strip():
            lead = len(t) - len(t.lstrip())
            t, done = t[:lead] + "(" + t[lead:], True
        out.append((t, k))
    return out, True


def parse_record(rec, ordinal, file_name, edition):
    cols, issues = columns(rec["runs"])
    ru_runs, kt_runs, uk_runs = cols
    notes = []
    ru_runs, fixed_ru = restore_leading_paren(ru_runs)
    kt_runs, fixed_kt = restore_leading_paren(kt_runs)
    ru = parse_ru(ru_runs)
    kt, kt_notes = parse_kt(kt_runs)
    notes += kt_notes
    if fixed_ru:
        notes.append("leading_paren_restored_ru")
    if fixed_kt:
        notes.append("leading_paren_restored_kt")
    if rec["heading_style"]:
        notes.append("heading_style_on_entry")
    if not ru["variants"]:
        issues.append("no_ru")
    if not any(s["variants"] for s in kt["senses"]):
        issues.append("no_kt")
    if not plain(uk_runs).strip():
        notes.append("no_uk_part")
    if not balanced(strip_acute(kt["text_raw"])):
        issues.append("unbalanced_parens_kt")
    if not balanced(strip_acute(ru["text_raw"])):
        issues.append("unbalanced_parens_ru")
    if re.search(r"[A-Za-z]", strip_acute(plain(ru_runs) + plain(kt_runs))):
        issues.append("latin_letters")
    if re.search(r"[іїєґ]", (plain(ru_runs) + plain(kt_runs)).lower()):
        issues.append("ukrainian_letters_in_ru_or_kt")
    return {
        "ordinal": ordinal,
        "source_file": file_name,
        "edition_date": edition,
        "location": "абзац " + "–".join(str(x) for x in sorted({rec["paras"][0], rec["paras"][-1]})),
        "section_uk": rec["section"],
        "body_raw": clean(plain(rec["runs"])),
        "ru": ru,
        "kt": kt,
        "parse_status": "needs_review" if issues else "auto_parsed",
        "parse_issues": issues,
        "parse_notes": notes,
        "review_status": "imported",
    }


# ---------- 6. Сверка с вариантом «крт-рус-укр» ----------

def key(s):
    s = strip_acute(s).lower()
    for m in ALT_MARKERS:
        s = re.sub(r"\b" + m + r"\b", " ", s)
    return re.sub(r"[^а-яёъь]", "", s)


def mirror_pairs(path, start_marker):
    recs, _ = records(path, start_marker)
    out = []
    for r in recs:
        cols, _ = columns(r["runs"])
        out.append({"location": "абзац %d" % r["paras"][0],
                    "kt": clean(strip_acute(plain(cols[0]))), "ru": clean(strip_acute(plain(cols[1])))})
    return out


def crosscheck(primary, mirror):
    a = [key(e["ru"]["text_raw"]) for e in primary]
    b = [key(m["ru"]) for m in mirror]
    sm = difflib.SequenceMatcher(None, a, b, autojunk=False)
    stats, diffs = Counter(), []
    for tag, i1, i2, j1, j2 in sm.get_opcodes():
        if tag == "equal":
            for i, j in zip(range(i1, i2), range(j1, j2)):
                ka, kb = key(primary[i]["kt"]["text_raw"]), key(mirror[j]["kt"])
                if ka == kb:
                    stats["kt_same"] += 1
                elif kb and (kb in ka or difflib.SequenceMatcher(None, ka, kb).ratio() > 0.9):
                    stats["kt_minor_diff"] += 1
                    diffs.append(("minor", primary[i], mirror[j]))
                else:
                    stats["kt_different"] += 1
                    diffs.append(("different", primary[i], mirror[j]))
        else:
            stats["only_primary"] += i2 - i1
            stats["only_mirror"] += j2 - j1
            for i in range(i1, i2):
                diffs.append(("only_primary", primary[i], None))
            for j in range(j1, j2):
                diffs.append(("only_mirror", None, mirror[j]))
    return stats, diffs


# ---------- 7. Отчёты ----------

def write_summary(all_entries, per_file, notes_by_file, cross):
    st = Counter(e["parse_status"] for e in all_entries)
    issues = Counter(i for e in all_entries for i in e["parse_issues"])
    notes = Counter(n for e in all_entries for n in e["parse_notes"])
    sections = Counter(e["section_uk"] for e in all_entries)
    n = len(all_entries)
    lines = ["# Фразеологический словарь — итог разбора", "",
             "Источник: `рус-крт-укр фраз-1/2` (основной), сверка с `крт-рус-укр фраз-1/2`.",
             "Украинская часть отброшена (09-owner-decisions.md), сохраняется только в `body_raw`.", "",
             "| Показатель | Значение |", "|---|---:|", f"| Записей | {n} |"]
    for f, c in per_file.items():
        lines.append(f"| — {f} | {c} |")
    lines += [f"| auto_parsed | {st['auto_parsed']} ({st['auto_parsed'] * 100 / n:.1f}%) |",
              f"| needs_review | {st['needs_review']} |",
              f"| Русских вариантов | {sum(len(e['ru']['variants']) for e in all_entries)} |",
              f"| Крымскотатарских вариантов | "
              f"{sum(len(s['variants']) for e in all_entries for s in e['kt']['senses'])} |",
              f"| Записей с несколькими значениями (1), 2)) | "
              f"{sum(1 for e in all_entries if len(e['kt']['senses']) > 1)} |", "",
              "## Замечания разбора (parse_issues → needs_review)", ""]
    lines += [f"- `{k}` — {v}" for k, v in issues.most_common()]
    lines += ["", "## Пометки (parse_notes, на статус не влияют)", ""]
    lines += [f"- `{k}` — {v}" for k, v in notes.most_common()]
    for f, c in notes_by_file.items():
        for k, v in c.items():
            lines.append(f"- `{k}` в {f} — {v} абзацев")
    lines += ["", "## Разделы (украинские буквы)", "",
              ", ".join(f"{k or '—'}: {v}" for k, v in sections.items()), "",
              "## Сверка с вариантом «крт-рус-укр»", "",
              "| Файл | КТ совпадает | Мелкие расхождения | КТ другой | Только в основном | Только в зеркале |",
              "|---|---:|---:|---:|---:|---:|"]
    for f, s in cross.items():
        lines.append(f"| {f} | {s['kt_same']} | {s['kt_minor_diff']} | {s['kt_different']} | "
                     f"{s['only_primary']} | {s['only_mirror']} |")
    lines += ["", "Сравнение — по буквам, без ударений, скобок, пунктуации и маркеров «или»/«я да».",
              "Подробности — CROSSCHECK.md.", "", "## Случайная выборка (30 записей)", ""]
    rnd = random.Random(42)
    for e in rnd.sample(all_entries, min(30, n)):
        lines.append(f"### {e['source_file']}, {e['location']} — {e['parse_status']} "
                     f"{' '.join(e['parse_issues'])}")
        lines.append(f"- исходник: {e['body_raw']}")
        lines.append(f"- ru: " + " | ".join(v["text"] for v in e["ru"]["variants"]) +
                     (f"  _вопросы:_ {', '.join(e['ru']['government'])}" if e["ru"]["government"] else "") +
                     (f"  _пометы:_ {', '.join(e['ru']['labels'])}" if e["ru"]["labels"] else "") +
                     (f"  _толкование:_ {'; '.join(e['ru']['glosses'])}" if e["ru"]["glosses"] else ""))
        for s in e["kt"]["senses"]:
            lines.append(f"- kt{' ' + str(s['number']) + ')' if s['number'] else ''}: " +
                         " | ".join(v["text"] for v in s["variants"]))
        if e["kt"]["labels"] or e["kt"]["glosses"]:
            lines.append(f"- kt пометы: {', '.join(e['kt']['labels'])}; пояснения: {'; '.join(e['kt']['glosses'])}")
        lines.append("")
    (OUT / "SUMMARY.md").write_text("\n".join(lines), encoding="utf-8")


def write_crosscheck(diffs_by_file):
    lines = ["# Сверка основного варианта (рус-крт-укр) с зеркальным (крт-рус-укр)", "",
             "Записи сопоставлены по русской части. Для каждой пары с разным крымскотатарским",
             "текстом показаны оба варианта. Решение, какой верен, — за редактором.", ""]
    for f, diffs in diffs_by_file.items():
        lines += [f"## {f}", ""]
        for kind in ("different", "minor", "only_primary", "only_mirror"):
            items = [d for d in diffs if d[0] == kind]
            if not items:
                continue
            lines += [f"### {kind} — {len(items)}", ""]
            for _, p, m in items:
                if p and m:
                    lines.append(f"- {p['location']} / зеркало {m['location']}: **{p['ru']['text_raw']}**  \n"
                                 f"  основной: {strip_acute(p['kt']['text_raw'])}  \n  зеркало: {m['kt']}")
                elif p:
                    lines.append(f"- {p['location']}: {p['body_raw']}")
                else:
                    lines.append(f"- зеркало {m['location']}: {m['kt']} // {m['ru']}")
            lines.append("")
    (OUT / "CROSSCHECK.md").write_text("\n".join(lines), encoding="utf-8")


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    all_entries, per_file, notes_by_file, cross, diffs_by_file = [], {}, {}, {}, {}
    for f, edition in PRIMARY.items():
        marker = BODY_START if f.endswith("фраз-1.docx") else None
        # Часть 1 начинается с «А» без заголовка, часть 2 продолжает «Н» из части 1.
        recs, fnotes = records(DOCX_DIR / f, marker, "А" if marker else "Н")
        entries = [parse_record(r, i, f, edition) for i, r in enumerate(recs, 1)]
        (OUT / (Path(f).stem + ".json")).write_text(
            json.dumps(entries, ensure_ascii=False, indent=1), encoding="utf-8")
        all_entries += entries
        per_file[f] = len(entries)
        notes_by_file[f] = fnotes
        mirror = mirror_pairs(DOCX_DIR / MIRROR[f], BODY_START if marker else None)
        cross[f], diffs_by_file[f] = crosscheck(entries, mirror)
        print(f, len(entries), dict(Counter(e["parse_status"] for e in entries)), dict(cross[f]))
    write_summary(all_entries, per_file, notes_by_file, cross)
    write_crosscheck(diffs_by_file)


if __name__ == "__main__":
    main()
