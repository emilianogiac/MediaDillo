# TODO

## 2026-12-18: Milan NAS migration (UNAS2 192.168.2.6 -> UNAS Pro 192.168.2.112)

Seed copy: Backup Cinema -> new NAS from the Mac (`tmp/newnas/run.sh`, logs in `tmp/newnas/logs/`).
- [x] film_4k, film_3d, mov_salvati, film (fill-in) copied 2026-12-18
- [x] sistemanda copied from the old NAS via nuc (276 files / 39.0 GB, path+size identical)
- [ ] serie_tv (8.1 TB) — running, ETA ~2026-12-19 09:00
- [ ] Catch-up from the old NAS for changes since 2026-12-06 (serie_tv, film, everything in scope)
- [ ] Verify the new NAS against `.manifest` SHA-256
- [ ] Cutover-only folders: `dls` (qBittorrent incomplete/seeding — stop qBittorrent first), plus the `docs` share (`fumetti` for Kavita) — not in the cinema sync scope
- [ ] 1. Give the new NAS 192.168.2.6 (old NAS moves first, see 3)
- [ ] 2. Services on nuc: fstab mounts `//192.168.2.6/cinema` and `//192.168.2.6/docs` (creds `/root/.smbcredentials`); MediaDillo, Jellyfin, Radarr, Sonarr, qBittorrent use /mnt/cinema, Kavita uses /mnt/docs/fumetti. New NAS needs both shares with the same names and credentials; remount (needs sudo) and restart containers
- [ ] 3. New IP for the old UNAS2
- [ ] 4. Re-format old UNAS2 RAID1 -> RAID0 (24 -> 48 TB) as a backup target
- [x] 5. Import musica, documenti, archivio from UNAS ATX (192.168.21.10): done 2026-12-21, Milan verified exact vs ATX by SHA-256 (fingerprints in `analysis/signatures/shares/`, report `analysis/atx-import-report-2026-12-20.md`)
- [x] Comics: docs/fumetti -> documenti/biblioteca/fumetti (hash-verified, 4,525 files); nuc fstab mounts documenti at /mnt/documenti; Kavita volume repointed (2026-12-21)
- [ ] Kavita: run Scan Library on each library (stale entries, Other Comics still lists /data/asterix); update 0.9.1.4 -> 0.9.2
- [ ] Remove docs/fumetti once Kavita is confirmed working (user approval)
- [ ] Empty `.trash-migration-atx` on musica and documenti (incl. fumetti-old) — confirm UniFi SMB recycle bin first
- [ ] docs/backups/psc -> documenti: on hold
- [x] 2026-12-21 Collection tracker + backup log in cinema root (`scripts/collection/build_tracker.py`)
- [x] 2026-12-21 Smetto quando voglio (2014) and Ad honorem upgraded to 1080p; old copies in their film `.trash`
- [ ] Empty `cinema/.recycle/2026-12-21-cleanup` (51 GB) to free space; later the two Smetto `.trash` folders
- [ ] archivio_glc.hc: Milan copy damaged (757-760 GiB); user to inspect ATX copy on Windows
- [ ] BACKUP-01 reattached: finish documenti.backup01 / archivio.backup01 fingerprints
- [ ] Temporary mounts /mnt/mil_* (nuc) and /mnt/{musica,documenti,archivio} (hoth) don't survive reboot
- [ ] Mac: static route `192.168.2 via 192.168.2.1` (unknown source, likely a VPN app) forced NAS traffic through the UDM at ~1G; deleted 2026-12-18, may return

## 2026-12-05: re-downloads and trash cleanup

- [x] LOTR 4K trilogy replaced with the smaller dual-language files; old copies deleted
- [x] Deleted: 54 film trash videos, Gatto Silvestro, old Lupin III S03 FLVs, 15 Montalbano copies
- [x] 9-1-1 S09E10/E12/E17 restored from .trash
- [x] Ronin subtitles rebuilt (original kept in the film's .trash until checked on a TV)
- [x] 13 Camilleri introductions saved in Montalbano `Extras/`
- [x] Deleted the 14 remaining old Montalbano copies
- [ ] Re-download: Harry Potter 3 (Azkaban), Scooby-Doo incontra Batman (silent last 10 min)
- [ ] Decide: Acqua e sapone old copy (51 s longer) still in .trash

## Open

### Downloads filed 2026-12-04 (analysis/dls-filing-2026-12-04.json)
- [x] 2026-12-04 Lupin III S03: 14 complete episodes upgraded to 1080p (old FLVs in Season 03/.trash); 36 stay uncut 480p, their HD TV edit parked in sistemanda/on_hold (moves: analysis/lupin3-s03-moves-2026-12-04.json)
- [x] 2026-12-05 Emptied Lupin III `Season 03/.trash`
- [ ] Runner / The Rush: keep library AV1 copy or the new H.264 in `sistemanda/film`
- [x] 2026-12-04 Unwanted downloads moved to `dls/.trash/2026-12-04-not-imported`; completed torrents removed, no hard links left
- [x] `dls/.trash/2026-12-04-not-imported` is gone (checked 2026-12-05)

### Backup Cinema <- Milan mirror (second sync, done 2026-12-05 evening)
- [x] 461 files (303 GB) copied, 349 (783 GB) set aside in `.sync-quarantine-2026-12-05` on the drive; last 47 GB re-read OK
- [x] 2026-12-05 Quarantine and drive Trash gone (already removed before the approved cleanup ran; 4.6 TB free)
- [x] 2026-12-05 Sync now deletes confirmed-covered files, sets aside the rest, stops on large removals; third sync run (2 artwork files)
- [ ] Madagascar 2 (2008): new clean copy in place on Milan (old damaged one deleted 2026-12-06). Backup gets it at the next sync; Austin copy still damaged (user: no action for now)
- [ ] Find other damaged files: identical copies pass signature checks, only a decode or zero-run scan shows it

### Backup Cinema <- Milan sync (done 2026-12-05)
- [x] Quarantine, moves and 38,199 copies; resumed after the drive stopped responding at 02:33;
      filesystem check and re-read of the last 41.6 GB passed (analysis/sync-mil-to-backup/resume.log)
- [x] 2026-12-05 `.sync-quarantine-2026-12-04` moved to the drive's macOS Trash, later deleted
- [ ] Decide on held files (hold.csv): 4K TV to copy to Milan, Lupin III S02 FLVs
- [ ] Watch the Sabrent enclosure / cable for another drop

### Manifests and signatures (#134, branch issue-134-collection-manifest, not pushed)
- [x] `.manifest/` on Milan, ATX and Backup Cinema; nightly timers on nuc and hoth
- [ ] First full signing pass (Milan, ATX, Backup Cinema)
- [ ] Add `.manifest` to FreeFileSync exclusions if jobs cover the whole `cinema` folder
- [ ] Push and open the PR

### ATX / Backup ATX: wrong film labels (added 2026-12-04, deferred)
Fix on the "Backup ATX" drive first, then on ATX (hoth). Milan is already correct.

- [ ] `film/Italia Germania 4-3 (1990)` is the IT (1990) miniseries, held in Milan under
      `serie_tv/IT - Il pagliaccio assassino (1990)` (identical file). Relabel/move to TV shows.
      Do not import it as a film.
- [ ] `film/Robin Hood - Principe dei ladri (1991)` is Robin Hood (2010), identical to Milan's
      `film/Robin Hood (2010)`. Relabel.
- [ ] Afterwards: no copy of the film Italia Germania 4-3, Robin Hood - Principe dei ladri (1991)
      or Robin Hood: Men in Tights (1993) was found on either volume (searched by name).

### Backup ATX -> Milan import: leftovers (plan: analysis/hdd-to-mil-2026-12-04.md)
- [ ] Walker S01E04 not renamed: no provider title, and S01E03/E04 content does not clearly fit the slots
- [x] 2026-12-05 Montalbano S01E01-E02 subtitles saved as `.ita.srt`
- [ ] Walker: multi-episode secondaries not counted as owned (194/202)
- [ ] Add the new shows and films to Sonarr/Radarr
- [ ] Empty `.trash` after spot-checking upgrades (list: analysis/upgrade-swaps-2026-12-04.json)
- [ ] Library-wide: pre-existing episode renames still pending in other shows (not touched)

### Housekeeping
- [ ] Full checksum: signing runs; check with `python3 tmp/sync1204/full/report.py`
- [ ] Optional: fix shifted song chapters in the Pink Floyd Pulse rip (lossless remux)
- [ ] Remove the stale `mustafar` entry from known_hosts (key for 192.168.2.7 is already trusted)
- [x] `film/.trash` partial copy of Italia Germania 4-3 is gone (checked 2026-12-05)

## Done
- [x] 2026-12-04 `sistemanda/.trash` permanently deleted (34 files, 14.5 GB)
- [x] 2026-12-04 Perry Mason "Maligned Mobster": complete copy added as {edition-Extended Edition}
- [x] 2026-12-04 Gatto Silvestro (redundant) and Pulse extras moved to `sistemanda/.trash`; empty staging folders cleared; H.265 encode cancelled
- [x] 2026-12-04 I promessi sposi (Trio) split into 5 episodes and filed in `serie_tv`; two-part originals in `sistemanda/.trash`
- [x] 2026-12-04 Organized imports: episode renames (analysis/rename-map-2026-12-04.csv), 38 upgrades,
      4 gap fills, 30 Perry Mason TV films, Pink Floyd Pulse, Dalla Russia con amore 4K edition
- [x] 2026-12-04 Copied groups A-F (2187 files, 1288 GB); verification passed
- [x] 2026-12-04 14 new films and 11 new shows matched and moved into the library
- [x] 2026-12-04 Milan `film/Pinocchio (1940)` rematched to Pinocchio (2012, d'Alò) and renamed
