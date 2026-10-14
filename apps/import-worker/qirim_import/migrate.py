"""Лёгкий раннер миграций (07-repo-infra.md: пронумерованный SQL, не ORM).

Применяет db/migrations/NNNN_*.sql по порядку, каждый файл в своей транзакции, и записывает
применённые в public.schema_migrations вместе с sha256. Изменённый после применения файл —
ошибка: миграции не правятся задним числом, правка — новой миграцией.

Запуск: python -m qirim_import.migrate [--status]
"""

import argparse
import hashlib
import re
import sys
from pathlib import Path

from .db import connect

MIGRATIONS = Path(__file__).resolve().parents[3] / "db" / "migrations"
NAME = re.compile(r"^(\d{4})_[\w-]+\.sql$")


def migration_files(directory=MIGRATIONS):
    files = sorted(p for p in directory.glob("*.sql") if NAME.match(p.name))
    versions = [NAME.match(p.name).group(1) for p in files]
    if len(set(versions)) != len(versions):
        raise SystemExit(f"Повторяющиеся номера миграций в {directory}")
    return files


def sha256(path):
    """Хэш без учёта концов строк: git на Windows отдаёт файл с CRLF, на сервере — с LF."""
    return hashlib.sha256(path.read_bytes().replace(b"\r\n", b"\n")).hexdigest()


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--status", action="store_true", help="только показать, что применено")
    args = ap.parse_args(argv)
    with connect() as conn:
        conn.execute("""CREATE TABLE IF NOT EXISTS public.schema_migrations (
                            version text PRIMARY KEY, name text NOT NULL, sha256 text NOT NULL,
                            applied_at timestamptz NOT NULL DEFAULT now())""")
        conn.commit()
        applied = {v: (n, h) for v, n, h in conn.execute("SELECT version, name, sha256 FROM public.schema_migrations")}
        for path in migration_files():
            version = NAME.match(path.name).group(1)
            digest = sha256(path)
            if version in applied:
                if applied[version][1] != digest:
                    sys.exit(f"{path.name} изменён после применения (sha256 не совпадает) — нужна новая миграция")
                print(f"  применена  {path.name}")
                continue
            if args.status:
                print(f"  ожидает    {path.name}")
                continue
            with conn.transaction():
                conn.execute(path.read_text(encoding="utf-8"))
                conn.execute("INSERT INTO public.schema_migrations(version, name, sha256) VALUES (%s, %s, %s)",
                             (version, path.name, digest))
            print(f"  ПРИМЕНЕНА  {path.name}")


if __name__ == "__main__":
    main()
