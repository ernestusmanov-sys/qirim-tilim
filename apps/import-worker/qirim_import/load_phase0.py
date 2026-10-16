"""Загрузка результатов Фазы 0 (phase0/parsed/*.json) в зону источников src.*.

Что делает: регистрирует источники и файлы (с редакцией и ролью), на каждый разобранный файл
создаёт пакет импорта (status = preview_ready) и грузит его записи: src.source_entries (с исходным
оформлением и полным разбором), src.entry_senses, src.lexeme_candidates, src.import_issues.

Чего не делает: ничего не пишет в lang.* (канон). Кандидаты превращаются в лексемы только решением
редактора (CLAUDE.md, правила 3–5; 06-import-rules.md). Ничего не «исправляет»: сомнительное
получает замечание и статус needs_review.

Запуск: python -m qirim_import.load_phase0 --root "D:\\новая темка" [--reset]
  --reset — очистить src.* перед загрузкой (только для разработки: на живой базе src.* не
  перезаписывается, повторная загрузка — новый пакет).
"""

import argparse
import hashlib
import json
import re
import subprocess
import uuid
from collections import Counter
from pathlib import Path
from typing import ClassVar

from psycopg.types.json import Jsonb

from .db import connect
from .sources import AUTHORITIES, AUTHORITY_BY_NAME, SOURCES, classify, library_source

REPO = Path(__file__).resolve().parents[3]
FORMATS = {".doc": "doc", ".docx": "docx", ".db": "sqlite"}
LIST_NUMBER = re.compile(r"^\d{1,3}\s*[.)](?:\s+|$)")


def new_id():
    return uuid.uuid4()


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def git_sha():
    try:
        return subprocess.check_output(["git", "-C", str(REPO), "rev-parse", "--short", "HEAD"], text=True).strip()
    except (OSError, subprocess.CalledProcessError):       # нет git или не репозиторий — версия кода неизвестна
        return None


def balanced(s):
    d = 0
    for ch in s or "":
        d += (ch == "(") - (ch == ")")
        if d < 0:
            return False
    return d == 0


def spans(value):
    return Jsonb(value or [])


def strip_spans(entry):
    return {k: v for k, v in entry.items() if k not in ("headword_spans", "body_spans")}


# ---------- Строки для COPY ----------

class Rows:
    """Накопитель строк по таблицам; сбрасывается в базу через COPY одним заходом на пакет."""

    COLUMNS: ClassVar[dict[str, list[str]]] = {
        "src.source_entries": ["id", "import_batch_id", "ordinal", "headword_raw", "body_raw", "headword_spans",
                               "body_spans", "parse_status", "parse_issues", "entry_kind", "location", "section",
                               "parsed", "parse_notes", "duplicate_of_id"],
        "src.entry_senses": ["id", "source_entry_id", "sense_number", "labels", "kt_text_raw", "ru_examples_raw",
                             "notes_raw", "target_language", "translations_raw", "refs", "examples", "attested_in"],
        "src.lexeme_candidates": ["id", "entry_sense_id", "text", "language", "candidate_kind", "stress_positions",
                                  "alternatives", "usage_label", "attribution_source_id"],
        "src.import_issues": ["id", "source_entry_id", "issue_type", "detail"],
    }

    def __init__(self, authority_ids):
        self.data = {t: [] for t in self.COLUMNS}
        self.authority_ids = authority_ids
        self.issue_counter = Counter()

    def entry(self, batch, ordinal, kind, *, head=None, body=None, hspans=None, bspans=None, status="auto_parsed",
              issues=(), notes=(), location=None, section=None, parsed=None, duplicate_of=None):
        eid = new_id()
        issues = list(dict.fromkeys(issues))
        self.data["src.source_entries"].append([
            eid, batch, ordinal, head, body, spans(hspans), spans(bspans), status, Jsonb(issues), kind, location,
            section, Jsonb(parsed) if parsed is not None else None, Jsonb(list(notes)), duplicate_of])
        for i in issues:
            self.issue(eid, i)
        return eid

    def issue(self, entry_id, issue_type, detail=None):
        self.issue_counter[issue_type] += 1
        self.data["src.import_issues"].append([new_id(), entry_id, issue_type, detail])

    def sense(self, entry_id, *, number=None, labels=None, kt_raw=None, ru_examples=None, notes=None,
              target=None, translations_raw=None, refs=None, examples=None, attested_in=None):
        sid = new_id()
        self.data["src.entry_senses"].append([
            sid, entry_id, number, labels or None, kt_raw, ru_examples or None, notes, target, translations_raw,
            Jsonb(refs) if refs else None, Jsonb(examples) if examples else None, attested_in or None])
        return sid

    def candidate(self, sense_id, text, language, kind, *, stress=None, alternatives=None, usage=None,
                  attribution=None, entry_id=None):
        # Номер пункта или значения («114. Агъыз арап…», «1. рот») — разметка источника, не часть
        # кандидата. Исходный текст статьи остаётся в source_entries.body_raw без изменений.
        text = LIST_NUMBER.sub("", (text or "").strip()).strip()
        if not text:
            return
        code = AUTHORITY_BY_NAME.get(attribution, attribution) if attribution else None
        self.data["src.lexeme_candidates"].append([
            new_id(), sense_id, text, language, kind, stress or None, alternatives or None, usage,
            self.authority_ids.get(code) if code else None])
        if entry_id is not None and not balanced(text):
            self.issue(entry_id, "candidate_unbalanced_parens", text)

    def flush(self, conn):
        counts = {}
        for table, rows in self.data.items():
            if not rows:
                continue
            cols = self.COLUMNS[table]
            with conn.cursor() as cur, cur.copy(f"COPY {table} ({', '.join(cols)}) FROM STDIN") as cp:
                for r in rows:
                    cp.write_row(r)
            counts[table] = len(rows)
            rows.clear()
        return counts


# ---------- Словари (рус.-крт., терминологический, крт.-рус.) ----------

def load_ru_kt_dictionary(rows, batch, entries):
    """рус.-крт. и терминологический: русское заглавие, крымскотатарские переводы-кандидаты."""
    for i, e in enumerate(entries, 1):
        eid = rows.entry(batch, i, "dictionary_entry", head=e["headword_raw"], body=e["body_raw"],
                         hspans=e["headword_spans"], bspans=e["body_spans"], status=e["parse_status"],
                         issues=e["parse_issues"], notes=e.get("parse_notes", []), location=e["location"],
                         section=e.get("section") or (e["headword"]["lemma"][:1] or "").upper() or None,
                         parsed=strip_spans(e))
        head_sense = None
        for s in e["senses"]:
            sid = rows.sense(eid, number=s["number"], labels=s["labels"], kt_raw="; ".join(s.get("kt_text_raw") or []) or None,
                             ru_examples=[x["ru"] for x in s["examples"]], notes="; ".join(s["notes"]) or None,
                             target="kt", translations_raw="; ".join(t["text"] for t in s["translations"]) or None,
                             refs=s["refs"], examples=s["examples"])
            head_sense = head_sense or sid
            for t in s["translations"]:
                rows.candidate(sid, t["text"], "kt", "variant" if t.get("alternative") else "translation",
                               stress=t["stress_positions"], usage=t.get("usage"), attribution=t.get("attribution"),
                               entry_id=eid)
            for x in s["examples"]:
                for c in x.get("kt_candidates", []):
                    rows.candidate(sid, c["text"], "kt", "example", stress=c["stress_positions"], usage=c.get("usage"),
                                   attribution=c.get("attribution"), entry_id=eid)
        if head_sense is None:                       # статья без значений — заглавие всё равно кандидат
            head_sense = rows.sense(eid, target="kt")
        rows.candidate(head_sense, e["headword"]["lemma"], "ru", "headword", stress=e["headword"]["stress_positions"])
        if e.get("phraseology"):                     # блок «<>»: отдельное «значение» с пометкой
            pid = rows.sense(eid, labels=["<>"], target="kt", notes="фразеология (<>)",
                             ru_examples=[p["ru"] for p in e["phraseology"]], examples=e["phraseology"])
            for p in e["phraseology"]:
                for c in p.get("kt_candidates", []):
                    rows.candidate(pid, c["text"], "kt", "phrase", stress=c["stress_positions"],
                                   usage=c.get("usage"), entry_id=eid)
    return len(entries)


def head_key(e):
    """Ключ заглавия для сверки редакций: лемма без ударения и регистра (номер омонима не учитывается —
    в разных редакциях омонимы бывают пронумерованы по-разному, а номер иногда прилипает к лемме)."""
    return re.sub(r"[\d\s.]+$", "", re.sub("\u0301", "", (e["headword"]["lemma"] or "").lower())).strip()


def load_kt_ru_dictionary(rows, batch, entries, *, primary_keys=None):
    """крт.-рус.: крымскотатарское заглавие (кандидат headword), русские переводы-кандидаты.

    primary_keys — для предыдущей редакции: грузятся только статьи, заглавий которых нет в основной,
    со статусом needs_review и пометкой only_in_previous_edition."""
    if primary_keys is not None:
        entries = [e for e in entries if head_key(e) not in primary_keys]
    for i, e in enumerate(entries, 1):
        status, notes = e["parse_status"], list(e.get("parse_notes", []))
        if primary_keys is not None:
            status, notes = "needs_review", notes + ["only_in_previous_edition"]
        eid = rows.entry(batch, i, "dictionary_entry", head=e["headword_raw"], body=e["body_raw"],
                         hspans=e["headword_spans"], bspans=e["body_spans"], status=status,
                         issues=e["parse_issues"], notes=notes, location=e["location"],
                         section=(e["headword"]["lemma"][:1] or "").upper() or None, parsed=strip_spans(e))
        first = None
        for s in e["senses"]:
            attested = [AUTHORITY_BY_NAME.get(a, a) for a in s.get("attested_in", [])]
            sid = rows.sense(eid, number=s["number"], labels=s["labels"], notes="; ".join(s["notes"]) or None,
                             target="ru", translations_raw="; ".join(s["translations"]) or None, refs=s["refs"],
                             examples=s["examples"], ru_examples=[r for x in s["examples"] for r in x["ru"]],
                             attested_in=attested)
            first = first or sid
            for t in s["translations"]:
                rows.candidate(sid, t, "ru", "translation", entry_id=eid)
            for v in s["kt_variants"]:
                rows.candidate(sid, v["text"], "kt", "variant", usage=v.get("usage"), attribution=v.get("attribution"),
                               entry_id=eid)
            for x in s["examples"]:
                rows.candidate(sid, x["kt"], "kt", "example", stress=x.get("kt_stress_positions"), entry_id=eid)
        if first is None:
            first = rows.sense(eid, target="ru")
        h = e["headword"]
        rows.candidate(first, h["lemma"], "kt", "headword", stress=h["stress_positions"])
        if e.get("phraseology"):
            pid = rows.sense(eid, labels=["<>"], target="ru", notes="фразеология (<>)", examples=e["phraseology"],
                             ru_examples=[r for p in e["phraseology"] for r in p.get("ru", [])])
            for p in e["phraseology"]:
                rows.candidate(pid, p["kt"], "kt", "phrase", stress=p.get("kt_stress_positions"), entry_id=eid)
                for r in p.get("ru", []):
                    rows.candidate(pid, r, "ru", "translation", entry_id=eid)
    return len(entries)


# ---------- Фразеология ----------

def phrase_key(text):
    s = re.sub("\u0301", "", (text or "").lower())
    for m in ("или", "я да", "яда", "або", "ёки"):
        s = re.sub(r"\b" + m + r"\b", " ", s)
    return re.sub(r"[^а-яёъь]", "", s)


def load_phraseology(rows, batch, entries, *, keys_2015=None, only_missing=False, note="only_in_2012_edition"):
    """Фразеология: основная — «отдельная книга» 2015-07. Сверка: 2012 г. — грузится целиком, записи,
    которых нет в основной, получают needs_review; 2015-05 (only_missing) — грузятся только такие записи."""
    if only_missing:
        entries = [e for e in entries if phrase_key(e["kt"]["text_raw"]) not in (keys_2015 or set()) and e["parse_status"] != "duplicate"]
    by_location = {}
    for i, e in enumerate(entries, 1):
        status, issues, notes = e["parse_status"], list(e["parse_issues"]), list(e.get("parse_notes", []))
        if keys_2015 is not None and phrase_key(e["kt"]["text_raw"]) not in keys_2015:
            notes.append(note)
            if status != "duplicate":
                status = "needs_review"
        dup = by_location.get(e.get("duplicate_of")) if e.get("duplicate_of") else None
        eid = rows.entry(batch, i, "phraseology_entry", head=e["kt"]["text_raw"], body=e["body_raw"],
                         status=status, issues=issues, notes=notes, location=e["location"],
                         section=e.get("section_kt") or e.get("section_uk"), parsed=e, duplicate_of=dup)
        by_location[e["location"]] = eid
        ru, kt = e["ru"], e["kt"]
        for s in kt["senses"]:
            sid = rows.sense(eid, number=s["number"], target="ru", labels=kt["labels"] + ru["labels"] or None,
                             kt_raw="; ".join(v["text"] for v in s["variants"]) or None,
                             translations_raw="; ".join(v["text"] for v in ru["variants"]) or None,
                             notes="; ".join(kt["glosses"] + ru["glosses"]) or None)
            for v in s["variants"]:
                rows.candidate(sid, v["text"], "kt", "phrase", stress=v["stress_positions"],
                               alternatives=v.get("alternatives"), entry_id=eid)
            if s is kt["senses"][0]:
                for lv in kt["labelled_variants"]:
                    rows.candidate(sid, lv["text"], "kt", "variant", usage=lv["usage"], entry_id=eid)
                for v in ru["variants"]:
                    rows.candidate(sid, v["text"], "ru", "translation", stress=v["stress_positions"], entry_id=eid)
    return len(entries)


# ---------- Уроки и пособия ----------

def pair_candidates(rows, eid, items, kt_kind):
    sid = rows.sense(eid, target="ru", examples=items, ru_examples=[x.get("ru") for x in items if x.get("ru")])
    for x in items:
        kt = x.get("kt")
        for k in (kt if isinstance(kt, list) else [kt]):
            rows.candidate(sid, k, "kt", kt_kind if " " in (k or "").strip() else "headword", entry_id=eid)
        if x.get("ru"):
            rows.candidate(sid, x["ru"], "ru", "translation", entry_id=eid)
        for i in x.get("issues", []):
            rows.issue(eid, "pair_" + i, x.get("location"))


def load_lessons(rows, batch, units):
    for i, u in enumerate(units, 1):
        kind = "lesson_block" if u["part"] == "body" else "front_matter"
        section = f"урок {u['lesson']}" if u["lesson"] is not None else u["part"]
        eid = rows.entry(batch, i, kind, head=u["rubric"], body="\n".join(u["text"]) or None, location=u["location"],
                         section=section, parsed=u, notes=[f"block_type:{u['type']}"] + (
                             ["lesson_number_inferred"] if u.get("lesson_number_inferred") else []))
        if u.get("items"):
            pair_candidates(rows, eid, u["items"], "phrase")
    return len(units)


def load_errors(rows, batch, errors):
    for i, x in enumerate(errors, 1):
        rows.entry(batch, i, "error_example", head=" | ".join(x["wrong"]) or None, body=x["text"],
                   status=x["status"], issues=x["issues"], location=x["location"],
                   section=f"{'тема' if x['group_kind'] == 'topic' else 'подборка'} {x['group_number']}: {x['group_title']}",
                   parsed=x)
    return len(errors)


def load_appendices(rows, batch_by_file, sections):
    n = Counter()
    for s in sections:
        batch = batch_by_file[s["source_file"]]
        for x in s["items"]:
            n[batch] += 1
            eid = rows.entry(batch, n[batch], "appendix_item", head=" | ".join(x["kt"]) or None, body=x["text"],
                             location=x["location"], section=f"приложение {s['appendix']}: {s['title']}",
                             parsed=dict(x, section=s["title"], note=s.get("note")),
                             status="auto_parsed" if x["kt"] else "needs_review",
                             issues=[] if x["kt"] else ["no_kt_text"])
            if x["kt"]:
                pair_candidates(rows, eid, [{"kt": x["kt"], "ru": x["ru"]}], "phrase")
    return sum(n.values())


def load_etiquette(rows, batch, sections):
    for i, s in enumerate(sections, 1):
        eid = rows.entry(batch, i, "etiquette_section", head=s["title"] or None, body=s["text"],
                         location=s["location"], section=s["type"], parsed=s,
                         status="needs_review", notes=["formulas_are_candidates"] + (["ocr_text"] if s.get("ocr") else []))
        if s["formulas"]:
            pair_candidates(rows, eid, s["formulas"], "phrase")
    return len(sections)


# ---------- Новые словари и библиотека (2026-10-16) ----------

def load_orthoepic(rows, batch, entries):
    """Орфоэпический: крымскотатарское заглавие с ударением — кандидат; произношение, латиница и формы —
    в parsed (на экране редактора), русское пояснение — перевод значения."""
    for i, e in enumerate(entries, 1):
        h = e["headword"]
        eid = rows.entry(batch, i, "orthoepic_entry", head=e["headword_raw"],
                         body=" ".join(x for x in (f"[{e['transcription']}]" if e["transcription"] else "", e["latin"]) if x),
                         status=e["parse_status"], issues=e["parse_issues"], notes=e.get("parse_notes", []),
                         location=e["location"], section=(h["lemma"][:1] or "").upper() or None, parsed=e)
        sid = rows.sense(eid, target="ru", translations_raw=e["gloss_ru"] or None,
                         notes="; ".join(e["forms_raw"]) or None)
        rows.candidate(sid, h["lemma"], "kt", "headword", stress=h["stress_positions"], entry_id=eid)
    return len(entries)


def load_front_matter(rows, batch, blocks):
    for i, b in enumerate(blocks, 1):
        rows.entry(batch, i, "front_matter", body=b["text"], location=b["location"], parsed=b)
    return len(blocks)


def load_glossary(rows, batch, entries, key):
    """Небольшие словари (tools/phase0/parse_glossaries.py). Кандидаты: крымскотатарское заглавие (у имён —
    имя), у экономического — русское заглавие и крымскотатарские термины. У ойконимов кандидатов нет:
    это справочник названий, не слова языка."""
    for i, e in enumerate(entries, 1):
        h = e["headword"]
        eid = rows.entry(batch, i, "dictionary_entry", head=e["headword_raw"], body=e["body_raw"] or None,
                         status=e["parse_status"], issues=e["parse_issues"], notes=e.get("parse_notes", []),
                         location=e["location"], section=e.get("section"), parsed=e)
        target = "kt" if h["language"] == "ru" else "ru"
        sid = rows.sense(eid, target=target, translations_raw=e["body_raw"] or None)
        if key == "oikonyms":
            continue
        kind = "phrase" if " " in h["lemma"].strip() and key == "speech_units" else "headword"
        rows.candidate(sid, h["lemma"], h["language"], kind, stress=h["stress_positions"], entry_id=eid)
        for t in e.get("kt", []):
            rows.candidate(sid, t, "kt", "translation", entry_id=eid)
    return len(entries)


def load_library(rows, batch, sections):
    """Пособия и тексты — библиотека: раздел целиком, без разметки на кандидатов (решение 7 этапа 4)."""
    for i, x in enumerate(sections, 1):
        kind = "textbook_section" if x["kind"] == "textbook" else "reading_text"
        rows.entry(batch, i, kind, head=x["title"] or None, body="\n".join(x["text"]), location=x["location"],
                   section=x["book"], parsed=x)
    return len(sections)


# ---------- Источники, файлы, пакеты ----------

def library_sources(parsed_dir):
    out = []
    for f in sorted((parsed_dir / "library").glob("*.json")):
        data = json.loads(f.read_text(encoding="utf-8"))
        if data:
            out.append(library_source(f.stem, data[0]["book"], data[0]["kind"]))
    return out


def register_sources(conn, extra=()):
    ids = {}
    for s in [*SOURCES, *extra]:
        row = conn.execute("SELECT id FROM src.sources WHERE title = %s", (s.title,)).fetchone()
        if row is None:
            row = conn.execute(
                "INSERT INTO src.sources(title, author, kind, direction, content_type, languages, imported_languages,"
                " redistribution_allowed, notes, source_role, rights_status)"
                " VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id",
                (s.title, s.author, s.kind, s.direction, s.content_type, s.languages, s.imported_languages,
                 s.redistribution_allowed, s.notes, s.source_role, s.rights_status)).fetchone()
        ids[s.key] = row[0]
    for code, title in AUTHORITIES.items():
        row = conn.execute("SELECT id FROM src.sources WHERE short_code = %s", (code,)).fetchone()
        if row is None:
            row = conn.execute("INSERT INTO src.sources(title, kind, short_code, redistribution_allowed, source_role,"
                               " rights_status) VALUES (%s, 'external_authority', %s, false, 'external', 'not_needed')"
                               " RETURNING id", (title, code)).fetchone()
        ids[code] = row[0]
    return ids


def register_file(conn, root, source_id, path, *, role, covers=None, notes=None, edition_date=None, derived_from=None):
    digest = sha256(path)
    row = conn.execute("SELECT id FROM src.source_files WHERE source_id = %s AND sha256 = %s",
                       (source_id, digest)).fetchone()
    if row:
        return row[0]
    rel = str(path.relative_to(root)) if path.is_relative_to(root) else str(path)
    return conn.execute(
        "INSERT INTO src.source_files(source_id, storage_key, sha256, format, original_name, archive_path, edition_date,"
        " edition_role, covers, derived_from_id, notes) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id",
        (source_id, "local:" + rel.replace("\\", "/"), digest, FORMATS[path.suffix.lower()], path.name, rel,
         edition_date, role, covers, derived_from, notes)).fetchone()[0]


def mtime_date(path):
    import datetime
    return datetime.date.fromtimestamp(path.stat().st_mtime)


def main(argv=None):
    ap = argparse.ArgumentParser(description="Загрузка результатов Фазы 0 в src.*")
    ap.add_argument("--root", required=True, help="папка проекта владельца (где лежат архив и phase0/)")
    ap.add_argument("--reset", action="store_true", help="очистить src.* перед загрузкой (только разработка)")
    args = ap.parse_args(argv)
    root = Path(args.root)
    parsed_dir = root / "phase0" / "parsed"
    report = json.loads((root / "phase0" / "docx" / "conversion-report.json").read_text(encoding="utf-8"))
    version = git_sha()

    with connect() as conn:
        if args.reset:
            decided = conn.execute("SELECT count(*) FROM src.review_decisions").fetchone()[0]
            if decided:
                raise SystemExit(f"--reset запрещён: есть {decided} решений редактора, они ссылаются на записи src.*. "
                                 "Повторная загрузка без --reset создаёт новые пакеты рядом со старыми.")
            conn.execute("TRUNCATE src.review_groups CASCADE")
            conn.execute("TRUNCATE src.import_issues, src.lexeme_candidates, src.entry_senses, src.source_entries,"
                         " src.import_batches, src.source_files, src.sources CASCADE")
        source_ids = register_sources(conn, library_sources(parsed_dir))
        rows = Rows({k: v for k, v in source_ids.items() if k in AUTHORITIES})

        # Файлы из отчёта конвертации: .doc (оригинал из архива) → .docx (с ним работали парсеры).
        planned = []                                  # (rule, docx_file_id, docx_path)
        # Основные редакции регистрируются первыми: файл, побайтно совпадающий в двух папках (буквы г–р
        # терминологического), регистрируется один раз — и должен получить роль основной, а не сверки.
        ruled = [(classify(item["group"], Path(item["docx"]).name), item) for item in report]
        ruled.sort(key=lambda ri: ri[0] is None or ri[0].role != "primary")
        for rule, item in ruled:
            docx_path = Path(item["docx"])
            if rule is None:
                continue
            doc_path = Path(item["source"])
            sid = source_ids[rule.source]
            date = mtime_date(doc_path)
            doc_id = register_file(conn, root, sid, doc_path, role=rule.role, covers=rule.covers,
                                   notes=rule.notes, edition_date=date)
            docx_id = register_file(conn, root, sid, docx_path, role=rule.role, covers=rule.covers,
                                    notes="сконвертирован LibreOffice из .doc", edition_date=date,
                                    derived_from=doc_id)
            planned.append((rule, docx_id, docx_path))
        lugat = root / "dictionary.db"
        if lugat.exists():
            register_file(conn, root, source_ids["lugat_db"], lugat, role="secondary", edition_date=mtime_date(lugat),
                          notes="Только сверка полноты разбора")
        conn.commit()

        def batch_for(file_id, parser, summary=None):
            return conn.execute(
                "INSERT INTO src.import_batches(source_file_id, status, parser, parser_version, summary)"
                " VALUES (%s, 'preview_ready', %s, %s, %s) RETURNING id",
                (file_id, parser, version, Jsonb(summary or {}))).fetchone()[0]

        keys_2015 = {phrase_key(e["kt"]["text_raw"])        # основная — «отдельная книга» 2015-07
                     for e in json.loads((parsed_dir / "phraseology" / "фраз-сл-2015-07.json").read_text(encoding="utf-8"))
                     if e["parse_status"] != "duplicate"}
        appx_files = {sec["source_file"] for sec in json.loads(
            (parsed_dir / "speech-culture" / "appendices.json").read_text(encoding="utf-8"))}
        krt_primary_keys = {head_key(e) for f in (parsed_dir / "krt-rus" / "2017").glob("*.json")
                            for e in json.loads(f.read_text(encoding="utf-8"))}
        speech_batches, totals = {}, Counter()
        for rule, file_id, docx_path in planned:
            if rule.source == "speech" and docx_path.name in appx_files and not rule.parsed:
                # Раздел приложений, которого нет в основной редакции, грузится в пакет своего файла.
                speech_batches[docx_path.name] = batch_for(file_id, "tools/phase0/parse_speech_culture.py")
            for rel in rule.parsed:
                data = json.loads((parsed_dir / rel).read_text(encoding="utf-8"))
                parser = {"rus_krt": "parse_rus_krt.py", "terminology": "parse_terminology.py",
                          "krt_rus": "parse_krt_rus.py", "lessons": "parse_lessons.py"}.get(rule.source, "")
                if rule.source == "phraseology":
                    parser = "parse_phraseology_2015.py" if "2015" in rel else "parse_phraseology.py"
                if rule.source in ("speech", "etiquette"):
                    parser = "parse_speech_culture.py"
                parser = {"orthoepic": "parse_orthoepic.py", "thematic": "parse_thematic.py"}.get(rule.source, parser)
                if rel.startswith("glossaries/"):
                    parser = "parse_glossaries.py"
                if rel.startswith("library/"):
                    parser = "parse_library.py"
                if rel.endswith("appendices.json"):       # грузятся после цикла: у них два файла-источника
                    speech_batches[docx_path.name] = batch_for(file_id, "tools/phase0/" + parser)
                    continue
                batch = batch_for(file_id, "tools/phase0/" + parser)
                if rule.source in ("rus_krt", "terminology"):
                    n = load_ru_kt_dictionary(rows, batch, data)
                elif rule.source == "krt_rus":
                    n = load_kt_ru_dictionary(rows, batch, data,
                                              primary_keys=None if rule.role == "primary" else krt_primary_keys)
                elif rule.source == "phraseology":
                    if rule.role == "primary":
                        n = load_phraseology(rows, batch, data)
                    elif rel.endswith("фраз-сл-2015.json"):
                        n = load_phraseology(rows, batch, data, keys_2015=keys_2015, only_missing=True,
                                             note="only_in_previous_edition")
                    else:
                        n = load_phraseology(rows, batch, data, keys_2015=keys_2015)
                elif rule.source == "lessons":
                    n = load_lessons(rows, batch, data)
                elif rule.source == "orthoepic":
                    load = load_front_matter if rel.endswith("front-matter.json") else load_orthoepic
                    n = load(rows, batch, data)
                elif rule.source == "thematic":
                    n = load_ru_kt_dictionary(rows, batch, data)
                elif rel.startswith("glossaries/"):
                    n = load_glossary(rows, batch, data, rule.source)
                elif rel.startswith("library/"):
                    n = load_library(rows, batch, data)
                elif rel.endswith("errors.json"):
                    n = load_errors(rows, batch, data)
                else:
                    n = load_etiquette(rows, batch, data)
                counts = rows.flush(conn)
                conn.commit()
                totals.update(counts)
                print(f"  {rel:48} записей {n:6}  " + ", ".join(f"{k.split('.')[1]} {v}" for k, v in counts.items()))
        # Приложения: пункты из основной редакции и 4 раздела из ранней — каждый в пакет своего файла.
        appx = json.loads((parsed_dir / "speech-culture" / "appendices.json").read_text(encoding="utf-8"))
        n = load_appendices(rows, speech_batches, appx)
        counts = rows.flush(conn)
        conn.commit()
        totals.update(counts)
        print(f"  {'speech-culture/appendices.json':48} записей {n:6}  " +
              ", ".join(f"{k.split('.')[1]} {v}" for k, v in counts.items()))
        print("Итого:", dict(totals))
        print("Замечания:", dict(rows.issue_counter.most_common(12)))


if __name__ == "__main__":
    main()
