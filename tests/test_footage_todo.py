"""footage_todo.Todo and drive_eject.eject."""
import json
import os
import sys
import tempfile
import threading
import time
import unittest
from types import SimpleNamespace

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "Tools", "lib"))
import drive_eject as DE  # noqa: E402
import footage_todo as FT  # noqa: E402
from lib import teslacam_ledger as TLG  # noqa: E402


class FakeTC:
    def __init__(self):
        self.calls = 0

    def _tl(self, role):
        return SimpleNamespace(stamps=lambda: {"a", "b"}, summary=lambda st: dict(vmax=50) if st.endswith("16-12-14") else dict(vmax=2) if st.endswith("16-13-14") else None)

    def _rv(self):
        return SimpleNamespace(base=os.path.join(tempfile.mkdtemp(), "drive_review"), scanned=lambda: self.scanned, unrefined=lambda: self.unrefined)

    scanned, unrefined = {}, set()

    def scan_report(self, roots):
        self.calls += 1
        return dict(drives=[dict(role=r, to_read=3) for r in roots])


class FakeFG:
    stills = SimpleNamespace(stamps=lambda: {"a"})

    def stills_report(self, roots, walked=None):
        return dict(drives=[dict(role=r, to_make=5) for r in roots])


class TodoTest(unittest.TestCase):
    def setUp(self):
        self.t = tempfile.mkdtemp()
        self.cam = os.path.join(self.t, "J", "TeslaCam")
        for n in ("2026-10-11_16-12-14", "2026-10-11_16-13-14"):
            os.makedirs(os.path.join(self.cam, "RecentClips"), exist_ok=True)
            open(os.path.join(self.cam, "RecentClips", n + "-front.mp4"), "wb").write(b"x" * 10)
        self.data = os.path.join(self.t, "data")
        os.makedirs(self.data)
        self.tc, self.fg = FakeTC(), FakeFG()
        self.todo = FT.Todo(os.path.join(self.t, "cache", "todo.json"), self.data, self.tc, self.fg, lambda: {"J": self.cam})

    def wait(self):
        for _ in range(100):
            if not (self.todo._thread and self.todo._thread.is_alive()):
                return
            time.sleep(0.05)

    def test_files_not_in_the_log_telemetry_and_stills_are_counted_per_drive(self):
        s = self.todo.snapshot()
        self.assertTrue(s["checking"])                                   # the first look starts the work
        self.wait()
        s = self.todo.snapshot()
        self.assertFalse(s["checking"])
        d = s["drives"]["J"]
        self.assertEqual((d["log_new"], d["log_gone"], d["telemetry"], d["stills"], d["signs"]), (2, 0, 3, 5, 1))     # one minute driven fast enough, signs not read
        self.assertEqual(sum(d["new_days"].values()), 2)                 # which days the new files are from, so a number that looks too big can be checked

    def test_signs_are_counted_until_read_and_until_given_the_second_look(self):
        self.tc.scanned, self.tc.unrefined = {"2026-10-11_16-12-14": 2}, set()
        self.todo.snapshot()
        self.wait()
        self.assertEqual(self.todo.snapshot()["drives"]["J"]["signs"], 0)                       # read and nothing to look at again
        self.tc.unrefined = {"2026-10-11_16-12-14"}
        self.todo.forget()
        self.todo.snapshot()
        self.wait()
        self.assertEqual(self.todo.snapshot()["drives"]["J"]["signs"], 1)                       # read, but the second look is still to do
        self.tc.scanned, self.tc.unrefined = {}, set()

    def test_minutes_parked_at_home_or_taken_off_the_log_are_not_counted_for_signs(self):
        import home_ignore as IGN
        IGN.set_stamps({"2026-10-11_16-12-14"})
        self.addCleanup(lambda: IGN.set_stamps(()))
        self.todo.snapshot()
        self.wait()
        self.assertEqual(self.todo.snapshot()["drives"]["J"]["signs"], 0)

    def test_the_minutes_left_alone_at_home_are_kept_between_runs_so_the_first_count_after_a_start_leaves_them_out(self):
        import home_ignore as IGN
        f = os.path.join(self.t, "home_ignore.json")
        self.addCleanup(lambda: (IGN.set_file(None), IGN.set_stamps(())))
        IGN.set_file(f)
        IGN.set_stamps({"2026-10-11_16-12-14"})
        IGN.set_stamps(())
        IGN.set_stamps({"2026-10-11_16-12-14", "2026-10-11_16-13-14"})
        IGN._STAMPS = frozenset()                                       # a new start: nothing in memory
        IGN.set_file(f)
        self.assertTrue(IGN.has("2026-10-11_16-13-14"))
        self.assertEqual(IGN.version(), 2)

    def test_a_listed_drive_has_nothing_to_list_and_a_gone_file_is_counted(self):
        led = TLG.Ledger(self.data)
        led.scan("J", self.cam)
        os.remove(os.path.join(self.cam, "RecentClips", "2026-10-11_16-13-14-front.mp4"))
        self.todo.snapshot()
        self.wait()
        d = self.todo.snapshot()["drives"]["J"]
        self.assertEqual((d["log_new"], d["log_gone"]), (0, 1))

    def test_a_name_the_folder_still_lists_but_whose_file_is_not_there_is_not_a_new_file(self):
        led = TLG.Ledger(self.data)
        led.scan("J", self.cam)
        gone = os.path.join(self.cam, "RecentClips", "2026-10-11_16-13-14-front.mp4")
        os.remove(gone)
        led.scan("J", self.cam)                                          # the log has it as gone
        real = FT.TF.walk
        FT.TF.walk = lambda p, stat=True, cached=False: ([dict(src="recent", ev="", stamp="2026-10-11_16-13-14", cam="front", size=0, mtime=0),
                                                           dict(src="recent", ev="", stamp="2026-10-11_16-12-14", cam="front", size=0, mtime=0)], True)      # the drive still lists both names
        try:
            self.todo.snapshot()
            self.wait()
        finally:
            FT.TF.walk = real
        d = self.todo.snapshot()["drives"]["J"]
        self.assertEqual((d["log_new"], d["ghosts"]), (0, 1))

    def test_the_answer_is_kept_until_the_drive_or_what_is_kept_from_it_changes(self):
        self.todo.snapshot()
        self.wait()
        self.todo.snapshot()
        self.assertEqual(self.tc.calls, 1)
        again = FT.Todo(os.path.join(self.t, "cache", "todo.json"), self.data, self.tc, self.fg, lambda: {"J": self.cam})
        self.assertFalse(again.snapshot()["checking"])                  # after a restart too
        self.assertEqual(self.tc.calls, 1)

    def test_an_answer_worked_out_by_older_code_is_looked_at_again(self):
        self.todo.snapshot()
        self.wait()
        self.assertEqual(self.todo._sig({"J": self.cam})[-1], FT.CODE_VER)
        self.todo._mem = dict(self.todo._mem, sig=self.todo._sig({"J": self.cam})[:-1])      # as saved before the version was part of it
        n = self.tc.calls
        self.todo.snapshot()
        self.wait()
        self.assertEqual(self.tc.calls, n + 1)                          # counted again at once (quietly: the drive itself did not change)

    def test_a_connected_unchanged_drive_is_counted_again_quietly_and_not_often(self):
        self.todo.snapshot()
        self.wait()
        n = self.tc.calls
        self.fg.stills = SimpleNamespace(stamps=lambda: {"a", "b", "c"})   # a job made stills: only the counts changed
        s = self.todo.snapshot()
        self.assertFalse(s["checking"])
        self.assertEqual(self.tc.calls, n)                               # not before QUICK_GAP_S
        self.todo._done_t -= FT.Todo.QUICK_GAP_S + 1
        self.assertFalse(self.todo.snapshot()["checking"])                # counted again, without "Checking for outstanding tasks"
        self.wait()
        self.assertEqual(self.tc.calls, n + 1)

    def test_a_drive_plugged_in_says_it_is_checking(self):
        self.todo.snapshot()
        self.wait()
        cam2 = os.path.join(self.t, "U", "TeslaCam")
        os.makedirs(os.path.join(cam2, "RecentClips"))
        self.todo.roots_fn = lambda: {"J": self.cam, "U": cam2}
        started = threading.Event()
        real = self.tc.scan_report
        self.tc.scan_report = lambda roots: (started.wait(2), real(roots))[1]
        self.assertTrue(self.todo.snapshot()["checking"])
        started.set()
        self.wait()

    def test_progress_is_reported_while_it_works_and_a_failure_is_not_retried_at_once(self):
        seen = []
        orig = self.tc.scan_report
        self.tc.scan_report = lambda roots: (seen.append(self.todo.snapshot()["progress"]), orig(roots))[1]
        self.todo.snapshot()
        self.wait()
        self.assertEqual(seen[0]["step"], "telemetry")
        self.assertEqual((seen[0]["done"], seen[0]["total"]), (1, 4))
        self.assertIsNone(self.todo.snapshot()["progress"])
        bad = FT.Todo(os.path.join(self.t, "c3.json"), self.data, SimpleNamespace(_tl=None), self.fg, lambda: {"J": self.cam})
        bad.snapshot()
        for _ in range(100):
            if not bad._thread.is_alive():
                break
            time.sleep(0.05)
        s = bad.snapshot()
        self.assertTrue(s["error"])
        self.assertFalse(s["checking"])                                  # not asked again for a minute

    def test_what_a_job_did_is_taken_off_at_once(self):
        self.todo.snapshot()
        self.wait()
        self.todo.subtract("stills", {"J": 2})
        self.todo.subtract("telemetry", {"J": 10})                       # more than was left: never below nothing
        d = self.todo.snapshot()["drives"]["J"]
        self.assertEqual((d["stills"], d["telemetry"]), (3, 0))
        self.todo.subtract("log", {"J": 1})
        self.assertEqual(self.todo.snapshot()["drives"]["J"]["log_new"], 0)

    def test_nothing_is_worked_out_while_a_job_reads_a_drive(self):
        busy = FT.Todo(os.path.join(self.t, "c2.json"), self.data, self.tc, self.fg, lambda: {"J": self.cam}, lambda: False)
        s = busy.snapshot()
        self.assertTrue(s["checking"])
        self.assertEqual(self.tc.calls, 0)

    def test_an_unchanged_drive_is_not_walked_again_when_only_telemetry_or_stills_change(self):
        import teslacam_files as TF
        self.assertEqual([TF.key(f) for f in TF.walk(self.cam, stat=False)[0]], [TF.key(f) for f in TF.walk(self.cam, stat=True)[0]])
        walks, got_walked = [], []
        real_walk = TF.walk
        TF.walk = lambda p, stat=True: (walks.append((p, stat)), real_walk(p, stat))[1]
        self.fg.stills_report = lambda roots, walked=None: (got_walked.append(walked), dict(drives=[dict(role=r, to_make=5) for r in roots]))[1]
        try:
            self.todo.snapshot()
            self.wait()
            self.assertEqual(walks, [(self.cam, False)])             # listed once, without per-file stat
            self.assertIn("J", got_walked[-1])                       # stills_report reused the same listing
            self.fg.stills = SimpleNamespace(stamps=lambda: {"a", "b"})
            self.todo.snapshot()                                     # stills count changed, the drive did not
            self.wait()
            self.assertEqual(len(walks), 1)                          # the drive was not walked again
        finally:
            TF.walk = real_walk

    def test_purging_a_clip_makes_the_answer_worked_out_again(self):
        import clips_purged as PG
        self.todo.snapshot()
        self.wait()
        before = self.todo._mem["sig"]
        PG.add([], [("sentry", "2026-08-15_09-27-11")])
        try:
            self.assertNotEqual(self.todo._sig({"J": self.cam}), before)
        finally:
            PG._E.discard(("sentry", "2026-08-15_09-27-11"))

    def test_a_change_said_while_it_is_worked_out_is_not_lost(self):
        started, go = threading.Event(), threading.Event()
        real = self.tc.scan_report

        def slow(roots):
            started.set()
            go.wait(5)
            return real(roots)
        self.tc.scan_report = slow
        self.todo.snapshot()
        self.assertTrue(started.wait(5))
        self.todo.forget()                                          # a job ended while the look was running
        go.set()
        self.wait()
        self.assertIsNone(self.todo._mem["sig"])                    # so the next look works it out again

    def test_with_the_clip_keeper_the_counts_are_what_an_update_would_do(self):
        asked = []
        self.todo.keep = SimpleNamespace(needs_by_drive=lambda roots, **kw: (asked.append(kw), {"J": dict(clips=2, telemetry=3, stills=4, snapshots=0, signs=1, pictures=0)})[1])
        self.todo.snapshot()
        self.wait()
        d = self.todo.snapshot()["drives"]["J"]
        self.assertEqual((d["clips"], d["telemetry"], d["stills"], d["signs"]), (2, 3, 4, 1))
        self.assertEqual(self.tc.calls, 0)                            # the older separate counts are not worked out
        self.assertTrue(all(k.get("fresh") for k in asked))           # counted from a look built now, never the one kept from before (the count is kept until the drives change)

    def test_a_purged_list_that_cannot_be_read_at_first_is_read_again(self):
        import clips_purged as PG
        f = os.path.join(self.t, "purged.json")
        json.dump(dict(stamps=["2026-08-15_09-27-11"], events=[["sentry", "x"]]), open(f, "w"))
        real_open, fails = open, [2]

        def flaky(path, *a, **k):
            if path == f and fails[0] > 0:
                fails[0] -= 1
                raise OSError(35, "Resource deadlock avoided")
            return real_open(path, *a, **k)
        import builtins
        builtins.open = flaky
        try:
            PG.set_file(f)
        finally:
            builtins.open = real_open
            PG.set_file(os.path.join(self.t, "none.json"))
        self.assertEqual(fails[0], 0)


class EjectTest(unittest.TestCase):
    def fake(self, code, out="", err=""):
        calls = []

        def run(cmd, **kw):
            calls.append(cmd)
            return SimpleNamespace(returncode=code if cmd[0] == "diskutil" else 0, stdout=out if cmd[0] == "lsof" else "", stderr=err)
        return run, calls

    def test_a_drive_under_volumes_is_ejected_with_diskutil(self):
        run, calls = self.fake(0)
        import drive_registry as REG
        real = REG._mount_point
        REG._mount_point = lambda p: "/Volumes/JOWUA"
        try:
            r = DE.eject("/Volumes/JOWUA/TeslaCam", platform="darwin", run=run, which=lambda x: "/usr/bin/" + x)
        finally:
            REG._mount_point = real
        self.assertTrue(r["ok"])
        self.assertEqual(calls[0], ["diskutil", "eject", "/Volumes/JOWUA"])
        self.assertIn("safe to unplug", r["text"])

    def test_the_drive_is_called_by_its_name_in_the_app_not_its_mount(self):
        run, calls = self.fake(0)
        import drive_registry as REG
        real = REG._mount_point
        REG._mount_point = lambda p: "/Volumes/TESLADRIVE 2"
        try:
            r = DE.eject("/Volumes/TESLADRIVE 2/TeslaCam", platform="darwin", run=run, which=lambda x: "/usr/bin/" + x, label="JOWUA")
        finally:
            REG._mount_point = real
        self.assertEqual(r["text"], "JOWUA ejected. It is safe to unplug.")
        self.assertEqual(calls[0], ["diskutil", "eject", "/Volumes/TESLADRIVE 2"])          # the command still uses the real mount

    def test_a_busy_drive_names_what_holds_it(self):
        run, calls = self.fake(1, out="COMMAND PID\nPreview 1\nPython 2\nPreview 3\n", err="Volume failed to eject: dissented by PID 55")
        import drive_registry as REG
        real, gone = REG._mount_point, DE._gone
        REG._mount_point = lambda p: "/Volumes/JOWUA"
        DE._gone = lambda mp: False                       # still there after every try
        try:
            r = DE.eject("/Volumes/JOWUA/TeslaCam", platform="darwin", run=run, which=lambda x: "/usr/bin/" + x, sleep=lambda s: None)
        finally:
            REG._mount_point, DE._gone = real, gone
        self.assertFalse(r["ok"])
        self.assertIn("Held open by: Preview, Python", r["text"])

    def test_only_volumes_are_touched_and_only_on_a_mac(self):
        import drive_registry as REG
        real = REG._mount_point
        REG._mount_point = lambda p: "/"
        try:
            self.assertFalse(DE.eject("/x/TeslaCam", platform="darwin", run=self.fake(0)[0], which=lambda x: "/usr/bin/x")["ok"])
        finally:
            REG._mount_point = real
        self.assertFalse(DE.eject("/Volumes/A/TeslaCam", platform="linux")["ok"])


class LookOnce(TodoTest):
    """The page asks what the drives still need every few seconds, from several places at once. Each ask used to take the whole look again (the drives' folders, a count of every
    still kept): 11 Nov 2026, thirteen requests at once were each listing 18,000 stills, and every other page waited behind them."""

    def test_the_look_at_the_drives_is_taken_once_for_many_asks(self):
        looks = []
        real = self.todo._sig
        self.todo._sig = lambda roots: (looks.append(1), real(roots))[1]
        self.todo.snapshot()
        self.wait()
        n = len(looks)
        for _ in range(20):
            self.todo.snapshot()
        self.assertLessEqual(len(looks) - n, 1)                 # the work that just ended asks for one fresh look; the other asks share it

    def test_a_change_said_by_the_app_is_looked_at_now(self):
        looks = []
        real = self.todo._sig
        self.todo._sig = lambda roots: (looks.append(1), real(roots))[1]
        self.todo.snapshot()
        self.wait()
        self.todo.snapshot()
        n = len(looks)
        self.todo.forget()                                      # clips were moved or deleted
        self.todo.snapshot()
        self.assertEqual(len(looks), n + 1)

    def test_an_ask_while_another_is_looking_gets_the_last_answer_and_does_not_look_beside_it(self):
        self.todo.snapshot()
        self.wait()
        self.todo.snapshot()
        self.todo._lookc = (self.todo._lookc[0], 0.0) + self.todo._lookc[2:]      # the last look is old
        gate, looks = threading.Event(), []
        real = self.todo._sig

        def slow(roots):
            looks.append(1)
            gate.wait(5)
            return real(roots)
        self.todo._sig = slow
        t = threading.Thread(target=self.todo.snapshot)
        t.start()
        for _ in range(100):
            if looks:
                break
            time.sleep(0.01)
        t0 = time.time()
        s = self.todo.snapshot()                                # must not wait for the slow look
        self.assertLess(time.time() - t0, 1.0)
        self.assertIn("J", s["drives"])
        gate.set()
        t.join(5)
        self.assertEqual(len(looks), 1)

    def test_after_a_change_askers_do_not_queue_behind_a_slow_look(self):
        self.todo.snapshot()
        self.wait()
        self.todo.snapshot()
        gate, looks = threading.Event(), []
        real = self.todo._sig

        def slow(roots):
            looks.append(1)
            gate.wait(10)
            return real(roots)
        self.todo._sig = slow
        self.todo.LOOK_WAIT_S = 0.2
        self.todo.forget()                                      # a job moved clips: the last look no longer counts
        took, out = [], []

        def ask():
            t0 = time.time()
            out.append(self.todo.snapshot())
            took.append(time.time() - t0)
        ts = [threading.Thread(target=ask) for _ in range(6)]   # the page asks from several places at once
        for t in ts:
            t.start()
        for t in ts:
            t.join(5)
        self.assertEqual(len(took), 6)
        self.assertLess(max(took), 1.0)                         # each waits at most LOOK_WAIT_S, not for the look (it used to wait 20-45 s in a queue)
        self.assertTrue(all(o["checking"] and "J" in o["drives"] for o in out))
        self.assertEqual(len(looks), 1)                         # one look for all of them
        gate.set()
        self.todo._lookt.join(5)
        self.assertTrue(self.todo._look(self.todo.roots_fn())[2])

    def test_a_read_only_footage_log_shares_a_days_file_and_cannot_be_written(self):
        led = os.path.join(self.data, "teslacam_ledger")
        os.makedirs(led, exist_ok=True)
        p = os.path.join(led, "2026-10-11.json")
        json.dump({"recent||2026-10-11_16-12-14-front": dict(size=10, drives={})}, open(p, "w"))
        os.utime(p, (time.time() - 10, time.time() - 10))
        a, b = TLG.Ledger(self.data, readonly=True), TLG.Ledger(self.data, readonly=True)
        self.assertIs(a.day("2026-10-11"), b.day("2026-10-11"))
        self.assertIsNot(TLG.Ledger(self.data).day("2026-10-11"), a.day("2026-10-11"))      # one that may be written has its own
        with self.assertRaises(RuntimeError):
            a.flush()


if __name__ == "__main__":
    unittest.main()
