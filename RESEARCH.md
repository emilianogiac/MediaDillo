# RESEARCH.md

## 2026-11-27 — TV library audit: verified-clean roster

Audit of the Milan deployment (library root `/mnt/cinema`). Every TV show that holds episode files was checked — 181 shows in total.

### The three checks

Each show was run through three independent checks:

1. **Title match.** Does the title token in each episode filename match the episode title the database holds for that episode?
2. **Numbering contiguity.** Within each season, is the sequence of present episode numbers contiguous?
3. **Duration sanity.** Is any file's duration a wild outlier against the median duration of its own season?

### The split

| Bucket | Shows | Status |
|---|---|---|
| Total shows holding episode files | 181 | |
| Passed all three checks | 121 | Clean — closed, see roster below |
| Passed title + duration, failed numbering | 9 | Correctly attributed, episodes simply not owned → `to_download.md` |
| Genuine title mismatches | 51 | Being worked separately |

### Honesty caveat on the evidence class

A filename-vs-DB-title match proves that the filename and the database agree. It does **not** prove that either is correct. Filenames in this library were originally generated from provider data, so that agreement can be circular: if the provider mis-attached a title, the filename inherited the same error and the two will agree on it.

For these 121 shows there is no independent signal of mis-attributed provider data. Contrast the show **I Puffi**, where TVDB's Italian episode titles are demonstrably mis-attached to the wrong episodes — nothing in the filenames or the database revealed it, and only reading the in-video title card settled which episode was which. The 121 below are therefore treated as **closed**, but the evidence class is weaker than a title-card verification. If a specific show is ever disputed, re-verify it against the video itself, not against the filename.

A second limit applies to check 2: it compares each season's present episode numbers against the range from that season's own lowest to its own highest present number, so it detects **interior holes only**. Episodes missing from the start or end of a season, and whole absent seasons, are invisible to it. The counts in `to_download.md` are a floor.

### Verified-clean roster — 121 shows

| Show | tvdbId | Files | Seasons held |
|---|---|---|---|
| CSI: Scena del crimine | 72546 | 335 | 1,2,3,4,5,6,7,8,9,10,11,12,13,14,15 |
| La signora in giallo | 78049 | 264 | 1,2,3,4,5,6,7,8,9,10,11,12 |
| Don Matteo | 81231 | 218 | 1,2,3,4,5,6,7,8,9,10,11,12 |
| The Blacklist | 266189 | 218 | 1,2,3,4,5,6,7,8,9,10 |
| X-Files | 77398 | 217 | 1,2,3,4,5,6,7,8,9,10,11 |
| CSI: Miami | 78310 | 208 | 2,3,4,5,6,7,8,9,10 |
| 24 | 76290 | 204 | 1,2,3,4,5,6,7,8,9 |
| Dr. House - Medical Division | 73255 | 195 | 1,2,3,4,5,6,7,8 |
| Holly e Benji, due fuoriclasse | 84045 | 180 | 1,2,3,4,5,7,8 |
| Elementary | 255316 | 153 | 1,2,3,4,5,6,7 |
| MacGyver | 77847 | 139 | 1,2,3,4,5,6,7 |
| L'Uomo Tigre | 115121 | 138 | 1,2 |
| Suits | 247808 | 134 | 1,2,3,4,5,6,7,8,9 |
| Star Wars: The Clone Wars | 83268 | 133 | 1,2,3,4,5,6,7 |
| He-Man e i dominatori dell'universo | 73014 | 130 | 1,2 |
| Batman | 77871 | 120 | 1,2,3 |
| Miami Vice | 77098 | 117 | 0,1,2,3,4,5 |
| I Cavalieri dello Zodiaco | 72775 | 114 | 1,2,3 |
| Yattaman | 160621 | 108 | 1 |
| DuckTales - Avventure di paperi | 75931 | 100 | 1,2,3,4 |
| A-Team | 77904 | 96 | 1,2,3,4,5 |
| Dexter | 79349 | 96 | 1,2,3,4,5,6,7,8 |
| Sex and the City | 76648 | 94 | 1,2,3,4,5,6 |
| Sons of Anarchy | 82696 | 92 | 1,2,3,4,5,6,7 |
| Il Trono di Spade | 121361 | 82 | 1,2,3,4,5,6,7,8 |
| Blu Notte - Misteri Italiani | 83186 | 80 | 2,3,4,5,6,7,8,9,10 |
| M.A.S.K. | 71117 | 76 | 1,2 |
| Occhi di gatto | 79835 | 73 | 1,2 |
| Star Wars Rebels | 283468 | 70 | 0,1,2,3,4 |
| Conte Dacula | 76307 | 67 | 0,1,2,3,4 |
| Ghostbusters | 77055 | 65 | 1 |
| La famiglia Addams | 77137 | 64 | 1,2 |
| Breaking Bad | 81189 | 62 | 1,2,3,4,5 |
| Il Grande Mazinga | 83601 | 56 | 1 |
| Grisù il draghetto | 119861 | 52 | 1 |
| Scooby-Doo! Mystery Incorporated | 174681 | 52 | 1,2 |
| PJ Masks - Super pigiamini | 300921 | 52 | 1 |
| I corti Pixar | 81251 | 51 | 1984,1986,1987,1988,1989,1997,2000,2002,2003,2005,2006,2007,2008,2009,2010,2011,2012,2013,2014,2015 |
| Jurassic World - Nuove avventure | 365066 | 49 | 1,2,3,4,5 |
| Lie to Me | 83602 | 48 | 1,2,3 |
| C'era una volta... Pollon | 85007 | 46 | 1 |
| Lady Oscar | 80504 | 40 | 1 |
| Mayans M.C. | 349659 | 40 | 1,2,3,4 |
| Little Murders by Agatha Christie | 84422 | 38 | 1,2 |
| Star Wars Resistance | 351575 | 38 | 1,2 |
| Il Commissario Montalbano | 82792 | 37 | 1,2,3,4,5,6,7,8,9,10,11,12,13,14,15 |
| Peaky Blinders | 270915 | 36 | 1,2,3,4,5,6 |
| L'ispettore Coliandro | 82783 | 34 | 1,2,3,4,5,6,7,8 |
| Wacky Races - Le corse pazze | 76261 | 34 | 1 |
| The Witcher | 362696 | 32 | 1,2,3,4 |
| Star Wars: The Bad Batch | 385376 | 32 | 1,2 |
| True Detective | 270633 | 30 | 1,2,3,4 |
| Tom Clancy's Jack Ryan | 336261 | 30 | 1,2,3,4 |
| Narcos | 282670 | 30 | 1,2,3 |
| Narcos: Messico | 353232 | 30 | 1,2,3 |
| American Crime Story | 289108 | 29 | 1,2,3 |
| C'era una volta la vita - La favolosa storia del corpo umano | 79158 | 28 | 1 |
| Chobin, il principe stellare | 146491 | 26 | 1 |
| David Gnomo amico mio | 70815 | 26 | 1,2 |
| Il fiuto di Sherlock Holmes | 73082 | 26 | 1 |
| Il giro del mondo di Willy Fog | 80357 | 26 | 1 |
| Alla conquista del west | 71214 | 25 | 0,1,2,3 |
| Reacher | 366924 | 24 | 1,2,3 |
| Attenti a quei due | 76362 | 24 | 1 |
| The Mandalorian | 361753 | 24 | 1,2,3 |
| Suburra: La serie | 327138 | 24 | 1,2,3 |
| Romanzo criminale - La serie | 83742 | 22 | 1,2 |
| And Just Like That… | 394924 | 21 | 1,2 |
| Genius | 322399 | 20 | 1,2 |
| Agent Carter | 281485 | 18 | 1,2 |
| Diavoli | 351424 | 18 | 1,2 |
| He-Man and the Masters of the Universe | 407226 | 18 | 1,3 |
| Life on Mars | 82289 | 17 | 1 |
| Lupin | 375921 | 17 | 1,2 |
| Life on Mars | 79177 | 16 | 1,2 |
| Il Signore degli Anelli: Gli Anelli del Potere | 367506 | 16 | 1,2 |
| Scooby-Doo & Scrappy-Doo | 78740 | 16 | 5 |
| Automan | 72589 | 13 | 1 |
| I 13 fantasmi di Scooby-Doo | 73543 | 13 | 1 |
| Lupin the Third - La donna chiamata Fujiko Mine | 257875 | 13 | 1 |
| Il giovane Montalbano | 256397 | 12 | 1,2 |
| Dalla Terra alla Luna | 77831 | 12 | 1 |
| Andor | 393189 | 12 | 1 |
| Andor | 393189 | 12 | 2 |
| Fire Country | 420063 | 12 | 1,2 |
| Extralarge | 178341 | 12 | 1,2 |
| The Day of the Jackal | 426866 | 10 | 1 |
| Dexter: New Blood | 412366 | 10 | 1 |
| The Day of the Jackal | 426866 | 10 | 1 |
| The Stand | 359583 | 9 | 1 |
| Star Wars: Visions | 393190 | 9 | 1 |
| 22.11.63 | 301824 | 8 | 1 |
| Ahsoka | 393187 | 8 | 1 |
| Berlino e i gioielli di Parigi | 413033 | 8 | 1 |
| Lucky Luke | 93911 | 8 | 1 |
| Leonardo | 389838 | 8 | 1 |
| The Mandalorian | 361753 | 8 | 1 |
| What If...? | 367147 | 8 | 1 |
| The Book of Boba Fett | 393589 | 7 | 1 |
| I pilastri della Terra | 159431 | 7 | 1 |
| Lego Star Wars - I racconti del droide | 250498 | 7 | 2 |
| Griselda | 412111 | 6 | 1 |
| Il capo dei capi | 82802 | 6 | 1 |
| Professione vacanze | 244171 | 6 | 1 |
| Speravo de morì prima | 385759 | 6 | 1 |
| The Falcon and the Winter Soldier | 362496 | 6 | 1 |
| Chernobyl | 360893 | 5 | 1 |
| L'isola del tesoro | 394003 | 5 | 1 |
| Adolescence | 452467 | 4 | 1 |
| Tutankhamon | 317715 | 4 | 1 |
| L'ombra dello scorpione | 79866 | 4 | 1 |
| Harley and the Davidsons | 312865 | 3 | 1 |
| Il Giro del Mondo in 80 Giorni | 84583 | 3 | 1 |
| I figli di Dune | 79552 | 3 | 1 |
| Dieci piccoli indiani | 299855 | 3 | 1 |
| Dune - Il destino dell'universo | 79551 | 3 | 1 |
| Dracula | 361160 | 3 | 1 |
| L'isola del tesoro | 253556 | 2 | 1 |
| Carlos | 164451 | 2 | 1 |
| CSI: Cyber | 281551 | 2 | 2 |
| Tom & Jerry | 72860 | 1 | 1960 |

Total files covered by the clean roster: 6123.

### Gap-only shows — 9 shows, 59 episodes missing

These passed the title and duration checks; only the numbering check failed, meaning the files present are correctly named and correctly attributed and the missing episodes are simply not owned. Full episode-level want-list with air dates: **`to_download.md`**.

| Show | tvdbId | Files held | Episodes missing |
|---|---|---|---|
| Chicago Med | 295640 | 104 | 20 |
| 9-1-1 | 337907 | 73 | 10 |
| MacGyver | 311902 | 56 | 10 |
| Le nuove avventure di Lucky Luke | 98271 | 31 | 10 |
| 9-1-1: Lone Star | 364080 | 18 | 4 |
| The Real Ghostbusters - I veri acchiappafantasmi | 71824 | 73 | 2 |
| Agents of S.H.I.E.L.D. | 263365 | 136 | 1 |
| ALF | 78020 | 101 | 1 |
| Fringe | 82066 | 76 | 1 |
| **Total** | | | **59** |

### Duplicate show rows

**Need merging** — four pairs of show rows share the same `tmdbId` *and* the same `tvdbId`, i.e. they are one production split across two rows:

- **Andor** — tmdb=83867. Season 1 and season 2 sit on two separate show rows (both tvdb=393189, 12 files each).
- **M.A.S.K.** — tmdb=4961. (Only one M.A.S.K. row, tvdb=71117, appears in the clean roster; its partner row is not in the clean or gap-only buckets, so it sits among the 51 title-mismatch shows.)
- **The Day of the Jackal** — tmdb=222766 (both rows tvdb=426866, 10 files each).
- **The Mandalorian** — tmdb=82856 (both rows tvdb=361753; 24 files and 8 files).

**Must stay separate** — four other same-name pairs are genuinely different productions:

- **MacGyver** — 1985 original (tvdb=77847) vs 2016 reboot (tvdb=311902).
- **Magnum** — 1980 original vs 2018 reboot.
- **Life on Mars** — UK (tvdb=79177) vs US (tvdb=82289).
- **L'isola del tesoro** — two unrelated productions (tvdb=394003 and tvdb=253556).
