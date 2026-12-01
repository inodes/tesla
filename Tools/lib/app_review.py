"""app_review.py - read the round speed-limit signs along a drive from its front-camera video, for the Review tab of tesla_app.py.

One front clip is one minute. For each minute the car was moving in, a still is taken every `step_s` seconds, round red-ringed
signs are looked for (sign_finder.py: left of the road, plus a second look on the right for ramps) and the number is read with
tesseract; a reading that is not a plausible limit (40..130 in tens) is dropped. What was found is kept per minute under
<data>/drive_review/ (<day>.json, plus a small crop of every sign in crops/), keyed by the minute's name like the telemetry cache,
so the same clip copied to another disk is never read twice. Nothing on a drive is changed.

Readings from motion-blurred or backlit signs are sometimes wrong: every sign is kept with its crop, how many frames saw it and
how sure the reading was, so it can be judged by eye in the page.
"""
import importlib.util
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time

import clip_clock as CC

for _d in ("/opt/homebrew/bin", "/usr/local/bin"):      # an app started from the Dock does not see Homebrew's folder
    if os.path.isdir(_d) and _d not in os.environ.get("PATH", "").split(os.pathsep):
        os.environ["PATH"] = os.environ.get("PATH", "") + os.pathsep + _d

OPTS = dict(step_s=1.0,        # a still every this many seconds
            min_kmh=30.0,      # only look while the car goes at least this fast (signs matter on the road, not in a car park); end_kmh near a drive's end (sign_speed)
            min_conf=50.0,     # tesseract confidence (0-100) below which a reading is dropped
            workers=3,         # stills looked at in parallel
            merge_s=12.0,      # the same number seen again within this many seconds is the same sign
            refine_step_s=0.2, # the second look at a sign: a still this often ...
            refine_pad_s=2.0,  # ... from this long before the first still it was seen in until this long after the last
            refine_conf=85.0,  # a sign read this surely, in more than one still, with one number, is left as it is
            crop_px=640,       # the longest side of the picture kept of a sign (its best frame only: the largest ring, read most surely), cut from the full-size frame and never shrunk below that; the other frames of a sign keep only where it stood (metadata)
            frame_w=2896,
            frame_h=1876)      # the width of a front-camera picture, for a reading that did not keep it (x and r are in its pixels)
SIGN_CAMS = ("front",)      # the only camera a speed sign is read from: the front picture (its left and right edges are "the left" and "the right"). The repeaters and the back camera are never read for signs; the pillars, if ever, only as a low-priority second look
READER = 2          # which sign reader made a minute's record: 1 (none stored) tesseract, 2 the trained reader with school buses left out; a record of an older reader is read again where the footage is still held
_LOCK = threading.RLock()
_DAYFILE = re.compile(r"^\d{4}-\d\d-\d\d\.json$")      # a day's file: not the copy iCloud makes when two Macs save at once ("2026-09-16 2.json"), whose old minutes would count as never read


def requirements():
    """What reading signs needs and this machine lacks: Python modules, commands, and the lines that install them."""
    py = [m for m in ("cv2", "numpy") if importlib.util.find_spec(m) is None]
    cmd = [c for c in ("ffmpeg", "tesseract") if shutil.which(c) is None]
    hint = []
    if py:
        hint.append("%s -m pip install opencv-python-headless numpy" % sys.executable)
    if cmd:
        hint.append("brew install " + " ".join(cmd))
    return dict(py=py, cmd=cmd, hint=hint)


def secs(stamp):
    """UTC epoch of a clip's name (the car's clock turned into UTC, see clip_clock.py)."""
    return CC.utc(stamp)


class Review:
    def __init__(self, data_dir):
        self.base = os.path.join(data_dir, "drive_review")
        self.days = {}
        self.t = None
        self.stop_flag = False
        self.st = dict(running=False, done=0, total=0, current="", found=0, error="", t0=0)

    # ------------------------------------------------------------------------------------------------------ store
    def _day(self, day):
        if day not in self.days:
            try:
                with open(os.path.join(self.base, day + ".json"), encoding="utf-8") as fh:
                    self.days[day] = json.load(fh)
            except (OSError, ValueError):
                self.days[day] = {}
        return self.days[day]

    def _save(self, day):
        os.makedirs(self.base, exist_ok=True)
        p = os.path.join(self.base, day + ".json")
        with open(p + ".tmp", "w", encoding="utf-8") as fh:
            json.dump(self.days[day], fh, separators=(",", ":"))
        os.replace(p + ".tmp", p)

    def scanned(self):
        """Every minute that has been looked at, with how many signs it held: {stamp: n} (for the Drives list)."""
        out = {}
        try:
            names = os.listdir(self.base)
        except OSError:
            return out
        with _LOCK:
            for fn in names:
                if _DAYFILE.match(fn):
                    for st, r in self._day(fn[:-5]).items():
                        out[st] = len(r.get("d", []))
        return out

    def _current(self, rec):
        return isinstance(rec, dict) and rec.get("rv", 1) >= READER

    def fresh(self):
        """The minutes read by the sign reader of today: {stamp: n}. A minute in scanned() and not here was read by an older reader and is read again (where the footage is held)."""
        out = {}
        try:
            names = os.listdir(self.base)
        except OSError:
            return out
        with _LOCK:
            for fn in names:
                if _DAYFILE.match(fn):
                    for st, r in self._day(fn[:-5]).items():
                        if self._current(r):
                            out[st] = len(r.get("d", []))
        return out

    def unrefined(self):
        """The minutes with signs that have not had the second look yet (refine)."""
        out = set()
        with _LOCK:
            try:
                names = os.listdir(self.base)
            except OSError:
                return out
            for fn in names:
                if _DAYFILE.match(fn):
                    for st, r in self._day(fn[:-5]).items():
                        if not r.get("rf") and any(x.get("kind") != "school" or not x.get("tm") for x in r.get("d", [])):
                            out.add(st)
        return out

    def _drop_crops(self, st):
        try:
            for fn in os.listdir(os.path.join(self.base, "crops")):
                if fn.startswith(st + "_"):
                    os.remove(os.path.join(self.base, "crops", fn))
        except OSError:
            pass

    def forget(self, stamps):
        with _LOCK:
            days = set()
            for st in stamps:
                if self._day(st[:10]).pop(st, None) is not None:
                    days.add(st[:10])
                    try:                                        # and the pictures of its signs
                        for fn in os.listdir(os.path.join(self.base, "crops")):
                            if fn.startswith(st + "_"):
                                os.remove(os.path.join(self.base, "crops", fn))
                    except OSError:
                        pass
            for d in days:
                self._save(d)

    def sign_count(self, stamps):
        """How many signs signs() would give for these minutes (the same grouping: one text on one side seen again within merge_s is one sign), without making
        them: the look at the kept clips counts the signs of every clip, and making each (its picture, its local times) was 1.8 s of that look."""
        raw = []
        with _LOCK:
            for st in stamps:
                r = self._day(st[:10]).get(st)
                for d in (r or {}).get("d", []):
                    raw.append((secs(st) + d["s"], d["text"], d["side"]))
        raw.sort(key=lambda x: x[0])
        last, n, gap = {}, 0, OPTS["merge_s"]
        for t, text, side in raw:
            t1 = last.get((text, side))
            if t1 is None or t - t1 > gap:
                n += 1
            last[(text, side)] = t
        return n

    def signs(self, stamps, lo=None):
        """The signs seen in these minutes, one entry per sign (the same number seen in several stills within merge_s is one sign)."""
        raw = []
        with _LOCK:
            for st in stamps:
                r = self._day(st[:10]).get(st)
                for d in (r or {}).get("d", []):
                    raw.append(dict(d, t=secs(st) + d["s"], stamp=st))
        raw.sort(key=lambda d: d["t"])
        out = []
        for d in raw:
            g = next((o for o in reversed(out) if o["text"] == d["text"] and o["side"] == d["side"] and d["t"] - o["t1"] <= OPTS["merge_s"]), None)
            if g is None:
                out.append(dict(text=d["text"], side=d["side"], t0=d["t"], t1=d["t"], n=0, conf=-1, crop="", t=d["t"], kind=d.get("kind", ""), _sc=-1, _tm={}))
                g = out[-1]
            g["n"] += 1
            g["t1"] = d["t"]
            sc = 1000 + d.get("tc", 0) if d.get("tm") else d["c"] + 1.5 * min(d.get("r", 0), 120)     # a school zone sign is shown from the still its plate was read best in; any other from the biggest (closest) still it was read surely in
            if d.get("tm"):
                g["_tm"][tuple(d["tm"])] = g["_tm"].get(tuple(d["tm"]), 0) + max(1, d.get("tc", 0))
            if sc > g["_sc"]:
                g.update(conf=d["c"], crop=d.get("f", ""), t=d["t"], _sc=sc)
                if d.get("x") is not None and d.get("r"):
                    w_ = float(d.get("w") or OPTS["frame_w"])
                    h_ = float(d.get("h") or w_ * OPTS["frame_h"] / OPTS["frame_w"])
                    g["pos"] = [round(d["x"] / w_, 4), round(d["y"] / h_, 4), round(d["r"] / w_, 5), round(h_ / w_, 4)]
        for g in out:
            g["times"] = list(max(g["_tm"], key=lambda k: g["_tm"][k])) if g["_tm"] else []     # the hours most of the stills agree on
            del g["_sc"], g["_tm"]
            g["u"], g["u0"], g["u1"] = g["t"], g["t0"], g["t1"]                    # UTC epoch seconds: what the page compares and seeks with
            for k in ("t", "t0", "t1"):
                g[k] = CC.local_iso(g[k], lo)                                       # local clock text (lo = seconds ahead of UTC, else app.timezone), display only
            g["conf"] = round(g["conf"])
        return out

    def minute_signs(self, stamps, dismissed=False):
        """{clip stamp: [sign]} for the minutes read that held signs; a sign is one reading seen in several stills (same text and side within merge_s):
        dict(text, side, kind, s0, s1 (seconds into the minute), n, conf, f (the picture of it, /review/<f>), times (a school zone plate's 24-hour ranges, else []))."""
        out = {}
        with _LOCK:
            for st in stamps:
                rows = sorted(((self._day(st[:10]).get(st) or {}).get("d", [])), key=lambda d: d["s"])
                groups = []
                for d in rows:
                    g = next((o for o in reversed(groups) if o["text"] == d["text"] and o["side"] == d["side"] and d["s"] - o["s1"] <= OPTS["merge_s"]), None)
                    if g is None:
                        g = dict(text=d["text"], side=d["side"], kind=d.get("kind", ""), cam=SIGN_CAMS[0], s0=d["s"], s1=d["s"], n=0, conf=-1, f="", ob=[], _tm={}, _fx=[], _rf=[])
                        groups.append(g)
                    g["n"] += 1
                    g["s1"] = d["s"]
                    if d.get("x") is not None and d.get("r"):
                        w = float(d.get("w") or OPTS["frame_w"])
                        hh = float(d.get("h") or w * OPTS["frame_h"] / OPTS["frame_w"])
                        g["_fx"].append(d["x"] / w)
                        g["_rf"].append(d["r"] / w)
                        g["ob"].append([d["s"], round(d["x"] / w, 4), round(d["y"] / hh, 4), round(d["r"] / w, 5), round(d["c"]), d.get("f", ""), round(hh / w, 4)])      # one frame of the sign: second, where it stood (across, down, radius: fractions of the picture's width / height / width), how surely it was read, its picture if kept
                    if d.get("tm"):
                        g["_tm"][tuple(d["tm"])] = g["_tm"].get(tuple(d["tm"]), 0) + max(1, d.get("tc", 0))
                    sc = d["c"] + 1.5 * min(d.get("r", 0), 120)          # the picture shown is the biggest (closest to the sign) of those read surely: the most pixels to read it from
                    if sc > g.get("_sc", -1):
                        g.update(conf=round(d["c"]), f=d.get("f", ""), _sc=sc)
                for g in groups:
                    g.pop("_sc", None)
                    ob = g["ob"]
                    if ob:      # the best frame: the biggest ring, read most surely: where to point at the sign, and the one whose picture is shown
                        bi = max(range(len(ob)), key=lambda i: ob[i][4] + 1.5 * min(ob[i][3] * OPTS["frame_w"], 120))
                        g["bi"] = bi
                        g["bs"] = ob[bi][0]
                        if not g["f"] or ob[bi][5]:
                            g["f"] = ob[bi][5] or g["f"]
                        g["pos"] = [ob[bi][1], ob[bi][2], ob[bi][3], ob[bi][6]]      # where the sign stands in its picture (across, down, radius, height / width), as fractions: the same whatever size the picture is kept at
                    g["ob"] = [o[:5] for o in ob]
                    tm = g.pop("_tm")
                    g["times"] = list(max(tm, key=lambda k: tm[k])) if tm else []      # a school zone's hours ("08:00-09:30"), as most of its stills agree
                    fx, rf = g.pop("_fx"), g.pop("_rf")                                  # where it stood in the picture (fractions of its width: across, and its radius): how far off the car's road it was
                    g["fx"] = round(sorted(fx)[len(fx) // 2], 4) if fx else None
                    g["rf"] = round(sorted(rf)[len(rf) // 2], 5) if rf else None
                groups = self._fb().apply(st, groups, dismissed)         # the person's answers (sign_feedback.py): corrected, or taken out and listed apart
                if groups:
                    out[st] = groups
        return out

    def _fb(self):
        if self.__dict__.get("_feedback") is None:
            import sign_feedback
            self._feedback = sign_feedback.Feedback(os.path.dirname(self.base))
        return self._feedback

    # -------------------------------------------------------------------------------------------------------- job
    def status(self):
        s = dict(self.st)
        s["running"] = bool(self.t and self.t.is_alive())
        ct, cd = s.get("cost_total"), s.get("cost_done")
        if s["running"] and ct and cd is not None:          # time left from the WORK done (stills to look at), not from the minutes done: a minute with three signs costs far more than one with none
            now = time.time()
            s["pct"] = min(99, int(100 * cd / ct))
            pts = list(getattr(self, "_pace_pts", []))
            rate = 0.0
            if len(pts) >= 2 and now - pts[0][0] >= 20 and cd > pts[0][1]:
                rate = (cd - pts[0][1]) / (now - pts[0][0])           # the last minute and a half: a drive that slows down shows it, and one burst of cheap minutes does not promise the rest
            elif s.get("t0") and now - s["t0"] >= 20 and cd > 0:
                rate = cd / (now - s["t0"])
            if rate > 0:
                s["eta_s"] = int((ct - cd) / rate)
        return s

    def _tick(self, cost):
        """One more item done, worth `cost`: the figures status() works the time left out of."""
        self.st["cost_done"] = self.st.get("cost_done", 0) + cost
        pts = getattr(self, "_pace_pts", None)
        if pts is None:
            pts = self._pace_pts = []
        now = time.time()
        pts.append((now, self.st["cost_done"]))
        while len(pts) > 2 and now - pts[1][0] > 90:
            pts.pop(0)

    def start(self, items, force=False):
        """items = [(stamp, front clip path, speed per second of that minute or None)], oldest first."""
        if self.t and self.t.is_alive():
            return self.status()
        need = requirements()
        if need["py"] or need["cmd"]:
            self.st = dict(running=False, done=0, total=0, current="", found=0, error="Missing: " + ", ".join(need["py"] + need["cmd"]), t0=0)
            return self.status()
        if force:
            self.forget([i[0] for i in items])
        with _LOCK:
            todo = [i for i in items if not self._current(self._day(i[0][:10]).get(i[0]))]
        self.stop_flag = False
        self._pace_pts = []
        self.st = dict(running=True, done=0, total=len(todo), current="", found=0, error="", t0=time.time(), cost_total=sum(scan_cost(i[2]) for i in todo) or 1, cost_done=0)
        self.t = threading.Thread(target=self._run, args=(todo,), daemon=True)
        self.t.start()
        return self.status()

    def refine(self, items):
        """The second look: items = [(stamp, front clip path)] of minutes with signs. Around every sign that was seen once, or read unsurely, or read as two different numbers, the video is
        taken again every refine_step_s seconds, the number is voted on over all the stills, and the clearest pictures are kept. Done once per minute."""
        if self.t and self.t.is_alive():
            return self.status()
        need = requirements()
        if need["py"] or need["cmd"]:
            self.st = dict(running=False, done=0, total=0, current="", found=0, error="Missing: " + ", ".join(need["py"] + need["cmd"]), t0=0)
            return self.status()
        with _LOCK:
            un = self.unrefined()
            todo = [i for i in items if i[0] in un]
            costs = {i[0]: refine_cost(self._day(i[0][:10]).get(i[0]) or {}) for i in todo}
        self.stop_flag = False
        self._pace_pts = []
        self.st = dict(running=True, done=0, total=len(todo), current="", found=0, error="", t0=time.time(), cost_total=sum(costs.values()) or 1, cost_done=0)
        self._costs = costs
        self.t = threading.Thread(target=self._run_refine, args=(todo,), daemon=True)
        self.t.start()
        return self.status()

    def _run_refine(self, todo):
        """The second look at each minute, `workers` minutes at a time (it was one at a time: the video of a minute is read by ffmpeg and the stills by OpenCV, both outside Python's lock, so
        the minutes do not hold each other back). Each minute's record is put back as it finishes."""
        from concurrent.futures import ThreadPoolExecutor, FIRST_COMPLETED, wait
        try:
            w = max(1, int(OPTS.get("refine_workers") or OPTS["workers"]))
            it = iter(todo)
            running = {}
            done_n = 0
            with ThreadPoolExecutor(w) as ex:
                def fill():
                    while len(running) < w and not self.stop_flag:
                        nxt = next(it, None)
                        if nxt is None:
                            return
                        stamp, path = nxt
                        with _LOCK:
                            rec = json.loads(json.dumps(self._day(stamp[:10]).get(stamp) or {}))
                        running[ex.submit(refine_clip, path, stamp, rec, self.base)] = stamp
                fill()
                while running:
                    fin, _ = wait(list(running), return_when=FIRST_COMPLETED)
                    for f in fin:
                        stamp = running.pop(f)
                        new = f.result()
                        with _LOCK:
                            self._day(stamp[:10])[stamp] = new
                            self._save(stamp[:10])
                        done_n += 1
                        self.st["current"] = stamp
                        self.st["done"] = done_n
                        self.st["found"] += len(new.get("d", []))
                        self._tick(getattr(self, "_costs", {}).get(stamp, 1))
                    if self.stop_flag:
                        break
                    fill()
        except Exception as e:
            self.st["error"] = "%s: %s" % (type(e).__name__, e)

    def stop(self):
        self.stop_flag = True
        return self.status()

    def _run(self, todo):
        try:
            for n, (stamp, path, v) in enumerate(todo):
                if self.stop_flag:
                    break
                self.st["current"] = stamp
                rec = scan_clip(path, stamp, v, self.base)
                with _LOCK:
                    if stamp in self._day(stamp[:10]):          # a record of an older reader: its pictures go with it
                        self._drop_crops(stamp)
                    self._day(stamp[:10])[stamp] = rec
                    self._save(stamp[:10])
                self.st["done"] = n + 1
                self.st["found"] += len(rec["d"])
                self._tick(scan_cost(v))
        except Exception as e:                           # a drive pulled out, a bad file, OpenCV or tesseract missing: say so
            self.st["error"] = "%s: %s" % (type(e).__name__, e)


def _frames(path, step, tmp):
    """Stills of a clip every `step` seconds into tmp, full size; returns [(second, file)]. Needs ffmpeg. Only the clip's key frames are decoded (the car writes four a second):
    a still is then at most a quarter second off its second, and the work is a fifth of decoding every frame. A clip with fewer key frames than that (the same picture
    repeated for several stills) is taken again frame by frame."""
    def run(extra):
        for f in os.listdir(tmp):
            if f.startswith("f") and f.endswith(".jpg"):
                os.remove(os.path.join(tmp, f))
        subprocess.run(["ffmpeg", "-v", "error"] + extra + ["-i", path, "-vf", "fps=%g" % (1.0 / step), "-q:v", "2", os.path.join(tmp, "f%04d.jpg")],
                       stdin=subprocess.DEVNULL, capture_output=True, timeout=180)
        return sorted(f for f in os.listdir(tmp) if f.startswith("f") and f.endswith(".jpg"))
    fs = run(["-skip_frame", "nokey"])
    same = sum(1 for a, b in zip(fs, fs[1:]) if os.path.getsize(os.path.join(tmp, a)) == os.path.getsize(os.path.join(tmp, b)))
    if len(fs) < 2 or same > 0.25 * len(fs):
        fs = run([])
    return [(k * step, os.path.join(tmp, f)) for k, f in enumerate(fs)]


def _score(d):
    """How good a frame of a sign is to keep and to point at: read surely, and big (close to the sign: the most pixels to read it from). Used to pick the best frame of every sign."""
    return d["c"] + 1.5 * min(d.get("r", 0), 120)


def _save_crop(base, name, crop):
    """Keep the picture of a sign's best frame: as cut from the full-size frame, shrunk only when it is longer than crop_px. -> True when written."""
    import cv2
    h, w = crop.shape[:2]
    if h <= 0 or w <= 0:
        return False
    cpx = float(OPTS["crop_px"])
    if max(h, w) > cpx:
        z = cpx / max(h, w)
        crop = cv2.resize(crop, (max(1, int(w * z)), max(1, int(h * z))), interpolation=getattr(cv2, "INTER_AREA", 3))
    os.makedirs(os.path.join(base, "crops"), exist_ok=True)
    cv2.imwrite(os.path.join(base, "crops", name), crop, [cv2.IMWRITE_JPEG_QUALITY, 95])
    return True


def _save_frame(base, name, src, crop):
    """Keep the best frame of a sign as the WHOLE picture (full size: the sign's place in it is metadata, as fractions of the picture, so it does not depend on the size kept).
    src = the still the frame came from (copied as it is). Where it is gone, the crop of the sign is kept instead, under a crop's name. -> the name written, or ""."""
    if src and os.path.isfile(src):
        os.makedirs(os.path.join(base, "crops"), exist_ok=True)
        shutil.copyfile(src, os.path.join(base, "crops", name))
        return name
    alt = re.sub(r"_(r?)f(\d+\.jpg)$", r"_\1\2", name)
    return alt if _save_crop(base, alt, crop) else ""


def _is_full(f):
    """True when a kept picture is a whole frame (named ..._f01.jpg / ..._rf01.jpg), not the crop of a sign."""
    return bool(re.search(r"_r?f\d+\.jpg$", f or ""))


def _best_of_groups(found, gap):
    """The index (into found) of the best frame of every sign seen in a minute: frames of the same number on the same side within `gap` seconds are one sign."""
    groups = []
    for i in sorted(range(len(found)), key=lambda i: found[i]["s"]):
        d = found[i]
        if d.get("kind") == "school":
            groups.append([i])
            continue
        g = next((g for g in reversed(groups) if found[g[-1]].get("kind") != "school" and found[g[-1]]["text"] == d["text"] and found[g[-1]]["side"] == d["side"] and d["s"] - found[g[-1]]["s"] <= gap), None)
        if g is None:
            groups.append([i])
        else:
            g.append(i)
    return {max(g, key=lambda i: _score(found[i])) if found[g[0]].get("kind") != "school" else g[0] for g in groups} | {i for g in groups if found[g[0]].get("kind") == "school" for i in g}


def scan_cost(v):
    """How much work looking through a minute is, in stills: the seconds the car went fast enough to look at, and the few it takes to cut the video into stills."""
    n = sum(1 for x in v if x is not None and x >= OPTS["min_kmh"]) if v else 60
    return 6 + n


def refine_cost(rec):
    """How much work the second look at a minute is, in stills: one run of finer stills for each sign worth a second look, and the video of each school sign without its hours."""
    d = list(rec.get("d", []))
    step = max(0.05, float(OPTS["refine_step_s"]))
    c = 3.0
    for sp in _spans(d, float(OPTS["refine_pad_s"])):
        if _weak(d, sp[3]):
            c += 3 + (min(60.0, sp[2]) - max(0.0, sp[1])) / step
    c += sum(3 + 4 * float(OPTS["refine_pad_s"]) / step for x in d if x.get("kind") == "school" and not x.get("tm"))
    return c


def scan_clip(path, stamp, v, base):
    """Look through one minute. Returns {n: stills looked at, d: [{s, text, c, x, y, r, side, f}]}."""
    import cv2
    import sign_classes as SC
    import sign_finder as SF
    from concurrent.futures import ThreadPoolExecutor
    step = max(0.25, float(OPTS["step_s"]))
    found = []
    with tempfile.TemporaryDirectory() as tmp:
        fr = _frames(path, step, tmp)
        if v:   # only while moving fast enough
            import sign_speed as SS
            e = SS._drive_end(stamp)
            fr = [(s, f) for s, f in fr if int(s) < len(v) and v[int(s)] is not None and v[int(s)] >= SS.floor_at(stamp, s, e)]

        def one(a):
            s, f = a
            im = cv2.imread(f)
            if im is None:
                return []
            out = []
            fw = im.shape[1]
            for side, roi in (("L", SF.ROI_LEFT), ("R", SF.ROI_RIGHT)):
                for c in SF.find_signs(im, roi=roi):           # every sign that could be read, not only the best of the side: which one is for our road is decided afterwards (sign trust)
                    if c.get("ok") and c["conf"] >= OPTS["min_conf"] and c["text"]:
                        if any(o["side"] == side and o["text"] == c["text"] and abs(o["x"] - c["x"]) <= max(o["r"], c["r"]) for o in out):
                            continue         # the same sign found twice
                        out.append(dict(s=s, text=c["text"], c=round(c["conf"]), x=c["x"], y=c["y"], r=c["r"], w=fw, h=im.shape[0], side=side, crop=c["crop"], _src=f))
            for c in SC.find_school(im):    # a school zone board, and the hours on its plate when they could be read
                out.append(dict(s=s, text=c["text"], kind="school", c=c["conf"], x=c["x"], y=c["y"], r=c["r"], side=c["side"], tm=c["times"], tc=c["tconf"], **({"tsn": True} if c.get("tsnap") else {}), crop=c["crop"], _src=f))
            return out
        with ThreadPoolExecutor(max(1, int(OPTS["workers"]))) as ex:
            for lst in ex.map(one, fr):
                found += lst
        keepi = _best_of_groups(found, float(OPTS["merge_s"]))      # a picture of the best frame of each sign; every frame keeps where the sign stood
        keep = []
        for k, d in enumerate(found):
            crop, src = d.pop("crop"), d.pop("_src", None)
            if k in keepi:
                nm = "%s_%02d.jpg" % (stamp, k) if d.get("kind") == "school" else "%s_f%02d.jpg" % (stamp, k)      # a school board keeps its crop (the plate's hours are read from it); a speed sign the whole frame
                got = nm if d.get("kind") == "school" and _save_crop(base, nm, crop) else (_save_frame(base, nm, src, crop) if d.get("kind") != "school" else "")
                if got:
                    d["f"] = got
            keep.append(d)
    return dict(n=len(fr), d=keep, rv=READER)


def _spans(d, pad):
    """[[side, from, to, [indexes into d]]]: the stretches of a minute to look at again, one per sign seen (overlapping ones joined), on the side it was seen on."""
    out = []
    for side in ("L", "R"):
        for i in sorted((i for i, x in enumerate(d) if x["side"] == side and x.get("kind") != "school"), key=lambda i: d[i]["s"]):
            a, b = d[i]["s"] - pad, d[i]["s"] + pad
            if out and out[-1][0] == side and a <= out[-1][2]:
                out[-1][2] = max(out[-1][2], b)
                out[-1][3].append(i)
            else:
                out.append([side, a, b, [i]])
    return out


def _weak(d, ix):
    """A sign worth a second look: seen in one still only, read unsurely, or read as different numbers."""
    xs = [d[i] for i in ix]
    return len(xs) == 1 or max(x["c"] for x in xs) < OPTS["refine_conf"] or len({x["text"] for x in xs}) > 1


def _vote(old, new):
    """The number the stills agree on (each reading counts as sure as it was read), the earlier readings of it, and the (at most three) clearest new ones: the biggest, surest rings."""
    score = {}
    for x in list(old) + list(new):
        score[x["text"]] = score.get(x["text"], 0) + x["c"]
    win = max(sorted(score), key=lambda t: score[t])
    best = sorted((x for x in new if x["text"] == win), key=lambda x: -x["c"] * max(1, x.get("r", 1)))[:3]
    return win, [x for x in old if x["text"] == win], best


def _frames_at(path, start, dur, step, tmp):
    """Stills from `start` for `dur` seconds of a clip, every `step` seconds, full size; [(second, file)]."""
    os.makedirs(tmp, exist_ok=True)
    subprocess.run(["ffmpeg", "-v", "error", "-ss", "%.2f" % max(0.0, start), "-t", "%.2f" % dur, "-i", path, "-vf", "fps=%g" % (1.0 / step), "-q:v", "2", os.path.join(tmp, "r%04d.jpg")],
                   stdin=subprocess.DEVNULL, capture_output=True, timeout=120)
    fs = sorted(f for f in os.listdir(tmp) if f.startswith("r") and f.endswith(".jpg"))
    return [(max(0.0, start) + k * step, os.path.join(tmp, f)) for k, f in enumerate(fs)]


def _look(im, side):
    """The best reading of a round limit sign on one side of a still, or None."""
    import sign_finder as SF
    for c in SF.find_signs(im, roi=SF.ROI_LEFT if side == "L" else SF.ROI_RIGHT):
        if c.get("ok") and c["conf"] >= OPTS["min_conf"] and c["text"]:
            return c
    return None


def refine_clip(path, stamp, rec, base):
    """The second look at one minute that already has signs (see Review.refine). Returns the new record, marked done (rf). A sign read in the first pass that the finer stills
    outvote is dropped with its picture."""
    import cv2
    import sign_classes as SC
    d = list(rec.get("d", []))
    spans = [sp for sp in _spans(d, float(OPTS["refine_pad_s"])) if _weak(d, sp[3])]
    drop, add, k = set(), [], 0
    step = max(0.05, float(OPTS["refine_step_s"]))
    with tempfile.TemporaryDirectory() as tmp:
        for n, (side, a, b, ix) in enumerate(spans):
            a, b = max(0.0, a), min(60.0, b)
            new = []
            for s, f in _frames_at(path, a, b - a, step, os.path.join(tmp, str(n))):
                im = cv2.imread(f)
                c = _look(im, side) if im is not None else None
                if c:
                    new.append(dict(s=round(s, 2), text=c["text"], c=round(c["conf"]), x=c["x"], y=c["y"], r=c["r"], side=side, crop=c["crop"], _src=f, **(dict(w=im.shape[1], h=im.shape[0]) if hasattr(im, "shape") else {})))
            if not new:
                continue
            win, _keep, best = _vote([d[i] for i in ix], new)
            drop |= {i for i in ix if d[i]["text"] != win}
            for n_, x in enumerate(best):      # every clear frame keeps where the sign stood; the picture (the whole frame) is kept once, for the best of them (the frames are only here while this minute is looked at)
                crop, src = x.pop("crop"), x.pop("_src", None)
                if n_ == 0:
                    got = _save_frame(base, "%s_rf%02d.jpg" % (stamp, k), src, crop)
                    k += 1
                    if got:
                        x["f"] = got
                add.append(x)
    # school zone signs seen without their hours: the plate is only readable close up, so the video is taken again finely around them
    sz = sorted(x["s"] for x in d if x.get("kind") == "school" and not x.get("tm"))
    wins = []
    for t in sz:
        if wins and t - wins[-1][1] <= 2 * float(OPTS["refine_pad_s"]):
            wins[-1][1] = t
        else:
            wins.append([t, t])
    kz = 0
    with tempfile.TemporaryDirectory() as tmp:
        for n, (a, b) in enumerate(wins):
            a, b = max(0.0, a - float(OPTS["refine_pad_s"])), min(60.0, b + float(OPTS["refine_pad_s"]))
            got = []
            for s_, f in _frames_at(path, a, b - a, step, os.path.join(tmp, "z%d" % n)):
                im = cv2.imread(f)
                for c in (SC.find_school(im) if im is not None else []):
                    if c["times"]:
                        got.append(dict(s=round(s_, 2), text=c["text"], kind="school", c=c["conf"], x=c["x"], y=c["y"], r=c["r"], side=c["side"], tm=c["times"], tc=c["tconf"], **({"tsn": True} if c.get("tsnap") else {}), crop=c["crop"]))
            for x in sorted(got, key=lambda x: -x["tc"])[:2]:
                crop = x.pop("crop")
                if _save_crop(base, "%s_z%02d.jpg" % (stamp, kz), crop):
                    x["f"] = "%s_z%02d.jpg" % (stamp, kz)
                kz += 1
                add.append(x)
    for i in drop:
        if d[i].get("f"):
            try:
                os.remove(os.path.join(base, "crops", d[i]["f"]))
            except OSError:
                pass
    kept = sorted([x for i, x in enumerate(d) if i not in drop] + add, key=lambda x: x["s"])
    keepi = _best_of_groups(kept, float(OPTS["merge_s"]))
    for i, x in enumerate(kept):
        if i not in keepi and x.get("f"):                  # a frame that is not the best of its sign keeps no picture of its own
            try:
                os.remove(os.path.join(base, "crops", x["f"]))
            except OSError:
                pass
            x.pop("f", None)
    return dict(rec, d=kept, rf=1)
