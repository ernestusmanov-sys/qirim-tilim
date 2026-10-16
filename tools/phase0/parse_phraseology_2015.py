"""Фаза 0: разбор крымскотатарско-русского фразеологического словаря, редакция 2015 г.

Источник — `Уроки 1-99\\Фраз сл копия.doc` (2015-05-11): одна таблица в один столбец,
строка = запись «крымскотатарская фраза – русская фраза», порядок — по крымскотатарскому
алфавиту. Это самая поздняя редакция фразеологии (решение 2026-10-14, по тому же правилу,
что и для рус.-крт. словаря). Более ранние редакции — только для сверки:
  2012 — `рус-крт-укр фраз-1/2` (parse_phraseology.py → parsed/phraseology/2012/);
  2015-04-23 — `Козюме ве ... + Крт.-рус Фразеол.` (промежуточная, без сортировки; не разбирается).

Разметка зеркальна редакции 2012 г.:
  жирный          — крымскотатарская фраза; жирный курсив — ударение или пояснение в скобках;
  курсив          — внутри КТ: «я да», «шиведе:», «ве ил.», «лакъ.»; внутри русской части —
                    ударение, вопрос («кого»), помета («шутл.») или толкование в скобках;
  « – »           — разделитель: первое тире, после которого нет жирного текста
                    (внутри КТ-фраз тоже бывают тире: «ягъса – ягъар»).
Поэтому руны перекрашиваются в схему 2012 г. и разбираются её функциями.

Запуск: python tools/phase0/parse_phraseology_2015.py
Результат: phase0/parsed/phraseology/фраз-сл-2015.json, SUMMARY.md, CROSSCHECK-2012.md
"""

import json
import random
import re
from collections import Counter
from pathlib import Path

import docx
from docx.oxml.ns import qn
from docx.text.paragraph import Paragraph

from parse_phraseology import balanced, clean, key, parse_kt, parse_ru, restore_leading_paren
from parse_rus_krt import plain, strip_acute
from survey import run_kind

ROOT = Path(r"D:\новая темка")
# Основная с 2026-10-16 — «Фрзеол. сл. (отдельн. книга)» (2015-07-13, ноутбук; та же таблица, ≈11 000
# фразеологизмов по предисловию). «Фраз сл копия» (2015-05-11) — для сверки: загрузчик берёт из неё
# только записи, которых нет в основной. (файл, дата, имя результата); основная — последней.
EDITIONS = [(ROOT / "phase0" / "docx" / "lessons-1-99" / "Фраз сл копия.docx", "2015-05-11", "фраз-сл-2015.json"),
            (ROOT / "phase0" / "docx" / "speech-2015" / "Фрзеол. сл. (отдельн. книга).docx", "2015-07-13",
             "фраз-сл-2015-07.json")]
SRC, EDITION = EDITIONS[-1][:2]
OUT = ROOT / "phase0" / "parsed" / "phraseology"
OLD = OUT / "2012"
RU_LABEL = re.compile(r"(?:шутл|ирон|книжн|уст|разг|прост|фольк|вульг|груб|неодобр|презр|"
                      r"в знач\. вводн\. сл|перен|бран)\.?(?:,? ?(?:шутл|ирон|книжн|уст|разг|прост)\.?)*")
DASH = re.compile(r"\s*[–—]\s*|\s+-\s+")


def row_runs(tr, table):
    runs = []
    for n, p in enumerate(tr.iter(qn("w:p"))):
        par = [(r.text, run_kind(r).replace("^", "")) for r in Paragraph(p, table).runs if r.text]
        if not "".join(t for t, _ in par).strip():
            continue
        if runs:
            runs.append((" ", ""))
        runs += par
    return runs


def split_columns(runs):
    """(КТ-руны, РУ-руны, замечания): граница — первое тире, после которого нет жирных букв."""
    text = plain(runs)
    kinds = [k for t, k in runs for _ in t]
    bold_letters = [i for i, (c, k) in enumerate(zip(text, kinds)) if "B" in k and c.isalpha()]
    last_bold = bold_letters[-1] if bold_letters else -1
    cands = [m for m in DASH.finditer(text) if m.start() > last_bold]
    issues = []

    def cut(a, b):
        out, pos = [], 0
        for t, k in runs:
            lo, hi = max(a, pos), min(b, pos + len(t))
            if lo < hi:
                out.append((t[lo - pos:hi - pos], k))
            pos += len(t)
        return out
    if cands:
        m = cands[0]
        return cut(0, m.start()), cut(m.end(), len(text)), issues
    if "//" in text:                          # «кт // ру // укр» — строка из редакции 2012 г.
        parts = text.split("//")
        a = len(parts[0])
        b = a + 2 + len(parts[1])
        return cut(0, a), cut(a + 2, b), ["separator_double_slash"]
    tail = text[last_bold + 1:]
    if re.search(r"[а-яё]", tail, re.I):      # тире нет: граница — конец жирного текста
        # Курсивная скобка-пояснение сразу после КТ («(аслы намлы адамлардан)») — ещё КТ.
        m2 = re.match(r"\s*\([^()]*\)", tail)
        if m2 and all("I" in k for c, k in zip(text[last_bold + 1:last_bold + 1 + m2.end()],
                                                  kinds[last_bold + 1:]) if c.isalpha()):
            last_bold += m2.end()
        return cut(0, last_bold + 1), cut(last_bold + 1, len(text)), ["separator_missing"]
    cands = list(DASH.finditer(text))
    if cands:
        m = cands[-1]
        return cut(0, m.start()), cut(m.end(), len(text)), ["separator_not_after_kt"]
    return runs, [], ["separator_not_found"]


def recolor_kt(runs):
    """КТ 2015 → схема 2012: жирный → обычный, жирный курсив и курсив → курсив."""
    return [(t, "I" if "I" in k else "") for t, k in runs]


def recolor_ru(runs):
    """РУ 2015 → схема 2012: обычный → жирный, курсив → жирный курсив; пометы — курсив."""
    out = []
    for t, k in runs:
        if "I" in k and RU_LABEL.fullmatch(t.strip(" ,;()")):
            out.append((t, "I"))
        elif "I" in k and re.sub(r"[\s.]", "", t) in ("итп", "ит", "п"):
            out.append((t, "I"))
        else:
            out.append((t, "BI" if "I" in k else "B"))
    return out


def parse_row(runs, ordinal, location, section):
    kt_runs, ru_runs, issues = split_columns(runs)
    notes = []
    kt_runs, fixed_kt = restore_leading_paren(kt_runs)
    ru_runs, fixed_ru = restore_leading_paren(ru_runs)
    kt, kt_notes = parse_kt(recolor_kt(kt_runs))
    ru = parse_ru(recolor_ru(ru_runs))
    notes += kt_notes
    if fixed_kt:
        notes.append("leading_paren_restored_kt")
    if fixed_ru:
        notes.append("leading_paren_restored_ru")
    if not any(s["variants"] for s in kt["senses"]):
        issues.append("no_kt")
    if not ru["variants"]:
        issues.append("no_ru")
    if not balanced(strip_acute(kt["text_raw"])):
        issues.append("unbalanced_parens_kt")
    if not balanced(strip_acute(ru["text_raw"])):
        issues.append("unbalanced_parens_ru")
    if re.search(r"[іїєґ]", (plain(kt_runs) + plain(ru_runs)).lower()):
        issues.append("ukrainian_letters")
    if re.search(r"[A-Za-z]", strip_acute(plain(kt_runs) + plain(ru_runs))):
        issues.append("latin_letters")
    return {
        "ordinal": ordinal,
        "source_file": SRC.name,
        "edition_date": EDITION,
        "location": location,
        "section_kt": section,
        "body_raw": clean(plain(runs)),
        "kt": kt,
        "ru": ru,
        "parse_status": "needs_review" if issues else "auto_parsed",
        "parse_issues": issues,
        "parse_notes": sorted(set(notes)),
        "review_status": "imported",
    }


KT_ALPHABET = "аабвгъгдджеёжзийкъклмнънопрстуфхцчшщъыьэюя"


def sort_key(s):
    s = strip_acute(s).lower().lstrip("( ")
    return s[:1]


def crosscheck_2012(entries):
    old = []
    for f in sorted(OLD.glob("рус-крт-укр*.json")):
        old += json.load(open(f, encoding="utf-8"))
    by_kt = {}
    for e in old:
        by_kt.setdefault(key(e["kt"]["text_raw"]), []).append(e)
    stats, only_new, ru_diff = Counter(), [], []
    used = set()
    for e in entries:
        k = key(e["kt"]["text_raw"])
        hits = by_kt.get(k)
        if not hits:
            stats["only_2015"] += 1
            only_new.append(e)
            continue
        used.add(k)
        ru_new = {key(v["text"]) for v in e["ru"]["variants"]}
        ru_old = [{key(v["text"]) for v in h["ru"]["variants"]} for h in hits]
        if any(r == ru_new for r in ru_old):
            stats["same_kt_same_ru"] += 1
        elif any(r < ru_new for r in ru_old):
            stats["same_kt_ru_extended"] += 1     # в 2015 добавлены русские варианты
        else:
            stats["same_kt_other_ru"] += 1
            ru_diff.append((e, hits[0]))
    only_old = [e for e in old if key(e["kt"]["text_raw"]) not in used]
    stats["only_2012"] = len(only_old)
    return stats, only_new, ru_diff, only_old


def main():
    global SRC, EDITION
    for SRC, EDITION, out_name in EDITIONS:
        entries = parse_file()
        (OUT / out_name).write_text(json.dumps(entries, ensure_ascii=False, indent=1), encoding="utf-8")
    report(entries)


def parse_file():
    d = docx.Document(SRC)
    table = d.tables[0]
    entries, section, out_of_order, prev_letter = [], None, [], ""
    for i, tr in enumerate(table._tbl.findall(qn("w:tr")), 1):
        runs = row_runs(tr, table)
        text = plain(runs).strip()
        if not text:
            continue
        if len(text) <= 2 and text[:1].isupper():
            section = text
            continue
        e = parse_row(runs, len(entries) + 1, f"строка {i}", section)
        first = e["kt"]["senses"][0]["variants"][0]["text"] if e["kt"]["senses"] and e["kt"]["senses"][0]["variants"] else ""
        letter = sort_key(first)
        if prev_letter and letter and KT_ALPHABET.find(letter) + 1 < KT_ALPHABET.find(prev_letter):
            out_of_order.append(e["location"])
        prev_letter = letter or prev_letter
        entries.append(e)
    first_seen = {}
    for e in entries:
        k = e["body_raw"]
        if k in first_seen:
            e["parse_status"] = "duplicate"
            e["duplicate_of"] = first_seen[k]
        else:
            first_seen[k] = e["location"]
    global out_of_order_rows
    out_of_order_rows = out_of_order
    return entries


def report(entries):
    out_of_order = out_of_order_rows

    st = Counter(e["parse_status"] for e in entries)
    issues = Counter(i for e in entries for i in e["parse_issues"])
    notes = Counter(n for e in entries for n in e["parse_notes"])
    cross, only_new, ru_diff, only_old = crosscheck_2012([e for e in entries if e["parse_status"] != "duplicate"])
    n = len(entries)
    L = ["# Фразеологический словарь (крт.-рус., редакция 2015) — итог разбора", "",
         f"Источник: `{SRC.name}` ({EDITION}), таблица. Сверка — с редакцией 2012 г.",
         "(`2012/`, разбор parse_phraseology.py).", "",
         "| Показатель | Значение |", "|---|---:|",
         f"| Записей | {n} |",
         f"| Уникальных записей (без дословных повторов) | {n - st['duplicate']} |",
         f"| auto_parsed | {st['auto_parsed']} ({st['auto_parsed'] * 100 / (n - st['duplicate']):.1f}% уникальных) |",
         f"| needs_review | {st['needs_review']} |",
         f"| duplicate (дословный повтор более ранней строки; строки 5004–5318 повторяют начало) | {st['duplicate']} |",
         f"| Крымскотатарских вариантов | {sum(len(s['variants']) for e in entries for s in e['kt']['senses'])} |",
         f"| Русских вариантов | {sum(len(e['ru']['variants']) for e in entries)} |",
         f"| Вариантов «(я да X)» | {sum(len(v.get('alternatives', [])) for e in entries for s in e['kt']['senses'] for v in s['variants'])} |",
         f"| Вариантов с пометой (шиведе, лакъ. …) | {sum(len(e['kt']['labelled_variants']) for e in entries)} |",
         f"| Русских фраз с вопросом управления | {sum(1 for e in entries if e['ru']['government'])} |",
         f"| Строк не по алфавиту (первая буква раньше предыдущей) | {len(out_of_order)} |", "",
         "## Замечания разбора (parse_issues → needs_review)", ""]
    L += [f"- `{k}` — {v}" for k, v in issues.most_common()]
    L += ["", "## Пометки (parse_notes)", ""] + [f"- `{k}` — {v}" for k, v in notes.most_common()]
    L += ["", "## Сверка с редакцией 2012", "",
          "| | Записей |", "|---|---:|",
          f"| КТ и РУ совпадают | {cross['same_kt_same_ru']} |",
          f"| КТ совпадает, в 2015 добавлены русские варианты | {cross['same_kt_ru_extended']} |",
          f"| КТ совпадает, русский другой | {cross['same_kt_other_ru']} |",
          f"| Только в 2015 | {cross['only_2015']} |",
          f"| Только в 2012 | {cross['only_2012']} |", "",
          "Сравнение по буквам, без ударений, скобок, пунктуации и маркеров «или»/«я да».",
          "Подробности — CROSSCHECK-2012.md.", "",
          "Строки не по алфавиту: " + ", ".join(out_of_order[:60]) + (" …" if len(out_of_order) > 60 else ""), "",
          "## Случайная выборка (30 записей)", ""]
    rnd = random.Random(42)
    for e in rnd.sample([e for e in entries if e["parse_status"] != "duplicate"], min(30, n)):
        L.append(f"### {e['location']} — {e['parse_status']} {' '.join(e['parse_issues'])}")
        L.append(f"- исходник: {e['body_raw']}")
        for s in e["kt"]["senses"]:
            L.append(f"- kt{' ' + str(s['number']) + ')' if s['number'] else ''}: " +
                     " | ".join(v["text"] for v in s["variants"]))
        extra = []
        if e["kt"]["labelled_variants"]:
            extra.append("варианты с пометой: " + "; ".join(f"{v['text']} ({v['usage']})" for v in e["kt"]["labelled_variants"]))
        if e["kt"]["glosses"]:
            extra.append("пояснения: " + "; ".join(e["kt"]["glosses"]))
        if e["kt"]["labels"]:
            extra.append("пометы: " + ", ".join(e["kt"]["labels"]))
        if extra:
            L.append("- kt " + "; ".join(extra))
        L.append("- ru: " + " | ".join(v["text"] for v in e["ru"]["variants"]) +
                 (f"  _вопросы:_ {', '.join(e['ru']['government'])}" if e["ru"]["government"] else "") +
                 (f"  _пометы:_ {', '.join(e['ru']['labels'])}" if e["ru"]["labels"] else "") +
                 (f"  _толкование:_ {'; '.join(e['ru']['glosses'])}" if e["ru"]["glosses"] else ""))
        L.append("")
    (OUT / "SUMMARY.md").write_text("\n".join(L), encoding="utf-8")

    C = ["# Сверка редакции 2015 с редакцией 2012", "",
         "Решение, какой вариант верен, — за редактором. Основной — 2015.", "",
         f"## КТ совпадает, русский другой — {len(ru_diff)}", ""]
    for e, h in ru_diff:
        C.append(f"- {e['location']}: **{strip_acute(e['kt']['text_raw'])}**  \n"
                 f"  2015: {strip_acute(e['ru']['text_raw'])}  \n  2012: {h['ru']['text_raw']} ({h['location']})")
    C += ["", f"## Только в 2015 — {len(only_new)}", ""]
    C += [f"- {e['location']}: {strip_acute(e['body_raw'])}" for e in only_new]
    C += ["", f"## Только в 2012 — {len(only_old)}", ""]
    C += [f"- {e['source_file']}, {e['location']}: {strip_acute(e['kt']['text_raw'])} // {e['ru']['text_raw']}" for e in only_old]
    (OUT / "CROSSCHECK-2012.md").write_text("\n".join(C), encoding="utf-8")
    print(n, dict(st), dict(issues), dict(cross), "out_of_order", len(out_of_order))


if __name__ == "__main__":
    main()
