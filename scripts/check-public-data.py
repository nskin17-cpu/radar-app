#!/usr/bin/env python3
"""Проверка данных перед коммитом и публикацией. Содержимое файлов не печатается."""

import argparse
import re
import subprocess
import sys
from pathlib import PurePosixPath


PRESET = re.compile(r"\bCRM_CLIENTS_PRESET\s*=\s*\[(?!\s*\])")
MOBILE = re.compile(r"(?<![\w+])(?:\+?[78][()\t\u00a0 -]*)?9(?:[()\t\u00a0 -]*[0-9]){9}(?!\w)")
PHONE_FIELD = re.compile(r"""(?i)\b(?:client_?phone|phone|телефон)['"]?\s*:\s*['"]?\s*$""")
CLIENT_SQL = re.compile(r"""(?i)\b(?:insert\s+into|copy)\s+(?:public\.)?["`]?clients\b""")


def check_text(text, path):
    if PRESET.search(text):
        return "Заполнен встроенный список клиентов."
    matches = list(MOBILE.finditer(text))
    if not matches:
        return None
    numbers = {re.sub(r"\D", "", match.group())[-10:] for match in matches}
    if len(numbers) >= 4:
        return "Найден список мобильных телефонов."
    if path.suffix in {".csv", ".tsv", ".sql"} or CLIENT_SQL.search(text):
        return "В файле данных найден мобильный телефон."
    # В проверках PDF используются фиктивные номера.
    if path == PurePosixPath("tests.html"):
        return None
    for match in matches:
        prefix = text[max(0, match.start() - 64):match.start()]
        if not PHONE_FIELD.search(prefix):
            continue
        # Разрешён только реквизит компании внутри шапки документов.
        if path == PurePosixPath("radar-docs.js") and prefix.splitlines()[-1].strip().startswith("phone:"):
            start = text.find("COMPANY = {")
            if 0 <= start < match.start() < text.find("};", start):
                continue
        return "В поле телефона сохранён номер."
    return None


def git(*args):
    return subprocess.check_output(["git", *args], stderr=subprocess.DEVNULL)


def entries(args):
    if args.staged:
        for entry in git("ls-files", "--stage", "-z").split(b"\0"):
            if entry:
                meta, name = entry.split(b"\t", 1)
                mode, oid, stage = meta.split()
                if stage != b"0":
                    raise ValueError("unmerged index")
                if mode != b"160000":
                    yield oid, name
        return

    refs = [args.ref or "HEAD"]
    if args.commits:
        # Проверяем также промежуточные коммиты, даже если список успели убрать.
        refs = git("rev-list", "--end-of-options", args.commits, "--").decode().splitlines()
        if not refs:
            refs = [args.commits.split("..")[-1] or "HEAD"]
    for ref in refs:
        for entry in git("ls-tree", "-rz", "--end-of-options", ref).split(b"\0"):
            if entry:
                meta, name = entry.split(b"\t", 1)
                _, kind, oid = meta.split()
                if kind == b"blob":
                    yield oid, name


def check(args):
    seen = set()
    errors = set()
    for oid, name in entries(args):
        if (oid, name) in seen:
            continue
        seen.add((oid, name))
        path = PurePosixPath(name.decode(errors="replace").lower())
        if path.name == "supabase-clients-seed.sql":
            errors.add("Обнаружен файл первоначальной загрузки клиентов.")
            continue
        data = git("cat-file", "blob", oid)
        if data.startswith((b"\xff\xfe", b"\xfe\xff")):
            text = data.decode("utf-16", errors="replace")
        elif b"\0" in data[:8192]:
            continue
        else:
            text = data.decode("utf-8", errors="replace")
        issue = check_text(text, path)
        if issue:
            errors.add(issue)
    for error in sorted(errors):
        print(error, file=sys.stderr)
    return int(bool(errors))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group()
    source.add_argument("--staged", action="store_true", help="проверить индекс Git перед коммитом")
    source.add_argument("--ref", help="проверить дерево указанного коммита (по умолчанию HEAD)")
    source.add_argument("--range", dest="commits", help="проверить коммиты BASE..HEAD или всю историю HEAD")
    options = parser.parse_args()
    try:
        sys.exit(check(options))
    except (OSError, ValueError, subprocess.CalledProcessError):
        sys.exit("Не удалось проверить файлы в Git. Публикация остановлена.")
