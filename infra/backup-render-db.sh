#!/usr/bin/env bash
# Резервная копия базы на Render на этот компьютер (у бесплатной базы Render копий не делает,
# а через 30 дней удаляет её — docs/architecture/19-render-deploy.md).
#
#   bash infra/backup-render-db.sh            → <репозиторий>/../backups/qirim_tilim-<дата>.dump
#
# Строка подключения — RENDER_DATABASE_URL из secrets/render/db.env (вне git). Хранятся последние
# 14 копий. Восстановить: pg_restore --no-owner -d <база> <файл> (затем — права по умолчанию, см. 19).
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck disable=SC1091
. "$here/secrets/render/db.env"
out="${BACKUP_DIR:-$here/../backups}"
mkdir -p "$out"
pg_dump_bin="${PG_DUMP:-pg_dump}"
command -v "$pg_dump_bin" >/dev/null 2>&1 || pg_dump_bin="/c/Program Files/PostgreSQL/16/bin/pg_dump"
file="$out/qirim_tilim-$(date +%Y-%m-%d_%H%M).dump"
"$pg_dump_bin" -Fc -Z 6 --no-owner -d "$RENDER_DATABASE_URL?sslmode=require" -f "$file.part"
mv "$file.part" "$file"
echo "Копия: $file ($(du -h "$file" | cut -f1))"
# по строке на файл: в пути есть пробел («новая темка»), обычный xargs резал его на куски
ls -1t "$out"/qirim_tilim-*.dump | tail -n +15 | xargs -r -d '\n' rm --
