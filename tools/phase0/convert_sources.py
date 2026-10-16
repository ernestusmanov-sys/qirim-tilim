"""Фаза 0: конвертация первичных источников из .doc в .docx через LibreOffice.

Нужна потому, что разбор словарей опирается на оформление (жирный, курсив,
надстрочный индекс), а antiword отдаёт только голый текст. Исходники не
меняются: каждый файл копируется во временную папку, конвертируется, и
.docx кладётся в OUT_DIR с сохранением относительного пути.

Запуск: python tools/phase0/convert_sources.py [--soffice PATH]
"""

import argparse
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(r"D:\новая темка")
ARCHIVE = ROOT / "Сейран оджа АРХИВ" / "Компьютер"
DOCS = ARCHIVE / "Мои документы"
NOTEBOOK = ROOT / "Сейран оджа АРХИВ" / "Ноутбук"
OUT_DIR = ROOT / "phase0" / "docx"

# Источники, утверждённые владельцем (docs/architecture/09-owner-decisions.md), и их ранние редакции.
SOURCES = {
    "krt-rus-ukr": DOCS / "Крт.-Рус.-Укр.сл.(1,2,3 том)",            # 2012 — для сверки
    # Основная редакция с 2026-10-16 (16-archive-rescan.md, решение владельца 1): «от Эрнеса»;
    # недостающее (буква Ц) — из предыдущей редакции «в печать».
    "krt-rus-ukr-2017": NOTEBOOK / "КРУ Лемара в печать от Эрнеса",
    "krt-rus-ukr-2017-prev": NOTEBOOK / "КРУ Лемара в печать",
    # Рус.-крт. 2015–2018 — основная с 2026-10-16: «3 тома» (все буквы, кроме К) и «перераб» (З, И, К).
    "rus-krt-2015": NOTEBOOK / "РАБОЧИЙСТОЛ-1" / "ФАЙЛЫ" / "Рус.-крт.св 3тома",
    "rus-krt-2015-perer": NOTEBOOK / "Рус.-кр сл. перераб",
    # Терминологический: а, б, в, с–я 2014 г. (июль–август) с ноутбука — отредактированные; основная с 2026-10-16.
    "terminology-2014": NOTEBOOK / "рабочий стол" / "Сейран Усеинов" / "ТЕРМИНОЛОГИЧЕСКИЙ ОТ ДИЛЯВЕРА",
    "rus-krt": DOCS / "Рус.-Крт.сл.(1,2 том и др.)",
    "terminology": DOCS / "БОЛ ТЕРМИН СЛОВАРЬ" / "ТЕРМИНОЛОГИЧЕСКИЙ ОТ ДИЛЯВЕРА",
    "lessons-1-99": ROOT / "Уроки 1-99",
    "seyran-dersleri": ROOT / "Сейран оджанынъ дерслери",
}
# Из «перераб» — только файлы, которых нет в «3 тома» (А–Д, «Втупление», «З з - запас» — побайтные копии).
ONLY = {"rus-krt-2015-perer": {"Е е Ё ё.doc", "Ж ж - 1 - запас.doc", "Жж - 2 - в печать.doc", "Зз - в печать.doc",
                               "И и Й й.doc", "К к.doc"}}
# Фразеологические словари лежат в корне архива отдельными файлами.
PHRASEOLOGY_FILES = [
    "крт-рус-укр фраз-2.doc",
    "крт-рус.-укр фраз -1.doc",
    "рус-крт-укр фраз-1.doc",
    "рус-крт-укр фраз-2.doc",
]

DEFAULT_SOFFICE = [
    Path(r"C:\Program Files\LibreOffice\program\soffice.exe"),
    Path(r"C:\Program Files (x86)\LibreOffice\program\soffice.exe"),
]


def collect():
    """Пары (группа, путь) для всех .doc первичных источников, без временных файлов Word."""
    items = []
    for group, folder in SOURCES.items():
        for p in sorted(folder.rglob("*")):
            if p.is_file() and p.suffix.lower() == ".doc" and not p.name.startswith("~$") and (
                    group not in ONLY or p.name in ONLY[group]):
                items.append((group, folder, p))
    for name in PHRASEOLOGY_FILES:
        items.append(("phraseology", ARCHIVE, ARCHIVE / name))
    return items


def convert(soffice: Path, src: Path, dst: Path) -> str | None:
    """Конвертирует один файл. Возвращает текст ошибки или None."""
    dst.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        # Копия под ASCII-именем: LibreOffice на Windows ненадёжен с кириллицей в путях.
        work = tmp / "in.doc"
        shutil.copy2(src, work)
        profile = (tmp / "profile").as_uri()
        cmd = [
            str(soffice), f"-env:UserInstallation={profile}",
            "--headless", "--norestore", "--convert-to", "docx",
            "--outdir", str(tmp), str(work),
        ]
        try:
            r = subprocess.run(cmd, capture_output=True, timeout=600)
        except subprocess.TimeoutExpired:
            return "timeout"
        out = tmp / "in.docx"
        if not out.exists():
            return (r.stderr or r.stdout).decode(errors="replace").strip() or f"exit {r.returncode}"
        shutil.move(str(out), dst)
    return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--soffice", type=Path)
    args = ap.parse_args()
    soffice = args.soffice or next((p for p in DEFAULT_SOFFICE if p.exists()), None)
    if not soffice or not soffice.exists():
        sys.exit("soffice.exe не найден, укажите --soffice")

    items = collect()
    missing = [p for _, _, p in items if not p.exists()]
    if missing:
        sys.exit("Нет файлов:\n" + "\n".join(map(str, missing)))

    report = []
    for i, (group, base, src) in enumerate(items, 1):
        dst = OUT_DIR / group / src.relative_to(base).with_suffix(".docx")
        if dst.exists():
            status = "skipped (exists)"
        else:
            err = convert(soffice, src, dst)
            status = "ok" if err is None else f"FAIL: {err}"
        print(f"[{i}/{len(items)}] {status}  {group}/{src.name}", flush=True)
        report.append({"group": group, "source": str(src), "docx": str(dst), "status": status})

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    (OUT_DIR / "conversion-report.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    failed = [r for r in report if r["status"].startswith("FAIL")]
    print(f"\nВсего: {len(report)}, ошибок: {len(failed)}")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
