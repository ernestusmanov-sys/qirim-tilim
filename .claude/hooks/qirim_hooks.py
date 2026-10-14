"""Хуки Claude Code для проекта Qırım Tilim.

Подключены в пользовательских настройках (~/.claude/settings.json), потому что сессии обычно
запускаются не из папки проекта. Каждый режим сам проверяет, что действие относится к
qirim-tilim; остальные проекты не затрагиваются.

Режимы (аргумент командной строки, JSON события — на stdin):
  pre-edit   PreToolUse Write|Edit   — запрет правки уже существующих миграций db/migrations/NNNN_*.sql
  pre-shell  PreToolUse Bash|PowerShell — подтверждение для TRUNCATE/DROP/DELETE FROM/--reset
                                          (кроме явной цели *_test) и для записи в db/migrations
  post-edit  PostToolUse Write|Edit  — управляющие символы в файле; typecheck+lint для apps/api и
                                          apps/admin, тесты для apps/admin/src/lib, tools/phase0 и
                                          apps/import-worker
  stop       Stop                    — предупреждение, если API или админка (порт 3000/3001) остались запущенными
"""

import json
import os
import re
import shutil
import socket
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
MIGRATION = re.compile(r"^\d{4}_[\w-]+\.sql$")
DANGEROUS_SQL = re.compile(r"\b(TRUNCATE|DROP\s+(DATABASE|SCHEMA|TABLE)|DELETE\s+FROM)\b", re.I)
CONTROL = re.compile(rb"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
CHECKED_SUFFIXES = {".py", ".ts", ".tsx", ".js", ".mjs", ".sql", ".md", ".json", ".yaml", ".yml"}


def emit(obj):
    sys.stdout.write(json.dumps(obj))
    sys.exit(0)


def in_repo(path):
    try:
        Path(path).resolve().relative_to(REPO)
        return True
    except (ValueError, OSError):
        return False


def target_file(event):
    ti = event.get("tool_input") or {}
    tr = event.get("tool_response") or {}
    return ti.get("file_path") or (tr.get("filePath") if isinstance(tr, dict) else None)


# ---------------------------------------------------------------- PreToolUse: правка файла

def pre_edit(event):
    f = target_file(event)
    if not f or not in_repo(f):
        return
    p = Path(f).resolve()
    if p.parent == (REPO / "db" / "migrations").resolve() and MIGRATION.match(p.name) and p.exists():
        emit({"hookSpecificOutput": {
            "hookEventName": "PreToolUse",
            "permissionDecision": "deny",
            "permissionDecisionReason": (
                f"{p.name} — уже существующая миграция. Раннеры сверяют её хэш с базой, правка задним "
                "числом ломает все базы, где она применена. Изменение схемы — новой миграцией "
                "(следующий номер). Если файл точно нигде не применялся, правку делает человек вручную."),
        }})


# ---------------------------------------------------------------- PreToolUse: команда оболочки

def ask(reason):
    emit({"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "ask",
                                 "permissionDecisionReason": reason}})


def only_test_db(cmd):
    """Команда явно нацелена на qirim_tilim_test и не упоминает другие базы qirim_tilim."""
    return bool(re.search(r"qirim_tilim_test\b", cmd)) and not re.search(r"qirim_tilim(?!_test\b)", cmd)


def pre_shell(event):
    cmd = (event.get("tool_input") or {}).get("command") or ""
    # Базу можно выбрать и без слова qirim (PGDATABASE, DATABASE_URL), поэтому опасный SQL
    # проверяется в любой команде; освобождается только явная цель *_test.
    risky = DANGEROUS_SQL.search(cmd) or re.search(r"load_phase0\b.*--reset", cmd)
    if risky and not only_test_db(cmd):
        ask(f"Команда может менять или стирать данные базы ({risky.group(0)}). В рабочей базе Qırım Tilim "
            "решения редактора — ручной труд. Подтвердите, если это действительно нужно.")
    # Запрет правки миграций в pre-edit обходится записью через оболочку — здесь хотя бы спрашиваем.
    if re.search(r"db[/\\]+migrations[/\\]+\d{4}_", cmd) and re.search(
            r"(sed\s+-i|>|Set-Content|Add-Content|Out-File|Remove-Item|\brm\s|\bmv\s|Move-Item|"
            r"git\s+(checkout|restore)|WriteAll)", cmd, re.I):
        ask("Команда, похоже, меняет файл в db/migrations. Существующие миграции не правятся задним "
            "числом — изменение схемы оформляется новой миграцией.")


# ---------------------------------------------------------------- PostToolUse: после правки

def run(cmd, cwd, timeout=240):
    try:
        r = subprocess.run(list(cmd), cwd=cwd, capture_output=True, text=True, encoding="utf-8", errors="replace",
                           timeout=timeout, shell=False)       # без shell: путь файла не попадает в командную строку
        return r.returncode, (r.stdout + r.stderr).strip()
    except subprocess.TimeoutExpired:
        return 0, ""                                   # не мешаем работе, если проверка зависла


def tail(text, n=25):
    return "\n".join(text.splitlines()[-n:])


def post_edit(event):
    f = target_file(event)
    if not f or not in_repo(f):
        return
    p = Path(f).resolve()
    problems = []

    if p.suffix in CHECKED_SUFFIXES and p.exists():
        data = p.read_bytes()
        for m in list(CONTROL.finditer(data))[:5]:
            line = data.count(b"\n", 0, m.start()) + 1
            problems.append(f"управляющий символ 0x{m.group(0)[0]:02x} в строке {line} — вероятно, испорченное "
                            "экранирование (например, \\b превратился в backspace)")

    rel = p.relative_to(REPO).as_posix()
    app = next((a for a in ("api", "admin") if rel.startswith(f"apps/{a}/")), None)
    if app and p.suffix in {".ts", ".tsx"} and "/node_modules/" not in rel and "/.next/" not in rel:
        cwd = REPO / "apps" / app
        node = shutil.which("node") or "node"
        if app == "admin" and not (cwd / ".next" / "types").exists():
            # Типы маршрутов (LayoutProps и др.) Next создаёт сам; на чистой копии их ещё нет.
            run([node, "node_modules/next/dist/bin/next", "typegen"], cwd)
        code, out = run([node, "node_modules/typescript/bin/tsc", "-p", "tsconfig.json", "--noEmit"], cwd)
        if code:
            problems.append(f"typecheck apps/{app}:\n" + tail(out))
        code, out = run([node, "node_modules/eslint/bin/eslint.js", "--", str(p)], cwd)
        if code:
            problems.append("eslint:\n" + tail(out))
        if app == "admin" and rel.startswith("apps/admin/src/lib/"):
            # Модуль решения (draft.ts) — встроенный тест-раннер Node, без отдельных зависимостей.
            tests = sorted(str(t.relative_to(cwd)) for t in (cwd / "src" / "lib").glob("*.test.ts"))
            code, out = run([node, "--test", *tests], cwd) if tests else (0, "")
            if code:
                problems.append("тесты apps/admin:\n" + tail(out))
    elif rel.startswith("tools/phase0/") and p.suffix == ".py":
        code, out = run([sys.executable, "-m", "pytest", "-q", "test_candidates.py"], REPO / "tools" / "phase0")
        if code:
            problems.append("тесты tools/phase0:\n" + tail(out))
    elif rel.startswith("apps/import-worker/") and p.suffix == ".py":
        worker = REPO / "apps" / "import-worker"
        py = worker / ".venv" / "Scripts" / "python.exe"
        code, out = run([str(py if py.exists() else sys.executable), "-m", "pytest", "-q"], worker)
        if code:
            problems.append("тесты apps/import-worker:\n" + tail(out))

    if problems:
        emit({"decision": "block", "reason": f"Проверки после правки {rel} не прошли:\n\n" + "\n\n".join(problems)})


# ---------------------------------------------------------------- Stop

def stop(_event):
    busy = []
    for port in (3000, 3001):
        with socket.socket() as s:
            s.settimeout(0.3)
            if s.connect_ex(("127.0.0.1", port)) == 0:
                busy.append(port)
    if busy:
        emit({"systemMessage": (
            f"Порт {', '.join(map(str, busy))} занят — возможно, остался запущенным API или админка Qırım Tilim. "
            "Если сервер больше не нужен, остановите процесс node (иначе следующий запуск упадёт с EADDRINUSE).")})


def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else ""
    try:
        event = json.loads(sys.stdin.buffer.read().decode("utf-8") or "{}")
    except ValueError:
        if mode in ("pre-edit", "pre-shell"):           # не пропускаем молча то, что не смогли проверить
            ask("Хук Qırım Tilim не смог прочитать событие — проверка не выполнена.")
        event = {}
    {"pre-edit": pre_edit, "pre-shell": pre_shell, "post-edit": post_edit, "stop": stop}.get(mode, lambda e: None)(event)


if __name__ == "__main__":
    os.environ.setdefault("PYTHONIOENCODING", "utf-8")
    main()
