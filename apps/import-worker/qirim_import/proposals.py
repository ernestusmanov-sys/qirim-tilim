"""Генератор предложений для очереди редактора (этап 2, docs/architecture/13-stage2-plan.md).

Только правила, без AI и без записи в lang.*: предложение — подсказка, решает человек.

1. Группа — одинаковое крымскотатарское написание (нижний регистр, без ударений) среди
   кандидатов основных редакций: заглавные слова, переводы, варианты, фразы. Примеры-предложения
   в группы не входят.
2. Уровень: А — есть заглавная статья крт.-рус. и подтверждение ещё из одного источника;
   Б — заглавная статья крт.-рус. без подтверждений; Ф — фразеологизм; В — нет в крт.-рус., но
   есть в 2+ источниках; Г — одно слово из одного источника; Д — многословный перевод из одного
   источника (решение владельца: не слово, а перевод рус→крт; статус translation_only).
3. Каркас значений — статья крт.-рус. (решение владельца): значения и их порядок как там.
   Подтверждение — свидетельство из другого словаря, где русское заглавие совпало с переводом
   значения. Не совпало — «неразложенное», выбирает редактор. Новых значений правила не создают.
4. Замечания (непусто — группа не «чистая», только через карточку): омонимы, повтор перевода в
   двух значениях, неразложенные свидетельства, статья источника на проверке, нет значений,
   подозрительный текст в пометах и переводах (см. flag_suspicious_text). Текст предложения правила
   не меняют — только помечают: решает редактор (CLAUDE.md, правило 5).

Запуск: python -m qirim_import.proposals [--dry-run]
"""

import argparse
import re
import sys
from collections import Counter, defaultdict

from psycopg.types.json import Jsonb

from .db import connect

VERSION = "proposals-3"
SOURCE_CODE = {  # (content_type, direction) → код источника в очереди
    ("general_dictionary", "multilingual"): "KR", ("general_dictionary", "ru_to_kt"): "RK",
    ("terminology", "ru_to_kt"): "TS", ("phraseology", "kt_to_ru"): "FS", ("lessons", None): "UR",
    ("speech_culture", None): "SC", ("etiquette", None): "ET",
}
KINDS = ("headword", "translation", "variant", "phrase")
# Буквы, которых нет ни в русском, ни в крымскотатарской кириллице: след украинской части статьи,
# просочившейся мимо разбора (решение владельца: украинский в словарь не переносим).
UKRAINIAN = re.compile(r"[іїєґІЇЄҐ]")
LABEL_MAX = 60                                         # предел пометы в API (SenseIn.labels)

LOAD = """
SELECT c.id, c."text", c.candidate_kind, c.usage_label,
       e.id, e.location, e.parse_status, e.headword_raw, e.parsed->'headword', s.content_type, s.direction,
       es.sense_number, es.labels, e.parsed, es.examples
FROM src.lexeme_candidates c
JOIN src.entry_senses es ON es.id = c.entry_sense_id
JOIN src.source_entries e ON e.id = es.source_entry_id
JOIN src.import_batches b ON b.id = e.import_batch_id
JOIN src.source_files f ON f.id = b.source_file_id
JOIN src.sources s ON s.id = f.source_id
WHERE f.edition_role = 'primary' AND e.parse_status <> 'duplicate'
  AND c.language = 'kt' AND c.candidate_kind = ANY(%s)
"""


def kt_key(text):
    return re.sub(r"\s+", " ", (text or "").replace("́", "").lower()).strip(" .,;:!?")


def ru_norm(text):
    """Русское слово для сопоставления: без ударений, «/», номеров, скобок и помет."""
    t = (text or "").replace("́", "").replace("/", "").lower()
    t = re.sub(r"\([^)]*\)", " ", t)
    t = re.sub(r"^\s*\d{1,2}\s*[.)]\s*", "", t)
    t = re.sub(r"\s+\d{1,2}\.?$|\s+(i{1,3}|iv)\.?$", "", t)
    t = re.sub(r"^((разг|прост|уст|книжн|перен|спец|анат|тех|мед|бот|зоол|этн|диал)\.\s*)+", "", t)
    return re.sub(r"\s+", " ", t).strip(" .,;:!?-")


class Attestation(dict):
    pass


def load(conn):
    groups = defaultdict(list)
    krt_entries = {}                                   # entry id → (headword json, parsed)
    with conn.cursor() as cur:
        cur.execute(LOAD, (list(KINDS),))
        for (cid, text, kind, usage, eid, loc, status, head_raw, head, ctype, direction,
             sense_no, labels, parsed, examples) in cur:
            code = SOURCE_CODE.get((ctype, direction)) or SOURCE_CODE.get((ctype, None))
            key = kt_key(text)
            if not key or not code:
                continue
            if code in ("UR", "SC", "ET"):
                # Уроки и пособия: русское слово — перевод из той же пары, а не заголовок рубрики.
                ru = pair_translation(examples, key)
            else:
                ru = (head or {}).get("lemma") if head else head_raw
            groups[key].append(Attestation(
                candidate=str(cid), text=text, kind=kind, usage=usage, entry=str(eid), location=loc,
                status=status, src=code, ru=ru, sense=sense_no, labels=labels or []))
            if code == "KR" and kind == "headword":
                krt_entries[str(eid)] = parsed
    return groups, krt_entries


def pair_translation(items, key):
    for x in items or []:
        kts = x.get("kt") if isinstance(x.get("kt"), list) else [x.get("kt")]
        if any(kt_key(k) == key for k in kts if k):
            return x.get("ru")
    return None


def phrase_index(keys):
    """Слово → многословные группы, где оно стоит отдельным словом («агъыз» → «агъыз арамакъ»)."""
    idx = defaultdict(list)
    for k in keys:
        if " " in k:
            for token in set(re.split(r"[\s\-–,]+", k)):
                if token:
                    idx[token].append(k)
    return idx


def krt_skeleton(parsed):
    """Значения статьи крт.-рус.: [{order, number, ru:[…], labels}] — как в источнике."""
    senses = []
    for i, s in enumerate(parsed.get("senses", []), 1):
        ru = [re.sub(r"^\s*\d{1,2}\s*[.)]\s*", "", t).strip() for t in s.get("translations", []) if t.strip()]
        if not ru and not s.get("labels"):
            continue
        senses.append({"order": len(senses) + 1, "number": s.get("number"), "ru": ru,
                       "labels": s.get("labels", []), "attestations": []})
    variants = [{"text": v["text"], "usage": v.get("usage")} for s in parsed.get("senses", []) for v in s.get("kt_variants", [])]
    return senses, variants


def build(key, atts, krt_entries, phrases_by_word):
    sources = sorted({a["src"] for a in atts})
    display = Counter(a["text"].replace("́", "") for a in atts).most_common(1)[0][0]
    krt_heads = [a for a in atts if a["src"] == "KR" and a["kind"] == "headword"]
    others = [a for a in atts if not (a["src"] == "KR" and a["kind"] == "headword")]
    multi = " " in key
    issues, lexemes, unmapped = [], [], []

    if krt_heads:
        tier = "A" if len(sources) >= 2 else "B"
        seen = set()
        for h in krt_heads:
            if h["entry"] in seen:
                continue
            seen.add(h["entry"])
            parsed = krt_entries[h["entry"]]
            senses, variants = krt_skeleton(parsed)
            head = parsed.get("headword", {})
            lexemes.append({"homonym": head.get("homonym"), "lemma": head.get("lemma") or display,
                            "grammar_note": head.get("grammar_raw"), "stress_positions": head.get("stress_positions"),
                            "entry": h["entry"], "location": h["location"], "senses": senses, "variants": variants})
            if h["status"] == "needs_review":
                issues.append("source_needs_review")
        # Подтверждения: русское заглавие другого словаря совпало с переводом значения.
        for a in others:
            target = None
            if a["src"] != "KR":
                word = ru_norm(a["ru"])
                for lx in lexemes:
                    for s in lx["senses"]:
                        if word and word in {ru_norm(t) for t in s["ru"]}:
                            target = s
                            break
                    if target:
                        break
            if target is not None:
                if all(x["entry"] != a["entry"] or x["ru"] != a["ru"] for x in target["attestations"]):
                    target["attestations"].append(_att(a))
            elif (a["src"] != "KR" or a["kind"] != "headword") and                     all(x["entry"] != a["entry"] or x["ru"] != a["ru"] for x in unmapped):
                unmapped.append(_att(a))
        if len(lexemes) > 1:
            issues.append("homonyms")
        for lx in lexemes:
            seen_ru = Counter(ru_norm(t) for s in lx["senses"] for t in set(s["ru"]))
            dups = sorted(t for t, n in seen_ru.items() if n > 1 and t)
            if dups:
                issues.append("duplicate_sense")
                lx["duplicate_translations"] = dups
            if not lx["senses"]:
                issues.append("no_senses")
        if unmapped:
            issues.append("unmapped_attestations")
        kind = "idiom" if multi else "word"
    else:
        if "FS" in sources:
            tier, kind = "F", "idiom"
        elif multi and len(sources) == 1:
            tier, kind = "E", "word"
        elif len(sources) >= 2:
            tier, kind = "C", "word"
        else:
            tier, kind = "D", "word"
        if sources == ["TS"]:
            kind = "term"
        # Без статьи крт.-рус. каркаса нет: значения собирает редактор. Фразеологизм — исключение:
        # статья фразеологического словаря сама крымскотатарская, её переводы — одно значение.
        fs = [a for a in atts if a["src"] == "FS"]
        if fs:                                         # значения заполнит fill_phraseology
            lexemes.append({"homonym": None, "lemma": display, "senses": [], "variants": [], "entry": fs[0]["entry"],
                            "location": fs[0]["location"]})
        unmapped = [_att(a) for a in atts]
        if tier != "F":
            issues.append("no_skeleton")
        if any(a["status"] == "needs_review" for a in atts):
            issues.append("source_needs_review")

    total = sum(len(lx["senses"]) for lx in lexemes)
    confirmed = sum(1 for lx in lexemes for s in lx["senses"] if s["attestations"])
    phrases = sorted(set(phrases_by_word.get(key, [])) - {key})[:40] if not multi else []
    return {
        "group_key": key, "display": display, "tier": tier, "lexeme_kind": kind, "sources": sources,
        "source_count": len(sources), "candidate_count": len(atts), "homonyms": max(1, len(lexemes)),
        "total_senses": total, "confirmed_senses": confirmed, "issues": sorted(set(issues)),
        "proposal": {"lexemes": lexemes, "unmapped": unmapped, "phrases": phrases,
                     "candidates": sorted({a["candidate"] for a in atts})},   # решение проставит им статус
        "status": "translation_only" if tier == "E" else "pending",
    }


def _att(a):
    return {"candidate": a["candidate"], "src": a["src"], "kind": a["kind"], "ru": a["ru"], "sense": a["sense"],
            "labels": a["labels"], "usage": a["usage"], "entry": a["entry"], "location": a["location"]}


def fill_phraseology(conn, groups_out):
    """Ф: каркас — статья фразеологического словаря (русские варианты → одно значение)."""
    entries = {lx["entry"] for g in groups_out if g["tier"] == "F" for lx in g["proposal"]["lexemes"]}
    if not entries:
        return
    ru = {}
    with conn.cursor() as cur:
        cur.execute("SELECT id, parsed FROM src.source_entries WHERE id = ANY(%s::uuid[])", (list(entries),))
        for eid, parsed in cur:
            variants = [v["text"] for v in (parsed.get("ru") or {}).get("variants", [])]
            ru[str(eid)] = (variants, (parsed.get("ru") or {}).get("government", []), (parsed.get("ru") or {}).get("labels", []))
    for g in groups_out:
        if g["tier"] != "F":
            continue
        for lx in g["proposal"]["lexemes"]:
            variants, gov, labels = ru.get(lx["entry"], ([], [], []))
            if variants:
                lx["senses"] = [{"order": 1, "number": None, "ru": variants, "labels": labels,
                                 "government_ru": ", ".join(gov) or None, "attestations": []}]
        g["total_senses"] = sum(len(lx["senses"]) for lx in g["proposal"]["lexemes"])
        if not g["total_senses"]:
            g["issues"] = sorted(set(g["issues"]) | {"no_senses"})
        if len({a["entry"] for a in g["proposal"]["unmapped"] if a["src"] == "FS"}) > 1:
            g["issues"] = sorted(set(g["issues"]) | {"several_phraseology_entries"})
        # Свидетельства словарей при фразеологизме — подтверждения, а не «неразложенное».
        others = [a for a in g["proposal"]["unmapped"] if a["src"] != "FS"]
        if g["proposal"]["lexemes"] and g["proposal"]["lexemes"][0]["senses"]:
            g["proposal"]["lexemes"][0]["senses"][0]["attestations"] = others
            g["confirmed_senses"] = 1 if others else 0
        g["proposal"]["unmapped"] = []


def flag_suspicious_text(g):
    """Замечания о тексте значений, который нельзя переносить в словарь как есть.

    label_ukrainian — в помете украинские буквы или «рус. / укр.» через « / »;
    long_label — помета длиннее предела API (на деле толкование, попавшее в пометы);
    translation_ukrainian — украинские буквы в переводе (бывает и законно: «точку над „і“»).
    Любое из них делает группу не «чистой»: пакетом её не подтвердить, только через карточку.
    """
    found = set()
    for lx in g["proposal"]["lexemes"]:
        for s in lx["senses"]:
            for label in s.get("labels") or []:
                if UKRAINIAN.search(label) or " / " in label:
                    found.add("label_ukrainian")
                if len(label) > LABEL_MAX:
                    found.add("long_label")
            if any(UKRAINIAN.search(t) for t in s["ru"]):
                found.add("translation_ukrainian")
    if found:
        g["issues"] = sorted(set(g["issues"]) | found)
    return g


def save(conn, groups_out):
    """Пересчитывает только группы без решения (pending/translation_only); решённые не трогает."""
    with conn.cursor() as cur:
        cur.execute("CREATE TEMP TABLE rg_in (LIKE src.review_groups INCLUDING DEFAULTS) ON COMMIT DROP")
        cols = ["group_key", "display", "tier", "lexeme_kind", "sources", "source_count", "candidate_count", "homonyms",
                "total_senses", "confirmed_senses", "issues", "proposal", "status", "generator_version"]
        with cur.copy(f"COPY rg_in ({', '.join(cols)}) FROM STDIN") as cp:
            for g in groups_out:
                cp.write_row([g[c] if c != "proposal" else Jsonb(g[c]) for c in cols[:-1]] + [VERSION])
        cur.execute(f"""
            INSERT INTO src.review_groups ({', '.join(cols)})
            SELECT {', '.join(cols)} FROM rg_in
            ON CONFLICT (group_key) DO UPDATE SET
              {', '.join(f'{c} = EXCLUDED.{c}' for c in cols if c != 'group_key')}, updated_at = now(), generated_at = now()
            WHERE src.review_groups.status IN ('pending', 'translation_only')""")
        return cur.rowcount


def main(argv=None):
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args(argv)
    with connect() as conn:
        groups, krt_entries = load(conn)
        phrases_by_word = phrase_index(groups.keys())
        out = [build(k, atts, krt_entries, phrases_by_word) for k, atts in groups.items()]
        fill_phraseology(conn, out)
        for g in out:
            flag_suspicious_text(g)
        tiers = Counter(g["tier"] for g in out)
        clean = Counter(g["tier"] for g in out if not g["issues"] and g["status"] == "pending")
        issues = Counter(i for g in out for i in g["issues"])
        print("групп:", len(out))
        print("по уровням:", dict(sorted(tiers.items())))
        print("чистых (можно пакетом):", dict(sorted(clean.items())))
        print("замечания:", dict(issues.most_common()))
        if not args.dry_run:
            n = save(conn, out)
            conn.commit()
            print("записано/обновлено групп:", n)


if __name__ == "__main__":
    main()
