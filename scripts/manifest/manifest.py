#!/usr/bin/env python3
"""Keep a SHA-256 manifest of a media collection in ROOT/.manifest.

Media files are only ever read. The working inventory and catalog stay in a
state directory on the host; the files under ROOT/.manifest are replaced
atomically. Standard library only.

    manifest.py refresh ROOT --state DIR   list files, follow renames, publish
    manifest.py sign    ROOT --state DIR   hash unsigned files, publish hourly
    manifest.py run     ROOT --state DIR   refresh, then sign
    manifest.py gather  ROOT NAME=SOURCE   copy other collections' manifests in
"""
import argparse
import contextlib
import fcntl
import gzip
import hashlib
import json
import os
import shutil
import subprocess
import sys
import time
import unicodedata
from dataclasses import dataclass

MANIFEST_DIR = '.manifest'
PUBLISHED = ('manifest.jsonl', 'SHA256SUMS', 'summary.txt')
SKIP_DIRS = {MANIFEST_DIR, '@eaDir', '#recycle', '.Spotlight-V100',
             '.fseventsd', '.Trashes', '.TemporaryItems'}
# Torrents being downloaded: files change constantly and a read can block for hours.
PARTIAL_DOWNLOADS = 'dls/incomplete'
CHUNK = 8 << 20
PUBLISH_EVERY = 3600
LOG_EVERY = 600


@dataclass
class Config:
    root: str
    inventory: str
    catalog: str
    priority: str
    state: str


def nfc(text):
    return unicodedata.normalize('NFC', text)


def read_jsonl(path):
    """Yield records, ignoring a line left incomplete by an interrupted writer."""
    if not os.path.exists(path):
        return
    with open(path, encoding='utf-8') as handle:
        for line in handle:
            try:
                yield json.loads(line)
            except ValueError:
                continue


def write_atomic(path, data):
    folder, name = os.path.split(path)
    os.makedirs(folder or '.', exist_ok=True)
    temp = os.path.join(folder or '.', f'.{name}.tmp-{os.getpid()}')
    with open(temp, 'wb') as handle:
        handle.write(data)
        handle.flush()
        os.fsync(handle.fileno())
    os.replace(temp, path)


def append_records(path, records):
    os.makedirs(os.path.dirname(path) or '.', exist_ok=True)
    with open(path, 'a+b') as handle:
        if handle.tell():
            handle.seek(-1, os.SEEK_END)
            if handle.read(1) != b'\n':
                handle.write(b'\n')
        for record in records:
            handle.write((json.dumps(record) + '\n').encode())


@contextlib.contextmanager
def locked(path, blocking=True):
    """Yield True while holding an exclusive lock, False if it is taken."""
    os.makedirs(os.path.dirname(path) or '.', exist_ok=True)
    with open(path, 'a') as handle:
        try:
            fcntl.flock(handle, fcntl.LOCK_EX | (0 if blocking else fcntl.LOCK_NB))
        except BlockingIOError:
            yield False
            return
        yield True


def scan(root):
    """Return ([(relpath, size, mtime)], [error strings]) for every file."""
    items, errors = [], []
    for folder, dirs, files in os.walk(root, onerror=lambda e: errors.append(str(e))):
        dirs[:] = sorted(d for d in dirs if d not in SKIP_DIRS
                         and nfc(os.path.relpath(os.path.join(folder, d), root)) != PARTIAL_DOWNLOADS)
        for name in sorted(files):
            if name == '.DS_Store' or name.startswith('._') or name.endswith('.syncpart'):
                continue
            path = os.path.join(folder, name)
            try:
                info = os.lstat(path)
            except OSError as error:
                errors.append(str(error))
                continue
            rel = nfc(os.path.relpath(path, root))
            items.append((rel, info.st_size, int(info.st_mtime)))
    return items, errors


def load_inventory(cfg):
    return [(nfc(r[0]), r[1], r[2]) for r in read_jsonl(cfg.inventory)]


def load_catalog(cfg):
    return {(nfc(r['p']), r['s'], r['m']): r for r in read_jsonl(cfg.catalog)}


def renamed_records(items, signed):
    """Signatures for files that moved.

    A signature follows a file only when its size and mtime match signatures of
    vanished paths that all agree on one hash, and no more unsigned files claim
    it than paths disappeared. Anything else is hashed again.
    """
    present = {path for path, _, _ in items}
    vanished, claimants = {}, {}
    for (path, size, mtime), record in signed.items():
        if path not in present:
            vanished.setdefault((size, mtime), []).append(record)
    for item in items:
        if item not in signed and item[1] > 0:
            claimants.setdefault(item[1:], []).append(item[0])
    records = []
    for key, paths in claimants.items():
        old = vanished.get(key, [])
        if len({r['h'] for r in old}) != 1 or len(paths) > len(old):
            continue
        for path, source in zip(paths, old):
            records.append({'p': path, 's': key[0], 'm': key[1], 'h': source['h'],
                            'at': source.get('at'), 'from': source['p']})
    return records


def check_plausible(items, previous, force):
    """Refuse a listing that looks like an unmounted or half-visible share."""
    if force:
        return
    if not items:
        raise SystemExit('no files found: is the share mounted? (--force to override)')
    if previous and len(items) < len(previous) / 2:
        raise SystemExit(f'file count fell from {len(previous)} to {len(items)}; '
                         'not publishing (--force to override)')


def refresh(cfg, force=False):
    if not os.path.isdir(cfg.root):
        raise SystemExit(f'root not available: {cfg.root}')
    with locked(os.path.join(cfg.state, 'refresh.lock')), \
            locked(os.path.join(cfg.state, 'publish.lock')):
        items, errors = scan(cfg.root)
        check_plausible(items, load_inventory(cfg), force)
        body = ''.join(json.dumps(list(item)) + '\n' for item in items)
        write_atomic(cfg.inventory, body.encode())
        carried = []
        if not errors:
            carried = renamed_records(items, load_catalog(cfg))
            append_records(cfg.catalog, carried)
        summary = publish_locked(cfg, items, errors)
    print(f'{summary["files"]} files, {summary["signed"]} signed, '
          f'{len(carried)} signatures followed renames, {len(errors)} errors', flush=True)
    return summary


def publish(cfg):
    with locked(os.path.join(cfg.state, 'publish.lock')):
        return publish_locked(cfg, load_inventory(cfg), [])


def render(items, signed):
    rows, sums, done, done_bytes = [], [], 0, 0
    for path, size, mtime in sorted(items):
        record = signed.get((path, size, mtime))
        digest = record['h'] if record else None
        rows.append(json.dumps({'p': path, 's': size, 'm': mtime, 'h': digest,
                                'at': record.get('at') if record else None},
                               ensure_ascii=False))
        if digest:
            done += 1
            done_bytes += size
            if '\n' not in path and '\\' not in path:
                sums.append(f'{digest}  ./{path}')
    stats = {'files': len(items), 'bytes': sum(i[1] for i in items),
             'signed': done, 'signed_bytes': done_bytes}
    return ''.join(r + '\n' for r in rows), ''.join(s + '\n' for s in sums), stats


def publish_locked(cfg, items, errors):
    if not os.path.isdir(cfg.root):
        raise SystemExit(f'root not available: {cfg.root}')
    manifest, sums, stats = render(items, load_catalog(cfg))
    target = os.path.join(cfg.root, MANIFEST_DIR)
    summary = (f'generated: {time.strftime("%Y-%m-%d %H:%M:%S %z")}\n'
               f'files: {stats["files"]}\n'
               f'size: {stats["bytes"] / 1e12:.2f} TB\n'
               f'signed files: {stats["signed"]}\n'
               f'signed size: {stats["signed_bytes"] / 1e12:.2f} TB\n'
               f'listing errors: {len(errors)}\n')
    for name, text in zip(PUBLISHED, (manifest, sums, summary)):
        write_atomic(os.path.join(target, name), text.encode())
    keep_history(os.path.join(target, 'history'), manifest.encode())
    return stats


def keep_history(folder, manifest):
    """Store one compressed copy per day, only when the content has changed."""
    os.makedirs(folder, exist_ok=True)
    saved = sorted(n for n in os.listdir(folder) if n.startswith('manifest-'))
    if saved:
        with gzip.open(os.path.join(folder, saved[-1])) as handle:
            if handle.read() == manifest:
                return
    name = f'manifest-{time.strftime("%Y-%m-%d")}.jsonl.gz'
    write_atomic(os.path.join(folder, name), gzip.compress(manifest, mtime=0))


def yield_to_refresh(cfg):
    """Pause while a refresh runs: listing a busy network share is many times slower."""
    with locked(os.path.join(cfg.state, 'refresh.lock')):
        pass


def hash_file(cfg, item):
    """Return a catalog record, or None if the file changed while being read."""
    path = os.path.join(cfg.root, item[0])
    if not os.path.lexists(path):
        path = os.path.join(cfg.root, unicodedata.normalize('NFD', item[0]))
    before = os.stat(path)
    digest = hashlib.sha256()
    with open(path, 'rb') as handle:
        for block in iter(lambda: handle.read(CHUNK), b''):
            digest.update(block)
            yield_to_refresh(cfg)
    after = os.stat(path)
    seen = {(s.st_size, int(s.st_mtime)) for s in (before, after)}
    if seen != {item[1:]}:
        return None
    return {'p': item[0], 's': item[1], 'm': item[2], 'h': digest.hexdigest(),
            'at': int(time.time())}


def unsigned(cfg):
    signed = load_catalog(cfg)
    todo = [item for item in load_inventory(cfg) if item not in signed
            and not item[0].startswith(PARTIAL_DOWNLOADS + '/')]
    if os.path.exists(cfg.priority):
        with open(cfg.priority, encoding='utf-8') as handle:
            rank = {nfc(p): i for i, p in enumerate(json.load(handle))}
        todo.sort(key=lambda item: rank.get(item[0], len(rank)))
    return todo


def sign_pass(cfg):
    todo = unsigned(cfg)
    total = sum(item[1] for item in todo)
    print(f'{len(todo)} files / {total / 1e12:.2f} TB to hash', flush=True)
    read = count = 0
    start = logged = published = time.time()
    for item in todo:
        if not os.path.isdir(cfg.root):
            raise SystemExit('root not available, stopping')
        try:
            record = hash_file(cfg, item)
        except OSError as error:
            print('ERR', item[0], error, flush=True)
            continue
        if record:
            append_records(cfg.catalog, [record])
            read += item[1]
            count += 1
        now = time.time()
        if now - logged > LOG_EVERY:
            logged, rate = now, max(read / (now - start), 1)
            print(f'{count} files, {read / 1e12:.2f}/{total / 1e12:.2f} TB, '
                  f'{rate / 1e6:.0f} MB/s, ~{(total - read) / rate / 3600:.1f} h left', flush=True)
        if now - published > PUBLISH_EVERY:
            published = now
            publish(cfg)
    print(f'pass done, {count} files signed', flush=True)


def sign(cfg):
    """Sign until nothing new has been listed. Only one signer runs at a time."""
    if not os.path.exists(cfg.inventory):
        raise SystemExit('no inventory yet: run refresh first')
    with locked(os.path.join(cfg.state, 'sign.lock'), blocking=False) as mine:
        if not mine:
            print('a signer is already running', flush=True)
            return
        if shutil.which('caffeinate'):
            subprocess.Popen(['caffeinate', '-ims', '-w', str(os.getpid())])
        while True:
            listed = os.stat(cfg.inventory).st_mtime_ns
            sign_pass(cfg)
            publish(cfg)
            if os.stat(cfg.inventory).st_mtime_ns == listed:
                return


def gather(root, sources):
    """Copy manifests of other collections to ROOT/.manifest/others/NAME.

    SOURCE is another collection root, local or as host:/path (fetched with scp).
    """
    failed = []
    for spec in sources:
        name, _, source = spec.partition('=')
        if not source or name in ('', '.', '..') or '/' in name:
            raise SystemExit(f'expected NAME=SOURCE, got {spec!r}')
        target = os.path.join(root, MANIFEST_DIR, 'others', name)
        os.makedirs(target, exist_ok=True)
        remote = ':' in source.split('/')[0]
        for filename in PUBLISHED:
            origin = f'{source.rstrip("/")}/{MANIFEST_DIR}/{filename}'
            temp = os.path.join(target, f'.{filename}.tmp-{os.getpid()}')
            command = ['scp', '-q', '-o', 'BatchMode=yes'] if remote else ['cp']
            if subprocess.run(command + [origin, temp]).returncode:
                failed.append(f'{name}/{filename}')
                continue
            os.replace(temp, os.path.join(target, filename))
    if failed:
        raise SystemExit('could not fetch: ' + ', '.join(failed))


def parse(argv):
    parser = argparse.ArgumentParser(description='SHA-256 manifest of a media collection')
    parser.add_argument('command', choices=['refresh', 'sign', 'run', 'publish', 'gather'])
    parser.add_argument('root')
    parser.add_argument('sources', nargs='*', help='gather only: NAME=SOURCE')
    parser.add_argument('--state', default='manifest-state')
    parser.add_argument('--inventory')
    parser.add_argument('--catalog')
    parser.add_argument('--priority')
    parser.add_argument('--force', action='store_true', help='accept an implausible listing')
    return parser.parse_args(argv)


def main(argv=None):
    args = parse(argv)
    if args.command == 'gather':
        return gather(args.root, args.sources)
    if args.sources:
        raise SystemExit(f'unexpected arguments: {args.sources}')
    cfg = Config(
        root=args.root, state=args.state,
        inventory=args.inventory or os.path.join(args.state, 'inventory.jsonl'),
        catalog=args.catalog or os.path.join(args.state, 'catalog.jsonl'),
        priority=args.priority or os.path.join(args.state, 'priority.json'))
    if args.command in ('refresh', 'run'):
        refresh(cfg, args.force)
    if args.command in ('sign', 'run'):
        sign(cfg)
    if args.command == 'publish':
        publish(cfg)


if __name__ == '__main__':
    sys.exit(main())
