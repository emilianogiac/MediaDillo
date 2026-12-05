# Collection manifest

Keeps a SHA-256 record of a media collection inside the collection itself, so any copy can be
checked or compared on its own. Media files are only read. Python 3.11+, no dependencies.

## What gets published, in `ROOT/.manifest/`

| File | Contents |
|---|---|
| `manifest.jsonl` | One line per file: `p` path, `s` size, `m` mtime, `h` SHA-256, `at` when signed. `h` is null until signed |
| `SHA256SUMS` | Signed files, for `shasum -a 256 -c .manifest/SHA256SUMS` run from `ROOT` |
| `summary.txt` | When generated, file count, size, how much is signed |
| `history/` | Compressed copy per day on which something changed |
| `others/NAME/` | Manifests of other collections, copied in by `gather` |

## Use

```bash
manifest.py refresh ROOT --state DIR     # list files, follow renames, publish
manifest.py sign    ROOT --state DIR     # hash unsigned files (resumable), publish hourly
manifest.py run     ROOT --state DIR     # both
manifest.py gather  ROOT name=/other/root name2=user@host:/other/root
./install-timers.sh ROOT DIR HH:MM       # nightly systemd user timers, host time zone
```

`DIR` holds `inventory.jsonl`, `catalog.jsonl` (the signatures; back it up) and an optional
`priority.json` (list of paths to sign first). `--inventory`, `--catalog` and `--priority` override
the file names.

## Behaviour

- A running signer pauses while `refresh` lists the files.
- A file is hashed once. It is hashed again only if its size or mtime changes.
- A renamed or moved file keeps its signature when size and mtime identify it unambiguously
  (the catalog record notes the old path in `from`); otherwise it is hashed again.
- `refresh` refuses to publish if no files are found or the count falls by more than half, which
  usually means the share is not mounted. `--force` overrides.
- A signature shows what the file contained when first read. Detecting later corruption means
  reading the file again, for example with `shasum -c`.

## Tests

```bash
uv run --no-project --with pytest python -m pytest scripts/manifest/test_manifest.py
```
