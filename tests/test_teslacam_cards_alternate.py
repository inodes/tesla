"""The TeslaCam page: cards alternate park / drive, the Drives list is never kept stale, a refresh changes cards in place, and clips are placed by their own times."""
import os
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "Tools", "lib"))
JS = open(os.path.join(HERE, "..", "Tools", "lib", "app_ui", "app.js"), encoding="utf-8").read()


class Page(unittest.TestCase):
    def test_two_drives_or_two_parks_in_a_row_are_one_card(self):
        self.assertIn("the cards alternate: a park, a drive, a park, a drive", JS)
        self.assertIn("if(!p||p.kind!==x.kind){out.push(x);return out}", JS)

    def test_a_short_move_inside_a_park_belongs_to_the_park(self):
        self.assertIn("a short move inside a park (the car shifted in the garage)", JS)
        self.assertIn("y.t1-y.t0>x.t1-x.t0", JS)           # an item inside a longer one of the other kind is no card of its own

    def test_the_drives_list_is_asked_again_with_the_clips(self):
        self.assertIn('tcGet("drivelist").catch(()=>({items:[]}))', JS)
        self.assertNotIn('api("drivelist").catch(()=>({items:[]}))]),drives=dr.drives', JS)
        self.assertIn("const refreshDl=async()=>", JS)
        self.assertIn("window.__tcRefresh=()=>load(true)", JS)

    def test_a_quiet_redraw_of_the_list_is_in_place(self):
        self.assertIn('if(h==="teslacam"&&window.__tcRefresh&&$("#tb",main))', JS)


class Keeper(unittest.TestCase):
    def test_the_headers_are_read_with_the_events_not_the_names_trusted(self):
        import app_keeper as AK

        class T:
            def __init__(self):
                self.ev = []

            def events(self, r, kind, p):
                self.ev.append((r, kind))

        k = AK.Keeper(tempfile.mkdtemp(), T(), None, None, None, lambda: {})
        seen = []
        k._headers = lambda roots, max_s=90.0: seen.append(sorted(roots))
        k._plan = []
        k._run_stage("events", {"J": tempfile.mkdtemp()})
        self.assertEqual(seen, [["J"]])


if __name__ == "__main__":
    unittest.main()
