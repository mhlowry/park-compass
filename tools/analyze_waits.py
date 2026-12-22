#!/usr/bin/env python3
"""Turn historical posted waits into model.json for Park Compass.

    python3 tools/analyze_waits.py --history history [--touringplans DIR] \
        [--catalog data.js] [--out model.json] [--report stats.json] [--validate]

Inputs (any mix; at least one is needed)
  --history DIR       rows written by tools/collect_waits.py (ts,id,status,wait[,fc]):
                        DIR/changes/YYYY-MM-DD.csv  ThemeParks.wiki /history change log
                                                    (state holds until the next change)
                        DIR/YYYY-MM-DD.csv          live snapshots (a reading is trusted
                                                    for 20 minutes)
                      A ride-day found in the change log ignores its snapshots.
  --touringplans DIR  TouringPlans.com ride CSVs (date,datetime,SACTMIN,SPOSTMIN;
                      -999 = closed). Used only for the dynamics (rho, dip,
                      reopen), never for the hour-by-hour levels, because waits
                      in 2015-2021 ran at different levels from today.

Everything is computed in America/New_York park time on a 5-minute grid:
  hourly[h]  median over days of that day's median posted wait in hour h
  busy[h]    75th percentile over days of the same day-hour medians
  rho[lag]   least-squares slope (through the origin) of resid(t+lag) on
             resid(t), resid = wait - that ride's hourly level; points within
             60 min after a dip or a closure are left out (handled below)
  dip        reading <= 50% of the trailing 60-min median, trailing median >=
             20 min, at least 4 readings in it and the ride not down/closed in
             that hour; ratio = wait(t+lag) / trailing median
  reopen     ride back to OPERATING after DOWN (TouringPlans: -999) mid-day,
             having operated in the hour before; ratio = wait(t+lag) / median
             of the 60 min before it went down (that median must be >= 10)
Quantiles of dip/reopen are written only when a ride has >= 8 events; the app
uses "global" (pooled over the headliners) otherwise.
"""
import argparse, glob, json, os, re, sys, warnings, datetime as dt
from zoneinfo import ZoneInfo
import numpy as np
import pandas as pd

ET = ZoneInfo("America/New_York")
LAGS = [5, 10, 15, 20, 30, 45, 60]
STEP = 5
G0, G1 = 6 * 60, 25 * 60            # grid 06:00 .. 24:55 park time
NG = (G1 - G0) // STEP
HOURS = range(7, 24)
MIN_EVENTS = 8
# status codes on the grid
UNK, OP, CLOSED, DOWN, TPCLOSED = 0, 1, 2, 3, 4
SCODE = {"OPERATING": OP, "DOWN": DOWN, "CLOSED": CLOSED, "REFURBISHMENT": CLOSED}
HEADLINERS = ["TRON Lightcycle / Run", "Seven Dwarfs Mine Train", "Space Mountain", "Peter Pan's Flight",
              "Guardians of the Galaxy: Cosmic Rewind", "Test Track", "Remy's Ratatouille Adventure",
              "Frozen Ever After", "Star Wars: Rise of the Resistance", "Slinky Dog Dash",
              "The Twilight Zone Tower of Terror", "Mickey & Minnie's Runaway Railway",
              "Avatar Flight of Passage", "Na'vi River Journey",
              "Expedition Everest - Legend of the Forbidden Mountain", "Kilimanjaro Safaris"]
# TouringPlans file -> catalog name. Rock 'n' Roller Coaster (now "Starring The
# Muppets") and Soarin' (now "Across America") are the same ride systems with
# new theming; Splash Mountain and DINOSAUR have no current counterpart.
TP_FILES = {"7_dwarfs_train": "Seven Dwarfs Mine Train", "alien_saucers": "Alien Swirling Saucers",
            "expedition_everest": "Expedition Everest - Legend of the Forbidden Mountain",
            "flight_of_passage": "Avatar Flight of Passage", "kilimanjaro_safaris": "Kilimanjaro Safaris",
            "navi_river": "Na'vi River Journey", "pirates_of_caribbean": "Pirates of the Caribbean",
            "rock_n_rollercoaster": "Rock 'n' Roller Coaster Starring The Muppets",
            "slinky_dog": "Slinky Dog Dash", "soarin": "Soarin' Across America",
            "spaceship_earth": "Spaceship Earth", "toy_story_mania": "Toy Story Mania!"}
# 2020-03-15 .. 2021-06-30: closure and distancing-era operations, left out
TP_SKIP = (pd.Timestamp("2020-03-15"), pd.Timestamp("2021-06-30"))


def load_catalog(path):
    s = open(path, encoding="utf-8").read()
    m = re.search(r"window\.CATALOG\s*=\s*(\[.*?\]);\s*\n", s, re.S)
    cat = json.loads(m.group(1))
    return {c["id"][:8]: c for c in cat}


def grid_from_events(t, s, w, cap=None):
    """t minutes since park-day midnight (sorted), s status code, w wait -> (W, S) on the grid."""
    g = G0 + STEP * np.arange(NG)
    i = np.searchsorted(t, g, side="right") - 1
    ok = i >= 0
    if cap is not None:
        ok &= (g - t[np.clip(i, 0, None)]) <= cap
    S = np.where(ok, s[np.clip(i, 0, None)], UNK)
    W = np.where(ok & (S == OP), w[np.clip(i, 0, None)], np.nan)
    return W, S


def load_history(d):
    """-> dict (id8, day) -> (W, S) from collect_waits.py files."""
    out = {}
    for kind, pat, cap in (("chg", os.path.join(d, "changes", "*.csv"), None),
                           ("live", os.path.join(d, "*.csv"), 20)):
        for fn in sorted(glob.glob(pat)):
            day = os.path.basename(fn)[:10]
            try:
                df = pd.read_csv(fn, dtype={"id": str, "status": str})
            except (pd.errors.EmptyDataError, ValueError):
                continue
            if df.empty:
                continue
            ts = pd.to_datetime(df["ts"], utc=True).dt.tz_convert(ET)
            mid = pd.Timestamp(day, tz=ET)
            df["m"] = (ts - mid).dt.total_seconds() / 60
            df["s"] = df["status"].map(SCODE).fillna(UNK).astype(int)
            df["w"] = pd.to_numeric(df["wait"], errors="coerce")
            for i8, g in df.sort_values("m").groupby("id"):
                if kind == "live" and (i8, day) in out:
                    continue
                W, S = grid_from_events(g["m"].to_numpy(float), g["s"].to_numpy(), g["w"].to_numpy(float), cap)
                if (S == OP).sum() >= 6:
                    out[(i8, day)] = (W, S)
    return out


def load_touringplans(d, name_to_id):
    out = {}
    for f, name in TP_FILES.items():
        fn = os.path.join(d, f + ".csv")
        if not os.path.exists(fn) or name not in name_to_id:
            continue
        i8 = name_to_id[name]
        df = pd.read_csv(fn, usecols=["date", "datetime", "SPOSTMIN"])
        df = df[df.SPOSTMIN.notna()]
        df["day"] = pd.to_datetime(df["date"], format="%m/%d/%Y")
        df = df[(df.day < TP_SKIP[0]) | (df.day > TP_SKIP[1])]
        df["m"] = (pd.to_datetime(df["datetime"]) - df["day"]).dt.total_seconds() / 60
        df["s"] = np.where(df.SPOSTMIN == -999, TPCLOSED, OP)
        df["w"] = df.SPOSTMIN.where(df.SPOSTMIN >= 0)
        df = df[(df.w.isna()) | (df.w <= 600)]
        for day, g in df.sort_values("m").groupby("day"):
            W, S = grid_from_events(g["m"].to_numpy(float), g["s"].to_numpy(), g["w"].to_numpy(float), 20)
            if (S == OP).sum() >= 6:
                out[(i8, day.strftime("%Y-%m-%d"))] = (W, S)
    return out


def hour_of_grid():
    return (G0 + STEP * np.arange(NG)) // 60


HG = hour_of_grid()


def day_hour_medians(W):
    """W (n, NG) -> (n, 24) median per day and hour (nan if < 3 readings)."""
    out = np.full((W.shape[0], 25), np.nan)
    for h in range(6, 25):
        cols = W[:, HG == h]
        cnt = np.sum(~np.isnan(cols), axis=1)
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", RuntimeWarning)
            med = np.nanmedian(np.where(cnt[:, None] >= 3, cols, np.nan), axis=1) if cols.size else np.nan
        out[:, h] = med
    return out


def levels(W):
    dh = day_hour_medians(W)
    hourly, busy = {}, {}
    for h in HOURS:
        v = dh[:, h][~np.isnan(dh[:, h])]
        if len(v) >= 2:
            hourly[h] = float(np.median(v))
            busy[h] = float(np.percentile(v, 75))
    return hourly, busy


def trailing(W, S, k=12):
    """trailing median / count of OP readings over the previous k grid points, and
    whether any non-operating status was seen in [g-k, g]."""
    n = W.shape[0]
    Wp = np.concatenate([np.full((n, k), np.nan), W], axis=1)
    Sp = np.concatenate([np.zeros((n, k), int), S], axis=1)
    win = np.lib.stride_tricks.sliding_window_view(Wp, k, axis=1)[:, :NG]      # [g-k, g)
    swin = np.lib.stride_tricks.sliding_window_view(Sp, k + 1, axis=1)[:, :NG]  # [g-k, g]
    cnt = np.sum(~np.isnan(win), axis=2)
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        med = np.nanmedian(win, axis=2)
    nonop = np.any(swin >= CLOSED, axis=2)
    return med, cnt, nonop


def find_events(W, S):
    """-> dips [(row, g, ref)], reopens [(row, g, ref)], exclusion mask for rho."""
    med, cnt, nonop = trailing(W, S)
    opn = S == OP
    cond = opn & ~np.isnan(W) & (cnt >= 4) & (med >= 20) & (W <= 0.5 * med) & ~nonop
    gidx = np.arange(NG)
    inday = (G0 + STEP * gidx >= 7 * 60) & (G0 + STEP * gidx < 24 * 60)
    dips, reopens = [], []
    excl = np.zeros_like(cond)
    for r in range(W.shape[0]):
        last = -99
        for g in np.flatnonzero(cond[r] & inday):
            if g - last <= 12 or (g > 0 and cond[r, g - 1]):
                continue
            dips.append((r, g, med[r, g]))
            last = g
        s = S[r]
        for g in range(1, NG):
            if not (s[g] == OP and s[g - 1] in (CLOSED, DOWN, TPCLOSED)) or not inday[g]:
                continue
            g0 = g - 1
            while g0 > 0 and s[g0 - 1] in (CLOSED, DOWN, TPCLOSED):
                g0 -= 1
            run = s[g0:g]
            if not np.any((run == DOWN) | (run == TPCLOSED)) or g - g0 > 72:
                continue
            pre = W[r, max(0, g0 - 12):g0]
            pre = pre[~np.isnan(pre)]
            if len(pre) < 3 or np.median(pre) < 10:
                continue
            reopens.append((r, g, float(np.median(pre))))
    # rho exclusion: within 60 min after a dip reading or a non-operating status
    for r in range(W.shape[0]):
        bad = cond[r] | (S[r] >= CLOSED)
        idx = np.flatnonzero(bad)
        for g in idx:
            excl[r, g:g + 13] = True
    return dips, reopens, excl


def ratios(W, S, events):
    out = np.full((len(events), len(LAGS)), np.nan)
    for j, (r, g, ref) in enumerate(events):
        for k, L in enumerate(LAGS):
            g2 = g + L // STEP
            if g2 < NG and S[r, g2] == OP and not np.isnan(W[r, g2]):
                out[j, k] = W[r, g2] / ref
    return out


def summarize(R):
    if len(R) == 0:
        return {"n": 0}
    d = {"n": int(len(R))}
    if len(R) >= MIN_EVENTS:
        for q, key in ((50, "q50"), (25, "q25"), (75, "q75")):
            v = [round(float(np.nanpercentile(R[:, k], q)), 2) if np.sum(~np.isnan(R[:, k])) >= 3 else None
                 for k in range(len(LAGS))]
            if any(x is None for x in v):
                return {"n": d["n"]}
            d[key] = v
    return d


def resid_pairs(W, B, excl):
    """B (n, NG) baseline. -> per lag (sum xy, sum xx, count)."""
    X = W - B
    out = []
    for L in LAGS:
        k = L // STEP
        x, y = X[:, :-k], X[:, k:]
        m = ~np.isnan(x) & ~np.isnan(y) & ~excl[:, :-k]
        out.append((float(np.sum(x[m] * y[m])), float(np.sum(x[m] ** 2)), int(m.sum())))
    return out


def baseline_from(hourly):
    b = np.full(NG, np.nan)
    for h, v in hourly.items():
        b[HG == h] = v
    return b


class Block:
    """All ride-days of one ride from one source, stacked."""

    def __init__(self, keys, items):
        self.days = [k[-1] for k in keys]   # keys are (id8, day) or ("tp", id8, day)
        self.W = np.array([items[k][0] for k in keys])
        self.S = np.array([items[k][1] for k in keys])


def fit_ride(blocks, recent_hourly=None):
    """blocks: list of (Block, source). Returns stats incl. raw event ratios and rho sums."""
    rho_acc = np.zeros((len(LAGS), 3))
    dipR, reoR = [], []
    for b, src in blocks:
        if src == "tp":
            # era-specific baseline: that ride's own hourly medians for each year
            years = np.array([d[:4] for d in b.days])
            B = np.full(b.W.shape, np.nan)
            for y in np.unique(years):
                hl, _ = levels(b.W[years == y])
                B[years == y] = baseline_from(hl)
        else:
            B = np.tile(baseline_from(recent_hourly or {}), (len(b.days), 1))
        dips, reopens, excl = find_events(b.W, b.S)
        for k, (sxy, sxx, c) in enumerate(resid_pairs(b.W, B, excl)):
            rho_acc[k] += (sxy, sxx, c)
        dipR.append(ratios(b.W, b.S, dips))
        reoR.append(ratios(b.W, b.S, reopens))
    cat = lambda L: np.concatenate(L) if L else np.zeros((0, len(LAGS)))
    return {"rho_acc": rho_acc, "dip": cat(dipR), "reopen": cat(reoR)}


def rho_from(acc, min_pairs=150):
    if np.any(acc[:, 2] < min_pairs) or np.any(acc[:, 1] <= 0):
        return None
    return [round(float(min(1.0, max(0.0, sxy / sxx))), 3) for sxy, sxx, _ in acc]


def curve(arr, lag):
    if arr is None:
        return None
    if lag <= LAGS[0]:
        return arr[0]
    for i in range(1, len(LAGS)):
        if lag <= LAGS[i]:
            f = (lag - LAGS[i - 1]) / (LAGS[i] - LAGS[i - 1])
            return arr[i - 1] + f * (arr[i] - arr[i - 1])
    return arr[-1]


def build(data, recent_keys_by_ride, tp_keys_by_ride, catalog, use_tp=True):
    """-> model dict, raw stats per ride."""
    rides, raw = {}, {}
    head = {i8 for i8, c in catalog.items() if c["n"] in HEADLINERS}
    gacc = np.zeros((len(LAGS), 3))
    gdip, greo = [], []
    for i8 in sorted(set(recent_keys_by_ride) | set(tp_keys_by_ride)):
        if i8 not in catalog:
            continue
        rk, tk = recent_keys_by_ride.get(i8, []), tp_keys_by_ride.get(i8, []) if use_tp else []
        blocks = []
        hourly, busy = {}, {}
        if rk:
            rb = Block(rk, data)
            hourly, busy = levels(rb.W)
            blocks.append((rb, "recent"))
        if tk:
            blocks.append((Block(tk, data), "tp"))
        if not hourly:
            continue  # no current level -> nothing the app can use
        st = fit_ride(blocks, hourly)
        raw[i8] = st
        samples = int(sum((b.S == OP).sum() for b, _ in blocks))
        c = catalog[i8]
        r = {"n": c["n"], "p": c["p"], "days": len(rk) + len(tk), "samples": samples,
             "hourly": {str(h): int(round(v)) for h, v in hourly.items()},
             "busy": {str(h): int(round(v)) for h, v in busy.items()}}
        src = []
        if rk:
            src.append(f"tpw {min(k[1] for k in rk)}..{max(k[1] for k in rk)} ({len(rk)} d)")
        if tk:
            src.append(f"tp {min(k[-1] for k in tk)[:4]}-{max(k[-1] for k in tk)[:4]} ({len(tk)} d)")
        r["src"] = "; ".join(src)
        rho = rho_from(st["rho_acc"])
        if rho:
            r["rho"] = rho
        r["dip"] = summarize(st["dip"])
        r["reopen"] = summarize(st["reopen"])
        rides[i8] = r
        if i8 in head:
            gacc += st["rho_acc"]
            gdip.append(st["dip"])
            greo.append(st["reopen"])
    cat = lambda L: np.concatenate(L) if L else np.zeros((0, len(LAGS)))
    glob_ = {"rho": rho_from(gacc), "dip": summarize(cat(gdip)), "reopen": summarize(cat(greo))}
    return rides, glob_, raw


EVAL_LAGS = (10, 20, 30, 60)


def evaluate(model_rides, glob_, W, S, hourly_override=None):
    """Yield (case, lag, actual, persist, pred) for every operating point 08:00-21:55."""
    out = []
    dips, reopens, _ = find_events(W[None], S[None])
    med, cnt, nonop = trailing(W[None], S[None])
    med, cnt, nonop = med[0], cnt[0], nonop[0]
    hourly = hourly_override if hourly_override is not None else {int(h): v for h, v in model_rides.get("hourly", {}).items()}
    base = baseline_from(hourly)
    ev = lambda name: model_rides[name] if model_rides.get(name, {}).get("n", 0) >= MIN_EVENTS and "q50" in model_rides[name] \
        else (glob_[name] if glob_.get(name, {}).get("n", 0) >= MIN_EVENTS and "q50" in glob_[name] else None)
    rho = model_rides.get("rho") or glob_.get("rho")
    reo_at = {g: ref for _, g, ref in reopens}
    for g in range(NG):
        m = G0 + STEP * g
        if m < 8 * 60 or m >= 22 * 60 or S[g] != OP or np.isnan(W[g]):
            continue
        w = W[g]
        case, P = "normal", {}
        # 1. reopen within the last 60 min
        rg = [gr for gr in reo_at if 0 <= g - gr < 12]
        e = ev("reopen")
        if rg and e and reo_at[rg[-1]] >= 15:
            ref, t0 = reo_at[rg[-1]], (g - rg[-1]) * STEP
            case = "reopen"
            for L in EVAL_LAGS:
                P[L] = ref * curve(e["q50"], t0 + L)
        else:
            ok = cnt[g] >= 4 and med[g] >= 20 and w <= 0.5 * med[g] and not nonop[g]
            if ok:
                g0 = g
                while g0 > 0 and S[g0 - 1] == OP and not np.isnan(W[g0 - 1]) and W[g0 - 1] <= 0.5 * med[g]:
                    g0 -= 1
                e = ev("dip")
                case = "dip"
                for L in EVAL_LAGS:
                    P[L] = max(w, med[g] * curve(e["q50"], (g - g0) * STEP + L)) if e else w
            else:
                for L in EVAL_LAGS:
                    g2 = g + L // STEP
                    if rho and g2 < NG and not np.isnan(base[g]) and not np.isnan(base[g2]):
                        P[L] = max(0.0, base[g2] + (w - base[g]) * min(1, max(0, curve(rho, L))))
                    else:
                        P[L] = w
        for L in EVAL_LAGS:
            g2 = g + L // STEP
            if g2 < NG and S[g2] == OP and not np.isnan(W[g2]):
                out.append((case, L, W[g2], w, P[L]))
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--history", action="append", default=[], help="collect_waits.py output dir (repeatable)")
    ap.add_argument("--touringplans", help="dir with TouringPlans ride CSVs")
    ap.add_argument("--catalog", default=os.path.join(os.path.dirname(__file__), "..", "data.js"))
    ap.add_argument("--out", default="model.json")
    ap.add_argument("--report", help="write detailed stats (events, validation) as JSON here")
    ap.add_argument("--validate", action="store_true", help="leave-one-day-out validation on the recent data")
    ap.add_argument("--validate-days", type=int, default=14, help="hold out each of the last N days in turn")
    ap.add_argument("--max-days", type=int, default=400, help="use only the most recent N days of history")
    a = ap.parse_args()

    catalog = load_catalog(a.catalog)
    name_to_id = {c["n"]: i8 for i8, c in catalog.items()}
    data = {}
    for d in a.history:
        data.update(load_history(d))
    if data:
        last = max(k[1] for k in data)
        cut = (dt.date.fromisoformat(last) - dt.timedelta(days=a.max_days)).isoformat()
        data = {k: v for k, v in data.items() if k[1] >= cut}
    recent = {}
    for k in data:
        recent.setdefault(k[0], []).append(k)
    tp = {}
    if a.touringplans:
        tpd = load_touringplans(a.touringplans, name_to_id)
        for k in tpd:
            tp.setdefault(k[0], []).append(("tp",) + k)
        data.update({("tp",) + k: v for k, v in tpd.items()})
    for v in list(recent.values()) + list(tp.values()):
        v.sort()
    if not recent:
        sys.exit("no recent history found; nothing to build")
    data2 = data
    rides, glob_, raw = build(data2, recent, tp, catalog, use_tp=True)
    all_days = sorted({k[1] for k in data2 if k[0] != "tp"})
    src = (f"ThemeParks.wiki history {all_days[0]}..{all_days[-1]} ({len(all_days)} park days; levels and dynamics)"
           + ("; TouringPlans.com posted waits 2015-2021 (dynamics only)" if tp else "")
           + ". Powered by ThemeParks.wiki" + ("; data from TouringPlans.com" if tp else ""))
    model = {"generated": dt.date.today().isoformat(), "source": src, "lags": LAGS,
             "rides": rides, "global": glob_}
    with open(a.out, "w") as f:
        json.dump(model, f, separators=(",", ":"), ensure_ascii=False)
    print(f"{a.out}: {len(rides)} rides, {os.path.getsize(a.out) // 1024} KB; global dip n={glob_['dip']['n']}, "
          f"reopen n={glob_['reopen']['n']}")

    report = {"rides": {}, "global": glob_}
    for i8, r in rides.items():
        st = raw[i8]
        rep = {"n": r["n"], "days": r["days"], "src": r["src"], "rho": r.get("rho")}
        for nm in ("dip", "reopen"):
            R = st[nm]
            rep[nm] = {"n": int(len(R))}
            if len(R):
                rep[nm].update({f"q{q}": [None if np.all(np.isnan(R[:, k])) else round(float(np.nanpercentile(R[:, k], q)), 2)
                                          for k in range(len(LAGS))] for q in (25, 50, 75)})
        report["rides"][i8] = rep
    # dynamics by source, pooled over headliners, so the eras can be compared
    head = [i8 for i8, c in catalog.items() if c["n"] in HEADLINERS]
    bysrc = {}
    for label, use in (("recent", "recent"), ("tp", "tp")):
        acc, dd, rr = np.zeros((len(LAGS), 3)), [], []
        for i8 in head:
            keys = recent.get(i8, []) if use == "recent" else tp.get(i8, [])
            if not keys or i8 not in rides:
                continue
            st = fit_ride([(Block(keys, data2), use)], {int(h): v for h, v in rides[i8]["hourly"].items()})
            acc += st["rho_acc"]; dd.append(st["dip"]); rr.append(st["reopen"])
        cat = lambda L: np.concatenate(L) if L else np.zeros((0, len(LAGS)))
        bysrc[label] = {"rho": rho_from(acc), "pairs": acc[:, 2].astype(int).tolist(),
                        "dip": summarize(cat(dd)), "reopen": summarize(cat(rr))}
    report["by_source"] = bysrc

    if a.validate:
        val = {}
        for variant, use_tp in (("recent+tp", True), ("recent only", False))[(0 if a.touringplans else 1):]:
            rows = []
            for d in all_days[-a.validate_days:]:
                train = {i8: [k for k in ks if k[1] != d] for i8, ks in recent.items()}
                train = {i8: ks for i8, ks in train.items() if ks}
                mr, mg, _ = build(data2, train, tp, catalog, use_tp=use_tp)
                for i8, ks in recent.items():
                    if i8 not in mr:
                        continue
                    for k in ks:
                        if k[1] == d:
                            W, S = data2[k]
                            rows += [(i8,) + x for x in evaluate(mr[i8], mg, W, S)]
            df = pd.DataFrame(rows, columns=["id", "case", "lag", "actual", "persist", "pred"])
            df["e_persist"] = (df.actual - df.persist).abs()
            df["e_model"] = (df.actual - df.pred).abs()
            res = {}
            for (case, L), g in df.groupby(["case", "lag"]):
                res[f"{case}+{L}"] = {"n": int(len(g)), "mae_persist": round(float(g.e_persist.mean()), 2),
                                      "mae_model": round(float(g.e_model.mean()), 2),
                                      "bias_persist": round(float((g.persist - g.actual).mean()), 2),
                                      "bias_model": round(float((g.pred - g.actual).mean()), 2)}
            for L, g in df.groupby("lag"):
                res[f"all+{L}"] = {"n": int(len(g)), "mae_persist": round(float(g.e_persist.mean()), 2),
                                   "mae_model": round(float(g.e_model.mean()), 2)}
            hd = df[df.id.isin(head)]
            for L, g in hd.groupby("lag"):
                res[f"headliners+{L}"] = {"n": int(len(g)), "mae_persist": round(float(g.e_persist.mean()), 2),
                                          "mae_model": round(float(g.e_model.mean()), 2)}
            val[variant] = res
            print(variant, json.dumps({k: v for k, v in res.items()}, indent=None)[:3000])
        report["validation"] = val
        # compact summary for the app: mean absolute error (min) of "stays as posted" vs the model
        best = val[next(iter(val))]
        model["validation"] = {"method": f"leave-one-day-out over the last {min(a.validate_days, len(all_days))} park days", "lags": list(EVAL_LAGS),
                               **{case: {"n": [best.get(f"{case}+{L}", {}).get("n", 0) for L in EVAL_LAGS],
                                         "posted": [best.get(f"{case}+{L}", {}).get("mae_persist") for L in EVAL_LAGS],
                                         "model": [best.get(f"{case}+{L}", {}).get("mae_model") for L in EVAL_LAGS]}
                                  for case in ("normal", "dip", "reopen")}}
        with open(a.out, "w") as f:
            json.dump(model, f, separators=(",", ":"), ensure_ascii=False)
    if a.report:
        with open(a.report, "w") as f:
            json.dump(report, f, indent=1)


if __name__ == "__main__":
    main()
