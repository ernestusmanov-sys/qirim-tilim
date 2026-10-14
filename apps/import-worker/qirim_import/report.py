"""Отчёт о загрузке в src.* и сквозной поиск по всем источникам.

Запуск:
  python -m qirim_import.report                 сводка: источники, статусы, замечания
  python -m qirim_import.report --search агъыз  где встречается слово: заглавия, переводы, фразы
"""

import argparse
import sys

from .db import connect

SUMMARY = """
SELECT s.title, f.edition_role, count(*) AS entries,
       count(*) FILTER (WHERE e.parse_status = 'auto_parsed')  AS auto_parsed,
       count(*) FILTER (WHERE e.parse_status = 'needs_review') AS needs_review,
       count(*) FILTER (WHERE e.parse_status = 'duplicate')    AS duplicate
FROM src.source_entries e
JOIN src.import_batches b ON b.id = e.import_batch_id
JOIN src.source_files f ON f.id = b.source_file_id
JOIN src.sources s ON s.id = f.source_id
GROUP BY 1, 2 ORDER BY 1, 2"""

ISSUES = "SELECT issue_type, count(*) FROM src.import_issues GROUP BY 1 ORDER BY 2 DESC LIMIT %s"

# Кандидат совпадает со словом целиком или содержит его как отдельное слово. Основные редакции,
# без дословных повторов; на каждый источник — не больше limit записей (сначала точные совпадения).
SEARCH = r"""
WITH hits AS (
    SELECT DISTINCT ON (e.id)
           s.title, e.location, c.language, c.candidate_kind, c."text", left(e.body_raw, 140) AS body,
           (lower(c."text") = %(exact)s) AS exact, e.ordinal, b.id AS batch
    FROM src.lexeme_candidates c
    JOIN src.entry_senses es ON es.id = c.entry_sense_id
    JOIN src.source_entries e ON e.id = es.source_entry_id
    JOIN src.import_batches b ON b.id = e.import_batch_id
    JOIN src.source_files f ON f.id = b.source_file_id
    JOIN src.sources s ON s.id = f.source_id
    WHERE f.edition_role = 'primary' AND e.parse_status <> 'duplicate'
      AND c."text" ILIKE %(like)s AND c."text" ~* %(word)s
    ORDER BY e.id, (lower(c."text") = %(exact)s) DESC
), ranked AS (
    SELECT *, row_number() OVER (PARTITION BY title ORDER BY exact DESC, length("text"), ordinal) AS n,
           count(*) OVER (PARTITION BY title) AS total
    FROM hits
)
SELECT title, total, location, language, candidate_kind, "text", body
FROM ranked WHERE n <= %(limit)s ORDER BY title, n"""


def table(rows, headers):
    rows = [[("" if v is None else str(v)) for v in r] for r in rows]
    widths = [min(60, max(len(h), *(len(r[i]) for r in rows))) if rows else len(h) for i, h in enumerate(headers)]
    line = lambda r: "  ".join(c[:w].ljust(w) for c, w in zip(r, widths))   # noqa: E731
    print(line(headers))
    print("  ".join("-" * w for w in widths))
    for r in rows:
        print(line(r))


def main(argv=None):
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--search")
    ap.add_argument("--limit", type=int, default=5, help="записей на источник при поиске")
    args = ap.parse_args(argv)
    with connect() as conn:
        if args.search:
            w = args.search.strip().lower()
            rows = conn.execute(SEARCH, {"like": f"%{w}%", "word": rf"(^|[^[:alpha:]]){w}([^[:alpha:]]|$)",
                                         "exact": w, "limit": args.limit}).fetchall()
            totals = {r[0]: r[1] for r in rows}
            print(f"«{w}» — записей основных редакций: " + ", ".join(f"{t} — {n}" for t, n in totals.items()) + "\n")
            table([[r[0], r[2], r[3], r[4], r[5], r[6]] for r in rows],
                  ["источник", "где", "язык", "вид", "кандидат", "статья"])
            return
        table(conn.execute(SUMMARY).fetchall(),
              ["источник", "редакция", "записей", "без замечаний", "на проверку", "дубли"])
        print()
        table(conn.execute(ISSUES, (12,)).fetchall(), ["замечание", "сколько"])


if __name__ == "__main__":
    main()
