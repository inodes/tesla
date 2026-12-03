"""app_data.py - read-only data layer for tesla_app.py (REQ-199).

Everything the app shows comes from the files the sync scripts already write into the Tesla data folder:

    drives/drives_master.csv                      every drive (Tessie)
    drives/deepdive/<stamp>/drive_summary.json    one per drive that has a deep-dive page (drive_report.py)
    charges/charges_master.csv                    every charge
    charges/deepdive/charge_deepdive_*.csv        telemetry of a charge (one file each)
    idles/idles_master.csv                        every idle (parked) period
    battery_health_log.json                       battery capacity readings

Nothing here writes anything. Results are cached in memory and rebuilt when a source file's mtime changes.
"""
import bisect
import csv
import datetime
import glob
import json
import math
import os
import re
import threading
import time

import app_alerts
import drive_paths as DP
import charge_paths as CP
import app_config
import app_places
import drive_points as DPT

_LOCK = threading.Lock()
_CACHE = {}


# Tessie records every move of the car as a drive, including shuffling it a few metres in a car park. A "re-park" is a drive that covers
# less than REPARK_KM (odometer steps are 10 m, so 0.02 = 20 m, 0.03 = 30 m) in no more than REPARK_MIN minutes. A trip that starts and ends at
# the same address (or saved place) is a re-park up to the larger repark_same_place_km. Everything else is a drive.
# The limits are settings (config.json "app.drives.repark_max_km" / "repark_same_place_km" / "repark_max_minutes").


def _num(v, d=None):
    try:
        return float(v)
    except (TypeError, ValueError):
        return d


_STATE = re.compile(r"\s+(New South Wales|Victoria|Queensland|South Australia|Western Australia|Tasmania|Northern Territory|Australian Capital Territory|NSW|VIC|QLD|SA|WA|TAS|NT|ACT)(\s+\d{4})?\s*$", re.I)


_ABBR = {"new south wales": "NSW", "victoria": "VIC", "queensland": "QLD", "south australia": "SA", "western australia": "WA", "tasmania": "TAS",
         "northern territory": "NT", "australian capital territory": "ACT"}


def _short(addr):
    """'1 Example Street, Sampletown New South Wales 2000, Australia' -> '1 Example Street, Sampletown, NSW' (the street, the suburb and the state: a street alone is
    not enough to place it, and a state tells which side of a border it is). A place you saved is named by its own name, never by this."""
    p = [x.strip() for x in (addr or "").split(",")]
    if not p or not p[0]:
        return ""
    sub, st = "", ""
    if len(p) > 1:
        m = _STATE.search(p[1])
        if m:
            st = _ABBR.get(m.group(1).lower(), m.group(1).upper())
        sub = _STATE.sub("", p[1]).strip()
    return ", ".join([p[0]] + ([sub] if sub else []) + ([st] if st else []))


_SK = {}                    # path -> (when, what was found): the same folder asked about again within a moment is not looked at again
SK_TTL = 3.0


def _stat_one(p, deep=True):
    now = time.time()
    hit = _SK.get((p, deep))
    if hit and now - hit[0] < SK_TTL:
        return hit[1]
    try:
        m = os.path.getmtime(p)
    except OSError:
        res = (p, 0)
    else:
        sub = 0
        if deep and os.path.isdir(p):
            try:
                with os.scandir(p) as it:
                    for e in it:
                        if e.is_dir(follow_symlinks=False):
                            sub = max(sub, e.stat().st_mtime)
            except OSError:
                pass
        res = (p, m, sub)
    if len(_SK) > 8000:
        _SK.clear()
    _SK[(p, deep)] = (time.time(), res)
    return res


def _stat_key(paths, shallow=()):
    """What changed since last time: each path's mtime and, for a folder, the newest mtime among its sub-folders - so a new drive or charge
    folder inside an existing day folder (deepdive/<day>/<stamp>/) is noticed, not only a new day. Each folder is looked at once per few
    seconds, however many lists ask (a page asks for several at once and each one checked every folder)."""
    return tuple(_stat_one(p, p not in shallow) for p in paths)


_BUILD = {}


def _cached(name, deps, build, shallow=()):
    """The kept value while the files it is built from are unchanged. One build per name at a time: a page that asks for the same thing as the
    background warm-up waits for that build instead of making its own (three at once took three times as long as one)."""
    key = _stat_key(deps, shallow)
    with _LOCK:
        hit = _CACHE.get(name)
        if hit and hit[0] == key:
            return hit[1]
        lk = _BUILD.setdefault(name, threading.RLock())
    with lk:
        with _LOCK:
            hit = _CACHE.get(name)
            if hit and hit[0] == key:
                return hit[1]
        val = build()
        with _LOCK:
            _CACHE[name] = (key, val)
        return val


def _rows(path):
    try:
        with open(path, newline="", encoding="utf-8-sig") as f:
            return list(csv.DictReader(f))
    except OSError:
        return []


def _local(s):
    """'2026-10-12 16:41 AEDT' -> (datetime, 'AEDT')"""
    m = re.match(r"(\d{4}-\d{2}-\d{2} \d{2}:\d{2})(?::(\d{2}))?\s*(\S*)", s or "")
    if not m:
        return None, ""
    return datetime.datetime.strptime(m.group(1), "%Y-%m-%d %H:%M") + datetime.timedelta(seconds=int(m.group(2) or 0)), m.group(3)


def _wavg(a, wa, b, wb):
    if a is None or b is None:
        return a if b is None else b
    return (a * wa + b * wb) / (wa + wb) if wa + wb > 0 else a


def join_short_stops(drives, gap_s, same_m, round_m=None, parked=None):
    """Drives of Tessie's split by a stop of `gap_s` seconds or less where the second starts within `same_m` metres of where the first ended are one drive (the car was in
    Park for a moment: a pick-up, a drop-off, a boom gate). The joined drive starts and ends where the whole trip did, adds up the distance and energy, and keeps what it
    was made of: `parts` (the drive ids, the first is its id) and `stops` (when, how long the records were apart, where). A re-park is never joined: the Drives list folds it
    into the park next to it. `gap_s` 0 turns it off. Order and everything else is as it was.
    A stop is only a pause in the trip when the car then goes back where it came from (a school pick-up, a drop-off and home again): the second drive ends within `round_m` metres
    of where the trip began. When it goes on somewhere else (an airport, a hotel, a shop on the way) the stop is a stop, however short, and the drives stay apart (3 Dec 2026).
    `round_m` None or 0 joins whatever the second drive's end is.
    `parked(first, second)`: True when the car was put into Park at the stop (its telemetry says so). Putting the car into Park is a stop, however short, so those drives stay apart; a
    split Tessie made while the car stayed in Drive (a wait at a school gate) is still joined, and so is any pair the telemetry cannot tell (None / False)."""
    if not gap_s or len(drives) < 2:
        return drives
    desc = drives[0].get("t0", 0) > drives[-1].get("t0", 0)
    seq = sorted(drives, key=lambda d: d.get("t0", 0))
    out = []
    for d in seq:
        a = out[-1] if out else None
        if (a is not None and not a.get("repark") and not d.get("repark") and 0 <= d["t0"] - a["t1"] <= gap_s
                and None not in (a.get("lat1"), a.get("lon1"), d.get("lat"), d.get("lon"))
                and math.hypot((d["lat"] - a["lat1"]) * 111320.0, (d["lon"] - a["lon1"]) * 111320.0 * math.cos(math.radians(a["lat1"]))) <= same_m
                and _back_where_it_began(a, d, round_m)
                and not (parked and parked(a, d))):
            out[-1] = _join_two(a, d)
        else:
            out.append(d)
    return out[::-1] if desc else out


def _back_where_it_began(a, d, round_m):
    """True when the second drive ends near where the first began (the trip is a round trip), or when that is not asked or not known."""
    if not round_m or None in (a.get("lat"), a.get("lon"), d.get("lat1"), d.get("lon1")):
        return True
    return math.hypot((d["lat1"] - a["lat"]) * 111320.0, (d["lon1"] - a["lon"]) * 111320.0 * math.cos(math.radians(a["lat"]))) <= round_m


def _join_two(a, b):
    ma, mb = a.get("min") or 0, b.get("min") or 0
    gap = b["t0"] - a["t1"]
    j = dict(a)
    j["parts"] = (a.get("parts") or [dict(id=a["id"], t0=a["t0"], t1=a["t1"], page=a.get("page"))]) + [dict(id=b["id"], t0=b["t0"], t1=b["t1"], page=b.get("page"))]
    j["stops"] = (a.get("stops") or []) + [dict(t=a["t1"], secs=gap, lat=a.get("lat1"), lon=a.get("lon1"), at=a.get("to"))]
    j["t1"] = b["t1"]
    j["min"] = ma + mb + gap / 60.0
    j["to"], j["addr1"], j["pkey1"], j["lat1"], j["lon1"], j["odo1"], j["b1"] = (b.get(k) for k in ("to", "addr1", "pkey1", "lat1", "lon1", "odo1", "b1"))
    j["km"] = (a.get("km") or 0) + (b.get("km") or 0)
    j["kwh"] = (a.get("kwh") or 0) + (b.get("kwh") or 0)
    j["whkm"] = round(j["kwh"] * 1000.0 / j["km"]) if j["km"] and j["kwh"] else a.get("whkm")
    j["avg"] = round(j["km"] / (j["min"] / 60.0), 1) if j["min"] else a.get("avg")
    j["max"] = max(x for x in (a.get("max"), b.get("max"), 0) if x is not None)
    j["ap"] = (a.get("ap") or 0) + (b.get("ap") or 0)
    j["tin"], j["tout"] = _wavg(a.get("tin"), ma, b.get("tin"), mb), _wavg(a.get("tout"), ma, b.get("tout"), mb)
    j["clips"] = (a.get("clips") or 0) + (b.get("clips") or 0) or a.get("clips")
    j["saved"] = (a.get("saved") or 0) + (b.get("saved") or 0)
    j["flips"] = (a.get("flips") or 0) + (b.get("flips") or 0)
    j["foot"] = _wavg(a.get("foot"), ma, b.get("foot"), mb)
    return j                                                    # `page` stays the first drive's: the id is its id


class Store:
    def __init__(self, data_dir):
        self.d = data_dir
        self.pl = app_places.Places(data_dir)

    def p(self, *a):
        return os.path.join(self.d, *a)

    local = None            # a folder on this computer (not the shared data folder) where what was read is kept between runs; set by the app

    def _local_json(self, name):
        if not self.local:
            return {}
        try:
            with open(os.path.join(self.local, name), encoding="utf-8") as f:
                v = json.load(f)
            return v if isinstance(v, dict) else {}
        except (OSError, ValueError):
            return {}

    def _local_save(self, name, v):
        if not self.local:
            return
        try:
            os.makedirs(self.local, exist_ok=True)
            tmp = os.path.join(self.local, name + ".tmp")
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(v, f, separators=(",", ":"))
            os.replace(tmp, os.path.join(self.local, name))
        except OSError:
            pass

    # ---- drives -------------------------------------------------------------------------------------------------
    def _summaries(self):
        root = self.p("drives", "deepdive")
        folders = list(DP.iter_folders(root))               # listed once for both the check and the build

        def build():
            kept = self._local_json("drive_summaries.json")      # {folder: [its mtime, its summary]} from the last build: only a folder changed since is read again
            out, now = [], {}
            for _stamp, folder in folders:
                try:
                    m = os.path.getmtime(folder)
                except OSError:
                    continue
                k = kept.get(folder)
                if k and k[0] == m:
                    j = k[1]
                else:
                    try:
                        with open(os.path.join(folder, "drive_summary.json"), encoding="utf-8") as fh:
                            j = json.load(fh)
                    except (OSError, ValueError):
                        continue
                now[folder] = [m, j]
                if j.get("start"):
                    out.append(j)
            if now != kept:
                self._local_save("drive_summaries.json", now)
            return out
        dirs = [root]
        for _stamp, folder in folders:                       # a day folder changes when a drive appears, a drive folder when its summary is rewritten
            dirs += [os.path.dirname(folder), folder]
        leaves = {f for _s, f in folders}                    # a drive folder: its own time is enough (its summary is replaced inside it)
        return _cached("summ", list(dict.fromkeys(dirs)), build, leaves)

    def drives(self):
        master = self.p("drives", "drives_master.csv")

        def build():
            # A drive page's folder stamp is the drive's start in the hour-lagging local clock around DST changes, while
            # "start" inside it comes from the CSV; so a master row may match either. Best (smallest gap) wins, once per page.
            summ = {}
            for j in self._summaries():
                times = [datetime.datetime.strptime(j["start"][:19], "%Y-%m-%d %H:%M:%S")]
                m = re.match(r"(\d{4}-\d{2}-\d{2})_(\d{2})-(\d{2})", j.get("stamp", ""))
                if m:
                    times.append(datetime.datetime.strptime("%s %s:%s" % m.groups(), "%Y-%m-%d %H:%M"))
                for day in {t.strftime("%Y-%m-%d") for t in times}:
                    summ.setdefault(day, []).append((times, j))
            # The pages go to the rows they fit best, nearest start first and, for two rows starting together (Tessie records an empty
            # "drive" with the same start as the real one), the longer drive first - not to whichever row comes first in the file.
            rows = []
            for r in _rows(master):
                dt, tz = _local(r.get("Started At (Local)"))
                if dt:
                    rows.append((r, dt, tz))
            cand = []
            for i, (r, dt, tz) in enumerate(rows):
                for times, j in summ.get(dt.strftime("%Y-%m-%d"), []):
                    g = min(abs((t - dt).total_seconds()) for t in times)
                    if g < 151:
                        cand.append((g, -(_num(r.get("Distance (km)"), 0) or 0), -(_num(r.get("Duration (Minutes)"), 0) or 0), i, j["stamp"], j))
            cand.sort(key=lambda c: c[:5])
            match, used = {}, set()
            for _g, _k, _m, i, stamp, j in cand:
                if i not in match and stamp not in used:
                    match[i] = j
                    used.add(stamp)             # one page per drive
            out = []
            for i, (r, dt, tz) in enumerate(rows):
                st = match.get(i)
                t0 = int(_num(r.get("Started At (UTC)"), 0))
                t1 = int(_num(r.get("Ended At (UTC)"), t0))
                km = _num(r.get("Distance (km)"), 0)
                mins = _num(r.get("Duration (Minutes)"), 0)
                a0, a1 = (r.get("Starting Location") or "").strip().lower(), (r.get("Ending Location") or "").strip().lower()
                s0, s1 = (r.get("Starting Saved Location") or "").strip().lower(), (r.get("Ending Saved Location") or "").strip().lower()
                same = bool((a0 and a0 == a1) or (s0 and s0 == s1))      # the trip began and ended at the same address / saved place
                if not same and not ((a0 and a1) or (s0 and s1)):        # no address to compare: use how far apart the two ends are
                    la0, lo0, la1, lo1 = (_num(r.get(k)) for k in ("Starting Latitude", "Starting Longitude", "Ending Latitude", "Ending Longitude"))
                    if None not in (la0, lo0, la1, lo1):
                        same = math.hypot((la1 - la0) * 111320.0, (lo1 - lo0) * 111320.0 * math.cos(math.radians(la0))) <= app_config.get("drives.repark_same_place_m")
                pk0 = self.pl.label(_num(r.get("Starting Latitude")), _num(r.get("Starting Longitude")), False, r.get("Starting Saved Location") or "")[1]
                pk1 = self.pl.label(_num(r.get("Ending Latitude")), _num(r.get("Ending Longitude")), False, r.get("Ending Saved Location") or "")[1]
                same = same or bool(pk0 and pk0 == pk1 and pk0[:2] == "p:")      # both ends are in one place you saved (a car park with several street addresses)
                quick = mins <= app_config.get("drives.repark_max_minutes")
                repark = quick and (km < app_config.get("drives.repark_max_km") or (same and km < app_config.get("drives.repark_same_place_km")))
                out.append(dict(k="drive", repark=repark, id=st["stamp"] if st else "t%d" % t0, page=bool(st), t0=t0, t1=t1, day=dt.strftime("%Y-%m-%d"), hm=dt.strftime("%H:%M"),
                                tz=tz, frm=self._end_name(r, "Starting"), to=self._end_name(r, "Ending"),
                                min=_num(r.get("Duration (Minutes)"), 0), km=km, kwh=_num(r.get("Total Energy Used (kWh)"), 0), whkm=_num(r.get("Average Energy Used (Wh/km)")),
                                avg=_num(r.get("Average Speed (km/h)")), max=_num(r.get("Max Speed (km/h)")), b0=_num(r.get("Starting Battery (%)")), b1=_num(r.get("Ending Battery (%)")),
                                ap=_num(r.get("Autopilot Distance (km)"), 0), lat=_num(r.get("Starting Latitude")), lon=_num(r.get("Starting Longitude")),
                                addr1=r.get("Ending Location") or "", pkey1=self.pl.label(_num(r.get("Ending Latitude")), _num(r.get("Ending Longitude")), False, r.get("Ending Saved Location") or "")[1],
                                lat1=_num(r.get("Ending Latitude")), lon1=_num(r.get("Ending Longitude")), odo=_num(r.get("Starting Odometer (km)")), odo1=_num(r.get("Ending Odometer (km)")),
                                tin=_num(r.get("Average Inside Temperature (°C)")), tout=_num(r.get("Average Outside Temperature (°C)")),
                                foot=(st or {}).get("footage_pct"), clips=(st or {}).get("footage_clips"), saved=(st or {}).get("saved_clip_events") or 0,
                                flips=(st or {}).get("flips") or 0))
            return join_short_stops(out, app_config.get("drives.join_gap_s"), app_config.get("drives.repark_same_place_m"), app_config.get("drives.join_round_trip_m"), self._parked if app_config.get("drives.park_is_a_stop") else None)
        return _cached("drives", [master, self.p("places.json"), app_config.path()] + [self.p("drives", "deepdive")], build)

    def _parked(self, a, d):
        """True when the car was put into Park between two of Tessie's drives: its Shift State reads P within a minute of the stop.
        None when either drive has no telemetry file here."""
        ia = (a.get("parts") or [a])[-1].get("id")
        ib = d.get("id")

        def pts(i):
            fs = glob.glob(os.path.join(self.p("drives", "deepdive"), str(i)[:10], str(i), "drive_deepdive_*")) if i and not str(i).startswith("t") else []
            try:
                return DPT.points_epoch(fs[0]) if fs else None
            except Exception:
                return None
        A, B = pts(ia), pts(ib)
        if not A or not B:
            return None
        lo, hi = a["t1"] - 60, d["t0"] + 60                  # the files run past the drive's own times (Tessie pads them): look at the stop itself
        return any(r.get("Shift State") == "P" for t, r in list(A) + list(B) if lo <= t <= hi)

    # ---- charges ------------------------------------------------------------------------------------------------
    def _charge_files(self):
        root = self.p("charges", "deepdive")

        def build():
            out = {}
            for f in CP.glob_files(root, "charge_deepdive_*.csv"):          # day folders and any flat leftovers
                m = re.match(r"charge_deepdive_(\d{4}-\d{2}-\d{2})_(\d{2})(\d{2})_", os.path.basename(f))
                if m:
                    out.setdefault((m.group(1), m.group(2) + ":" + m.group(3)), f)
            return out
        return _cached("cfiles", [root], build)

    def charges(self):
        master = self.p("charges", "charges_master.csv")

        def build():
            files = self._charge_files()
            out = []
            for r in _rows(master):
                dt, tz = _local(r.get("Started At (Local)"))
                if not dt:
                    continue
                t0 = int(_num(r.get("Started At (UTC)"), 0))
                f = None
                for dm in (0, -1, 1):
                    x = dt + datetime.timedelta(minutes=dm)
                    f = files.get((x.strftime("%Y-%m-%d"), x.strftime("%H:%M")))
                    if f:
                        break
                kind = "supercharger" if r.get("Supercharger") == "true" else "dc" if r.get("Fast Charger") == "true" else "ac"
                sc = r.get("Supercharger") == "true"
                lat, lon = _num(r.get("Latitude")), _num(r.get("Longitude"))
                pname, pkey = self.pl.label(lat, lon, sc, r.get("Saved Location") or "", True)
                out.append(dict(k="charge", id=str(t0), t0=t0, t1=int(_num(r.get("Ended At (UTC)"), t0)), day=dt.strftime("%Y-%m-%d"), hm=dt.strftime("%H:%M"), tz=tz,
                                min=_num(r.get("Duration (Minutes)"), 0), place=pname or _short(r.get("Location")) or r.get("Location") or "", pkey=pkey, addr=r.get("Location") or "",
                                kwh=_num(r.get("Energy Added (kWh)"), 0), used=_num(r.get("Energy Used (kWh)")), b0=_num(r.get("Starting Battery (%)")), b1=_num(r.get("Ending Battery (%)")),
                                cost=_num(r.get("Cost")), rate=_num(r.get("Cost Per kWh")), kind=kind, lat=_num(r.get("Latitude")), lon=_num(r.get("Longitude")),
                                range=_num(r.get("Rated Range Added (km)")), odo=_num(r.get("Odometer (km)")), has=bool(f)))
            return self._merge_plugs(out)
        return _cached("charges", [master, self.p("charges", "deepdive"), self.p("charges", "app_chargebook.json")] + self.pl.deps(), build)

    def _plug_groups(self):
        """{first record id: [every record id]} for plug-ins Tessie recorded as several sessions (from the charge book that
        analyse_charging.py's reconcile produced; empty until the Charges page has built it once)."""
        f = self.p("charges", "app_chargebook.json")

        def build():
            try:
                with open(f, encoding="utf-8") as fh:
                    j = json.load(fh)
            except (OSError, ValueError):
                return {}
            return {p["parts"][0]["id"]: [x["id"] for x in p["parts"]] for p in j.get("plugs", []) if len(p.get("parts") or []) > 1}
        return _cached("plugg", [f], build)

    def _plug_nets(self):
        """{charge id: network} from the charge book (Tesla Supercharger, Exploren, AC Public, Evnex ...)."""
        f = self.p("charges", "app_chargebook.json")

        def build():
            try:
                with open(f, encoding="utf-8") as fh:
                    j = json.load(fh)
            except (OSError, ValueError):
                return {}
            return {x["id"]: p.get("network") or "" for p in j.get("plugs", []) for x in (p.get("parts") or [])}
        return _cached("plugn", [f], build)

    def _merge_plugs(self, out):
        """One plug-in = one charge: the first record carries the whole plug-in and lists the records as `parts`."""
        by = {r["id"]: r for r in out}
        nets = self._plug_nets()
        for r in out:
            r["net"] = nets.get(r["id"], "")
        gone = set()
        for lead, ids in self._plug_groups().items():
            rs = [by[i] for i in ids if i in by]
            if len(rs) < 2 or rs[0]["id"] != lead:
                continue
            m = rs[0]
            m["parts"] = [dict(id=r["id"], t0=r["t0"], t1=r["t1"], day=r["day"], hm=r["hm"], min=r["min"], b0=r["b0"], b1=r["b1"], kwh=r["kwh"], cost=r["cost"]) for r in rs]
            m["t1"] = rs[-1]["t1"]
            m["min"] = round((m["t1"] - m["t0"]) / 60.0, 1)
            m["b1"] = rs[-1]["b1"]
            for k in ("kwh", "used", "cost", "range"):
                vals = [r[k] for r in rs if r.get(k) is not None]
                m[k] = round(sum(vals), 2) if vals else m.get(k)
            m["rate"] = round(m["cost"] / m["kwh"], 3) if m.get("cost") is not None and m.get("kwh") else m.get("rate")
            m["has"] = any(r["has"] for r in rs)
            gone.update(r["id"] for r in rs[1:])
        return [r for r in out if r["id"] not in gone]

    def charge_detail(self, cid):
        c = next((x for x in self.charges() if x["id"] == cid), None)
        if not c:
            return None
        files = self._charge_files()
        dt = datetime.datetime.strptime(c["day"] + " " + c["hm"], "%Y-%m-%d %H:%M")
        f = None
        for dm in (0, -1, 1):
            x = dt + datetime.timedelta(minutes=dm)
            f = files.get((x.strftime("%Y-%m-%d"), x.strftime("%H:%M")))
            if f:
                break
        series = None
        if f:
            rows = _rows(f)
            keep = rows if len(rows) <= 700 else [rows[int(i * (len(rows) - 1) / 699)] for i in range(700)]
            t_first = None
            cols = {"t": [], "kw": [], "pct": [], "kwh": [], "rng": [], "amps": [], "volts": [], "mod": [], "out": [], "rate": []}
            for r in keep:
                tt = next((v for k, v in r.items() if k.startswith("Timestamp")), "")
                try:
                    t = datetime.datetime.strptime(tt[:19], "%Y-%m-%d %H:%M:%S")
                except ValueError:
                    continue
                if t_first is None:
                    t_first = t
                cols["t"].append(int((t - t_first).total_seconds()))
                cols["kw"].append(_num(r.get("Charger Power (kW)")))
                cols["pct"].append(_num(r.get("Battery Level (%)")))
                cols["kwh"].append(_num(r.get("Energy Added (kWh)")))
                cols["rng"].append(_num(r.get("Rated Range Added (km)")))
                cols["amps"].append(_num(r.get("Current (A)")))
                cols["volts"].append(_num(r.get("Charger Voltage (V)")))
                cols["mod"].append(_num(r.get("Max Battery Module Temp (°C)")))
                cols["out"].append(_num(r.get("Outside Temp (°C)")))
                cols["rate"].append(_num(r.get("Charge Rate (km/h)")))
            series = cols
        return dict(charge=c, series=series, file=os.path.basename(f) if f else None)

    # ---- idles --------------------------------------------------------------------------------------------------
    def idles(self):
        master = self.p("idles", "idles_master.csv")

        def build():
            out = []
            for r in _rows(master):
                dt, tz = _local(r.get("Started At (Local)"))
                if not dt:
                    continue
                t0 = int(_num(r.get("Started At (UTC)"), 0))
                out.append(dict(k="idle", id=r.get("Idle ID") or str(t0), t0=t0, t1=int(_num(r.get("Ended At (UTC)"), t0)), day=dt.strftime("%Y-%m-%d"), hm=dt.strftime("%H:%M"), tz=tz,
                                min=_num(r.get("Duration (min)"), 0), place=self.pl.label(_num(r.get("Latitude")), _num(r.get("Longitude")), False, r.get("Saved Location") or "")[0] or _short(r.get("Location")) or r.get("Location") or "", pkey=self.pl.label(_num(r.get("Latitude")), _num(r.get("Longitude")), False, r.get("Saved Location") or "")[1], addr=r.get("Location") or "",
                                b0=_num(r.get("Starting Battery (%)")), b1=_num(r.get("Ending Battery (%)")), range=_num(r.get("Rated Range Used (km)")),
                                climate=_num(r.get("Climate Fraction"), 0), sentry=_num(r.get("Sentry Fraction"), 0), kwh=_num(r.get("Energy Used (kWh)"), 0),
                                lat=_num(r.get("Latitude")), lon=_num(r.get("Longitude"))))
            return out
        return _cached("idles", [master, self.p("places.json")], build)

    # ---- everything on one timeline ------------------------------------------------------------------------------
    def alerts(self):
        """Firmware alerts as episodes with plain-English text, each tied to the drive / charge / parked period it happened in."""
        return _cached("alerts", app_alerts.deps(self.d) + [self.p("drives", "drives_master.csv"), self.p("charges", "charges_master.csv"), self.p("idles", "idles_master.csv")],
                       lambda: app_alerts.build(self.d, self.drives(), self.charges(), self.idles()))

    def _charger_names(self, drives, charges, idles):
        """A place where the car has just charged (or is charging) is named after the charger - exactly as the
        charge is stored (the Supercharger's tesla.com name, another network's name) - instead of the street address Tessie has for it. A Supercharger's name wins over a saved place too; another
        charger's name is used only where no saved place covers the spot.
        Each charge has ONE drive that ends at it (the last real drive that ended up to drives.charge_window_minutes before the charge began: d["to_ch"] is
        the charge's id) and ONE that leaves it (the first real drive that began up to that long after the charge ended: d["from_ch"]). Only those two
        are named after the charger (when close by: app.drives.charger_name_m); once the car has moved, the place is just where it is - the address or the
        saved place. A parked spell: a charge that overlaps it (5 minutes either side) and that the car has not yet left. Re-parks are not counted."""
        W = app_config.get("drives.charge_window_minutes") * 60
        R = app_config.get("drives.charger_name_m")
        ch = [c for c in charges if c.get("place") and c.get("lat") is not None and c.get("lon") is not None]

        def near(c, la, lo):
            return la is not None and lo is not None and math.hypot((c["lat"] - la) * 111320.0, (c["lon"] - lo) * 111320.0 * math.cos(math.radians(la))) <= R

        def saved(la, lo):
            return la is not None and lo is not None and self.pl.saved_at(la, lo) is not None
        def use(c, la, lo):
            """A Supercharger's name always wins (the car did charge there); another charger's only where no saved place covers the spot."""
            return c if c and (c.get("kind") == "supercharger" or not saved(la, lo)) else None
        real = [d for d in drives if not d.get("repark")]
        by_t1, by_t0 = sorted(real, key=lambda d: d["t1"]), sorted(real, key=lambda d: d["t0"])
        k1, k0 = [d["t1"] for d in by_t1], [d["t0"] for d in by_t0]
        left = {}                                           # charge id -> when the car left it (the start of the drive that leaves it)
        for c in charges:
            if c.get("t0") is None or c.get("t1") is None:
                continue
            a, b = bisect.bisect_left(k1, c["t0"] - W), bisect.bisect_right(k1, c["t0"] + 300)
            if a < b:
                by_t1[b - 1]["to_ch"] = c["id"]             # the last drive before the charge
            a, b = bisect.bisect_left(k0, c["t1"] - 300), bisect.bisect_right(k0, c["t1"] + W)
            if a < b:
                by_t0[a]["from_ch"] = c["id"]               # the first drive after it
                left[c["id"]] = by_t0[a]["t0"]
        named = {c["id"]: c for c in ch}
        for d in real:
            c = named.get(d.get("to_ch"))
            if c and near(c, d.get("lat1"), d.get("lon1")) and use(c, d.get("lat1"), d.get("lon1")):
                d["to"] = c["place"]
            c = named.get(d.get("from_ch"))
            if c and near(c, d.get("lat"), d.get("lon")) and use(c, d.get("lat"), d.get("lon")):
                d["frm"] = c["place"]
        for i in idles:
            c = use(next((c for c in ch if c["t0"] <= i["t1"] + 300 and c["t1"] >= i["t0"] - 300 and i["t0"] < left.get(c["id"], 1e18) and near(c, i.get("lat"), i.get("lon"))), None), i.get("lat"), i.get("lon"))
            if c:
                i["place"] = c["place"]

    def _end_name(self, r, side):
        """Where a drive began or ended: a saved place (by position, as saved now), else the street and suburb. Not taken from the drive's page: a page built while
        the drive was still being recorded, or before a place was saved, would name the wrong place."""
        n = self.pl.label(_num(r.get(side + " Latitude")), _num(r.get(side + " Longitude")), False, r.get(side + " Saved Location") or "")[0]
        return n or _short(r.get(side + " Location"))

    def activity(self):
        drives, charges, idles = [dict(x) for x in self.drives()], self.charges(), [dict(x) for x in self.idles()]
        self._charger_names(drives, charges, idles)
        items = drives + charges + idles
        sev = {"safety": 0, "attention": 1, "notice": 2, "info": 3}
        for it in items:
            it["al"], it["alsev"] = 0, ""
        idx = {(it["k"], it["id"]): it for it in items if it.get("id")}
        for e in self.alerts()["episodes"]:
            c = e.get("ctx")
            it = idx.get((c["k"], c["id"])) if c else None
            if it:
                it["al"] += 1
                if not it["alsev"] or sev[e["severity"]] < sev[it["alsev"]]:
                    it["alsev"] = e["severity"]
        return sorted(items, key=lambda x: -x["t0"])

    # ---- battery ------------------------------------------------------------------------------------------------
    def battery(self):
        path = self.p("battery_health_log.json")

        def build():
            try:
                j = json.load(open(path, encoding="utf-8"))
            except (OSError, ValueError):
                return []
            out = []
            for r in j:
                if r.get("is_outlier") or r.get("capacity_kwh") is None:
                    continue
                out.append(dict(t=r.get("synced_at", "")[:16], kwh=r.get("capacity_kwh"), range=r.get("max_range_km"), odo=r.get("odometer_km"), health=r.get("health_percent")))
            return out
        return _cached("battery", [path], build)

    def spec(self):
        try:
            return json.load(open(self.p("vehicle_spec.json"), encoding="utf-8"))
        except (OSError, ValueError):
            return {}

    # ---- monthly analytics ----------------------------------------------------------------------------------------
    def analytics(self):
        def build():
            m = {}

            def mo(day):
                return m.setdefault(day[:7], dict(month=day[:7], drives=0, km=0.0, kwh=0.0, ap=0.0, charges=0, added=0.0, cost=0.0, home=0.0, super=0.0, idle_kwh=0.0, idle_min=0.0, max=0.0))
            for d in self.drives():
                x = mo(d["day"])
                x["drives"] += 1
                x["km"] += d["km"] or 0
                x["kwh"] += d["kwh"] or 0
                x["ap"] += d["ap"] or 0
                x["max"] = max(x["max"], d["max"] or 0)
            for c in self.charges():
                x = mo(c["day"])
                x["charges"] += 1
                x["added"] += c["kwh"] or 0
                x["cost"] += c["cost"] or 0
                if c["kind"] == "ac":
                    x["home"] += c["kwh"] or 0
                else:
                    x["super"] += c["kwh"] or 0
            for i in self.idles():
                x = mo(i["day"])
                x["idle_kwh"] += i["kwh"] or 0
                x["idle_min"] += i["min"] or 0
            out = []
            for k in sorted(m):
                x = m[k]
                x["whkm"] = round(x["kwh"] * 1000 / x["km"], 1) if x["km"] > 0.5 else None
                x["ap_pct"] = round(100 * x["ap"] / x["km"], 1) if x["km"] > 0.5 else None
                x["cost_km"] = round(x["cost"] * 100 / x["km"], 2) if x["km"] > 0.5 else None
                for f in ("km", "kwh", "ap", "added", "cost", "home", "super", "idle_kwh", "idle_min"):
                    x[f] = round(x[f], 2)
                out.append(x)
            return out
        return _cached("analytics", [self.p("drives", "drives_master.csv"), self.p("charges", "charges_master.csv"), self.p("idles", "idles_master.csv")], build)

    def summary(self):
        dr, ch, idl = self.drives(), self.charges(), self.idles()
        last = max([x["t0"] for x in dr + ch + idl] or [0])
        # odo: the car's odometer as last seen (latest drive end or charge); km: distance of the logged drives only
        odo = max([d.get("odo1") or 0 for d in dr] + [c.get("odo") or 0 for c in ch] or [0])
        return dict(drives=len(dr), charges=len(ch), idles=len(idl), km=round(sum(d["km"] or 0 for d in dr)), odo=round(odo) or None, last=last,
                    vehicle=(self.spec().get("vehicle") or {}).get("model", "Tesla"), data_dir=self.d)
