"""Подключение к базе: только через DATABASE_URL (07-repo-infra.md — без привязки к хостингу)."""

import os

import psycopg

DEFAULT_URL = "postgres://qirim:qirim_dev_only@localhost:5432/qirim_tilim"   # infra/.env.example


def connect(url=None):
    return psycopg.connect(url or os.environ.get("DATABASE_URL", DEFAULT_URL))
