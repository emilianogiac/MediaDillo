"""Behaviour tests for manifest.py, run against real files in a temp directory."""
import gzip
import hashlib
import json
import os
import subprocess
import threading
from pathlib import Path

import pytest

import manifest


@pytest.fixture
def cfg(tmp_path):
    root, state = tmp_path / 'collection', tmp_path / 'state'
    root.mkdir()
    state.mkdir()
    return manifest.Config(str(root), str(state / 'inventory.jsonl'),
                           str(state / 'catalog.jsonl'), str(state / 'priority.json'),
                           str(state))


def put(cfg, rel, text, mtime=1_700_000_000):
    path = Path(cfg.root, rel)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)
    os.utime(path, (mtime, mtime))
    return path


def published(cfg):
    lines = Path(cfg.root, '.manifest', 'manifest.jsonl').read_text().splitlines()
    return {r['p']: r for r in map(json.loads, lines)}


def sha(text):
    return hashlib.sha256(text.encode()).hexdigest()


def run(cfg):
    manifest.refresh(cfg)
    manifest.sign(cfg)


def forbid_hashing(monkeypatch):
    def fail(*_):
        raise AssertionError('file was hashed again')
    monkeypatch.setattr(manifest, 'hash_file', fail)


def test_publishes_signatures_usable_by_shasum(cfg):
    put(cfg, "film/L'été (1999)/film.mkv", 'movie')
    run(cfg)
    assert published(cfg)["film/L'été (1999)/film.mkv"]['h'] == sha('movie')
    check = subprocess.run(['shasum', '-a', '256', '-c', '.manifest/SHA256SUMS'],
                           cwd=cfg.root, capture_output=True)
    assert check.returncode == 0, check.stderr
    assert 'signed files: 1' in Path(cfg.root, '.manifest/summary.txt').read_text()


def test_refresh_lists_unsigned_files_and_ignores_own_folder(cfg):
    put(cfg, 'film/a.mkv', 'a')
    put(cfg, 'film/b.mkv.syncpart', 'half')
    manifest.refresh(cfg)
    manifest.refresh(cfg)
    assert list(published(cfg)) == ['film/a.mkv']
    assert published(cfg)['film/a.mkv']['h'] is None


def test_unchanged_files_are_not_hashed_again(cfg, monkeypatch):
    put(cfg, 'a.mkv', 'a')
    run(cfg)
    forbid_hashing(monkeypatch)
    run(cfg)
    assert published(cfg)['a.mkv']['h'] == sha('a')


def test_changed_file_is_hashed_again(cfg):
    put(cfg, 'a.mkv', 'old')
    run(cfg)
    put(cfg, 'a.mkv', 'newer', mtime=1_700_000_100)
    run(cfg)
    assert published(cfg)['a.mkv']['h'] == sha('newer')


def test_signature_follows_renamed_folder(cfg, monkeypatch):
    put(cfg, 'old/one.mkv', 'one', mtime=1)
    put(cfg, 'old/two.mkv', 'three', mtime=2)
    run(cfg)
    os.rename(Path(cfg.root, 'old'), Path(cfg.root, 'new'))
    forbid_hashing(monkeypatch)
    run(cfg)
    assert published(cfg)['new/one.mkv']['h'] == sha('one')
    assert published(cfg)['new/two.mkv']['h'] == sha('three')


def test_ambiguous_rename_is_not_guessed(cfg):
    put(cfg, 'a.nfo', 'aaaa')
    put(cfg, 'b.nfo', 'bbbb')
    run(cfg)
    os.rename(Path(cfg.root, 'a.nfo'), Path(cfg.root, 'c.nfo'))
    os.rename(Path(cfg.root, 'b.nfo'), Path(cfg.root, 'd.nfo'))
    manifest.refresh(cfg)
    assert published(cfg)['c.nfo']['h'] is None
    manifest.sign(cfg)
    assert published(cfg)['c.nfo']['h'] == sha('aaaa')
    assert published(cfg)['d.nfo']['h'] == sha('bbbb')


def test_new_file_does_not_inherit_from_a_file_that_still_exists(cfg):
    put(cfg, 'a.mkv', 'aaaa')
    run(cfg)
    put(cfg, 'b.mkv', 'bbbb')
    manifest.refresh(cfg)
    assert published(cfg)['b.mkv']['h'] is None


@pytest.mark.parametrize('remaining', [0, 1])
def test_unmounted_or_collapsed_share_keeps_the_last_manifest(cfg, remaining):
    paths = [put(cfg, f'{n}.mkv', str(n)) for n in range(4)]
    manifest.refresh(cfg)
    for path in paths[remaining:]:
        path.unlink()
    with pytest.raises(SystemExit):
        manifest.refresh(cfg)
    assert len(published(cfg)) == 4


def test_history_only_grows_when_content_changes(cfg):
    put(cfg, 'a.mkv', 'a')
    run(cfg)
    folder = Path(cfg.root, '.manifest/history')
    [saved] = folder.iterdir()
    older = folder / 'manifest-2000-01-01.jsonl.gz'
    saved.rename(older)
    manifest.publish(cfg)
    assert list(folder.iterdir()) == [older]
    assert sha('a') in gzip.decompress(older.read_bytes()).decode()


def test_catalog_survives_an_interrupted_write(cfg):
    put(cfg, 'a.mkv', 'a')
    Path(cfg.catalog).write_text('{"p": "half')
    run(cfg)
    assert published(cfg)['a.mkv']['h'] == sha('a')


def test_second_signer_does_nothing(cfg, monkeypatch):
    put(cfg, 'a.mkv', 'a')
    manifest.refresh(cfg)
    forbid_hashing(monkeypatch)
    with manifest.locked(os.path.join(cfg.state, 'sign.lock')):
        manifest.sign(cfg)


def test_priority_files_are_signed_first(cfg):
    for name in ('a.mkv', 'b.mkv'):
        put(cfg, name, name)
    manifest.refresh(cfg)
    Path(cfg.priority).write_text('["b.mkv"]')
    assert [item[0] for item in manifest.unsigned(cfg)] == ['b.mkv', 'a.mkv']


def test_gather_copies_another_collections_manifest(cfg, tmp_path):
    put(cfg, 'a.mkv', 'a')
    run(cfg)
    drive = tmp_path / 'drive'
    drive.mkdir()
    manifest.main(['gather', str(drive), f'home={cfg.root}'])
    copied = drive / '.manifest/others/home/manifest.jsonl'
    assert sha('a') in copied.read_text()


def test_gather_reports_a_missing_source(tmp_path):
    with pytest.raises(SystemExit, match='could not fetch'):
        manifest.gather(str(tmp_path), [f'gone={tmp_path}/nowhere'])


def test_misquoted_options_are_rejected(cfg):
    with pytest.raises(SystemExit, match='unexpected arguments'):
        manifest.main(['refresh', cfg.root, '--', f'--state {cfg.state}'])


def test_signer_waits_while_a_refresh_is_running(cfg):
    put(cfg, 'a.mkv', 'a')
    manifest.refresh(cfg)
    signer = threading.Thread(target=manifest.sign, args=(cfg,))
    with manifest.locked(os.path.join(cfg.state, 'refresh.lock')):
        signer.start()
        signer.join(0.5)
        assert signer.is_alive()
    signer.join(10)
    assert published(cfg)['a.mkv']['h'] == sha('a')


def test_partial_downloads_are_neither_listed_nor_signed(cfg):
    put(cfg, 'dls/incomplete/show/ep.mkv', 'half')
    put(cfg, 'dls/done.mkv', 'whole')
    manifest.refresh(cfg)
    assert list(published(cfg)) == ['dls/done.mkv']
    manifest.write_atomic(cfg.inventory, (json.dumps(['dls/incomplete/x.mkv', 1, 1]) + '\n').encode())
    assert manifest.unsigned(cfg) == []
