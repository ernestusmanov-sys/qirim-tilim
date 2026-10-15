#!/bin/sh
# Инициализация контейнера postgres (docker-entrypoint-initdb.d): роли qirim_api / qirim_ai.
# Выполняется один раз — при создании пустого тома с данными. Пароль — из QIRIM_API_PASSWORD.
set -eu
psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
  -v api_password="${QIRIM_API_PASSWORD:-qirim_api_dev_only}" -v owner="$POSTGRES_USER" \
  -f /qirim/roles.sql
