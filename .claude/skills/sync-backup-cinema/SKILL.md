---
name: sync-backup-cinema
description: Mirror the Milan cinema library onto the "Backup Cinema" drive attached to the Mac and keep the SHA-256 signatures current. Use when the user says sync/update/refresh Backup Cinema, mirror Milan to the backup drive, or asks for the backup to reflect Milan.
---

# Sync Milan to Backup Cinema

Milan (`/mnt/cinema` on nuc 192.168.2.7, `/Volumes/cinema` on the Mac) is the source of truth. The drive (`/Volumes/Backup Cinema/cinema`) must mirror it. Everything runs from the project root through `tmp/sig/tonight.sh`; never `cd`.

## Before starting
1. `ls "/Volumes/Backup Cinema/cinema"` must work and the drive must not be read-only. If not, stop and tell the user.
2. `ssh -o BatchMode=yes yoda@192.168.2.7 true` must work. Milan itself is read through the nuc, because Mac SMB listings go stale.
3. Check nothing else is writing to Milan (qBittorrent finishing, a scan, a peer session) with `docker ps` and the qBittorrent API on the nuc. Ask before syncing during a download burst.

## Steps
1. **Prep (changes nothing):** `tmp/sig/tonight.sh prep`
   - stops the signers, re-inventories Milan and the drive, clears the probe and verdict caches, then plans and prints the summary.
   - Read the summary. Report to the user: files to copy (count, GB), files to delete, files set aside, free space on the drive after the sync.
2. **Stop and show the plan** if any of these is true, and wait for a yes:
   - anything is set aside for review (exists only on the drive, or can't be confirmed identical)
   - removal exceeds 300 files or 100 GB (apply aborts unless `--allow-large`)
   - the copy does not fit on the drive
   - the plan contains "same size and date as Milan but different content": one copy may be damaged. Look at it with `tmp/sig/decode_check.sh` before deciding.
3. **Apply:** `tmp/sig/tonight.sh apply`. It runs for hours; run it in the background and report progress when asked. It is resumable: running it again continues from the journal in `analysis/sync-mil-to-backup/`.
   - `apply` also refreshes and publishes the drive's `.manifest`, then restarts the signers (nuc service and the Mac Backup signer).
4. **Verify:** the apply log must end with zero "FAILED check" lines and zero "not confirmed, set aside". Then compare signatures: Milan and the drive must show 0 differing signatures among files signed on both sides (`tmp/sig/eta.py` prints signing progress per machine). A differing signature is a damaged copy: re-read both files before blaming either.

## Rules (from the user)
- Sync everything on Milan EXCEPT `dls`, `trinacria`, `backups`, `fumetti`. Hidden files, `.recycle`, `.trash` and `.manifest` are skipped too.
- Milan wins. During sync, delete from the drive when an identical copy is confirmed on Milan by signature, or when an old version is replaced and the new copy passes its check. Set aside (never delete) anything that exists only on the drive or can't be confirmed.
- Deleting what already sat on the drive but is not covered by that rule needs its own explicit yes from the user.
- Permanent deletion (including emptying the `.sync-quarantine-*` folders or the drive's Trash) only with the user's explicit approval.
- Use `trash`, never `rm -rf`. Never hard link.
- Signing over CIFS slows scans about 7x. If the user is scanning with MediaDillo, pause the signer (`tonight.sh` stops it during prep/apply) and resume with `tmp/sig/tonight.sh resume-hashing`.

## After
- Log the run (the user tracks every backup): `python3 scripts/collection/build_tracker.py log-backup --files-copied N --gb-copied X --files-deleted N --files-set-aside N --verified yes|no --notes "..."`. It appends to `cinema/backup-log.csv` and rebuilds `cinema/collezione.xlsx` (Movies, Shows, Backups sheets). Use `--verified no` if step 4 is not clean, and say why in the notes.
- Report: copied, deleted, set aside, drive free space, and signing ETA per machine (nuc, hoth, Mac Backup).
- Austin (hoth) is not touched by this sync.
