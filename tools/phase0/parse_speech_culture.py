"""Фаза 0: разбор пособий по культуре речи (папка `Уроки 1-99`).

1. «Къулагъыма ве козюме чалынгъан янълышлар» — «Культура крымскотатарской речи», 2015.
   Основная редакция — `Козюме ве къулагъыма чалынгъан янълышлар -1.doc` (2015-05-06):
     часть 1 — 41 «мевзу» (тема) и 100 «топлам» (подборок) нумерованных примеров ошибок:
       курсив — ошибочный вариант, жирный — правильный, обычный — пояснение;
     часть 2 — «ПРИЛОЖЕНИЕ N …»: клятва, одобрительные выражения, суеверия, приметы,
       сравнения, проклятия, аналитические и счётные слова, высказывания и диалоги:
       жирный — крымскотатарский, обычный (часто в скобках) — русский.
   Для сверки: `Козюме ве ...+ Приложения.doc` (2015-04-18) — приложения отдельно; разделы,
   которых нет в основной редакции, берутся оттуда с пометкой.
   `Козюме ве ... + Крт.-рус Фразеол.doc` — промежуточная редакция фразеологии, см.
   parse_phraseology_2015.py; здесь не разбирается.
2. «Вытяжка из этикета.doc» (2015-06-08) — выдержки из книги «Этикет крымских татар»: русский
   текст с крымскотатарскими формулами жирным («"[B:Селям алейкум!]" (Здравствуйте!)») и
   диалоги. Первые ~60 абзацев — предисловие к фразеологическому словарю, пропускаются.
3. «Вступ. Темат сл..doc» (2011) — только титул, вступление и правила разметки тематического
   словаря; статей нет. Разбор не нужен, отмечено в отчёте.

Запуск: python tools/phase0/parse_speech_culture.py
Результат: phase0/parsed/speech-culture/{errors,appendices,etiquette}.json, SUMMARY.md
"""

import json
import random
import re
from collections import Counter
from pathlib import Path

from parse_lessons import lang_score, norm, paragraphs
from parse_rus_krt import fold_stress, plain, strip_acute

ROOT = Path(r"D:\новая темка")
DOCX = ROOT / "phase0" / "docx"
DIR = DOCX / "lessons-1-99"
OUT = ROOT / "phase0" / "parsed" / "speech-culture"
# Основная редакция с 2026-10-16 — книга «Культура крымскотатарской речи / Нутукъ медениети»
# (2015-08-27, ноутбук). Редакция 2015-05 (`Уроки 1-99`) и приложения 2015-04 — для сверки;
# разделы приложений, которых нет в основной, берутся из них с пометкой, как раньше.
ERRORS_PATH = DOCX / "speech-2015" / "Культура речи.docx"
ERRORS_FILE = ERRORS_PATH.name
APPX_OLDER = [DIR / "Козюме ве къулагъыма чалынгъан янълышлар -1.docx", DIR / "Козюме ве ...+ Приложения.docx"]
ETIQUETTE = "Вытяжка из этикета.docx"           # выдержки 2015 — для сверки с 2026-10-16
# Основная с 2026-10-16 — книга целиком: М. А. Хайруддинов, С. М. Усеинов, «Этикет крымских татар.
# Эдепнаме», 4-е изд., 2016. Текст распознан со скана (OCR): формулы не выделены жирным, а стоят
# в «кавычках»; в крымскотатарском встречаются ошибки распознавания («таптатмагьан»).
ETIQUETTE_BOOK = DOCX / "etiquette-2016" / "Этикет крымтатар.docx"

TOPIC = re.compile(r"^\s*(\d{1,3})\s*-\s*\S+\s+(мевзу|топлам)\s*:?\s*(.*)$", re.I)
ITEM = re.compile(r"^\s*(\d{1,3})\s*\.\s*")
APPX = re.compile(r"^\s*ПРИЛОЖЕНИ[ЕЯ]?\s*(?:\(\s*ИЛЯВЕ\s*\))?\s*[N№]\s*(\d+)", re.I)
TOC_LINE = re.compile(r"(…{2,}|\.{4,})\s*\d*\s*$")       # строка оглавления: «… 1-инджи мевзу ……… 12»
MARKERS = re.compile(r"^(я да|или|ве ил\.?|ве иляхре|дословно|вариант|меселя|буквально|означающие)$", re.I)


def clean(s):
    s = re.sub(r"(?<=[а-яёъь])-\s+(?=[а-яёъь])", "", s)      # перенос: «ха- ным» → «ханым»
    return re.sub(r"\s+", " ", s).strip(" ,;:")


def unquote(s):
    return clean(s.strip(" «»„”“\"'.,;:–-"))


def runs_of(paras):
    out = []
    for p in paras:
        if out:
            out.append((" ", ""))
        out += p["runs"]
    return fold_stress(out)


def fragments(spans, want):
    """Слитные куски нужного оформления: want='I' — курсив без жирного, 'B' — жирный.
    Соседние куски через кавычки/пробелы/дефис переноса склеиваются."""
    frags, buf, gap = [], "", ""
    for t, k in spans:
        hit = ("B" in k) if want == "B" else ("I" in k and "B" not in k)
        if hit:
            buf += gap + t
            gap = ""
        elif buf and re.fullmatch(r"[\s«»„”“\"'-]*", t):
            gap += t
        else:
            if buf:
                frags.append(buf)
            buf, gap = "", ""
    if buf:
        frags.append(buf)
    out = []
    for f in frags:
        f2 = unquote(f)
        if len(re.findall(r"[а-яёА-ЯЁ]", f2)) >= 2 and not MARKERS.match(f2):
            out.append(f2)
    return out


def bold_with_tail(spans):
    """[(жирный фрагмент, обычный текст после него до следующего жирного)]."""
    out, buf, tail, gap = [], "", "", ""
    for t, k in spans:
        if "B" in k:
            if buf and not tail.strip(" «»„”“\"'-"):
                buf += tail + t                       # жирный, разорванный кавычкой/пробелом
            else:
                if buf:
                    out.append((buf, tail))
                buf = t
            tail = ""
        elif buf:
            tail += t
    if buf:
        out.append((buf, tail))
    res = []
    for frag, tail in out:
        f2 = unquote(frag)
        if len(re.findall(r"[а-яёА-ЯЁ]", f2)) >= 2 and not MARKERS.match(f2):
            res.append((f2, tail))
    return res


# ---------- 1. Ошибки ----------

def parse_errors(paras):
    start = next(i for i, p in enumerate(paras) if TOPIC.match(p["text"].strip()) and not TOC_LINE.search(p["text"]))
    end = next(i for i, p in enumerate(paras) if APPX.match(p["text"].strip()))
    items, group, cur = [], None, None

    def flush():
        if cur and cur["paras"]:
            spans = runs_of(cur["paras"])
            text = clean(plain(spans))
            wrong = [strip_acute(x) for x in fragments(spans, "I")]
            right = [x for x in fragments(spans, "B")]
            issues = []
            if not wrong:
                issues.append("no_wrong_variant")
            if not right:
                issues.append("no_right_variant")
            items.append({
                "id": f"{group['kind']}-{group['number']}-{cur['number']}",
                "group_kind": group["kind"], "group_number": group["number"], "group_title": group["title"],
                "number": cur["number"], "location": f"абзац {cur['paras'][0]['n']}",
                "text": strip_acute(text), "text_stressed": text,
                "wrong": wrong, "right": [strip_acute(x) for x in right], "right_stressed": right,
                "status": "needs_review" if issues else "auto_parsed", "issues": issues})

    for p in paras[start:end]:
        t = p["text"].strip()
        m = TOPIC.match(t)
        if m:
            flush()
            cur = None
            kind = "topic" if m.group(2).lower() == "мевзу" else "collection"
            group = {"kind": kind, "number": int(m.group(1)), "title": clean(m.group(3))}
            continue
        if group and group["kind"] == "topic" and cur is None and not ITEM.match(t) and \
                all("B" in k for x, k in p["runs"] if x.strip()):
            group["title"] = clean(group["title"] + " " + t)     # заголовок темы во 2-й строке
            continue
        m = ITEM.match(t)
        if m:
            flush()
            cur = {"number": int(m.group(1)), "paras": [p]}
        elif cur is not None:
            cur["paras"].append(p)
    flush()
    return [i for i in items if re.search(r"[а-яё]", i["text"].lower().split(".", 1)[-1])]


# ---------- 2. Приложения ----------

def is_heading(p):
    """Заголовок раздела — строка заглавными. В книге 2015-08 заголовки пронумерованы
    («1. ОДОБРИТЕЛЬНО-ПООЩРИТЕЛЬНЫЕ ВЫРАЖЕНИЯ», «8. ПРОКЛЯТИЯ»): номер не мешает, если после него не меньше
    шести букв, все заглавные."""
    t = p["text"].strip()
    body = ITEM.sub("", t)
    letters = [c for c in body if c.isalpha()]
    if ITEM.match(t) and len(letters) < 6:
        return False
    return 3 < len(t) < 100 and letters and sum(c.isupper() for c in letters) / len(letters) > 0.8


def parse_appendices(paras, source):
    start = next(i for i, p in enumerate(paras) if APPX.match(p["text"].strip()))
    sections, sec, appx = [], None, None
    for p in paras[start:]:
        t = p["text"].strip()
        if TOPIC.match(t) and TOC_LINE.search(t):    # оглавление в конце книги
            break
        m = APPX.match(t)
        if m:
            appx = int(m.group(1))
            sec = None
            continue
        if is_heading(p):
            if sec is not None and not sec["paras"]:
                sec["title"] = clean(sec["title"] + " " + t)
                continue
            sec = {"source_file": source, "appendix": appx, "title": clean(t), "paras": [],
                   "location": f"абзац {p['n']}"}
            sections.append(sec)
            continue
        if sec is None:
            sec = {"source_file": source, "appendix": appx, "title": "", "paras": [], "location": f"абзац {p['n']}"}
            sections.append(sec)
        sec["paras"].append(p)

    for s in sections:
        # Пункт — нумерованный абзац с продолжениями; без номеров — каждый абзац.
        groups, cur = [], None
        numbered = sum(1 for p in s["paras"] if ITEM.match(p["text"].strip())) >= 2
        for p in s["paras"]:
            if not numbered or ITEM.match(p["text"].strip()) or cur is None:
                cur = [p]
                groups.append(cur)
            else:
                cur.append(p)
        items = []
        for g in groups:
            spans = runs_of(g)
            kt = fragments(spans, "B")
            ru_text = clean(ITEM.sub("", "".join(t for t, k in spans if "B" not in k)))
            ru_text = re.sub(r"^\W+|\W+$", "", ru_text)
            if not kt and not ru_text:
                continue
            items.append({"location": f"абзац {g[0]['n']}", "kt": [strip_acute(x) for x in kt],
                          "kt_stressed": kt, "ru": strip_acute(re.sub(r"[()]", "", ru_text)).strip(),
                          "text": strip_acute(clean(plain(spans)))})
        s["items"] = items
        s["paragraph_numbers"] = [p["n"] for p in s["paras"]]
        del s["paras"]
    return sections


# ---------- 3. Этикет ----------

def parse_etiquette(paras):
    start = next(i for i, p in enumerate(paras) if "Вытяжки из книги" in p["text"])
    sections, sec = [], None
    for p in paras[start + 1:]:
        t = p["text"].strip()
        bold_only = all("B" in k for x, k in p["runs"] if x.strip())
        heading = bold_only and 3 < len(t) < 110 and not t.startswith(("-", "–", "\"", "«")) \
            and not re.search(r"[!?]$", t)
        if heading and (sec is None or sec["paras"]):
            sec = {"title": clean(t), "location": f"абзац {p['n']}", "paras": []}
            sections.append(sec)
            continue
        if heading and sec is not None and not sec["paras"]:
            sec["title"] = clean(sec["title"] + " " + t)
            continue
        if sec is None:
            sec = {"title": "", "location": f"абзац {p['n']}", "paras": []}
            sections.append(sec)
        sec["paras"].append(p)

    for s in sections:
        spans = runs_of(s["paras"])
        text = clean(plain(spans))
        formulas = []
        # Формула — жирный кусок; перевод — скобка сразу после него (до следующего жирного).
        skipped = 0
        for frag, tail in bold_with_tail(spans):
            frag = re.sub(r"\s*\($", "", frag).strip()
            kt_s, ru_s, uk_s = lang_score(frag)
            if ru_s > kt_s:                           # русская фраза, выделенная жирным
                skipped += 1
                continue
            item = {"kt": strip_acute(frag), "kt_stressed": frag}
            m = re.match(r"^[\s\"»”“'!?.,]*\(([^()]{2,200})\)", tail)
            if m and not re.search(r"къ|гъ|нъ|дж", m.group(1)):
                item["ru"] = clean(re.sub(r"^(по-русски|буквально|дословно|означающие)\s*:\s*", "", m.group(1), flags=re.I))
            formulas.append(item)
        dialogue = sum(1 for p in s["paras"] if re.match(r"^\s*[-–]", p["text"]))
        s["text"] = strip_acute(text)
        s["formulas"] = formulas
        s["russian_bold_skipped"] = skipped
        s["type"] = "dialogue" if dialogue >= 2 and dialogue / len(s["paras"]) >= 0.3 else "text"
        s["paragraph_numbers"] = [p["n"] for p in s["paras"]]
        del s["paras"]
    return [s for s in sections if s["text"]]


def parse_etiquette_book(paras):
    """Полная книга (OCR). Раздел — от заголовка до заголовка; заголовок — строка заглавными.
    Формула — «…» с крымскотатарским текстом; перевод — скобка сразу после кавычек."""
    sections, sec = [], None
    for p in paras:
        t = p["text"].strip()
        letters = [c for c in t if c.isalpha()]
        heading = 5 < len(t) < 120 and len(letters) >= 5 and sum(c.isupper() for c in letters) / len(letters) > 0.8
        if heading:
            if sec is not None and not sec["paras"]:
                sec["title"] = clean(sec["title"] + " " + t)
                continue
            sec = {"title": clean(t), "location": f"абзац {p['n']}", "paras": []}
            sections.append(sec)
            continue
        if sec is None:
            sec = {"title": "", "location": f"абзац {p['n']}", "paras": []}
            sections.append(sec)
        sec["paras"].append(p)
    out = []
    for s in sections:
        text = clean(" ".join(p["text"] for p in s["paras"]))
        if not text:
            continue
        formulas = []
        for m in re.finditer(r"«([^«»]{2,200})»\s*(?:\(([^()]{2,200})\))?", text):
            kt = clean(m.group(1))
            kt_s, ru_s, _ = lang_score(kt)
            if kt_s <= ru_s:
                continue
            item = {"kt": strip_acute(kt), "kt_stressed": kt}
            if m.group(2) and not re.search(r"къ|гъ|нъ|дж", m.group(2)):
                item["ru"] = clean(re.sub(r"^(по-русски|буквально|дословно|означающие)\s*:\s*", "", m.group(2), flags=re.I))
            formulas.append(item)
        dialogue = sum(1 for p in s["paras"] if re.match(r"^\s*[-–]", p["text"]))
        out.append({"title": s["title"], "location": s["location"], "text": strip_acute(text), "formulas": formulas,
                    "russian_bold_skipped": 0, "ocr": True,
                    "type": "dialogue" if dialogue >= 2 and dialogue / len(s["paras"]) >= 0.3 else "text",
                    "paragraph_numbers": [p["n"] for p in s["paras"]]})
    return out


# ---------- 4. Отчёт ----------

def main():
    OUT.mkdir(parents=True, exist_ok=True)
    p_err = paragraphs(ERRORS_PATH)
    errors = parse_errors(p_err)
    appx = parse_appendices(p_err, ERRORS_FILE)
    def title_key(t):                             # «1. ПРИМЕТЫ (АЛЯМЕТЛЕР)» = «ПРИМЕТЫ "АЛЯМЕТЛЕР"»
        return norm(re.sub(r"^\s*(?:[IVX]+|\d+)\s*\.\s*", "", t))[:20]

    have = {title_key(s["title"]) for s in appx}
    have_items = {norm(" ".join(x["kt"]))[:15] for s in appx for x in s["items"] if x["kt"]}

    def mostly_present(sec):                      # раздел без заголовка или с другим заголовком — по пунктам
        keys = [norm(" ".join(x["kt"]))[:15] for x in sec["items"] if x["kt"]]
        return bool(keys) and sum(k in have_items for k in keys) / len(keys) >= 0.5

    added = []
    for older in APPX_OLDER:                      # разделы, которых нет в основной, — из ранних редакций
        for s in parse_appendices(paragraphs(older), older.name):
            if title_key(s["title"]) not in have and s["items"] and not mostly_present(s):
                s["note"] = f"раздел есть только в более ранней редакции ({older.name})"
                added.append(s)
                have.add(title_key(s["title"]))
                have_items.update(norm(" ".join(x["kt"]))[:15] for x in s["items"] if x["kt"])
    appx_all = appx + added
    etiq = parse_etiquette_book(paragraphs(ETIQUETTE_BOOK))

    for name, data in (("errors", errors), ("appendices", appx_all), ("etiquette", etiq)):
        (OUT / f"{name}.json").write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")

    st = Counter(i["status"] for i in errors)
    iss = Counter(x for i in errors for x in i["issues"])
    groups = Counter(i["group_kind"] for i in errors)
    topics = {(i["group_kind"], i["group_number"]): i["group_title"] for i in errors}
    L = ["# Пособия по культуре речи — итог разбора", "",
         "## 1. «Къулагъыма ве козюме чалынгъан янълышлар» (2015) — ошибки", "",
         f"Источник: `{ERRORS_FILE}`. Курсив — ошибка, жирный — правильный вариант, обычный — пояснение.", "",
         "| Показатель | Значение |", "|---|---:|",
         f"| Примеров | {len(errors)} |",
         f"| — в темах («мевзу», {len({k for k in topics if k[0] == 'topic'})}) | {groups['topic']} |",
         f"| — в подборках («топлам», {len({k for k in topics if k[0] == 'collection'})}) | {groups['collection']} |",
         f"| Найдены и ошибка, и правильный вариант | {st['auto_parsed']} |",
         f"| На проверку | {st['needs_review']} ({', '.join(f'{k} {v}' for k, v in iss.items())}) |", "",
         "Темы:", ""]
    L += [f"- {n}. {t}" for (k, n), t in sorted(topics.items()) if k == "topic"]
    L += ["", "Выборка:", ""]
    rnd = random.Random(1)
    for i in rnd.sample(errors, min(12, len(errors))):
        L.append(f"- [{i['id']}] ошибка: {' | '.join(i['wrong'])} → верно: {' | '.join(i['right'])}  \n  _{i['text'][:220]}_")
    L += ["", "## 2. Приложения к пособию", "",
          f"Основная редакция — `{ERRORS_FILE}`; из ранних редакций добавлены разделы, которых в ней нет "
          f"({len(added)}): " + "; ".join(s["title"] for s in added) + ".", "",
          "| Прил. | Раздел | Пунктов | С крымскотатарским (жирным) |", "|---:|---|---:|---:|"]
    for s in appx_all:
        L.append(f"| {s['appendix'] or ''} | {s['title'][:70] or '—'}{' *' if s.get('note') else ''} | "
                 f"{len(s['items'])} | {sum(1 for x in s['items'] if x['kt'])} |")
    L += ["", "\\* — раздел из ранней редакции приложений.", "",
          "## 3. «Этикет крымских татар. Эдепнаме» (4-е изд., 2016, OCR) — речевой этикет", "",
          f"Разделов: {len(etiq)} (диалогов {sum(1 for s in etiq if s['type'] == 'dialogue')}); "
          f"крымскотатарских формул: {sum(len(s['formulas']) for s in etiq)}, "
          f"из них с русским переводом в скобках: {sum(1 for s in etiq for f in s['formulas'] if 'ru' in f)}; "
          f"русских фраз, выделенных жирным, отсеяно: {sum(s['russian_bold_skipped'] for s in etiq)}.", "",
          "| Раздел | Тип | Формул |", "|---|---|---:|"]
    for s in etiq:
        L.append(f"| {s['title'][:80] or '—'} | {s['type']} | {len(s['formulas'])} |")
    L += ["", "Выборка формул:", ""]
    fs = [f for s in etiq for f in s["formulas"]]
    for f in rnd.sample(fs, min(15, len(fs))):
        L.append(f"- {f['kt']}" + (f" — {f['ru']}" if f.get("ru") else ""))
    L += ["", "## 4. «Вступ. Темат сл.» (2011)", "",
          "В файле только титул, вступление и раздел «Построение словаря» (правила разметки) для",
          "«Мевзулар боюнджа русча-къырымтатарджа окъув лугъаты» (С. М. Усеинов, Э. У. Бекиров,",
          "2011, 50+ тем). Статей словаря в архиве нет — вопрос владельцу.", ""]
    (OUT / "SUMMARY.md").write_text("\n".join(L), encoding="utf-8")
    print("errors", len(errors), dict(st), "appx sections", len(appx_all), "added", len(added),
          "etiquette", len(etiq), "formulas", len(fs))


if __name__ == "__main__":
    main()
