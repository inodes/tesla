"""clip_keep.py - for every clip (a Recent run, a Saved clip, a Sentry event): what the app has kept from its video, how big the video is, and removing it.

A clip's video may go once what the app keeps from it exists (the rules are those of teslacam_deletable.py):

  metadata   the speed / position / steering of each minute is in <data>/teslacam_timeline (a parked Sentry clip has none to read)
  stills     the one-second stills of each minute are in <data>/teslacam_stills, the drive it lies in has its snapshots, and the minute is not newer than
             the last drive synced from Tessie (later video has no drive to keep snapshots in yet)
  signs      each minute the car went at review.min_kmh or more (end_kmh in a drive's last end_s) has been read for signs (app_review)
  event      a horn or Sentry event has its full-size pictures of the moment (event_shots.py: all six cameras, or the one that saw it)
  window     a Saved or Sentry event has the pictures around its moment, one a second, 30 s either side, from the camera that saw it, the other cameras too and a picture every half second near the moment (event_stills.py)

Everything here is worked out from what is kept on this computer (the footage log, the telemetry store, the stills folder, the sign records): no drive is read,
so the answer is the same with every drive away. Only start() touches a drive: it deletes the video files of the clips asked for, or copies them to the Archive
and then deletes them from the drive they were on, after checking again that it is allowed.

    ClipKeep(data_dir, tc, fg).status()      -> dict(clips={"recent"|"saved"|"sentry": {id: dict(n, bytes{role}, files{role}, in_archive{role}, size, kept, meta[done, of], stills[...], signs[...], shots[...], shot_cams, ready, waiting, wait_n, todo [something a press of Read what is missing can still do])}})
    ClipKeep.start(action, role, items, roots)   action "delete" | "move"; items [{kind, id}]; returns the job status or dict(error=...)
    ClipKeep.start_process(items, roots)     reads what is missing for the clips: metadata, then stills, then signs (from the video on a connected drive)
    ClipKeep.job()                           -> the running or last job
"""
import collections
import datetime
import json
import os
import re
import shutil
import subprocess
import threading
import time

import app_config
import clip_clock as CC
import drive_roles as DR
import run_cuts as RC
import home_ignore as IGN
import clips_purged as PG
import event_shots as ES
import event_stills as EV
import teslacam_deletable as TD
import teslacam_files as TF
import clip_move as CM
from lib import teslacam_ledger as TLG
from lib import teslacam_scan as TS
from lib import teslacam_stills as ST
import page_first as PF
import oslog
import sign_speed as SS
import stat_memo as SM

GAP = 75                      # seconds between two minutes that still belong to one Recent run (as in app_teslacam)
TTL = 8.0                     # seconds an answer is reused
TTL_MAX = 60.0                # each look that comes out the same doubles how long it is reused, up to this; a different one, a job or new cuts go back to TTL
_STAMP = re.compile(r"^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$")
_FILE = re.compile(r"^(\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2})-([a-z_]+)$")
KINDS = ("recent", "saved", "sentry")


def _runs(stamps, fill=()):
    """The stamps (sorted by time) cut into runs the way the TeslaCam list cuts them (app_teslacam): a gap of more than GAP seconds or a cut of the timeline starts a new one, and two runs
    a hole apart that Saved / Sentry minutes fill (`fill`, sorted UTC seconds) or that lie in one park at Home are one. A row of the list and a clip kept here are the same run, so
    ticking the row ticks all of it."""
    import app_teslacam as AT
    out, cur = [], None
    for st in sorted(stamps, key=CC.utc):
        t = CC.utc(st)
        if cur and t - cur["t1"] <= GAP and not RC.is_cut(st):
            cur["stamps"].append(st)
            cur["t1"] = t
        else:
            cur = dict(stamps=[st], t1=t)
            out.append(cur)
    return [r["stamps"] for r in AT.join_runs(out, list(fill))]


def _read_lines(path):
    with open(path, encoding="utf-8") as fh:
        return fh.readlines()


def writable(role):
    """The drives the app moves video from and deletes from: every drive it reads (a folder drive such as a rescue copy included)."""
    return role in DR.read_roles()


class ClipKeep:
    def __init__(self, data_dir, tc, fg, kept_file=None):
        self.dir, self.tc, self.fg = data_dir, tc, fg
        self._cache = None
        self._ttl = TTL                                  # how long the last look is reused (doubles while looks come out the same)
        self.kept_file = kept_file      # the last look, kept on this computer: the first page after a start is answered from it at once while the first build runs behind
        self._first = True              # nothing built yet in this run
        self._kept_at = 0.0
        self._gen = 0                   # counts the times what is kept changed: a build that began before the last change is not kept
        self._building = False
        self._flight = threading.Lock()
        self.on_change = None           # f() when a job ends: files moved, deleted or kept
        self._groups = {}
        self._lock = threading.Lock()
        self._job = dict(running=False)
        self._mv = {}                      # {file name: role it is being moved to} while a Move is working: a clip knows it is on its way
        self._vq = collections.deque()     # copies made by a move, waiting to be read back (the old file is removed once its copy has been checked)
        self._vlock = threading.Lock()
        self._vthread = None
        self._vpend = {}                   # job (its start time) -> copies still to check
        self._vstats = {}                  # job -> dict(confirmed, freed, errors)
        self._vafter = {}                  # job -> what is done once all its copies are checked: the event folders they leave are emptied and removed
        self._led_lock = threading.Lock()  # the footage log is read, changed and written back by one thread at a time
        self._thread = None
        self._stop = False
        self._hard = False                 # a second Stop: do not even finish the card in hand
        self._unit_of = {}                 # file key -> the thumbnail its clip belongs to, for the job under way
        self.shots = ES.EventShots(data_dir)
        self.evst = EV.EventStills(data_dir)

    # ---- what is kept -------------------------------------------------------------------------------------------
    # the steps of an update and what each still has to do for one clip: the same numbers as the TeslaCam page's buttons (PSTEPS in app.js)
    STEP_LEFT = (
        ("telemetry", lambda c: max(0, c["meta"][1] - c["meta"][0])),
        ("stills", lambda c: max(0, c["stills"][1] - c["stills"][0] - (c.get("wait_n") or 0) - (c.get("snap_n") or 0))),
        ("snapshots", lambda c: c.get("snap_n") or 0),
        ("signs", lambda c: max(0, c["signs"][1] - c["signs"][0]) + (c.get("refine_n") or 0)),
        ("pictures", lambda c: max(0, (c.get("shots") or [0, 0])[1] - (c.get("shots") or [0, 0])[0]) + max(0, (c.get("window") or [0, 0])[1] - (c.get("window") or [0, 0])[0])),
    )

    def needs_by_drive(self, roots, clips=None, fresh=False):
        """{role: dict(clips, telemetry, stills, snapshots, signs, pictures)}: what an update would still do, per connected drive. One definition with the
        page's "N updates needed": a clip counts once, on the first connected drive (in read order) that holds its video, as the update reads it from there;
        a clip parked at Home (ignored) or with no video on a connected drive counts nowhere."""
        clips = (self.status(force=fresh) if clips is None else dict(clips=clips))["clips"]      # fresh: built now, not the answer kept from before (a count worked out once and kept must not come from an old look)
        conn = [r for r in DR.read_roles() if (roots or {}).get(r)]
        out = {r: dict(clips=0, **{k: 0 for k, _f in self.STEP_LEFT}) for r in conn}
        for kind in clips:
            for c in clips[kind].values():
                if c.get("ignored"):
                    continue
                r = next((x for x in conn if (c.get("bytes") or {}).get(x)), None)
                if r is None:
                    continue
                left = {k: f(c) for k, f in self.STEP_LEFT}
                if any(left.values()):
                    out[r]["clips"] += 1
                    for k, v in left.items():
                        out[r][k] += v
        return out

    def status(self, force=False):
        """What is kept per clip. An answer older than TTL is returned at once and rebuilt behind (the build takes seconds on a big library); after a job, or with
        nothing built yet, or with force, the caller waits for the build."""
        with self._lock:
            c = self._cache
            if not force and c is None and self._first and self.kept_file:
                kept = self._load_kept()                 # the look kept by the last run: old, so it is answered now and built again behind (marked stale: the page asks again)
                if kept:
                    self._cache = c = (0, kept)
            if not force and c:
                if time.time() - c[0] < self._ttl:
                    return c[1]
                if not self._building:
                    self._building = True
                    threading.Thread(target=self._refresh, daemon=True).start()
                return dict(c[1], stale=True) if self._first else c[1]
        return self._rebuild()

    KEPT_VER = 2            # raise when what a look holds changes: a look kept by older code is then not used

    def _load_kept(self):
        try:
            with open(self.kept_file, encoding="utf-8") as fh:
                j = json.load(fh)
            if j.get("v") != self.KEPT_VER or not isinstance(j.get("clips"), dict) or set(j["clips"]) != set(KINDS):
                return None
            if not self._groups:
                self._groups = {(k, c): list(st) for k, c, st in j.get("groups") or []}
            return dict(clips=j["clips"])
        except (OSError, ValueError, TypeError, AttributeError):
            return None

    def _save_kept(self, res):
        if not self.kept_file or time.time() - self._kept_at < 60:      # a look is built every few seconds while a page is open: kept once a minute
            return
        self._kept_at = time.time()
        try:
            os.makedirs(os.path.dirname(self.kept_file), exist_ok=True)
            with open(self.kept_file + ".tmp", "w", encoding="utf-8") as fh:
                json.dump(dict(v=self.KEPT_VER, clips=res["clips"], groups=[[k, c, st] for (k, c), st in self._groups.items()]), fh, separators=(",", ":"))
            os.replace(self.kept_file + ".tmp", self.kept_file)
        except (OSError, TypeError, ValueError):
            pass

    def invalidate(self):
        """What is kept changed (new cuts): the look already built is kept but counts as old, so it is answered at once and built again behind; a build already
        under way is not kept (it may have read the old state)."""
        with self._lock:
            self._gen += 1
            self._ttl = TTL
            if self._cache:
                self._cache = (0, self._cache[1])

    def _settle(self):
        """A job changed what is on the drives: the old look is dropped and built again here, before the job counts as finished, so the page's next look finds it
        at once and no request has to start its own build."""
        with self._lock:
            self._gen += 1
            self._ttl = TTL
            self._cache = None
            self._first = False                          # the look kept by the last run is from before this job: not used any more
        try:
            self._rebuild()
        except Exception:
            pass

    def _rebuild(self):
        t0 = time.time()
        with self._flight:                                   # one build at a time: whoever waited finds the one that finished meanwhile
            with self._lock:
                c = self._cache
                if c and c[0] >= t0:
                    return c[1]
            for _ in range(3):
                with self._lock:
                    g = self._gen
                res = self._build()
                with self._lock:
                    if g == self._gen:
                        prev = self._cache[1] if self._cache else None
                        self._ttl = min(self._ttl * 2, TTL_MAX) if prev is not None and prev == res else TTL      # nothing changed: looked at less often while that lasts
                        self._cache = (time.time(), res)
                        self._first = False
                        self._save_kept(res)
                        return res
            return res

    def _refresh(self):
        try:
            self._rebuild()
        except Exception:
            pass
        finally:
            with self._lock:
                self._building = False

    def _events(self):
        """{(kind, event folder): event dict (ts, reason, cam)} from the lists of events kept for every drive; an entry that names a reason wins over one that does not."""
        out = {}
        import app_sentry
        roles = DR.read_roles()
        for kind, files in (("sentry", ["sentry_index.json"] + ["teslacam_index_%s_sentry.json" % r for r in roles]),
                            ("saved", ["teslacam_index_%s_saved.json" % r for r in roles])):
            for fn in files:
                try:
                    with open(app_sentry.index_path(self.dir, fn), encoding="utf-8") as fh:
                        idx = json.load(fh)
                except (OSError, ValueError):
                    continue
                for eid, e in (idx.items() if isinstance(idx, dict) else ()):
                    if isinstance(e, dict) and (not out.get((kind, eid)) or (e.get("reason") and not out[(kind, eid)].get("reason"))):
                        out[(kind, eid)] = dict(e, id=eid)
        return out

    def _wanted(self, kind, cid, mins, ev):
        """(clip stamp, second, [cameras still to be pictured], [cameras wanted]) for an event whose video is still on a drive; None when it needs no pictures."""
        if not ev or kind == "recent":
            return None
        mom = ES.moment(ev, mins)
        if mom is None:
            return None
        want = ES.wanted(kind, ev, mins[mom[0]]["cams"])
        if not want:
            return None
        have = self.shots.have(kind, cid) | self.shots.tried(kind, cid)
        return mom[0], mom[1], [c for c in want if c not in have], want

    def _hi(self, kind, cid, mins, ev):
        """(camera, [(clip stamp, first second, last second)]) of the pictures wanted around an event whose video is on a drive; None when it needs none."""
        if not ev or kind == "recent" or self.evst.peek(kind, cid).get("tried"):
            return None
        if self.evst.peek(kind, cid).get("n") and not self.evst.wants_more(kind, cid):
            return None
        cam = EV.camera(kind, ev)
        win = EV.window(ev, {s: n["cams"] for s, n in mins.items()}, cam)
        return (cam, win) if win else None

    def _build(self):
        events = self._events()
        store = self.tc._tl("A")
        stills = self.fg.stills.stamps()
        still_b = self.fg.stills.sizes() if hasattr(self.fg.stills, "sizes") else {}      # what the kept pictures take: the size a clip still has when its video is gone
        nostill = {k[6:] for k in getattr(self.fg.stills, "unreadable", dict)() if k.startswith("stamp|")}      # minutes whose video gave no picture when tried: not counted as missing
        stl = set(stills) | nostill
        rv = self.tc._rv()
        scanned = rv.scanned()
        fresh = rv.fresh() if hasattr(rv, "fresh") else scanned          # read by today's reader; the others are read again while their footage is held
        unref = getattr(self.tc._rv(), "unrefined", lambda: set())()      # minutes with signs that have not had the second look
        windows = TD.drive_windows(self.dir)
        starts = [w[0] for w in windows]
        synced_until = TD.synced_to(self.dir, windows)
        led = TLG.Ledger(self.dir, readonly=True)            # only looked at: each day's file is parsed once and kept until it changes
        found = {}                                           # (kind, event) -> {stamp: dict(cams, bytes)}
        for day in led.days():
            PF.give_way()                                    # a page's request is answered first (lib/page_first.py)
            for key, rec in led.day(day).items():
                kind, ev, rest = key.split("|", 2)
                m = _FILE.match(rest)
                if not m or kind not in KINDS or (kind == "recent" and PG.has(m.group(1))) or (kind != "recent" and PG.has_event(kind, ev)):
                    continue
                node = found.setdefault((kind, ev), {}).setdefault(m.group(1), dict(cams=set(), bytes={}, files={}, arch={}))
                node["cams"].add(m.group(2))
                a_has = bool(rec["drives"].get("A") and not rec["drives"]["A"].get("gone"))
                for r, x in rec["drives"].items():
                    if not x.get("gone"):
                        node["bytes"][r] = node["bytes"].get(r, 0) + rec.get("size", 0)
                        node["files"][r] = node["files"].get(r, 0) + 1
                        if r != "A" and a_has:
                            node["arch"][r] = node["arch"].get(r, 0) + 1
        groups, out = {}, {k: {} for k in KINDS}
        recent = {}
        for (kind, ev), mins in found.items():
            if kind == "recent":
                recent.update(mins)
            else:
                groups[(kind, ev)] = mins
        if recent:                                           # the runs of the list: the minutes the car saved off into Saved and Sentry folders are part of the same recording
            fill = sorted(CC.utc(st) for (kind, _e), mins in found.items() if kind != "recent" for st in mins)
            every = set(recent)
            for (kind, _e), mins in found.items():
                if kind != "recent":
                    every.update(mins)
            for run in _runs(every, fill):
                own = {st: recent[st] for st in run if st in recent}
                if own:
                    groups[("recent", run[0])] = own
        self._groups = {k: sorted(v) for k, v in groups.items()}
        ignored = set()                                      # the minutes of what is parked at an ignored place (Home): left alone
        husks = []                                           # clips with nothing left: no video on any drive, nothing kept
        for (kind, cid), mins in groups.items():
            PF.give_way()
            if not any(node["bytes"] for node in mins.values()) and not any(st in stills or st in scanned or store.summary(st) is not None for st in mins) \
                    and not (kind != "recent" and (self.shots.have(kind, cid) or self.evst.peek(kind, cid).get("n"))):
                husks.append((kind, cid, mins))
                continue
            meta, st_, sg, sh = [0, 0], [0, 0], [0, 0], [0, 0]
            waiting, wait_n, snap_n, refine_n, nbytes, nfiles, narch = "", 0, 0, 0, {}, {}, {}
            parked = kind == "recent" and RC.kind(min(mins, key=CC.utc)) == "park"        # a parked section lies in no drive: its stills never wait for Tessie's drive or its snapshots
            ign = False
            if kind == "recent" and parked:
                f0 = min(mins, key=CC.utc)
                p0 = RC.pos(f0)
                ign = bool(p0) and not RC.pos_est(f0) and IGN.at(p0[0], p0[1])      # Home is never ASSUMED: a position carried over from the last known place (telemetry not read, Tessie not up to date) is a guess, and what is Home is offered for deletion
            elif kind == "sentry":
                ev0 = events.get((kind, cid)) or {}
                ign = IGN.at(ev0.get("lat"), ev0.get("lon"))           # Sentry only records parked
            edge = set()
            stub = False
            if ign:
                ignored.update(mins)
                if kind == "recent":                       # the first minute of a park that follows a drive, and the last of one that leads into a drive, hold that drive's parking movements / pulling away: they are the drive's, not Home's
                    first, last = min(mins, key=CC.utc), max(mins, key=CC.utc)
                    edge = {first, last}                  # always both: the drive before it (its footage may be a Saved clip the run cuts do not know) and the drive after it can have their last / first seconds in them
                    mv = float((app_config.get("teslacam") or {}).get("moving_kmh", 3.0))
                    edge |= {st for st in mins if isinstance(store.summary(st), dict) and store.summary(st).get("vmax", 0) >= mv}      # a minute in which the car moved is never parked footage
                    if edge:
                        self._groups[(kind, cid)] = sorted(set(mins) - edge)      # what is deleted from Home leaves them
                    stub = not (set(mins) - edge)          # nothing but the drives' own minutes is left of this park (after Delete from Home): it is no Home park any more, there is nothing to delete from it
            for st, node in mins.items():
                if st in edge:
                    continue
                for r, c in node["files"].items():
                    nfiles[r] = nfiles.get(r, 0) + c
                for r, c in node["arch"].items():
                    narch[r] = narch.get(r, 0) + c
                for r, b in node["bytes"].items():
                    nbytes[r] = nbytes.get(r, 0) + b
                sm = store.summary(st)
                vid = bool(node["bytes"])                                  # video of this minute is on a drive: a minute whose video is gone everywhere cannot be read any more, so it is not missing anything
                if kind != "sentry" and node["cams"] and (vid or sm is not None):      # a parked Sentry clip has no telemetry to read
                    meta[1] += 1
                    meta[0] += sm is not None
                if "front" in node["cams"] and (vid or st in stl):
                    st_[1] += 1
                    t = CC.utc(st)
                    if st in stl and (parked or (TD._snap_ok(windows, starts, t) and t <= synced_until)):
                        st_[0] += 1
                    elif st in stl and t > synced_until:
                        waiting = "waiting for the drive from Tessie"
                        wait_n += 1
                    elif st in stl:
                        waiting = "drive snapshots not built yet"
                        snap_n += 1
                if SS.wanted(st, sm) and (vid or st in scanned):
                    sg[1] += 1
                    sg[0] += st in fresh or (st in scanned and not vid)
                if st in unref and vid:
                    refine_n += 1
            if ign:                                          # nothing is kept from it and nothing is missing: it can only be deleted
                meta, st_, sg, waiting, wait_n, snap_n, refine_n = [0, 0], [0, 0], [0, 0], "", 0, 0, 0
            read = [st for st in mins if scanned.get(st)]
            sign_n = (rv.sign_count(read) if hasattr(rv, "sign_count") else len(rv.signs(read))) if read else 0     # the signs read in the clip (one sign seen in several stills is one)
            have = self.shots.have(kind, cid) if kind != "recent" else set()
            w = self._wanted(kind, cid, mins, events.get((kind, cid))) if nbytes and not ign else None
            if w:
                sh = [len(w[3]) - len(w[2]), len(w[3])]
            elif have:
                sh = [len(have), len(have)]
            hi = [0, 0]                                                          # the pictures around the event: one set, made or not
            if kind != "recent":
                got = self.evst.peek(kind, cid).get("n")
                hw = self._hi(kind, cid, mins, events.get((kind, cid))) if nbytes and not ign else None
                hi = [0, 1] if hw else ([1, 1] if got else [0, 0])                  # still wanted: the pictures, or (for an event that has them) its other cameras and half-second pictures
            kept = sum(still_b.get(st, 0) for st in mins if st not in edge)
            if kind != "recent":
                kept += self.shots.size(kind, cid) + self.evst.size(kind, cid)
            out[kind][cid] = dict(n=len(mins), first=min(mins), bytes=nbytes, kept=kept, files=nfiles, in_archive=narch, size=max(nbytes.values()) if nbytes else 0, meta=meta, stills=st_, signs=sg, shots=sh, window=hi, tier=self.evst.peek(kind, cid).get("tier", "") if kind != "recent" else "",
                                  shot_cams=sorted(have), ready=all(x[0] >= x[1] for x in (meta, st_, sg, sh, hi)) and refine_n == 0, waiting=waiting, wait_n=wait_n, snap_n=snap_n, refine_n=refine_n,
                                  sign_n=sign_n, todo=any(x[0] < x[1] for x in (meta, sg, sh, hi)) or st_[0] + wait_n < st_[1] or refine_n > 0, ignored=ign, stub=stub)
        IGN.set_stamps(ignored)
        if husks:                                            # what is left of a clip deleted piece by piece: its record goes too (the footage log keeps its lines)
            PG.add([st for k, _c, mins in husks if k == "recent" for st in mins], [(k, c) for k, c, _m in husks if k != "recent"])
        return dict(clips=out)

    # ---- the files of a clip on one drive -----------------------------------------------------------------------
    def files(self, kind, cid, role, led=None):
        """[(key, size, file dict)] of the clip's video on `role` (as the footage log has it)."""
        led = led or TLG.Ledger(self.dir)
        stamps = self._groups.get((kind, cid))
        if stamps is None:
            self.status(force=True)
            stamps = self._groups.get((kind, cid)) or []
        want = set(stamps)
        ev = "" if kind == "recent" else cid
        pre = "%s|%s|" % (kind, ev)
        out = []
        for day in sorted({s[:10] for s in want}):
            for key, rec in led.day(day).items():
                if not key.startswith(pre):
                    continue
                m = _FILE.match(key[len(pre):])
                x = rec["drives"].get(role)
                if m and m.group(1) in want and x is not None and not x.get("gone"):
                    out.append((key, rec.get("size", 0), dict(src=kind, ev=ev, stamp=m.group(1), cam=m.group(2))))
        return out

    def _cams_of(self, kind, cid):
        """{stamp: cameras} the footage log holds for that clip on a drive (not gone)."""
        out = {}
        led = TLG.Ledger(self.dir)
        want = set(self._groups.get((kind, cid), []))
        pre = "%s|%s|" % (kind, "" if kind == "recent" else cid)
        for day in sorted({s[:10] for s in want}):
            for key, rec in led.day(day).items():
                if key.startswith(pre):
                    m = _FILE.match(key[len(pre):])
                    if m and m.group(1) in want and any(not x.get("gone") for x in rec["drives"].values()):
                        out.setdefault(m.group(1), []).append(m.group(2))
        return out

    def _has(self, led, key, size, role):
        """True when the drive `role` holds this file, listed and the same size."""
        e = led.day(key.split("|", 2)[2][:10]).get(key)
        x = e and e["drives"].get(role)
        return bool(x and not x.get("gone") and e.get("size") == size)

    def _archive_has(self, led, key, size):
        return self._has(led, key, size, "A")

    # ---- delete / move ------------------------------------------------------------------------------------------
    def check(self, action, role, items, roots, to="A"):
        """(plan, error): plan = [(kind, id, files)] when every clip may be handled, else a sentence saying which may not. A move goes to the drive `to` (the Archive unless another is asked for)."""
        if action not in ("delete", "move"):
            return None, "Unknown action."
        if role not in roots or not roots[role]:
            return None, "That drive is not connected."
        if not writable(role):
            return None, "That drive is not one the app handles."
        if action == "move" and (role == to or not roots.get(to) or not writable(to)):
            return None, "Moving needs the Archive connected, and a clip not already on it." if to == "A" else "Moving needs the drive it goes to connected, and a different drive from the one it leaves."
        if not items:
            return None, "Nothing is selected."
        st = self.status(force=True)["clips"]
        led = TLG.Ledger(self.dir)
        plan = []
        for it in items:
            kind, cid = it.get("kind"), it.get("id")
            rec = (st.get(kind) or {}).get(cid)
            if rec is None:
                return None, "A selected clip is not in the footage log."
            fs = self.files(kind, cid, role, led)
            if not fs:
                continue
            on_archive = role != "A" and all(self._archive_has(led, k, sz) for k, sz, _ in fs)
            if action == "delete" and not (rec["ready"] or on_archive):
                return None, "The video of %s %s is not all kept yet (metadata, stills, signs), and the Archive does not hold a copy." % (kind, cid)
            plan.append((kind, cid, fs))
        if not plan:
            return None, "There is no video of these on that drive."
        if action == "move":
            need = sum(sz for _, _, fs in plan for k, sz, _f in fs if not self._has(led, k, sz, to))
            nm = "The Archive" if to == "A" else "The drive it goes to"
            try:
                free = shutil.disk_usage(roots[to]).free
            except OSError:
                return None, "%s cannot be read." % nm
            if need + 2 * 1024 ** 3 > free:
                return None, "%s has %.1f GB free; this needs %.1f GB." % (nm, free / 1024 ** 3, need / 1024 ** 3)
        return plan, ""

    FOLDER = {"saved": "SavedClips", "sentry": "SentryClips"}

    def tidy(self, roots):
        """Removes the shells earlier moves left behind: an event folder (SavedClips / SentryClips) on a connected drive with no minute video in it, whose event is kept with its video on
        another connected drive. Its files go to that drive's folder (nothing there is replaced; a file the same is just removed) and the folder is removed. Shells with no such home are
        only counted. Also removes the ._ and .DS_Store files macOS left beside the video on the drives the app writes to (for about 25 s a call: junk_left says run it again).
        dict(shells, removed, moved, differs, homeless, junk, junk_left)."""
        out = dict(shells=0, removed=0, moved=0, differs=0, homeless=0, junk=0, junk_left=False)
        t0 = time.time()
        for r, root in roots.items():
            if not root or not writable(r):
                continue
            for folder in ("RecentClips", "SavedClips", "SentryClips"):         # the ._ and .DS_Store files macOS left beside the video (metadata only, never video)
                if os.path.isdir(os.path.join(root, folder)):
                    n, done = CM.sweep_junk(os.path.join(root, folder), seconds=max(1.0, 25.0 - (time.time() - t0)))
                    out["junk"] += n
                    out["junk_left"] = out["junk_left"] or not done
            for kind, folder in self.FOLDER.items():
                try:
                    evs = sorted(os.listdir(os.path.join(root, folder)))
                except OSError:
                    continue
                for ev in evs:
                    d = os.path.join(root, folder, ev)
                    try:
                        names = os.listdir(d) if os.path.isdir(d) else None
                    except OSError:
                        continue
                    if names is None or any(CM.MINUTE.match(n) for n in names):
                        continue
                    out["shells"] += 1
                    home = None
                    for o, orot in roots.items():
                        od = os.path.join(orot, folder, ev) if orot and o != r else None
                        try:
                            if od and os.path.isdir(od) and any(CM.MINUTE.match(n) for n in os.listdir(od)):
                                home = od
                                break
                        except OSError:
                            pass
                    if not home:
                        out["homeless"] += 1
                        continue
                    res = CM.tidy_dir(d, home)
                    out["moved"] += res["moved"]
                    out["differs"] += res["differs"]
                    out["removed"] += 1 if res["removed"] else 0
        return out

    def conflicts(self, plan, role, to, roots):
        """What a move would meet on the drive it goes to: every file (a minute's video, or event.json / thumb.png / event.mp4 of a Saved or Sentry folder) that is already there, compared by name,
        size, date and time and a checksum (lib/clip_move.py). None when nothing is in the way."""
        budget = CM.Budget()
        found = []
        total = 0                                 # the files the move is about (those that exist on the source), so the prompt can say how many of them are in the way
        for kind, cid, fs in plan:
            pairs = [(TF.front_path(roots[role], f), TF.front_path(roots[to], f)) for _k, _sz, f in fs]
            if kind in self.FOLDER:
                sd, dd = os.path.join(roots[role], self.FOLDER[kind], cid), os.path.join(roots[to], self.FOLDER[kind], cid)
                pairs += [(os.path.join(sd, n), os.path.join(dd, n)) for n in CM.leftovers(sd)]
            for src, dst in pairs:
                total += os.path.isfile(src)
                if os.path.lexists(dst) and os.path.isfile(src):
                    try:
                        c = CM.compare(src, dst, budget)
                    except OSError as e:                 # a file that cannot be read is not "nothing in the way": the person is asked, never skipped in silence
                        c = dict(name=os.path.basename(src), src=dict(size=0), dst=dict(size=0), same_time=False, checked=False, identical=False, unreadable=str(e))
                    c.update(kind=kind, id=cid)
                    found.append(c)
        if not found:
            return None
        same = sum(1 for c in found if c["identical"])
        found.sort(key=lambda c: (c["identical"], c["kind"], c["id"], c["name"]))
        days = sorted({m.group(0) for c in found for m in [re.match(r"\d{4}-\d\d-\d\d", c["name"]) or re.match(r"\d{4}-\d\d-\d\d", c["id"])] if m})      # the days of the files in the way (from their names)
        mins = [c for c in found if CM.MINUTE.match(c["name"])]            # the minutes' video: the files a move counts (event.json and thumbnails go with their folder)
        return dict(minute_files=len(mins), minute_bytes=sum(c["src"]["size"] for c in mins), count=len(found), identical=same, different=len(found) - same, identical_checked=sum(1 for c in found if c["identical"] and c["checked"]), bytes=sum(c["src"]["size"] for c in found), items=found[:40],
                    total=total, clips=len({(c["kind"], c["id"]) for c in found}), all_clips=len(plan), first=days[0] if days else "", last=days[-1] if days else "")

    def start(self, action, role, items, roots, confirmed=False, to="A", conflict=None):
        """Deleting or moving needs `confirmed` (the page sends it only after its confirm bar was answered): a request without it removes nothing."""
        if action in ("delete", "move") and confirmed is not True:
            return dict(error="Not confirmed: nothing was removed.")
        if self._thread and self._thread.is_alive():
            return dict(error="Something is already being done to the drives.")
        to = to or "A"
        plan, err = self.check(action, role, items, roots, to)
        if err:
            return dict(error=err)
        unit = {(it.get("kind"), it.get("id")): str(it.get("unit") or "%s|%s" % (it.get("kind"), it.get("id"))) for it in items}      # the thumbnail each clip belongs to (the page says which)
        order = {}
        for kind, cid, _fs in plan:
            order.setdefault(unit.get((kind, cid)) or "%s|%s" % (kind, cid), len(order))
        tagged = [(order[unit.get((kind, cid)) or "%s|%s" % (kind, cid)], (k, sz, f), unit.get((kind, cid)) or "%s|%s" % (kind, cid)) for kind, cid, fs in plan for k, sz, f in fs]
        tagged.sort(key=lambda x: x[0])                                                   # one card after the other: a card's files are together in the job
        files = [x[1] for x in tagged]
        self._unit_of = {x[1][0]: x[2] for x in tagged}
        clips = [dict(kind=k, id=c) for k, c, _ in plan]
        self._choice = conflict if conflict in CM.CHOICES else None
        cf = None
        if action == "move":                      # nothing is ever replaced without being asked: files already on the destination are shown and the person chooses
            cf = self.conflicts(plan, role, to, roots)
            if cf and not self._choice and not cf.get("different") and cf.get("identical_checked") == cf.get("identical"):      # every file in the way is the same video as the one on the destination, checksums equal (a move that was cut off before the old one was removed): only the old copy goes
                self._choice = "delete"
            if cf and not self._choice:
                return dict(needs="conflict", conflicts=cf, role=role, to=to)
        read = None
        if action == "move":                      # a move moves first and then reads what its clips still lack, from where the video now is (the video is kept: only its drive changes)
            st = self.status(force=True)["clips"]
            lack = [c for c in clips if st[c["kind"]][c["id"]].get("todo")]
            if lack:
                kind_of = {}
                for it in lack:
                    for stamp in self._groups.get((it["kind"], it["id"]), []):
                        kind_of[stamp] = it["kind"]
                paths = self._paths(TLG.Ledger(self.dir), set(kind_of), roots)
                if paths and not self.tc._rv().status().get("running"):
                    read = (kind_of, paths, [(it["kind"], it["id"]) for it in lack if it["kind"] != "recent"])
        self._stop = False
        self._hard = False
        self._roots = roots
        self._mv = {os.path.basename(TF.front_path(roots[role], f)): to for _, _, f in files} if action == "move" else {}
        self._job = dict(running=True, action=action, role=role, to=to, files=len(files), done=0, bytes=sum(sz for _, sz, _ in files), bytes_done=0, freed=0, errors=[], current="",
                         clips=len(plan), t0=time.time(), reading=False, after=bool(read), step="", step_done=0, step_total=0, steps=[])
        if cf and self._choice == "skip":         # the files left where they are are not part of what is copied: the bar counts only the others
            self._job.update(skip_files=cf["minute_files"], skip_bytes=cf["minute_bytes"])
        if read:
            self._thread = threading.Thread(target=self._run_then_read, args=(read, action, role, files, roots, clips, to), daemon=True)
        else:
            self._thread = threading.Thread(target=self._run, args=(action, role, files, roots, clips, to), daemon=True)
        self._thread.start()
        return self.job()

    def sweep_purged(self, roots):
        """A clip deleted with everything leaves the list at once (clips_purged), but its video is removed only from the drives that were connected then. A drive that was away
        still holds those files, hidden from every page: when it is connected again they are removed from it, as the delete that was confirmed asked. Only video of the clips in
        clips_purged is touched (Recent minutes by name, Saved / Sentry folders by event). Returns dict(done=files removed, busy=True when a job was running and nothing was done)."""
        if self._thread and self._thread.is_alive():
            return dict(done=0, busy=True)
        stamps, events = PG.snapshot()
        if not stamps and not events:
            return dict(done=0)
        led = TLG.Ledger(self.dir)
        roles = [r for r in DR.read_roles() if roots.get(r)]
        removed, freed, touched, errors = [], 0, set(), []
        for day in led.days():
            for key, rec in list(led.day(day).items()):
                kind, ev, rest = key.split("|", 2)
                if kind not in KINDS:
                    continue
                m = _FILE.match(rest)
                if not m or not ((kind == "recent" and m.group(1) in stamps) or (kind != "recent" and (kind, ev) in events)):
                    continue
                for role in roles:
                    x = rec["drives"].get(role)
                    if x is None or x.get("gone"):
                        continue
                    src = TF.front_path(roots[role], dict(src=kind, ev=ev, stamp=m.group(1), cam=m.group(2)))
                    try:
                        os.remove(src)
                        removed.append(os.path.basename(src))
                        freed += rec.get("size", 0)
                    except FileNotFoundError:
                        pass
                    except OSError as e:
                        errors.append("%s: %s" % (os.path.basename(src), e))
                        continue
                    touched.add(led.mark(role, key, rec.get("size", 0), False, flush=False))
        if touched:
            led.flush({d for d in touched if d})
        if removed or errors:
            try:
                with open(os.path.join(self.dir, self.LOG), "a", encoding="utf-8") as fh:
                    fh.write(json.dumps(dict(t=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), action="sweep", role=",".join(roles), removed=len(removed), files=removed[:500], freed=freed, errors=errors[:20]), ensure_ascii=False) + "\n")
            except OSError:
                pass
            self._changed()
            self._settle()
        return dict(done=len(removed), freed=freed, errors=errors)

    # ---- Recent minutes -> a Saved clip --------------------------------------------------------------------------------
    SAVE_MAX = 60                                   # minutes at most in one clip made this way
    SAVE_REASON = "user_interaction_dashcam_icon_tapped"
    SAVE_REASONS = ("user_interaction_dashcam_icon_tapped", "user_interaction_dashcam_launcher_action_tapped", "user_interaction_honk", "vehicle_auto_emergency_braking")      # the reasons the car writes into a Saved clip's event.json (the two sentry_* ones are only for Sentry events)

    def save_minutes(self, stamps, roots, confirmed=False, reason=None):
        """Makes a Saved clip of Recent minutes, as the car's dashcam button does: the minutes' files are MOVED (renamed on their own drive, so no copy and no space) into
        SavedClips/<moment>/ and an event.json is written for it (the car writes one per Saved clip; this one says it was made by the app, `made_by`). All the minutes must be on
        one connected drive. The footage log is updated at once. Returns dict(ok, event, role, files, folder) or dict(error=...)."""
        if confirmed is not True:
            return dict(error="Not confirmed: nothing was moved.")
        if self._thread and self._thread.is_alive():
            return dict(error="Something is already being done to the drives.")
        reason = reason or self.SAVE_REASON
        if reason not in self.SAVE_REASONS:
            return dict(error="That is not a reason the car gives a Saved clip.")
        sts = sorted({x for x in (stamps or []) if isinstance(x, str) and _STAMP.match(x)}, key=CC.utc)
        if not sts:
            return dict(error="No minutes are selected.")
        if len(sts) > self.SAVE_MAX:
            return dict(error="At most %d minutes can be saved as one clip (%d are selected)." % (self.SAVE_MAX, len(sts)))
        led = TLG.Ledger(self.dir)
        want = set(sts)
        role = None
        found = {}
        for r in DR.read_roles():
            if not roots.get(r):
                continue
            got = {}
            for day in sorted({x[:10] for x in want}):
                for key, rec in led.day(day).items():
                    if not key.startswith("recent||"):
                        continue
                    m = _FILE.match(key[len("recent||"):])
                    x = rec["drives"].get(r)
                    if m and m.group(1) in want and x is not None and not x.get("gone"):
                        got.setdefault(m.group(1), []).append((key, rec.get("size", 0), m.group(2)))
            if set(got) == want:
                role, found = r, got
                break
        if role is None:
            return dict(error="These minutes are not all Recent video on one connected drive (a minute already in a Saved clip or a Sentry event cannot be saved again).")
        root = roots[role]
        t = datetime.datetime.strptime(sts[-1], "%Y-%m-%d_%H-%M-%S") + datetime.timedelta(seconds=30)      # the moment of the clip: in the middle of the last minute, as the car's tap is
        folder = None
        for k in range(120):
            ev = (t + datetime.timedelta(seconds=k)).strftime("%Y-%m-%d_%H-%M-%S")
            if not os.path.exists(os.path.join(root, "SavedClips", ev)):
                folder = ev
                break
        if folder is None:
            return dict(error="A Saved clip for that moment already exists.")
        dst = os.path.join(root, "SavedClips", folder)
        try:
            os.makedirs(dst)
        except OSError as e:
            return dict(error="The Saved clips folder cannot be written: %s" % e)
        lat = lon = ""
        try:
            sm = self.tc._tl("A").summary(sts[0])
            q = sm.get("p0") if isinstance(sm, dict) else None
            if q and q[0] is not None:
                lat, lon = str(round(q[0], 4)), str(round(q[1], 4))
        except Exception:
            pass
        done, touched, errors = [], set(), []
        for st in sts:
            for key, size, cam in found[st]:
                src = TF.front_path(root, dict(src="recent", ev="", stamp=st, cam=cam))
                to = os.path.join(dst, os.path.basename(src))
                try:
                    os.rename(src, to)
                except OSError as e:
                    errors.append("%s: %s" % (os.path.basename(src), e))
                    continue
                nk = "saved|%s|%s-%s" % (folder, st, cam)
                touched.add(led.mark(role, key, size, False, flush=False))
                touched.add(led.mark(role, nk, size, True, flush=False))
                done.append(to)
        if not done:
            try:
                os.rmdir(dst)
            except OSError:
                pass
            return dict(error="Nothing could be moved: %s" % (errors[0] if errors else "no files"))
        event = {"timestamp": t.strftime("%Y-%m-%dT%H:%M:%S"), "city": "", "street": "", "est_lat": lat, "est_lon": lon, "reason": reason, "camera": "0", "made_by": "Tesellate"}
        with open(os.path.join(dst, "event.json"), "w", encoding="utf-8") as fh:
            json.dump(event, fh, indent="\t", ensure_ascii=False)
        fronts = sorted(d for d in done if d.endswith("-front.mp4"))
        if fronts and shutil.which("ffmpeg"):          # thumb.png, like the car makes (from the last front clip)
            try:
                subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", "30", "-i", fronts[-1], "-frames:v", "1", "-vf", "scale=480:-2", os.path.join(dst, "thumb.png")],
                               stdin=subprocess.DEVNULL, check=False, timeout=60)
            except Exception:
                pass
        led.flush({d for d in touched if d})
        try:
            with open(os.path.join(self.dir, self.LOG), "a", encoding="utf-8") as fh:
                fh.write(json.dumps(dict(t=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), action="save", role=role, event=folder, minutes=len(sts), removed=len(done), errors=errors[:20]), ensure_ascii=False) + "\n")
        except OSError:
            pass
        self._changed()
        self._settle()
        return dict(ok=True, event=folder, role=role, files=len(done), minutes=len(sts), folder=dst, errors=errors)

    # ---- delete by kind: the video, the metadata, the stills, the event pictures, the signs ----------------------------------
    TYPES = ("video", "metadata", "stills", "pictures", "signs")

    def purge(self, items, types, roots, confirmed=False, force=False):
        """Deletes the chosen kinds of what is kept for the clips (needs `confirmed`, as every delete): "video" from every connected drive, "metadata" (speed, position, steering),
        "stills", the event "pictures", and the "signs" read. Video of a clip that is not all kept yet (and has no copy on the Archive) needs `force`, which the page sends only
        after saying what is missing; what is parked at an ignored place (Home) needs neither. Returns the job or dict(error=...)."""
        if confirmed is not True:
            return dict(error="Not confirmed: nothing was removed.")
        types = [t for t in self.TYPES if t in (types or [])]
        if not types:
            return dict(error="Nothing was chosen to delete.")
        if not items:
            return dict(error="Nothing is selected.")
        if self._thread and self._thread.is_alive():
            return dict(error="Something is already being done to the drives.")
        if "signs" in types and self.tc._rv().status().get("running"):
            return dict(error="Signs are being read for a drive: wait for it or stop it.")
        st = self.status(force=True)["clips"]
        plan = []
        for it in items:
            rec = (st.get(it.get("kind")) or {}).get(it.get("id"))
            if rec is None:
                return dict(error="A selected clip is not in the footage log.")
            plan.append((it["kind"], it["id"], rec))
        led = TLG.Ledger(self.dir)
        vfiles, unkept = {}, []
        if "video" in types:
            for kind, cid, rec in plan:
                for role in sorted(roots):
                    if not roots[role] or not writable(role):
                        continue
                    fs = self.files(kind, cid, role, led)
                    if not fs:
                        continue
                    on_archive = role != "A" and all(self._archive_has(led, k, sz) for k, sz, _ in fs)
                    if not (rec["ready"] or rec.get("ignored") or on_archive):
                        unkept.append((kind, cid))
                    vfiles.setdefault(role, []).extend(fs)
        if unkept and not force:
            return dict(error="The video of %d clip(s) is not all kept yet (metadata, stills, signs) and the Archive holds no copy." % len({u for u in unkept}), needs_force=True)
        files = [x for fs in vfiles.values() for x in fs]
        clips = [dict(kind=k, id=c) for k, c, _ in plan]
        self._stop = False
        self._roots = roots
        self._job = dict(running=True, action="purge", types=types, files=len(files), done=0, bytes=sum(sz for _, sz, _ in files), bytes_done=0, freed=0, data_freed=0, errors=[], current="",
                         clips=len(plan), t0=time.time(), step="", step_done=0, step_total=0, steps=[])
        self._thread = threading.Thread(target=self._purge, args=(plan, types, vfiles, roots, clips), daemon=True)
        self._thread.start()
        return self.job()

    def home_clips(self):
        """The clips that are parked at an ignored place (Home), as purge() takes them: [{kind, id}]. Their moving and drive-edge minutes are not in them (see _build)."""
        st = self.status(force=True)["clips"]
        return [dict(kind=k, id=c) for k in KINDS for c, rec in (st.get(k) or {}).items() if rec.get("ignored") and not rec.get("stub")]

    def purge_home(self, roots, confirmed=False):
        """Deletes everything kept of what is parked at Home (video, metadata, stills, pictures, signs) in one go. Nothing that moved is touched: a minute of a drive, with its
        parking and pulling-away minutes, is not part of a Home park. Returns the job or dict(error=...)."""
        items = self.home_clips()
        if not items:
            return dict(error="Nothing is parked at Home.")
        return self.purge(items, list(self.TYPES), roots, confirmed=confirmed, force=True)

    def _purge(self, plan, types, vfiles, roots, clips):
        j = self._job
        removed = []
        try:
            stamps = sorted({s for k, c, _r in plan for s in self._groups.get((k, c), [])})
            if "signs" in types:
                j["current"] = "signs"
                self.tc._rv().forget(stamps)
            if "metadata" in types:
                j["current"] = "metadata"
                self.tc._tl("A").forget(stamps)
            if "stills" in types:
                j["current"] = "stills"
                _n, b = self.fg.stills.remove(stamps)
                j["data_freed"] += b
            if "pictures" in types:
                j["current"] = "pictures"
                for k, c, _r in plan:
                    if k != "recent":
                        j["data_freed"] += self.shots.remove(k, c) + self.evst.remove(k, c)
            self._log("purge:" + ",".join(t for t in types if t != "video"), "", clips, removed, dict(j, freed=j["data_freed"]))
            for role in sorted(vfiles):
                if self._stop:
                    break
                self._run("delete", role, vfiles[role], roots, clips)
            if not self._stop and not j["errors"] and (("video" in types and all(rec.get("ignored") for _k, _c, rec in plan)) or all(t in types for t in self.TYPES)):     # everything deleted (or the video of what is parked at Home, nothing else is kept from it): the clip leaves the list
                PG.add([s for k, c, _r in plan if k == "recent" for s in self._groups.get((k, c), [])], [(k, c) for k, c, _r in plan if k != "recent"])
        finally:
            self._changed()
            self._settle()

    def _run_then_read(self, read, action, role, files, roots, clips, to="A"):
        """Moves first, then picks up what its clips still lack (the same steps as `process`) from where the video now is. Nothing waits on the reading: a clip that could not be read stays
        as it was and is read by the next Update; the move itself is never held up or undone by it."""
        j = self._job
        self._run(action, role, files, roots, clips, to)
        if self._stop or not read:
            return
        kind_of, _before, evs = read
        try:
            paths = self._paths(TLG.Ledger(self.dir), set(kind_of), roots)      # from the drive that holds the video now (the one it was moved to)
            if paths:
                j["reading"] = True
                self._process(kind_of, paths, evs)
        except Exception as e:
            j["errors"].append("reading after the move: %s" % e)
        finally:
            j["reading"] = False
            j["step"] = ""

    # ---- reading what is missing, for the clips asked for ---------------------------------------------------------
    def _paths(self, led, stamps, roots):
        """{stamp: {camera: path}} of the video of those minutes on the connected drives (the first drive in Archive, JOWUA, Tesla USB order that holds each file)."""
        out = {}
        days = sorted({s[:10] for s in stamps})
        for day in days:
            for key, rec in led.day(day).items():
                kind, ev, rest = key.split("|", 2)
                m = _FILE.match(rest)
                if not m or m.group(1) not in stamps or kind not in KINDS:
                    continue
                for r in DR.read_roles():
                    x = rec["drives"].get(r)
                    if x is not None and not x.get("gone") and roots.get(r):
                        out.setdefault(m.group(1), {}).setdefault(m.group(2), TF.front_path(roots[r], dict(src=kind, ev=ev, stamp=m.group(1), cam=m.group(2))))
                        break
        return out

    STEPS = ("meta", "stills", "snapshots", "pictures", "signs")

    def start_process(self, items, roots, steps=None):
        """Reads what the clips still lack from their video on the connected drives: the metadata of each minute, then its stills, then the snapshots of the drives it lies in, then its event pictures, then its signs
        (or only the steps in `steps`: "meta", "stills", "snapshots", "pictures", "signs"). A clip whose video is on no connected drive is left as it is."""
        want = set(steps) & set(self.STEPS) if steps else set(self.STEPS)
        if not want:
            return dict(error="Nothing was asked for.")
        if self._thread and self._thread.is_alive():
            return dict(error="Something is already being done to the drives.")
        rv = self.tc._rv()
        if "signs" in want and rv.status().get("running"):
            return dict(error="Signs are being read for a drive: wait for it or stop it.")
        st = self.status(force=True)["clips"]
        kind_of = {}
        for it in items:
            if it.get("id") not in (st.get(it.get("kind")) or {}):
                return dict(error="A selected clip is not in the footage log.")
            if st[it["kind"]][it["id"]].get("ignored"):          # parked at Home: nothing is made from it
                continue
            for stamp in self._groups.get((it["kind"], it["id"]), []):
                kind_of[stamp] = it["kind"]
        items = [it for it in items if not st[it["kind"]][it["id"]].get("ignored")]
        if not items:
            return dict(error="These are parked at Home: nothing is read from them.")
        paths = self._paths(TLG.Ledger(self.dir), set(kind_of), roots)
        evs = [(it["kind"], it["id"]) for it in items if it["kind"] != "recent"]
        if not paths:
            return dict(error="The video of these clips is on no connected drive.")
        self._stop = False
        self._roots = roots
        reads = sorted({self._role_of([p], roots) for cams in paths.values() for p in cams.values()} - {"?"})          # the drives this update reads video from: only their dots show it
        self._job = dict(running=True, action="process", step="", step_done=0, step_total=0, steps=[], files=0, done=0, bytes=0, bytes_done=0, freed=0, errors=[], current="",
                         clips=len(items), t0=time.time(), roles=reads)
        self._thread = threading.Thread(target=self._process, args=(kind_of, paths, evs, want), daemon=True)
        self._thread.start()
        return self.job()

    # ---- the full-size pictures of events, on their own: the Keeper's step after the stills ------------------------
    def pictures_plan(self, roots):
        """[(kind, event, stamp, second, {camera: video path})] of the Saved and Sentry events whose full-size pictures are missing and whose video is on a connected drive."""
        st = self.status()["clips"]
        events = self._events()
        wants = []
        for kind in ("saved", "sentry"):
            for cid, r in st[kind].items():
                if r["shots"][0] >= r["shots"][1] or (kind, cid) not in events:
                    continue
                mins = {s: dict(cams=set(c)) for s, c in self._cams_of(kind, cid).items()}
                w = self._wanted(kind, cid, mins, events[(kind, cid)])
                if w:
                    wants.append((kind, cid, w))
        if not wants:
            return []
        paths = self._paths(TLG.Ledger(self.dir), {w[0] for _k, _c, w in wants}, roots)
        out = []
        for kind, cid, w in wants:
            got = {c: paths[w[0]][c] for c in w[2] if w[0] in paths and c in paths[w[0]]}
            if got:
                out.append((kind, events[(kind, cid)], w[0], w[1], got))
        return out

    def windows_plan(self, roots, only=None):
        """[(kind, event, window, {clip stamp: video path of the camera})] of the Saved and Sentry events whose pictures around the moment are missing and whose video is on a connected
        drive (only those in `only`, [(kind, id)], when given)."""
        st = self.status()["clips"]
        events = self._events()
        wants = []
        for kind in ("saved", "sentry"):
            for cid, r in st[kind].items():
                if r["window"][0] >= r["window"][1] or (kind, cid) not in events or (only is not None and (kind, cid) not in only):
                    continue
                mins = {s: dict(cams=set(c)) for s, c in self._cams_of(kind, cid).items()}
                h = self._hi(kind, cid, mins, events[(kind, cid)])
                if h:
                    wants.append((kind, events[(kind, cid)], h[0], h[1]))
        if not wants:
            return []
        paths = self._paths(TLG.Ledger(self.dir), {w[0] for _k, _e, _c, win in wants for w in win}, roots)
        out = []
        for kind, ev, cam, win in wants:
            got = EV.Paths({w[0]: paths[w[0]][cam] for w in win if w[0] in paths and cam in paths[w[0]]})
            got.all = {w[0]: paths[w[0]] for w in win if w[0] in paths}
            if got:
                out.append((kind, ev, [w for w in win if w[0] in got], got))
        return out

    @staticmethod
    def _role_of(paths, roots):
        """The drive (role) a video path lies on, "?" when none of `roots` holds it."""
        for p in paths:
            for r, root in (roots or {}).items():
                if root and str(p).startswith(str(root).rstrip("/") + "/"):
                    return r
        return "?"

    def pictures_roles(self):
        """[role] for each picture the running (or last) pictures job saves, in the order it saves them."""
        return list(getattr(self, "_plan_roles", []))

    def pictures_start(self, roots):
        """Saves those pictures in the background. True when a job was started (False: nothing to save, or something else is being done to the drives)."""
        if self._thread and self._thread.is_alive():
            return False
        plan = self.pictures_plan(roots)
        wplan = self.windows_plan(roots)
        if not plan and not wplan:
            return False
        total = sum(len(x[4]) for x in plan) + len(wplan)
        self._plan_roles = [self._role_of(list(x[4].values()), roots) for x in plan] + [self._role_of(list(x[3].values()), roots) for x in wplan]      # the drive each saved picture is read from
        self._stop = False
        self._job = dict(running=True, action="pictures", step="Saving event pictures", step_done=0, step_total=total, steps=[dict(step="Saving event pictures", total=total)], files=0, done=0,
                         bytes=0, bytes_done=0, freed=0, errors=[], current="", clips=len(plan) + len(wplan), t0=time.time())
        self._thread = threading.Thread(target=self._pictures, args=(plan, wplan), daemon=True)
        self._thread.start()
        return True

    def _pictures(self, plan, wplan=()):
        j = self._job
        n = 0
        try:
            for kind, ev, stamp, sec, got in plan:
                if self._stop:
                    break
                j["current"] = ev["id"]
                n += len(self.shots.make(kind, ev, stamp, sec, got, stop=lambda: self._stop))
                j["step_done"] = n
            for kind, ev, win, got in wplan:
                if self._stop:
                    break
                j["current"] = ev["id"]
                try:
                    self.evst.make(kind, ev, win, got, stop=lambda: self._stop)
                except ST.DriveStalled:
                    raise                                       # the drive stopped answering: the run stops, as before
                except Exception as e:                          # one event that cannot be read does not stop the rest
                    if len(j["errors"]) < 20:
                        j["errors"].append("%s %s: %s: %s" % (kind, ev["id"], type(e).__name__, e))
                n += 1
                j["step_done"] = n
        except Exception as e:
            j["errors"].append("%s: %s" % (type(e).__name__, e))
        finally:
            self._changed()
            self._settle()

    def _changed(self):
        """A job changed what is on the drives (files moved or deleted) or what is kept: whoever caches a look at the drives is told."""
        if self.on_change:
            try:
                self.on_change()
            except Exception:
                pass

    def pictures_running(self):
        return bool(self._thread and self._thread.is_alive())

    def _step(self, name, total):
        self._job.update(step=name, step_done=0, step_total=total, current="", step_t0=time.time(), step_pct=None, step_eta=None)
        self._job["steps"].append(dict(step=name, total=total))

    def _process(self, kind_of, paths, evs=(), want=None):
        want = set(want) if want else set(self.STEPS)
        j = self._job
        store = self.tc._tl("A")
        stills = self.fg.stills
        stills.width, stills.quality = app_config.get("stills.width", 400), app_config.get("stills.quality", 6)
        first = lambda s: paths[s].get("front") or next(iter(paths[s].values()))      # telemetry is read from another camera when there is no front clip

        def prog(n, stamp):
            j["step_done"], j["current"] = n, stamp
        try:
            if "meta" in want:
                todo = [dict(stamp=s, path=first(s)) for s in sorted(paths, reverse=True) if kind_of[s] != "sentry" and store.summary(s) is None]
                self._step("Reading metadata", len(todo))
                if todo and not self._stop:
                    TS.read(store, todo, self.dir, stop=lambda: self._stop, progress=prog)
            if "stills" in want:
                bad = getattr(stills, "unreadable", dict)()
                todo = [dict(stamp=s, role="", path=paths[s]["front"], mark_stamp=True) for s in sorted(paths, reverse=True) if "front" in paths[s] and not stills.has(s) and "stamp|" + s not in bad]
                self._step("Making stills", len(todo))
                if todo and not self._stop:
                    ST.make_many(stills, todo, int(app_config.get("stills.workers", 3)), stop=lambda: self._stop, progress=prog, by="clips")
            if "snapshots" in want:
                import drive_snapshots as SN
                import teslacam_sync as SY
                drives = SY.snapshots_for(self.dir, set(paths))
                self._step("Building drive snapshots", len(drives))
                if drives and not self._stop:
                    roots_ = getattr(self, "_roots", None) or {}
                    front = SN.front_clips(self.tc, roots_.get("A"), roots_)         # every connected drive, not only the Archive: a minute only LaCie holds had its snapshots never built, so "1 clip to update: snapshots 1" never cleared
                    SY.run_snapshots(self.dir, drives, front, stop=lambda: self._stop, progress=lambda n, tot, st: prog(n, st), note=lambda t: None, error=j["errors"].append)
            if "pictures" in want:
                events = self._events()
                shots = []
                for kind, cid in evs:
                    mins = {st: dict(cams=set(c)) for st, c in self._cams_of(kind, cid).items()}
                    w = self._wanted(kind, cid, mins, events.get((kind, cid))) if mins else None
                    got = {c: paths[w[0]][c] for c in (w[2] if w else ()) if w[0] in paths and c in paths[w[0]]}
                    if got:
                        shots.append((kind, events[(kind, cid)], w[0], w[1], got))
                wins = [x for x in self.windows_plan(getattr(self, "_roots", None) or {}, only=set(evs))]
                self._step("Saving event pictures", sum(len(x[4]) for x in shots) + len(wins))
                n = 0
                for kind, ev, stamp, sec, got in shots:
                    if self._stop:
                        break
                    j["current"] = ev["id"]
                    n += len(self.shots.make(kind, ev, stamp, sec, got, stop=lambda: self._stop))
                    j["step_done"] = n
                for kind, ev, win, got in wins:
                    if self._stop:
                        break
                    j["current"] = ev["id"]
                    self.evst.make(kind, ev, win, got, stop=lambda: self._stop)
                    n += 1
                    j["step_done"] = n
            if "signs" in want:
                rv = self.tc._rv()
                done = rv.fresh() if hasattr(rv, "fresh") else rv.scanned()
                items = []
                for s in sorted(paths):
                    sm = store.summary(s)
                    if "front" in paths[s] and SS.wanted(s, sm) and s not in done:
                        ser = store.series(s)
                        items.append((s, paths[s]["front"], ser["v"] if ser else None))
                self._step("Reading signs", len(items))
                if items and not self._stop:
                    rv.start(items)
                    while rv.status().get("running"):
                        self._signs_yield(rv, j)
                        if self._stop:
                            rv.stop()
                        rs = rv.status()
                        j["step_done"], j["current"] = rs.get("done", 0), rs.get("current", "")
                        j["step_pct"], j["step_eta"] = rs.get("pct"), rs.get("eta_s")      # from the work done, not the minutes done
                        time.sleep(0.7)
                    rs = rv.status()
                    j["step_done"] = rs.get("done", 0)
                    if rs.get("error"):
                        j["errors"].append(rs["error"])
                if not self._stop and hasattr(rv, "refine"):          # the second look at the signs just read (and those read before it existed)
                    again = rv.unrefined()
                    items = [(s, paths[s]["front"]) for s in sorted(paths) if s in again and "front" in paths[s]]
                    self._step("Checking signs", len(items))
                    if items:
                        rv.refine(items)
                        while rv.status().get("running"):
                            self._signs_yield(rv, j)
                            if self._stop:
                                rv.stop()
                            rs = rv.status()
                            j["step_done"], j["current"] = rs.get("done", 0), rs.get("current", "")
                            j["step_pct"], j["step_eta"] = rs.get("pct"), rs.get("eta_s")
                            time.sleep(0.7)
                        rs = rv.status()
                        j["step_done"] = rs.get("done", 0)
                        if rs.get("error"):
                            j["errors"].append(rs["error"])
        except Exception as e:                      # a drive pulled out, a tool missing: say so and stop
            j["errors"].append("%s: %s" % (type(e).__name__, e))
        finally:
            self._changed()
            self._settle()

    def _new_footage(self):
        """True when a drive has appeared, or changed, since this job began: its pictures and telemetry come before more reading of signs."""
        fn = getattr(self, "roots_now", None)
        if not fn:
            return False
        try:
            now = {r: p for r, p in (fn() or {}).items() if p}
        except Exception:
            return False
        base = set(getattr(self, "_roots", None) or {})
        t0 = (self._job or {}).get("t0", time.time())
        for r, p in now.items():
            if r not in base:
                return True
            for f in ("RecentClips", "SavedClips", "SentryClips"):
                try:
                    if os.path.getmtime(os.path.join(p, f)) > t0:
                        return True
                except OSError:
                    pass
        return False

    def _signs_yield(self, rv, j):
        """Reading signs is the lowest priority: when new footage appears, stop it (every few seconds look) so the pictures and telemetry of the new footage can be made first;
        what is left of the signs is counted again and read by the next update."""
        now = time.time()
        if self._stop or now - getattr(self, "_yield_chk", 0) < 3:
            return
        self._yield_chk = now
        if self._new_footage():
            j["paused"], j["current"] = True, "new footage: signs wait"
            self._stop = True
            rv.stop()

    def moving(self, name):
        """The role of the drive the file `name` is being moved to while a Move is working on it, else "": a clip that cannot be played from where the page looked for it says it is on its way."""
        return self._mv.get(name, "")

    def job(self):
        j = dict(self._job)
        j["running"] = bool(self._thread and self._thread.is_alive())
        t0 = j.get("t0")
        with self._vlock:
            pend, vs = self._vpend.get(t0, 0), dict(self._vstats.get(t0) or {})
        if vs:                                                  # the copies checked since (in the background, after the copying): their old files are removed
            j["confirmed"] = j.get("confirmed", 0) + vs.get("confirmed", 0)
            j["freed"] = j.get("freed", 0) + vs.get("freed", 0)
            j["errors"] = list(j.get("errors", [])) + list(vs.get("errors", []))
        if pend:
            j["verifying"] = pend
            j["running"] = True
        if "action" not in j:                                  # nothing done since the app started: say what the last job removed
            h = self.history(1)
            if h:
                j["last"] = h[0]
        return j

    def stop(self):
        """A move or delete stops after the card (thumbnail) it is working on, so no card is left split between two drives; a second Stop stops at once (the file being copied is
        removed again, the video stays where it was)."""
        if self._stop:
            self._hard = True
        self._stop = True
        self._job["stopping"] = True
        return self.job()

    FLUSH_S = 3.0                 # the footage log is written at most this long after a file was moved or removed (a day's file is big: not once a file)
    JOURNAL = "clip_move_job.json"

    def _apply_marks(self, marks):
        """Writes what happened to files into the footage log: [(role, key, size, present)], read afresh, changed and written back while no other thread does the same."""
        if not marks:
            return
        with self._led_lock:
            led = TLG.Ledger(self.dir)
            touched = set()
            for role, key, size, present in marks:
                touched.add(led.mark(role, key, size, present, flush=False))
            led.flush({d for d in touched if d})

    def _journal(self, action, role, to, files):
        """Written before the first file is touched and removed when the copying has ended: a job that was cut off (the app quit, a crash, the drive pulled) leaves it, and recover() puts the
        footage log right from what is on the drives."""
        try:
            os.makedirs(self.dir, exist_ok=True)
            tmp = os.path.join(self.dir, self.JOURNAL + ".tmp")
            with open(tmp, "w", encoding="utf-8") as fh:
                json.dump(dict(t=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), action=action, role=role, to=to, files=[[k, sz, f] for k, sz, f in files]), fh, separators=(",", ":"))
            os.replace(tmp, os.path.join(self.dir, self.JOURNAL))
        except (OSError, TypeError, ValueError):
            pass

    def _journal_done(self):
        try:
            os.remove(os.path.join(self.dir, self.JOURNAL))
        except OSError:
            pass

    def recover(self, roots):
        """After a job that did not finish: for each file it was about to handle, the footage log is made to say what is really on the drives, and the half copies (.part) beside the
        destination are removed. A file is either on the old drive, on the new one, or (the copy in place, the old one not yet removed) on both: the next move sees two identical files
        and removes the old one. Waits while a drive the job used is away. Returns dict(files, parts) or None when there was nothing to put right."""
        if self._thread and self._thread.is_alive():
            return None
        path = os.path.join(self.dir, self.JOURNAL)
        try:
            with open(path, encoding="utf-8") as fh:
                jr = json.load(fh)
            action, role, to, files = jr["action"], jr["role"], jr.get("to"), jr["files"]
        except (OSError, ValueError, KeyError):
            if os.path.exists(path):
                self._journal_done()
            return None
        drives = [role] + ([to] if action == "move" and to else [])
        if not all(roots.get(r) for r in drives):
            return None
        marks, parts, seen = [], 0, set()
        for key, size, f in files:
            for r in drives:
                p = TF.front_path(roots[r], f)
                try:
                    here = os.path.isfile(p)
                    marks.append((r, key, os.path.getsize(p) if here else size, here))
                except OSError:
                    continue
                d = os.path.dirname(p)
                if r == to and d not in seen:
                    seen.add(d)
                    parts += CM.sweep_parts(d)
        self._apply_marks(marks)
        try:
            with open(os.path.join(self.dir, self.LOG), "a", encoding="utf-8") as fh:
                fh.write(json.dumps(dict(t=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), action=action, role=role, to=to, clips=[], removed=0, files=[], freed=0, errors=[], stopped=True,
                                         interrupted=True, started=jr.get("t"), checked=len(files), parts=parts), ensure_ascii=False) + "\n")
        except OSError:
            pass
        self._journal_done()
        self._changed()
        return dict(files=len(files), parts=parts)

    # ---- checking the copies a move made: in the background, after the copying, behind every page's request ------------
    def _queue_check(self, item):
        t0 = item["t0"]
        with self._vlock:
            self._vq.append(item)
            self._vpend[t0] = self._vpend.get(t0, 0) + 1
            if self._vthread is None:
                self._vthread = threading.Thread(target=self._check_loop, name="clip-check", daemon=True)
                self._vthread.start()

    def wait_checked(self, timeout=30.0):
        """Waits until the copies a move made have all been read back (tests, and a quit that wants the old drive tidy). True when nothing is left to check."""
        end = time.time() + timeout
        while time.time() < end:
            with self._vlock:
                if not self._vq and self._vthread is None:
                    return True
            time.sleep(0.02)
        return False

    def _check_loop(self):
        """Reads each copy back from the drive, a request of a page first, and compares it with the video. Equal: the old file is removed and the footage log says so. Different: the bad copy is
        removed and the video stays on the old drive. The old file is never removed before its copy has been checked, so the video is whole on at least one drive at every moment."""
        marks, last = [], time.time()
        while True:
            with self._vlock:
                item = self._vq.popleft() if self._vq else None
                if item is None:
                    self._vthread = None
            if item is None:
                self._apply_marks(marks)
                self._changed()
                return
            t0 = item["t0"]
            err, ok, unknown = None, False, False
            try:
                ok = CM.finish(item["src"], item["dst"], item["crc"], pause=lambda: PF.give_way(0.3))
                if not ok:
                    err = None
            except OSError as e:
                err = "%s: %s" % (os.path.basename(item["src"]), e)
            except Exception as e:                                                      # not expected: both copies are left as they are, the job says so and goes on (the checker never dies holding the job open)
                err, unknown = "%s: %s" % (os.path.basename(item["src"]), e), True
                oslog.get("move").error("check of %s failed: %s" % (item["src"], e))
            if err and unknown:
                pass
            elif err:
                marks.append((item["to"], item["key"], item["size"], False))               # the copy that did not match was removed
            else:
                marks.append((item["role"], item["key"], item["size"], False))               # the old file is gone
            with self._vlock:
                st = self._vstats.setdefault(t0, dict(confirmed=0, freed=0, errors=[]))
                if err:
                    st["errors"].append(err)
                else:
                    st["confirmed"] += 1
                    st["freed"] += item["size"] if ok else 0
                self._vpend[t0] = max(0, self._vpend.get(t0, 1) - 1)
                after = self._vafter.pop(t0, None) if not self._vpend[t0] else None
            if after:
                self._apply_marks(marks)
                marks, last = [], time.time()
                try:
                    self._event_dirs(*after, j=self._job if self._job.get("t0") == t0 else {"errors": []})
                except Exception as e:
                    oslog.get("move").error("event folders after a move: %s" % e)
            if time.time() - last >= self.FLUSH_S:
                self._apply_marks(marks)
                marks, last = [], time.time()

    def _event_dirs(self, role, to, clips, roots, choice, j):
        """A Saved or Sentry event is a folder: what is left in it after its minutes went (event.json, thumb.png, event.mp4) goes to the same folder on the other drive, and the folder it
        leaves is removed (no shell with a thumb.png behind). A folder that still holds a minute is left alone."""
        for c in clips:
            if c["kind"] in self.FOLDER:
                try:
                    r = CM.move_event_dir(os.path.join(roots[role], self.FOLDER[c["kind"]], c["id"]), os.path.join(roots[to], self.FOLDER[c["kind"]], c["id"]), choice)
                    j["skipped"] = j.get("skipped", 0) + r["skipped"]
                    j["dropped"] = j.get("dropped", 0) + r["dropped"]
                except OSError as e:
                    j["errors"].append("%s: %s" % (c["id"], e))

    def _run(self, action, role, files, roots, clips=(), to="A"):
        marks = []
        j = self._job
        removed = []
        flushed = time.time()
        j.setdefault("confirmed", 0)
        self._journal(action, role, to if action == "move" else None, files)
        try:
            choice = getattr(self, "_choice", None)
            unit_of, cur = getattr(self, "_unit_of", {}), None
            for key, size, f in files:
                u = unit_of.get(key)
                if self._hard or (self._stop and (cur is None or u != cur)):      # Stop: the card in hand is finished first (a second Stop does not wait)
                    break
                cur = u
                src = TF.front_path(roots[role], f)
                j["current"] = os.path.basename(src)
                try:
                    if action == "move":
                        dst = TF.front_path(roots[to], f)
                        r, crc = CM.copy_in(src, dst, choice, stop=lambda: self._hard)
                        if r == "skipped":
                            if "skip_sample" not in j:                                       # what a skip looked like (the first one), for the log and the page: why was it not moved
                                j["skip_sample"] = dict(src=src, dst=dst, src_size=os.path.getsize(src) if os.path.exists(src) else None, dst_size=os.path.getsize(dst) if os.path.exists(dst) else None, choice=choice)
                                oslog.get("move").info("skipped %s" % j["skip_sample"])
                            j["skipped"] = j.get("skipped", 0) + 1
                            j["skipped_min"] = j.get("skipped_min", 0) + 1
                            j["skipped_bytes"] = j.get("skipped_bytes", 0) + size          # left where they are: not copied, so not part of the speed
                        elif r == "dropped":                                                 # the same video was already there: only the old copy went
                            j["dropped"] = j.get("dropped", 0) + 1
                            marks.append((role, key, size, False))
                            removed.append(os.path.basename(src))
                            j["freed"] += size
                            j["confirmed"] += 1
                            j["last_confirmed"] = os.path.basename(src)
                        else:                                                                # copied: on both drives now, the old one goes when its copy has been read back
                            marks.append((to, key, os.path.getsize(dst), True))
                            removed.append(os.path.basename(src))
                            j["copied"] = j.get("copied", 0) + 1
                            j["last_copied"] = os.path.basename(src)
                            self._queue_check(dict(src=src, dst=dst, crc=crc, key=key, size=size, role=role, to=to, t0=j.get("t0")))
                        self._mv.pop(os.path.basename(src), None)
                    else:
                        os.remove(src)
                        self._mv.pop(os.path.basename(src), None)
                        removed.append(os.path.basename(src))
                        j["freed"] += size
                        j["confirmed"] += 1
                        j["last_confirmed"] = os.path.basename(src)
                        marks.append((role, key, size, False))
                except CM.Cancelled:
                    break                                           # stopped inside a copy: the half copy is gone, the video is where it was
                except FileNotFoundError:
                    self._mv.pop(os.path.basename(src), None)
                    marks.append((role, key, size, False))
                except OSError as e:
                    j["errors"].append("%s: %s" % (os.path.basename(src), e))
                j["done"] += 1
                j["bytes_done"] += size
                if time.time() - flushed >= self.FLUSH_S:
                    self._apply_marks(marks)
                    marks, flushed = [], time.time()
            if action == "move" and not self._hard:      # a Saved or Sentry event is a folder: once its copies are checked (the old minutes are gone then) what is left in it goes too
                t0 = j.get("t0")
                with self._vlock:
                    if self._vpend.get(t0, 0):
                        self._vafter[t0] = (role, to, list(clips), roots, choice)
                        later = True
                    else:
                        later = False
                if not later:
                    self._event_dirs(role, to, clips, roots, choice, j)
        finally:
            self._mv = {}
            j["stopped"] = bool(self._stop)
            j["copy_done"] = True
            self._apply_marks(marks)
            self._log(action, role, clips, removed, j)
            self._journal_done()                                    # only after the footage log says what was done
            self._changed()
            self._settle()

    # ---- the record of what was removed (kept, so it can be checked after the app was restarted) -----------------------
    LOG = "clip_delete_log.jsonl"

    def _log(self, action, role, clips, removed, j):
        """One line per delete / move job: when, what, which video files were removed from which drive, how much, and what could not be."""
        try:
            with open(os.path.join(self.dir, self.LOG), "a", encoding="utf-8") as fh:
                fh.write(json.dumps(dict(t=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), action=action, role=role, to=j.get("to"), clips=list(clips), removed=len(removed), files=removed[:500],
                                         freed=j.get("freed", 0), errors=j.get("errors", [])[:20], stopped=bool(self._stop)), ensure_ascii=False) + "\n")
        except OSError:
            pass

    def history(self, n=20):
        """The last `n` delete / move jobs, newest first."""
        lines = (SM.file(os.path.join(self.dir, self.LOG), _read_lines) or [])[-n:]      # read again only when the log grew: the page asks for the last job every second or two
        out = []
        for ln in reversed(lines):
            try:
                out.append(json.loads(ln))
            except ValueError:
                pass
        return out
