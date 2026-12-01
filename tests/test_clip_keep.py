"""clip_keep.ClipKeep: what is kept from each clip's video, and deleting / moving the video once it is all kept."""
import json
import os
import threading
import time
import shutil
import sys
import tempfile
import unittest
from types import SimpleNamespace

HERE = os.path.dirname(os.path.abspath(__file__))
for p in ("tests", "Tools", os.path.join("Tools", "lib")):
    sys.path.insert(0, os.path.join(HERE, "..", p))
import clip_clock as CC  # noqa: E402
import clip_keep as CK  # noqa: E402
import run_cuts as RC  # noqa: E402
from lib import teslacam_scan as TS  # noqa: E402
from lib import teslacam_stills as ST  # noqa: E402
import event_shots as ES  # noqa: E402
import teslacam_deletable as TD  # noqa: E402
from lib import teslacam_ledger as TLG  # noqa: E402

LIVE = dict(first="2026-10-17T00:00:00Z", last="2026-10-17T00:00:00Z", gone=None)
S1, S2, S3 = "2026-10-16_15-40-07", "2026-10-16_15-41-07", "2026-10-16_15-42-07"


class FakeStore:
    def __init__(self, read):
        self.read = read

    def summary(self, st):
        return dict(vmax=60) if st in self.read else None


class FakeTC:
    def __init__(self, read, scanned):
        self.store, self.sc = FakeStore(read), scanned

    def _tl(self, role):
        return self.store

    def _rv(self):
        return SimpleNamespace(scanned=lambda: {s: 0 for s in self.sc}, status=lambda: dict(running=True))      # signs being read elsewhere: a move does not read first


class FakeFG:
    def __init__(self, stills):
        self.stills = SimpleNamespace(stamps=lambda: set(stills))


class Base(unittest.TestCase):
    def setUp(self):
        self.t = tempfile.mkdtemp()
        self.data = os.path.join(self.t, "data")
        import clips_purged as _PG
        _PG.set_file(os.path.join(self.t, "none_purged.json"))                # what an earlier test deleted with everything (kept in memory by the module) is not this test's
        self.addCleanup(lambda: _PG.set_file(None))
        self.roots = {r: os.path.join(self.t, r, "TeslaCam") for r in "AJ"}
        for r, root in self.roots.items():
            os.makedirs(os.path.join(root, "SavedClips", "ev1"))
        day = {}
        for st in (S1, S2):                                                      # a Saved clip of two minutes, on JOWUA only
            for cam in ("front", "back"):
                day["saved|ev1|%s-%s" % (st, cam)] = dict(size=10, drives=dict(J=dict(LIVE)))
                with open(os.path.join(self.roots["J"], "SavedClips", "ev1", "%s-%s.mp4" % (st, cam)), "wb") as f:
                    f.write(b"x" * 10)
        led = os.path.join(self.data, "teslacam_ledger")
        os.makedirs(led)
        with open(os.path.join(led, "2026-10-16.json"), "w") as f:
            json.dump(day, f)
        with open(os.path.join(led, "scans.json"), "w") as f:
            json.dump(dict(J=dict(at="x", files=4, bytes=40, ok=True)), f)
        CC.configure(self.data)
        real = TD.drive_windows
        TD.drive_windows = lambda d: [(0, 2 ** 40, True)]                        # one drive window covering everything, snapshots built
        self.addCleanup(lambda: setattr(TD, "drive_windows", real))

    def tearDown(self):
        shutil.rmtree(self.t, ignore_errors=True)

    def keep(self, read=(), stills=(), scanned=()):
        return CK.ClipKeep(self.data, FakeTC(set(read), set(scanned)), FakeFG(stills))

    def test_a_look_that_comes_out_the_same_is_reused_longer(self):
        k = self.keep()
        k._build = lambda: {"clips": {"saved": {}}}                       # nothing changes
        for want in (CK.TTL, CK.TTL * 2, CK.TTL * 4):
            k._rebuild()
            self.assertEqual(k._ttl, min(want, CK.TTL_MAX))
        for _ in range(10):
            k._rebuild()
        self.assertEqual(k._ttl, CK.TTL_MAX)
        k._build = lambda: {"clips": {"saved": {"ev1": {}}}}               # something changed: looked at often again
        k._rebuild()
        self.assertEqual(k._ttl, CK.TTL)
        k._build = lambda: {"clips": {"saved": {"ev1": {}}}}
        k._rebuild()
        k.invalidate()                                                     # new cuts: back to the short wait
        self.assertEqual(k._ttl, CK.TTL)

    def test_signs_wait_when_a_drive_appears(self):
        k = self.keep()
        k._roots = {"J": self.roots["J"]}
        k._job = dict(t0=time.time())
        k.roots_now = lambda: {"J": self.roots["J"]}
        self.assertFalse(k._new_footage())                                      # nothing new: signs go on
        k.roots_now = lambda: {"J": self.roots["J"], "A": self.roots["J"]}      # a drive appeared
        self.assertTrue(k._new_footage())
        stopped = []
        rv = SimpleNamespace(stop=lambda: stopped.append(1))
        j = {}
        k._signs_yield(rv, j)
        self.assertTrue(k._stop and stopped and j["paused"])                    # signs end; the next update makes the new pictures first

    def test_signs_wait_when_a_drive_changes(self):
        k = self.keep()
        k._roots = {"J": self.roots["J"]}
        k._job = dict(t0=time.time() - 100)
        k.roots_now = lambda: {"J": self.roots["J"]}
        os.utime(os.path.join(self.roots["J"], "SavedClips"), None)             # clips added since the job began
        self.assertTrue(k._new_footage())


class KeepTest(Base):
    def test_a_clip_with_nothing_kept_is_not_ready_and_says_what_is_missing(self):
        r = self.keep().status()["clips"]["saved"]["ev1"]
        self.assertEqual((r["n"], r["meta"], r["stills"], r["signs"], r["ready"]), (2, [0, 2], [0, 2], [0, 0], False))
        self.assertEqual(r["bytes"], {"J": 40})
        self.assertEqual(r["size"], 40)
        self.assertTrue(r["todo"])
        self.assertEqual((r["files"], r["in_archive"]), ({"J": 4}, {}))              # 2 minutes x 2 cameras on JOWUA, none in the Archive yet

    def test_files_already_in_the_archive_are_counted(self):
        led = TLG.Ledger(self.data)
        led.mark("A", "saved|ev1|%s-front" % S1, 10, True)
        r = self.keep().status()["clips"]["saved"]["ev1"]
        self.assertEqual((r["files"]["J"], r["in_archive"]), (4, {"J": 1}))

    def test_everything_kept_makes_it_ready(self):
        r = self.keep(read=[S1, S2], stills=[S1, S2], scanned=[S1, S2]).status()["clips"]["saved"]["ev1"]
        self.assertTrue(r["ready"])
        self.assertFalse(r["todo"])
        self.assertEqual(r["signs"], [2, 2])                                      # both minutes went 60 km/h: both had their signs read

    def test_a_minute_whose_video_is_gone_from_every_drive_is_not_counted_as_missing_anything(self):
        led = os.path.join(self.data, "teslacam_ledger", "2026-10-16.json")
        day = json.load(open(led))
        for cam in ("front", "back"):                                              # the second minute's video was lost, nothing was made from it
            day["saved|ev1|%s-%s" % (S2, cam)]["drives"]["J"]["gone"] = "2026-10-18T00:00:00Z"
        json.dump(day, open(led, "w"))
        r = self.keep(read=[S1], stills=[S1], scanned=[S1]).status()["clips"]["saved"]["ev1"]
        self.assertEqual((r["meta"], r["stills"], r["signs"]), ([1, 1], [1, 1], [1, 1]))
        self.assertTrue(r["ready"])

    def test_a_clip_whose_video_is_gone_still_has_the_size_of_what_was_kept(self):
        led = os.path.join(self.data, "teslacam_ledger", "2026-10-16.json")
        day = json.load(open(led))
        for k in day:
            day[k]["drives"]["J"]["gone"] = "2026-10-18T00:00:00Z"
        json.dump(day, open(led, "w"))
        fg = FakeFG([S1, S2])
        fg.stills.sizes = lambda: {S1: 300, S2: 200}
        r = CK.ClipKeep(self.data, FakeTC({S1, S2}, {S1, S2}), fg).status()["clips"]["saved"]["ev1"]
        self.assertEqual((r["size"], r["kept"]), (0, 500))
        live = self.keep(read=[S1, S2], stills=[S1, S2], scanned=[S1, S2]).status()["clips"]["saved"]["ev1"]
        self.assertEqual(live["kept"], 0)

    def test_the_first_page_after_a_start_is_answered_from_the_last_runs_look_while_this_runs_first_is_built(self):
        """11 Nov 2026: the first /api/clips/keep after a restart waited 52 s for the build (cold folders, everything else starting too)."""
        import threading
        kf = os.path.join(self.t, "cache", "clip_keep.json")
        a = CK.ClipKeep(self.data, FakeTC({S1}, {S1}), FakeFG([S1]), kept_file=kf)
        first = a.status()
        self.assertNotIn("stale", first)
        self.assertTrue(os.path.isfile(kf))
        b = CK.ClipKeep(self.data, FakeTC({S1}, {S1}), FakeFG([S1]), kept_file=kf)       # the next run of the app
        gate, real = threading.Event(), b._build
        b._build = lambda: (gate.wait(5), real())[1]                                      # its first build takes a while
        t0 = time.time()
        got = b.status()
        self.assertLess(time.time() - t0, 1.0)                                            # answered at once
        self.assertTrue(got.get("stale"))
        self.assertEqual(json.loads(json.dumps(got["clips"])), json.loads(json.dumps(first["clips"])))
        self.assertEqual(b._groups[("saved", "ev1")], a._groups[("saved", "ev1")])        # what Move, Delete and Shrink work from is there too
        gate.set()
        for _ in range(100):
            if not b._first:
                break
            time.sleep(0.05)
        self.assertNotIn("stale", b.status())                                             # this run's own look

    def test_a_look_kept_by_the_last_run_is_not_used_after_a_job_or_when_older_code_kept_it(self):
        kf = os.path.join(self.t, "cache", "clip_keep.json")
        CK.ClipKeep(self.data, FakeTC(set(), set()), FakeFG([]), kept_file=kf).status()
        c = CK.ClipKeep(self.data, FakeTC(set(), set()), FakeFG([]), kept_file=kf)
        c._settle()                                                                       # a job changed the drives before any page asked
        self.assertNotIn("stale", c.status())
        j = json.load(open(kf))
        j["v"] = -1
        json.dump(j, open(kf, "w"))
        d = CK.ClipKeep(self.data, FakeTC(set(), set()), FakeFG([]), kept_file=kf)
        self.assertNotIn("stale", d.status())                                             # built, not read from the file

    def test_signs_count_only_minutes_that_were_driven_fast_enough(self):
        r = self.keep(read=[S1, S2], stills=[S1, S2], scanned=[S1]).status()["clips"]["saved"]["ev1"]
        self.assertEqual(r["signs"], [1, 2])
        self.assertFalse(r["ready"])

    def test_delete_is_refused_until_it_is_all_kept_then_removes_only_the_video(self):
        k = self.keep(read=[S1], stills=[S1, S2])
        out = k.start("delete", "J", [dict(kind="saved", id="ev1")], self.roots, confirmed=True)
        self.assertIn("not all kept", out["error"])
        self.assertTrue(os.path.exists(os.path.join(self.roots["J"], "SavedClips", "ev1", "%s-front.mp4" % S1)))
        k = self.keep(read=[S1, S2], stills=[S1, S2], scanned=[S1, S2])
        k.start("delete", "J", [dict(kind="saved", id="ev1")], self.roots, confirmed=True)
        k._thread.join(5)
        k.wait_checked()
        self.assertEqual(os.listdir(os.path.join(self.roots["J"], "SavedClips", "ev1")), [])      # a delete removes only the video: the folder stays
        j = k.job()
        self.assertEqual((j["done"], j["freed"], j["errors"]), (4, 40, []))
        self.assertEqual(k.status(force=True)["clips"]["saved"]["ev1"]["bytes"], {})      # the log knows at once

    def test_nothing_is_removed_without_a_confirmation(self):
        k = self.keep(read=[S1, S2], stills=[S1, S2], scanned=[S1, S2])
        for act in ("delete", "move"):
            self.assertIn("Not confirmed", k.start(act, "J", [dict(kind="saved", id="ev1")], self.roots)["error"])
        self.assertEqual(len(os.listdir(os.path.join(self.roots["J"], "SavedClips", "ev1"))), 4)

    def test_what_was_removed_is_kept_in_a_log_that_outlives_the_app(self):
        k = self.keep(read=[S1, S2], stills=[S1, S2], scanned=[S1, S2])
        self.assertEqual(k.job(), dict(running=False))                              # nothing done yet, nothing logged
        k.start("delete", "J", [dict(kind="saved", id="ev1")], self.roots, confirmed=True)
        k._thread.join(5)
        k.wait_checked()
        h = k.history()
        self.assertEqual((h[0]["action"], h[0]["role"], h[0]["removed"], h[0]["freed"], h[0]["errors"]), ("delete", "J", 4, 40, []))
        self.assertEqual(sorted(h[0]["files"])[0], "%s-back.mp4" % S1)
        self.assertEqual(h[0]["clips"], [dict(kind="saved", id="ev1")])
        again = CK.ClipKeep(self.data, k.tc, k.fg)                                  # the app was restarted
        self.assertEqual(again.job()["last"]["removed"], 4)

    def test_move_copies_to_the_archive_first_and_then_removes_it_from_the_drive(self):
        k = self.keep()
        out = k.start("move", "J", [dict(kind="saved", id="ev1")], self.roots, confirmed=True)                # nothing kept yet: a move is still allowed, nothing is lost
        self.assertNotIn("error", out)
        k._thread.join(5)
        k.wait_checked()
        self.assertEqual(sorted(os.listdir(os.path.join(self.roots["A"], "SavedClips", "ev1"))), sorted(["%s-%s.mp4" % (st, c) for st in (S1, S2) for c in ("front", "back")]))
        self.assertFalse(os.path.exists(os.path.join(self.roots["J"], "SavedClips", "ev1")))      # the folder moved with its video: no shell is left
        self.assertEqual(k.status(force=True)["clips"]["saved"]["ev1"]["bytes"], {"A": 40})

    def test_a_stopped_move_leaves_every_file_whole_on_one_drive_and_the_log_agrees(self):
        """Stop in the middle: each file is on the old drive only or on the new one only, no half copy anywhere, the footage log says the same, and a later move finishes the job."""
        import clip_move as CM
        k = self.keep()
        real = CM.copy_in
        n = []

        def copy_in(src, dst, choice, stop=None):
            if n:                                                    # the second file: Stop pressed twice (a hard stop) while it is copied
                k._stop = True
                k._hard = True
            n.append(src)
            return real(src, dst, choice, stop)
        CM.copy_in = copy_in
        try:
            k.start("move", "J", [dict(kind="saved", id="ev1")], self.roots, confirmed=True)
            k._thread.join(5)
            k.wait_checked()
        finally:
            CM.copy_in = real
        j = k.job()
        self.assertTrue(j["stopped"])
        on_j = {f for f in os.listdir(os.path.join(self.roots["J"], "SavedClips", "ev1"))}
        on_a = {f for f in os.listdir(os.path.join(self.roots["A"], "SavedClips", "ev1"))} if os.path.isdir(os.path.join(self.roots["A"], "SavedClips", "ev1")) else set()
        names = {"%s-%s.mp4" % (st, c) for st in (S1, S2) for c in ("front", "back")}
        self.assertEqual(on_j | on_a, names)
        self.assertEqual(on_j & on_a, set())
        self.assertFalse([f for f in on_j | on_a if f.endswith(".part")])
        self.assertEqual(j["confirmed"], len(on_a))                    # what the bar counted as moved and checked is what is on the new drive
        led = TLG.Ledger(self.data)
        for f in on_a:
            e = led.day("2026-10-16")["saved|ev1|" + f[:-4]]["drives"]
            self.assertIsNone(e["A"]["gone"])
            self.assertTrue(e["J"]["gone"])
        self.assertFalse(os.path.exists(os.path.join(self.data, k.JOURNAL)))      # the job ended: nothing to recover
        k2 = self.keep()                                                # a new move picks up what is left
        k2.start("move", "J", [dict(kind="saved", id="ev1")], self.roots, confirmed=True)
        k2._thread.join(5)
        self.assertEqual(len(os.listdir(os.path.join(self.roots["A"], "SavedClips", "ev1"))), 4)

    def test_a_soft_stop_finishes_the_card_it_is_on_and_a_card_is_never_split(self):
        """One Stop: the card (a thumbnail with all its clips) being moved is finished, so it is whole on one drive; the next card is not started."""
        import clip_move as CM
        k = self.keep()
        real = CM.copy_in
        n = []

        def copy_in(src, dst, choice, stop=None):
            if not n:
                k._stop = True                                       # pressed while the first file is copied
            n.append(src)
            return real(src, dst, choice, stop)
        CM.copy_in = copy_in
        try:
            k.start("move", "J", [dict(kind="saved", id="ev1")], self.roots, confirmed=True)
            k._thread.join(5)
            k.wait_checked()
        finally:
            CM.copy_in = real
        names = {"%s-%s.mp4" % (st, c) for st in (S1, S2) for c in ("front", "back")}
        on_a = set(os.listdir(os.path.join(self.roots["A"], "SavedClips", "ev1")))
        self.assertEqual(on_a, names)                                   # the whole card went
        self.assertFalse(os.path.exists(os.path.join(self.roots["J"], "SavedClips", "ev1")))

    def test_a_copy_that_does_not_read_back_the_same_is_removed_and_the_original_stays(self):
        import clip_move as CM
        k = self.keep()
        real = CM.finish

        def finish(src, dst, crc, pause=None):
            return real(src, dst, "not-the-checksum", pause)             # the read-back disagrees
        CM.finish = finish
        try:
            k.start("move", "J", [dict(kind="saved", id="ev1")], self.roots, confirmed=True)
            k._thread.join(5)
            k.wait_checked()
        finally:
            CM.finish = real
        j = k.job()
        self.assertTrue(j["errors"])
        self.assertEqual(len(os.listdir(os.path.join(self.roots["J"], "SavedClips", "ev1"))), 4)      # every original is still there
        a = os.path.join(self.roots["A"], "SavedClips", "ev1")
        self.assertEqual(os.listdir(a) if os.path.isdir(a) else [], [])        # no bad copy is left

    def test_a_job_cut_off_by_a_crash_is_put_right_from_what_is_on_the_drives(self):
        k = self.keep()
        files = [("saved|ev1|%s-%s" % (S1, "front"), 10, dict(src="saved", ev="ev1", stamp=S1, cam="front"))]
        k._journal("move", "J", "A", files)                              # what a job writes first
        a = os.path.join(self.roots["A"], "SavedClips", "ev1")
        os.makedirs(a, exist_ok=True)
        os.replace(os.path.join(self.roots["J"], "SavedClips", "ev1", "%s-front.mp4" % S1), os.path.join(a, "%s-front.mp4" % S1))      # the file moved, the log not told
        open(os.path.join(a, "%s-back.mp4.part" % S1), "wb").write(b"half")
        self.assertIsNone(k.recover({"J": self.roots["J"]}))            # a drive it used is away: kept for later
        self.assertTrue(os.path.exists(os.path.join(self.data, k.JOURNAL)))
        out = k.recover(self.roots)
        self.assertEqual(out, dict(files=1, parts=1))
        e = TLG.Ledger(self.data).day("2026-10-16")["saved|ev1|%s-front" % S1]["drives"]
        self.assertTrue(e["J"]["gone"])
        self.assertIsNone(e["A"]["gone"])
        self.assertFalse(os.path.exists(os.path.join(a, "%s-back.mp4.part" % S1)))
        self.assertFalse(os.path.exists(os.path.join(self.data, k.JOURNAL)))
        self.assertTrue(k.history(1)[0]["interrupted"])

    def test_the_same_video_already_on_the_destination_is_not_a_question(self):
        """A move cut off after the copy was in place but before the old one was removed: the next move removes the old copy without asking."""
        for st in (S1, S2):
            for cam in ("front", "back"):
                self._put("A", "%s-%s.mp4" % (st, cam), b"x" * 10)
                os.utime(os.path.join(self.roots["A"], "SavedClips", "ev1", "%s-%s.mp4" % (st, cam)), (os.path.getatime(os.path.join(self.roots["J"], "SavedClips", "ev1", "%s-%s.mp4" % (st, cam))), os.path.getmtime(os.path.join(self.roots["J"], "SavedClips", "ev1", "%s-%s.mp4" % (st, cam)))))
        k, out = self._move()
        self.assertNotIn("needs", out)
        self.assertFalse(os.path.exists(os.path.join(self.roots["J"], "SavedClips", "ev1")))

    def _put(self, role, name, data, ev="ev1"):
        d = os.path.join(self.roots[role], "SavedClips", ev)
        os.makedirs(d, exist_ok=True)
        with open(os.path.join(d, name), "wb") as f:
            f.write(data)
        return os.path.join(d, name)

    def _move(self, **kw):
        k = self.keep()
        out = k.start("move", "J", [dict(kind="saved", id="ev1")], self.roots, confirmed=True, **kw)
        if "error" not in out and "needs" not in out:
            k._thread.join(5)
            k.wait_checked()
        return k, out

    def test_a_move_takes_the_whole_event_folder_and_leaves_no_shell(self):
        self._put("J", "event.json", b"{}")
        self._put("J", "thumb.png", b"png")
        self._put("J", ".DS_Store", b"x")
        self._put("J", "._junk", b"x")
        k, out = self._move()
        self.assertNotIn("error", out)
        a = os.path.join(self.roots["A"], "SavedClips", "ev1")
        self.assertTrue({"event.json", "thumb.png"} <= set(os.listdir(a)))
        self.assertNotIn(".DS_Store", os.listdir(a))
        self.assertFalse(os.path.exists(os.path.join(self.roots["J"], "SavedClips", "ev1")))

    def test_a_file_already_there_is_never_replaced_unasked(self):
        mine = self._put("A", "%s-front.mp4" % S1, b"y" * 10)                    # same size, different content
        k, out = self._move()
        self.assertEqual(out["needs"], "conflict")
        cf = out["conflicts"]
        self.assertEqual((cf["count"], cf["different"], cf["identical"]), (1, 1, 0))
        self.assertEqual(cf["items"][0]["name"], "%s-front.mp4" % S1)
        self.assertTrue(cf["items"][0]["checked"])
        self.assertFalse(cf["items"][0]["identical"])
        self.assertEqual(open(mine, "rb").read(), b"y" * 10)                       # nothing was touched
        self.assertTrue(os.path.exists(os.path.join(self.roots["J"], "SavedClips", "ev1", "%s-front.mp4" % S1)))

    def test_the_conflict_says_how_many_of_the_files_are_in_the_way_and_from_when(self):          # 20 Nov: "3,138 files are already on LaCie" read as if all the selection was there
        self._put("A", "%s-front.mp4" % S1, b"z" * 10)
        _k, out = self._move()
        cf = out["conflicts"]
        self.assertEqual((cf["count"], cf["total"], cf["clips"], cf["all_clips"]), (1, 4, 1, 1))
        self.assertEqual((cf["first"], cf["last"]), (S1[:10], S1[:10]))

    def test_the_prompt_names_the_rest_and_the_days(self):
        js = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "Tools", "lib", "app_ui", "app.js"), encoding="utf-8").read()
        self.assertIn('${n0(c.count)}${c.total?" of "+n0(c.total):""} file', js)
        self.assertIn("not on ${esc(NMD[pend.to])} yet", js)
        self.assertIn("<b>Skip these</b> moves them", js)

    def test_identical_files_are_told_from_different_ones(self):
        self._put("A", "%s-front.mp4" % S1, b"x" * 10)
        k = self.keep()
        plan, _err = k.check("move", "J", [dict(kind="saved", id="ev1")], self.roots, "A")
        cf = k.conflicts(plan, "J", "A", self.roots)
        self.assertEqual((cf["identical"], cf["different"], cf["identical_checked"]), (1, 0, 1))

    def test_a_skipping_move_counts_only_the_files_it_copies(self):          # 20 Nov: 101 GB skipped in an instant showed as "4 GB/s"
        self._put("A", "%s-front.mp4" % S1, b"x" * 10)
        k, _out = self._move(conflict="skip")
        j = k._job
        self.assertEqual((j["skip_files"], j["skip_bytes"]), (1, 10))
        self.assertEqual((j["skipped_min"], j["skipped_bytes"]), (1, 10))
        self.assertEqual(j["files"] - j["skip_files"], 3)                         # the three that are copied
        self.assertEqual(j["done"] - j["skipped_min"], 3)

    def test_without_skip_nothing_is_left_out_of_the_count(self):
        k, _out = self._move()
        self.assertEqual(k._job.get("skip_files", 0), 0)

    def test_skip_leaves_both_and_moves_the_rest(self):
        mine = self._put("A", "%s-front.mp4" % S1, b"y" * 10)
        k, out = self._move(conflict="skip")
        self.assertEqual(open(mine, "rb").read(), b"y" * 10)
        self.assertEqual(open(os.path.join(self.roots["J"], "SavedClips", "ev1", "%s-front.mp4" % S1), "rb").read(), b"x" * 10)      # still on JOWUA
        self.assertEqual(sorted(os.listdir(os.path.join(self.roots["J"], "SavedClips", "ev1"))), ["%s-front.mp4" % S1])               # the others went; the folder stays for what was skipped
        self.assertEqual(k.job()["skipped"], 1)

    def test_overwrite_replaces_the_one_there(self):
        mine = self._put("A", "%s-front.mp4" % S1, b"y" * 10)
        self._move(conflict="overwrite")
        self.assertEqual(open(mine, "rb").read(), b"x" * 10)
        self.assertFalse(os.path.exists(os.path.join(self.roots["J"], "SavedClips", "ev1")))

    def test_delete_keeps_the_one_there_and_removes_this_copy(self):
        mine = self._put("A", "%s-front.mp4" % S1, b"y" * 10)
        k, _out = self._move(conflict="delete")
        self.assertEqual(open(mine, "rb").read(), b"y" * 10)
        self.assertFalse(os.path.exists(os.path.join(self.roots["J"], "SavedClips", "ev1")))
        self.assertEqual(k.job()["dropped"], 1)

    def test_tidy_removes_the_shells_earlier_moves_left_behind(self):
        # JOWUA holds only a shell (event.json, thumb.png); the Archive has the event with its video
        self._put("A", "%s-front.mp4" % S1, b"x" * 10)
        self._put("A", "event.json", b"{}")
        for n in os.listdir(os.path.join(self.roots["J"], "SavedClips", "ev1")):
            os.remove(os.path.join(self.roots["J"], "SavedClips", "ev1", n))
        self._put("J", "event.json", b"{}")                  # the same as the Archive's: removed
        self._put("J", "thumb.png", b"png")                  # not on the Archive: moved
        self._put("J", "event.mp4", b"other")
        self._put("A", "event.mp4", b"different")            # differs: left, never replaced
        k = self.keep()
        out = k.tidy(self.roots)
        self.assertEqual((out["shells"], out["moved"], out["differs"], out["homeless"]), (1, 1, 1, 0))
        self.assertTrue(os.path.exists(os.path.join(self.roots["A"], "SavedClips", "ev1", "thumb.png")))
        self.assertEqual(open(os.path.join(self.roots["A"], "SavedClips", "ev1", "event.mp4"), "rb").read(), b"different")
        self.assertEqual(os.listdir(os.path.join(self.roots["J"], "SavedClips", "ev1")), ["event.mp4"])     # only what differs stays

    def test_tidy_removes_the_dot_underscore_files_beside_the_video(self):
        self._put("A", "%s-front.mp4" % S1, b"x" * 10)
        for r in ("A", "J"):
            d = os.path.join(self.roots[r], "SavedClips", "ev1")
            os.makedirs(d, exist_ok=True)
            for n in ("._%s-front.mp4" % S1, ".DS_Store"):
                with open(os.path.join(d, n), "wb") as f:
                    f.write(b"x")
        out = self.keep().tidy(self.roots)
        self.assertEqual(out["junk"], 4)
        self.assertFalse(out["junk_left"])
        self.assertTrue(os.path.exists(os.path.join(self.roots["A"], "SavedClips", "ev1", "%s-front.mp4" % S1)))
        self.assertFalse(any(n.startswith("._") for n in os.listdir(os.path.join(self.roots["A"], "SavedClips", "ev1"))))

    def test_a_shell_with_no_copy_of_the_video_elsewhere_is_left(self):
        for n in os.listdir(os.path.join(self.roots["J"], "SavedClips", "ev1")):
            os.remove(os.path.join(self.roots["J"], "SavedClips", "ev1", n))
        self._put("J", "thumb.png", b"png")
        out = self.keep().tidy(self.roots)
        self.assertEqual((out["shells"], out["homeless"], out["removed"]), (2, 2, 0))      # the Archive's empty ev1 folder is a shell too
        self.assertTrue(os.path.exists(os.path.join(self.roots["J"], "SavedClips", "ev1", "thumb.png")))

    def test_a_move_can_go_to_another_connected_drive_than_the_archive(self):
        dst = os.path.join(self.t, "U", "TeslaCam")                                  # e.g. the LaCie: any connected drive, not only the Archive
        os.makedirs(dst)
        roots = dict(self.roots, U=dst)
        k = self.keep()
        self.assertIn("different drive", k.start("move", "J", [dict(kind="saved", id="ev1")], roots, confirmed=True, to="J")["error"])
        out = k.start("move", "J", [dict(kind="saved", id="ev1")], roots, confirmed=True, to="U")
        self.assertNotIn("error", out)
        k._thread.join(5)
        k.wait_checked()
        self.assertEqual(sorted(os.listdir(os.path.join(dst, "SavedClips", "ev1"))), sorted(["%s-%s.mp4" % (st, c) for st in (S1, S2) for c in ("front", "back")]))
        self.assertFalse(os.path.exists(os.path.join(self.roots["J"], "SavedClips", "ev1")))      # the folder moved with its video: no shell is left
        self.assertFalse(os.path.exists(os.path.join(self.roots["A"], "SavedClips", "ev1", "%s-front.mp4" % S1)))      # not on the Archive
        self.assertEqual(k.status(force=True)["clips"]["saved"]["ev1"]["bytes"], {"U": 40})
        self.assertEqual(k.history()[0]["to"], "U")

    def test_a_copy_that_the_archive_already_holds_may_be_deleted_from_jowua_at_once(self):
        led = TLG.Ledger(self.data)
        for st in (S1, S2):
            for cam in ("front", "back"):
                led.mark("A", "saved|ev1|%s-%s" % (st, cam), 10, True)
        k = self.keep()
        out = k.start("delete", "J", [dict(kind="saved", id="ev1")], self.roots, confirmed=True)
        self.assertNotIn("error", out)
        k._thread.join(5)
        k.wait_checked()
        self.assertEqual(os.listdir(os.path.join(self.roots["J"], "SavedClips", "ev1")), [])      # a delete removes only the video: the folder stays

    def test_a_drive_that_is_not_connected_or_the_archive_itself_is_refused_for_a_move(self):
        k = self.keep()
        self.assertIn("not connected", k.start("delete", "U", [dict(kind="saved", id="ev1")], self.roots, confirmed=True)["error"])
        self.assertIn("Archive", k.start("move", "A", [dict(kind="saved", id="ev1")], self.roots, confirmed=True)["error"])


class SaveMinutesTest(Base):
    """Recent minutes become a Saved clip: files moved on their own drive, an event.json written, the footage log updated."""
    R = ["2026-10-16_16-00-07", "2026-10-16_16-01-07", "2026-10-16_16-02-07"]

    def setUp(self):
        super().setUp()
        self.rdir = os.path.join(self.roots["J"], "RecentClips")
        os.makedirs(self.rdir)
        f = os.path.join(self.data, "teslacam_ledger", "2026-10-16.json")
        day = json.load(open(f))
        for st in self.R:
            for cam in ("front", "back"):
                day["recent||%s-%s" % (st, cam)] = dict(size=7, drives=dict(J=dict(LIVE)))
                with open(os.path.join(self.rdir, "%s-%s.mp4" % (st, cam)), "wb") as fh:
                    fh.write(b"y" * 7)
        json.dump(day, open(f, "w"))

    def test_it_moves_the_minutes_into_a_new_saved_folder_with_an_event_json(self):
        k = self.keep()
        self.assertIn("Not confirmed", k.save_minutes(self.R, self.roots)["error"])
        out = k.save_minutes(self.R[:2], self.roots, confirmed=True)
        self.assertTrue(out.get("ok"), out)
        self.assertEqual((out["role"], out["files"], out["minutes"]), ("J", 4, 2))
        fold = os.path.join(self.roots["J"], "SavedClips", out["event"])
        self.assertEqual(out["event"], "2026-10-16_16-01-37")                           # the middle of the last minute
        self.assertEqual(sorted(x for x in os.listdir(fold) if x.endswith(".mp4")), sorted("%s-%s.mp4" % (st, c) for st in self.R[:2] for c in ("front", "back")))
        ev = json.load(open(os.path.join(fold, "event.json")))
        self.assertEqual((ev["timestamp"], ev["reason"], ev["camera"], ev["made_by"]), ("2026-10-16T16:01:37", "user_interaction_dashcam_icon_tapped", "0", "Tesellate"))
        self.assertEqual(sorted(os.listdir(self.rdir)), sorted("%s-%s.mp4" % (self.R[2], c) for c in ("front", "back")))      # the other minute stays Recent
        day = json.load(open(os.path.join(self.data, "teslacam_ledger", "2026-10-16.json")))
        self.assertTrue(day["recent||%s-front" % self.R[0]]["drives"]["J"]["gone"])
        self.assertIsNone(day["saved|%s|%s-front" % (out["event"], self.R[0])]["drives"]["J"]["gone"])
        self.assertEqual(k.history()[0]["action"], "save")

    def test_only_the_reasons_the_car_gives_a_saved_clip_are_written(self):
        k = self.keep()
        self.assertIn("not a reason", k.save_minutes(self.R[:1], self.roots, confirmed=True, reason="Saved by tap")["error"])
        self.assertIn("not a reason", k.save_minutes(self.R[:1], self.roots, confirmed=True, reason="sentry_aware_object_detection")["error"])      # Sentry's own
        out = k.save_minutes(self.R[:1], self.roots, confirmed=True, reason="user_interaction_honk")
        self.assertEqual(json.load(open(os.path.join(out["folder"], "event.json")))["reason"], "user_interaction_honk")

    def test_minutes_that_are_not_recent_video_on_one_drive_are_refused(self):
        k = self.keep()
        self.assertIn("not all Recent video", k.save_minutes([self.R[0], S1], self.roots, confirmed=True)["error"])      # S1 is in a Saved clip already
        self.assertIn("No minutes", k.save_minutes([], self.roots, confirmed=True)["error"])
        self.assertIn("No minutes", k.save_minutes(["../x"], self.roots, confirmed=True)["error"])
        self.assertEqual(len(os.listdir(self.rdir)), 6)


class SweepPurgedTest(SaveMinutesTest):
    """A drive that was away while its clips were deleted with everything has their video removed when it is connected again."""

    def setUp(self):
        super().setUp()
        import clips_purged as PG
        self.PG = PG
        PG.set_file(os.path.join(self.t, "purged.json"))
        self.addCleanup(lambda: PG.set_file(os.path.join(tempfile.mkdtemp(), "none.json")))

    def test_the_video_of_purged_minutes_is_removed_from_the_drive_that_comes_back_and_nothing_else(self):
        k = self.keep()
        self.assertEqual(k.sweep_purged(self.roots)["done"], 0)                           # nothing purged: nothing touched
        self.PG.add(self.R[:2])                                                           # two minutes deleted with everything while JOWUA was away
        out = k.sweep_purged(dict(self.roots))
        self.assertEqual(out["done"], 4)
        self.assertEqual(sorted(os.listdir(self.rdir)), sorted("%s-%s.mp4" % (self.R[2], c) for c in ("front", "back")))      # the third minute stays
        self.assertEqual(len(os.listdir(os.path.join(self.roots["J"], "SavedClips", "ev1"))), 4)                         # a Saved clip of the same drive is not touched
        day = json.load(open(os.path.join(self.data, "teslacam_ledger", "2026-10-16.json")))
        self.assertTrue(day["recent||%s-front" % self.R[0]]["drives"]["J"]["gone"])
        self.assertIsNone(day["recent||%s-front" % self.R[2]]["drives"]["J"]["gone"])
        self.assertEqual(k.history()[0]["action"], "sweep")
        self.assertEqual(k.sweep_purged(self.roots)["done"], 0)                           # once

    def test_a_drive_that_is_not_connected_is_left_alone(self):
        k = self.keep()
        self.PG.add(self.R[:1])
        self.assertEqual(k.sweep_purged({"A": self.roots["A"]})["done"], 0)
        self.assertEqual(len(os.listdir(self.rdir)), 6)


class Store2:
    """A telemetry store that can be filled: summary() is None until put()."""
    def __init__(self, vmax=60):
        self.d, self.vmax = {}, vmax

    def put(self, st):
        self.d[st] = dict(vmax=self.vmax)

    def summary(self, st):
        return self.d.get(st)

    def series(self, st):
        return dict(v=[self.vmax] * 60) if st in self.d else None


class Rv:
    def __init__(self):
        self.done, self.started, self.run = {}, None, False

    def scanned(self):
        return dict(self.done)

    def status(self):
        return dict(running=self.run, done=len(self.started or []), current="", error="")

    def start(self, items):
        self.started = items
        self.done.update({i[0]: 0 for i in items})

    def stop(self):
        pass


class ProcBase(Base):
    def setUp(self):
        super().setUp()
        self.store, self.rv, self.stills = Store2(), Rv(), set()
        self.calls = []
        tc = SimpleNamespace(_tl=lambda r: self.store, _rv=lambda: self.rv)
        st = SimpleNamespace(stamps=lambda: set(self.stills), has=lambda s: s in self.stills, width=0, quality=0)
        import teslacam_deletable as TD
        self._dw = TD.drive_windows
        TD.drive_windows = lambda d: [(0, 2 ** 40, True)]
        self.addCleanup(lambda: setattr(TD, "drive_windows", self._dw))
        self.k = CK.ClipKeep(self.data, tc, SimpleNamespace(stills=st))
        self._read, self._make = TS.read, ST.make_many

        def read(store, todo, data_dir=None, stop=None, progress=None, limit=None):
            self.calls.append(("read", [x["stamp"] for x in todo], [os.path.basename(x["path"]) for x in todo], [x["path"] for x in todo]))
            for n, x in enumerate(todo, 1):
                store.put(x["stamp"])
                progress(n, x["stamp"])

        def make(stills, todo, workers=3, stop=None, progress=None, limit=None, by="command"):
            self.calls.append(("stills", [x["stamp"] for x in todo], by))
            for n, x in enumerate(todo, 1):
                self.stills.add(x["stamp"])
                progress(n, x["stamp"])
        TS.read, ST.make_many = read, make
        self.addCleanup(lambda: (setattr(TS, "read", self._read), setattr(ST, "make_many", self._make)))


class ProcessTest(ProcBase):
    def test_a_move_moves_first_and_then_reads_what_is_left_from_where_the_video_now_is(self):
        out = self.k.start("move", "J", [dict(kind="saved", id="ev1")], self.roots, confirmed=True)
        self.assertNotIn("error", out)
        self.assertFalse(out["reading"])                                                # not held up by reading: it moves first
        self.k._thread.join(5)
        self.k.wait_checked()
        j = self.k.job()
        self.assertEqual([c[0] for c in self.calls], ["read", "stills"])
        self.assertTrue(all(p.startswith(self.roots["A"]) for p in self.calls[0][3]))   # read from the Archive, where the video is now: JOWUA no longer has it
        self.assertEqual(j["errors"], [])
        self.assertFalse(os.path.exists(os.path.join(self.roots["J"], "SavedClips", "ev1")))      # the folder moved with its video: no shell is left
        self.assertTrue(os.path.exists(os.path.join(self.roots["A"], "SavedClips", "ev1", "%s-front.mp4" % S1)))

    def test_a_clip_on_its_way_says_where_it_is_going(self):
        seen = []
        self.k._run_then_read = lambda *a: seen.append(dict(self.k._mv))
        self.k.start("move", "J", [dict(kind="saved", id="ev1")], self.roots, confirmed=True)
        self.k._thread.join(5)
        self.k.wait_checked()
        self.assertEqual(seen[0].get("%s-front.mp4" % S1), "A")
        self.assertEqual(self.k.moving("%s-front.mp4" % S1), "A")
        self.assertEqual(self.k.moving("nothing.mp4"), "")

    def test_after_a_move_nothing_is_on_its_way(self):
        self.k.start("move", "J", [dict(kind="saved", id="ev1")], self.roots, confirmed=True)
        self.k._thread.join(5)
        self.k.wait_checked()
        self.assertEqual(self.k.moving("%s-front.mp4" % S1), "")

    def test_a_move_is_not_held_up_or_undone_by_what_could_not_be_read(self):
        def bad(store, todo, data_dir=None, stop=None, progress=None, limit=None):
            raise OSError("drive pulled out")
        TS.read = bad
        self.k.start("move", "J", [dict(kind="saved", id="ev1")], self.roots, confirmed=True)
        self.k._thread.join(5)
        self.k.wait_checked()
        self.assertTrue(any("drive pulled out" in e for e in self.k.job()["errors"]))          # said, and the next Update reads it again
        self.assertFalse(os.path.exists(os.path.join(self.roots["J"], "SavedClips", "ev1")))      # the folder moved with its video: no shell is left    # but the video was moved
        self.assertTrue(os.path.exists(os.path.join(self.roots["A"], "SavedClips", "ev1", "%s-front.mp4" % S1)))

    def test_it_reads_the_metadata_then_the_stills_then_the_signs_of_the_selected_clip_and_nothing_else(self):
        out = self.k.start_process([dict(kind="saved", id="ev1")], self.roots)
        self.assertNotIn("error", out)
        self.k._thread.join(5)
        self.k.wait_checked()
        j = self.k.job()
        self.assertEqual([x["step"] for x in j["steps"]], ["Reading metadata", "Making stills", "Building drive snapshots", "Saving event pictures", "Reading signs"])
        self.assertEqual([c[0] for c in self.calls], ["read", "stills"])
        self.assertEqual(self.calls[0][1], [S2, S1])                                   # newest first
        self.assertEqual(self.calls[0][2], ["%s-front.mp4" % S2, "%s-front.mp4" % S1])
        self.assertEqual(sorted(i[0] for i in self.rv.started), [S1, S2])
        self.assertEqual(j["errors"], [])
        self.assertTrue(self.k.status(force=True)["clips"]["saved"]["ev1"]["ready"])

    def test_an_update_names_only_the_drives_it_reads_from(self):
        out = self.k.start_process([dict(kind="saved", id="ev1")], self.roots)
        self.assertNotIn("error", out)
        self.k._thread.join(5)
        self.assertEqual(self.k.job()["roles"], ["J"])          # the video is on J only: the other connected drives are not busy

    def test_what_is_already_kept_is_not_read_again(self):
        self.store.put(S1)
        self.stills.add(S1)
        self.rv.done[S1] = 0
        self.k.start_process([dict(kind="saved", id="ev1")], self.roots)
        self.k._thread.join(5)
        self.k.wait_checked()
        self.assertEqual(self.calls[0][1], [S2])
        self.assertEqual(self.calls[1][1], [S2])
        self.assertEqual([i[0] for i in self.rv.started], [S2])

    def test_a_single_step_may_be_run_on_its_own(self):
        self.rv.run = True                                                              # sign scanner busy elsewhere: stills alone still run
        out = self.k.start_process([dict(kind="saved", id="ev1")], self.roots, steps=["stills"])
        self.assertNotIn("error", out)
        self.k._thread.join(5)
        self.k.wait_checked()
        self.assertEqual([x["step"] for x in self.k.job()["steps"]], ["Making stills"])
        self.assertEqual([c[0] for c in self.calls], ["stills"])
        self.assertIsNone(self.rv.started)

    def test_it_is_refused_while_something_else_is_done_to_the_drives_or_there_is_no_video_to_read(self):
        self.rv.run = True
        self.assertIn("Signs are being read", self.k.start_process([dict(kind="saved", id="ev1")], self.roots)["error"])
        self.rv.run = False
        self.assertIn("no connected drive", self.k.start_process([dict(kind="saved", id="ev1")], dict(A=self.roots["A"]))["error"])
        self.assertIn("not in the footage log", self.k.start_process([dict(kind="saved", id="nope")], self.roots)["error"])

    def test_a_failing_tool_is_reported_and_the_job_ends(self):
        def bad(*a, **k):
            raise OSError("drive gone")
        TS.read = bad
        self.k.start_process([dict(kind="saved", id="ev1")], self.roots)
        self.k._thread.join(5)
        self.k.wait_checked()
        self.assertFalse(self.k.job()["running"])
        self.assertIn("drive gone", self.k.job()["errors"][0])


class EventShotsTest(ProcBase):
    """A horn (Saved) or a Sentry event keeps full-size pictures of its moment; the video may not be deleted before they exist."""
    def setUp(self):
        super().setUp()
        self.ffmpeg = []

        def run(cmd, timeout=0):
            self.ffmpeg.append(cmd)
            if "%03d" in cmd[-1]:                                   # a run of pictures: one a second for -t seconds
                for i in range(int(cmd[cmd.index("-t") + 1])):
                    with open(cmd[-1] % i, "wb") as f:
                        f.write(b"jpeg")
                return 0
            with open(cmd[-1], "wb") as f:
                f.write(b"jpeg")
            return 0
        self._run = ST.run_ffmpeg
        ST.run_ffmpeg = run
        self.addCleanup(lambda: setattr(ST, "run_ffmpeg", self._run))

    def index(self, reason, cam="0"):
        with open(os.path.join(self.data, "teslacam_index_J_saved.json"), "w") as f:
            json.dump({"ev1": dict(id="ev1", ts="2026-10-16T15:41:37", reason=reason, cam=cam)}, f)

    def kept(self):
        self.store.put(S1)
        self.store.put(S2)
        self.stills.update({S1, S2})
        self.rv.done.update({S1: 0, S2: 0})

    def test_the_moment_is_the_second_inside_the_clip_that_holds_the_event(self):
        self.assertEqual(ES.moment(dict(ts="2026-10-16T15:41:37"), [S1, S2, S3]), (S2, 30))
        self.assertEqual(ES.moment(dict(ts="2026-10-16T15:40:00"), [S1, S2]), None)

    def test_which_cameras_a_horn_and_a_sentry_event_want(self):
        self.assertEqual(ES.cams_for("saved", dict(reason="user_interaction_honk", cam="0")), list(ES.CAMS))
        self.assertEqual(ES.cams_for("saved", dict(reason="user_interaction_dashcam_icon_tapped")), [])
        self.assertEqual(ES.cams_for("sentry", dict(reason="sentry_aware_object_detection", cam="5")), ["left_repeater"])
        self.assertEqual(ES.cams_for("sentry", dict(reason="sentry_accelerometer", cam="")), list(ES.CAMS))

    def test_the_pictures_are_saved_on_their_own_for_the_keeper_and_only_where_they_are_missing(self):
        self.index("user_interaction_honk")
        self.kept()
        k = self.k
        self.assertEqual(len(k.pictures_plan(self.roots)), 1)
        self.assertTrue(k.pictures_start(self.roots))
        k._thread.join(5)
        k.wait_checked()
        j = k.job()
        self.assertEqual((j["action"], j["step_done"], j["step_total"], j["errors"]), ("pictures", 3, 3, []))                  # two cameras of the moment and the seconds around it
        self.assertEqual(k.shots.have("saved", "ev1"), {"front", "back"})
        self.assertTrue(k.evst.info("saved", "ev1")["n"])
        self.assertEqual(k.pictures_plan(self.roots), [])
        self.assertFalse(k.pictures_start(self.roots))                                 # nothing left to save: no job

    def test_a_horn_is_not_ready_until_its_pictures_are_kept_and_then_the_video_may_go(self):
        self.index("user_interaction_honk")
        self.kept()
        k = self.k
        r = k.status(force=True)["clips"]["saved"]["ev1"]
        self.assertEqual(r["shots"], [0, 2])                                          # front and back exist in this fixture, so those two
        self.assertFalse(r["ready"])
        self.assertIn("not all kept", k.start("delete", "J", [dict(kind="saved", id="ev1")], self.roots, confirmed=True)["error"])
        k.start_process([dict(kind="saved", id="ev1")], self.roots)
        k._thread.join(5)
        k.wait_checked()
        self.assertEqual(k.job()["errors"], [])
        self.assertEqual(sorted(k.shots.have("saved", "ev1")), ["back", "front"])
        self.assertEqual(self.ffmpeg[0][self.ffmpeg[0].index("-ss") + 1], "30")
        self.assertIn("%s-front.mp4" % S2, self.ffmpeg[0][self.ffmpeg[0].index("-i") + 1])
        r = k.status(force=True)["clips"]["saved"]["ev1"]
        self.assertEqual((r["shots"], r["window"], r["ready"], r["shot_cams"]), ([2, 2], [1, 1], True, ["back", "front"]))

    def test_an_event_that_asks_for_no_camera_pictures_still_wants_the_seconds_around_it(self):
        self.index("user_interaction_dashcam_icon_tapped")
        self.kept()
        r = self.k.status(force=True)["clips"]["saved"]["ev1"]
        self.assertEqual((r["shots"], r["window"], r["ready"]), ([0, 0], [0, 1], False))
        self.k.start_process([dict(kind="saved", id="ev1")], self.roots)
        self.k._thread.join(5)
        self.k.wait_checked()
        r = self.k.status(force=True)["clips"]["saved"]["ev1"]
        self.assertEqual((r["window"], r["ready"], r["tier"]), ([1, 1], True, "high"))

    def test_pictures_already_kept_are_not_cut_again(self):
        self.index("user_interaction_honk")
        self.kept()
        self.k.start_process([dict(kind="saved", id="ev1")], self.roots)
        self.k._thread.join(5)
        self.k.wait_checked()
        n = len(self.ffmpeg)
        self.k.start_process([dict(kind="saved", id="ev1")], self.roots)
        self.k._thread.join(5)
        self.k.wait_checked()
        self.assertEqual(len(self.ffmpeg), n)


class StepClockTest(ProcBase):
    def test_a_step_records_when_it_started_so_the_page_can_say_how_long_is_left(self):
        before = time.time()
        self.k._job["steps"] = []
        self.k._step("Reading signs", 230)
        j = self.k.job()
        self.assertEqual((j["step"], j["step_done"], j["step_total"]), ("Reading signs", 0, 230))
        self.assertGreaterEqual(j["step_t0"], before)
        self.assertLessEqual(j["step_t0"], time.time())


class ParkedStillsTest(Base):
    def _recent(self):
        f = os.path.join(self.data, "teslacam_ledger", "2026-10-16.json")
        day = json.load(open(f))
        for st in (S1, S2):
            day["recent||%s-front" % st] = dict(size=10, drives=dict(J=dict(LIVE)))
        json.dump(day, open(f, "w"))

    def test_stills_of_a_parked_section_do_not_wait_for_a_drive_from_tessie(self):
        self._recent()
        TD.drive_windows = lambda d: [(0, 5, True)]                              # the last drive Tessie gave ended long before these minutes
        old = RC._S
        self.addCleanup(lambda: setattr(RC, "_S", old))
        RC._S = {}
        r = self.keep(read=[S1, S2], stills=[S1, S2]).status()["clips"]["recent"][S1]
        self.assertEqual((r["stills"], r["wait_n"]), ([0, 2], 2))     # driving or unread: held until the drive arrives
        RC._S = {S1: ["park", None, None, False]}
        r = self.keep(read=[S1, S2], stills=[S1, S2]).status()["clips"]["recent"][S1]
        self.assertEqual((r["stills"], r["wait_n"]), ([2, 2], 0))                       # parked: the stills count as done


    def test_stills_do_not_wait_once_a_sync_ran_after_the_minutes(self):
        self._recent()
        TD.drive_windows = lambda d: [(0, 5, True)]
        old = RC._S
        self.addCleanup(lambda: setattr(RC, "_S", old))
        RC._S = {}
        with open(os.path.join(self.data, "tessie_sync_state.json"), "w") as f:
            json.dump(dict(at=CC.utc(S2) + 3600), f)                            # Tessie was synced an hour after the clip: no drive of it is still to come
        r = self.keep(read=[S1, S2], stills=[S1, S2]).status()["clips"]["recent"][S1]
        self.assertEqual((r["stills"], r["wait_n"]), ([2, 2], 0))
        with open(os.path.join(self.data, "tessie_sync_state.json"), "w") as f:
            json.dump(dict(at=CC.utc(S2) + 60), f)                              # a minute later: the drive may not be published yet
        r = self.keep(read=[S1, S2], stills=[S1, S2]).status()["clips"]["recent"][S1]
        self.assertEqual(r["wait_n"], 2)


class PurgeFakeTC(FakeTC):
    def __init__(self, read, scanned):
        super().__init__(read, scanned)
        self.forgot = {"meta": [], "signs": []}
        self.store.forget = lambda stamps: self.forgot["meta"].extend(stamps)
        self._r = SimpleNamespace(scanned=lambda: {s: 0 for s in self.sc}, status=lambda: dict(running=False), forget=lambda stamps: self.forgot["signs"].extend(stamps),
                                  signs=lambda stamps: [], unrefined=lambda: set())

    def _rv(self):
        return self._r


class PurgeTest(Base):
    def setUp(self):
        super().setUp()
        self.stills = ST.Stills(self.data)
        for st in (S1, S2):
            os.makedirs(os.path.dirname(self.stills.path(st)), exist_ok=True)
            with open(self.stills.path(st), "wb") as f:
                f.write(b"z" * 7)
        self.fg = SimpleNamespace(stills=self.stills)
        self.fg.stills.stamps = self.stills.stamps

    def keeper(self, read=(), scanned=()):
        return CK.ClipKeep(self.data, PurgeTest.tc(read, scanned), self.fg)

    @staticmethod
    def tc(read, scanned):
        return PurgeFakeTC(set(read), set(scanned))

    def wait(self, k):
        for _ in range(200):
            if not k.job().get("running"):
                break
            time.sleep(0.02)
        return k.job()

    def test_chosen_kinds_only_are_deleted(self):
        k = self.keeper(read=[S1, S2], scanned=[S1, S2])
        out = k.purge([dict(kind="saved", id="ev1")], ["stills", "metadata"], self.roots, confirmed=True)
        self.assertNotIn("error", out)
        j = self.wait(k)
        self.assertEqual(sorted(k.tc.forgot["meta"]), [S1, S2])
        self.assertEqual(k.tc.forgot["signs"], [])
        self.assertFalse(self.stills.has(S1) or self.stills.has(S2))
        self.assertEqual(j["data_freed"], 14)
        self.assertTrue(os.path.isfile(os.path.join(self.roots["J"], "SavedClips", "ev1", "%s-front.mp4" % S1)))      # the video stays

    def test_nothing_is_deleted_without_a_confirmation(self):
        k = self.keeper()
        self.assertIn("Not confirmed", k.purge([dict(kind="saved", id="ev1")], ["stills"], self.roots)["error"])
        self.assertTrue(self.stills.has(S1))

    def test_video_that_is_not_all_kept_needs_force(self):
        k = self.keeper()
        out = k.purge([dict(kind="saved", id="ev1")], ["video"], self.roots, confirmed=True)
        self.assertTrue(out.get("needs_force"))
        self.assertTrue(os.path.isfile(os.path.join(self.roots["J"], "SavedClips", "ev1", "%s-front.mp4" % S1)))
        out = k.purge([dict(kind="saved", id="ev1")], ["video"], self.roots, confirmed=True, force=True)
        self.assertNotIn("error", out)
        self.wait(k)
        self.assertFalse(os.path.exists(os.path.join(self.roots["J"], "SavedClips", "ev1", "%s-front.mp4" % S1)))


    def test_a_clip_deleted_with_everything_leaves_the_list(self):
        import clips_purged as PG
        PG.set_file(os.path.join(self.data, "teslacam_purged.json"))
        self.addCleanup(lambda: PG.set_file(None))
        k = self.keeper()
        self.assertIn("ev1", k.status(force=True)["clips"]["saved"])
        k.purge([dict(kind="saved", id="ev1")], list(k.TYPES), self.roots, confirmed=True, force=True)
        self.wait(k)
        self.assertTrue(PG.has_event("saved", "ev1"))

    def test_a_clip_whose_video_went_first_and_whose_rest_is_deleted_later_leaves_the_list_too(self):
        import clips_purged as PG
        PG.set_file(os.path.join(self.data, "teslacam_purged.json"))
        self.addCleanup(lambda: PG.set_file(None))
        k = self.keeper()
        k.purge([dict(kind="saved", id="ev1")], ["video"], self.roots, confirmed=True, force=True)       # the video on its own, as Delete from JOWUA does
        self.wait(k)
        self.assertFalse(PG.has_event("saved", "ev1"))                                                 # still has its stills and metadata: it stays
        self.assertIn("ev1", k.status(force=True)["clips"]["saved"])
        k.purge([dict(kind="saved", id="ev1")], ["metadata", "stills", "pictures", "signs"], self.roots, confirmed=True, force=True)
        self.wait(k)
        self.assertTrue(PG.has_event("saved", "ev1"))
        self.assertNotIn("ev1", k.status(force=True)["clips"]["saved"])

    def test_a_clip_with_nothing_left_at_all_is_dropped_from_the_list_when_it_is_next_looked_at(self):
        import clips_purged as PG
        PG.set_file(os.path.join(self.data, "teslacam_purged.json"))
        self.addCleanup(lambda: PG.set_file(None))
        k = self.keeper()
        k.purge([dict(kind="saved", id="ev1")], ["video", "stills"], self.roots, confirmed=True, force=True)      # video and stills gone, no metadata or signs were ever read
        self.wait(k)
        self.assertTrue(PG.has_event("saved", "ev1"))
        self.assertNotIn("ev1", k.status(force=True)["clips"]["saved"])
        PG.set_file(os.path.join(self.data, "teslacam_purged.json"))              # kept across a restart
        self.assertTrue(PG.has_event("saved", "ev1"))

    def test_deleting_some_kinds_keeps_the_clip_listed(self):
        import clips_purged as PG
        PG.set_file(os.path.join(self.data, "teslacam_purged.json"))
        self.addCleanup(lambda: PG.set_file(None))
        k = self.keeper()
        k.purge([dict(kind="saved", id="ev1")], ["stills", "metadata", "signs", "pictures"], self.roots, confirmed=True)
        self.wait(k)
        self.assertIn("ev1", k.status(force=True)["clips"]["saved"])

    def test_everything_at_home_is_deleted_without_force(self):
        real = CK.IGN.at
        CK.IGN.at = lambda lat, lon: True                                        # every Sentry event is at Home
        self.addCleanup(lambda: setattr(CK.IGN, "at", real))
        led = os.path.join(self.data, "teslacam_ledger", "2026-10-16.json")
        with open(led) as f:
            day = json.load(f)
        with open(led, "w") as f:
            json.dump({k.replace("saved|ev1", "sentry|ev1"): v for k, v in day.items()}, f)
        os.rename(os.path.join(self.roots["J"], "SavedClips"), os.path.join(self.roots["J"], "SentryClips"))
        k = self.keeper()
        k._events = lambda: {("sentry", "ev1"): dict(id="ev1", lat=-33.8, lon=151.1)}
        r = k.status(force=True)["clips"]["sentry"]["ev1"]
        self.assertTrue(r["ignored"])
        self.assertEqual((r["meta"], r["stills"], r["signs"], r["ready"], r["todo"]), ([0, 0], [0, 0], [0, 0], True, False))
        self.assertTrue(CK.IGN.has(S1))
        out = k.purge([dict(kind="sentry", id="ev1")], list(k.TYPES), self.roots, confirmed=True)
        self.assertNotIn("error", out)
        self.wait(k)
        self.assertFalse(os.path.exists(os.path.join(self.roots["J"], "SentryClips", "ev1", "%s-front.mp4" % S1)))
        self.assertFalse(self.stills.has(S1))


class StaleStatusTest(Base):
    def test_an_old_answer_is_returned_at_once_and_rebuilt_behind(self):
        k = self.keep()
        first = k.status()
        calls = []
        real = k._build
        k._build = lambda: (calls.append(1), real())[1]
        k._cache = (time.time() - 60, first)                                    # older than the time an answer is reused
        self.assertIs(k.status(), first)                                        # no waiting for the build
        for _ in range(100):
            if k._cache[0] > time.time() - 5 and not k._building:
                break
            time.sleep(0.05)
        self.assertEqual(len(calls), 1)
        self.assertIsNot(k.status(), first)                                     # the rebuilt one
        k._cache = None
        self.assertIsNot(k.status(), first)                                     # after a job the caller waits for a fresh one


    def test_a_build_that_began_before_a_change_is_not_kept(self):
        k = self.keep()
        real = k._build
        calls = []

        def slow():
            calls.append(1)
            res = real()
            if len(calls) == 1:
                k.invalidate()                                                  # a delete finished while this build was reading
            return res
        k._build = slow
        k.status(force=True)
        self.assertEqual(len(calls), 2)                                         # it was built again, so what is kept is not the state before the change

    def test_requests_that_arrive_together_share_one_build(self):
        k = self.keep()
        calls = []
        real = k._build

        def slow():
            calls.append(1)
            time.sleep(0.3)
            return real()
        k._build = slow
        out = []
        ts = [threading.Thread(target=lambda: out.append(k.status())) for _ in range(4)]
        for t in ts:
            t.start()
        for t in ts:
            t.join()
        self.assertEqual(len(calls), 1)                                         # not one 12 s read of the drive per request
        self.assertTrue(all(o is out[0] for o in out))

    def test_a_job_builds_again_before_it_ends_so_the_next_look_waits_for_nothing(self):
        k = self.keep()
        first = k.status()
        k._settle()
        calls = []
        real = k._build
        k._build = lambda: (calls.append(1), real())[1]
        self.assertIsNot(k.status(), first)                                     # built again, not the old look
        self.assertEqual(calls, [])                                             # and found ready

    def test_a_change_of_cuts_keeps_the_old_look_for_the_page_while_it_is_built_again(self):
        k = self.keep()
        first = k.status()
        k.invalidate()
        self.assertIs(k.status(), first)                                        # answered at once
        for _ in range(100):
            if not k._building:
                break
            time.sleep(0.05)
        self.assertIsNot(k.status(), first)


if __name__ == "__main__":
    unittest.main()
