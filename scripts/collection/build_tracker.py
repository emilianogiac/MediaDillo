#!/usr/bin/env python3
"""Collection tracker for the Milan cinema share.

Builds cinema/collezione.xlsx (sheets: Movies, Shows, Backups) from the Milan
MediaDillo database and cinema/backup-log.csv, and appends backup runs to that log.

Usage (from the project root, on the Mac):
  python3 scripts/collection/build_tracker.py build
  python3 scripts/collection/build_tracker.py log-backup --files-copied N --gb-copied X \
      --files-deleted N --files-set-aside N --verified yes|no --notes "..." [--date YYYY-MM-DD]
      (log-backup rebuilds the workbook afterwards)
"""
import argparse
import csv
import datetime
import io
import subprocess
import sys
from pathlib import Path

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

NUC = "yoda@192.168.2.7"
CINEMA = "/mnt/cinema"
LOG_NAME = "backup-log.csv"
BOOK_NAME = "collezione.xlsx"
HERE = Path(__file__).resolve().parent
WORK = Path("tmp/collection")
LOG_HEADER = ["Date", "Source", "Destination", "Files copied", "GB copied", "Files deleted",
              "Files set aside", "Verified", "Notes"]
NUMERIC = {"Year", "Runtime (min)", "Seasons", "Files copied", "GB copied", "Files deleted",
           "Files set aside"}
CENTERED = NUMERIC | {"Episodes (have / total)", "Complete", "Quality", "Date", "Verified"}


def ssh(command: str, stdin: bytes | None = None) -> bytes:
    result = subprocess.run(["ssh", "-o", "BatchMode=yes", NUC, command], input=stdin,
                            capture_output=True, check=False)
    if result.returncode != 0:
        sys.exit(f"ssh failed: {command}\n{result.stderr.decode()}")
    return result.stdout


def query_csv(sql_file: str) -> list[list[str]]:
    psql = 'docker exec -i mediadillo-db-1 sh -c "psql -v ON_ERROR_STOP=1 -U \\$POSTGRES_USER -d \\$POSTGRES_DB"'
    out = ssh(psql, (HERE / sql_file).read_bytes())
    return list(csv.reader(io.StringIO(out.decode())))


def read_log() -> list[list[str]]:
    out = ssh(f"cat {CINEMA}/{LOG_NAME} 2>/dev/null || true").decode()
    rows = list(csv.reader(io.StringIO(out)))
    return rows if rows else [LOG_HEADER]


def write_remote(name: str, data: bytes) -> None:
    # Write next to the target, then rename, so a reader never sees a half-written file.
    ssh(f"cat > {CINEMA}/.{name}.tmp && mv -f {CINEMA}/.{name}.tmp {CINEMA}/{name}", data)


def to_cell(header: str, value: str):
    if header in NUMERIC and value:
        try:
            return float(value) if "." in value else int(value)
        except ValueError:
            return value
    return value


def add_sheet(book: Workbook, name: str, rows: list[list[str]]) -> None:
    sheet = book.create_sheet(name)
    header = rows[0]
    sheet.append(header)
    for row in rows[1:]:
        sheet.append([to_cell(h, v) for h, v in zip(header, row)])
    for cell in sheet[1]:
        cell.font = Font(name="Arial", bold=True, color="FFFFFF")
        cell.fill = PatternFill("solid", fgColor="305496")
    for row in sheet.iter_rows(min_row=2):
        for cell in row:
            cell.font = Font(name="Arial")
            column = header[cell.column - 1]
            if column == "IMDb" and cell.value:
                cell.hyperlink = cell.value
                cell.font = Font(name="Arial", color="0563C1", underline="single")
            if column in CENTERED:
                cell.alignment = Alignment(horizontal="center")
    for index, column in enumerate(header, 1):
        width = max(len(str(sheet.cell(r, index).value or "")) for r in range(1, sheet.max_row + 1))
        sheet.column_dimensions[get_column_letter(index)].width = min(max(width, len(column)) + 2, 60)
    sheet.freeze_panes = "A2"
    sheet.auto_filter.ref = sheet.dimensions


def build() -> None:
    movies, shows, log = query_csv("movies.sql"), query_csv("shows.sql"), read_log()
    book = Workbook()
    if book.active is not None:
        book.remove(book.active)
    add_sheet(book, "Movies", movies)
    add_sheet(book, "Shows", shows)
    add_sheet(book, "Backups", [log[0]] + list(reversed(log[1:])))
    WORK.mkdir(parents=True, exist_ok=True)
    local = WORK / BOOK_NAME
    book.save(local)
    write_remote(BOOK_NAME, local.read_bytes())
    print(f"{CINEMA}/{BOOK_NAME}: {len(movies) - 1} movies, {len(shows) - 1} shows, "
          f"{len(log) - 1} backup runs")


def log_backup(args: argparse.Namespace) -> None:
    rows = read_log()
    rows.append([args.date, args.source, args.destination, str(args.files_copied),
                 str(args.gb_copied), str(args.files_deleted), str(args.files_set_aside),
                 args.verified, args.notes])
    buffer = io.StringIO()
    csv.writer(buffer, lineterminator="\n").writerows(rows)
    write_remote(LOG_NAME, buffer.getvalue().encode())
    print(f"logged backup run {args.date}")
    build()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("build")
    entry = sub.add_parser("log-backup")
    entry.add_argument("--date", default=datetime.date.today().isoformat())
    entry.add_argument("--source", default="Milan cinema (nuc 192.168.2.7)")
    entry.add_argument("--destination", default="Backup Cinema (USB HDD on Mac)")
    entry.add_argument("--files-copied", type=int, required=True)
    entry.add_argument("--gb-copied", type=float, required=True)
    entry.add_argument("--files-deleted", type=int, required=True)
    entry.add_argument("--files-set-aside", type=int, required=True)
    entry.add_argument("--verified", choices=["yes", "no"], required=True)
    entry.add_argument("--notes", default="")
    args = parser.parse_args()
    if args.command == "build":
        build()
    else:
        log_backup(args)


if __name__ == "__main__":
    main()
