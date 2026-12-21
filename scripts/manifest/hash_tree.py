#!/usr/bin/env python3
"""Fingerprint every file under a root: sha256, size, mtime, relative path (TSV, NFC paths).

Usage: hash_tree.py <root> <out.tsv> [threads]
Resumable: paths already in out.tsv with the same size+mtime are not re-read.
Runs on hoth (ATX musica) and the nuc (Milan musica) so both sides hash locally.
"""
import hashlib
import os
import sys
import time
import unicodedata
from concurrent.futures import ThreadPoolExecutor

root, out = sys.argv[1], sys.argv[2]
threads = int(sys.argv[3]) if len(sys.argv) > 3 else 4
# SKIP: "|"-separated relative paths left out on purpose (e.g. the 2 TiB archivio_glc.hc).
skip = set(filter(None, os.environ.get("SKIP", "").split("|")))


def nfc(path: str) -> str:
    return unicodedata.normalize("NFC", path)


done = {}
if os.path.exists(out):
    with open(out, encoding="utf-8") as handle:
        for line in handle:
            parts = line.rstrip("\n").split("\t")
            if len(parts) == 4:
                done[parts[3]] = (parts[1], parts[2])

todo = []
for dirpath, dirnames, filenames in os.walk(root):
    dirnames[:] = [d for d in dirnames if d not in (".rsync-partial", ".trash-migration-atx")]
    for name in filenames:
        full = os.path.join(dirpath, name)
        rel = nfc(os.path.relpath(full, root))
        if rel in skip:
            continue
        st = os.stat(full)
        if done.get(rel) == (str(st.st_size), str(int(st.st_mtime))):
            continue
        todo.append((full, rel, st.st_size, int(st.st_mtime)))

print(f"{time.strftime('%F %T')} {len(done)} already hashed, {len(todo)} to hash", flush=True)


def digest(item):
    full, rel, size, mtime = item
    sha = hashlib.sha256()
    try:
        with open(full, "rb") as handle:
            for chunk in iter(lambda: handle.read(4 << 20), b""):
                sha.update(chunk)
    except OSError as err:
        return f"ERROR {rel}: {err}"
    return f"{sha.hexdigest()}\t{size}\t{mtime}\t{rel}"


errors = 0
with open(out, "a", encoding="utf-8") as handle, ThreadPoolExecutor(threads) as pool:
    for count, line in enumerate(pool.map(digest, todo), 1):
        if line.startswith("ERROR "):
            errors += 1
            print(line, flush=True)
            continue
        handle.write(line + "\n")
        if count % 1000 == 0:
            handle.flush()
            print(f"{time.strftime('%F %T')} {count}/{len(todo)}", flush=True)
print(f"{time.strftime('%F %T')} DONE errors={errors}", flush=True)
sys.exit(1 if errors else 0)
