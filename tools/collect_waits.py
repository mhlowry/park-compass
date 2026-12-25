#!/usr/bin/env python3
"""Collect Walt Disney World posted waits from ThemeParks.wiki for Park Compass.

Two ways to collect, both writing the same compact CSV rows
    ts,id,status,wait,fc
    ts      UTC time, e.g. 2026-12-20T18:30:00Z
    id      first 8 characters of the ThemeParks.wiki entity id
    status  OPERATING / DOWN / CLOSED / REFURBISHMENT
    wait    posted standby wait in minutes (blank when none is posted)
    fc      ThemeParks.wiki's forecast for the current hour (live mode only,
            blank otherwise); kept so the app's "forecast + persistence" rule
            can be checked against real outcomes later

1. Live snapshot (default; run every 10 minutes by .github/workflows/waits.yml)
       python3 tools/collect_waits.py history
   appends one row per attraction with a standby queue to
   history/YYYY-MM-DD.csv (the park-local, America/New_York, day).

2. Change log from the /history API
       python3 tools/collect_waits.py history --history-days 2 --fill-days 7
   writes history/changes/YYYY-MM-DD.csv: every status or standby-wait change
   ThemeParks.wiki recorded that day for all four parks (one row per change, plus
   the state at local midnight). This is complete even when GitHub skips
   scheduled runs, so the analysis prefers it. Without a key the API serves the
   last 7 days and 60 history calls an hour (one call per park per day); set
   THEMEPARKS_API_KEY to a free key for 30 days. Files are rewritten each time,
   so re-running a day is safe.
   --from-json FILE... converts already-downloaded park /history responses.

Data: Powered by ThemeParks.wiki. Their terms allow showing the data in an
app but not passing it on "as data" (public feeds, bulk export); keep the
collected CSVs out of a public repository unless your plan allows it.
Standard library only.
"""
import argparse, csv, datetime as dt, io, json, os, sys, time, urllib.error, urllib.request
from zoneinfo import ZoneInfo

API = "https://api.themeparks.wiki/v1/entity/"
PARKS = {
    "mk": "75ea578a-adc8-4116-a54d-dccb60765ef9",
    "ep": "47f90d2c-e191-4239-a466-5892ef59a88b",
    "hs": "288747d1-8b4f-4a64-867e-ea7c9b27bad8",
    "ak": "1c84a229-8862-4648-9c71-378ddd2c7693",
}
ET = ZoneInfo("America/New_York")
HEADER = ["ts", "id", "status", "wait", "fc"]
UA = "park-compass-collector/1.0 (+https://github.com; hobby trip planner)"


def get_json(url, tries=3):
    headers = {"User-Agent": UA, "Accept": "application/json"}
    key = os.environ.get("THEMEPARKS_API_KEY")
    if key:
        headers["X-API-Key"] = key
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=120) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            body = e.read()[:300].decode("utf-8", "replace")
            if e.code == 429 and i + 1 < tries:
                time.sleep(min(120, int(e.headers.get("Retry-After") or 30)))
                continue
            raise RuntimeError(f"{url}: HTTP {e.code} {body}") from None
        except (urllib.error.URLError, TimeoutError) as e:
            if i + 1 < tries:
                time.sleep(10 * (i + 1))
                continue
            raise RuntimeError(f"{url}: {e}") from None


def iso(t):
    return t.astimezone(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_time(s):
    return dt.datetime.fromisoformat(s.replace("Z", "+00:00"))


def standby(x):
    q = (x.get("queue") or {}).get("STANDBY")
    if not isinstance(q, dict):
        return None, False
    w = q.get("waitTime")
    return (int(w) if isinstance(w, (int, float)) else None), True


def forecast_now(x, now):
    best = None
    for f in x.get("forecast") or []:
        try:
            if parse_time(f["time"]) <= now and isinstance(f.get("waitTime"), (int, float)):
                best = int(f["waitTime"])
        except (KeyError, ValueError, TypeError):
            pass
    return best


def write_rows(path, rows, append):
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    new = not os.path.exists(path) or not append
    with open(path, "a" if append else "w", newline="") as f:
        w = csv.writer(f)
        if new:
            w.writerow(HEADER)
        w.writerows(rows)


def live(out):
    now = dt.datetime.now(dt.timezone.utc)
    rows, failed = [], []
    for k, pid in PARKS.items():
        try:
            d = get_json(API + pid + "/live")
        except RuntimeError as e:
            failed.append(k)
            print("warn:", e, file=sys.stderr)
            continue
        for x in d.get("liveData") or []:
            if x.get("entityType") not in ("ATTRACTION", "SHOW"):
                continue
            w, has = standby(x)
            if not has:
                continue
            rows.append([iso(now), x["id"][:8], x.get("status") or "",
                         "" if w is None else w, forecast_now(x, now) or ""])
        time.sleep(1)
    if not rows:
        sys.exit("no rows collected (" + ",".join(failed) + " failed)")
    path = os.path.join(out, now.astimezone(ET).strftime("%Y-%m-%d") + ".csv")
    write_rows(path, rows, append=True)
    print(f"{path}: +{len(rows)} rows" + (f" (failed: {','.join(failed)})" if failed else ""))


def change_rows(doc):
    """Rows from one park's /history response: state at the start, then each change."""
    rows = []
    for e in doc.get("entities") or []:
        if e.get("entityType") not in ("ATTRACTION", "SHOW"):
            continue
        hist = e.get("history") or []
        op = e.get("opening") or {}
        if not any(standby(r)[1] for r in hist + [op]):
            continue
        i8 = e["id"][:8]
        if op.get("time") and op.get("status"):
            w, _ = standby(op)
            rows.append([iso(parse_time(op["time"])), i8, op["status"], "" if w is None else w, ""])
        for r in hist:
            ch = r.get("changed") or []
            if not any(c == "status" or c.startswith("queue.STANDBY") for c in ch):
                continue
            w, _ = standby(r)
            rows.append([iso(parse_time(r["time"])), i8, r.get("status") or "", "" if w is None else w, ""])
    return rows


def count_rows(path):
    try:
        with open(path) as f:
            return max(0, sum(1 for _ in f) - 1)
    except OSError:
        return 0


def history(out, days, files, fill=0):
    """Fetch the change log for the last `days` park days, plus any day of the
    last `fill` days that is missing or was saved before it ended (GitHub skips
    scheduled runs, so a fixed window alone leaves holes)."""
    by_day, complete = {}, set()
    done_path = os.path.join(out, "changes", ".complete")
    try:
        with open(done_path) as f:
            done = set(f.read().split())
    except OSError:
        done = set()
    if files:
        for fn in files:
            with open(fn) as f:
                doc = json.load(f)
            day = (doc.get("range") or {}).get("from") or os.path.basename(fn)[3:13]
            by_day.setdefault(day, []).extend(change_rows(doc))
    else:
        today = dt.datetime.now(ET).date()
        want = []
        for n in range(max(days, fill) - 1, -1, -1):
            day = (today - dt.timedelta(days=n)).isoformat()
            if n < days or day not in done:
                want.append(day)
        print("change log days:", " ".join(want))
        for day in want:
            ok = 0
            for k, pid in PARKS.items():
                try:
                    doc = get_json(f"{API}{pid}/history?date={day}")
                except RuntimeError as e:
                    print("warn:", e, file=sys.stderr)
                    continue
                rows = change_rows(doc)
                ok += bool(rows)
                by_day.setdefault(day, []).extend(rows)
                time.sleep(3)
            # a past day with all four parks answered won't change again
            if ok == len(PARKS) and day < today.isoformat():
                complete.add(day)
    for day, rows in sorted(by_day.items()):
        if not rows:
            continue
        rows.sort(key=lambda r: (r[1], r[0]))
        path = os.path.join(out, "changes", day + ".csv")
        had = count_rows(path)
        if len(rows) < had and day not in complete:
            print(f"{path}: kept {had} rows (fetch gave only {len(rows)})")
            continue
        write_rows(path, rows, append=False)
        print(f"{path}: {len(rows)} rows" + (" (complete)" if day in complete else ""))
    if complete - done:
        os.makedirs(os.path.dirname(done_path), exist_ok=True)
        with open(done_path, "w") as f:
            f.write("\n".join(sorted(done | complete)) + "\n")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("out", nargs="?", default="history", help="output directory (default: history)")
    ap.add_argument("--history-days", type=int, default=0, help="fetch the change log for the last N park days")
    ap.add_argument("--fill-days", type=int, default=0, help="also fetch any of the last N days that is missing or incomplete")
    ap.add_argument("--from-json", nargs="+", help="convert saved park /history JSON files instead of fetching")
    a = ap.parse_args()
    if a.history_days or a.fill_days or a.from_json:
        history(a.out, max(1, a.history_days), a.from_json, a.fill_days)
    else:
        live(a.out)


if __name__ == "__main__":
    main()
