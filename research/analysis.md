# Wait-time prediction: data and findings

Question from the user: "If TRON drops to 5 minutes and the park is busy, after a
10-minute walk it's probably back at 2 hours." Park Compass should predict the posted
wait **when we would arrive** (now + walking minutes) from measured statistics, not
guesses. This note records what data was used, what it shows, and how well the model
does on days it never saw. All numbers come from `tools/analyze_waits.py` (run on
2026-12-22). The output is `model.json`.

## 1. Data sources

| Source | Used? | What it is | Coverage |
|---|---|---|---|
| **ThemeParks.wiki `/v1/entity/{park}/history`** | **Yes: levels and dynamics** | Every status and standby-wait change for every entity, with `OPERATING`/`DOWN`/`CLOSED` status. Anonymous access gives 7 days back and 60 history calls an hour (one call = one park-day). | 2026-12-14 .. 2026-12-21, 8 park days × 4 parks (40 calls, including 8 re-fetches of complete days). 20,778 change rows. 81 catalog entries have waits (rides, meets, shows with a standby line). Converted to `collect_waits.py` format this is 920 KB raw, 113 KB gzipped. |
| **TouringPlans.com ride datasets** (`cdn.touringplans.com/datasets/*.csv`, published for data-science use) | **Yes: dynamics only** | Posted waits (`SPOSTMIN`, `-999` = closed) about every 7 minutes (median gap 7.0 min, IQR 5–7). | 2015-01-01 .. 2021-12-28. The 2020-03-15 .. 2021-06-30 closure and distancing period is left out. 12 current rides mapped (table below). 14.3 MB as tar.gz (117 MB raw). |
| Queue-Times.com | Live API works. Not used for history. | The day and calendar history pages return a Cloudflare JS challenge (HTTP 403). There is no history API. | — |
| thrill-data.com | No | robots.txt disallows ClaudeBot and Claude-SearchBot. Every page (terms included) returns a Cloudflare 403. Downloads are a paid "Thrill Data Plus" feature. | — |
| GitHub `chadwambles/wdw-wait-times-analysis` | No | Daily and yearly aggregates scraped from Queue-Times, 2015 .. 2026-09. No intraday data. | — |
| GitHub `jsalerno12345/disney-world-wait-times` | No | Queue-Times snapshots on a 30-minute cron since 2026-10-16. GitHub ran it only 2–9 times a day (see section 6). | — |

TouringPlans rides and the days used (5-minute samples in brackets):
Seven Dwarfs Mine Train 2015–2021, 2078 d · Kilimanjaro Safaris 2073 d · Expedition Everest 2072 d ·
Spaceship Earth 2076 d · Toy Story Mania! 2067 d · Rock 'n' Roller Coaster 2055 d (same coaster, now
"Starring The Muppets") · Pirates of the Caribbean 1941 d · Soarin' 1932 d (same ride, now "Across
America") · Avatar Flight of Passage 2017–2021, 1201 d · Na'vi River Journey 1198 d · Slinky Dog Dash
2018–2021, 804 d · Alien Swirling Saucers 804 d. Splash Mountain and DINOSAUR have no current
counterpart and were not used.

Attribution: "Powered by ThemeParks.wiki" (required on their free and anonymous tiers) and
"data from TouringPlans.com". Both appear in `model.json` → `source`.
ThemeParks.wiki's terms allow showing the data in an app but not passing it on "as data"
(public feeds or bulk export). For that reason the raw CSVs are kept in the GitHub Actions
cache, never in this public repository. Only the aggregated `model.json` is committed.

## 2. Method (all in America/New_York park time)

Each ride-day becomes a 5-minute grid. For the change log, a state holds until the next
change. For snapshots (TouringPlans, the live collector), a reading counts for 20 minutes.

* `hourly[h]` / `busy[h]`: for each day, the median posted wait in hour h. `hourly` is the
  median of those day values and `busy` is their 75th percentile. Both come from recent
  data only (ThemeParks.wiki and the collector), because 2015–2021 waits ran at different
  levels.
* `rho[lag]`: the least-squares slope through the origin of resid(t+lag) on resid(t), where
  resid = wait − that ride's hourly level. For TouringPlans data the level is the ride's
  own level for that year. The hour after a dip or a closure is left out, because those
  cases are modelled separately.
* `dip`: a reading ≤ 50% of the trailing 60-minute median, with that median ≥ 20, at least
  4 readings in it, and no DOWN or CLOSED status in that hour. A new event starts at least
  60 minutes after the previous one. The value is wait(t+lag) / trailing median.
* `reopen`: the ride returns to OPERATING after DOWN (TouringPlans: `-999`) between 07:00
  and 24:00. It must have operated in the hour before, with a median of 10 or more in the
  60 minutes before going down, and been down for at most 6 hours. The value is
  wait(t+lag) / that median.
* `global` pools the 16 headliners named in the brief. Ride-level quantiles are written
  only when a ride has n ≥ 8 events. Otherwise only `n` is written and the app uses
  `global`. `rho` is written when every lag has ≥ 150 pairs.
* `samples` counts 5-minute grid points while the ride was operating. `days` counts ride-days
  (recent plus TouringPlans). `src` gives the date range of each source.

`model.json`: 81 rides, 42 KB. 68 rides have their own `rho`, 38 have their own dip curve
and 17 their own reopen curve. Three catalog rides have no data: Off the Page!, Main Street
Vehicles, and Walt Disney World Railroad – Frontierland.

## 3. What the data says

### Pooled over the headliners (ratio to the reference level; lags in minutes)

| | n | +5 | +10 | +15 | +20 | +30 | +45 | +60 |
|---|---|---|---|---|---|---|---|---|
| dip q50, recent (Dec 2026) | 92 | 0.45 | 0.47 | 0.50 | 0.50 | 0.57 | 0.61 | 0.62 |
| dip q50, TouringPlans 2015–21 | 9,585 | 0.44 | 0.44 | 0.44 | 0.47 | 0.50 | 0.50 | 0.53 |
| dip q25..q75 (pooled) +20 | 9,677 | | | | 0.33..0.62 | | | |
| reopen q50, recent | 77 | 0.85 | 0.88 | 0.87 | 1.00 | 1.08 | 1.09 | 1.12 |
| reopen q50, TouringPlans | 3,483 | 1.00 | 1.00 | 1.00 | 1.00 | 1.00 | 1.00 | 1.00 |
| rho, recent | ~14k pairs | 0.95 | 0.90 | 0.86 | 0.82 | 0.76 | 0.71 | 0.69 |
| rho, TouringPlans | ~1.1M pairs | 0.96 | 0.93 | 0.90 | 0.87 | 0.82 | 0.76 | 0.72 |

The two eras agree closely on dips and on rho. For reopens, the recent data shows a
low first posting that climbs above the old level within 30 minutes. The 2015–21 median
stays flat at 1.0. `model.json` → `global` pools both eras: dip n = 9,677, reopen n = 3,560.

**The "drops to 5, back to 2 hours" scenario is not what usually happens.** Deep dips
(posted ≤ 25% of the trailing median) on headliners with a trailing median ≥ 60 min:

* TouringPlans: n = 464. Median wait is 0.22 of the earlier level at +10, 0.31 at +20 and
  0.48 at +60. Only 18% are back to ≥ 80% of it by +20.
* Recent: only 2 such events (0.24 at +10, 0.36 at +20).

A big posted drop usually stays low and recovers only about halfway within an hour.
Rebounds to the earlier level within 10–20 minutes do happen, but rarely.

What does match the user's story is a **ride coming back from DOWN**. Reopens where the
first posting is ≤ 50% of the pre-down median:

* Recent: n = 10. Median 0.55 at +10, 0.64 at +20, and 1.22 at +60: back above where it was.
* TouringPlans: n = 360. Median 0.43 at +10, 0.50 at +20, 0.71 at +60.

The clearest real example is TRON on 2026-12-19. It was DOWN from 08:01 to 10:03, then
reopened at 25 min and posted 65 at 10:20, 90 at 10:22, 105 at 10:27 and 125 at 10:33.
This was a delayed opening, so the reopen statistics do not count it: the ride had not
operated before it went down.

### Headliners (model.json values; ratios at +10 / +20)

| Ride | data | rho +10 / +20 | dip | reopen | hourly 14:00 / busy |
|---|---|---|---|---|---|
| TRON Lightcycle / Run | 8 d recent | 0.98 / 0.95 | n=2 → global | n=1 → global | 58 / 76 |
| Seven Dwarfs Mine Train | 8 d + 2078 d TP | 0.90 / 0.83 | n=2252: 0.47 / 0.50 (IQR +20 0.40–0.75) | n=1497: 1.03 / 1.05 (0.86–1.29) | 52 / 69 |
| Space Mountain | 8 d | 0.92 / 0.84 | n=14: 0.50 / 0.50 (0.47–0.60) | n=3 → global | 35 / 40 |
| Peter Pan's Flight | 8 d | 0.88 / 0.79 | n=9: 0.44 / 0.45 | n=8: 1.01 / 0.92 (0.83–1.19) | 42 / 55 |
| Rise of the Resistance | 8 d | 0.86 / 0.76 | n=7 → global | n=9: 0.90 / 0.93 (0.80–1.18) | 52 / 61 |
| Test Track | 8 d | 0.74 / 0.47 | n=1 → global | n=16: 0.75 / 0.86 (0.63–1.36) | 70 / 75 |
| Slinky Dog Dash | 8 d + 804 d TP | 0.91 / 0.85 | n=234: 0.50 / 0.52 (0.42–0.75) | n=451: 0.93 / 0.97 (0.80–1.13) | 65 / 74 |
| Avatar Flight of Passage | 8 d + 1201 d TP | 0.95 / 0.91 | n=272: 0.45 / 0.46 (0.33–0.69) | n=182: 1.00 / 0.95 (0.69–1.20) | 35 / 41 |
| Expedition Everest | 7 d + 2072 d TP | 0.92 / 0.85 | n=2616: 0.50 / 0.50 (0.33–0.67) | n=715: 0.80 / 0.80 (0.56–1.11) | 24 / 29 |
| Kilimanjaro Safaris | 8 d + 2073 d TP | 0.94 / 0.88 | n=3195: 0.41 / 0.40 (0.28–0.50) | n=203: 1.00 / 1.00 (0.69–1.39) | 31 / 36 |

TRON's own events: dip on 12-14 at 19:xx (trailing median 70, posted 35; 0.86 at +10, 0.71 at
+20) and dip on 12-18 at 23:xx (32.5 → 15). Reopen on 12-21 at 21:40 (pre-down median 135,
posted 160 at reopen; 1.04 at +10, 0.96 at +20). With n < 8, the app uses `global` for TRON.

Too little data for their own dip or reopen curves (n < 8, so `global` is used) includes
TRON, Guardians (dip 1, reopen 5), Frozen (2/3), Remy (6/6), Runaway Railway (6/6), Tiana's
(4/1), Tower of Terror (reopen 2), Space Mountain (reopen 3) and Rise (dip 7). No `rho`
(too few pairs): 13 low-wait entries, mostly walk-throughs, theatre shows and party-only
meets. Each ride's `n` is in `model.json`.

## 4. Validation (does it beat "the wait stays as posted"?)

Method: leave one day out over the 8 recent days. For each held-out day, the levels, rho and
curves are refit on the other days (plus TouringPlans) and every operating 5-minute point
from 08:00 to 21:55 is predicted. The rules follow `app.js` `predictWait()`:

1. Reopen within 60 min: ref × reopen q50.
2. Dip: max(posted, trailing median × dip q50).
3. Otherwise: hourly(t+lag) + clamp(rho) × (posted − hourly(t)).

In rule 3 the ride's `hourly` level stands in for the live forecast the app uses, because
ThemeParks.wiki keeps no forecast history. Values are mean absolute error in minutes.

| case | n (+10) | +10 posted / model | +20 | +30 | +60 |
|---|---|---|---|---|---|
| normal | 76,861 | **2.62** / 3.41 | **4.32** / 5.02 | **5.32** / 5.81 | 6.67 / **6.62** |
| dip | 1,632 | **4.46** / 5.46 | 7.92 / **7.76** | 9.70 / **8.82** | 10.34 / **8.89** |
| reopen | 1,443 | **6.12** / 13.82 | **9.70** / 13.82 | **12.13** / 14.16 | **14.15** / 14.91 |
| all | 79,936 | **2.72** / 3.64 | **4.49** / 5.23 | **5.53** / 6.02 | 6.88 / **6.81** |
| headliners | 17,427 | **4.43** / 6.00 | **7.42** / 8.58 | **9.29** / 9.88 | 11.52 / **11.08** |

Bias, model minus actual: after a dip, "stays as posted" is 3.6 min too low at +10 and
8.5 min too low at +60. The model's bias is −1.5 to +0.1 min. A recent-only fit (no
TouringPlans) is slightly worse in every row, so pooling helps.

**Takeaways, from data rather than intuition:**

* **Dip curve: use it for lags ≥ 20 min.** Walking time to a dipped ride is the case the
  user asked about. Here the model removes the systematic underestimate and beats the
  posted wait at +20, +30 and +60. At +10 the posted wait is closer.
* **Reopen ratio: do not use it as a point estimate.** Multiplying the pre-down level by a
  ratio is much worse than the first posted wait after reopening. The posted wait already
  contains the information. Use the reopen q25..q75 only as a range ("could be X–Y by the
  time you get there"), or model reopen ratios relative to the first posted wait (next steps).
* **Normal drift: the hourly-level version does not beat the posted wait below 60 min.**
  `rho` is close to 1 for short lags, so posted is a strong predictor. The app's forecast-based
  version could not be validated yet. The collector now records the forecast (`fc` column)
  so it can be tested.
* `model.json` → `validation` carries these numbers per case and lag, so the app can see
  where the model beats "stays as posted".

## 5. Collection going forward

* `tools/collect_waits.py history` appends a live snapshot to `history/YYYY-MM-DD.csv`
  (park-local day; `ts,id,status,wait,fc`). It was tested here and wrote 93 rows per run.
* `tools/collect_waits.py history --history-days N` writes ThemeParks.wiki's complete change
  log to `history/changes/YYYY-MM-DD.csv`. It was tested with `--from-json` and with the
  network. Without a key it reaches the last 7 days. Set the repository secret
  `THEMEPARKS_API_KEY` to a free key for 30 days. `--fill-days N` also fetches any of the
  last N days that has no file, or was saved before the day ended. Days where all four
  parks answered after the day was over are listed in `history/changes/.complete` and
  aren't fetched again.
* `.github/workflows/waits.yml`:
  * Every 10 min it takes a snapshot.
  * Every 6 h it backfills the last 2 days of change log plus any gap in the last 7
    (`--history-days 2 --fill-days 7`). GitHub runs the 10-minute and 6-hour schedules far
    less often than asked on a small repo (about 6 runs a day in the first week), so
    the gap filling is what keeps the history complete. It then
    rebuilds `model.json` with validation over the last 14 days and commits it to main only
    if the model changed.
  * Raw CSVs live in the Actions cache only. Each run restores the newest
    `waits-history-*` entry and saves a new one. Once a day, CSVs older than 120 days are
    pruned, which keeps the cache to roughly 100–150 MB raw.
  * **GitHub evicts cache entries after 7 days without use.** If the workflow stops for a
    week, collection starts over, and the next analyze run backfills the 7 days (or 30
    with a key) that ThemeParks.wiki serves.
  * Lost so far: Dec 14–18, 2026. The first workflow run found a tiny cache left by one
    snapshot run and fetched only 2 days, before gap filling existed. Dec 19 onward is
    in the cache.
  * The TouringPlans files are downloaded once into their own cache
    (`touringplans-2015-2021-v1`) and are not republished.

## 6. How to continue

What is still missing:

1. **Recent history is short (8 days, the week before Christmas).** Recent-era dip and reopen
   counts are small: TRON has 2 dips and 1 reopen. 2023–2026 history at full resolution
   exists at ThemeParks.wiki (`/history/coverage`: TRON from 2023-01-27). It needs a key:
   Free gives 30 days, Pro ($29/month) 400 days, and Business the full archive. Downloading
   for your own analysis is allowed. Next step: get a key, then run
   `collect_waits.py <dir> --history-days 30`, or loop `?date=` per park-day within the
   hourly budget. Then rerun `analyze_waits.py --validate`.
2. **Reopen model.** Refit the reopen curves as wait(t+lag) / *first posted wait after
   reopening*. Condition them on that first posting relative to the pre-down level (≤ 50%
   vs > 50%: the 2026 medians at +60 are 1.22 vs about 1.1). Add a separate "delayed
   morning opening" event type, like TRON on 12-19. Re-validate, and switch the app's rule 1
   to it only if it beats the posted wait.
3. **Forecast-based trend.** After a few weeks of `fc` values from the collector, validate
   `fcThen + rho × (posted − fcNow)` against the posted wait, the same way as in section 4.
   If it does not win, the app should show the posted wait for trend cases.
4. **Busy-day conditioning.** Split dip and rho statistics by day level, for example the
   park-wide median residual. That answers "if the park is busy" directly. The TouringPlans
   `metadata.csv` (crowd level and hours per day) and park-wide residuals can supply it.
5. **Actual vs posted.** TouringPlans has user-timed actual waits (`SACTMIN`). Measure the
   actual/posted ratio after dips and reopens to see whether a dip is a real opportunity.
6. **GitHub cron reliability.** The jsalerno repo shows GitHub running a 30-minute schedule
   only 2–9 times a day. That is why the change-log backfill is the primary source, with
   snapshots as a supplement. Check the Actions run list after a week.

To reproduce:
```
python3 tools/collect_waits.py <dir> --history-days 7          # change log (no key: last 7 days)
# TouringPlans: curl https://cdn.touringplans.com/datasets/<name>.csv into <tpdir> (names in waits.yml)
python3 tools/analyze_waits.py --history <dir> --touringplans <tpdir> --out model.json --report stats.json --validate
```
