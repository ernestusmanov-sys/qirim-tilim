"""Фаза 0: разбор «Сейран оджанынъ дерслери» — уроков из газеты «Маариф ишлери» (2006–2014).

Уроки — не учебный курс по шагам, а газетные полосы: в каждой рассказы, стихи, статьи,
пословицы, фразеологизмы, разбор ошибок, правописание. По ТЗ (разделы 2, 16–17) уроки
приложения собирает администратор в конструкторе, а материалы владельца — источник текстов,
примеров и тематических групп. Поэтому здесь разбор «урок → рубрика → блок» с типом блока
и с выделением пар «крымскотатарский – русский» там, где они явно размечены.

Основные редакции — самые поздние по дате (правило 09-owner-decisions.md):
  Уроки 1-48.docx   (2018-01-24) — уроки 1–42 книгой, номер урока словами («ОТУЗ СЕКИЗИНДЖИ
                                    ДЕРС» = 38), у урока 2 заголовка нет — по оглавлению книги;
                                    43–48 с заголовками «43 Къыркъ учюнджи дерс»;
  Уроки 49-60.docx  (2018-01-24) — уроки 49–60, в конце — предисловие и оглавление книги;
  Уроки 61-100.docx (2018-01-24) — уроки 61–100;
  Урок 101/102.docx (2014-04)    — уроки 101–102 (в сводных файлах их нет).
Для сверки: отдельные файлы «Урок 62…99» (2011–2015) и «Seyran ocanin dersleri (1-42)
kir/lat» (2010) — ранняя редакция уроков 1–42, кириллица и параллельная латиница.

Запуск: python tools/phase0/parse_lessons.py
Результат: phase0/parsed/lessons/<файл>.json, SUMMARY.md
"""

import difflib
import json
import re
from collections import Counter, defaultdict
from pathlib import Path

import docx
from docx.table import Table
from docx.text.paragraph import Paragraph

from parse_rus_krt import fold_stress, plain, strip_acute
from survey import run_kind

ROOT = Path(r"D:\новая темка")
LESSONS = ROOT / "phase0" / "docx" / "lessons-1-99"
DERSLERI = ROOT / "phase0" / "docx" / "seyran-dersleri"
OUT = ROOT / "phase0" / "parsed" / "lessons"

PRIMARY = {"Уроки 1-48.docx": "2018-01-24", "Уроки 49-60.docx": "2018-01-24",
           "Уроки 61-100.docx": "2018-01-24", "Урок 101.docx": "2014-04-19",
           "Урок 102.docx": "2014-04-12"}
FIXED_LESSON = {"Урок 101.docx": 101, "Урок 102.docx": 102}
TOC_FILE = "Уроки 49-60.docx"

LESSON_HEAD = re.compile(r"(?i)^\s*(?:(\d{1,3})\s*[-–]?\s*[а-яёъ]*\s+)?(?:[а-яёъ]+\s+){0,3}дерс\s*\.?$"
                         r"|^\s*урок\s*(\d{1,3})\s*$")
TOC_LINE = re.compile(r"^\s*(\d{1,3})\s*-\s*[а-яёъ]+\s+дерс\.?\s*(.*?)[\s.…]*\d*\s*$")
BACK_MATTER = re.compile(r"^\s*(Мундеридже|Аннотация)\s*$")
KNOWN_RUBRIC = re.compile(r"(?i)^(аталар сёзлери|фразеологизмлер|готовые реч[еи]вые|догъру яз|"
                          r"терджиме эткенде|девлет тилини ана тили|къулагъыма ве козюме|козюме ве къулагъыма|"
                          r"язгъанда янълышмайыкъ|бал киби татлы тилимиз|лугъатчыкъ)")
TYPE_BY_TITLE = [
    ("proverbs", re.compile(r"(?i)аталар сёз|икметли сёз")),
    ("phraseology", re.compile(r"(?i)фразеолог")),
    ("speech_units", re.compile(r"(?i)реч[еи]в\w* един")),
    ("corrections", re.compile(r"(?i)янълыш|догъру яз|терджиме эткенде")),
    ("vocabulary", re.compile(r"(?i)лугъатчыкъ|терминлер|сёзлер$|сёзлери$|адлары$")),
]
PAIR = re.compile(r"\s[–—-]\s")
KT_MARK = re.compile(r"къ|гъ|нъ|дж|[ыю]\w*(мыз|ымыз|лар|лер)\b", re.I)
RU_MARK = re.compile(r"\b(и|в|на|не|что|это|как|для|по|от|с|к|у|о|из|за|он|она|они|мы|вы|я)\b", re.I)


# ---------- 1. Документ → поток абзацев (с таблицами в порядке документа) ----------

def paragraphs(path):
    d = docx.Document(path)
    out = []
    for n, child in enumerate(d.element.body.iterchildren()):
        tag = child.tag.rsplit("}", 1)[-1]
        if tag == "p":
            out.append((Paragraph(child, d), False))
        elif tag == "tbl":
            for row in Table(child, d).rows:
                for cell in row.cells:
                    for p in cell.paragraphs:
                        out.append((p, True))
    res, gap = [], True
    for i, (p, in_table) in enumerate(out, 1):
        runs = [(r.text, run_kind(r).replace("^", "")) for r in p.runs if r.text]
        text = plain(runs)
        if not text.strip():
            gap = True
            continue
        res.append({"n": i, "runs": runs, "text": text, "in_table": in_table, "gap_before": gap,
                    "style": p.style.name if p.style is not None else ""})
        gap = False
    return res


def bold_share(runs):
    letters = [(c, k) for t, k in runs for c in t if c.isalpha()]
    return sum("B" in k for _, k in letters) / len(letters) if letters else 0


def norm(s):
    return re.sub(r"[^а-яёa-z0-9]", "", strip_acute(s).lower())


# ---------- 2. Оглавление книги (уроки 1–60) ----------

def read_toc():
    paras = paragraphs(LESSONS / TOC_FILE)
    start = next(i for i, p in enumerate(paras) if p["text"].strip() == "Мундеридже")
    toc, cur = {}, None
    for p in paras[start + 1:]:
        t = p["text"].strip()
        if t == "Аннотация":
            break
        m = TOC_LINE.match(t)
        if m:
            cur = int(m.group(1))
            toc[cur] = [m.group(2).strip(" .…")]
        elif cur is not None:
            toc[cur].append(re.sub(r"[\s.…]*\d*$", "", t).strip(" .…"))
    return toc


# ---------- 3. Разрезка на урок → рубрика → блок ----------

NUM_WORDS = [("йигирми", 20), ("йигирм", 20), ("отуз", 30), ("къыркъ", 40), ("элли", 50), ("алтмыш", 60),
             ("етмиш", 70), ("сексен", 80), ("докъсан", 90), ("юз", 100), ("он", 10),
             ("бир", 1), ("эки", 2), ("учь", 3), ("учю", 3), ("дёрт", 4), ("дёрд", 4), ("беш", 5),
             ("алты", 6), ("еди", 7), ("секиз", 8), ("докъуз", 9)]


def kt_number(words):
    """«отуз секизинджи» → 38, «къыркъынджы» → 40, «биринджи» → 1."""
    total = 0
    for w in words.lower().split():
        for stem, v in NUM_WORDS:
            if w.startswith(stem):
                total += v
                break
        else:
            return None
    return total or None


def is_rubric(p):
    t = p["text"].strip()
    if not (3 <= len(t) <= 150) or LESSON_HEAD.match(t) or re.match(r"^\d+\s*[.)]\s", t):
        return False
    if KNOWN_RUBRIC.match(t):
        return True
    if PAIR.search(t) and bold_share(p["runs"]) < 1:
        return False
    return bold_share(p["runs"]) >= 0.9 and not re.match(r"^\s*[-–]", t)


def toc_match(title, toc, after):
    """Номер урока (> after), у которого заглавие или подзаголовок совпадает с рубрикой."""
    k = norm(title)
    if len(k) < 8:
        return None
    for n in sorted(toc):
        if n <= after:
            continue
        for t in toc[n]:
            kt = norm(t)
            if len(kt) >= 8 and (k.startswith(kt[:30]) or kt.startswith(k[:30])):
                return n
        if n > after + 3:                       # уроки идут по порядку — далеко не ищем
            break
    return None


def heading_groups(paras):
    """Индексы абзацев-рубрик. Подряд идущие жирные строки без пустой строки между ними —
    одна группа: 1–2 строки — заголовок (склеивается), 3 и больше — текст, набранный
    жирным (стихи, молитва). Известные рубрики — заголовок всегда."""
    heads, i = {}, 0
    while i < len(paras):
        if not is_rubric(paras[i]):
            i += 1
            continue
        j = i + 1
        while j < len(paras) and is_rubric(paras[j]) and not paras[j]["gap_before"]:
            j += 1
        group = list(range(i, j))
        known = [k for k in group if KNOWN_RUBRIC.match(paras[k]["text"].strip())]
        if len(group) <= 2:
            heads[i] = group
        elif known:
            for k in known:
                heads[k] = [k]
        i = j
    return heads


def segment(file_name, paras, toc):
    units, lesson, phase = [], FIXED_LESSON.get(file_name), "body"
    if file_name == "Уроки 1-48.docx":
        phase = "front_matter"
    cur = None
    heads = heading_groups(paras)
    skip = {k for g in heads.values() for k in g[1:]}
    explicit = set()                                  # уроки, у которых в файле есть свой заголовок
    for p in paras:
        t = p["text"].strip()
        m = LESSON_HEAD.match(t)
        if m and len(t) < 50:
            num = m.group(1) or m.group(2)
            v = int(num) if num else kt_number(re.sub(r"(?i)\s*дерс\s*\.?$", "", t))
            if v:
                explicit.add(v)

    def new_unit(rubric, para):
        nonlocal cur
        cur = {"source_file": file_name, "edition_date": PRIMARY[file_name], "lesson": lesson,
               "part": phase, "rubric": rubric, "location": f"абзац {para['n']}", "paras": []}
        units.append(cur)

    for i, p in enumerate(paras):
        if i in skip:
            continue
        t = p["text"].strip()
        if BACK_MATTER.match(t):
            phase, lesson = "back_matter", None
            new_unit(t, p)
            continue
        m = LESSON_HEAD.match(t) if phase != "back_matter" else None
        if m and len(t) < 50:
            num = m.group(1) or m.group(2)
            spelled = None if num else kt_number(re.sub(r"(?i)\s*дерс\s*\.?$", "", t))
            lesson = int(num) if num else spelled or (lesson or 0) + 1
            phase = "body"
            new_unit(None, p)
            cur["lesson_heading"] = t
            if not num and not spelled:
                cur["lesson_number_inferred"] = True
            continue
        if i in heads:
            title = " ".join(paras[k]["text"].strip() for k in heads[i])
            if file_name == "Уроки 1-48.docx" and phase != "back_matter":
                n = toc_match(title, toc, lesson or 0)
                # По оглавлению — только урок без своего заголовка и только на шаг вперёд.
                # Заглавие, которое есть и у текущего урока («Тойларымыз акъкъында фикирлер»
                # повторяется в уроках 10–16), урок не переключает.
                own = [norm(x)[:30] for x in toc.get(lesson or 0, []) if norm(x)]
                k = norm(title)
                if (n is not None and n == (lesson or 0) + 1 and n not in explicit
                        and not any(k.startswith(o) or o.startswith(k[:30]) for o in own)):
                    lesson, phase = n, "body"
            new_unit(title, p)
            continue
        if cur is None:
            new_unit(None, p)
        cur["paras"].append(p)
    return units


# ---------- 4. Тип блока и пары ----------

PARSED = ROOT / "phase0" / "parsed"
_LEX = {}


def lexicon(lang):
    """Слова заглавий разобранных словарей: kt — крт.-рус., ru — рус.-крт. (полные слова и основы)."""
    if lang not in _LEX:
        words_ = set()
        for f in (PARSED / ("krt-rus" if lang == "kt" else "rus-krt")).glob("*.json"):
            for e in json.load(open(f, encoding="utf-8")):
                for w in re.findall(r"[а-яёъь]+", strip_acute(e["headword"]["lemma"]).lower()):
                    words_.add(w)
        stems = {w[:5] for w in words_ if len(w) >= 5}
        _LEX[lang] = (words_, stems)
    return _LEX[lang]


def lang_score(text):
    """(kt, ru, uk): доля слов, найденных в словаре языка; украинский — по буквам і ї є ґ ’."""
    ws = re.findall(r"[а-яёъьіїєґi’']+", strip_acute(text).lower())
    if not ws:
        return 0, 0, 0
    uk = sum(1 for w in ws if re.search(r"[іїєґ’']|[а-яё]i|i[а-яё]", w)) / len(ws)
    out = []
    for lang in ("kt", "ru"):
        full, stems = lexicon(lang)
        out.append(sum(1 for w in ws if w in full or (len(w) >= 5 and w[:5] in stems)) / len(ws))
    kt = out[0] + (0.5 if re.search(r"къ|гъ|нъ|дж", text.lower()) else 0)
    return kt, out[1], uk


def orient(parts):
    """Части строки «a – b [– c]» → (кт, ру, перевёрнуто ли). Украинская часть отбрасывается."""
    scored = [(p, *lang_score(p)) for p in parts]
    rest = [x for x in scored if x[3] < 0.3] or scored
    if len(rest) == 1:
        return rest[0][0], "", False
    kt = max(rest, key=lambda x: x[1] - x[2])
    ru_cands = [x for x in rest if x is not kt]
    ru = max(ru_cands, key=lambda x: x[2] - x[1])
    return kt[0], ru[0], parts.index(kt[0]) > parts.index(ru[0])


def lang_of(text):
    kt = len(KT_MARK.findall(text))
    ru = len(RU_MARK.findall(text))
    words = max(1, len(text.split()))
    if kt / words > 0.05 and ru / words > 0.08:
        return "mixed"
    if kt / words > 0.03 or (ru / words < 0.05 and words > 3):
        return "kt"
    return "ru"


def split_parts(text):
    """«яблоня – алма тереги – яблуня» → три части (тире с пробелами вокруг)."""
    return [clean(x) for x in PAIR.split(text) if clean(x)]


def split_pair(runs):
    """«[B:кт] – ру»: левая часть до первого тире после жирного текста."""
    spans = fold_stress(runs)
    text = plain(spans)
    for m in PAIR.finditer(text):
        left = text[:m.start()]
        right = text[m.end():]
        if left.strip() and right.strip():
            pos, lb = 0, 0
            for t, k in spans:
                seg = t[:max(0, min(len(t), m.start() - pos))]
                lb += sum(1 for c in seg if c.isalpha() and "B" in k)
                pos += len(t)
            letters = sum(1 for c in left if c.isalpha())
            return {"kt": clean(left), "ru": clean(right),
                    "kt_bold": bool(letters) and lb / letters > 0.6}
    return None


def clean(s):
    return re.sub(r"\s+", " ", s).strip(" ;,")


def classify(unit):
    lines = [p["text"].strip() for p in unit["paras"]]
    title = unit["rubric"] or ""
    if not lines:
        return "lesson_heading" if unit.get("lesson_heading") else "heading_only"
    for typ, rx in TYPE_BY_TITLE:
        if rx.search(title):
            return typ
    n = len(lines)
    pairs = sum(1 for p in unit["paras"] if (sp := split_pair(p["runs"])) and sp["kt_bold"])
    if pairs >= 2 and pairs / n >= 0.5:
        return "pair_list"
    if sum(1 for l in lines if re.match(r"^\d+\s*[.)]", l)) / n >= 0.5 and n >= 2:
        return "exercise"
    if sum(1 for l in lines if re.match(r"^[-–—]", l)) / n >= 0.4 and n >= 2:
        return "dialogue"
    if n >= 4 and sum(1 for l in lines if len(l) <= 70) / n >= 0.75:
        return "poem"
    return "prose"


PAIR_TYPES = {"proverbs", "phraseology", "speech_units", "pair_list", "vocabulary"}


def finish(unit):
    unit["type"] = classify(unit)
    text = " ".join(p["text"] for p in unit["paras"])
    unit["lang"] = lang_of(text) if text.strip() else None
    unit["text"] = [strip_acute(plain(fold_stress(p["runs"]))).strip() for p in unit["paras"]]
    unit["stressed_text"] = [plain(fold_stress(p["runs"])).strip() for p in unit["paras"]]
    if unit["type"] in PAIR_TYPES:
        items = []
        for p in unit["paras"]:
            sp = split_pair(p["runs"])
            if sp:
                stressed = plain(fold_stress(p["runs"]))
                parts = split_parts(stressed)
                if len(parts) >= 3 or not sp["kt_bold"]:
                    kt, ru, flipped = orient(parts if len(parts) >= 3 else [sp["kt"], sp["ru"]])
                else:
                    kt, ru, flipped = orient([sp["kt"], sp["ru"]])
                item = {"kt": strip_acute(kt), "kt_stressed": kt, "ru": strip_acute(ru),
                        "location": f"абзац {p['n']}"}
                if flipped:
                    item["order"] = "ru_first"
                if len(parts) >= 3:
                    item["parts_in_source"] = len(parts)
                issues = []
                if not item["ru"]:
                    issues.append("no_ru")
                if any(x.count("(") != x.count(")") for x in (item["kt"], item["ru"])):
                    issues.append("unbalanced_parens")      # чаще всего — пара разорвана переносом строки
                if len(parts) > 3:
                    issues.append("several_pairs_in_line")
                item["status"] = "needs_review" if issues else "auto_parsed"
                if issues:
                    item["issues"] = issues
                items.append(item)
            elif items and p["text"][:1].isspace() and not p["text"].strip()[:1].isupper():
                items[-1]["ru"] = clean(items[-1]["ru"] + " " + strip_acute(p["text"]))   # перенос строки
        unit["items"] = items
    unit["in_table"] = any(p["in_table"] for p in unit["paras"])
    unit["paragraph_numbers"] = [p["n"] for p in unit["paras"]]
    del unit["paras"]
    return unit


# ---------- 5. Сверка редакций ----------

def words(texts):
    return re.findall(r"[а-яёa-z]+", strip_acute(" ".join(texts)).lower())


def compare_separate(units):
    """Отдельные файлы «Урок N» против урока N в сводном файле."""
    by_lesson = defaultdict(list)
    for u in units:
        if u["lesson"] is not None and u["source_file"] == "Уроки 61-100.docx":
            by_lesson[u["lesson"]] += [u["rubric"] or ""] + u["text"]
    rows = []
    for f in sorted(LESSONS.glob("Урок*.docx"), key=lambda x: (len(x.stem), x.stem)):
        if f.name in PRIMARY:
            continue
        m = re.search(r"(\d+)", f.stem)
        n = int(m.group(1))
        sep = [p["text"] for p in paragraphs(f)]
        a, b = words(sep), words(by_lesson.get(n, []))
        ratio = difflib.SequenceMatcher(None, a, b, autojunk=False).ratio() if a and b else 0
        rows.append((f.name, n, len(a), len(b), ratio))
    return rows


def compare_dersleri(units):
    book = [t for u in units if u["source_file"] == "Уроки 1-48.docx" and (u["lesson"] or 99) <= 42
            for t in u["text"]]
    kir = [strip_acute(p["text"]).strip() for p in paragraphs(DERSLERI / "Seyran ocanin dersleri (1-42) kir.docx")]
    lat = paragraphs(DERSLERI / "Seyran ocanin dersleri (1-42) lat.docx")
    kb = {norm(t) for t in book if len(norm(t)) > 20}
    kk = {norm(t) for t in kir if len(norm(t)) > 20}
    return {"book_paras": len(kb), "kir_paras": len(kk), "common": len(kb & kk),
            "only_book": len(kb - kk), "only_kir": len(kk - kb), "lat_paras": len(lat)}


# ---------- 6. Отчёт ----------

def main():
    OUT.mkdir(parents=True, exist_ok=True)
    toc = read_toc()
    all_units = []
    for f in PRIMARY:
        units = [finish(u) for u in segment(f, paragraphs(LESSONS / f), toc)]
        (OUT / (Path(f).stem + ".json")).write_text(json.dumps(units, ensure_ascii=False, indent=1),
                                                    encoding="utf-8")
        all_units += units
        print(f, len(units), dict(Counter(u["type"] for u in units)), flush=True)

    body = [u for u in all_units if u["part"] == "body"]
    lessons = sorted({u["lesson"] for u in body if u["lesson"] is not None})
    missing = [n for n in range(1, 103) if n not in lessons]
    types = Counter(u["type"] for u in body)
    items = Counter()
    for u in body:
        items[u["type"]] += len(u.get("items", []))
    rubrics = Counter(re.sub(r"\s+", " ", u["rubric"]).strip(" .!:")[:60] for u in body if u["rubric"])
    sep_rows = compare_separate(all_units)
    der = compare_dersleri(all_units)

    L = ["# Уроки «Сейран оджанынъ дерслери» — итог разбора", "",
         "Основные редакции: `Уроки 1-48`, `Уроки 49-60`, `Уроки 61-100` (2018-01-24), `Урок 101/102` (2014).",
         "В книжной части `Уроки 1-48` номера уроков написаны словами («ОТУЗ СЕКИЗИНДЖИ ДЕРС» = 38);",
         "у урока 2 заголовка нет — он найден по оглавлению книги (`Мундеридже` в `Уроки 49-60`).",
         "Блок — рубрика (жирный заголовок в 1–2 строки) и абзацы до следующей рубрики.",
         "Направление пар («КТ – РУ» или «РУ – КТ – УКР») определено по словарям Фазы 0; украинское отброшено.", "",
         "| Показатель | Значение |", "|---|---:|",
         f"| Уроков найдено | {len(lessons)} (из 102) |",
         f"| Не найдены | {', '.join(map(str, missing)) or '—'} |",
         f"| Блоков в уроках | {len(body)} |",
         f"| Блоков вне уроков (вступление, оглавление, аннотация) | {len(all_units) - len(body)} |",
         f"| Пар «КТ – РУ» извлечено | {sum(items.values())} |",
         f"| — из них на проверку (разрыв строки, несколько пар в строке, нет перевода) | "
         f"{sum(1 for u in body for it in u.get('items', []) if it['status'] == 'needs_review')} |",
         f"| — записаны в источнике как «РУ – КТ» | "
         f"{sum(1 for u in body for it in u.get('items', []) if it.get('order') == 'ru_first')} |", "",
         "## Типы блоков", "", "| Тип | Блоков | Пар |", "|---|---:|---:|"]
    names = {"prose": "текст (проза)", "poem": "стихи", "dialogue": "диалог", "exercise": "упражнение",
             "proverbs": "пословицы", "phraseology": "фразеологизмы", "speech_units": "готовые речевые единицы",
             "corrections": "разбор ошибок / правописание", "vocabulary": "словарик, тематические слова",
             "pair_list": "список «КТ – РУ» без рубрики", "heading_only": "только заголовок"}
    for t, c in types.most_common():
        L.append(f"| {names.get(t, t)} | {c} | {items.get(t, 0) or ''} |")
    L += ["", "## Язык блоков (эвристика)", "",
          ", ".join(f"{k}: {v}" for k, v in Counter(u["lang"] for u in body).most_common()), "",
          "## Частые рубрики", ""]
    L += [f"- {r} — {c}" for r, c in rubrics.most_common(40) if c > 1]
    L += ["", "## Уроки", "", "| Урок | Файл | Заглавие по оглавлению | Блоков | Типы | Пар |",
          "|---:|---|---|---:|---|---:|"]
    for n in lessons:
        us = [u for u in body if u["lesson"] == n]
        tt = Counter(u["type"] for u in us)
        L.append(f"| {n} | {us[0]['source_file']} | {(toc.get(n) or [''])[0][:50]} | {len(us)} | "
                 + ", ".join(f"{names.get(k, k)} {v}" for k, v in tt.most_common()) +
                 f" | {sum(len(u.get('items', [])) for u in us)} |")
    L += ["", "## Сверка: отдельные файлы «Урок N» и сводный `Уроки 61-100`", "",
          "Сходство — доля совпадающей последовательности слов (1.0 — тексты совпадают).", "",
          "| Файл | Урок | Слов в отдельном | Слов в сводном | Сходство |", "|---|---:|---:|---:|---:|"]
    for f, n, a, b, r in sep_rows:
        L.append(f"| {f} | {n} | {a} | {b} | {r:.2f} |")
    L += ["", "## Сверка: `Seyran ocanin dersleri (1-42)` (2010) и книжная часть `Уроки 1-48` (2018)", "",
          f"Абзацев длиннее 20 букв: в книге {der['book_paras']}, в редакции 2010 г. (кириллица) {der['kir_paras']}; "
          f"совпадают дословно {der['common']}, только в книге {der['only_book']}, только в 2010 {der['only_kir']}.",
          f"Латинская версия 2010 г.: {der['lat_paras']} абзацев — параллельный текст для связки",
          "кириллица ↔ латиница (раздел 9 ТЗ), но как источник, а не правило транслитерации.", ""]
    (OUT / "SUMMARY.md").write_text("\n".join(L), encoding="utf-8")
    print("lessons", len(lessons), "missing", missing, "items", sum(items.values()))


if __name__ == "__main__":
    main()
